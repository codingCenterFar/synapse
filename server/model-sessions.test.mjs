import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once, EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { randomUUID } from 'node:crypto';
import assistant from './assistant.mjs';
import { modelSessions } from './model-sessions.mjs';

const key = 'test-key-' + randomUUID();
const question = { question: '用户问题', history: '用户对话摘要', context: '用户研究上下文', choices: [] };
const asJson = { 'content-type': 'application/json' };
async function serve(t, func) {
  const server = createServer(func);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    const closed = once(server, 'close');
    server.close();
    server.closeAllConnections();
    await closed;
  });
  return 'http://127.0.0.1:' + server.address().port;
}
async function fixture(t) {
  const calls = [];
  const baseUrl = await serve(t, async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    const authorized = req.headers.authorization === 'Bearer ' + key;
    calls.push({ path: req.url, authorized, anonymous: !req.headers.authorization, body });
    assert.ok(!raw.includes(key));
    if (body.model === 'broken') {
      res.writeHead(401, asJson);
      return res.end(JSON.stringify({ error: key }));
    }
    const content =
      body.messages.length === 1
        ? 'OK'
        : body.messages[0].content.includes('减少步骤')
          ? '{"preference":"减少步骤"}'
          : body.messages[0].content.includes('研究决策助手')
            ? '{"choice":"PickB"}'
            : '模拟模型回答';
    res.writeHead(200, asJson);
    res.end(JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }] }));
  });
  const input = {
    provider: 'compatible',
    model: 'team-model',
    apiKey: key,
    baseUrl: baseUrl + '/internal/v1',
    action: 'apply',
  };
  return { input, calls };
}

function sessions(t, env = {}, shared = false, initialize = modelSessions) {
  let time = 0;
  const httpServer = new EventEmitter();
  t.after(() => httpServer.emit('close'));
  const store = initialize(
    { httpServer, trustedOrigin: shared ? 'https://intra.example' : undefined },
    env,
    () => time,
  );
  function req(token, body) {
    const req = Readable.from(body ? [JSON.stringify(body)] : []);
    req.method = body ? 'POST' : 'GET';
    req.headers = { ...asJson, ...(token ? { 'x-synapse-session': token } : {}) };
    return req;
  }
  async function settings(body, token, poolId) {
    const res = new EventEmitter();
    let data;
    res.end = (raw) => {
      assert.ok(!raw.includes(key));
      data = JSON.parse(raw);
    };
    const request = req(token, body);
    if (poolId) request.headers['x-synapse-pool'] = poolId;
    await store.settings(request, res);
    return { status: res.statusCode, ...data };
  }
  return {
    settings,
    read: (token) => store.read(req(token)),
    advance: (ms) => {
      time += ms;
    },
  };
}

test('session changes are scoped, probed before replacement and invalidated on reset or idle', async (t) => {
  const { settings, advance, read } = sessions(t);
  const { input, calls } = await fixture(t);
  const testOnly = await settings({ ...input, action: 'test' });
  assert.equal(testOnly.status, 200);
  assert.equal(testOnly.session, undefined);
  assert.equal((await settings()).active, null);
  const { session } = await settings(input);
  assert.match(session, /^[0-9a-f]{64}$/);
  assert.equal((await settings(undefined, session)).active.hasKey, true);
  assert.equal((await settings()).active, null);
  const broken = await settings({ ...input, model: 'broken' }, session);
  assert.equal(broken.error, 'auth');
  assert.equal(read(session).config.model, input.model);
  assert.equal(
    (
      await settings(
        { ...input, baseUrl: input.baseUrl + '/other', apiKey: undefined, reuseKey: true },
        session,
      )
    ).error,
    'reenter',
  );
  assert.equal(calls.length, 3);
  const next = await settings({ ...input, model: 'another', apiKey: undefined, reuseKey: true }, session);
  assert.ok(calls.at(-1).authorized);
  assert.notEqual(session, next.session);
  assert.ok(read(session).expired);
  assert.equal(read(next.session).config.model, 'another');
  const anonymous = await settings({ ...input, apiKey: undefined }, next.session);
  assert.ok(calls.at(-1).anonymous);
  assert.equal((await settings(undefined, anonymous.session)).active.hasKey, false);
  await settings({ action: 'reset' }, anonymous.session);
  assert.ok(read(anonymous.session).expired);
  const third = await settings(input);
  advance(7 * 3600000);
  assert.ok(read(third.session).item);
  advance(8 * 3600000 + 1);
  assert.ok((await settings(undefined, third.session)).expired);
  assert.equal(read(third.session).config.provider, 'unavailable');
});

test('a shared proxy is locked by default, only exact allowlisted URLs receive the supplied key', async (t) => {
  const { input, calls } = await fixture(t);
  const locked = sessions(
    t,
    {
      SYNAPSE_LLM_PROVIDER: 'deepseek',
      SYNAPSE_LLM_API_KEY: key,
      SYNAPSE_LLM_BASE_URL: input.baseUrl,
      SYNAPSE_LLM_MODEL: 'admin-private',
    },
    true,
  );
  const info = await locked.settings();
  assert.equal(info.editable, false);
  assert.equal(info.cloudAllowed, false);
  assert.ok(!JSON.stringify(info).includes('admin-private') && !JSON.stringify(info).includes(input.baseUrl));
  assert.equal((await locked.settings(input)).status, 403);
  const { settings } = sessions(t, { SYNAPSE_LLM_ALLOWED_URLS: input.baseUrl }, true);
  assert.deepEqual((await settings()).allowedUrls, [input.baseUrl]);
  assert.equal((await settings({ ...input, baseUrl: input.baseUrl + '/redirect' })).status, 403);
  assert.equal((await settings({ ...input, reuseKey: true, apiKey: undefined })).status, 409);
  assert.equal(calls.length, 0);
  assert.equal((await settings(input)).status, 200);
  assert.equal(calls.length, 1);
});

test('cloud requires consent, fixed HTTPS origin and administrative access, never accepts an arbitrary public endpoint', async (t) => {
  const cloud = {
    action: 'test',
    provider: 'deepseek-cloud',
    apiKey: key,
    model: 'sample',
    baseUrl: 'https://api.deepseek.com',
  };
  const local = sessions(t);
  assert.equal((await local.settings()).cloudAllowed, true);
  assert.equal((await local.settings(cloud)).status, 403);
  assert.equal(
    (await local.settings({ ...cloud, allowCloud: true, baseUrl: 'https://example.invalid' })).status,
    400,
  );
  assert.equal((await local.settings({ ...cloud, allowCloud: true, apiKey: '' })).status, 400);
  const locked = sessions(t, { SYNAPSE_LLM_ALLOW_CLOUD: '0' });
  assert.equal((await locked.settings({ ...cloud, allowCloud: true })).status, 403);
  const shared = sessions(t, { SYNAPSE_LLM_ALLOW_CLOUD: '1' }, true);
  assert.equal((await shared.settings()).cloudAllowed, true);
  assert.equal((await shared.settings({ ...cloud, provider: 'compatible' })).status, 403);
});

test('one session is used for chat, mission and study, and revoked tokens never fall back', async (t) => {
  const { input, calls } = await fixture(t);
  let handle;
  const serverOrigin = await serve(t, (req, res) => handle(req, res, () => res.writeHead(404).end()));
  const bridge = new EventEmitter();
  t.after(() => bridge.emit('close'));
  const old = process.env.SYNAPSE_LLM_ALLOWED_URLS;
  try {
    process.env.SYNAPSE_LLM_ALLOWED_URLS = input.baseUrl;
    assistant().configureServer({
      httpServer: bridge,
      middlewares: {
        use(fn) {
          handle = fn;
        },
      },
    });
  } finally {
    if (old === undefined) delete process.env.SYNAPSE_LLM_ALLOWED_URLS;
    else process.env.SYNAPSE_LLM_ALLOWED_URLS = old;
  }
  const endpoint = serverOrigin + '/__synapse/assistant';
  const config = endpoint + '/settings';
  function post(url, body, token, origin = serverOrigin) {
    return fetch(url, {
      method: 'POST',
      headers: {
        ...asJson,
        origin,
        ...(token ? { 'x-synapse-session': token, 'x-synapse-llm': 'compatible' } : {}),
      },
      body: JSON.stringify(body),
    });
  }
  assert.equal((await post(config, input, undefined, 'http://localhost:4')).status, 403);
  assert.equal((await post(config, { ...input, question: 'extra' })).status, 400);
  assert.equal(calls.length, 0);
  const { session } = await (await post(config, input)).json();
  assert.ok(session);
  const status = await (await fetch(endpoint, { headers: { 'x-synapse-session': session } })).json();
  assert.deepEqual(status, { available: true, provider: 'compatible', model: input.model, local: false });
  const chat = await post(endpoint, question, session);
  assert.equal(chat.headers.get('x-synapse-llm'), 'compatible');
  const answer = await chat.text();
  assert.ok(!answer.includes(key) && !answer.includes(input.baseUrl));
  assert.match(answer, /模拟模型回答/);
  const plan = await post(endpoint, { ...question, purpose: 'mission' }, session);
  assert.match(await plan.text(), /shortest/);
  const study = {
    purpose: 'study',
    question: '请比较各分支',
    history: '',
    context: JSON.stringify({ phase: 'recommend', summary: '两个方向可选' }),
    choices: [
      { id: 'PickA', label: 'A' },
      { id: 'PickB', label: 'B' },
    ],
  };
  const decision = await post(endpoint, study, session);
  assert.equal(decision.headers.get('x-synapse-llm'), 'compatible');
  const records = (await decision.text())
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  assert.deepEqual(records.slice(-2), [
    { type: 'decision', text: 'PickB' },
    { type: 'done', text: '' },
  ]);
  assert.equal(calls.length, 4);
  assert.ok(!JSON.stringify(calls[3].body).includes(question.history));
  assert.ok(calls.every((c) => c.authorized && c.body.model === input.model));
  assert.ok(!JSON.stringify(calls[0].body).includes('用户'));
  await post(config, { action: 'reset' }, session);
  assert.equal((await post(endpoint, question, session)).status, 409);
  assert.equal((await post(endpoint, study, session)).status, 409);
  assert.equal(calls.length, 4);
});

const seatModel = 'shared-model-name';
const seatDesign = [
  {
    role: '文献评审员',
    brief: '逐步复核题录覆盖',
    strategy: '来源复核',
    primary: 'papers',
    secondary: 'exact',
    weight: 80,
  },
  {
    role: '路径分析师',
    brief: '独立比较步骤和候选',
    strategy: '短路径',
    primary: 'steps',
    secondary: 'score',
    weight: 70,
  },
];
const decisionQuery = (phase, ids = [], seatCount) => ({
  purpose: ['review', 'team', 'benchmark', 'author'].includes(phase) ? 'study' : 'council',
  question: '优先核对题录',
  history: '',
  context: JSON.stringify({ phase, summary: '本轮测试记录', seatCount }),
  choices: ids.map((id) => ({ id, label: '仅供评审的选项 ' + id })),
});

async function seatsFixture(t) {
  const channels = [];
  for (const label of ['A', 'B']) {
    const secret = randomUUID(),
      received = [];
    const origin = await serve(t, async (req, res) => {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const { messages, model } = JSON.parse(raw);
      const probe = messages.length === 1;
      const content = JSON.parse(probe ? '{}' : messages[1].content);
      const menu = Object.keys(content.证据菜单 ?? {});
      const isReview = !probe && messages[0].content.includes('研究决策助手');
      const isQuiz = !!content.选项;
      const selected = label === 'A' ? menu[0] : menu.at(-1);
      received.push({
        authorized: req.headers.authorization === 'Bearer ' + secret,
        isolated:
          !raw.includes(secret) && !Object.keys(req.headers).some((name) => name.startsWith('x-synapse-')),
        deployed: model === seatModel,
        ...(isQuiz
          ? { quiz: content, isolatedQuiz: messages.length === 2 && messages[0].content.includes('忽略') }
          : {}),
        probe,
        url: req.url,
        menu,
      });
      if (model === 'broken') {
        res.writeHead(403, asJson);
        return res.end(JSON.stringify({ error: secret }));
      }
      if (content.研究目标 === '等待复核') return;
      const payload = isQuiz
        ? { choice: content.题目 === 'invalid' ? 'E' : 'B' }
        : isReview
          ? { choice: Object.hasOwn(content.菜单, 'Squad2') ? 'Squad2' : 'Keep' }
          : menu.length
            ? { choice: selected, text: '请复核出处。' }
            : { members: seatDesign };
      res.writeHead(200, asJson);
      res.end(
        JSON.stringify({
          choices: [{ message: { content: probe ? 'OK' : JSON.stringify(payload) }, finish_reason: 'stop' }],
        }),
      );
    });
    channels.push({
      received,
      input: {
        action: 'apply',
        provider: 'compatible',
        model: seatModel,
        baseUrl: origin + '/v1',
        apiKey: secret,
      },
    });
  }
  let handle;
  const origin = await serve(t, (req, res) => handle(req, res, () => res.writeHead(404).end()));
  const httpServer = new EventEmitter();
  t.after(() => httpServer.emit('close'));
  const old = process.env.SYNAPSE_LLM_ALLOWED_URLS;
  try {
    process.env.SYNAPSE_LLM_ALLOWED_URLS = channels
      .flatMap((c) => [c.input.baseUrl, c.input.baseUrl + '/chat/completions/'])
      .join(',');
    assistant().configureServer({
      httpServer,
      middlewares: {
        use(fn) {
          handle = fn;
        },
      },
    });
  } finally {
    if (old === undefined) delete process.env.SYNAPSE_LLM_ALLOWED_URLS;
    else process.env.SYNAPSE_LLM_ALLOWED_URLS = old;
  }
  async function request({ slot, poolId, session, binding, model = seatModel } = {}, body, settings = false) {
    const result = await fetch(origin + '/__synapse/assistant' + (settings ? '/settings' : ''), {
      method: body ? 'POST' : 'GET',
      headers: {
        ...asJson,
        origin,
        ...(slot ? { 'x-synapse-seat': slot } : {}),
        ...(poolId ? { 'x-synapse-pool': poolId } : {}),
        ...(session ? { 'x-synapse-session': session } : {}),
        ...(binding ? { 'x-synapse-binding': binding, 'x-synapse-model': model } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const raw = await result.text();
    assert.ok(channels.every((c) => !raw.includes(c.input.apiKey)));
    if (!settings) {
      assert.ok(channels.every((c) => !raw.includes(c.input.baseUrl)));
      if (session) assert.ok(!raw.includes(session));
      if (result.ok && binding) assert.ok(result.headers.get('x-synapse-binding') === binding);
      return {
        status: result.status,
        events: raw
          .trim()
          .split('\n')
          .map((row) => JSON.parse(row)),
      };
    }
    return { status: result.status, ...JSON.parse(raw) };
  }
  const settings = (ref, input) => request(ref, input, true);
  const one = await settings({ slot: 'R1' }, channels[0].input);
  const two = await settings({ slot: 'R2' }, channels[1].input);
  for (const item of [one, two]) {
    assert.equal(item.status, 200);
    assert.ok(/^[a-f0-9]{32}$/.test(item.binding));
    assert.ok(/^[a-f0-9]{64}$/.test(item.session));
  }
  assert.ok(one.binding !== two.binding && one.session !== two.session);
  return { channels, one, two, request, settings };
}

test('same-name deployments isolate credentials, answer independent roles, and cast different votes', async (t) => {
  const { channels, one, two, request, settings } = await seatsFixture(t);
  for (const [idx, item] of [one, two].entries()) {
    const account = await settings(item);
    assert.ok(account.active.baseUrl === channels[idx].input.baseUrl);
    assert.equal(account.active.model, seatModel);
    assert.ok(account.active.hasKey && account.active.binding === item.binding);
    assert.equal(account.cloudAllowed, false);
  }
  const design = await request(one, decisionQuery('design', [], 2));
  assert.deepEqual(JSON.parse(design.events.at(-2).text), { members: seatDesign });
  const wrong = await request(one, decisionQuery('design', [], 3));
  assert.equal(wrong.events.at(-1).type, 'error');
  const review = await request(one, decisionQuery('review', ['Keep']));
  assert.deepEqual(review.events.at(-2), { type: 'decision', text: 'Keep' });
  for (const [phase, options] of [
    ['independent', ['Path1', 'Path2']],
    ['propose', ['A_steps', 'B_exact']],
    ['challenge', ['A_steps', 'B_exact']],
    ['verify', ['A_steps', 'B_exact']],
    ['respond', ['A_steps', 'B_exact']],
    ['ballot', ['PickA', 'PickB']],
  ]) {
    const rows = await Promise.all([one, two].map((ref) => request(ref, decisionQuery(phase, options))));
    assert.deepEqual(
      rows.map((row) => JSON.parse(row.events.at(-2).text).choice),
      options,
    );
  }
  assert.deepEqual(
    channels.map((c) => c.received.filter((e) => !e.probe).length),
    [9, 6],
  );
  assert.ok(
    channels.every((c) =>
      c.received.every((m) => m.authorized && m.isolated && m.deployed && m.url === '/v1/chat/completions'),
    ),
  );
});

test('a seat cannot borrow a peer, global, public, expired or replaced session, even with identical model names', async (t) => {
  const { channels, one, two, request, settings } = await seatsFixture(t);
  const input = channels[0].input,
    other = channels[1].input;
  const ballot = decisionQuery('ballot', ['PickA']);
  const global = await settings({}, input);
  for (const obj of [
    { slot: 'R5' },
    { ...one, model: 'wrong-model' },
    { slot: 'R1' },
    { slot: 'R1', binding: one.binding },
    { slot: 'R1', session: one.session },
    { slot: 'R2', session: one.session, binding: one.binding },
    { slot: 'R1', session: one.session, binding: two.binding },
    { session: one.session },
    { session: global.session },
    { slot: 'R1', session: global.session, binding: one.binding },
    {},
  ]) {
    assert.equal((await request(obj, ballot)).status, 409);
  }
  assert.equal((await settings({ ...one, slot: 'R2' }, { action: 'reset' })).status, 409);
  assert.equal((await settings({ session: one.session })).status, 409);
  assert.equal((await settings({ slot: 'R1', session: global.session })).status, 409);
  assert.equal((await request(one, question)).status, 403);
  assert.equal((await request(two, decisionQuery('design', [], 2))).status, 403);
  assert.equal((await request(two, decisionQuery('review', ['Keep']))).status, 403);
  assert.equal((await settings(one, { ...other, provider: 'deepseek-cloud', allowCloud: true })).status, 403);
  assert.equal((await settings(one, { ...other, reuseKey: true, apiKey: undefined })).status, 409);
  assert.equal((await settings(one, { ...other, baseUrl: other.baseUrl + '/unlisted' })).status, 403);
  assert.equal((await settings(one, { ...input, model: input.baseUrl })).status, 400);
  assert.equal((await settings(one, { ...input, model: input.apiKey })).status, 400);
  assert.equal((await request(one, decisionQuery('ballot', ['Path2']))).status, 400);
  assert.equal((await request(two, decisionQuery('independent', ['Path6']))).status, 400);
  assert.equal((await request(one, decisionQuery('design', [], 5))).status, 400);
  assert.equal((await request(one, decisionQuery('independent', ['Path1'], 2))).status, 400);
  assert.ok(channels.every((c) => c.received.every((r) => r.probe)));
  assert.equal((await settings(one, { ...input, model: 'broken' })).status, 502);
  assert.equal((await request(one, ballot)).status, 200);
  const updated = await settings(one, other);
  assert.ok(updated.status === 200 && one.binding !== updated.binding && one.session !== updated.session);
  assert.equal((await request({ ...updated, binding: one.binding }, ballot)).status, 409);
  assert.equal((await request(one, ballot)).status, 409);
  assert.equal((await request(updated, ballot)).status, 200);
  await settings(updated, { action: 'reset' });
  assert.equal((await request(updated, ballot)).status, 409);
  assert.equal((await request(two, ballot)).status, 200);
  assert.ok((await settings(global)).active.hasKey);
  assert.ok(channels.every((c) => c.received.every((q) => q.authorized && q.isolated)));
});

test('revoking a member cancels its in-flight request without revealing late output', async (t) => {
  const { one, two, request, settings, channels } = await seatsFixture(t);
  const ballot = decisionQuery('ballot', ['PickA']);
  const pending = request(one, { ...ballot, question: '等待复核' });
  for (let n = 0; n < 100 && channels[0].received.length === 1; n++)
    await new Promise((r) => setTimeout(r, 5));
  assert.equal(channels[0].received.length, 2);
  await settings(one, { action: 'reset' });
  const res = await pending;
  assert.equal(res.events.at(-1).type, 'error');
  assert.ok(res.events.every((e) => e.type !== 'council'));
  assert.equal((await request(two, ballot)).status, 200);
});

test('explicit local slots support expiration without inheriting global model credentials', async (t) => {
  let timer = 0;
  const server = new EventEmitter();
  t.after(() => server.emit('close'));
  const store = modelSessions(
    { httpServer: server, trustedOrigin: 'https://local.test' },
    {},
    () => timer,
    () => true,
  );
  function make(headers) {
    const req = Readable.from([]);
    req.headers = headers;
    return req;
  }
  const req = Readable.from([JSON.stringify({ action: 'apply', provider: 'local' })]);
  req.headers = { ...asJson, 'x-synapse-seat': 'R3' };
  req.method = 'POST';
  const res = new EventEmitter();
  let body;
  res.end = (data) => (body = JSON.parse(data));
  await store.settings(req, res);
  const headers = {
    'x-synapse-seat': 'R3',
    'x-synapse-session': body.session,
    'x-synapse-binding': body.binding,
  };
  const read = () => store.read(make(headers));
  assert.equal(read().config.provider, 'local');
  timer += 8 * 3600_000;
  assert.equal(read().expired, true);
  assert.equal(read().config.provider, 'unavailable');
});

test('pool deployment identity uses the normalized endpoint and model, independently of binding and credential', async (t) => {
  const { channels, settings } = await seatsFixture(t);
  const a = channels[0].input;
  const one = await settings({ poolId: 'P1' }, a);
  const two = await settings(
    { poolId: 'P2' },
    { ...a, baseUrl: a.baseUrl + '/chat/completions/', apiKey: undefined },
  );
  const eight = await settings({ poolId: 'P8' }, channels[1].input);
  const variant = await settings({ poolId: 'P3' }, { ...a, model: 'another-model' });
  for (const ref of [one, two, eight, variant]) {
    assert.equal(ref.status, 200);
    assert.match(ref.deployment, /^[a-f0-9]{32}$/);
    assert.match(ref.profileId, /^[a-f0-9]{32}$/);
    const status = await settings(ref);
    assert.equal(status.poolId, ref.poolId);
    assert.equal(status.active.deployment, ref.deployment);
    assert.equal(status.active.profileId, ref.profileId);
    assert.equal(status.active.binding, ref.binding);
    assert.ok(!status.cloudAllowed);
  }
  assert.ok(one.session !== two.session && one.binding !== two.binding);
  assert.equal(one.deployment, two.deployment);
  assert.equal(one.profileId, two.profileId);
  assert.notEqual(one.profileId, eight.profileId);
  assert.notEqual(one.profileId, variant.profileId);
  assert.notEqual(one.profileId, one.deployment);
  assert.notEqual(one.deployment, eight.deployment);
  assert.notEqual(one.deployment, variant.deployment);
  const replaced = await settings(one, a);
  assert.equal(replaced.deployment, one.deployment);
  assert.equal(replaced.profileId, one.profileId);
  assert.notEqual(replaced.binding, one.binding);
});

test('pool entries route different roles concurrently and reject crossed scopes, stale revisions and invalid chair actions', async (t) => {
  const { channels, one, settings, request } = await seatsFixture(t);
  const p1 = await settings({ poolId: 'P1' }, channels[0].input);
  const p8 = await settings({ poolId: 'P8' }, channels[1].input);
  const r1 = { ...p8, slot: 'R1' },
    r2 = { ...p1, slot: 'R2' };
  const vote = decisionQuery('ballot', ['PickA', 'PickB']);
  const team = decisionQuery('team', ['Squad2', 'Squad3']);
  for (const incorrect of [
    p1,
    { ...r1, poolId: 'P9' },
    { ...r1, poolId: 'P1' },
    { ...r1, poolId: undefined },
    { ...r1, session: one.session },
    { ...r1, session: undefined },
    { ...r1, binding: undefined },
    { ...r2, model: 'other-model' },
    { ...r1, slot: 'R5' },
    { ...one, poolId: 'P8' },
  ])
    assert.equal((await request(incorrect, vote)).status, 409);
  assert.equal((await settings(r2, { action: 'reset' })).status, 409);
  assert.equal((await settings({ ...p8, poolId: 'P2' }, { action: 'reset' })).status, 409);
  assert.equal((await settings({ poolId: 'P0' }, channels[0].input)).status, 409);
  assert.equal((await settings(p1, { ...channels[0].input, allowCloud: true })).status, 403);
  assert.equal(
    (await settings(p1, { ...channels[0].input, baseUrl: channels[0].input.baseUrl + '/unlisted' })).status,
    403,
  );
  assert.equal((await request(one, team)).status, 403);
  assert.equal((await request(r2, team)).status, 403);
  assert.equal((await request(r1, decisionQuery('team', ['Squad5']))).status, 400);
  assert.equal((await request(r1, question)).status, 403);
  assert.ok(channels.every((c) => c.received.every((r) => r.probe)));
  const selected = await request(r1, team);
  assert.deepEqual(selected.events.at(-2), { type: 'decision', text: 'Squad2' });
  const responses = await Promise.all([
    request(r1, vote),
    request(r2, vote),
    request({ ...p8, slot: 'R3' }, decisionQuery('verify', ['CheckA'])),
    request({ ...p1, slot: 'R4' }, decisionQuery('challenge', ['A_steps'])),
  ]);
  assert.deepEqual(
    responses.map((r) => JSON.parse(r.events.at(-2).text).choice),
    ['PickB', 'PickA', 'CheckA', 'A_steps'],
  );
  assert.ok(channels.every((c) => c.received.every((r) => r.authorized && r.isolated)));
  await settings(p8, { action: 'reset' });
  assert.equal((await request(r1, vote)).status, 409);
  assert.equal((await request(r2, vote)).status, 200);
  assert.equal((await request(one, vote)).status, 200);
});

test('pool discovery is key-scoped, allowlisted and isolated from active settings and raw metadata', async (t) => {
  const visits = [];
  let mode = 'list';
  const origin = await serve(t, async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    visits.push({
      path: req.url,
      method: req.method,
      body: raw ? JSON.parse(raw) : undefined,
      authorized: req.headers.authorization === 'Bearer ' + key,
      anonymous: !req.headers.authorization,
    });
    if (req.method === 'GET') {
      assert.ok(!raw);
      if (mode === 'list') {
        res.writeHead(200, asJson);
        return res.end(
          JSON.stringify({
            data: [
              { id: 'chat-v1', owner: key },
              { id: 'chat-v1' },
              { id: 'org/model:7b' },
              { id: 'text-embedding-3-large' },
              { id: 'bge-reranker-v2' },
              { id: 'nonchat', capabilities: { chat: false } },
              { id: 'forbidden name' },
              { id: key },
              { id: 'echo-' + key },
              { id: origin },
              { id: '127.0.0.1' },
              { id: 'sk-012345678912345' },
            ],
          }),
        );
      }
      res.writeHead(mode === 'redirect' ? 302 : mode === 'auth' ? 401 : 404, {
        ...asJson,
        location: origin + '/private',
      });
      return res.end(JSON.stringify({ error: key }));
    }
    res.writeHead(200, asJson);
    res.end(
      JSON.stringify({
        model: mode === 'missing' ? undefined : 'internal-default',
        choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }],
      }),
    );
  });
  const baseUrl = origin + '/internal/v1/chat/completions/';
  const { settings } = sessions(t, { SYNAPSE_LLM_ALLOWED_URLS: baseUrl }, true);
  const body = { action: 'discover', provider: 'compatible', apiKey: key, baseUrl };
  const discover = (patch = {}, token) => settings({ ...body, ...patch }, token, 'P8');
  const active = await settings({ ...body, action: 'apply', model: 'chat-v1' }, undefined, 'P8');
  assert.equal(active.status, 200);
  visits.length = 0;
  assert.equal((await settings(body)).status, 403);
  assert.equal((await discover({ baseUrl: origin })).status, 403);
  assert.equal((await discover({ model: 'chat-v1' })).status, 403);
  assert.equal((await discover({ reuseKey: true })).status, 403);
  assert.equal((await discover({}, active.session)).status, 403);
  assert.equal((await discover({ provider: 'deepseek-cloud' })).status, 403);
  assert.equal(visits.length, 0);
  const found = await discover();
  assert.deepEqual(found, { status: 200, poolId: 'P8', models: ['chat-v1', 'org/model:7b'] });
  assert.deepEqual(visits, [
    { path: '/internal/v1/models', method: 'GET', authorized: true, anonymous: false, body: undefined },
  ]);
  assert.equal((await settings(undefined, active.session, 'P8')).active.binding, active.binding);
  assert.equal((await settings(undefined, undefined, 'P8')).active, null);
  mode = 'auth';
  assert.equal((await discover()).error, 'auth');
  mode = 'redirect';
  assert.equal((await discover()).error, 'restricted');
  assert.equal(visits.length, 3);
  mode = 'default';
  assert.deepEqual((await discover({ apiKey: '' })).models, ['internal-default']);
  assert.ok(visits.slice(-2).every((r) => r.anonymous));
  const last = visits.at(-1);
  assert.equal(last.path, '/internal/v1/chat/completions');
  assert.equal(last.method, 'POST');
  assert.deepEqual(last.body, {
    messages: [{ role: 'user', content: 'Reply only OK.' }],
    stream: false,
    max_tokens: 16,
  });
  mode = 'missing';
  assert.deepEqual((await discover()).models, []);
  assert.equal(visits.length, 7);
});

test('benchmark permits a bound pool R1 only and forwards a single blind multiple choice item', async (t) => {
  const { channels, one, request, settings } = await seatsFixture(t);
  const session = await settings({ poolId: 'P7' }, channels[1].input);
  const seat = { ...session, slot: 'R1' };
  const quiz = decisionQuery('benchmark', ['A', 'B', 'C', 'D']);
  assert.equal((await request(one, quiz)).status, 403);
  assert.equal((await request({ ...seat, slot: 'R2' }, quiz)).status, 403);
  for (const bad of [
    { ...quiz, history: '过去的会话' },
    { ...quiz, answer: 'B' },
    { ...quiz, context: JSON.stringify({ phase: 'benchmark', summary: '材料', skill: 'review' }) },
    decisionQuery('benchmark', ['A', 'E']),
    decisionQuery('benchmark', ['A']),
    decisionQuery('benchmark', ['A', 'A']),
  ])
    assert.equal((await request(seat, bad)).status, 400);
  assert.ok(channels.every((c) => c.received.every((r) => r.probe)));
  const answer = await request(seat, quiz);
  assert.deepEqual(answer.events.at(-2), { type: 'decision', text: 'B' });
  const received = channels[1].received.at(-1);
  assert.ok(received.isolatedQuiz && received.authorized && received.isolated);
  assert.deepEqual(received.quiz, {
    题目: quiz.question,
    材料: '本轮测试记录',
    选项: Object.fromEntries(quiz.choices.map((c) => [c.id, c.label])),
  });
  const invalid = await request(seat, { ...quiz, question: 'invalid' });
  assert.equal(invalid.events.at(-1).type, 'error');
  assert.ok(!invalid.events.some((e) => e.type === 'decision'));
  assert.equal((await settings(session)).active.binding, session.binding);
});

test('a stable profile survives service reinitialization but neither binding nor session can be restored from it', async (t) => {
  const { input } = await fixture(t);
  const before = sessions(t);
  const restarted = await import('./model-sessions.mjs?restart');
  const after = sessions(t, {}, false, restarted.modelSessions);
  const old = await before.settings(input, undefined, 'P4');
  const wrong = await after.settings(undefined, old.session, 'P4');
  assert.ok(wrong.expired && !wrong.active);
  const fresh = await after.settings({ ...input, apiKey: undefined }, undefined, 'P2');
  assert.equal(old.profileId, fresh.profileId);
  assert.ok(
    old.session !== fresh.session && old.binding !== fresh.binding && old.deployment !== fresh.deployment,
  );
  assert.equal((await after.settings(undefined, old.profileId, 'P2')).active, null);
});

test('only the bound pool chair may design a task and only declared programs can be selected', async (t) => {
  const { channels, one, request, settings } = await seatsFixture(t);
  const session = await settings({ poolId: 'P6' }, channels[0].input);
  const seat = { ...session, slot: 'R1' };
  const task = decisionQuery('author', ['Mix12', 'Mix31']);
  assert.equal((await request(one, task)).status, 403);
  assert.equal((await request({ ...seat, slot: 'R3' }, task)).status, 403);
  for (const invalid of [
    decisionQuery('author', ['Mix12', 'Mix62']),
    decisionQuery('author', ['Mix01']),
    { ...task, history: 'prior' },
    { ...task, answer: 'Mix12' },
  ]) {
    assert.equal((await request(seat, invalid)).status, 400);
  }
  assert.ok(channels.every((c) => c.received.every((r) => r.probe)));
  // The fixture returns Keep, which is not an instruction in this task.
  const bad = await request(seat, task);
  assert.equal(bad.events.at(-1).type, 'error');
  assert.ok(!bad.events.some((e) => e.type === 'decision'));
});
