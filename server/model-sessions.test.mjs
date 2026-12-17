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

function sessions(t, env = {}, shared = false) {
  let time = 0;
  const httpServer = new EventEmitter();
  t.after(() => httpServer.emit('close'));
  const store = modelSessions(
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
  async function settings(body, token) {
    const res = new EventEmitter();
    let data;
    res.end = (raw) => {
      assert.ok(!raw.includes(key));
      data = JSON.parse(raw);
    };
    await store.settings(req(token, body), res);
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

test('one session is used for chat and mission, and revoked tokens never fall back', async (t) => {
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
  assert.equal(calls.length, 3);
  assert.ok(calls.every((c) => c.authorized && c.body.model === input.model));
  assert.ok(!JSON.stringify(calls[0].body).includes('用户'));
  await post(config, { action: 'reset' }, session);
  assert.equal((await post(endpoint, question, session)).status, 409);
  assert.equal(calls.length, 3);
});
