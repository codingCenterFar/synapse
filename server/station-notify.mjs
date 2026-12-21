// One attempt per queue item. Only the administrator supplies destinations.
// The caller owns deadlines, durable retries and delivery bookkeeping.
import { isIP } from 'node:net';
import { lookup as lookupHost } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { resolvePrivate } from './enterprise-llm.mjs';

const requests = Object.freeze({
  scope: '自主研究已触及授权边界，请在值守台核对。',
  approval: '下一轮方案已生成，请登录值守台审核后提交 ACCS 草稿。',
  linked: '回执已核对，下一轮已自动接入值守。',
  deviation: '发现偏差，请在工作台核对。',
  decision: '需要研究者裁决，请在工作台选择下一轮方向。',
  draft: '评审草稿已生成，请在工作台审核。',
  corrected: '关联记录已更正，请核对最新版本。',
  blocked: '跟踪需要处理，请在工作台查看原因。',
  aligned: '本轮核对已完成，暂无需处理。',
});
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const invalid = () => new Error('站点通知配置无效，请核对内网地址及独立通知凭据。');
const failed = () => new Error('站点通知未送达，请检查内网服务及授权。');

function parseAddress(raw, entry = false) {
  if (
    typeof raw !== 'string' ||
    raw.length > 1024 ||
    !/^https?:\/\//i.test(raw) ||
    /[\x00-\x20\x7f?#\\@]/.test(raw)
  )
    throw invalid();
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw invalid();
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const local = ['127.0.0.1', '::1', 'localhost'].includes(host);
  if (
    !host ||
    host.endsWith('.') ||
    url.port === '0' ||
    url.username ||
    url.password ||
    url.pathname.startsWith('//') ||
    (url.protocol !== 'https:' && (entry || !local)) ||
    (entry && raw.replace(/\/$/, '') !== url.origin)
  )
    throw invalid();
  return { url, host };
}

function payload(event, entry) {
  if (
    !event ||
    typeof event.kind !== 'string' ||
    !Object.hasOwn(requests, event.kind) ||
    typeof event.id !== 'string' ||
    !uuid.test(event.id) ||
    typeof event.watchId !== 'string' ||
    !uuid.test(event.watchId) ||
    !Number.isSafeInteger(event.at) ||
    event.at < 1
  )
    throw failed();
  return JSON.stringify({
    kind: event.kind,
    task: event.watchId.slice(0, 8).toUpperCase(),
    request: requests[event.kind],
    ...(entry ? { url: entry.url.origin + '/#space/station' } : {}),
  });
}

function checkFamily(ip) {
  // BlockList may treat IPv4-mapped literals as their embedded IPv4 subnet.
  // The station accepts only native intranet IPv6 or the IPv6 loopback.
  if (isIP(ip) === 6 && !/^f[cd]/i.test(ip) && new URL('https://[' + ip + ']/').hostname !== '[::1]')
    throw failed();
  return ip;
}
async function pinned(host, lookup = lookupHost) {
  return checkFamily(
    await resolvePrivate(host, async (name, options) => {
      const answers = await lookup(name, options);
      for (const record of answers) checkFamily(record.address);
      return answers;
    }),
  );
}
async function privateTargets(hook, entry, lookup, signal) {
  // resolvePrivate rejects a whole DNS answer set if any address is public,
  // link-local or otherwise outside the supported intranet ranges.
  signal.throwIfAborted();
  let cancel;
  const aborted = new Promise((_, reject) => {
    cancel = () => reject(failed());
    signal.addEventListener('abort', cancel, { once: true });
  });
  try {
    const [address] = await Promise.race([
      Promise.all([
        pinned(hook.host, lookup),
        entry && entry.host !== hook.host ? pinned(entry.host, lookup) : undefined,
      ]),
      aborted,
    ]);
    return address;
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

function post({ url, host }, address, token, id, body, signal) {
  const secure = url.protocol === 'https:';
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const req = (secure ? https : http).request(
      {
        hostname: address,
        port: url.port || (secure ? 443 : 80),
        method: 'POST',
        path: url.pathname,
        agent: false,
        signal,
        ...(secure
          ? { servername: isIP(host) ? '' : host, minVersion: 'TLSv1.2', rejectUnauthorized: true }
          : {}),
        headers: {
          Host: url.host,
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Length': Buffer.byteLength(body),
          'Idempotency-Key': id,
        },
      },
      (res) => {
        // Never follow Location and never store or reflect an upstream body.
        const delivered = res.statusCode >= 200 && res.statusCode < 300;
        res.destroy();
        delivered ? resolve() : reject(failed());
      },
    );
    req.once('upgrade', (_res, socket) => {
      socket.destroy();
      reject(failed());
    });
    req.once('error', () => reject(failed()));
    req.end(body);
  });
}

export function createStationNotifier({ env = process.env, lookup } = {}) {
  const endpoint = env.SYNAPSE_STATION_WEBHOOK_URL;
  if (!endpoint) return Object.freeze({ configured: false, async send() {} });
  const hook = parseAddress(endpoint);
  const entry = env.SYNAPSE_STATION_WEBHOOK_ORIGIN
    ? parseAddress(env.SYNAPSE_STATION_WEBHOOK_ORIGIN, true)
    : undefined;
  const token = env.SYNAPSE_STATION_WEBHOOK_TOKEN;
  if (
    typeof token !== 'string' ||
    !/^[!-~]{1,2048}$/.test(token) ||
    Object.keys(env).some(
      (name) =>
        /^(?:SYNAPSE_STATION_TOKEN|SYNAPSE_STATION_SUBMIT_TOKEN|SYNAPSE_ACCS_TOKEN|SYNAPSE_LLM_API_KEY|SYNAPSE_ROUTE_API_(?:KEY|TOKEN)|SYNAPSE_STATION_KEY_.+)$/.test(
          name,
        ) && env[name] === token,
    )
  )
    throw invalid();
  return Object.freeze({
    configured: true,
    async send(event, signal = AbortSignal.timeout(15000)) {
      try {
        const data = { id: event.id, watchId: event.watchId, kind: event.kind, at: event.at };
        const body = payload(data, entry);
        const address = await privateTargets(hook, entry, lookup, signal);
        await post(hook, address, token, data.id, body, signal);
      } catch {
        // Errors from DNS, request setup and AbortSignal can contain secrets.
        throw signal?.aborted ? new Error('站点通知已中止。') : failed();
      }
    },
  });
}
