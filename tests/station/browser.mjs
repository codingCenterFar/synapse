// Run manually from the project root after building the station UI.
// node tests/station/browser.mjs [--headed] [--record] [--approval | --autonomy | --campaign | --program | --frontier]
// Add --trio to --program for three independent targets and a manual override.
// Optional QA_STATION_PORT, QA_ACCS_PORT, QA_CHROME, QA_WAIT_MS.
// No external service, persistent data directory or existing Chrome profile.
import { chromium, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const project = fileURLToPath(new URL('../../', import.meta.url));
const seminar = process.argv.includes('--seminar');
let freshBrowser;
const frontier = process.argv.includes('--frontier');
const program = seminar || frontier || process.argv.includes('--program');
const trio = program && process.argv.includes('--trio');
const count = trio ? 3 : 2;
const campaign = program || process.argv.includes('--campaign');
const autonomy = !campaign && process.argv.includes('--autonomy');
const approval = campaign || autonomy || process.argv.includes('--approval');
const roundCents = 12500;
function recordFlag() {
  return process.argv.includes('--record');
}
const out = join(
  project,
  'test-results',
  seminar
    ? 'seminar'
    : frontier
      ? 'frontier-station'
      : program
        ? 'program'
        : campaign
          ? 'campaign'
          : autonomy
            ? 'autonomy'
            : approval
              ? 'approval'
              : 'station',
  seminar && !recordFlag()
    ? frontier
      ? 'linked'
      : 'quick'
    : trio
      ? 'trio'
      : process.argv.includes('--record')
        ? 'film'
        : 'screens',
);
const port = Number(
  process.env.QA_STATION_PORT || (program ? 4370 : campaign ? 4358 : autonomy ? 4348 : 4318),
);
const labPort = Number(
  process.env.QA_ACCS_PORT || (program ? 5340 : campaign ? 5320 : autonomy ? 5310 : 5197),
);
const timeout = Number(process.env.QA_WAIT_MS || 360000);
const base = 'http://127.0.0.1:' + port;
const stationURL = base + '/#space/station';
const size = { width: 1536, height: 978 };
const record = process.argv.includes('--record');
const chrome = process.env.QA_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const secret = () => randomBytes(32).toString('hex');
const login = secret(),
  accsToken = secret(),
  hookToken = secret(),
  reviewKeys = [secret(), secret()];
const sessionToken = secret(),
  writeToken = secret(),
  receipts = new Map(),
  posts = [];
let lookups = 0;
const secrets = [sessionToken, writeToken, login, accsToken, hookToken, ...reviewKeys];
const modelNames = ['Station-Atlas', 'Station-Lumen'];
const shots = [],
  alarms = [],
  modelCalls = [],
  events = [],
  browserErrors = [],
  requests = [];
const servers = new Set();
let temp,
  env,
  child,
  context,
  page,
  stopping,
  offline = false;
let stage = '准备隔离环境',
  log = '';
const stamp = () => new Date().toISOString();
function clean(raw) {
  let text = String(raw ?? '');
  for (const s of secrets) text = text.replaceAll(s, '[redacted]');
  return text
    .replace(/(?:Bearer|Token)\s+[^\s]+/g, '[redacted]')
    .replace(/[a-f0-9]{40,}/gi, '[redacted]')
    .slice(0, 700);
}
function report(message, info) {
  console.log(stamp(), message, info ? JSON.stringify(info) : '');
}
function step(label) {
  stage = label;
  report(label);
}
function check(ok, message) {
  if (!ok) throw Error(message);
}
async function until(label, condition, ms = 35000, interval = 350) {
  const due = Date.now() + ms;
  do {
    check(!stopping, '验收已中止');
    if (child && (child.exitCode !== null || child.signalCode !== null))
      throw Error('工作台已退出 ' + clean(log.slice(-560)));
    if (alarms.length) throw Error(alarms.at(-1));
    const result = await condition();
    if (result) return result;
    await sleep(interval);
  } while (Date.now() < due);
  throw Error('等待超时 · ' + label);
}
function json(res, body, status = 200) {
  if (!res.destroyed)
    res
      .writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      .end(JSON.stringify(body));
}
async function payload(req) {
  let text = '';
  req.setEncoding('utf8');
  for await (const chunk of req) {
    text += chunk;
    check(text.length < 65536, '测试请求超限');
  }
  check(!secrets.some((s) => text.includes(s)), '不应将鉴权信息写入服务请求体');
  return JSON.parse(text);
}
async function listen(port, handler) {
  const server = createServer(async (req, res) => {
    try {
      await handler(req, res);
    } catch (error) {
      alarms.push(clean(error.message));
      json(res, {}, 400);
    }
  });
  server.listen({ host: '127.0.0.1', port, exclusive: true });
  await once(server, 'listening');
  servers.add(server);
  return 'http://127.0.0.1:' + server.address().port;
}
async function closeServer(server) {
  if (!server.listening) return;
  const closed = once(server, 'close');
  server.close();
  server.closeAllConnections();
  await closed;
  servers.delete(server);
}
async function freePort(n) {
  const probe = createServer();
  probe.listen({ port: n, host: '127.0.0.1', exclusive: true });
  await once(probe, 'listening');
  await closeServer(probe);
}

// Synthetic lab and callback services remain in THIS process during the
// clean restarts of the workbench. Only approval-enabled fixtures accept DRAFT submissions on loopback.
const draftReads = new Map(),
  resultReads = new Map();
const submittedPaths = new Set();
let projectId, programLeader, selection;
const projectOrigins = new Map();
const experiments = (campaign ? [] : approval ? [7301, 7302] : [7301, 7302, 7303]).map((id, i) => ({
  id,
  code: 'EX-TEST-' + id,
  name: i === 2 ? '下一轮 · 对照实验' : i ? '平行复核 · 二号实验' : '平行复核 · 一号实验',
  batch: 402 + i,
  start: Date.now() - 600000,
  at: Date.now() - 1000,
  observed: null,
  value: null,
  version: 0,
}));
function finish(index, value) {
  const row = experiments[index];
  row.observed ??= Date.now() - 100;
  row.at = Date.now() - 5;
  row.value = value;
  row.version++;
  report('模拟记录更新', { experiment: row.id, revision: row.version, value });
}
const table = (data) => ({ success: true, total: data.length, data });
const iso = (n) => new Date(n).toISOString();
function detail(row) {
  const done = !!row.version;
  return {
    id: row.id,
    name: row.name,
    code: row.code,
    status: done ? 'COMPLETED' : row.created ? 'DRAFT' : 'RUNNING',
    batch_id: row.created && !done ? null : row.batch,
    current_version: 2,
    template_version: 1,
    is_deleted: false,
    created_at: iso(row.start - 120000),
    executed_at: row.created && !done ? null : iso(row.start),
    completed_at: done ? iso(row.observed + 5) : null,
    updated_at: iso(row.at),
    category: null,
    module_nodes: [],
    tags: [],
  };
}
async function laboratory(req, res) {
  if (approval && req.url === '/base-api/experiment/drafts/') {
    check(
      req.method === 'POST' && req.headers.authorization === 'Bearer ' + writeToken && !req.headers.cookie,
      '错误的创建鉴权或方法',
    );
    const input = await payload(req);
    const key = input.request_id;
    check(key === req.headers['idempotency-key'] && key && !receipts.has(key), '提交重复或缺失幂等键');
    check(
      input.status === 'DRAFT' &&
        input.intent === 'create_draft' &&
        input.contract ===
          (campaign && posts.length < count ? 'synapse.accs.initial-draft.v1' : 'synapse.accs.draft.v1'),
      '非草稿请求',
    );
    check(
      !/device|execute|schedule|parameters|module_nodes|api_key|forecast/i.test(JSON.stringify(input)),
      '携带不需要的执行或预测信息',
    );
    const d = input.draft;
    const id = 7303 + posts.length;
    if (autonomy) {
      check(offline && id <= 7304, '浏览器开启期间或达标后仍在请求新实验');
      check(d.origin.record_id === 'OBS-' + (id - 1) && d.origin.update_id === 'v1', '提交与来源实测不符');
    }
    check(
      d.steps.length > 0 && d.steps.every((s) => s.sources.length > 0) && d.target.smiles,
      '草稿缺少目标或步骤来源',
    );
    if (campaign) {
      check(id <= 7303 + count, '超过授权额度');
      if (id < 7303 + count) {
        check(
          d.round === 1 &&
            (program
              ? d.origin.campaign_id !== projectId && !projectOrigins.has(d.origin.campaign_id)
              : d.origin.campaign_id === projectId) &&
            d.origin.branch_id === (program || id === 7303 ? 'A1' : 'B1') &&
            Object.keys(d.origin).length === 2,
          '首代请求错误地绑定了旧实验或错误的分支',
        );
        if (program) {
          check(
            !offline &&
              d.origin.campaign_id &&
              !Array.from(projectOrigins.values()).some((row) => row.smiles === d.target.smiles),
            '首代项目重复或无法追溯',
          );
          projectOrigins.set(d.origin.campaign_id, { id, smiles: d.target.smiles });
        }
      } else {
        const parent = program ? programLeader : experiments.find((row) => row.id === 7303);
        check(
          parent &&
            (offline || trio) &&
            d.round === 2 &&
            d.origin.experiment_id === parent.id &&
            d.origin.record_id === 'OBS-' + parent.id &&
            d.origin.update_id === 'v1' &&
            d.origin.batch_id === String(parent.batch) &&
            (!program || d.target.smiles === programLeader.smiles),
          '派生草稿未绑定优胜分支的实测',
        );
      }
      const key = JSON.stringify(d.steps.map((s) => JSON.stringify([s.output, [...s.inputs].sort()])).sort());
      check(!submittedPaths.has(key), '重复结构占用预算');
      submittedPaths.add(key);
    } else check(d.origin.experiment_id === id - 1 && d.round === id - 7301, '草稿来源或轮次错误');
    const row = {
      id,
      code: 'EX-TEST-' + id,
      name: d.name,
      batch: 402 + posts.length + 2,
      start: Date.now() - 500,
      at: Date.now() - 20,
      observed: null,
      value: null,
      version: 0,
      created: true,
    };
    experiments.push(row);
    posts.push({
      id,
      origin: d.origin.experiment_id ?? d.origin.branch_id,
      round: d.round,
      steps: d.steps.length,
      sources: d.steps[0].sources.length,
      ...(autonomy || campaign ? { at: stamp(), offline } : {}),
    });
    const receipt = {
      success: true,
      request_id: key,
      data: { id, code: row.code, status: 'DRAFT', current_version: 2 },
    };
    receipts.set(key, receipt);
    report('本机网关创建草稿', posts.at(-1));
    if (!campaign && !autonomy && posts.length === 1) return json(res, {}, 503);
    await sleep(950);
    return json(res, receipt, 201);
  }
  if (approval && req.url.startsWith('/base-api/experiment/receipts/')) {
    check(req.method === 'GET' && req.headers.authorization === 'Bearer ' + writeToken, '回执查询异常');
    const key = req.url.split('/').at(-2);
    check(receipts.has(key), '回执查询没有沿用原始请求号');
    lookups++;
    report('原请求号回执查询', { offline, lookups });
    return json(res, receipts.get(key));
  }
  check(
    req.method === 'GET' && req.headers.authorization === 'Bearer ' + accsToken,
    'ACCS 只读或授权校验失败',
  );
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname === '/base-api/experiment/experiment/') return json(res, table(experiments.map(detail)));
  const matched = /^\/base-api\/experiment\/experiment\/(730[123456])\/$/.exec(url.pathname);
  const row = experiments.find((x) => x.id === Number(matched?.[1] ?? url.searchParams.get('experiment_id')));
  if (!row) return json(res, {}, 404);
  const exp = detail(row);
  if (matched)
    return json(res, {
      ...exp,
      nodes: [],
      edges: [],
      forecasts:
        row.created && !row.version
          ? []
          : [
              {
                metric: 'yield',
                unit: '%',
                value: 85,
                tolerance: 5,
                forecast_at: iso(row.start - 120000),
                source: 'TEST-FC-' + row.id,
              },
            ],
    });
  if (url.pathname === '/base-api/experiment/latest_step_status/') {
    if (row.created && !row.version) {
      if ((campaign || autonomy) && offline) draftReads.set(row.id, (draftReads.get(row.id) ?? 0) + 1);
      return json(res, table([]));
    }
    const steps = ['资料核对', '实验记录', '观测复核'].map((name, i) => ({
      id: 'check-' + (i + 1),
      name,
      code: 'CHECK-' + (i + 1),
      experiment_id: row.id,
      current_version: 2,
      status: row.version || i === 0 ? 'COMPLETED' : i === 1 ? 'RUNNING' : 'PENDING',
    }));
    return json(res, table(steps));
  }
  if (url.pathname === '/base-api/experiment/results/') {
    check(!!row.version, '未完成时读取了实测接口');
    if ((campaign || autonomy) && offline) resultReads.set(row.id, (resultReads.get(row.id) ?? 0) + 1);
    return json(
      res,
      table([
        {
          id: 'OBS-' + row.id,
          update_id: 'v' + row.version,
          experiment_id: row.id,
          experiment_code: row.code,
          current_version: 2,
          batch_id: row.batch,
          metric: 'yield',
          unit: '%',
          value: row.value,
          observed_at: iso(row.observed),
          updated_at: iso(row.at),
        },
      ]),
    );
  }
  return json(res, {}, 404);
}
async function reviews(req, res) {
  const slot = ['/S1/v1/chat/completions', '/S2/v1/chat/completions'].indexOf(req.url);
  check(
    slot !== -1 && req.method === 'POST' && req.headers.authorization === 'Bearer ' + reviewKeys[slot],
    '独立网关鉴权或路径不符',
  );
  check(
    !req.headers.cookie && !Object.keys(req.headers).some((h) => h.startsWith('x-synapse-')),
    '站内推理不应收到浏览器凭据',
  );
  const body = await payload(req);
  check(body.model === modelNames[slot] && body.messages.length === 2, '模型与分工不匹配');
  const data = JSON.parse(body.messages[1].content);
  if (seminar && data.passages) {
    const { simulate } = await import('../seminar/scenario.mjs');
    const message = await simulate(data, slot, offline, frontier);
    return json(res, {
      model: body.model,
      choices: [{ message: { role: 'assistant', content: JSON.stringify(message) }, finish_reason: 'stop' }],
    });
  }
  const text = JSON.stringify(data);
  check(
    data.证据菜单?.Evidence &&
      data.证据菜单?.Steps &&
      (campaign
        ? text.includes(frontier ? '83.5' : '80') &&
          Object.keys(data.证据菜单).length === 4 &&
          (trio && posts.length === 3
            ? text.includes('56')
            : offline
              ? text.includes('68') && (program || text.includes('56'))
              : text.includes('尚无实测'))
        : text.includes('85') && /59|62|68/.test(text)),
    '没有收到偏差与可核对的方向菜单',
  );
  check(
    !/DEMO-|模拟题录|示例专利|聚酯薄膜|光学聚合物|EX-TEST-|TEST-FC-|OBS-730|730[1-6]|阿司匹林|SMILES|https?:\/\//i.test(
      text,
    ),
    '模型收到了实验号、目标或内部链接',
  );
  const choice = !campaign && slot && text.includes('68 %') ? 'Steps' : 'Evidence';
  modelCalls.push({ slot: 'S' + (slot + 1), at: stamp(), offline, choice });
  await sleep(300);
  const message = {
    choice,
    text:
      choice === 'Steps'
        ? '应比较更短路线。'
        : slot
          ? '建议逐步核查专利原文。'
          : '请核对原始文献的适用范围。',
  };
  json(res, {
    model: body.model,
    choices: [{ message: { role: 'assistant', content: JSON.stringify(message) }, finish_reason: 'stop' }],
  });
}
async function webhook(req, res) {
  check(
    req.method === 'POST' && req.url === '/notify' && req.headers.authorization === 'Bearer ' + hookToken,
    '通知网关认证或路径不符',
  );
  const value = await payload(req);
  check(
    Object.keys(value).every((k) => ['kind', 'task', 'request'].includes(k)) &&
      /^[A-F0-9]{8}$/.test(value.task) &&
      typeof req.headers['idempotency-key'] === 'string',
    '通知载荷或幂等标识不符',
  );
  check(!/EX-TEST|OBS-|7301|7302|阿司匹林|SMILES/.test(value.request), '通知不应包含实验内容');
  const event = { at: stamp(), kind: value.kind, task: value.task, offline };
  events.push(event);
  report('收到回环通知', event);
  res.writeHead(204).end();
}
async function prerequisites() {
  check(
    [port, labPort].every((n) => Number.isInteger(n) && n >= 1024 && n <= 65535) && port !== labPort,
    '测试端口无效',
  );
  check(Number.isFinite(timeout) && timeout >= 30000, 'QA_WAIT_MS 必须至少为 30000');
  check(
    existsSync(join(project, 'dist/index.html')) && existsSync(join(project, 'server/station-kernel.mjs')),
    '请先构建生产工作台和 station-kernel',
  );
  await freePort(port);
  temp = await mkdtemp(join(tmpdir(), 'synapse-station-qa-'));
  await mkdir(out, { recursive: true });
  const db = join(temp, 'db');
  await mkdir(db, { mode: 0o700 });
  const lab = await listen(labPort, laboratory);
  const gateway = await listen(0, reviews);
  const hook = await listen(0, webhook);
  const roster = modelNames.map((model, i) => ({
    id: 'S' + (i + 1),
    provider: 'compatible',
    model,
    baseUrl: gateway + '/S' + (i + 1) + '/v1',
    apiKeyEnv: 'SYNAPSE_STATION_KEY_' + (i + 1),
    skills: i ? ['process', 'literature'] : ['review', 'planning'],
  }));
  const paths = Object.fromEntries(
    ['PATH', 'HOME', 'TEMP', 'TMP', 'TMPDIR', 'USERPROFILE', 'LOCALAPPDATA', 'SystemRoot', 'LANG', 'LC_ALL']
      .filter((k) => process.env[k] !== undefined)
      .map((k) => [k, process.env[k]]),
  );
  env = {
    ...paths,
    SYNAPSE_PORT: String(port),
    SYNAPSE_NO_OPEN: '1',
    SYNAPSE_STATION_ENABLED: '1',
    ...(seminar ? { SYNAPSE_STATION_SEMINAR_ENABLED: '1' } : {}),
    SYNAPSE_STATION_DIR: db,
    SYNAPSE_STATION_TOKEN: approval ? sessionToken : login,
    ...(campaign ? { SYNAPSE_STATION_CAMPAIGN_ENABLED: '1' } : {}),
    ...(program ? { SYNAPSE_STATION_PROGRAM_ENABLED: '1' } : {}),
    ...(autonomy || campaign ? { SYNAPSE_STATION_ROUND_CAP_CENTS: String(roundCents) } : {}),
    ...(approval ? { SYNAPSE_STATION_APPROVER_TOKEN: login } : {}),
    SYNAPSE_STATION_MODELS: JSON.stringify(roster),
    SYNAPSE_STATION_KEY_1: reviewKeys[0],
    SYNAPSE_STATION_KEY_2: reviewKeys[1],
    SYNAPSE_STATION_WEBHOOK_URL: hook + '/notify',
    SYNAPSE_STATION_WEBHOOK_TOKEN: hookToken,
    SYNAPSE_LLM_PROVIDER: 'local',
    SYNAPSE_LLM_ALLOW_CLOUD: '0',
    SYNAPSE_LLM_ALLOWED_URLS: roster.map((x) => x.baseUrl).join(','),
    SYNAPSE_ACCS_ORIGIN: lab,
    ...(approval
      ? {
          SYNAPSE_STATION_SUBMIT_ENABLED: '1',
          SYNAPSE_STATION_SUBMIT_PATH: '/base-api/experiment/drafts/',
          SYNAPSE_STATION_SUBMIT_LOOKUP_PATH: '/base-api/experiment/receipts/{key}/',
          SYNAPSE_STATION_SUBMIT_TOKEN: writeToken,
        }
      : {}),
    SYNAPSE_ACCS_TOKEN: accsToken,
    SYNAPSE_ACCS_AUTH_SCHEME: 'Bearer',
    SYNAPSE_ACCS_RESULT_PATH: '/base-api/experiment/results/?experiment_id={id}',
    SYNAPSE_ACCS_FORECAST_FIELDS: '{}',
  };
}

async function start() {
  await freePort(port);
  log = '';
  const owner = spawn(process.execPath, ['server/intranet.mjs'], {
    cwd: project,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
  });
  child = owner;
  const append = (chunk) => {
    log = (log + String(chunk)).slice(-5000);
  };
  owner.stdout.on('data', append);
  owner.stderr.on('data', append);
  owner.once('error', () => alarms.push('启动工作台进程失败'));
  // Refuse to contact an older service on this port. Readiness must come
  // from the child process this script launched.
  await until('工作台启动', () => log.includes('Synapse') && log.includes('127.0.0.1:' + port), 35000, 150);
  const response = await fetch(base + '/__synapse/retro', {
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
  check(response.ok && (await response.json()).available, '本机路线模型不可用');
  const health = await fetch(base + '/__synapse/station/health', {
    headers: { 'x-synapse-station': '1' },
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
  check(health.ok && (await health.json()).enabled, '当前工作台未启用值守服务');
  report('本轮专用工作台已启动');
}
async function stop() {
  const owner = child;
  if (!owner) return;
  child = undefined;
  if (owner.exitCode !== null || owner.signalCode !== null || !owner.pid) return;
  const exited = once(owner, 'exit').catch(() => {});
  owner.kill('SIGTERM');
  const timer = setTimeout(() => {
    if (owner.exitCode !== null || owner.signalCode !== null) return;
    try {
      if (process.platform === 'win32') owner.kill('SIGKILL');
      else process.kill(-owner.pid, 'SIGKILL');
    } catch {
      /* The temporary service already exited. */
    }
  }, 10000);
  try {
    await exited;
  } finally {
    clearTimeout(timer);
  }
}
async function closeBrowser() {
  if (!context) return;
  const live = context;
  context = undefined;
  page = undefined;
  if (seminar) {
    await live.close();
    await freshBrowser.close();
    freshBrowser = undefined;
    offline = true;
    return;
  }
  if (frontier) {
    await live.close();
    offline = true;
    return;
  }
  await live.unrouteAll({ behavior: 'wait' }).catch(() => {});
  await Promise.all(live.pages().map((p) => p.close().catch(() => {})));
  await live.close();
  offline = true;
}
async function cleanup() {
  if (!stopping)
    stopping = (async () => {
      await closeBrowser().catch(() => {});
      await stop().catch(() => {});
      await Promise.allSettled([...servers].map(closeServer));
      if (temp) await rm(temp, { recursive: true, force: true, maxRetries: 4, retryDelay: 400 });
    })();
  return stopping;
}
for (const s of ['SIGINT', 'SIGTERM'])
  process.once(s, async () => {
    await cleanup();
    process.exit(130);
  });

const btn = (name, scope = page) => scope.getByRole('button', { name, exact: true }).first();
const field = (name, scope = page) => scope.getByLabel(name, { exact: true }).first();
const go = async (name, scope = page) => {
  await btn(name, scope).click();
  if (record) await page.waitForTimeout(380);
};
async function shot(name, delay = 750) {
  await page.waitForTimeout(delay);
  const stats = await page.evaluate(() => ({
    width: innerWidth,
    height: innerHeight,
    overflow: document.documentElement.scrollWidth - innerWidth,
    chips: document.querySelectorAll('.stn-unit,.cg-node,.kt-node,.uf-topic,.sm-node').length,
    renderer: (
      document.querySelector('.seminar-space') ??
      document.querySelector('.frontier-tree') ??
      document.querySelector('.knowledge-tree') ??
      document.querySelector('.campaign-space') ??
      document.querySelector('.station-space') ??
      document.querySelector('[data-renderer]')
    )?.dataset.renderer,
    timeline: document
      .querySelector(
        '[aria-label="研讨时间轴"],[aria-label="知识树时间轴"],[aria-label="研究记录时间轴"],[aria-label="值班记录时间轴"]',
      )
      ?.getAttribute('aria-valuetext')
      ?.slice(0, 90),
  }));
  await page.screenshot({ path: join(out, name + '.png'), mask: [page.locator('input[type="password"]')] });
  shots.push({ name, ...stats });
  report(name, stats);
}
async function openBrowser() {
  offline = false;
  const browserOptions = {
    headless: !process.argv.includes('--headed'),
    ...(existsSync(chrome) ? { executablePath: chrome } : {}),
    args: [
      '--enable-unsafe-swiftshader',
      '--disable-background-networking',
      '--disable-component-update',
      '--no-first-run',
      '--no-default-browser-check',
    ],
  };
  const profileOptions = {
    serviceWorkers: 'block',
    acceptDownloads: false,
    locale: 'zh-CN',
    viewport: size,
    deviceScaleFactor: record ? 1 : 1.5,
    ...(record ? { recordVideo: { dir: out, size } } : {}),
  };
  if (seminar) {
    freshBrowser = await chromium.launch(browserOptions);
    context = await freshBrowser.newContext(profileOptions);
  } else
    context = await chromium.launchPersistentContext(join(temp, 'profile'), {
      ...browserOptions,
      ...profileOptions,
    });
  await context.route('**/*', (route) => {
    const req = route.request();
    const u = new URL(req.url());
    if (!['http:', 'https:'].includes(u.protocol)) return route.continue();
    const readOnly = ['GET', 'HEAD'].includes(req.method());
    const allowed =
      readOnly ||
      (req.method() === 'POST' &&
        (['/__synapse/retro', '/__synapse/evidence', '/__synapse/assistant'].includes(u.pathname) ||
          u.pathname.startsWith('/__synapse/station/')));
    if (!allowed || u.origin !== base) {
      alarms.push('阻止了来源或用途不符的浏览器请求');
      return route.abort('blockedbyclient');
    }
    if (campaign && !readOnly && !(seminar && u.pathname.startsWith('/__synapse/station/seminars'))) {
      const path = u.pathname;
      const root = '/__synapse/station/' + (frontier ? 'discoveries' : program ? 'programs' : 'campaigns');
      const allowed =
        path === '/__synapse/station/login' ||
        path === root ||
        (projectId &&
          path === root + '/' + projectId &&
          (trio
            ? ['hold', 'unhold', 'prioritize']
            : program
              ? ['pause', 'resume']
              : ['pause', 'resume', 'plan']
          ).includes(req.postDataJSON().action));
      if (!allowed) {
        alarms.push('自动项目不应从浏览器调用其他业务接口');
        return route.abort('blockedbyclient');
      }
      if (path === root) {
        const { id, input, confirmed } = req.postDataJSON();
        if (frontier) {
          selection = req.postDataJSON().selection;
          check(
            selection && selection.sources.length === 8 && selection.designIds.length > 0,
            '选择来源数量错误',
          );
        }
        if (
          projectId ||
          !confirmed ||
          input?.budgetCents !== (program ? 62500 : 37500) ||
          !id ||
          (program && ('target' in input || 'smiles' in input || 'papers' in input || 'targets' in input))
        ) {
          alarms.push('重复授权或初始额度异常');
          return route.abort('blockedbyclient');
        }
        projectId = id;
      }
    }
    if (autonomy && !readOnly && u.pathname.startsWith('/__synapse/station/jobs/')) {
      const { action } = req.postDataJSON();
      if (action === 'approve' || action === 'direct') {
        alarms.push('自主流程不应由浏览器发起逐轮审核或指定方向');
        return route.abort('blockedbyclient');
      }
    }
    if (!readOnly) requests.push(u.pathname.replace(/\/[a-f0-9-]{36}$/, '/id'));
    return route.continue();
  });
  page = context.pages()[0] ?? (await context.newPage());
  page.setDefaultTimeout(22000);
  page.on('pageerror', (e) => {
    browserErrors.push(clean(e.message));
    report('浏览器错误', clean(e.message));
  });
}
async function clientState() {
  const result = await page.evaluate(async () => {
    const r = await fetch('/__synapse/station/state', {
      headers: { 'x-synapse-station': '1' },
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (!r.ok) return { status: r.status };
    const s = await r.json();
    return {
      status: 200,
      campaigns: s.campaigns,
      programs: s.programs,
      jobs: s.jobs,
      notices: s.notices,
      frames: s.frames,
      models: s.models,
    };
  });
  check(result.status === 200, '服务端状态读取失败 HTTP ' + result.status);
  check(
    Array.isArray(result.jobs) && Array.isArray(result.frames) && Array.isArray(result.notices),
    '状态数据不完整',
  );
  check(!secrets.some((s) => JSON.stringify(result).includes(s)), '状态泄露了密钥');
  return result;
}
async function waitJob(id, predicate, label, ms = 35000) {
  return until(
    label,
    async () => {
      const s = await clientState();
      const job = s.jobs.find((j) => j.experimentId === id);
      return job && predicate(job) ? job : null;
    },
    ms,
  );
}
async function choose(id) {
  const target = page.locator('.stn-unit[data-experiment="' + id + '"]').first();
  if (!autonomy) await target.waitFor({ state: 'visible' });
  if (autonomy || (approval && (await target.getAttribute('data-dispatch')) === 'pending')) {
    const sel = field('定位值班实验');
    await sel.waitFor({ state: 'visible' });
    const idx = (await sel.locator('option').allTextContents()).findIndex((v) => v.includes('#' + id));
    await sel.selectOption({ index: idx });
  } else await target.click();
  await expect(target).toHaveAttribute('aria-pressed', 'true', { timeout: 10000 });
}
async function seed() {
  step('通过正式页面和本机推理创建分支');
  await page.goto(base + '/#space/branches', { waitUntil: 'domcontentloaded' });
  await btn('固定三策略').waitFor();
  if (await btn('切换为深色玻璃态').isVisible()) await go('切换为深色玻璃态');
  await go('固定三策略');
  await field('多分支推理来源').selectOption('local');
  await field('多分支研究目标').fill('研究阿司匹林，优先综合评分');
  await go('启动多分支研究');
  const rows = await until(
    '本机多分支路线与草稿',
    async () => {
      const current = await page.evaluate(() => {
        const s = JSON.parse(sessionStorage.getItem('synapse.parallel.session.v1') ?? 'null');
        return s?.branches?.map((b) => ({
          id: b.id,
          status: b.run.status,
          api: b.run.result?.source === 'api',
          selected: !!b.run.selected,
          hasDraft: !!b.run.draft,
          evidence: !!b.run.bundle,
        }));
      });
      if (!current?.length || current.some((b) => b.status === 'running')) return false;
      return current;
    },
    timeout,
    700,
  );
  report('真实路线检查', rows);
  check(
    rows.filter((b) => b.api && b.hasDraft && b.selected && b.status === 'complete').length >= 2,
    '缺少两条可用于监测的真实分支',
  );
  await shot('01-real-branches');
}
async function enterStation(fromAssistant = false) {
  step('核对独立值守账号和空数据库');
  if (!fromAssistant) {
    if (campaign) await page.goto(stationURL, { waitUntil: 'domcontentloaded' });
    else await go('服务器值守');
  }
  await field('值守口令').waitFor({ state: 'visible' });
  await shot('02-auth');
  await field('值守口令').fill(login);
  await field('在此设备保持登录').check();
  await go('进入值守台');
  if (fromAssistant) await field('已核对研究目标与授权范围').waitFor();
  else if (campaign) await btn('退出值守台').waitFor();
  else await btn('接入实验').waitFor();
  const state = await clientState();
  if (campaign) check(!state.campaigns.length && !experiments.length, '新项目必须从空实验库启动');
  check(state.jobs.length === 0, '独立数据库应该为空');
  const session = (await context.cookies(base + '/__synapse/station/state')).find(
    (v) => v.name === 'synapse_station',
  );
  check(session?.httpOnly && session.expires > Date.now() / 1000, '未建立可跨浏览器重开的持久会话');
  await shot('03-station');
}
async function bind(index) {
  const id = experiments[index].id;
  step('核对并接入实验 ' + id);
  await go(index === 2 ? '接续下一轮' : '接入实验');
  const dialog = page
    .getByRole('dialog')
    .filter({ has: page.getByLabel('实验 ID', { exact: true }) })
    .first();
  await dialog.waitFor({ state: 'visible' });
  const target = field('研究分支', dialog);
  await expect
    .poll(() => target.locator('option:not([disabled])').count(), { timeout: 10000 })
    .toBeGreaterThanOrEqual(index === 2 ? 1 : 2);
  const values = await target
    .locator('option:not([disabled])')
    .evaluateAll((nodes) => nodes.map((n) => n.value));
  await target.selectOption(values[index === 2 ? 0 : index]);
  await field('实验 ID', dialog).fill(String(id));
  await go('读取实验', dialog);
  await field('检查间隔', dialog).selectOption('10');
  await field('设置目标阈值', dialog).check();
  await field('目标阈值', dialog).fill('80');
  const auto = dialog.getByRole('switch', { name: '自动复盘' });
  if ((await auto.getAttribute('aria-checked')) !== 'true') await auto.click();
  await field('已核对关联', dialog).check();
  if (!index) await shot('04-binding');
  await go('确认绑定', dialog);
  await dialog.waitFor({ state: 'hidden' });
  const job = await waitJob(id, (j) => !j.paused && j.phase === 'watching', '值守接入 ' + id);
  check(job.expected === 85 && job.version === 2, '未锁定计划或实验版本');
  return job;
}
async function replay() {
  step('持久 Chrome 会话回到值守时间轴');
  await openBrowser();
  await page.goto(stationURL, { waitUntil: 'domcontentloaded' });
  await btn('接入实验').waitFor({ timeout: 30000 });
  check(!(await field('值守口令').isVisible()), '重启后未保留登录状态');
  const state = await clientState();
  check(
    state.jobs.length === 2 && state.jobs.every((j) => j.phase === 'draft' && j.direction === 'Evidence'),
    '未恢复两份按证据核对的草稿',
  );
  check(state.frames.length >= 4, '回放记录数量不足');
  await choose(7301);
  await expect(page.locator('.station-space')).toHaveAttribute('data-structure', 'ready', { timeout: 12000 });
  await shot('08-resumed-drafts', 1100);
  const slider = field('值班记录时间轴');
  await slider.waitFor({ state: 'visible' });
  await go('上一条值班记录');
  await shot('09-history');
  await go('返回最新记录');
  await go('回放值班记录');
  await shot('10-replay', 1250);
  if (await btn('暂停值班回放').isVisible()) await go('暂停值班回放');
  if (await btn('返回最新记录').isEnabled()) await go('返回最新记录');
  await go('通知中心');
  await shot('11-notices');
  await go('标为已读');
  await until('标记未读通知', async () => (await clientState()).notices.some((n) => !!n.seen));
  await go('返回实验');
  await expect(btn('接入实验')).toBeEnabled();
  await go('接入实验');
  await expect(field('研究分支').locator('option:not([disabled])')).toHaveCount(2);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  // Clear any open inbox drawer and refresh naturally via the persisted session.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await btn('接入实验').waitFor();
  await choose(7302);
  await shot('12-second');
  await page.setViewportSize({ width: 390, height: 844 });
  await shot('13-mobile');
  await page.setViewportSize(size);
  await page.waitForTimeout(450);
  report('恢复后快照', {
    jobs: state.jobs.length,
    frames: state.frames.length,
    notices: state.notices.length,
  });
}
async function approveNext(parent, first) {
  const dialog = page.getByRole('dialog', { name: '审核下一轮方案' });
  const open = page.locator('.sv-dispatch').getByRole('button', { name: '审核下一轮方案' });
  if (first) {
    step('从通知进入审核，验证未确认时不会提交');
    await go('通知中心');
    await page
      .locator('.sv-notice > button')
      .filter({ hasText: '#7302' })
      .filter({ hasText: '查看审核单' })
      .click();
  } else await open.click();
  await dialog.waitFor({ state: 'visible' });
  await expect(btn('确认提交到 ACCS', dialog)).toBeDisabled();
  await shot(first ? '22-review' : '27-repeat');
  if (first) {
    await go('SMILES', dialog);
    await expect(dialog.locator('figure code').first()).toBeVisible();
    await go('结构图', dialog);
    await page.setViewportSize({ width: 390, height: 844 });
    await shot('23-mobile-review');
    await page.setViewportSize(size);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    check(posts.length === 0, '打开或关闭评审单即产生了写入');
    await open.click();
  }
  await field('已核对下一轮方案', dialog).check();
  await expect(btn('确认提交到 ACCS', dialog)).toBeEnabled();
  await go('确认提交到 ACCS', dialog);
  await dialog.waitFor({ state: 'hidden' });
  if (first) {
    await waitJob(7302, (j) => j.dispatch === 'uncertain', '丢失回执');
    await page.locator('.sv-dispatch[data-state=uncertain]').waitFor();
    await shot('24-uncertain', 250);
    check(posts.length === 1, '首次提交重复');
    step('回执丢失，停止服务并关闭浏览器后再重启服务');
    await stop();
    await closeBrowser();
    await start();
    await until('自动接续通知', () => events.some((e) => e.kind === 'linked' && e.offline), 65000);
    await openBrowser();
    await page.goto(stationURL, { waitUntil: 'domcontentloaded' });
    await choose(7302);
    await shot('25-reconnected', 1300);
    check(lookups === 1 && posts.length === 1, '丢失回执后未安全核对');
  } else {
    await until('正常提交成功', () => posts.length === 2);
    await shot('28-progress', 150);
  }
  const id = first ? 7303 : 7304;
  const j = await waitJob(id, (x) => x.phase === 'watching', '自动跟踪 ' + id);
  check(
    j.parent === parent.id &&
      j.round === parent.round + 1 &&
      !j.batchId &&
      j.expected === undefined &&
      j.goal.value === 80 &&
      j.interval === 10 &&
      j.auto,
    '下一轮身份、预测或跟踪配置异常',
  );
  if (!first) {
    await page.locator('.sv-dispatch[data-state=linked]').waitFor();
    await shot('31-growing', 430);
  }
  await go('查看下一轮 #' + id);
  await shot(first ? '26-child' : '29-third-round', 1150);
  return j;
}
// Use the actual form: no direct authorization, steering or approval API
// call from the harness. Ordinary station reads only run while Chrome is up.
async function grant(job, budget, amend = false) {
  await choose(job.experimentId);
  await go(amend ? '调整授权' : '设置自主授权');
  const dialog = page
    .getByRole('dialog')
    .filter({ has: page.getByLabel('已核对自主授权范围', { exact: true }) });
  await dialog.waitFor({ state: 'visible' });
  await field('目标方向', dialog).selectOption('gte');
  await field('目标值', dialog).fill('80');
  await field('总预算（元）', dialog).fill(String(budget));
  await field('最大新增轮次', dialog).fill('3');
  await field('路线步数上限', dialog).fill('6');
  await field('最低精确覆盖率', dialog).fill('0');
  await field('最低一致评审人数', dialog).selectOption('2');
  await field('允许相同反应结构', dialog).check();
  for (const direction of ['优先核查来源', '比较不同路径', '优先核对原料', '优先缩短路线']) {
    const button = btn(direction, dialog);
    if ((await button.getAttribute('aria-pressed')) === 'false') await button.click();
  }
  const confirm = amend ? '确认调整' : '确认并开启';
  await expect(btn(confirm, dialog)).toBeDisabled();
  await field('已核对自主授权范围', dialog).check();
  await expect(btn(confirm, dialog)).toBeEnabled();
  if (job.experimentId === 7302) await shot('08-autonomy-policy');
  await go(confirm, dialog);
  await dialog.waitFor({ state: 'hidden' });
  const authorized = await waitJob(
    job.experimentId,
    (j) => j.autonomy?.state === 'active' && j.autonomy.budgetCents === budget * 100,
    '授权单已生效',
  );
  const a = authorized.autonomy;
  check(
    a.anchorId === job.id &&
      a.goal.operator === 'gte' &&
      a.goal.value === 80 &&
      a.roundCents === roundCents &&
      a.maxRounds === 3 &&
      a.allowSame &&
      a.minReviewers === 2 &&
      a.directions.includes('Evidence') &&
      a.directions.includes('Steps'),
    '实际授权与输入不一致',
  );
  return a;
}
async function automaticResults(a) {
  step('关闭整个 Chrome，实测通过隔离实验网关更新');
  await closeBrowser();
  // Observe real traffic to the external fixtures only. Do not poll the
  // station, advance the scheduler manually or write the watch database.
  finish(0, 68);
  finish(1, 62);
  const expectedTask = a.id.slice(0, 8).toUpperCase();
  const quiet = () =>
    check(
      events.length <= 1 &&
        events.every((e) => e.kind === 'decision' && e.offline && e.task === expectedTask),
      '主线发出常规通知，或分歧通知不属于第一项授权',
    );
  let nextReport = Date.now() + 15000;
  const waitForLab = (label, predicate) =>
    until(
      label,
      () => {
        quiet();
        if (Date.now() >= nextReport) {
          nextReport = Date.now() + 15000;
          report(label, {
            reviews: modelCalls.length,
            created: posts.length,
            notifications: events.length,
            draftReads: Object.fromEntries(draftReads),
          });
        }
        return predicate();
      },
      timeout,
      250,
    );
  // The first DRAFT read verifies the receipt; the second proves that the
  // server independently enrolled the new watch and polled the linked ID.
  await waitForLab('分歧暂停与第二轮接续', () => events.length === 1 && draftReads.get(7303) >= 2);
  check(posts.length === 1 && posts[0].origin === 7302, '第一轮提交数量或来源不符');
  step('保持 Chrome 关闭，重启值守服务并核查第二轮');
  await stop();
  const before = draftReads.get(7303);
  await start();
  await waitForLab('重启后恢复第二轮', () => draftReads.get(7303) > before);
  finish(2, 59);
  await waitForLab('第三轮自动接续', () => draftReads.get(7304) >= 2);
  finish(3, 86);
  await waitForLab('服务端取得达标实测', () => resultReads.get(7304) >= 1);
  await sleep(2000);
  quiet();
  check(
    posts.length === 2 && posts.every((p) => p.offline) && lookups === 0,
    '自主接续重复提交、失去回执或依赖页面',
  );
  check(
    modelCalls.length === 6 &&
      modelCalls.every((m) => m.offline) &&
      ['S1', 'S2'].every((id) => modelCalls.filter((m) => m.slot === id).length === 3),
    '三个未达标实验未能分别完成独立复盘，或达标后仍继续复盘',
  );
  report('关页期间的网关观测', {
    draftReads: Object.fromEntries(draftReads),
    resultReads: Object.fromEntries(resultReads),
    notifications: events.length,
  });
}
async function runAutonomy(a, b) {
  step('授权分歧线，暂停、恢复并修改预算');
  const original = await grant(a, 450);
  await go('暂停授权');
  await waitJob(7301, (j) => j.autonomy?.state === 'paused', '暂停授权');
  await btn('恢复授权').waitFor();
  await shot('05-autonomy-paused');
  await go('恢复授权');
  await waitJob(7301, (j) => j.autonomy?.state === 'active', '恢复授权');
  const changed = await grant(a, 500, true);
  check(changed.id === original.id && changed.version > original.version, '修改预算未沿用原授权或未更新版本');
  await shot('06-autonomy-amended');
  step('主线一次授权，允许新增三轮，每轮预留 125 元');
  const main = await grant(b, 500);
  check(main.id !== changed.id, '两项授权不独立');
  await shot('09-autonomy-active');
  check(!posts.length && !events.length && !modelCalls.length, '未收到实测就发起复盘、提交或通知');
  await automaticResults(a);

  step('重开 Chrome 核查达标与例外通知');
  await openBrowser();
  await page.goto(stationURL, { waitUntil: 'domcontentloaded' });
  await btn('接入实验').waitFor({ timeout: 30000 });
  check(!(await field('值守口令').isVisible()), '服务重启后授权会话已丢失');
  await waitJob(7304, (j) => j.autonomy?.state === 'achieved', '第三轮达标');
  const state = await clientState();
  const byID = (id) => state.jobs.find((j) => j.experimentId === id);
  const conflict = byID(7301),
    first = byID(7302),
    second = byID(7303),
    third = byID(7304);
  check(
    state.jobs.length === 4 &&
      second.parent === first.id &&
      third.parent === second.id &&
      first.linkedId === 7303 &&
      second.linkedId === 7304,
    '主线父子关联错误或额外创建了实验',
  );
  check(
    conflict.autonomy?.state === 'attention' &&
      conflict.autonomy.id === changed.id &&
      conflict.autonomy.usedRounds === 0 &&
      !conflict.autonomy.committedCents &&
      !conflict.autonomy.reservedCents &&
      new Set(conflict.team.map((m) => m.choice)).size === 2,
    '分歧未转交研究者或错误占用预算',
  );
  check(
    state.notices.length === 1 && state.notices[0].kind === 'decision' && state.notices[0].watchId === a.id,
    '站内通知未按分歧过滤',
  );
  check(
    [first, second, third].every(
      (j) =>
        j.autonomy?.id === main.id &&
        j.autonomy.currentId === third.id &&
        j.autonomy.state === 'achieved' &&
        j.autonomy.usedRounds === 2 &&
        j.autonomy.reservedRounds === 0 &&
        j.autonomy.committedCents === 2 * roundCents &&
        j.autonomy.reservedCents === 0 &&
        j.autonomy.budgetCents === 50000 &&
        j.autonomy.maxRounds === 3,
    ) && third.actual === 86,
    '跨轮预算、达标状态或剩余轮次不符',
  );
  await choose(7304);
  const space = page.locator('.station-space');
  await expect(space).toHaveAttribute('data-renderer', 'spatial');
  await expect(space).toHaveAttribute('data-autonomy', 'achieved');
  await expect(space).toHaveAttribute('data-structure', 'ready', { timeout: 12000 });
  await expect(space.locator('.stn-goal')).toContainText('86%');
  await expect(space.locator('.stn-cap')).toContainText('250');
  await expect(space.locator('.stn-goal circle')).toHaveCount(3);
  await shot('10-autonomy-achieved', 1100);
  await go('研究简报');
  await shot('10b-report');
  await go('定位实验 7304');
  await go('展开实验轨迹');
  await shot('11-autonomy-lineage', 980);
  await go('收起实验轨迹');
  await go('通知中心');
  await shot('12-autonomy-exception');
  await page.locator('.sv-notice > button').filter({ hasText: '#7301' }).first().click();
  await expect(space).toHaveAttribute('data-autonomy', 'attention');
  await shot('13-autonomy-attention');
  await choose(7304);

  step('回放预算预留与第三轮台位生长');
  const timeline = field('值班记录时间轴');
  const frames = state.frames;
  const target = frames.findIndex((f) => f.nodes.some((n) => n.id === second.id && n.linkedId === 7304));
  const reserved = frames.findIndex((f) =>
    f.nodes.some((n) => n.autonomy?.id === main.id && n.autonomy.reservedCents === roundCents),
  );
  check(target > 0 && reserved > 0 && reserved < target, '历史快照缺少授权预算预留或接续事件');
  await expect(timeline).toHaveAttribute('max', String(frames.length - 1));
  // Drive the controlled range with real keystrokes. Programmatically
  // filling a range can change its value without React updating the scene.
  const seek = async (position) => {
    const from = Number(await timeline.inputValue());
    const key = position > from ? 'ArrowRight' : 'ArrowLeft';
    await timeline.focus();
    for (let i = 0; i < Math.abs(position - from); i++) await page.keyboard.press(key);
    await expect(space).toHaveAttribute('data-index', String(position));
  };
  await seek(reserved);
  await expect(space).toHaveAttribute('data-replay', 'true');
  await expect(space.locator('.stn-cap')).toContainText('125');
  await shot('14-autonomy-reserved');
  await seek(target - 1);
  await go('下一条值班记录');
  await expect(space).toHaveAttribute('data-index', String(target));
  await shot('15-autonomy-growth', 400);
  await go('返回最新记录');
  await choose(7304);
  await page.setViewportSize({ width: 390, height: 844 });
  await shot('16-autonomy-mobile');
  await page.locator('.sv-aside .au-panel').scrollIntoViewIfNeeded();
  await shot('17-autonomy-mobile-panel');
  await page.setViewportSize(size);
  await page.evaluate(() => window.scrollTo(0, 0));
  const light = page.getByRole('button', { name: /切换为浅色/ }).first();
  if (await light.isVisible()) await light.click();
  await shot('18-autonomy-light');

  step('撤销等待处理中的单独授权，确认达标主线不再提交');
  await choose(7301);
  await go('撤销授权');
  await go('确认撤销');
  await waitJob(7301, (j) => j.autonomy?.state === 'revoked', '撤销分歧线授权');
  await expect(space).toHaveAttribute('data-autonomy', 'revoked');
  await shot('19-autonomy-revoked');
  const final = await clientState();
  check(
    final.jobs.length === 4 &&
      final.jobs.find((j) => j.id === third.id)?.autonomy?.state === 'achieved' &&
      events.length === 1 &&
      final.notices.length === 1 &&
      posts.length === 2 &&
      modelCalls.length === 6,
    '达标或撤销后仍提交、复盘或通知',
  );
  check(
    shots.every((s) => s.overflow <= 0) && !alarms.length && !browserErrors.length,
    '页面溢出、浏览器错误或网关异常',
  );
  return {
    submissions: posts,
    lookups,
    frames: state.frames.length,
    notices: state.notices.length,
    offlineDraftReads: Object.fromEntries(draftReads),
    offlineResultReads: Object.fromEntries(resultReads),
    revoked: 7301,
    jobs: state.jobs.map(({ experimentId, actual, round, dispatch, linkedId, autonomy: v }) => ({
      experimentId,
      actual,
      round,
      dispatch,
      linkedId,
      state: v.state,
      goal: v.goal,
      usedRounds: v.usedRounds,
      maxRounds: v.maxRounds,
      budgetCents: v.budgetCents,
      roundCents: v.roundCents,
      committedCents: v.committedCents,
      reservedCents: v.reservedCents,
    })),
  };
}
// No preloaded experiment, saved branch, or per-round approval. Drive the
// assistant and the project entirely through the production UI, then use
// the station's read-only state to cross-check what was rendered.
async function runCampaign() {
  if (record) await enterStation();
  else {
    await page.goto(base + '/#space', { waitUntil: 'domcontentloaded' });
    await btn('打开研究助理').waitFor();
  }
  step('研究助理接收目标与预算');
  if (await btn('切换为深色玻璃态').isVisible()) await go('切换为深色玻璃态');
  const goal = '研究阿司匹林，收率达到 80%，预算 375 元';
  await go('打开研究助理');
  await field('向研究助理提问').fill(goal);
  await shot('04-goal');
  await go('发送问题');
  if (!record) await enterStation(true);
  const confirm = page.getByRole('dialog', { name: '自主研究授权', exact: true });
  await confirm.waitFor({ state: 'visible' });
  await expect(field('研究目标与预算', confirm)).toHaveValue(goal);
  const launch = btn('确认并启动研究', confirm);
  await expect(launch).toBeDisabled();
  await expect(field('每代并行上限', confirm)).toHaveValue('2');
  await expect(field('最大代数', confirm)).toHaveValue('3');
  await expect(confirm.locator('.cg-funding')).toContainText('375');
  check(!posts.length && !modelCalls.length && !projectId, '未授权时已规划或写入');
  await field('已核对研究目标与授权范围', confirm).check();
  await expect(launch).toBeEnabled();
  await shot('05-mandate');
  await go('确认并启动研究', confirm);
  await confirm.waitFor({ state: 'hidden' });
  let space = page.locator('.campaign-space');
  let summary = page.locator('.cp-summary'),
    details = page.locator('.cp-branch');
  const node = (id) => space.locator('.cg-node[data-branch="' + id + '"]');
  const waitProject = (label, ready) =>
    until(
      label,
      async () => {
        const state = await clientState();
        check(!state.jobs.length && state.campaigns.length <= 1, '浏览器创建了额外值守任务或重复项目');
        const p = state.campaigns[0];
        if (!p) return;
        check(
          p.id === projectId &&
            p.source === 'local' &&
            p.metric === 'yield' &&
            p.goal.value === 80 &&
            p.goal.operator === 'gte' &&
            p.budgetCents === 37500 &&
            p.width === 2,
          '项目来源、目标、授权或预算已漂移',
        );
        check(
          !state.notices.length && !events.length && p.state !== 'attention',
          '无分歧项目触发人工介入 · ' + p.title,
        );
        return ready(p) ? p : null;
      },
      timeout,
      550,
    );
  await space.waitFor({ state: 'visible' });
  await expect(space).toHaveAttribute('data-renderer', 'spatial');
  await shot('06-exploring');
  step('核查首代两份独立草稿与共享预算');
  const initial = await waitProject(
    '首代回执通过',
    (p) => p.branches.length === 2 && p.branches.every((b) => b.stage === 'tracking'),
  );
  check(
    initial.committedCents === 25000 &&
      !initial.reservedCents &&
      posts.length === 2 &&
      modelCalls.length === 2,
    '首代额度、回执或评审成员数异常',
  );
  await expect(node('B1')).toHaveAttribute('data-stage', 'tracking', { timeout: 9000 });
  await expect(space).toHaveAttribute('data-structure', 'ready', { timeout: 12000 });
  await node('A1').click();
  await expect(details).toContainText('7303');
  await shot('07-tracking');
  await go('暂停项目');
  await waitProject('项目暂停', (p) => p.state === 'paused');
  await expect(summary).toHaveAttribute('data-state', 'paused');
  await shot('08-paused');
  await go('打开研究助理');
  await field('向研究助理提问').fill('把预算调整为 249.99 元');
  await go('发送问题');
  const budget = page.getByRole('dialog', { name: '调整预算', exact: true });
  await expect(field('新的项目总预算', budget)).toHaveValue('249.99');
  await expect(btn('确认调整预算', budget)).toBeDisabled();
  await shot('09-budget-floor');
  await go('取消', budget);
  await go('继续项目');
  await waitProject('项目继续', (p) => p.state === 'tracking');
  await expect(summary).toHaveAttribute('data-state', 'tracking');
  await shot('10-resumed');

  step('关闭整个浏览器并重启服务，校验无人值守派生');
  await closeBrowser();
  await stop();
  await start();
  finish(0, 68);
  finish(1, 56);
  const observe = (label, accepted) =>
    until(
      label,
      () => {
        check(!events.length, '正常演进产生越界通知');
        return accepted();
      },
      timeout,
      300,
    );
  // One read verifies the new receipt. The next proves a background watch
  // was created without any client polling, confirmation or route selection.
  await observe('第二代自动接续', () => draftReads.get(7305) >= 2);
  finish(2, 86);
  await observe('读取达标记录', () => resultReads.get(7305) >= 1);
  await sleep(1800);
  check(
    [7303, 7304, 7305].every((id) => resultReads.get(id) >= 1),
    '未完整读取所有实测',
  );
  check(
    posts.length === 3 &&
      submittedPaths.size === 3 &&
      posts[2].offline &&
      posts[2].origin === 7303 &&
      lookups === 0,
    '派生重复或依赖浏览器操作',
  );
  check(
    modelCalls.length === 4 &&
      ['S1', 'S2'].every((s) => modelCalls.filter((m) => m.slot === s && m.offline).length === 1),
    '第二代没有独立复盘或重启重复调用',
  );
  report('关页期间的网关观测', {
    draftReads: Object.fromEntries(draftReads),
    resultReads: Object.fromEntries(resultReads),
    notifications: events.length,
  });

  step('从新会话回看淘汰、衍生、预算流和达标结果');
  await openBrowser();
  await page.goto(stationURL, { waitUntil: 'domcontentloaded' });
  await btn('退出值守台').waitFor({ timeout: 30000 });
  check(!(await field('值守口令').isVisible()), '重启后未恢复会话');
  space = page.locator('.campaign-space');
  details = page.locator('.cp-branch');
  const latest = await waitProject('第二代已达标', (p) => p.state === 'achieved');
  const a = latest.branches.find((b) => b.id === 'A1'),
    b = latest.branches.find((b) => b.id === 'B1'),
    winner = latest.branches.find((b) => b.id === 'A2');
  check(
    latest.branches.length === 3 &&
      a.stage === 'advanced' &&
      a.actual === 68 &&
      b.stage === 'retired' &&
      b.actual === 56 &&
      winner.parent === a.id &&
      winner.stage === 'winner' &&
      winner.actual === 86 &&
      winner.experimentId === 7305,
    '派生与淘汰依据不符',
  );
  check(
    latest.round === 2 &&
      latest.committedCents === 37500 &&
      !latest.reservedCents &&
      latest.branches.every((b) => b.allocationCents === roundCents),
    '达标后的计费与授权不一致',
  );
  await expect(space).toHaveAttribute('data-state', 'achieved', { timeout: 15000 });
  await expect(space).toHaveAttribute('data-structure', 'ready', { timeout: 12000 });
  await expect(space).toHaveAttribute('data-renderer', 'spatial');
  await expect(node('B1')).toHaveAttribute('data-stage', 'retired');
  await expect(node('A2')).toHaveAttribute('data-stage', 'winner');
  await node('A2').click();
  await expect(details).toContainText('86%');
  await shot('11-achieved', 1100);
  await node('B1').click();
  await expect(details).toHaveAttribute('data-stage', 'retired');
  await shot('12-retired');
  await node('A2').click();
  await go('聚焦当前分支');
  await expect(space).toHaveAttribute('data-focus', 'true');
  await shot('13-focused', 880);
  await go('返回研究树');
  await page.waitForTimeout(620);
  await go('分工', space);
  await shot('14-team');
  await go('预算流', space);
  await shot('15-budget');
  await go('定位 A1 的预算');
  await expect(space).toHaveAttribute('data-selected', 'A1');
  await go('分支树', space);

  step('键盘定位研究记录，回放并返回实时');
  const timeline = field('研究记录时间轴');
  const frames = latest.frames;
  const firstReservation = frames.findIndex((f) => f.reservedCents === 2 * roundCents);
  const growth = frames.findIndex((f) => f.branches.some((b) => b.id === 'A2'));
  check(firstReservation > 0 && growth > firstReservation, '缺少预留与派生快照');
  await expect(timeline).toHaveAttribute('max', String(frames.length - 1));
  async function seekFrame(i) {
    const n = Number(await timeline.inputValue());
    await timeline.focus();
    for (let k = 0; k < Math.abs(i - n); k++) await page.keyboard.press(i > n ? 'ArrowRight' : 'ArrowLeft');
    await expect(space).toHaveAttribute('data-index', String(i));
  }
  await seekFrame(firstReservation);
  await expect(node('A2')).toHaveCount(0);
  await expect(space).toHaveAttribute('data-replay', 'true');
  await shot('16-reserved');
  await seekFrame(growth - 1);
  await go('回放研究记录');
  await expect(node('A2')).toBeVisible({ timeout: 6500 });
  await shot('17-growth', 350);
  if (await btn('暂停研究回放').isVisible()) await go('暂停研究回放');
  await go('返回实时');
  await expect(space).toHaveAttribute('data-replay', 'false');
  await node('A2').click();
  await page.setViewportSize({ width: 390, height: 844 });
  await shot('18-mobile');
  await details.scrollIntoViewIfNeeded();
  await shot('19-mobile-detail');
  await page.setViewportSize(size);
  await page.evaluate(() => window.scrollTo(0, 0));
  const light = page.getByRole('button', { name: /切换为浅色/ }).first();
  if (await light.isVisible()) await light.click();
  await shot('20-light');
  check(
    shots.every((s) => s.overflow <= 0) && !browserErrors.length && !alarms.length,
    '检查到页面溢出、脚本错误或网关异常',
  );
  check(
    lookups === 0 && posts.length === 3 && !events.length && modelCalls.length === 4,
    '达标后仍有额外复盘、创建或通知',
  );
  return {
    submissions: posts,
    lookups,
    frames: frames.length,
    notices: events.length,
    offlineDraftReads: Object.fromEntries(draftReads),
    offlineResultReads: Object.fromEntries(resultReads),
    state: latest.state,
    budgetCents: latest.budgetCents,
    committedCents: latest.committedCents,
    reservedCents: latest.reservedCents,
    branches: latest.branches.map(
      ({ id, parent, round, stage, experimentId, direction, actual, steps, exact, allocationCents }) => ({
        id,
        parent,
        round,
        stage,
        experimentId,
        direction,
        actual,
        steps,
        exact,
        allocationCents,
      }),
    ),
  };
}

// Begin with a direction and a shared cap, without pre-selecting molecules.
// The mock lab assigns numbers in receipt order; only the program data can
// identify which experiment actually belongs to a given molecular project.
async function runProgram() {
  await enterStation();
  if (await btn('切换为深色玻璃态').isVisible()) await go('切换为深色玻璃态');
  const topic = '芳香酯的绿色合成';
  const instruction = '探索' + topic + '，总预算 625 元' + (trio ? '，并行三个项目' : '');
  step('方向入口，空白实验与项目库');
  const empty = await clientState();
  check(
    !empty.programs.length && !empty.campaigns.length && !empty.jobs.length && !experiments.length,
    '存在预设数据',
  );
  await go('打开研究助理');
  await field('向研究助理提问').fill(instruction);
  await shot('04-direction');
  await go('发送问题');
  const dialog = page.getByRole('dialog', { name: '研究方向授权', exact: true });
  await dialog.waitFor({ state: 'visible' });
  await expect(field('研究方向与总预算', dialog)).toHaveValue(instruction);
  await expect(field('评审指标', dialog)).toHaveValue('yield');
  await expect(field('目标值', dialog)).toHaveValue('80');
  await expect(field('并行项目上限', dialog)).toHaveValue(String(count));
  const confirm = btn('确认并启动探索', dialog);
  await expect(confirm).toBeDisabled();
  check(!projectId && !posts.length && !modelCalls.length, '未经授权已经创建项目');
  await field('已核对方向与共享预算', dialog).check();
  await expect(confirm).toBeEnabled();
  await shot('05-program-grant');
  await go('确认并启动探索', dialog);
  await dialog.waitFor({ state: 'hidden' });

  let tree = page.locator('.knowledge-tree'),
    side = page.locator('.kp-inspector');
  const node = (id) => tree.locator('.kt-node[data-id="' + id + '"]');
  const inspect = async (id) => {
    await node(id).click();
    await expect(tree).toHaveAttribute('data-selected', id);
  };
  const read = async (label, predicate) =>
    until(
      label,
      async () => {
        const state = await clientState();
        check(
          state.programs.length <= 1 && state.campaigns.length <= count && !state.jobs.length,
          '重复创建或手动绑定实验',
        );
        check(!state.notices.length && !events.length, '正常探索产生异常通知');
        const g = state.programs[0];
        if (!g) return;
        check(
          g.id === projectId &&
            g.metric === 'yield' &&
            g.topic === topic &&
            g.goal.value === 80 &&
            g.budgetCents === 62500 &&
            g.maxProjects === count,
          '项目授权与实际目标不一致',
        );
        check(g.state !== 'attention' && !g.issue, '出现意外介入 · ' + g.title);
        check(
          g.committedCents + g.reservedCents <= g.budgetCents &&
            g.targets.reduce((total, t) => total + t.allocatedCents, 0) <= g.budgetCents,
          '共享预算超限',
        );
        return predicate(g, state) ? g : null;
      },
      timeout,
      650,
    );
  await tree.waitFor({ state: 'visible' });
  await expect(tree).toHaveAttribute('data-renderer', 'spatial');
  await read('离线题录', (g) => g.papers.length > 0);
  await node('P1').waitFor();
  await shot('06-sources');
  step('离线题录、假设、候选与两项首轮实验');
  await read('候选结构与来源', (g) => g.targets.length >= 2);
  await node('H1').waitFor();
  await shot('07-screened');
  const started = await read(
    '并行项目都已取得实验编号',
    (g) =>
      g.state === 'running' &&
      g.targets.filter((t) => t.experiments.some((e) => e.stage === 'tracking')).length === count,
  );
  const owner = (g, id) => g.targets.find((t) => t.id === id);
  check(
    started.papers.length <= 6 &&
      started.papers.every((p) => p.title && /^10[.]/.test(p.doi)) &&
      started.hypotheses.length >= 2 &&
      started.hypotheses.every(
        (h) => h.paperIds.length && h.paperIds.every((id) => started.papers.some((p) => p.id === id)),
      ) &&
      started.targets.every((t) => t.basis && started.hypotheses.some((h) => h.id === t.hypothesisId)),
    '题录、假设或结构证据缺失',
  );
  const left = owner(started, 'M1'),
    right = owner(started, 'M2');
  const connected = (t) => {
    const origin = projectOrigins.get(t.campaignId);
    check(
      origin && origin.smiles === t.smiles && origin.id === t.experiments[0].experimentId,
      '项目与首代草稿关联错误',
    );
    return { ...experiments.find((row) => row.id === origin.id), smiles: t.smiles };
  };
  if (trio) {
    step('三个项目同时跟踪，人工指定下一轮优先项');
    check(
      started.targets.length === 3 && started.committedCents === 37500 && projectOrigins.size === 3,
      '三项目没有全部启动',
    );
    await expect(side.locator('.kp-tile')).toHaveCount(3);
    const rows = started.targets.map(connected);
    programLeader = rows[1];
    await inspect('M2');
    await shot('08-trio');
    for (const [name, expected] of [
      ['暂停此项', 'held'],
      ['恢复此项', 'funded'],
    ]) {
      await go(name, side);
      const modal = page.getByRole('dialog', { name, exact: true });
      await go('确认' + name, modal);
      await read(name, (g) => owner(g, 'M2')?.status === expected);
    }
    await go('问助理', page.locator('.kp-grid'));
    await field('向研究助理提问').fill('优先追加 M2');
    await go('发送问题');
    const priority = page.getByRole('dialog', { name: '优先追加', exact: true });
    await expect(priority).toContainText(right.name);
    await go('确认优先追加', priority);
    await read('干预生效', (g) => g.priority === 'M2');
    await expect(btn('已设为优先', side)).toBeDisabled();
    await shot('09-priority');
    rows.forEach((row, i) =>
      finish(
        experiments.findIndex((x) => x.id === row.id),
        [68, 56, 63][i],
      ),
    );
    const adjusted = await read(
      '按人工优先项衍生第二代',
      (g) => owner(g, 'M2')?.experiments[1]?.stage === 'tracking',
    );
    check(
      adjusted.committedCents === 50000 &&
        posts.length === 4 &&
        posts[3].origin === rows[1].id &&
        !adjusted.priority,
      '人工调配未按限定生效',
    );
    const allocation = adjusted.frames.find((f) => f.allocation)?.allocation;
    check(allocation?.target === 'M2' && allocation.reason.includes('研究者指定优先'), '未保留人工裁决');
    await go('预算流', tree);
    await shot('10-manual');
    finish(3, 84);
    const done = await read('三项目提前达标', (g) => g.state === 'achieved');
    await expect(side).toContainText('目标达成');
    await shot('11-conclusion');
    check(
      owner(done, 'M2').latest === 84 &&
        done.committedCents === 50000 &&
        !done.reservedCents &&
        modelCalls.length === 10 &&
        !browserErrors.length &&
        !alarms.length &&
        !events.length &&
        posts.length === 4,
      '三项目结算异常',
    );
    return {
      state: done.state,
      submissions: posts,
      notices: events.length,
      frames: done.frames.length,
      budgetCents: done.budgetCents,
      committedCents: done.committedCents,
      reservedCents: done.reservedCents,
      allocation,
      targets: done.targets,
    };
  }
  programLeader = connected(left);
  const peer = connected(right);
  check(
    projectOrigins.size === 2 &&
      programLeader.id !== peer.id &&
      posts.length === 2 &&
      started.committedCents === 25000 &&
      started.reservedCents === 0,
    '首轮项目和额度不一致',
  );
  await expect
    .poll(async () => Number(await tree.getAttribute('data-models')), { timeout: 18000 })
    .toBeGreaterThanOrEqual(2);
  await inspect('M1');
  await shot('08-funded');
  await go('暂停方向');
  await read('暂停方向', (g) => g.state === 'paused');
  await btn('继续探索').waitFor();
  await shot('09-paused');
  await go('问助理', page.locator('.kp-grid'));
  await field('向研究助理提问').fill('总预算调整为 100 元');
  await go('发送问题');
  const adjustment = page.getByRole('dialog', { name: '调整总预算', exact: true });
  await expect(field('新的方向总预算', adjustment)).toHaveValue('100');
  await expect(btn('确认调整总预算', adjustment)).toBeDisabled();
  await shot('09-commitment');
  await go('取消', adjustment);
  await read('取消变更不应修改额度', (g) => g.state === 'paused' && g.budgetCents === 62500);
  await go('继续探索');
  await read('继续探索', (g) => g.state === 'running');
  await shot('10-running');

  step('关闭浏览器重启值守，按实际关联写入两项测试读数');
  await closeBrowser();
  await stop();
  await start();
  finish(
    experiments.findIndex((row) => row.id === programLeader.id),
    68,
  );
  finish(
    experiments.findIndex((row) => row.id === peer.id),
    56,
  );
  const observe = (label, ready) =>
    until(
      label,
      () => {
        check(!events.length, '关页期间出现未预期的人工介入');
        return ready();
      },
      timeout,
      350,
    );
  await observe('重新分配预算并接续 M1', () => draftReads.get(7305) >= 2);
  check(resultReads.get(programLeader.id) > 0 && resultReads.get(peer.id) > 0, '未完整复核两项实测就派生');
  finish(
    experiments.findIndex((row) => row.id === 7305),
    86,
  );
  await observe('第三项实测已送达', () => resultReads.get(7305) > 0);
  await sleep(1800);
  check(
    posts.length === 3 &&
      posts[2].offline &&
      posts[2].origin === programLeader.id &&
      !lookups &&
      submittedPaths.size === 3,
    '未从表现更佳的项目独立派生，或发生重复创建',
  );
  check(
    modelCalls.length === 8 &&
      modelCalls.filter((x) => x.offline).length === 2 &&
      ['S1', 'S2'].every((id) => modelCalls.filter((x) => x.slot === id).length === 4),
    '两位成员未分别做完筛选、首轮与追加额度复盘',
  );
  report('关页期间网关记录', {
    first: programLeader.id,
    second: peer.id,
    submissions: posts.length,
    notifications: events.length,
  });
  step('恢复知识树，复核文献、目标、跨项目分配与最终结果');
  await openBrowser();
  await page.goto(stationURL, { waitUntil: 'domcontentloaded' });
  await btn('退出值守台').waitFor({ timeout: 30000 });
  tree = page.locator('.knowledge-tree');
  side = page.locator('.kp-inspector');
  const result = await read('方向达标', (g) => g.state === 'achieved');
  // Only the isolated synthetic run is exported, from the same read model
  // shown in the UI. clientState checks all local secrets are absent.
  const snapshot = await clientState();
  await writeFile(
    join(out, 'replay.json'),
    JSON.stringify({ program: result, campaigns: snapshot.campaigns }),
  );
  const lead = owner(result, 'M1'),
    other = owner(result, 'M2');
  check(
    result.committedCents === 37500 &&
      !result.reservedCents &&
      lead.status === 'winner' &&
      lead.latest === 86 &&
      lead.committedCents === 25000 &&
      lead.experiments.length === 2 &&
      lead.experiments[1].experimentId === 7305 &&
      other.latest === 56 &&
      other.committedCents === 12500 &&
      other.experiments.length === 1,
    '达标后额度、目标与实测不符',
  );
  check(
    result.frames.every(
      (f) =>
        f.committedCents + f.reservedCents <= f.budgetCents &&
        f.targets.reduce((sum, t) => sum + t.allocatedCents, 0) <= f.budgetCents,
    ),
    '回放中出现超额记录',
  );
  await tree.waitFor();
  await expect
    .poll(async () => Number(await tree.getAttribute('data-models')), { timeout: 18000 })
    .toBeGreaterThanOrEqual(2);
  await shot('11-achieved', 1100);
  const reallocated = result.frames.find((f) => f.allocation);
  check(
    reallocated?.allocation.target === 'M1' &&
      reallocated.allocation.transfer === 12500 &&
      reallocated.allocation.reason.includes('68%') &&
      reallocated.allocation.reason.includes('56%'),
    '额度调配缺少实测依据',
  );
  await go('回看额度调配', side);
  await expect(tree).toHaveAttribute('data-index', String(result.frames.indexOf(reallocated)));
  await go('预算流', tree);
  await shot('11-transfer', 800);
  await go('回到当前进度', side);
  await expect(tree).toHaveAttribute('data-replay', 'false');
  await go('文献证据', tree);
  await inspect('P1');
  await shot('12-paper');
  await inspect('H1');
  await shot('13-hypothesis');
  await go('预算流', tree);
  await inspect('M2');
  await shot('14-budget');
  await go('全景', tree);
  await page.waitForTimeout(750);
  await inspect('M1');
  await shot('15-winner');
  await go('深入选中节点', tree);
  await expect(tree).toHaveAttribute('data-depth', '3');
  await shot('16-molecule', 940);
  await go('返回上一层', tree);
  await page.waitForTimeout(780);
  await go('全景', tree);
  await page.waitForTimeout(780);
  await inspect('M1');
  await go('查看研究项目', side);
  const project = page.locator('.campaign-space');
  await expect(project).toHaveAttribute('data-renderer', 'spatial');
  await expect(project.locator('.cg-node[data-branch="A2"]')).toHaveAttribute('data-stage', 'winner');
  await shot('17-project');
  await go('返回知识树');
  await tree.waitFor();
  step('回放证据关系与预算生长，核对深浅色和窄屏');
  const timeline = field('知识树时间轴');
  const frames = result.frames;
  await expect(timeline).toHaveAttribute('max', String(frames.length - 1));
  const growth = frames.findIndex((f) => owner(f, 'M1')?.experiments.length === 2);
  check(growth > 0, '未记录第二代生长');
  await timeline.focus();
  await page.keyboard.press('End');
  for (let i = frames.length - 1; i > growth - 1; i--) await page.keyboard.press('ArrowLeft');
  await expect(tree).toHaveAttribute('data-index', String(growth - 1));
  await go('回放知识树');
  await expect
    .poll(async () => Number(await tree.getAttribute('data-index')), { timeout: 7000 })
    .toBeGreaterThanOrEqual(growth);
  await shot('18-growth', 360);
  if (await btn('暂停知识树回放').isVisible()) await go('暂停知识树回放');
  if (await btn('返回实时').isEnabled()) await go('返回实时');
  await expect(tree).toHaveAttribute('data-replay', 'false');
  await inspect('M1');
  await page.setViewportSize({ width: 390, height: 844 });
  await shot('19-mobile');
  await side.scrollIntoViewIfNeeded();
  await shot('20-mobile-details');
  await page.setViewportSize(size);
  await page.evaluate(() => window.scrollTo(0, 0));
  const light = page.getByRole('button', { name: /切换为浅色/ }).first();
  if (await light.isVisible()) await light.click();
  await shot('21-light');
  check(shots.every((s) => s.overflow <= 0) && !browserErrors.length && !alarms.length, '页面或网关异常');
  check(posts.length === 3 && modelCalls.length === 8 && !lookups && !events.length, '达标后存在额外调用');
  return {
    state: result.state,
    submissions: posts,
    lookups,
    notices: events.length,
    frames: result.frames.length,
    budgetCents: result.budgetCents,
    committedCents: result.committedCents,
    reservedCents: result.reservedCents,
    remainingCents: result.budgetCents - result.committedCents - result.reservedCents,
    source: result.source,
    papers: result.papers,
    hypotheses: result.hypotheses,
    targets: result.targets.map(
      ({ id, name, status, score, basis, latest, allocatedCents, committedCents, experiments }) => ({
        id,
        name,
        status,
        score,
        basis,
        latest,
        allocatedCents,
        committedCents,
        experiments,
      }),
    ),
    offlineDraftReads: Object.fromEntries(draftReads),
    offlineResultReads: Object.fromEntries(resultReads),
  };
}

async function runFrontier() {
  await enterStation();
  await page.goto(base + '/#space/frontier', { waitUntil: 'domcontentloaded' });
  await btn('导入资料').waitFor();
  if (await btn('切换为深色玻璃态').isVisible()) await go('切换为深色玻璃态');
  step('初始空库，示例资料本机导入');
  await go('导入资料');
  await go('载入示例');
  await expect(btn('确认导入')).toBeEnabled();
  await shot('04-upload');
  await go('确认导入');
  await expect(page.locator('.uf-topic')).toHaveCount(2, { timeout: 12000 });
  await shot('05-mined');
  const family = '聚酯薄膜';
  await page.locator('.uf-topic').filter({ hasText: family }).first().click();
  await expect(page.locator('.uf-design')).toHaveCount(5);
  await shot('06-selected');
  step('方向授权，校验安全约束');
  await go('按此方向立项');
  const dialog = page.getByRole('dialog', { name: '研究方向授权', exact: true });
  await dialog.waitFor({ state: 'visible' });
  await field('发现方向总预算', dialog).fill('625');
  await expect(field('目标值', dialog)).toHaveValue('83.5');
  const submit = btn('确认并启动探索', dialog);
  await expect(submit).toBeDisabled();
  check(!posts.length && !modelCalls.length && !projectId, '授权前产生调用');
  await field('已核对方向与共享预算', dialog).check();
  await expect(submit).toBeEnabled();
  await shot('07-consent');
  const waiting = page.waitForResponse(
    (r) => r.request().method() === 'POST' && r.url() === base + '/__synapse/station/discoveries',
  );
  await submit.click();
  const r = await waiting;
  const reply = await r.json();
  check(
    r.status() === 201 && reply.id === projectId,
    '发现方向提交失败 HTTP ' + r.status() + ' · ' + (reply.error || '-'),
  );
  report('复现后立项', {
    finding: selection.findingId,
    designs: selection.designIds.length,
    sourceCount: selection.sources.length,
    status: r.status(),
  });
  await dialog.waitFor({ state: 'hidden' });
  step('真实离线模型核验与独立项目创建');
  let last;
  const progress = async () => {
    const s = await clientState();
    const g = s.programs?.[0];
    if (!g) return;
    if (g.title !== last) {
      report('后台进展', g.title);
      last = g.title;
    }
    check(
      g.id === projectId &&
        g.findingId === selection.findingId &&
        g.topic === family &&
        g.budgetCents === 62500,
      '方向输入与服务记录不一致',
    );
    check(!g.issue && g.state !== 'attention', '后台中断 ' + g.issue + ' · ' + g.title);
    check(g.committedCents + g.reservedCents <= 62500, '预算越界');
    return g;
  };
  await page.locator('.knowledge-tree').waitFor({ timeout: 20000 });
  await shot('08-screening');
  const ready = await until(
    '真实路线核对和接续',
    async () => {
      const g = await progress();
      if (!g) return;
      const live = g.targets.filter((t) => t.campaignId);
      if (live.length >= 1 && live.every((t) => t.experiments[0]?.stage === 'tracking')) return g;
    },
    210000,
    650,
  );
  const funded = ready.targets.filter((t) => t.campaignId);
  check(
    ready.papers.length > 0 && ready.papers.every((p) => p.reference && p.journal === '导入资料'),
    '导入证据不匹配',
  );
  check(
    funded.every(
      (t) =>
        selection.designIds.includes(t.designId) &&
        t.latest === undefined &&
        t.experiments.every((x) => x.actual === undefined),
    ),
    '复制历史读数或设计身份丢失',
  );
  check(
    posts.length === funded.length && posts.every((d) => d.round === 1 && d.sources > 0),
    '草稿数量或出处不符',
  );
  const t = funded[0],
    exp = t.experiments[0],
    id = exp.experimentId;
  const origin = projectOrigins.get(t.campaignId);
  check(origin && origin.id === id && origin.smiles === t.smiles, '创建回执没有对应设计');
  const node = page.locator('.kt-node[data-id="' + t.id + '"]');
  await node.waitFor();
  await node.click();
  await shot('09-tracking', 1250);
  step('单项模拟读数达标，核对停止和额度');
  finish(
    experiments.findIndex((e) => e.id === id),
    91,
  );
  const solved = await until(
    '定时检查达标',
    async () => {
      const g = await progress();
      return g?.state === 'achieved' ? g : null;
    },
    65000,
  );
  check(solved.targets.find((x) => x.id === t.id).latest === 91, '达标读数未返回当前设计');
  check(posts.length === funded.length && events.length === 0, '达标后新增了草稿或异常通知');
  await shot('10-achieved', 2100);
  step('返回自主发现并手动同步');
  await go('自主发现');
  const sync = btn('同步 1 个方向的实验记录');
  await sync.waitFor();
  await shot('11-link');
  await sync.click();
  await expect(page.locator('.uf-history')).toContainText('值守台回传 1 项结果', { timeout: 16000 });
  await shot('12-synced');
  await page.locator('.uf-topic').filter({ hasText: family }).first().click();
  await expect(page.locator('.uf-inspector')).toContainText('#' + id);
  await shot('13-integrated');
  const newRow = page
    .locator('.uf-inspector button')
    .filter({ hasText: '#' + id })
    .first();
  await newRow.click();
  const detail = page.locator('.uf-inspector');
  await expect(detail).toContainText('ACCS-' + id + '-yield');
  await expect(detail).toContainText('91');
  await expect(detail).toContainText(t.smiles);
  await shot('14-reading');
  await sync.click();
  await expect(page.locator('.uf-note')).toContainText('没有新增的已核对实验结果');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await sync.waitFor();
  await expect(page.locator('.uf-history')).toContainText('值守台回传 1 项结果');
  await shot('15-reloaded');
  check(!alarms.length && !browserErrors.length && !events.length && !lookups, '页面或回环网关异常');
  check(
    shots.every((s) => s.overflow <= 0),
    '页面横向溢出',
  );
  return {
    design: t.designId,
    family,
    status: r.status(),
    submitted: posts.length,
    experiments: posts,
    number: id,
    value: 91,
    state: solved.state,
    budgetCents: solved.budgetCents,
    charge: solved.committedCents,
    sources: ready.papers.length,
    selectionCount: selection.designIds.length,
    feedback: 1,
  };
}

async function run() {
  await prerequisites();
  await start();
  await openBrowser();
  if (seminar) {
    const { walk } = await import('../seminar/scenario.mjs');
    if (frontier) await runFrontier();
    return walk({
      getPage: () => page,
      openBrowser,
      closeBrowser,
      start,
      stop,
      go,
      field,
      btn,
      shot,
      base,
      events,
      alarms,
      posts,
      browserErrors,
      until,
      out,
      linked: frontier,
      seed: enterStation,
      login,
    });
  }
  if (frontier) return runFrontier();
  if (program) return runProgram();
  if (campaign) return runCampaign();
  await seed();
  await enterStation();
  const a = await bind(0);
  const b = await bind(1);
  check(a.id !== b.id && a.branch !== b.branch, '两份跟踪应来自不同分支');
  if (autonomy) return runAutonomy(a, b);
  await choose(7301);
  await shot('05-two-running');
  step('暂停和恢复第一项跟踪');
  await go('暂停跟踪');
  await waitJob(7301, (j) => j.paused, '暂停');
  await btn('继续跟踪').waitFor();
  await shot('06-paused');
  await go('继续跟踪');
  await waitJob(7301, (j) => !j.paused && !j.problem, '恢复');
  await shot('07-running');
  check(!modelCalls.length, '未收到实测就发起了复盘');
  step('关闭全部浏览器并重启独立工作台');
  await closeBrowser();
  await stop();
  await start();
  step('浏览器保持关闭，更新两条实测并等待 webhook');
  finish(0, 59);
  finish(1, 62);
  const tasks = [a, b].map((j) => j.id.slice(0, 8).toUpperCase());
  let next = Date.now() + 15000;
  // Deliberately do not call state or any station API while Chrome is closed.
  await until(
    '两条 draft webhook',
    () => {
      if (events.some((e) => e.kind === 'blocked' || e.kind === 'decision'))
        throw Error('复盘进入阻塞或待裁决，请核查模拟网关和本机服务');
      if (Date.now() > next) {
        report('等待后台推理', { reviews: modelCalls.length, events: events.length });
        next = Date.now() + 15000;
      }
      return tasks.every((t) =>
        events.some((e) => e.task === t && e.kind === (approval ? 'approval' : 'draft') && e.offline),
      );
    },
    timeout,
    350,
  );
  check(
    modelCalls.length === 4 &&
      modelCalls.every((m) => m.offline) &&
      ['S1', 'S2'].every((s) => modelCalls.filter((m) => m.slot === s).length === 2),
    '后台独立复核请求数不符',
  );
  check(
    tasks.every((t) => events.some((e) => e.task === t && e.kind === 'deviation' && e.offline)),
    '未收到两组偏差通知',
  );
  await sleep(950);
  step('草稿生成后第二次重启，检查持久化与幂等');
  await stop();
  await start();
  await replay();
  check(modelCalls.length === 4, '重启后重复复盘');
  step('模拟第一项记录更正，检查旧方案撤回');
  const n = events.length;
  finish(0, 84);
  const updated = await waitJob(
    7301,
    (j) => j.phase === 'aligned' && j.actual === 84,
    '更正后重新核对',
    65000,
  );
  check(!updated.proposal, '更正后上一轮草稿仍有效');
  await until(
    '更正通知',
    () => events.slice(n).some((e) => e.kind === 'corrected' && e.task === tasks[0]),
    35000,
  );
  await page.reload({ waitUntil: 'domcontentloaded' });
  await choose(7301);
  await shot('14-corrected');
  const final = await clientState();
  check(final.jobs.find((j) => j.experimentId === 7302)?.phase === 'draft', '更正影响了另一条独立实验');
  check(modelCalls.length === 4, '在容差范围内仍触发了复盘');
  await choose(7302);
  await shot('15-independent');
  step('绑定下一轮并制造不同意见');
  const c = approval ? await approveNext(b, true) : await bind(2);
  check(c.round === 2 && c.parent === b.id, '下一轮未能关联草稿');
  await choose(7303);
  finish(2, 68);
  await go('立即同步');
  await waitJob(7303, (j) => j.phase === 'decision', '方向分歧');
  await until('裁决通知', () =>
    events.some((x) => x.kind === 'decision' && x.task === c.id.slice(0, 8).toUpperCase()),
  );
  await field('下一轮方向').waitFor();
  await go('通知中心');
  await page.locator('.sv-notice > button').filter({ hasText: '复盘意见存在分歧' }).first().click();
  await field('下一轮方向').waitFor();
  await shot('17-decision');
  await field('下一轮方向').selectOption('Steps');
  await go('指定方向');
  await go('确认裁决下一轮方向');
  await waitJob(7303, (j) => j.phase === 'draft' && j.direction === 'Steps', '人工裁决后生成新稿', timeout);
  await btn('打开草稿').waitFor();
  await shot('18-next');
  await go('展开实验轨迹');
  await shot('21-close-up', 1200);
  await go('收起实验轨迹');
  await go('只看关联轮次');
  await shot('19-lineage');
  if (await btn('返回最新记录').isEnabled()) await go('返回最新记录');
  if (await btn('切换为浅色清新态').isVisible()) await go('切换为浅色清新态');
  else if (
    await page
      .getByRole('button', { name: /切换为浅色/ })
      .first()
      .isVisible()
  )
    await page
      .getByRole('button', { name: /切换为浅色/ })
      .first()
      .click();
  await shot('20-light');
  if (approval) {
    await choose(7303);
    await approveNext(c, false);
    await go('展开实验轨迹');
    await shot('30-inspect');
    await go('收起实验轨迹');
    await expect(page.locator('.station-space')).toHaveAttribute('data-replay', 'false');
    check(posts.length === 2 && lookups === 1, '一份审核应只创建一次');
  }
  await choose(7302);
  const completed = await clientState();
  check(
    completed.jobs.length === (approval ? 4 : 3) && completed.jobs[2].summary === '研究者裁决',
    '遗漏裁决定向',
  );
  await expect.poll(() => page.locator('.station-space').getAttribute('data-renderer')).toBe('spatial');
  check(
    shots.every((x) => x.overflow <= 0),
    '页面出现横向溢出',
  );

  step('在工作台打开第二份待审草稿');
  const planReply = page
    .waitForResponse(
      (response) => {
        const req = response.request();
        return (
          req.method() === 'POST' &&
          response.url() === base + '/__synapse/station/jobs/' + b.id &&
          req.postDataJSON()?.action === 'plan'
        );
      },
      { timeout: 35000 },
    )
    .catch(() => null);
  await go('打开草稿');
  const confirm = page.getByRole('button', { name: /^确认(?:保留并)?打开(?:草稿)?$/ }).first();
  await page.waitForTimeout(430);
  if (await confirm.isVisible()) await confirm.click();
  const accepted = await planReply;
  check(accepted?.ok(), '未能读取第二份已确认可用的方案');
  await shot('16-draft', 1700);
  check(page.url().includes('#workflow'), '未打开编排工作区');
  check(!browserErrors.length && !alarms.length, '出现浏览器或测试网关错误');
  return {
    submissions: posts,
    lookups,
    frames: completed.frames.length,
    notices: completed.notices.length,
    jobs: completed.jobs.map((j) => ({
      experimentId: j.experimentId,
      phase: j.phase,
      round: j.round,
      dispatch: j.dispatch,
      linkedId: j.linkedId,
      expected: j.expected,
      actual: j.actual,
      direction: j.direction,
      reviewers: j.team?.length,
      steps: j.proposal?.steps,
    })),
  };
}
let result, failure;
try {
  result = await run();
  report('验收完成', result);
} catch (e) {
  failure = clean(e?.message ?? e);
  report('验收失败', { stage, failure, server: clean(log.slice(-450)) });
  if (page && !page.isClosed()) await shot('error', 100).catch(() => {});
  process.exitCode = 1;
} finally {
  await cleanup();
  if (shots.length)
    await writeFile(
      join(out, 'report.json'),
      JSON.stringify(
        {
          passed: !failure,
          stage,
          failure,
          result,
          modelCalls,
          events,
          shots,
          requests,
          browserErrors,
          alarms,
        },
        null,
        2,
      ),
    );
}
