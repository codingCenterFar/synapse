import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import assistant from './assistant.mjs';
import { languageConfig, resolvePrivate } from './enterprise-llm.mjs';
import { systemFor } from './assistant-prompts.mjs';

const names = ['SYNAPSE_LLM_PROVIDER', 'SYNAPSE_LLM_MODEL', 'SYNAPSE_LLM_API_KEY', 'SYNAPSE_LLM_BASE_URL'];
const fakeKey = 'testing-placeholder-key';
const fakeModel = 'testing/DeepSeek-R1';
const basic = { question: '请解释当前页面。', context: '合成测试数据', history: '合成历史', choices: [] };
const prefs = { ...basic, purpose: 'mission', question: '希望减少环节' };
const options = { ...basic, choices: [{ id: 'candidates', label: '比较候选' }] };
const env = (url) => ({
  SYNAPSE_LLM_PROVIDER: 'deepseek',
  SYNAPSE_LLM_BASE_URL: url,
  SYNAPSE_LLM_MODEL: fakeModel,
  SYNAPSE_LLM_API_KEY: fakeKey,
});

// Use only loopback fixtures. No real deployment or local model is loaded.
async function listen(t, server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  return 'http://127.0.0.1:' + server.address().port;
}

async function app(t, settings = {}) {
  let handler;
  const server = createServer((req, res) =>
    handler(req, res, () => {
      res.statusCode = 404;
      res.end();
    }),
  );
  const original = Object.fromEntries(names.map((k) => [k, process.env[k]]));
  function replace(from) {
    for (const k of names) {
      if (from[k] === undefined) delete process.env[k];
      else process.env[k] = from[k];
    }
  }
  try {
    replace(settings);
    assistant().configureServer({
      httpServer: server,
      middlewares: {
        use(fn) {
          handler = fn;
        },
      },
    });
  } finally {
    replace(original);
  }
  const origin = await listen(t, server);
  const endpoint = origin + '/__synapse/assistant';
  return {
    get: async () => (await fetch(endpoint)).json(),
    post: (body, opts = {}) =>
      fetch(endpoint, {
        method: 'POST',
        headers: { origin, 'content-type': 'application/json' },
        body: JSON.stringify(body),
        ...opts,
      }),
  };
}

async function fixture(t, send) {
  const requests = [];
  const upstream = await listen(
    t,
    createServer(async (req, res) => {
      let data = '';
      for await (const part of req) data += part;
      const payload = JSON.parse(data);
      requests.push({ payload, path: req.url, auth: req.headers.authorization });
      send(payload, res, requests.length);
    }),
  );
  const client = await app(t, env(upstream + '/gateway/v1/'));
  return { ...client, requests, upstream };
}
const answer = (res, content) => {
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(
    JSON.stringify({
      choices: [{ message: { reasoning_content: 'private', content }, finish_reason: 'stop' }],
    }),
  );
};
const chunk = (delta) => 'data: ' + JSON.stringify({ choices: [{ delta }] }) + '\r\n\r\n';
async function events(res) {
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('x-synapse-llm'), 'deepseek');
  assert.match(res.headers.get('content-type'), /^application\/x-ndjson/);
  const lines = await res.text();
  assert.doesNotMatch(lines, /testing-placeholder|127\.0\.0\.1|testing\/DeepSeek|<think>|private/);
  return lines
    .trim()
    .split('\n')
    .map((row) => JSON.parse(row));
}

test('offline is the default, incomplete enterprise configuration fails closed', async (t) => {
  assert.deepEqual(languageConfig({ SYNAPSE_LLM_BASE_URL: 'http://127.0.0.1' }), { provider: 'local' });
  const local = await app(t);
  assert.equal((await local.get()).provider, 'local');
  const broken = await app(t, { SYNAPSE_LLM_PROVIDER: 'deepseek' });
  assert.deepEqual(await broken.get(), {
    available: false,
    provider: 'deepseek',
    model: 'DeepSeek',
    local: false,
  });
  assert.equal((await broken.post(basic)).status, 503);
  for (const host of [
    'https://203.0.113.9/v1',
    'http://[2001:db8::1]',
    'http://169.254.169.254',
    'ftp://10.1.2.3',
    'http://alice:bad@10.1.2.3',
    'http://10.1.2.3/v1?flag',
    'http://10.1.2.3#url',
  ]) {
    assert.equal(languageConfig(env(host)).provider, 'unavailable');
  }
  assert.equal(languageConfig(env('https://10.1.2.3')).path, '/v1/chat/completions');
  assert.equal(languageConfig(env('https://[fd00::1]/v1/chat/completions')).path, '/v1/chat/completions');
  await assert.rejects(
    resolvePrivate('fixture.invalid', async () => [{ address: '10.1.2.3' }, { address: '203.0.113.8' }]),
  );
  assert.equal(
    await resolvePrivate('fixture.invalid', async () => [{ address: '192.168.7.5' }]),
    '192.168.7.5',
  );
});

test('publishes only a fixed display name, rejects browser overrides and cross-origin requests', async (t) => {
  const client = await fixture(t, (_, res) => answer(res, '测试通过'));
  assert.deepEqual(await client.get(), {
    available: true,
    provider: 'deepseek',
    model: 'DeepSeek',
    local: false,
  });
  assert.equal((await client.post({ ...basic, baseURL: client.upstream })).status, 400);
  assert.equal((await client.post({ ...basic, choices: [{ id: 'adopt', label: '非法操作' }] })).status, 400);
  assert.equal(
    (
      await client.post(basic, {
        headers: { origin: 'http://localhost:9', 'content-type': 'application/json' },
      })
    ).status,
    403,
  );
  await assert.rejects(resolvePrivate('fixture.invalid', async () => [{ address: '203.0.113.86' }]));
  assert.equal(client.requests.length, 0);
  const rows = await events(await client.post(basic));
  assert.equal(rows.at(-1).type, 'done');
  assert.equal(rows.find((r) => r.type === 'delta').text, '测试通过');
  const [req] = client.requests;
  assert.equal(req.path, '/gateway/v1/chat/completions');
  assert.equal(req.auth, 'Bearer ' + fakeKey);
  assert.equal(req.payload.model, fakeModel);
  assert.equal(req.payload.stream, true);
  assert.equal(req.payload.messages[0].role, 'system');
  assert.ok(req.payload.messages[1].content.includes(basic.history));
  assert.ok(req.payload.messages[1].content.includes(basic.context));
  assert.ok(!JSON.stringify(req.payload).includes(fakeKey));
});

test('streams fragmented UTF-8 deltas while keeping thought tags, metadata and chain-of-thought private', async (t) => {
  const client = await fixture(t, (_, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' });
    const data = Buffer.from(
      ': ping\n\n' +
        chunk({ reasoning_content: 'private' }) +
        chunk({ content: '<thi' }) +
        chunk({ content: 'nk>private</thi' }) +
        chunk({ content: 'nk>第一' }) +
        chunk({ content: '句。' }) +
        chunk({ content: '1 < 2' }) +
        'data: [DONE]\n\n',
    );
    for (let i = 0; i < data.length; i += 2) res.write(data.subarray(i, i + 2));
    res.end();
  });
  const rows = await events(await client.post(basic));
  assert.equal(rows.at(-1).type, 'done');
  assert.deepEqual(
    rows.filter((r) => r.type === 'delta').map((r) => r.text),
    ['第一', '句。', '1 < 2'],
  );
});

test('mission and query decisions are allowlisted and receive only the question and allowed menu', async (t) => {
  const client = await fixture(t, (_, res, index) =>
    answer(
      res,
      [
        '{"preference":"容易采购"}',
        '{"preference":"run"}',
        '{"intent":"candidates"}',
        '{"intent":"adopt"}',
        '只读问答',
      ][index - 1],
    ),
  );
  for (const [body, type, value] of [
    [prefs, 'preference', 'available'],
    [prefs, 'preference', 'unknown'],
    [options, 'tool', 'candidates'],
    [options, 'delta', '只读问答'],
  ]) {
    const rows = await events(await client.post(body));
    assert.equal(rows.find((r) => r.type === type)?.text, value);
    assert.equal(rows.at(-1).type, 'done');
  }
  assert.equal(client.requests.length, 5);
  for (const r of client.requests.slice(0, 4)) {
    assert.equal(r.payload.stream, false);
    assert.ok(!JSON.stringify(r.payload.messages).includes(basic.context));
    assert.ok(!JSON.stringify(r.payload.messages).includes(basic.history));
  }
  assert.match(systemFor('仅限当前研究任务第 1 版。来源为模型预测'), /模型预测需注明尚待验证/);
});

test('redirects, error bodies, truncated streams and echoed credentials fail without any provider switch', async (t) => {
  const client = await fixture(t, (_, res, index) => {
    if (index === 1) {
      res.writeHead(307, { location: '/unexpected' });
      res.end();
      return;
    }
    if (index === 2) {
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: fakeKey }));
      return;
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    if (index === 3) res.end(chunk({ content: '未完成' }));
    else if (index === 4)
      res.end(chunk({ content: 'testing-place' }) + chunk({ content: 'holder-key' }) + 'data: [DONE]\n\n');
    else res.end(chunk({ content: 'http://127.0.' }) + chunk({ content: '0.1:9876' }) + 'data: [DONE]\n\n');
  });
  for (let i = 1; i <= 5; i++) {
    const rows = await events(await client.post(basic));
    assert.equal(rows.at(-1).type, 'error');
    assert.ok(!rows.some((r) => r.type === 'done'));
    assert.equal(client.requests.length, i);
  }
});

test('aborting a browser stream cancels its upstream while leaving the next request usable', async (t) => {
  let ready, closed;
  const started = new Promise((resolve) => (ready = resolve));
  const stopped = new Promise((resolve) => (closed = resolve));
  const client = await fixture(t, (_, res, index) => {
    if (index !== 1) return answer(res, '再试成功');
    res.once('close', () => closed(true));
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write(chunk({ content: '开始' }));
    ready();
  });
  const ctrl = new AbortController();
  const stream = await client.post(basic, { signal: ctrl.signal });
  await started;
  ctrl.abort();
  await assert.rejects(stream.text());
  assert.equal(
    await Promise.race([stopped, new Promise((resolve) => setTimeout(() => resolve(false), 2000).unref())]),
    true,
  );
  assert.equal((await events(await client.post(basic))).at(-1).type, 'done');
});

test('concurrent conversations do not share context and excess requests are refused', async (t) => {
  const holding = [];
  let ready;
  const started = new Promise((resolve) => (ready = resolve));
  const client = await fixture(t, (payload, res) => {
    holding.push([res, payload.messages[1].content.slice(-1)]);
    if (holding.length === 4) ready();
  });
  const replies = await Promise.all(
    ['甲', '乙', '丙', '丁'].map((id) => client.post({ ...basic, question: id })),
  );
  await started;
  assert.equal((await client.post(basic)).status, 429);
  for (const [res, id] of holding) answer(res, id);
  const received = await Promise.all(replies.map(events));
  assert.deepEqual(
    received.map((rows) => rows.find((row) => row.type === 'delta').text),
    ['甲', '乙', '丙', '丁'],
  );
});
