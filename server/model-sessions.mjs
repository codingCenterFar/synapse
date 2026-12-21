import { createHash, createHmac, randomBytes } from 'node:crypto';
import { discoverLanguage, languageConfig, probeLanguage } from './enterprise-llm.mjs';

const ttl = 8 * 60 * 60 * 1000;
const MAX_SESSIONS = 128;
// A pool can contain the same deployment twice under different credentials.
// Equality is useful to the scheduler, but neither the address nor a reusable
// credential belongs in a checkpoint. The comparison key lives with the service.
const deploymentKey = randomBytes(32);
export function deploymentIdentity(config) {
  const target = JSON.stringify([config.provider, config.url?.origin, config.path, config.model]);
  // Only the local profile lookup is stable across service restarts. Neither
  // identifier grants access or replaces validation of the current binding.
  const deployment = createHmac('sha256', deploymentKey).update(target).digest('hex').slice(0, 32);
  const profileId = createHash('sha256')
    .update('synapse.pool.profile.v1:')
    .update(target)
    .digest('hex')
    .slice(0, 32);
  return { deployment, profileId };
}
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
export function allowedIntranetUrls(env, shared = false) {
  const list = env.SYNAPSE_LLM_ALLOWED_URLS;
  return shared || list !== undefined
    ? [
        ...new Set(
          (list || '')
            .split(/[;,\n]/)
            .map((v) => v.trim())
            .filter((v) => parse('compatible', v, 'probe', '').provider === 'compatible'),
        ),
      ]
    : null;
}
function policy(env, shared) {
  const allowedUrls = allowedIntranetUrls(env, shared);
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
export function modelSessions(server, env, now = Date.now, localAvailable = () => false) {
  const access = policy(env, !!server.trustedOrigin);
  const fallback = languageConfig(env);
  const requested = (env.SYNAPSE_LLM_PROVIDER || 'local').trim().toLowerCase();
  const defaultConfig =
    requested === 'deepseek-cloud' && !access.cloudAllowed ? { provider: 'unavailable' } : fallback;
  const sessions = new Map();
  const pending = new Set();
  function revoke(id) {
    const item = sessions.get(id);
    if (!item) return;
    sessions.delete(id);
    item.lifetime.abort();
  }
  const sweep = () => {
    const time = now();
    for (const [id, item] of sessions) if (item.expires <= time) revoke(id);
  };
  const timer = setInterval(sweep, 60000);
  timer.unref();
  server.httpServer?.once('close', () => {
    clearInterval(timer);
    for (const id of sessions.keys()) revoke(id);
    for (const ctrl of pending) ctrl.abort();
  });
  function read(req) {
    const token = req.headers['x-synapse-session'];
    const slot = req.headers['x-synapse-seat'];
    const pool = req.headers['x-synapse-pool'];
    const binding = req.headers['x-synapse-binding'];
    const unavailable = { config: { provider: 'unavailable' } };
    if (slot !== undefined && !/^R[1-4]$/.test(slot)) return { ...unavailable, mismatch: true };
    if (pool !== undefined && !/^P[1-8]$/.test(pool)) return { ...unavailable, mismatch: true };
    if (token === undefined) {
      // Only an ordinary request can inherit the default assistant model.
      if (binding !== undefined) return { ...unavailable, mismatch: true };
      return slot || pool ? unavailable : { config: defaultConfig, requested };
    }
    const item = sessions.get(token);
    if (!item || item.expires <= now()) {
      revoke(token);
      return { expired: true, ...unavailable };
    }
    // A wrong scope never exposes or revokes another seat's settings.
    if (item.scope !== (pool ?? slot) || (binding !== undefined && binding !== item.binding))
      return { ...unavailable, mismatch: true };
    item.expires = now() + ttl;
    return { item, config: item.config, requested: item.config.provider };
  }
  async function settings(req, res) {
    const token = req.headers['x-synapse-session'];
    const poolId = req.headers['x-synapse-pool'];
    const slot = req.headers['x-synapse-seat'];
    const scope = poolId ?? slot;
    const { item, expired, mismatch } = read(req);
    const send = (status, body) => {
      if (res.destroyed || res.writableEnded) return;
      res.statusCode = status;
      res.end(JSON.stringify(scope && status === 200 ? { ...body, slot, poolId } : body));
    };
    const fail = (status, error) => send(status, { error });
    if (mismatch || (slot && poolId)) return fail(409, 'reenter');
    if (req.method === 'GET') {
      return send(200, {
        ...access,
        ...(scope
          ? {
              cloudAllowed: false,
              editable: access.allowedUrls === null || access.allowedUrls.length > 0,
              localAvailable: localAvailable(),
            }
          : {}),
        expired: !!expired,
        defaultLabel: names[requested] || '服务端默认模型',
        active: item
          ? {
              provider: item.config.provider,
              model: item.config.model,
              baseUrl: item.baseUrl,
              hasKey: !!item.config.key,
              ...(scope
                ? { binding: item.binding, deployment: item.deployment, profileId: item.profileId }
                : {}),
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
    // The previous connection may have been revoked while the request body
    // was arriving. Check again before a probe can reuse its credential.
    if (item && read(req).item !== item) return fail(409, 'reenter');
    if (body.action === 'reset') {
      revoke(token);
      return send(200, { elapsedMs: 0 });
    }
    const { provider, action, reuseKey, allowCloud } = body;
    function attach(config, baseUrl, elapsedMs) {
      if (action === 'test') return send(200, { elapsedMs });
      sweep();
      if (item && sessions.get(token) !== item) return fail(409, 'reenter');
      if (!item && sessions.size >= MAX_SESSIONS) return fail(429, 'rate');
      const session = randomBytes(32).toString('hex');
      // binding can be frozen in a checkpoint, but is never sufficient to
      // recover the connection or use its credentials.
      const binding = scope ? randomBytes(16).toString('hex') : undefined;
      const identity = poolId ? deploymentIdentity(config) : {};
      revoke(token);
      sessions.set(session, {
        config,
        baseUrl,
        scope,
        binding,
        ...identity,
        lifetime: new AbortController(),
        expires: now() + ttl,
      });
      return send(200, { elapsedMs, session, binding, ...identity });
    }
    const discover = action === 'discover';
    if (
      discover &&
      (!poolId ||
        token !== undefined ||
        provider !== 'compatible' ||
        body.model !== undefined ||
        reuseKey !== undefined ||
        allowCloud !== undefined)
    )
      return fail(403, 'restricted');
    if (scope && provider === 'local') {
      if (!['apply', 'test'].includes(action) || Object.keys(body).length !== 2) return fail(400, 'invalid');
      if (!localAvailable()) return fail(503, 'model');
      return attach({ provider, model: 'Qwen3 1.7B' }, undefined, 0);
    }
    if (scope && (provider !== 'compatible' || allowCloud !== undefined)) return fail(403, 'restricted');
    if (!access.editable) return fail(403, 'restricted');
    if (
      !['apply', 'test', 'discover'].includes(action) ||
      !selectable.has(provider) ||
      typeof body.baseUrl !== 'string' ||
      (!discover && typeof body.model !== 'string') ||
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
    const config = parse(provider, baseUrl, discover ? 'probe' : body.model, key);
    if (config.provider !== provider) return fail(400, 'invalid');
    // A member's model name is public in the research record. Reject a
    // misplaced URL or credential before it can be used as a display name.
    if (scope && !discover && (config.model.includes('://') || config.model === key))
      return fail(400, 'invalid');
    if (pending.size >= 4) return fail(429, 'rate');
    const controller = new AbortController();
    const cancel = () => controller.abort();
    const deadline = setTimeout(cancel, 20000);
    pending.add(controller);
    res.once('close', cancel);
    const start = now();
    try {
      if (discover) {
        const models = await discoverLanguage(config, controller.signal);
        if (controller.signal.aborted || res.destroyed) return fail(504, 'timeout');
        return send(200, { models });
      }
      await probeLanguage(config, controller.signal);
      if (controller.signal.aborted || res.destroyed) return fail(504, 'timeout');
      return attach(config, baseUrl, Math.max(1, now() - start));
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
