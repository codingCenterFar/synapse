import { strict as assert } from 'node:assert';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { localBridge, mountStation } from './station.mjs';

const prefix = '/__synapse/station/';
const host = '127.0.0.1';
const secret = () => randomBytes(32).toString('hex');
const snapshot = {
  experimentId: 7,
  code: 'TEST-7',
  version: 2,
  batchId: 'TEST-BATCH',
  status: 'RUNNING',
  terminal: false,
  completedAt: null,
  updatedAt: 100,
  resultState: 'pending',
  stepTotal: 0,
  steps: [],
  forecasts: [],
  results: [],
};
const target = {
  id: 'ref-0000000000000001',
  projectId: 'fixture-study',
  branch: 'A',
  revision: 2,
  resultId: 'fixture-batch',
  routeId: 'fixture-route',
  candidate: 1,
  at: 50,
  steps: 2,
  score: 81,
  availability: 75,
  stock: true,
  total: 2,
  covered: 1,
  exact: 1,
  papers: 1,
  patents: 1,
  offline: false,
  warnings: 1,
  errors: 0,
  conflict: false,
};
const seed = {
  target,
  goal: {
    target: {
      id: 'example',
      name: '示例',
      englishName: 'Ethanol',
      formula: 'C2H6O',
      smiles: 'CCO',
      complexity: 'normal',
    },
    text: '示例',
    routeSource: 'local',
    real: true,
    scope: 'full',
    preference: 'score',
  },
};
const binding = { snapshot, targetId: target.id, interval: 300, metric: 'yield', auto: false };
const json = (res, data, status = 200) =>
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(data));
async function listen(server) {
  server.listen(0, host);
  await once(server, 'listening');
  return host + ':' + server.address().port;
}
async function close(server) {
  if (!server?.listening) return;
  const stopped = once(server, 'close');
  server.close();
  server.closeAllConnections();
  await stopped;
}

// Exercise the actual middleware and SQLite session store. Only this test's
// listeners can receive network traffic. Never load a user's server settings.
async function isolated(t) {
  const dir = await mkdtemp(join(tmpdir(), 'station-http-test-'));
  const previous = Object.entries(process.env).filter(([k]) => k.startsWith('SYNAPSE_'));
  const clear = () => {
    for (const k of Object.keys(process.env)) if (k.startsWith('SYNAPSE_')) delete process.env[k];
  };
  const calls = [];
  const guard = createServer((req, res) => {
    calls.push(req.url);
    json(res, {}, 404);
  });
  const monitors = [];
  let server;
  t.after(async () => {
    try {
      await close(server);
      await close(guard);
    } finally {
      clear();
      Object.assign(process.env, Object.fromEntries(previous));
      await rm(dir, { recursive: true, force: true });
    }
    assert.deepEqual(calls, [], 'No model or external service was required for station HTTP tests');
  });
  clear();
  const endpoint = 'http://' + (await listen(guard));
  const token = secret();
  const base = {
    SYNAPSE_STATION_ENABLED: '1',
    SYNAPSE_STATION_DIR: dir,
    SYNAPSE_STATION_TOKEN: token,
    SYNAPSE_ACCS_ORIGIN: endpoint,
    SYNAPSE_ACCS_TOKEN: secret(),
    SYNAPSE_STATION_KEY_1: secret(),
    SYNAPSE_STATION_KEY_2: secret(),
    SYNAPSE_STATION_MODELS: JSON.stringify(
      [1, 2].map((n) => ({
        id: 'S' + n,
        provider: 'compatible',
        model: 'qa-' + n,
        baseUrl: endpoint + '/service/' + n,
        apiKeyEnv: 'SYNAPSE_STATION_KEY_' + n,
      })),
    ),
  };
  async function start(overrides = {}, trustedOrigin) {
    await close(server);
    clear();
    Object.assign(process.env, base, overrides);
    let handler;
    server = createServer((req, res) =>
      handler(req, res, () => {
        if (req.url === '/__synapse/accs/experiments/7/monitor') {
          monitors.push({ method: req.method, headers: req.headers });
          return json(res, snapshot);
        }
        json(res, { fallthrough: true }, 404);
      }),
    );
    await mountStation({
      httpServer: server,
      trustedOrigin,
      middlewares: {
        use(fn) {
          handler = fn;
        },
      },
    });
    const address = await listen(server);
    const origin = trustedOrigin ?? 'http://' + address;
    const port = server.address().port;
    function api(
      path,
      {
        body,
        method = body === undefined ? 'GET' : 'POST',
        cookie,
        headers = {},
        marker = '1',
        source = origin,
      } = {},
    ) {
      const raw = typeof body === 'string' ? body : body === undefined ? undefined : JSON.stringify(body);
      return new Promise((resolve, reject) => {
        const req = request(
          {
            hostname: host,
            port,
            agent: false,
            method,
            path: prefix + path,
            headers: {
              host: new URL(origin).host,
              ...(source ? { origin: source } : {}),
              'sec-fetch-site': 'same-origin',
              ...(marker ? { 'x-synapse-station': marker } : {}),
              ...(cookie ? { cookie } : {}),
              ...(raw !== undefined
                ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(raw) }
                : {}),
              ...headers,
            },
          },
          (res) => {
            let text = '';
            res.setEncoding('utf8');
            res.on('data', (s) => (text += s));
            res.on('error', reject);
            res.on('end', () => {
              try {
                const secrets = [
                  base.SYNAPSE_STATION_KEY_1,
                  base.SYNAPSE_STATION_KEY_2,
                  base.SYNAPSE_ACCS_TOKEN,
                  process.env.SYNAPSE_STATION_TOKEN,
                  endpoint,
                ];
                assert.ok(!secrets.some((v) => v && text.includes(v)));
                const cookieHeader = res.headers['set-cookie']?.[0] ?? '';
                resolve({
                  status: res.statusCode,
                  headers: res.headers,
                  body: JSON.parse(text),
                  cookie: cookieHeader.split(';')[0],
                  attributes: cookieHeader
                    .split(';')
                    .slice(1)
                    .map((s) => s.trim()),
                });
              } catch (error) {
                reject(error);
              }
            });
          },
        );
        req.once('error', reject);
        req.end(raw);
      });
    }
    const login = (keep = false, cookie) =>
      api('login', { body: { token: process.env.SYNAPSE_STATION_TOKEN, keep }, cookie });
    return { api, login, address, origin };
  }
  return { start, token, dir, monitors, stop: () => close(server) };
}

test('disabled stations expose no job or session endpoint and require no credentials', async (t) => {
  const fixture = await isolated(t);
  const { api } = await fixture.start({ SYNAPSE_STATION_ENABLED: '0', SYNAPSE_STATION_TOKEN: '' });
  const check = await api('health');
  assert.equal(check.status, 200);
  assert.deepEqual(check.body, { enabled: false });
  assert.equal(check.headers['cache-control'], 'no-store');
  for (const path of ['login', 'jobs', 'state', 'notices', 'logout']) {
    const result = await api(path, path === 'state' ? {} : { body: {} });
    assert.equal(result.status, 404);
    assert.equal(result.body.fallthrough, true);
    assert.ok(!result.cookie);
  }
});

test('enabled stations require a separate server token before binding a listener', async (t) => {
  const { start, token } = await isolated(t);
  for (const patch of [
    { SYNAPSE_STATION_TOKEN: '' },
    { SYNAPSE_STATION_TOKEN: 'short' },
    { SYNAPSE_STATION_TOKEN: 'not valid ' + token },
    ...[
      'SYNAPSE_ACCS_TOKEN',
      'SYNAPSE_LLM_API_KEY',
      'SYNAPSE_ROUTE_API_TOKEN',
      'SYNAPSE_ROUTE_API_KEY',
      'SYNAPSE_STATION_WEBHOOK_TOKEN',
      'SYNAPSE_STATION_KEY_1',
    ].map((k) => ({ [k]: token })),
  ])
    await assert.rejects(start(patch), /独立的值守口令/);
});

test('HTTP login issues a narrow HttpOnly cookie, rotates just that session, and logout revokes it', async (t) => {
  const fixture = await isolated(t);
  const { api, login } = await fixture.start();
  const publicInfo = await api('health');
  assert.deepEqual(publicInfo.body, { enabled: true, authenticated: false });
  const unauthenticated = await api('state', {
    headers: { 'x-synapse-session': secret(), authorization: 'Bearer ' + secret() },
  });
  assert.equal(unauthenticated.status, 401);
  const denied = await api('login', { body: { token: secret() } });
  assert.equal(denied.status, 401);
  assert.equal(denied.cookie, '');
  const session = await login();
  assert.equal(session.status, 200);
  assert.ok(/^synapse_station=[a-f0-9]{64}$/.test(session.cookie));
  assert.ok(!session.cookie.includes(fixture.token));
  assert.deepEqual(session.attributes.sort(), ['HttpOnly', 'Path=' + prefix, 'SameSite=Strict'].sort());
  assert.equal(session.body.authenticated, true);
  assert.deepEqual(session.body.models, [
    { id: 'S1', model: 'qa-1' },
    { id: 'S2', model: 'qa-2' },
  ]);
  const other = await login();
  const next = await login(true, session.cookie);
  assert.ok(next.cookie !== session.cookie && next.cookie !== other.cookie);
  assert.ok(next.attributes.includes('Max-Age=604800'));
  assert.equal((await api('state', { cookie: session.cookie })).status, 401);
  const state = await api('state', { cookie: 'unrelated=yes; ' + next.cookie + '; other=cookie' });
  assert.equal(state.status, 200);
  assert.equal(state.headers['cache-control'], 'no-store');
  assert.deepEqual(state.body.jobs, []);
  assert.deepEqual(state.body.notices, []);
  assert.deepEqual(state.body.frames, []);
  assert.ok(!JSON.stringify(state.body).includes(next.cookie.split('=')[1]));
  const same = await api('state?since=' + encodeURIComponent(state.body.version), { cookie: next.cookie });
  assert.deepEqual(same.body, { version: state.body.version });
  const logout = await api('logout', { cookie: next.cookie, body: {} });
  assert.equal(logout.status, 200);
  assert.equal(logout.cookie, 'synapse_station=');
  assert.ok(logout.attributes.includes('Max-Age=0'));
  assert.equal((await api('state', { cookie: next.cookie })).status, 401);
  assert.equal((await api('state', { cookie: other.cookie })).status, 200);
});

test('a private persistent session survives service restart but not a change of administrator token', async (t) => {
  const fixture = await isolated(t);
  const service = await fixture.start();
  const { cookie } = await service.login(true);
  await fixture.stop();
  const db = await readFile(join(fixture.dir, 'station.sqlite'));
  assert.ok(!db.includes(fixture.token) && !db.includes(cookie.split('=')[1]));
  const restored = await fixture.start();
  assert.equal((await restored.api('state', { cookie })).status, 200);
  const rotated = await fixture.start({ SYNAPSE_STATION_TOKEN: secret() });
  assert.equal((await rotated.api('state', { cookie })).status, 401);
  assert.equal((await rotated.login(true)).status, 200);
});

test('station-only and remembered sessions expire independently at their server deadlines', async (t) => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const fixture = await isolated(t);
  const { api, login } = await fixture.start();
  const tab = await login(),
    remembered = await login(true);
  now += 12 * 3600000;
  assert.equal((await api('state', { cookie: tab.cookie })).status, 401);
  assert.equal((await api('state', { cookie: remembered.cookie })).status, 200);
  now += 6.5 * 86400000;
  assert.equal((await api('state', { cookie: remembered.cookie })).status, 401);
});

test('same-origin and explicit request marker are required even with a valid cookie', async (t) => {
  const fixture = await isolated(t);
  for (const proxy of [undefined, 'https://station.invalid:8443']) {
    const { api, login } = await fixture.start({}, proxy);
    const signed = await login();
    assert.equal(signed.attributes.includes('Secure'), !!proxy);
    const cookie = signed.cookie;
    for (const invalid of [
      { source: 'https://unrelated.invalid' },
      { marker: '' },
      { marker: '0' },
      { headers: { host: 'unrelated.invalid' } },
      { headers: { 'sec-fetch-site': 'cross-site' } },
    ]) {
      assert.equal((await api('state', { ...invalid, cookie })).status, 403);
      assert.equal((await api('logout', { ...invalid, cookie, body: {} })).status, 403);
    }
    assert.equal((await api('state', { source: '', cookie })).status, 200);
    assert.equal((await api('logout', { source: '', cookie, body: {} })).status, 403);
    assert.equal((await api('state', { cookie })).status, 200);
  }
});

test('authenticated station routes validate input shape, payload bounds, history pagination and job actions', async (t) => {
  const fixture = await isolated(t);
  const { api, login } = await fixture.start();
  const { cookie } = await login();
  const post = (route, body, options = {}) => api(route, { cookie, body, ...options });
  const initial = await api('state', { cookie });
  assert.equal((await api('state?before=-1', { cookie })).status, 400);
  assert.equal((await api('state?before=1.5', { cookie })).status, 400);
  assert.deepEqual((await api('state?before=1', { cookie })).body.frames, []);
  for (const row of [
    await post('login', {}, { method: 'PATCH' }),
    await post('jobs', {}, { headers: { 'content-type': 'text/plain' } }),
    await post('jobs', 'invalid JSON'),
    await post('jobs', '[]'),
    await post('jobs', 'null'),
    await post('jobs', {}),
    await post('notices', { action: 'unknown', id: randomBytes(8).toString('hex') }),
  ]) {
    assert.ok([400, 405, 409].includes(row.status));
    assert.ok(!row.cookie);
  }
  assert.equal((await post('jobs', { large: 'z'.repeat(512 * 1024) })).status, 413);
  assert.equal((await post('notices', { large: 'z'.repeat(2048) })).status, 413);
  assert.equal((await post('unregistered', {})).status, 404);
  assert.equal((await post('jobs/7', {})).status, 404);
  assert.equal(
    (await post('jobs', { binding, seed: { ...seed, target: { ...target, errors: 1 } } })).status,
    400,
  );
  assert.deepEqual(fixture.monitors, []);
  const unchanged = await api('state', { cookie });
  assert.deepEqual(unchanged.body.jobs, initial.body.jobs);
  assert.equal((await api('state', { cookie })).status, 200);
});

test('a validated watch reaches only the internal monitor and a stale UI revision cannot alter the job', async (t) => {
  const fixture = await isolated(t);
  const proxy = 'https://station.invalid:8443';
  const { api, login } = await fixture.start({}, proxy);
  const { cookie } = await login(true);
  const created = await api('jobs', {
    cookie,
    body: { binding, seed },
    headers: {
      authorization: 'Bearer synthetic-browser-header',
      'x-synapse-session': secret(),
    },
  });
  assert.equal(created.status, 201);
  assert.ok(fixture.monitors.length >= 1);
  const state = async () => (await api('state', { cookie })).body;
  const initial = await state();
  assert.equal(initial.jobs.length, 1);
  const first = initial.jobs[0];
  assert.equal(first.id, created.body.id);
  assert.equal(first.experimentId, 7);
  assert.equal(first.phase, 'watching');
  assert.equal(first.paused, false);
  const route = 'jobs/' + first.id;
  const act = (action, rev) => api(route, { cookie, body: { action, rev } });
  assert.equal((await act('unknown', first.rev)).status, 400);
  assert.equal((await act('pause', first.rev)).status, 200);
  const paused = (await state()).jobs[0];
  assert.ok(paused.paused && paused.rev > first.rev);
  assert.equal((await act('resume', first.rev)).status, 409);
  assert.equal((await state()).jobs[0].paused, true);
  assert.equal((await act('resume', paused.rev)).status, 200);
  const resumed = await state();
  assert.equal(resumed.jobs[0].paused, false);
  assert.ok(resumed.frames.length > initial.frames.length);
  assert.ok(fixture.monitors.length >= 2);
  for (const { method, headers } of fixture.monitors) {
    assert.equal(method, 'GET');
    assert.equal(headers.host, new URL(proxy).host);
    assert.equal(headers.origin, proxy);
    assert.equal(headers.authorization, undefined);
    assert.equal(headers.cookie, undefined);
    assert.ok(!Object.keys(headers).some((h) => h.startsWith('x-synapse-')));
  }
  const restarted = await fixture.start({}, proxy);
  const restored = await restarted.api('state', { cookie });
  assert.equal(restored.status, 200);
  assert.equal(restored.body.jobs[0].id, first.id);
  assert.equal(restored.body.jobs[0].phase, 'watching');
});

test('internal service bridge accepts only the intended local read and inference methods, without caller headers or upstream cookies', async (t) => {
  const calls = [];
  const service = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    calls.push({ method: req.method, path: req.url, headers: req.headers, body });
    res.setHeader('Set-Cookie', 'not-visible=yes');
    json(res, { ok: true });
  });
  const address = await listen(service);
  t.after(() => close(service));
  const bridge = localBridge(service);
  const headers = {
    authorization: 'Bearer not-forwarded',
    cookie: 'not-visible=yes',
    'x-opaque-test': 'not-forwarded',
  };
  for (const [path, method] of [
    ['/__synapse/assistant', 'POST'],
    ['/__synapse/station/state', 'GET'],
    ['/__synapse/accs/validate', 'POST'],
    ['/__synapse/accs/experiments/7/monitor', 'POST'],
    ['/__synapse/accs/experiments/0/monitor', 'GET'],
    ['/__synapse/accs/experiments/7/monitor?extra=1', 'GET'],
    ['/__synapse/retro', 'GET'],
    ['/__synapse/evidence', 'DELETE'],
    ['/__synapse/route-provider', 'GET'],
  ])
    await assert.rejects(async () => bridge.request(path, { method, headers }));
  assert.deepEqual(calls, []);
  const paths = ['/__synapse/retro', '/__synapse/evidence', '/__synapse/route-provider'];
  for (const path of paths) {
    const response = await bridge.request(path, {
      method: 'POST',
      headers,
      body: JSON.stringify({ input: '合成测试' }),
    });
    assert.deepEqual(await response.json(), { ok: true });
    assert.equal(response.headers.get('set-cookie'), null);
  }
  assert.deepEqual(
    calls.map((c) => c.path),
    paths,
  );
  for (const item of calls) {
    assert.equal(item.method, 'POST');
    assert.equal(item.headers.host, address);
    assert.equal(item.headers.origin, 'http://' + address);
    assert.equal(item.headers.cookie, undefined);
    assert.equal(item.headers.authorization, undefined);
    assert.equal(item.headers['x-opaque-test'], undefined);
    assert.equal(+item.headers['content-length'], Buffer.byteLength(item.body));
    assert.deepEqual(JSON.parse(item.body), { input: '合成测试' });
  }
});

test('internal bridge cancels a pending request and rejects a non-JSON service response', async (t) => {
  let entered;
  const started = new Promise((resolve) => (entered = resolve));
  const service = createServer((req, res) => {
    if (req.url === '/__synapse/evidence') {
      entered();
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html' }).end('not-json');
  });
  await listen(service);
  t.after(() => close(service));
  const bridge = localBridge(service);
  const ctrl = new AbortController();
  const pending = bridge.request('/__synapse/evidence', { method: 'POST', body: '{}', signal: ctrl.signal });
  await started;
  ctrl.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  await assert.rejects(bridge.request('/__synapse/retro', { method: 'POST', body: '{}' }), /未取得数据/);
});

test('a separate reviewer credential limits approval and withdrawal to its own signed-in session', async (t) => {
  const fixture = await isolated(t),
    reviewer = secret();
  const options = {
    SYNAPSE_STATION_APPROVER_TOKEN: reviewer,
    SYNAPSE_STATION_SUBMIT_ENABLED: '1',
    SYNAPSE_STATION_SUBMIT_TOKEN: secret(),
    SYNAPSE_STATION_SUBMIT_PATH: '/base-api/experiment/drafts/',
  };
  const { api, login } = await fixture.start(options);
  const viewer = await login();
  assert.equal(viewer.body.canApprove, false);
  const signed = await api('login', { body: { token: reviewer } });
  assert.equal(signed.body.canApprove, true);
  assert.equal((await api('health', { cookie: signed.cookie })).body.canApprove, true);
  for (const action of ['approve', 'withdraw', 'authorize', 'amend', 'continue', 'suspend', 'revoke']) {
    const path = 'jobs/00000000-0000-4000-8000-000000000001';
    assert.equal((await api(path, { cookie: viewer.cookie, body: { action } })).status, 403);
    assert.equal((await api(path, { cookie: signed.cookie, body: { action } })).status, 409);
  }
  const reboot = await fixture.start({ ...options, SYNAPSE_STATION_APPROVER_TOKEN: secret() });
  assert.equal((await reboot.api('state', { cookie: signed.cookie })).status, 401);
  assert.equal((await reboot.api('health', { cookie: viewer.cookie })).body.canApprove, false);
});

test('regular station users cannot start, reroute or increase a campaign authorization', async (t) => {
  const fixture = await isolated(t);
  const { login, api } = await fixture.start({ SYNAPSE_STATION_APPROVER_TOKEN: secret() });
  const { cookie } = await login();
  for (const action of ['create', 'budget', 'pause', 'resume', 'stop', 'prioritize', 'retire', 'resolve']) {
    const path = action === 'create' ? 'campaigns' : 'campaigns/00000000-0000-4000-8000-000000000001';
    assert.equal((await api(path, { cookie, body: { action, confirmed: true } })).status, 403);
  }
});
test('program HTTP routes require an authenticated reviewer for creation and every intervention', async (t) => {
  const fixture = await isolated(t),
    reviewer = secret();
  const { api, login } = await fixture.start({ SYNAPSE_STATION_APPROVER_TOKEN: reviewer });
  const { cookie } = await login();
  const id = '00000000-0000-4000-8000-000000000001';
  const route = 'programs/' + id;
  const launch = {
    id,
    confirmed: true,
    price: 12500,
    input: {
      topic: '测试方向',
      metric: 'yield',
      goal: { operator: 'gte', value: 80 },
      budgetCents: 62500,
      maxProjects: 2,
      maxRounds: 3,
    },
  };
  assert.equal((await api('programs', { body: launch })).status, 401);
  assert.equal((await api('programs', { cookie, body: launch })).status, 403);
  for (const action of ['pause', 'resume', 'stop', 'budget', 'prioritize', 'hold', 'unhold', 'resolve']) {
    const body = { confirmed: true, action, targetId: 'M1', rev: 1, direction: 'Steps', budgetCents: 50000 };
    assert.equal((await api(route, { cookie, body })).status, 403);
  }
  const signed = await api('login', { body: { token: reviewer } });
  assert.equal((await api('programs', { cookie: signed.cookie, body: launch })).status, 409);
  assert.equal(
    (await api(route, { cookie: signed.cookie, body: { action: 'stop', confirmed: true } })).status,
    409,
  );
  assert.deepEqual((await api('state', { cookie })).body.programs, []);
});

test('an existing watch UUID is not valid for a new program or campaign', async (t) => {
  const fixture = await isolated(t);
  const { api, login } = await fixture.start({
    SYNAPSE_STATION_SUBMIT_ENABLED: '1',
    SYNAPSE_STATION_SUBMIT_TOKEN: secret(),
    SYNAPSE_STATION_SUBMIT_PATH: '/base-api/experiment/drafts/',
    SYNAPSE_STATION_ROUND_CAP_CENTS: '12500',
    SYNAPSE_ACCS_RESULT_PATH: '/base-api/experiment/results/?experiment_id={id}',
    SYNAPSE_STATION_CAMPAIGN_ENABLED: '1',
    SYNAPSE_STATION_PROGRAM_ENABLED: '1',
  });
  const { cookie, body } = await login();
  assert.equal(body.programsEnabled, true);
  const watch = await api('jobs', { cookie, body: { seed, binding } });
  assert.equal(watch.status, 201);
  const basics = { metric: 'yield', goal: { operator: 'gte', value: 80 }, budgetCents: 62500, maxRounds: 3 };
  const post = (path, extra) =>
    api(path, {
      cookie,
      body: { id: watch.body.id, confirmed: true, price: 12500, input: { ...basics, ...extra } },
    });
  assert.equal((await post('programs', { topic: '测试方向', maxProjects: 2 })).status, 409);
  assert.equal((await post('campaigns', { target: { smiles: 'CCO' }, width: 1 })).status, 409);
  const state = await api('state', { cookie });
  assert.deepEqual(state.body.programs, []);
  assert.deepEqual(state.body.campaigns, []);
  assert.equal(state.body.jobs.length, 1);
});

const seminarInput = {
  id: '00000000-0000-4000-8000-000000000042',
  confirmed: true,
  goal: '考察薄膜的光学材料稳定性',
  intervalMinutes: 60,
  limit: 2,
  teamIds: ['S1', 'S2'],
  programIds: [],
  sources: [
    {
      id: 'src-eec150468e206384',
      kind: 'paper',
      title: '材料评价',
      reference: 'test-doc-01',
      text: '薄膜光学稳定性与侧链结构的相关性尚缺少独立证据。',
      keywords: ['薄膜'],
      smiles: ['OCCO'],
    },
  ],
};
const seminarDetail = 'seminars/' + seminarInput.id;

test('seminar creation requires both station and discussion switches, with at least two deployments', async t => {
  const fixture = await isolated(t);
  const off = await fixture.start({
    SYNAPSE_STATION_ENABLED: '0',
    SYNAPSE_STATION_SEMINAR_ENABLED: '1',
  });
  for (const path of ['seminars', seminarDetail]) {
    assert.equal((await off.api(path)).status, 404);
    assert.equal((await off.api(path, { body: seminarInput })).status, 404);
  }
  for (const settings of [
    {},
    { SYNAPSE_STATION_SEMINAR_ENABLED: '0' },
    {
      SYNAPSE_STATION_SEMINAR_ENABLED: '1',
      SYNAPSE_STATION_MODELS: JSON.stringify([
        { id: 'S1', provider: 'compatible', model: 'qa-only', baseUrl: 'http://127.0.0.1:1/v1' },
      ]),
    },
  ]) {
    const { api, login } = await fixture.start(settings);
    const { cookie, body } = await login();
    assert.equal(body.seminarsEnabled, false);
    const list = await api('seminars', { cookie });
    assert.equal(list.body.enabled, false);
    assert.equal((await api('seminars', { cookie, body: seminarInput })).status, 409);
    assert.deepEqual((await api('state', { cookie })).body.seminars, []);
  }
});

test('station authentication protects seminar reads and every mutation uses reviewer authority', async t => {
  const fixture = await isolated(t);
  const reviewer = secret();
  const settings = { SYNAPSE_STATION_APPROVER_TOKEN: reviewer, SYNAPSE_STATION_SEMINAR_ENABLED: '1' };
  const { api, login } = await fixture.start(settings);
  const viewer = await login();
  const signed = await api('login', { body: { token: reviewer } });
  const cookie = signed.cookie;
  assert.equal(viewer.body.canApprove, false);
  assert.equal(signed.body.canApprove, true);
  assert.equal(signed.body.seminarsEnabled, true);
  assert.deepEqual((await api('health')).body, { enabled: true, authenticated: false });
  for (const path of ['seminars', seminarDetail]) {
    assert.equal((await api(path)).status, 401);
    assert.equal((await api(path, { body: seminarInput })).status, 401);
    for (const invalid of [{ marker: '' }, { source: 'https://unrelated.invalid' }]) {
      assert.equal((await api(path, { cookie, ...invalid })).status, 403);
      assert.equal((await api(path, { cookie, ...invalid, body: seminarInput })).status, 403);
    }
  }
  assert.equal((await api('seminars', { cookie: viewer.cookie, body: seminarInput })).status, 403);
  const unconfirmed = { ...seminarInput, confirmed: false };
  assert.equal((await api('seminars', { cookie, body: unconfirmed })).status, 409);
  const created = await api('seminars', { cookie, body: seminarInput });
  assert.equal(created.status, 201);
  assert.deepEqual(created.body, { id: seminarInput.id });
  // Pause before any second scheduler tick so HTTP checks require no model.
  const pause = { confirmed: true, action: 'pause', rev: 1 };
  assert.equal((await api(seminarDetail, { cookie, body: pause })).status, 200);
  for (const action of ['pause', 'resume', 'stop', 'steer', 'append', 'choose', 'advance', 'extend']) {
    const body = { action, confirmed: true, rev: 2, limit: 4 };
    assert.equal((await api(seminarDetail, { cookie: viewer.cookie, body })).status, 403);
  }
  const list = await api('seminars', { cookie });
  assert.equal(list.status, 200);
  assert.equal(list.body.enabled, true);
  assert.equal(list.body.items.length, 1);
  assert.equal(list.body.agents.length, 2);
  assert.doesNotMatch(JSON.stringify(list.body), /profileId|apiKey|baseUrl|test-doc-01/);
  const detail = await api(seminarDetail, { cookie: viewer.cookie });
  assert.equal(detail.status, 200);
  assert.equal(detail.headers['cache-control'], 'no-store');
  assert.equal(detail.body.phase, 'paused');
  assert.equal(detail.body.sources[0].reference, 'test-doc-01');
  assert.equal(Object.hasOwn(detail.body.sources[0], 'text'), false);
  const { rev } = detail.body;
  assert.deepEqual((await api(seminarDetail + '?since=' + rev, { cookie })).body, { rev });
  assert.equal((await api(seminarDetail + '?before=0', { cookie })).status, 409);
  const resume = { confirmed: true, action: 'resume', rev };
  assert.equal((await api(seminarDetail, { cookie, body: { ...resume, rev: 0 } })).status, 409);
  const reboot = await fixture.start({ ...settings, SYNAPSE_STATION_SEMINAR_ENABLED: '0' });
  assert.equal((await reboot.api(seminarDetail, { cookie, body: resume })).status, 409);
  assert.equal((await reboot.api(seminarDetail, { cookie })).body.phase, 'paused');
  await reboot.api('logout', { cookie, body: {} });
  assert.equal((await reboot.api(seminarDetail, { cookie })).status, 401);
  assert.equal((await reboot.api(seminarDetail, { cookie, body: resume })).status, 401);
  assert.deepEqual(fixture.monitors, []);
});
