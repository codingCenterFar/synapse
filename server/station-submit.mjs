// This is the proposed draft-only gateway contract. It is deliberately
// independent of the read token, session cookies and model connections.
import { createHash } from 'node:crypto';
import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import { resolvePrivate } from './enterprise-llm.mjs';

const contract = 'synapse.accs.draft.v1';
const requestId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const command =
  /(?:^|[-_])(?:run|start|execute|execution|schedule|scheduler|scheduling|dispatch|submit|approve|controls?|devices?|actions?|publish|update|delete|cancel|stop|trigger)(?:[-_]|$)/i;
const credential =
  /^(?:SYNAPSE_STATION_(?:TOKEN|APPROVER_TOKEN|WEBHOOK_TOKEN|KEY_.+)|SYNAPSE_ACCS_TOKEN|SYNAPSE_LLM_API_KEY|SYNAPSE_ROUTE_API_(?:KEY|TOKEN))$/;
const idText = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/;
const maxRequest = 2 * 1024 * 1024;
const maxReceipt = 64 * 1024;
const positive = (n) => Number.isSafeInteger(n) && n > 0;
const unavailable = () => Error('未启用受控草稿提交或回执查询。');
const uncertain = () => Error('草稿回执未能核实，请按原请求编号对账，勿重复提交。');
function check(ok) {
  if (!ok) throw uncertain();
}

function pathFor(value, receipt) {
  check(typeof value === 'string' && value.length <= 512 && value.startsWith('/base-api/'));
  const parts = value.replace(/\/$/, '').slice(1).split('/');
  if (receipt) check(parts.pop() === '{key}');
  check(
    parts.every(
      (s) => /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(s) && !command.test(s.replace(/([a-z])([A-Z])/g, '$1-$2')),
    ),
  );
  check(
    receipt
      ? /^(?:[a-z0-9]+[_-])*receipts?$/i.test(parts.at(-1))
      : /^(?:(?:experiment[-_])?drafts?|experiments?)$/i.test(parts.at(-1)),
  );
  return value;
}
function allowedIP(ip) {
  // Native loopback, RFC 1918 and ULA only. Exclude IPv4-mapped addresses.
  return isIP(ip) === 4
    ? /^(?:127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(ip)
    : isIP(ip) === 6 && !ip.includes('%') && (ip === '::1' || /^f[cd]/i.test(ip));
}
function configFor(env) {
  if (env.SYNAPSE_STATION_SUBMIT_ENABLED !== '1') return;
  try {
    const raw = env.SYNAPSE_ACCS_ORIGIN?.trim();
    check(raw && raw.length <= 1024 && /^https?:\/\/[^\\/?#@%\s]+\/?$/i.test(raw));
    const url = new URL(raw);
    const host = url.hostname.replace(/^\[|\]$/g, '');
    check(host && !host.endsWith('.') && url.port !== '0' && (!isIP(host) || allowedIP(host)));
    check(
      url.protocol === 'https:' ||
        host === 'localhost' ||
        host === '::1' ||
        (isIP(host) === 4 && host.startsWith('127.')),
    );
    const token = env.SYNAPSE_STATION_SUBMIT_TOKEN;
    const confidential = Object.entries(env)
      .filter(([key, value]) => credential.test(key) && typeof value === 'string' && value.trim())
      .map(([, v]) => v.trim());
    check(typeof token === 'string' && /^[!-~]{1,2048}$/.test(token) && !confidential.includes(token));
    const path = pathFor(env.SYNAPSE_STATION_SUBMIT_PATH, false);
    const receipt = env.SYNAPSE_STATION_SUBMIT_LOOKUP_PATH;
    if (receipt !== undefined) pathFor(receipt, true);
    const timeout = Number(env.SYNAPSE_STATION_SUBMIT_TIMEOUT_MS ?? 15000);
    check(positive(timeout) && timeout <= 60000);
    const identity = createHash('sha256')
      .update(JSON.stringify([contract, url.origin, path]))
      .digest('hex');
    return {
      initial: env.SYNAPSE_STATION_CAMPAIGN_ENABLED === '1',
      url,
      host,
      token,
      confidential: [token, ...confidential],
      path,
      receipt,
      timeout,
      identity,
    };
  } catch {
    throw Error('草稿提交配置无效，请核对 ACCS 内网来源、专用路径、独立写入凭据和超时。');
  }
}
async function addressFor(host, signal) {
  signal.throwIfAborted();
  let cancel;
  const aborted = new Promise((_, reject) => {
    cancel = () => reject(uncertain());
    signal.addEventListener('abort', cancel, { once: true });
  });
  try {
    const address = await Promise.race([
      resolvePrivate(host, async (name, options) => {
        const records = await dns.lookup(name, options);
        check(records.every((r) => allowedIP(r.address)));
        return records;
      }),
      aborted,
    ]);
    check(allowedIP(address));
    return address;
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

function strict(row, fields) {
  check(
    row &&
      typeof row === 'object' &&
      !Array.isArray(row) &&
      [Object.prototype, null].includes(Object.getPrototypeOf(row)),
  );
  const keys = Reflect.ownKeys(row);
  check(
    keys.length === fields.length &&
      fields.every((k) => {
        const field = Object.getOwnPropertyDescriptor(row, k);
        return field?.enumerable && Object.hasOwn(field, 'value');
      }),
  );
}
function text(value, limit, empty = false) {
  check(typeof value === 'string' && value.length <= limit && (empty || value.trim().length > 0));
  check(
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]|:\/\/|(?:api[ _-]?key|token|authorization|cookie|password)\s*[:=：]|(?:bearer|token)\s+\S+|sk-[A-Za-z0-9_-]{10,}/i.test(
      value,
    ),
  );
  return value;
}
function reference(value) {
  check(typeof value === 'string' && idText.test(value));
  return value;
}
function list(values, max, convert) {
  check(Array.isArray(values) && values.length <= max);
  return Array.from(values, convert);
}
function encode(input, config) {
  strict(input, ['key', 'body']);
  const { key, body } = input;
  check(typeof key === 'string' && requestId.test(key));
  strict(body, [
    'name',
    'description',
    'origin',
    'round',
    'plan_id',
    'result_id',
    'route_id',
    'target',
    'steps',
  ]);
  const { origin, target } = body;
  const initial = !!config.initial && body.round === 1 && origin && Object.hasOwn(origin, 'campaign_id');
  if (initial) {
    strict(origin, ['campaign_id', 'branch_id']);
    check(
      typeof origin.campaign_id === 'string' &&
        requestId.test(origin.campaign_id) &&
        typeof origin.branch_id === 'string' &&
        /^[ABC]1$/.test(origin.branch_id),
    );
  } else strict(origin, ['experiment_id', 'code', 'current_version', 'batch_id', 'record_id', 'update_id']);
  strict(target, ['name', 'smiles']);
  check(
    (initial || (positive(origin.experiment_id) && positive(origin.current_version))) && positive(body.round),
  );
  // A positive projection, never a spread of browser-supplied or graph data.
  // The gateway receives no URL, program, device action, schedule or headers.
  const draft = {
    name: text(body.name, 256),
    description: text(body.description, 4096, true),
    origin: initial
      ? { campaign_id: origin.campaign_id, branch_id: origin.branch_id }
      : {
          experiment_id: origin.experiment_id,
          code: reference(origin.code),
          current_version: origin.current_version,
          batch_id: reference(origin.batch_id),
          record_id: reference(origin.record_id),
          update_id: reference(origin.update_id),
        },
    round: body.round,
    plan_id: text(body.plan_id, 220),
    result_id: text(body.result_id, 220),
    route_id: text(body.route_id, 220),
    target: { name: text(target.name, 100), smiles: text(target.smiles, 4096) },
    steps: list(body.steps, 12, (step) => {
      strict(step, ['id', 'name', 'inputs', 'output', 'sources']);
      const inputs = list(step.inputs, 64, (value) => text(value, 4096));
      check(inputs.length);
      return {
        id: text(step.id, 220),
        name: text(step.name, 512),
        inputs,
        output: text(step.output, 4096),
        sources: list(step.sources, 128, (value) => text(value, 512)),
      };
    }),
  };
  check(draft.steps.length && new Set(draft.steps.map((s) => s.id)).size === draft.steps.length);
  const payload = JSON.stringify({
    contract: initial ? 'synapse.accs.initial-draft.v1' : contract,
    intent: 'create_draft',
    request_id: key,
    status: 'DRAFT',
    draft,
  });
  check(
    Buffer.byteLength(payload) <= maxRequest &&
      !config.confidential.some((s) => s === key || (s.length >= 6 && payload.includes(s))),
  );
  return { key, payload };
}

function send(config, address, key, payload, signal) {
  const { url, host, token } = config;
  const secure = url.protocol === 'https:';
  const path = payload ? config.path : config.receipt.replace('{key}', key);
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const req = (secure ? https : http).request(
      {
        hostname: address,
        port: url.port || (secure ? 443 : 80),
        path,
        method: payload ? 'POST' : 'GET',
        agent: false,
        signal,
        ...(secure
          ? { servername: isIP(host) ? '' : host, minVersion: 'TLSv1.2', rejectUnauthorized: true }
          : {}),
        headers: {
          Host: url.host,
          Authorization: 'Bearer ' + token,
          Accept: 'application/json',
          'Cache-Control': 'no-store',
          ...(payload
            ? {
                'Idempotency-Key': key,
                'Content-Type': 'application/json; charset=utf-8',
                'Content-Length': Buffer.byteLength(payload),
              }
            : {}),
        },
      },
      resolve,
    );
    req.once('upgrade', (_res, socket) => {
      socket.destroy();
      reject(uncertain());
    });
    req.once('error', reject);
    req.end(payload);
  });
}
async function receipt(response, key, create, config, signal) {
  const status = response.statusCode;
  const denial = create && [400, 403, 422].includes(status);
  const chunks = [];
  try {
    check(
      (status === 200 || (create && status === 201) || denial) &&
        /^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i.test(
          response.headers['content-type'] ?? '',
        ) &&
        Number(response.headers['content-length'] ?? 0) <= maxReceipt,
    );
    let length = 0;
    for await (const chunk of response) {
      length += chunk.length;
      check(length <= maxReceipt);
      chunks.push(chunk);
    }
    signal.throwIfAborted();
  } finally {
    response.destroy();
  }
  const raw = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
  const value = JSON.parse(raw);
  // JSON.parse alone silently accepts duplicate keys. The receipt is a closed
  // schema with a fixed number of scalar fields and at most one nested object.
  const count = raw.match(/"(?:[^"\\]|\\.)*"\s*:/g)?.length ?? 0;
  check(value?.request_id === key);
  // A GET error cannot describe the original transaction. Only a successful
  // lookup of an explicit, correlated rejection can close that uncertainty.
  if (denial || (!create && status === 200 && value.success === false)) {
    strict(value, ['success', 'request_id', 'rejected']);
    check(count === 3 && value.success === false && value.rejected === true);
    return null;
  }
  strict(value, ['success', 'request_id', 'data']);
  strict(value.data, ['id', 'code', 'current_version', 'status']);
  const { id, code, current_version: version } = value.data;
  check(
    count === 7 &&
      value.success === true &&
      value.data.status === 'DRAFT' &&
      positive(id) &&
      positive(version),
  );
  reference(code);
  text(code, 96);
  check(!isIP(code) && code.toLowerCase() !== config.host.toLowerCase());
  check(
    !code.includes(key) &&
      !config.confidential.some((s) => code === s || (s.length >= 6 && code.includes(s))),
  );
  return { experimentId: id, code, version };
}

// Exactly one dispatch per key in this process. The durable scheduler and
// gateway must also enforce idempotency across service restarts.
export function createStationSubmitter({ env = process.env } = {}) {
  const config = configFor(env);
  const attempted = new Set();
  function prepare(input) {
    if (!config) throw unavailable();
    try {
      return encode(input, config);
    } catch {
      throw Error('待审草稿字段或请求编号无效，请核对原始记录。');
    }
  }
  async function attempt(key, payload, signal) {
    let result;
    try {
      check(typeof key === 'string' && requestId.test(key) && !config.confidential.includes(key));
      const timeout = AbortSignal.timeout(config.timeout);
      const combined = signal ? AbortSignal.any([timeout, signal]) : timeout;
      const address = await addressFor(config.host, combined);
      const response = await send(config, address, key, payload, combined);
      result = await receipt(response, key, !!payload, config, combined);
      combined.throwIfAborted();
    } catch {
      throw uncertain();
    }
    if (!result) {
      const error = Error('网关已明确拒绝创建草稿。');
      error.rejected = true;
      throw error;
    }
    return result;
  }
  return Object.freeze({
    configured: !!config,
    canLookup: !!config?.receipt,
    identity: config?.identity ?? '',
    validate(input) {
      prepare(input);
    },
    async create(input, signal) {
      const { key, payload } = prepare(input);
      check(!attempted.has(key));
      attempted.add(key);
      return attempt(key, payload, signal);
    },
    async lookup(key, signal) {
      if (!config?.receipt) throw unavailable();
      return attempt(key, undefined, signal);
    },
  });
}
