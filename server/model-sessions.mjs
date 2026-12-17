import { randomBytes } from 'node:crypto';
import { languageConfig, probeLanguage } from './enterprise-llm.mjs';

const ttl = 8 * 60 * 60 * 1000;
const MAX_SESSIONS = 128;
const selectable = new Set(['compatible', 'deepseek-cloud']);
const fields = new Set(['action', 'provider', 'baseUrl', 'model', 'apiKey', 'reuseKey', 'allowCloud']);
const probeErrors = new Set(['auth', 'model', 'network', 'format', 'timeout', 'restricted', 'rate']);
const names = {
  local: 'Qwen3 1.7B · 本机',
  deepseek: 'DeepSeek · 内网',
  compatible: '兼容模型 · 内网',
  'deepseek-cloud': 'DeepSeek · 官方公网',
};
const parse = (provider, baseUrl, model, key) =>
  languageConfig({
    SYNAPSE_LLM_PROVIDER: provider,
    SYNAPSE_LLM_BASE_URL: baseUrl,
    SYNAPSE_LLM_MODEL: model,
    SYNAPSE_LLM_API_KEY: key,
  });

// A shared reverse proxy must explicitly allow the intranet gateways its
// clients may address. Do not publish administrator credentials or derive
// an editable URL from the environment's default language model.
function policy(env, shared) {
  const list = env.SYNAPSE_LLM_ALLOWED_URLS;
  const allowedUrls =
    shared || list !== undefined
      ? [
          ...new Set(
            (list || '')
              .split(/[;,\n]/)
              .map((v) => v.trim())
              .filter((v) => parse('compatible', v, 'probe', '').provider === 'compatible'),
          ),
        ]
      : null;
  const cloudAllowed =
    env.SYNAPSE_LLM_ALLOW_CLOUD === '1' ||
    (!shared &&
      allowedUrls === null &&
      env.SYNAPSE_LLM_ALLOW_CLOUD === undefined &&
      !env.SYNAPSE_LLM_PROVIDER?.trim());
  return {
    allowedUrls,
    cloudAllowed,
    editable: cloudAllowed || allowedUrls === null || allowedUrls.length > 0,
  };
}

// A random capability identifies an in-memory connection. Every successful
// replacement rotates it. A stale capability never selects a different model.
export function modelSessions(server, env, now = Date.now) {
  const access = policy(env, !!server.trustedOrigin);
  const fallback = languageConfig(env);
  const requested = (env.SYNAPSE_LLM_PROVIDER || 'local').trim().toLowerCase();
  const defaultConfig =
    requested === 'deepseek-cloud' && !access.cloudAllowed ? { provider: 'unavailable' } : fallback;
  const sessions = new Map();
  const pending = new Set();
  const sweep = () => {
    const time = now();
    for (const [id, item] of sessions) if (item.expires <= time) sessions.delete(id);
  };
  const timer = setInterval(sweep, 60000);
  timer.unref();
  server.httpServer?.once('close', () => {
    clearInterval(timer);
    sessions.clear();
    for (const ctrl of pending) ctrl.abort();
  });
  function read(req) {
    const token = req.headers['x-synapse-session'];
    if (token === undefined) return { config: defaultConfig, requested };
    const item = sessions.get(token);
    if (!item || item.expires <= now()) {
      sessions.delete(token);
      return { expired: true, config: { provider: 'unavailable' } };
    }
    item.expires = now() + ttl;
    return { item, config: item.config, requested: item.config.provider };
  }
  async function settings(req, res) {
    const token = req.headers['x-synapse-session'];
    const { item, expired } = read(req);
    const send = (status, body) => {
      if (res.destroyed || res.writableEnded) return;
      res.statusCode = status;
      res.end(JSON.stringify(body));
    };
    const fail = (status, error) => send(status, { error });
    if (req.method === 'GET') {
      return send(200, {
        ...access,
        expired: !!expired,
        defaultLabel: names[requested] || '服务端默认模型',
        active: item
          ? {
              provider: item.config.provider,
              model: item.config.model,
              baseUrl: item.baseUrl,
              hasKey: !!item.config.key,
            }
          : null,
      });
    }
    if (req.method !== 'POST') return fail(405, 'invalid');
    if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) return fail(415, 'invalid');
    let body;
    try {
      let raw = '';
      req.setEncoding('utf8');
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 8192) return fail(413, 'invalid');
      }
      body = JSON.parse(raw);
    } catch {
      return fail(400, 'invalid');
    }
    if (
      !body ||
      Array.isArray(body) ||
      typeof body !== 'object' ||
      Object.keys(body).some((k) => !fields.has(k))
    )
      return fail(400, 'invalid');
    if (body.action === 'reset') {
      sessions.delete(token);
      return send(200, { elapsedMs: 0 });
    }
    const { provider, action, reuseKey, allowCloud } = body;
    if (!access.editable) return fail(403, 'restricted');
    if (
      !['apply', 'test'].includes(action) ||
      !selectable.has(provider) ||
      typeof body.baseUrl !== 'string' ||
      typeof body.model !== 'string' ||
      (body.apiKey !== undefined && typeof body.apiKey !== 'string') ||
      (reuseKey !== undefined && typeof reuseKey !== 'boolean') ||
      (allowCloud !== undefined && typeof allowCloud !== 'boolean')
    )
      return fail(400, 'invalid');
    const baseUrl = body.baseUrl.trim();
    if (provider === 'deepseek-cloud') {
      if (!access.cloudAllowed || allowCloud !== true) return fail(403, 'restricted');
    } else if (access.allowedUrls && !access.allowedUrls.includes(baseUrl)) return fail(403, 'restricted');
    if (
      reuseKey &&
      (!item?.config.key || item.config.provider !== provider || item.baseUrl !== baseUrl || body.apiKey)
    )
      return fail(409, 'reenter');
    const key = reuseKey ? item.config.key : (body.apiKey ?? '');
    const config = parse(provider, baseUrl, body.model, key);
    if (config.provider !== provider) return fail(400, 'invalid');
    if (pending.size >= 4) return fail(429, 'rate');
    const controller = new AbortController();
    const cancel = () => controller.abort();
    const deadline = setTimeout(cancel, 20000);
    pending.add(controller);
    res.once('close', cancel);
    const start = now();
    try {
      await probeLanguage(config, controller.signal);
      if (controller.signal.aborted || res.destroyed) return fail(504, 'timeout');
      const elapsedMs = Math.max(1, now() - start);
      if (action === 'test') return send(200, { elapsedMs });
      sweep();
      if (item && sessions.get(token) !== item) return fail(409, 'reenter');
      if (!item && sessions.size >= MAX_SESSIONS) return fail(429, 'rate');
      const session = randomBytes(32).toString('hex');
      sessions.delete(token);
      sessions.set(session, { config, baseUrl, expires: now() + ttl });
      return send(200, { elapsedMs, session });
    } catch (err) {
      const code = controller.signal.aborted ? 'timeout' : probeErrors.has(err?.code) ? err.code : 'network';
      return fail(code === 'timeout' ? 504 : 502, code);
    } finally {
      pending.delete(controller);
      clearTimeout(deadline);
      res.removeListener('close', cancel);
    }
  }
  return { read, settings };
}
