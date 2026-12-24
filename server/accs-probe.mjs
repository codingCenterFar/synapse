#!/usr/bin/env node
// Read-only diagnostic & contract-verification CLI for enterprise ACCS and
// Station draft-gateway onboarding.
// - Never writes to ACCS or sends POST requests to draft endpoints.
// - Never prints tokens, Authorization headers, raw upstream error bodies, or sensitive strings.
import { readFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import { resolve } from 'node:path';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';
import accs, { accsConfigured, monitorConfigured } from './accs.mjs';
import { createStationSubmitter } from './station-submit.mjs';

const DEFAULT_RESULT_FIELDS = {
  rows: 'data',
  experimentId: 'experiment_id',
  code: 'experiment_code',
  version: 'current_version',
  batchId: 'batch_id',
  recordId: 'id',
  updateId: 'update_id',
  metric: 'metric',
  unit: 'unit',
  value: 'value',
  observedAt: 'observed_at',
  updatedAt: 'updated_at',
  forecastValue: 'forecast_value',
  forecastAt: 'forecast_at',
  tolerance: 'tolerance',
  source: 'forecast_source',
};

const DEFAULT_FORECAST_FIELDS = {
  rows: 'forecasts',
  metric: 'metric',
  unit: 'unit',
  value: 'value',
  forecastAt: 'forecast_at',
  tolerance: 'tolerance',
  source: 'source',
};

const METRIC_UNITS = { yield: '%', purity: '%', duration: 'min', cost: 'CNY' };
const PENDING_STATES = new Set([
  'DRAFT',
  'AVAILABLE',
  'PENDING',
  'CREATED',
  'QUEUED',
  'SCHEDULING',
  'SCHEDULED',
  'READY',
  'RUNNING',
  'EXECUTING',
  'PAUSED',
  'WAITING',
  'IN_PROGRESS',
]);
const REJECTED_STATES = new Set([
  'UNKNOWN',
  'FAILED',
  'ERROR',
  'ABORTED',
  'CANCELLED',
  'CANCELED',
  'STOPPED',
  'DELETED',
  'REJECTED',
  'INVALID',
  'SKIPPED',
  'TIMEOUT',
]);
const FINAL_STATES = new Set([
  'COMPLETED',
  'COMPLETE',
  'DONE',
  'FINISHED',
  'SUCCESS',
  'SUCCEEDED',
  'CONFIRMED',
  'VERIFIED',
]);
const SENSITIVE_KEY =
  /^(?:__proto__|prototype|constructor)$|(?:^|_)(?:users?|accounts?|owners?|roles?|permissions?|password|passwd|secrets?|credentials?|headers?|authorization|auth|token|cookie|session|e?mail|phone|mobile|avatar|url|uri|href|created_by|updated_by|executed_by)(?:_|$)|(?:accessToken|refreshToken|apiKey|createdBy|updatedBy|executedBy|userId|realName|userName|phoneNumber)/i;
const SENSITIVE_TEXT =
  /(?:https?|javascript|file|ftp|data):|www\.|(?:^|\s)\/\/[\w.-]+\/|authorization\s*:|(?:bearer|token)\s+\S|(?:set-)?cookie\s*:|(?:token|secret|password|api[_-]?key)\s*[:=]|[^\s@]+@[^\s@]+\.[^\s@]+|(?:^|\D)1[3-9]\d{9}(?:\D|$)/i;
const ZONE_RE = /^[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00)$/;
const SUBMIT_COMMAND_RE =
  /(?:^|[-_])(?:run|start|execute|execution|schedule|scheduler|scheduling|dispatch|submit|approve|controls?|devices?|actions?|publish|update|delete|cancel|stop|trigger)(?:[-_]|$)/i;
const CREDENTIAL_ENV_RE =
  /^(?:SYNAPSE_STATION_(?:TOKEN|APPROVER_TOKEN|WEBHOOK_TOKEN|KEY_.+)|SYNAPSE_ACCS_TOKEN|SYNAPSE_LLM_API_KEY|SYNAPSE_ROUTE_API_(?:KEY|TOKEN))$/;
const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ID_TEXT_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/;

const isRecord = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const positiveId = (v) => {
  if (typeof v === 'string' && !/^[1-9]\d{0,15}$/.test(v)) return null;
  if (typeof v !== 'number' && typeof v !== 'string') return null;
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

function readFieldPath(item, path) {
  let cur = item;
  for (const segment of path.split('.')) {
    if (!isRecord(cur) || !Object.hasOwn(cur, segment)) return undefined;
    cur = cur[segment];
  }
  return cur;
}

function describeType(value) {
  if (value === undefined) return 'missing';
  if (value === null) return 'null';
  if (Array.isArray(value)) return `array(len=${value.length})`;
  if (typeof value === 'object') return `object(keys=${Object.keys(value).length})`;
  if (typeof value === 'number') return Number.isFinite(value) ? `number(${value})` : 'non-finite-number';
  if (typeof value === 'boolean') return `boolean(${value})`;
  if (typeof value === 'string') {
    if (!value.trim()) return 'empty-string';
    if (SENSITIVE_TEXT.test(value)) return `redacted-string(len=${value.length})`;
    return `string(len=${value.length})`;
  }
  return typeof value;
}

function parseTimestamp(raw, offset, now = Date.now()) {
  if (Number.isSafeInteger(raw)) {
    if (raw < 1e11) return { ok: false, reason: '数值时间戳过小（应为毫秒级 epoch）' };
    if (raw > now) return { ok: false, reason: '时间戳晚于当前本机时间（未来时间被拒绝）' };
    return { ok: true, value: raw };
  }
  if (typeof raw !== 'string') return { ok: false, reason: `类型无效（${describeType(raw)}）` };
  const m = /^(\d{4}-\d\d-\d\d)[ T]((?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?)(Z|[+-]\d\d:\d\d)?$/.exec(
    raw,
  );
  if (!m) return { ok: false, reason: '格式不符合 YYYY-MM-DD[ T]HH:mm:ss[.ffffff][Z|±HH:MM]' };
  const [, day, time, tz = offset] = m;
  const date = Date.parse(day + 'T00:00:00Z');
  if ((tz !== 'Z' && !ZONE_RE.test(tz)) || !Number.isFinite(date) || new Date(date).toISOString().slice(0, 10) !== day) {
    return { ok: false, reason: '日期或时区偏移无效' };
  }
  const at = Date.parse(day + 'T' + time + tz);
  if (!(at > 0)) return { ok: false, reason: '时间解析失败' };
  if (at > now) return { ok: false, reason: '时间晚于当前时间（检查 SYNAPSE_ACCS_UTC_OFFSET 或服务器时钟）' };
  return { ok: true, value: at };
}

function allowedPrivateIP(ip) {
  return isIP(ip) === 4
    ? /^(?:127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(ip)
    : isIP(ip) === 6 && !ip.includes('%') && (ip === '::1' || /^f[cd]/i.test(ip));
}

function inspectFieldMap(raw, defaults, envName) {
  if (!raw?.trim()) return { status: 'default', fields: { ...defaults }, issues: [] };
  const text = raw.trim();
  if (text.length > 4096) return { status: 'error', fields: null, issues: [`${envName} 超过 4096 字符上限`] };
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { status: 'error', fields: null, issues: [`${envName} 不是合法 JSON`] };
  }
  if (!isRecord(parsed)) return { status: 'error', fields: null, issues: [`${envName} 必须是 JSON 对象`] };
  const issues = [];
  for (const [key, path] of Object.entries(parsed)) {
    if (!Object.hasOwn(defaults, key)) {
      issues.push(`${envName} 包含未知映射键 "${key}"（允许键：${Object.keys(defaults).join(', ')}）`);
      continue;
    }
    if (typeof path !== 'string' || path.length > 160) {
      issues.push(`${envName}.${key} 必须是 ≤160 字符的路径字符串`);
      continue;
    }
    if (!/^[a-zA-Z_][a-zA-Z_0-9]*(?:\.[a-zA-Z_][a-zA-Z_0-9]*){0,5}$/.test(path)) {
      issues.push(`${envName}.${key}="${path}" 非法（仅允许最多 6 层点分标识符，不支持数组下标或表达式）`);
      continue;
    }
    const badSeg = path.split('.').find((seg) => SENSITIVE_KEY.test(seg));
    if (badSeg) {
      issues.push(`${envName}.${key} 路径段 "${badSeg}" 命中敏感字段黑名单`);
    }
  }
  if (issues.length) return { status: 'error', fields: null, issues };
  const merged = { ...defaults, ...parsed };
  const seen = new Map();
  for (const [k, v] of Object.entries(merged)) {
    if (seen.has(v)) issues.push(`${envName} 中键 "${seen.get(v)}" 与 "${k}" 映射到相同路径 "${v}"`);
    else seen.set(v, k);
  }
  if (issues.length) return { status: 'error', fields: null, issues };
  return { status: 'custom', fields: merged, issues: [] };
}

function inspectResultPath(raw) {
  const value = raw?.trim();
  if (!value) return { status: 'unset', issues: [] };
  const issues = [];
  const [path, query, ...extra] = value.split('?');
  if (extra.length) issues.push('包含多个 "?"');
  if (value.length > 512) issues.push('超过 512 字符上限');
  if (value.split('{id}').length !== 2) issues.push('必须且只能包含一次 {id} 占位符');
  if (!/^\/base-api\/(?:[A-Za-z0-9_-]+|\{id\})(?:\/(?:[A-Za-z0-9_-]+|\{id\}))*\/?$/.test(path)) {
    issues.push('路径必须位于 /base-api/ 下且不包含转义、点段或特殊字符');
  }
  if (/\/(?:run|execute|start|dispatch|save|delete|create|update|cancel|approve|stop|submit)(?:\/|$)/i.test(path)) {
    issues.push('路径包含写/执行类禁止词');
  }
  if (query !== undefined) {
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,50}=\{id\}$/.test(query)) {
      issues.push('查询参数只允许单一 param={id} 形式');
    } else if (SENSITIVE_KEY.test(query.split('=')[0])) {
      issues.push('查询参数名命中敏感词');
    }
  }
  return { status: issues.length ? 'error' : 'ok', template: value, issues };
}

function inspectSubmitPath(raw, receipt) {
  const label = receipt ? 'SYNAPSE_STATION_SUBMIT_LOOKUP_PATH' : 'SYNAPSE_STATION_SUBMIT_PATH';
  if (receipt && raw === undefined) return { status: 'unset', issues: [] };
  const issues = [];
  if (typeof raw !== 'string' || !raw.startsWith('/base-api/') || raw.length > 512) {
    issues.push(`${label} 必须是 /base-api/ 开头的 ≤512 字符路径`);
    return { status: 'error', issues };
  }
  const parts = raw.replace(/\/$/, '').slice(1).split('/');
  if (receipt && parts.pop() !== '{key}') {
    issues.push(`${label} 末尾路径段必须为 {key}`);
  }
  for (const part of parts) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(part)) {
      issues.push(`${label} 路径段 "${part}" 含非法字符`);
    } else if (SUBMIT_COMMAND_RE.test(part.replace(/([a-z])([A-Z])/g, '$1-$2'))) {
      issues.push(`${label} 路径段 "${part}" 命中执行/调度/修改类禁止词`);
    }
  }
  const tail = parts.at(-1) ?? '';
  if (receipt) {
    if (!/^(?:[a-z0-9]+[_-])*receipts?$/i.test(tail)) {
      issues.push(`${label} 倒数第二段 "${tail}" 必须匹配 *receipt(s)`);
    }
  } else if (!/^(?:(?:experiment[-_])?drafts?|experiments?)$/i.test(tail)) {
    issues.push(`${label} 末段 "${tail}" 必须为 draft(s)/experiment(s)/experiment_draft(s)`);
  }
  return { status: issues.length ? 'error' : 'ok', path: raw, issues };
}

export function inspectConfiguration(env = process.env) {
  const checks = [];
  const add = (scope, name, status, detail, hint) => {
    checks.push({ scope, name, status, detail, ...(hint ? { hint } : {}) });
  };

  // 1. Base read-only ACCS settings
  const rawOrigin = env.SYNAPSE_ACCS_ORIGIN?.trim();
  let parsedOrigin = null;
  if (!rawOrigin) {
    add('accs', 'SYNAPSE_ACCS_ORIGIN', 'unset', '未配置 ACCS 来源地址', '按内网地址设置 https://<host>[:port]');
  } else if (!/^https?:\/\/[^\\/?#@\s]+\/?$/i.test(rawOrigin)) {
    add('accs', 'SYNAPSE_ACCS_ORIGIN', 'error', '来源地址格式无效（禁止路径、用户信息、查询串或片段）');
  } else {
    try {
      const u = new URL(rawOrigin);
      if (!u.hostname || u.pathname !== '/' || u.username || u.password || u.search || u.hash) {
        add('accs', 'SYNAPSE_ACCS_ORIGIN', 'error', '来源地址不得包含路径、认证信息、查询或片段');
      } else {
        parsedOrigin = u;
        const warnHttp = u.protocol === 'http:' && !['localhost', '127.0.0.1', '::1'].includes(u.hostname);
        add(
          'accs',
          'SYNAPSE_ACCS_ORIGIN',
          warnHttp ? 'warn' : 'ok',
          `${u.origin}${warnHttp ? '（非回环 HTTP，草稿提交通道要求 HTTPS）' : ''}`,
        );
      }
    } catch {
      add('accs', 'SYNAPSE_ACCS_ORIGIN', 'error', 'URL 解析失败');
    }
  }

  const scheme = env.SYNAPSE_ACCS_AUTH_SCHEME?.trim() || 'Bearer';
  if (!['Bearer', 'Token'].includes(scheme)) {
    add('accs', 'SYNAPSE_ACCS_AUTH_SCHEME', 'error', `不支持的认证方案 "${scheme}"（仅允许 Bearer 或 Token）`);
  } else {
    add('accs', 'SYNAPSE_ACCS_AUTH_SCHEME', 'ok', scheme);
  }

  const token = env.SYNAPSE_ACCS_TOKEN?.trim() || '';
  const anon = env.SYNAPSE_ACCS_ALLOW_ANONYMOUS === '1';
  if (!token && !anon) {
    add(
      'accs',
      'SYNAPSE_ACCS_TOKEN',
      rawOrigin ? 'error' : 'unset',
      '未提供只读凭据（且未开启匿名测试模式）',
      '请通过进程环境注入最小权限只读凭据 SYNAPSE_ACCS_TOKEN',
    );
  } else if (token && !/^[\x21-\x7e]{1,8192}$/.test(token)) {
    add('accs', 'SYNAPSE_ACCS_TOKEN', 'error', '凭据含空白或非 ASCII 控制字符，或超出长度上限');
  } else if (token) {
    add('accs', 'SYNAPSE_ACCS_TOKEN', 'ok', `已配置只读凭据（长度 ${token.length}，已脱敏）`);
  } else {
    add('accs', 'SYNAPSE_ACCS_TOKEN', 'warn', '当前为匿名测试模式（SYNAPSE_ACCS_ALLOW_ANONYMOUS=1），仅限隔离测试');
  }

  const timeoutRaw = env.SYNAPSE_ACCS_TIMEOUT_MS?.trim() || '15000';
  const timeout = Number(timeoutRaw);
  if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 60000) {
    add('accs', 'SYNAPSE_ACCS_TIMEOUT_MS', 'error', `超时值无效（需为 1–60000 的整数毫秒）`);
  } else {
    add('accs', 'SYNAPSE_ACCS_TIMEOUT_MS', 'ok', `${timeout} ms`);
  }

  // 2. Monitor & measurement mapping policy
  const offset = env.SYNAPSE_ACCS_UTC_OFFSET?.trim() || '+08:00';
  if (!ZONE_RE.test(offset)) {
    add('monitor', 'SYNAPSE_ACCS_UTC_OFFSET', 'error', `时区偏移 "${offset}" 无效（示例：+08:00）`);
  } else {
    add('monitor', 'SYNAPSE_ACCS_UTC_OFFSET', 'ok', offset);
  }

  const statusesRaw = env.SYNAPSE_ACCS_COMPLETED_STATUSES?.trim() || 'COMPLETED';
  const terminals = new Set(statusesRaw.split(',').map((s) => s.trim().toUpperCase()));
  const badStatus = [...terminals].filter(
    (s) => !/^[A-Z][A-Z0-9_]{0,39}$/.test(s) || PENDING_STATES.has(s) || REJECTED_STATES.has(s),
  );
  if (terminals.size > 16 || badStatus.length) {
    add(
      'monitor',
      'SYNAPSE_ACCS_COMPLETED_STATUSES',
      'error',
      badStatus.length
        ? `包含不允许作为完成态的状态码：${badStatus.join(', ')}`
        : '完成态数量超过 16 个上限',
    );
  } else {
    add('monitor', 'SYNAPSE_ACCS_COMPLETED_STATUSES', 'ok', [...terminals].join(', '));
  }

  const rp = inspectResultPath(env.SYNAPSE_ACCS_RESULT_PATH);
  if (rp.status === 'unset') {
    add('monitor', 'SYNAPSE_ACCS_RESULT_PATH', 'unset', '未配置实测结果路径（仅监测实验状态，不读取实测）');
  } else if (rp.status === 'error') {
    add('monitor', 'SYNAPSE_ACCS_RESULT_PATH', 'error', rp.issues.join('；'));
  } else {
    add('monitor', 'SYNAPSE_ACCS_RESULT_PATH', 'ok', rp.template);
  }

  const rf = inspectFieldMap(env.SYNAPSE_ACCS_RESULT_FIELDS, DEFAULT_RESULT_FIELDS, 'SYNAPSE_ACCS_RESULT_FIELDS');
  add(
    'monitor',
    'SYNAPSE_ACCS_RESULT_FIELDS',
    rf.status === 'error' ? 'error' : 'ok',
    rf.status === 'error'
      ? rf.issues.join('；')
      : rf.status === 'default'
        ? '使用默认字段映射'
        : '自定义映射校验通过',
  );

  const ffRaw = env.SYNAPSE_ACCS_FORECAST_FIELDS?.trim();
  const ff = ffRaw
    ? inspectFieldMap(ffRaw, DEFAULT_FORECAST_FIELDS, 'SYNAPSE_ACCS_FORECAST_FIELDS')
    : { status: 'unset', fields: null, issues: [] };
  add(
    'monitor',
    'SYNAPSE_ACCS_FORECAST_FIELDS',
    ff.status === 'error' ? 'error' : ff.status === 'unset' ? 'unset' : 'ok',
    ff.status === 'error'
      ? ff.issues.join('；')
      : ff.status === 'unset'
        ? '未启用详情事前预测读取'
        : '详情预测字段映射校验通过',
  );

  // 3. Controlled draft-submission gateway contract
  const submitEnabled = env.SYNAPSE_STATION_SUBMIT_ENABLED === '1';
  if (!submitEnabled) {
    add(
      'submit',
      'SYNAPSE_STATION_SUBMIT_ENABLED',
      'unset',
      '草稿写入通道关闭（默认安全状态）',
      '确认真实网关契约后再设为 1',
    );
  } else {
    add('submit', 'SYNAPSE_STATION_SUBMIT_ENABLED', 'ok', '已启用受控草稿提交');
    if (!parsedOrigin) {
      add('submit', 'SYNAPSE_ACCS_ORIGIN', 'error', '草稿通道依赖有效的 SYNAPSE_ACCS_ORIGIN');
    } else {
      const host = parsedOrigin.hostname.replace(/^\[|\]$/g, '');
      const protoOk =
        parsedOrigin.protocol === 'https:' ||
        host === 'localhost' ||
        host === '::1' ||
        (isIP(host) === 4 && host.startsWith('127.'));
      const ipOk = !isIP(host) || allowedPrivateIP(host);
      if (!protoOk || !ipOk || parsedOrigin.port === '0' || host.endsWith('.')) {
        add(
          'submit',
          'gateway-origin-policy',
          'error',
          !protoOk
            ? '非回环草稿网关必须使用 HTTPS'
            : !ipOk
              ? 'IP 地址必须为私网 RFC1918 / ULA 或回环地址'
              : '主机名或端口不合法',
        );
      } else {
        add('submit', 'gateway-origin-policy', 'ok', '协议与私网主机规则通过');
      }
    }

    const submitToken = env.SYNAPSE_STATION_SUBMIT_TOKEN;
    const otherSecrets = Object.entries(env)
      .filter(([k, v]) => CREDENTIAL_ENV_RE.test(k) && typeof v === 'string' && v.trim())
      .map(([k, v]) => [k, v.trim()]);
    if (typeof submitToken !== 'string' || !/^[!-~]{1,2048}$/.test(submitToken)) {
      add('submit', 'SYNAPSE_STATION_SUBMIT_TOKEN', 'error', '缺少专用草稿写入凭据或含非法字符');
    } else {
      const reused = otherSecrets.find(([, v]) => v === submitToken);
      if (reused) {
        add(
          'submit',
          'SYNAPSE_STATION_SUBMIT_TOKEN',
          'error',
          `写入凭据与 ${reused[0]} 重复，违反凭据独立隔离约束`,
        );
      } else {
        add('submit', 'SYNAPSE_STATION_SUBMIT_TOKEN', 'ok', `独立写入凭据已配置（长度 ${submitToken.length}，已脱敏）`);
      }
    }

    const sp = inspectSubmitPath(env.SYNAPSE_STATION_SUBMIT_PATH, false);
    add('submit', 'SYNAPSE_STATION_SUBMIT_PATH', sp.status === 'error' ? 'error' : 'ok', sp.issues.join('；') || sp.path);

    const lp = inspectSubmitPath(env.SYNAPSE_STATION_SUBMIT_LOOKUP_PATH, true);
    add(
      'submit',
      'SYNAPSE_STATION_SUBMIT_LOOKUP_PATH',
      lp.status === 'error' ? 'error' : lp.status === 'unset' ? 'warn' : 'ok',
      lp.status === 'unset'
        ? '未配置回执对账路径（出现超时不确定回执时需人工到企业侧核对）'
        : lp.issues.join('；') || lp.path,
    );

    const stTimeout = Number(env.SYNAPSE_STATION_SUBMIT_TIMEOUT_MS ?? 15000);
    add(
      'submit',
      'SYNAPSE_STATION_SUBMIT_TIMEOUT_MS',
      Number.isSafeInteger(stTimeout) && stTimeout > 0 && stTimeout <= 60000 ? 'ok' : 'error',
      Number.isSafeInteger(stTimeout) && stTimeout > 0 && stTimeout <= 60000
        ? `${stTimeout} ms`
        : '草稿网关超时必须为 1–60000 整数毫秒',
    );
  }

  // Cross-verify against authoritative runtime modules
  const accsReady = accsConfigured(env);
  const monitorReady = monitorConfigured(env);
  let submitter = { configured: false, canLookup: false, identity: '', error: null };
  try {
    const s = createStationSubmitter({ env });
    submitter = { configured: s.configured, canLookup: s.canLookup, identity: s.identity, error: null };
  } catch (err) {
    submitter = { configured: false, canLookup: false, identity: '', error: err instanceof Error ? err.message : '配置无效' };
  }

  const summary = {
    accsConfigured: accsReady,
    monitorConfigured: monitorReady,
    submitConfigured: submitter.configured,
    canLookupReceipt: submitter.canLookup,
    submitIdentityPrefix: submitter.identity ? submitter.identity.slice(0, 12) : '',
    submitError: submitter.error,
    campaignEnabled: env.SYNAPSE_STATION_CAMPAIGN_ENABLED === '1',
    programEnabled: env.SYNAPSE_STATION_PROGRAM_ENABLED === '1',
    seminarEnabled: env.SYNAPSE_STATION_SEMINAR_ENABLED === '1',
    roundCapCents: env.SYNAPSE_STATION_ROUND_CAP_CENTS ? Number(env.SYNAPSE_STATION_ROUND_CAP_CENTS) : null,
    errorCount: checks.filter((c) => c.status === 'error').length + (submitter.error ? 1 : 0),
    warnCount: checks.filter((c) => c.status === 'warn').length,
  };

  return {
    summary,
    checks,
    policy: {
      offset: ZONE_RE.test(offset) ? offset : '+08:00',
      terminals: [...terminals],
      resultPath: rp.status === 'ok' ? rp.template : null,
      resultFields: rf.fields ?? DEFAULT_RESULT_FIELDS,
      forecastFields: ff.fields,
    },
  };
}

// Run the exact production accs middleware in-memory against a supplied fetchImpl
// (zero socket binding, exact parity with /__synapse/accs/*).
export async function invokeAccsMiddleware({ path, method = 'GET', env, fetchImpl }) {
  let handler = null;
  const plugin = accs({ env, fetchImpl });
  plugin.configureServer({
    trustedOrigin: undefined,
    middlewares: {
      use(fn) {
        handler = fn;
      },
    },
  });
  const req = Object.assign(new EventEmitter(), {
    method,
    url: path,
    headers: {
      host: '127.0.0.1:5188',
      origin: 'http://127.0.0.1:5188',
      'sec-fetch-site': 'same-origin',
    },
    socket: { remoteAddress: '127.0.0.1', encrypted: false },
  });
  const headers = new Map();
  let body = '';
  let finished;
  const done = new Promise((res) => {
    finished = res;
  });
  const res = Object.assign(new EventEmitter(), {
    statusCode: 200,
    destroyed: false,
    writableEnded: false,
    setHeader(k, v) {
      headers.set(k.toLowerCase(), v);
    },
    end(chunk) {
      if (chunk) body += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
      res.writableEnded = true;
      finished();
    },
  });
  await handler(req, res, () => {
    res.statusCode = 404;
    res.end(JSON.stringify({ error: 'Not handled' }));
  });
  await done;
  let json = null;
  try {
    json = JSON.parse(body);
  } catch {
    json = null;
  }
  return { status: res.statusCode, json };
}

export function diagnoseMonitorPayloads({ experimentId, detail, steps, results, env = process.env, now = Date.now() }) {
  const cfg = inspectConfiguration(env);
  const { offset, resultFields, forecastFields } = cfg.policy;
  const terminals = new Set(cfg.policy.terminals);
  const findings = [];

  if (!isRecord(detail)) {
    findings.push({ stage: 'detail', level: 'error', reason: `详情响应不是 JSON 对象（${describeType(detail)}）` });
    return { findings, snapshotPreview: null };
  }
  if (detail.success !== undefined && detail.success !== true) {
    findings.push({ stage: 'detail', level: 'error', reason: `detail.success 不是 true（${describeType(detail.success)}）` });
  }
  if (detail.error) findings.push({ stage: 'detail', level: 'error', reason: 'detail.error 非空' });
  if (detail.is_deleted) findings.push({ stage: 'detail', level: 'error', reason: 'detail.is_deleted 为真' });

  const idParsed = positiveId(detail.id);
  if (idParsed !== Number(experimentId)) {
    findings.push({
      stage: 'detail',
      level: 'error',
      reason: `detail.id (${describeType(detail.id)}) 与目标实验 ID ${experimentId} 不一致`,
    });
  }

  const rawStatus = typeof detail.status === 'string' ? detail.status.trim().toUpperCase() : 'UNKNOWN';
  const knownStatus = [PENDING_STATES, REJECTED_STATES, FINAL_STATES, terminals].some((s) => s.has(rawStatus));
  const status = knownStatus ? rawStatus : 'UNKNOWN';
  const terminal = terminals.has(status);

  if (!knownStatus) {
    findings.push({
      stage: 'detail',
      level: 'warn',
      reason: `detail.status 未识别，已被归类为 UNKNOWN；若为企业完成态，请将其加入 SYNAPSE_ACCS_COMPLETED_STATUSES`,
    });
  } else if (!terminal) {
    findings.push({
      stage: 'detail',
      level: 'info',
      reason: `当前状态 "${status}" 未在完成态集合 [${[...terminals].join(', ')}] 中，结果接口将被跳过（resultState=pending/mismatch）`,
    });
  }

  const code = typeof detail.code === 'string' && ID_TEXT_RE.test(detail.code.trim()) ? detail.code.trim() : null;
  const version = positiveId(detail.current_version);
  const batchId =
    typeof detail.batch_id === 'string' && detail.batch_id.trim()
      ? detail.batch_id.trim()
      : Number.isSafeInteger(detail.batch_id) && detail.batch_id > 0
        ? String(detail.batch_id)
        : null;
  const completedAt = detail.completed_at != null ? parseTimestamp(detail.completed_at, offset, now) : { ok: false, reason: 'missing' };
  const executedAt = detail.executed_at != null ? parseTimestamp(detail.executed_at, offset, now) : null;

  if (terminal) {
    if (!code) findings.push({ stage: 'detail', level: 'error', reason: `完成态缺少合法实验编码 code（${describeType(detail.code)}）` });
    if (!version) findings.push({ stage: 'detail', level: 'error', reason: `完成态缺少正整数 current_version（${describeType(detail.current_version)}）` });
    if (!batchId) findings.push({ stage: 'detail', level: 'error', reason: `完成态缺少非空 batch_id（${describeType(detail.batch_id)}）` });
    if (!completedAt.ok) findings.push({ stage: 'detail', level: 'error', reason: `完成态 completed_at 无效：${completedAt.reason}` });
    if (executedAt && (!executedAt.ok || (completedAt.ok && executedAt.value > completedAt.value))) {
      findings.push({
        stage: 'detail',
        level: 'error',
        reason: executedAt.ok ? 'executed_at 晚于 completed_at' : `executed_at 无效：${executedAt.reason}`,
      });
    }
  } else if (PENDING_STATES.has(status) && detail.completed_at) {
    findings.push({ stage: 'detail', level: 'error', reason: `非终态 "${status}" 不应同时包含 completed_at` });
  }

  if (steps !== undefined) {
    if (!isRecord(steps) || !Array.isArray(steps.data) || !Number.isSafeInteger(steps.total)) {
      findings.push({ stage: 'steps', level: 'error', reason: '步骤状态响应缺少合法的 data 数组或整数 total 字段' });
    } else {
      if (steps.data.length > steps.total) {
        findings.push({ stage: 'steps', level: 'error', reason: `steps.data 长度 (${steps.data.length}) 大于 total (${steps.total})` });
      }
      for (let i = 0; i < steps.data.length; i++) {
        const s = steps.data[i];
        const st = typeof (s?.status ?? s?.step_status) === 'string' ? (s.status ?? s.step_status).trim().toUpperCase() : 'UNKNOWN';
        if (terminal && (PENDING_STATES.has(st) || (REJECTED_STATES.has(st) && !['SKIPPED', 'UNKNOWN'].includes(st)))) {
          findings.push({
            stage: 'steps',
            level: 'error',
            reason: `步骤 #${i} 状态 "${st}" 与实验完成态 "${status}" 矛盾（触发 resultState=mismatch）`,
          });
        }
      }
    }
  }

  if (results !== undefined) {
    if (!isRecord(results)) {
      findings.push({ stage: 'results', level: 'error', reason: `实测响应不是 JSON 对象（${describeType(results)}）` });
    } else {
      const rowsVal = readFieldPath(results, resultFields.rows);
      if (!Array.isArray(rowsVal)) {
        findings.push({
          stage: 'results',
          level: 'error',
          reason: `结果列表路径 "${resultFields.rows}" 未命中数组（实际：${describeType(rowsVal)}）`,
          hint: '检查 SYNAPSE_ACCS_RESULT_FIELDS.rows 映射',
        });
      } else {
        if (results.total !== undefined && results.total !== rowsVal.length) {
          findings.push({
            stage: 'results',
            level: 'error',
            reason: `results.total (${results.total}) 与行数 (${rowsVal.length}) 不一致`,
          });
        }
        const ids = new Map();
        const updates = new Set();
        const times = new Set();
        for (let i = 0; i < Math.min(rowsVal.length, 256); i++) {
          const row = rowsVal[i];
          const prefix = `results[${i}]`;
          if (!isRecord(row)) {
            findings.push({ stage: 'results', level: 'error', reason: `${prefix} 不是对象` });
            continue;
          }
          const get = (k) => readFieldPath(row, resultFields[k]);
          if (positiveId(get('experimentId')) !== Number(experimentId)) {
            findings.push({ stage: 'results', level: 'error', reason: `${prefix}.${resultFields.experimentId} 与实验 ID ${experimentId} 不匹配（${describeType(get('experimentId'))}）` });
          }
          if (version && positiveId(get('version')) !== version) {
            findings.push({ stage: 'results', level: 'error', reason: `${prefix}.${resultFields.version} 与详情 current_version (${version}) 不匹配（${describeType(get('version'))}）` });
          }
          if (code && get('code') !== code) {
            findings.push({ stage: 'results', level: 'error', reason: `${prefix}.${resultFields.code} 与详情 code 不匹配（${describeType(get('code'))}）` });
          }
          const rowBatch = get('batchId');
          const rowBatchStr = typeof rowBatch === 'string' || Number.isSafeInteger(rowBatch) ? String(rowBatch) : null;
          if (batchId && rowBatchStr !== batchId) {
            findings.push({ stage: 'results', level: 'error', reason: `${prefix}.${resultFields.batchId} 与详情 batch_id 不匹配（${describeType(rowBatch)}）` });
          }
          if (row.is_deleted || row.is_prediction || row.predicted === true) {
            findings.push({ stage: 'results', level: 'error', reason: `${prefix} 包含 is_deleted / is_prediction / predicted 标记` });
          }
          const metric = get('metric');
          const unit = get('unit');
          const value = get('value');
          if (typeof metric !== 'string' || !Object.hasOwn(METRIC_UNITS, metric)) {
            findings.push({
              stage: 'results',
              level: 'error',
              reason: `${prefix}.${resultFields.metric} 非支持指标（支持：${Object.keys(METRIC_UNITS).join(', ')}；实际：${describeType(metric)}）`,
            });
          } else if (unit !== METRIC_UNITS[metric]) {
            findings.push({
              stage: 'results',
              level: 'error',
              reason: `${prefix}.${resultFields.unit} 与指标 "${metric}" 要求单位 "${METRIC_UNITS[metric]}" 不符（实际：${describeType(unit)}）`,
            });
          }
          if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || (unit === '%' && value > 100)) {
            findings.push({
              stage: 'results',
              level: 'error',
              reason: `${prefix}.${resultFields.value} 不是有效范围的 JSON 数值（字符串数字不会自动转换；实际：${describeType(value)}）`,
            });
          }
          const recordId = get('recordId');
          const updateId = get('updateId');
          if (recordId == null || !ID_TEXT_RE.test(String(recordId))) {
            findings.push({ stage: 'results', level: 'error', reason: `${prefix}.${resultFields.recordId} 缺失或非安全标识` });
          }
          if (updateId == null || !ID_TEXT_RE.test(String(updateId))) {
            findings.push({ stage: 'results', level: 'error', reason: `${prefix}.${resultFields.updateId} 缺失或非安全标识` });
          }
          const obs = parseTimestamp(get('observedAt'), offset, now);
          const upd = parseTimestamp(get('updatedAt'), offset, now);
          if (!obs.ok) findings.push({ stage: 'results', level: 'error', reason: `${prefix}.${resultFields.observedAt} 无效：${obs.reason}` });
          if (!upd.ok) findings.push({ stage: 'results', level: 'error', reason: `${prefix}.${resultFields.updatedAt} 无效：${upd.reason}` });
          if (obs.ok && upd.ok && upd.value < obs.value) {
            findings.push({ stage: 'results', level: 'error', reason: `${prefix} updatedAt 早于 observedAt` });
          }
          if (obs.ok && executedAt?.ok && obs.value < executedAt.value) {
            findings.push({ stage: 'results', level: 'error', reason: `${prefix} observedAt 早于实验 executed_at` });
          }
          if (recordId != null && updateId != null && obs.ok && upd.ok && typeof metric === 'string') {
            const rid = String(recordId);
            const uid = String(updateId);
            if (ids.has(rid) && ids.get(rid) !== metric) {
              findings.push({ stage: 'results', level: 'error', reason: `${prefix} 同一 recordId 跨指标复用` });
            }
            if (updates.has(`${rid}|${uid}`)) {
              findings.push({ stage: 'results', level: 'error', reason: `${prefix} 同一 recordId 存在重复 updateId` });
            }
            if (times.has(`${rid}|${upd.value}`)) {
              findings.push({ stage: 'results', level: 'error', reason: `${prefix} 同一 recordId 存在相同 updatedAt` });
            }
            ids.set(rid, metric);
            updates.add(`${rid}|${uid}`);
            times.add(`${rid}|${upd.value}`);
          }
        }
      }
    }
  }

  if (forecastFields) {
    const planRows = readFieldPath(detail, forecastFields.rows);
    if (planRows !== undefined && !Array.isArray(planRows)) {
      findings.push({
        stage: 'forecast',
        level: 'warn',
        reason: `详情事前预测路径 "${forecastFields.rows}" 未命中数组（实际：${describeType(planRows)}）`,
      });
    }
  }

  return {
    findings,
    snapshotPreview: {
      experimentId: Number(experimentId),
      status,
      terminal,
      hasCode: !!code,
      version,
      hasBatchId: !!batchId,
      hasCompletedAt: completedAt.ok,
    },
  };
}

export function diagnoseReceiptSample(rawText, expectedKey) {
  const issues = [];
  let value;
  try {
    value = JSON.parse(rawText);
  } catch {
    return { valid: false, kind: 'invalid', issues: ['回执样本不是合法 UTF-8 JSON'] };
  }
  if (!isRecord(value)) return { valid: false, kind: 'invalid', issues: ['回执顶层必须是 JSON 对象'] };
  const keyCount = rawText.match(/"(?:[^"\\]|\\.)*"\s*:/g)?.length ?? 0;

  if (typeof value.request_id !== 'string' || !UUID_V4_RE.test(value.request_id)) {
    issues.push('request_id 必须是小写 UUID v4');
  } else if (expectedKey && value.request_id !== expectedKey) {
    issues.push('request_id 与期望幂等键不一致');
  }

  if (value.success === false) {
    const keys = Object.keys(value).sort().join(',');
    if (keys !== 'rejected,request_id,success') {
      issues.push(`拒绝回执仅允许字段 [success, request_id, rejected]，实际为 [${keys}]`);
    }
    if (value.rejected !== true) issues.push('拒绝回执必须包含 rejected: true');
    if (keyCount !== 3) issues.push(`JSON 键计数为 ${keyCount}（期望 3，防重复键）`);
    return { valid: issues.length === 0, kind: 'rejected', issues };
  }

  if (value.success !== true) {
    issues.push('success 必须为布尔值 true 或 false');
    return { valid: false, kind: 'invalid', issues };
  }

  const topKeys = Object.keys(value).sort().join(',');
  if (topKeys !== 'data,request_id,success') {
    issues.push(`成功回执顶层仅允许 [success, request_id, data]，实际为 [${topKeys}]`);
  }
  if (!isRecord(value.data)) {
    issues.push('data 必须是对象');
  } else {
    const dataKeys = Object.keys(value.data).sort().join(',');
    if (dataKeys !== 'code,current_version,id,status') {
      issues.push(`data 仅允许 [id, code, current_version, status]，实际为 [${dataKeys}]`);
    }
    if (!Number.isSafeInteger(value.data.id) || value.data.id <= 0) issues.push('data.id 必须是正安全整数');
    if (!Number.isSafeInteger(value.data.current_version) || value.data.current_version <= 0) {
      issues.push('data.current_version 必须是正安全整数');
    }
    if (value.data.status !== 'DRAFT') issues.push(`data.status 必须严格等于 "DRAFT"`);
    if (typeof value.data.code !== 'string' || !ID_TEXT_RE.test(value.data.code)) {
      issues.push('data.code 必须是 1–96 字符的安全编码（首字符字母或数字）');
    }
  }
  if (keyCount !== 7) issues.push(`JSON 键计数为 ${keyCount}（期望 7，检查是否有多余键或重复键）`);
  return { valid: issues.length === 0, kind: 'created', issues };
}

export async function runLiveReadOnlyProbe({ env = process.env, experimentId, fetchImpl = globalThis.fetch }) {
  const report = inspectConfiguration(env);
  if (!report.summary.accsConfigured) {
    return {
      ...report,
      live: {
        executed: false,
        reason: 'ACCS 只读配置未就绪，跳过联网探测。',
      },
    };
  }

  const captured = new Map();
  const trace = [];
  const wrappedFetch = async (url, init) => {
    const start = Date.now();
    const u = new URL(url);
    try {
      const response = await fetchImpl(url, init);
      const elapsedMs = Date.now() - start;
      const contentType = response.headers?.get?.('content-type') ?? '';
      const cloned = typeof response.clone === 'function' ? response.clone() : null;
      if (cloned && response.ok && /^application\/(?:[a-z0-9.+-]+\+)?json/i.test(contentType)) {
        try {
          captured.set(u.pathname + u.search, await cloned.json());
        } catch {
          // Ignore non-JSON capture failure; middleware handles authoritative parsing.
        }
      }
      trace.push({
        method: init?.method || 'GET',
        path: u.pathname + u.search,
        httpStatus: response.status,
        redirected: !!response.redirected,
        elapsedMs,
      });
      return response;
    } catch (err) {
      trace.push({
        method: init?.method || 'GET',
        path: u.pathname + u.search,
        httpStatus: 0,
        error: err?.name === 'AbortError' ? 'timeout/aborted' : 'network-error',
        elapsedMs: Date.now() - start,
      });
      throw err;
    }
  };

  const live = { executed: true, list: null, detail: null, monitor: null, findings: [], trace };

  // 1. Always probe read-only list endpoint (pageSize=3)
  const listRes = await invokeAccsMiddleware({
    path: '/__synapse/accs/experiments?current=1&pageSize=3',
    env,
    fetchImpl: wrappedFetch,
  });
  live.list = {
    status: listRes.status,
    ok: listRes.status === 200,
    total: listRes.status === 200 ? listRes.json?.total ?? 0 : null,
    sampleIds: listRes.status === 200 ? (listRes.json?.data ?? []).map((x) => x.id) : [],
    error: listRes.status === 200 ? null : listRes.json?.error ?? '列表读取失败',
  };

  const targetId = experimentId ? Number(experimentId) : live.list.sampleIds[0];
  if (targetId && Number.isSafeInteger(targetId) && targetId > 0) {
    const detailRes = await invokeAccsMiddleware({
      path: `/__synapse/accs/experiments/${targetId}`,
      env,
      fetchImpl: wrappedFetch,
    });
    live.detail = {
      experimentId: targetId,
      status: detailRes.status,
      ok: detailRes.status === 200,
      nodeCount: detailRes.status === 200 ? detailRes.json?.nodes?.length ?? 0 : null,
      edgeCount: detailRes.status === 200 ? detailRes.json?.edges?.length ?? 0 : null,
      error: detailRes.status === 200 ? null : detailRes.json?.error ?? '详情投影失败',
    };

    const monitorRes = await invokeAccsMiddleware({
      path: `/__synapse/accs/experiments/${targetId}/monitor`,
      env,
      fetchImpl: wrappedFetch,
    });
    live.monitor = {
      experimentId: targetId,
      status: monitorRes.status,
      ok: monitorRes.status === 200,
      resultState: monitorRes.status === 200 ? monitorRes.json?.resultState : null,
      experimentStatus: monitorRes.status === 200 ? monitorRes.json?.status : null,
      terminal: monitorRes.status === 200 ? monitorRes.json?.terminal : null,
      stepCount: monitorRes.status === 200 ? monitorRes.json?.steps?.length ?? 0 : null,
      resultCount: monitorRes.status === 200 ? monitorRes.json?.results?.length ?? 0 : null,
      forecastCount: monitorRes.status === 200 ? monitorRes.json?.forecasts?.length ?? 0 : null,
      error: monitorRes.status === 200 ? null : monitorRes.json?.error ?? '监测读取失败',
    };

    const detailRaw = captured.get(`/base-api/experiment/experiment/${targetId}/`);
    const stepsRaw = captured.get(`/base-api/experiment/latest_step_status/?experiment_id=${targetId}`);
    const resultRoute = report.policy.resultPath?.replace('{id}', String(targetId));
    const resultsRaw = resultRoute ? captured.get(resultRoute) : undefined;
    if (detailRaw) {
      live.findings = diagnoseMonitorPayloads({
        experimentId: targetId,
        detail: detailRaw,
        steps: stepsRaw,
        results: resultsRaw,
        env,
      }).findings;
    }
  }

  return { ...report, live };
}

export async function runSampleProbe({ env = process.env, experimentId, detail, steps, results, receiptText, receiptKey }) {
  const mergedEnv = {
    SYNAPSE_ACCS_ORIGIN: env.SYNAPSE_ACCS_ORIGIN || 'http://127.0.0.1:1',
    SYNAPSE_ACCS_ALLOW_ANONYMOUS: env.SYNAPSE_ACCS_TOKEN ? env.SYNAPSE_ACCS_ALLOW_ANONYMOUS : '1',
    ...env,
  };
  const cfg = inspectConfiguration(env);
  const sampleReport = { monitor: null, findings: [], receipt: null };

  if (detail) {
    const id = Number(experimentId ?? detail.id ?? 1);
    const resultRoute = cfg.policy.resultPath?.replace('{id}', String(id));
    const sampleFetch = async (url) => {
      const u = new URL(url);
      const p = u.pathname + u.search;
      let payload = null;
      if (p === `/base-api/experiment/experiment/${id}/`) payload = detail;
      else if (p === `/base-api/experiment/latest_step_status/?experiment_id=${id}`) {
        payload = steps ?? { success: true, total: 0, data: [] };
      } else if (resultRoute && p === resultRoute) {
        payload = results ?? { success: true, total: 0, data: [] };
      }
      if (!payload) return new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } });
      return new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const res = await invokeAccsMiddleware({
      path: `/__synapse/accs/experiments/${id}/monitor`,
      env: mergedEnv,
      fetchImpl: sampleFetch,
    });
    sampleReport.monitor = { status: res.status, snapshot: res.status === 200 ? res.json : null, error: res.status === 200 ? null : res.json?.error };
    sampleReport.findings = diagnoseMonitorPayloads({
      experimentId: id,
      detail,
      steps,
      results,
      env,
    }).findings;
  }

  if (receiptText !== undefined) {
    sampleReport.receipt = diagnoseReceiptSample(receiptText, receiptKey);
  }

  return { ...cfg, sample: sampleReport };
}

function parseCliArgs(argv) {
  const opts = {
    json: false,
    live: false,
    id: undefined,
    config: undefined,
    sampleDetail: undefined,
    sampleSteps: undefined,
    sampleResults: undefined,
    sampleReceipt: undefined,
    receiptKey: undefined,
    help: false,
  };
  const args = argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--json') opts.json = true;
    else if (a === '--live') opts.live = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--id') opts.id = args[++i];
    else if (a === '--config') opts.config = args[++i];
    else if (a === '--sample-detail') opts.sampleDetail = args[++i];
    else if (a === '--sample-steps') opts.sampleSteps = args[++i];
    else if (a === '--sample-results') opts.sampleResults = args[++i];
    else if (a === '--sample-receipt') opts.sampleReceipt = args[++i];
    else if (a === '--receipt-key') opts.receiptKey = args[++i];
    else throw new Error(`未知参数: ${a}`);
  }
  return opts;
}

function formatTextReport(result) {
  const lines = [];
  const badge = { ok: '[OK]   ', warn: '[WARN] ', error: '[FAIL] ', unset: '[OFF]  ' };
  lines.push('=== Synapse 企业 ACCS 与草稿网关联调诊断报告（只读脱敏） ===');
  lines.push(
    `状态摘要: ACCS读取=${result.summary.accsConfigured ? '就绪' : '未就绪'} | 实测监测=${result.summary.monitorConfigured ? '就绪' : '未启用'} | 草稿提交=${result.summary.submitConfigured ? '就绪' : '关闭'} | 回执对账=${result.summary.canLookupReceipt ? '就绪' : '未启用'}`,
  );
  if (result.summary.submitIdentityPrefix) {
    lines.push(`提交目标指纹前缀: ${result.summary.submitIdentityPrefix}…`);
  }
  if (result.summary.submitError) {
    lines.push(`[FAIL] 草稿提交模块校验: ${result.summary.submitError}`);
  }
  lines.push('\n1. 环境与契约静态检查:');
  for (const c of result.checks) {
    lines.push(`  ${badge[c.status] || '[INFO] '} ${c.scope.padEnd(7)} ${c.name}: ${c.detail}`);
    if (c.hint) lines.push(`           建议: ${c.hint}`);
  }

  if (result.sample) {
    lines.push('\n2. 离线样本契约核验:');
    if (result.sample.monitor) {
      const m = result.sample.monitor;
      if (m.snapshot) {
        lines.push(
          `  monitor HTTP ${m.status} -> status=${m.snapshot.status}, terminal=${m.snapshot.terminal}, resultState=${m.snapshot.resultState}, steps=${m.snapshot.steps.length}, results=${m.snapshot.results.length}, forecasts=${m.snapshot.forecasts.length}`,
        );
      } else {
        lines.push(`  monitor HTTP ${m.status} -> 失败: ${m.error}`);
      }
    }
    for (const f of result.sample.findings) {
      lines.push(`  [${f.level.toUpperCase()}] (${f.stage}) ${f.reason}${f.hint ? ' | ' + f.hint : ''}`);
    }
    if (result.sample.receipt) {
      const r = result.sample.receipt;
      lines.push(`  回执样本 (${r.kind}): ${r.valid ? '通过' : '不通过'}`);
      for (const issue of r.issues) lines.push(`    - ${issue}`);
    }
  }

  if (result.live) {
    lines.push('\n2. 只读实时探测:');
    if (!result.live.executed) {
      lines.push(`  跳过: ${result.live.reason}`);
    } else {
      const l = result.live.list;
      lines.push(
        `  列表读取: HTTP ${l.status} ${l.ok ? `(total=${l.total}, sampleIds=${l.sampleIds.join(',') || '无'})` : l.error}`,
      );
      if (result.live.detail) {
        const d = result.live.detail;
        lines.push(
          `  详情投影 (#${d.experimentId}): HTTP ${d.status} ${d.ok ? `(nodes=${d.nodeCount}, edges=${d.edgeCount})` : d.error}`,
        );
      }
      if (result.live.monitor) {
        const m = result.live.monitor;
        lines.push(
          `  实测监测 (#${m.experimentId}): HTTP ${m.status} ${m.ok ? `(status=${m.experimentStatus}, resultState=${m.resultState}, steps=${m.stepCount}, results=${m.resultCount}, forecasts=${m.forecastCount})` : m.error}`,
        );
      }
      if (result.live.findings?.length) {
        lines.push('  字段级诊断归因:');
        for (const f of result.live.findings) {
          lines.push(`    [${f.level.toUpperCase()}] (${f.stage}) ${f.reason}`);
        }
      }
      if (result.live.trace?.length) {
        lines.push('  只读请求耗时轨迹:');
        for (const t of result.live.trace) {
          lines.push(`    ${t.method} ${t.path} -> HTTP ${t.httpStatus} (${t.elapsedMs}ms)${t.error ? ' [' + t.error + ']' : ''}`);
        }
      }
    }
  }
  return lines.join('\n');
}

async function main() {
  const opts = parseCliArgs(process.argv);
  if (opts.help) {
    console.log(`用法: npm run accs:probe -- [选项]
  --config <station.json>        加载外部 JSON 配置合并至当前进程环境（仅内存读取，不打印凭据）
  --live                         执行只读 GET 列表/详情/监测探测（永不发送 POST 写请求）
  --id <experimentId>            与 --live 联用或配合离线样本指定目标实验 ID
  --sample-detail <file.json>    使用离线脱敏详情样本测试映射
  --sample-steps <file.json>     配合 --sample-detail 测试步骤状态样本
  --sample-results <file.json>   配合 --sample-detail 测试实测结果样本与字段映射
  --sample-receipt <file.json>   校验草稿创建/对账回执 JSON 是否符合 synapse.accs.draft.v1 契约
  --receipt-key <uuid-v4>        校验回执中的 request_id 一致性
  --json                         以 JSON 输出脱敏诊断报告`);
    return;
  }

  let env = { ...process.env };
  if (opts.config) {
    const extra = JSON.parse(await readFile(resolve(opts.config), 'utf8'));
    if (!isRecord(extra)) throw new Error('--config 文件必须是 JSON 对象');
    for (const [k, v] of Object.entries(extra)) {
      if (typeof v === 'string') env[k] = v;
      else if (typeof v === 'number' || typeof v === 'boolean') env[k] = String(v);
    }
  }

  let result;
  if (opts.sampleDetail || opts.sampleReceipt) {
    const detail = opts.sampleDetail ? JSON.parse(await readFile(resolve(opts.sampleDetail), 'utf8')) : undefined;
    const steps = opts.sampleSteps ? JSON.parse(await readFile(resolve(opts.sampleSteps), 'utf8')) : undefined;
    const results = opts.sampleResults ? JSON.parse(await readFile(resolve(opts.sampleResults), 'utf8')) : undefined;
    const receiptText = opts.sampleReceipt ? await readFile(resolve(opts.sampleReceipt), 'utf8') : undefined;
    result = await runSampleProbe({
      env,
      experimentId: opts.id,
      detail,
      steps,
      results,
      receiptText,
      receiptKey: opts.receiptKey,
    });
  } else if (opts.live || opts.id) {
    result = await runLiveReadOnlyProbe({ env, experimentId: opts.id });
  } else {
    result = inspectConfiguration(env);
  }

  console.log(opts.json ? JSON.stringify(result, null, 2) : formatTextReport(result));
  const hasHardError =
    result.summary.errorCount > 0 ||
    (result.sample?.receipt && !result.sample.receipt.valid) ||
    (result.sample?.findings?.some((f) => f.level === 'error') ?? false) ||
    (result.live?.executed && (!result.live.list?.ok || (result.live.monitor && !result.live.monitor.ok)));
  if (hasHardError) process.exitCode = 1;
}

if (resolve(process.argv[1] || '') === resolve(fileURLToPath(import.meta.url))) {
  await main();
}
