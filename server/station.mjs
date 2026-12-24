import { request } from 'node:http';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { routeProviderConfigured } from './route-provider.mjs';
import { allowRequest } from './access.mjs';
import { isSecureOrigin } from './origin.mjs';
import { accsConfigured } from './accs.mjs';
import { createStationEvents } from './station-events.mjs';

const prefix = '/__synapse/station/';
const digest = (value) => createHash('sha256').update(value).digest();

// The scheduler goes through the same private ACCS/route/evidence adapters
// as the application. Never relay browser cookies, URLs or upstream headers.
export function localBridge(server, trustedOrigin) {
  return {
    intranet: routeProviderConfigured(),
    request(path, init) {
      const monitor = /^\/__synapse\/accs\/experiments\/[1-9]\d{0,15}\/monitor$/.test(path);
      if (
        monitor
          ? init.method !== 'GET'
          : init.method !== 'POST' ||
            !['/__synapse/retro', '/__synapse/route-provider', '/__synapse/evidence'].includes(path)
      )
        throw Error('未知服务。');
      const port = server.address().port,
        origin = trustedOrigin ?? 'http://127.0.0.1:' + port;
      return new Promise((resolve, reject) => {
        const req = request(
          {
            hostname: '127.0.0.1',
            port,
            path,
            method: init.method,
            signal: AbortSignal.any([AbortSignal.timeout(135000), ...(init.signal ? [init.signal] : [])]),
            headers: {
              host: new URL(origin).host,
              origin,
              'content-type': 'application/json',
              ...(init.body ? { 'content-length': Buffer.byteLength(init.body) } : {}),
            },
          },
          (res) => {
            const chunks = [];
            let size = 0;
            res.on('error', reject);
            res.on('data', (chunk) => {
              size += chunk.length;
              if (size > 16 * 1024 * 1024) res.destroy(Error('响应过大。'));
              else chunks.push(chunk);
            });
            res.on('end', () => {
              if (!/^application\/json\b/i.test(res.headers['content-type'] || '') || res.statusCode === 204)
                return reject(Error('未取得数据。'));
              resolve(
                new Response(Buffer.concat(chunks), {
                  status: res.statusCode,
                  headers: { 'content-type': 'application/json' },
                }),
              );
            });
          },
        );
        req.on('error', reject);
        req.end(init.body);
      });
    },
  };
}
export async function mountStation({ httpServer: server, trustedOrigin, middlewares }) {
  const env = process.env;
  if (env.SYNAPSE_STATION_ENABLED !== undefined && !['0', '1', ''].includes(env.SYNAPSE_STATION_ENABLED))
    throw Error('SYNAPSE_STATION_ENABLED 只接受 0 或 1。');
  if (env.SYNAPSE_STATION_ENABLED !== '1') {
    middlewares.use((req, res, next) => {
      if (req.url !== prefix + 'health') return next();
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify({ enabled: false }));
    });
    return;
  }
  const token = env.SYNAPSE_STATION_TOKEN;
  if (
    !token ||
    !/^[!-~]{32,256}$/.test(token) ||
    Object.entries(env).some(
      ([k, v]) =>
        /^SYNAPSE_(?:STATION_(?:KEY_.+|WEBHOOK_TOKEN|SUBMIT_TOKEN)|LLM_API_KEY|ACCS_TOKEN|ROUTE_API_(TOKEN|KEY))$/.test(
          k,
        ) && v === token,
    )
  )
    throw Error('请设置独立的值守口令 SYNAPSE_STATION_TOKEN。');
  const reviewer = env.SYNAPSE_STATION_APPROVER_TOKEN;
  if (
    reviewer !== undefined &&
    (!/^[!-~]{32,256}$/.test(reviewer) ||
      Object.entries(env).some(
        ([k, v]) => k !== 'SYNAPSE_STATION_APPROVER_TOKEN' && k.startsWith('SYNAPSE_') && v === reviewer,
      ))
  )
    throw Error('请为审核人配置独立口令。');
  const { createScheduler, StationError } = await import('./station-service.mjs');
  const service = createScheduler({ bound: localBridge(server, trustedOrigin) });
  const events = createStationEvents();
  const store = service.store;
  // Changing the approval policy invalidates sessions issued with different privileges.
  const key = (t, privileged = false) =>
    createHmac('sha256', token)
      .update(
        JSON.stringify([t, env.SYNAPSE_STATION_SUBMIT_ENABLED === '1', privileged ? reviewer : !!reviewer]),
      )
      .digest('hex');
  const cookie = (v, max) =>
    'synapse_station=' +
    v +
    '; HttpOnly; SameSite=Strict; Path=' +
    prefix +
    (isSecureOrigin(trustedOrigin) ? '; Secure' : '') +
    (max === undefined ? '' : '; Max-Age=' + max);
  let denied = 0,
    resetAt = 0;
  server.once('listening', () => service.start());
  server.once('close', () => {
    events.close();
    service.close();
  });
  const info = (privileged) => ({
    canApprove: !reviewer || privileged,
    enabled: true,
    authenticated: true,
    accs: accsConfigured(),
    ...service.info(),
  });
  middlewares.use(async (req, res, next) => {
    if (!req.url.startsWith(prefix)) return next();
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    const send = (value, status = 200) => {
      res.statusCode = status;
      res.end(JSON.stringify(value));
    };
    const fail = (error, status) => send({ error }, status);
    try {
      if (!allowRequest(req, trustedOrigin) || req.headers['x-synapse-station'] !== '1')
        return fail('请从受信任的工作台访问。', 403);
      const url = new URL(req.url, 'http://localhost'),
        path = url.pathname.slice(prefix.length);
      const session = req.headers.cookie?.match(/(?:^|;\s*)synapse_station=([a-f0-9]{64})(?:;|$)/)?.[1];
      const privileged = !!(session && reviewer && store.valid(key(session, true)));
      const sessionKey = session && key(session, privileged);
      const auth = sessionKey && store.valid(sessionKey);
      if (path === 'health' && req.method === 'GET')
        return send(auth ? info(privileged) : { enabled: true, authenticated: false });
      if (!auth && path !== 'login') return fail('请重新登录服务器值守台。', 401);
      if (path === 'events' && req.method === 'GET') {
        events.handle(req, res, { service, isSessionValid: () => !!store.valid(sessionKey) });
        return;
      }
      const seminarPath = path === 'seminars' || /^seminars\/[a-f0-9-]{36}$/.test(path);
      if (seminarPath && req.method === 'GET') {
        if (path === 'seminars')
          return send({
            enabled: service.seminars.enabled,
            agents: service.seminars.agents,
            items: service.seminars.list(),
            programs: service.campaign.programs
              .list()
              .map(({ id, topic, state, metric }) => ({ id, topic, state, metric })),
          });
        const before = url.searchParams.get('before');
        return send(
          service.seminars.detail(
            path.slice(9),
            before === null ? undefined : Number(before),
            url.searchParams.get('since'),
          ),
        );
      }
      if (seminarPath && reviewer && !privileged) return fail('请使用审核口令管理持续研讨。', 403);
      if (path === 'state' && req.method === 'GET') {
        const before = Number(url.searchParams.get('before'));
        if (!Number.isSafeInteger(before) || before < 0) return fail('历史位置无效。', 400);
        return send(service.state(url.searchParams.get('since'), before));
      }
      if (req.method !== 'POST' || !/^application\/json\b/i.test(req.headers['content-type'] || ''))
        return fail('请求格式有误。', 400);
      const limit =
        path === 'discoveries' || seminarPath
          ? 6 * 1024 * 1024
          : path === 'jobs'
            ? 512 * 1024
            : ['campaigns', 'programs'].includes(path)
              ? 8192
              : 2048;
      let n = 0;
      const chunks = [];
      for await (const chunk of req) {
        n += chunk.length;
        if (n > limit) return fail('请求体过大。', 413);
        chunks.push(chunk);
      }
      let body;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        return fail('请求无效。', 400);
      }
      if (!body || typeof body !== 'object' || Array.isArray(body)) return fail('请求无效。', 400);
      if (path === 'login') {
        if (Date.now() > resetAt) {
          denied = 0;
          resetAt = Date.now() + 60000;
        }
        if (denied >= 10) return fail('尝试过多，请稍后再试。', 429);
        const secret = digest(typeof body.token === 'string' ? body.token : '');
        const reviewerLogin = !!reviewer && timingSafeEqual(digest(reviewer), secret);
        if (!timingSafeEqual(digest(token), secret) && !reviewerLogin) {
          denied++;
          return fail('值守口令无效。', 401);
        }
        if (auth) store.revoke(sessionKey);
        const v = randomBytes(32).toString('hex'),
          keep = body.keep === true;
        store.session(key(v, reviewerLogin), keep ? 604800000 : 43200000);
        res.setHeader('Set-Cookie', cookie(v, keep ? 604800 : undefined));
        return send(info(reviewerLogin));
      }
      if (path === 'logout') {
        store.revoke(sessionKey);
        res.setHeader('Set-Cookie', cookie('', 0));
        return send({ ok: true });
      }
      if (seminarPath) {
        if (!store.valid(sessionKey)) return fail('请重新登录。', 401);
        if (path === 'seminars') return send(service.seminars.launch(body), 201);
        return send(service.seminars.command(path.slice(9), body));
      }
      if (path === 'discoveries') {
        if (!store.valid(sessionKey)) return fail('请重新登录。', 401);
        if (reviewer && !privileged) return fail('请使用审核口令管理研究方向。', 403);
        if (!service.campaign.programs.enabled || body.confirmed !== true || !body.selection)
          return fail('自主发现立项通道尚未启用或未授权。', 409);
        const { reproduce } = await import('./station-frontier.mjs');
        let data;
        try {
          data = await reproduce(body.selection);
        } catch (e) {
          return fail(
            e.message === 'busy'
              ? '站点正在复核另一份资料，请稍后再试。'
              : '无法从本次资料复现所选结构，请重新核对。',
            409,
          );
        }
        if (!store.valid(sessionKey) || res.destroyed) return fail('会话已失效。', 401);
        return send(service.campaign.programs.launch(body, data), 201);
      }
      if (path === 'programs' || /^programs\/[a-f0-9-]{36}$/.test(path)) {
        if (!store.valid(sessionKey)) return fail('请重新登录。', 401);
        if (reviewer && !privileged) return fail('请使用审核口令管理研究方向。', 403);
        if (path === 'programs') return send(service.campaign.programs.launch(body), 201);
        return send(service.campaign.programs.action(path.slice(9), body));
      }
      if (path === 'campaigns' || /^campaigns\/[a-f0-9-]{36}$/.test(path)) {
        if (!store.valid(sessionKey)) return fail('请重新登录。', 401);
        if (reviewer && !privileged && (path === 'campaigns' || body.action !== 'plan'))
          return fail('请使用审核口令登录后管理研究项目。', 403);
        if (path === 'campaigns') {
          if (!accsConfigured() || !env.SYNAPSE_ACCS_RESULT_PATH)
            return fail('请配置 ACCS 读取与结果接口后再启动。', 409);
          return send(service.campaign.launch(body), 201);
        }
        return send(service.campaign.action(path.slice(10), body));
      }
      if (path === 'jobs') return send(await service.add(body), 201);
      if (/^jobs\/[a-f0-9-]{36}$/.test(path)) {
        const id = path.slice(5);
        if (
          reviewer &&
          !privileged &&
          ['approve', 'withdraw', 'authorize', 'amend', 'suspend', 'continue', 'revoke'].includes(body.action)
        )
          return fail('请使用审核口令登录。', 403);
        // Confirmation is scoped to this signed-in browser and the exact
        // immutable proposal served to it, including its source revision.
        const ticket = (v) =>
          createHmac('sha256', token)
            .update(JSON.stringify(['review', session, id, v.rev, v.planId, v.fingerprint]))
            .digest('hex');
        if (
          ['approve', 'withdraw'].includes(body.action) &&
          (typeof body.ticket !== 'string' || !timingSafeEqual(digest(body.ticket), digest(ticket(body))))
        )
          return fail('请在当前登录会话中重新打开审核。', 409);
        const value = await service.action(
          id,
          body,
          () => store.valid(sessionKey) && (!reviewer || privileged || body.action === 'inspect'),
        );
        return send(body.action === 'inspect' ? { ...value, ticket: ticket(value) } : value);
      }
      if (path === 'notices') {
        service.notice(body);
        return send({ ok: true });
      }
      return fail('未知操作。', 404);
    } catch (e) {
      if (e instanceof StationError) return fail(e.message, e.status);
      fail('值守服务暂不可用，请检查服务器状态。', 503);
    }
  });
}
