import assert from 'node:assert/strict';
import dns from 'node:dns/promises';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import https from 'node:https';
import { Readable } from 'node:stream';
import test from 'node:test';
import { discoverLanguage, languageConfig, probeLanguage, runEnterprise } from './enterprise-llm.mjs';

const official = 'https://api.deepseek.com';
const secret = 'test-only-placeholder';
const config = (provider = 'deepseek-cloud', url = official, key = secret, model = 'deepseek-v4-pro') =>
  languageConfig({
    SYNAPSE_LLM_PROVIDER: provider,
    SYNAPSE_LLM_BASE_URL: url,
    SYNAPSE_LLM_API_KEY: key,
    SYNAPSE_LLM_MODEL: model,
  });
const valid = (content = 'OK') =>
  JSON.stringify({ choices: [{ message: { content, reasoning_content: 'hidden' }, finish_reason: 'stop' }] });

// Replace lookup and both transports before invoking any probe or conversation.
function transport(t) {
  const calls = [];
  const mock = {
    calls,
    records: ['2606:4700::1', '1.1.1.1'],
    response: () => ({ body: valid() }),
  };
  mock.lookup = t.mock.method(dns, 'lookup', async () => mock.records.map((address) => ({ address })));
  for (const client of [http, https]) {
    t.mock.method(client, 'request', (options, respond) => {
      const request = new EventEmitter();
      request.end = (raw) => {
        calls.push({
          secure: client === https,
          options,
          payload: raw === undefined ? undefined : JSON.parse(raw),
        });
        const { status = 200, type = 'application/json', body, error } = mock.response();
        if (error) return request.emit('error', error);
        const res = Readable.from([Buffer.from(body)]);
        res.statusCode = status;
        res.headers = { 'content-type': type, location: 'https://redirect.invalid' };
        respond(res);
      };
      return request;
    });
  }
  return mock;
}

async function rejected(promise, code) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code);
    assert.equal(error.cause, undefined);
    assert.doesNotMatch(
      error.stack + JSON.stringify(error),
      /test-only-placeholder|upstream-detail|api\.deepseek\.com/,
    );
    return true;
  });
}

test('cloud accepts only exact HTTPS paths on the official host with a key', () => {
  for (const [path, expected] of [
    ['', '/chat/completions'],
    ['/', '/chat/completions'],
    [':443/chat/completions/', '/chat/completions'],
    ['/v1', '/v1/chat/completions'],
    ['/v1/', '/v1/chat/completions'],
    ['/v1/chat/completions', '/v1/chat/completions'],
  ]) {
    assert.equal(config('deepseek-cloud', official + path).path, expected);
  }
  for (const url of [
    'http://api.deepseek.com',
    'https://api.deepseek.com.evil.invalid',
    'https://api.deepseek.com:8443/v1',
    'https://key@api.deepseek.com',
    'https://@api.deepseek.com',
    'https://api.deepseek.com@evil.invalid',
    'https://127.0.0.1/v1',
    official + '/v2',
    official + '/gateway/../v1',
    official + '/%2e/v1',
    official + '//chat/completions',
    official + '/v1?key=value',
    official + '/v1#fragment',
  ]) {
    assert.deepEqual(config('deepseek-cloud', url), { provider: 'unavailable' });
  }
  for (const key of ['', 'bad key', 'key\r\nx: 1', 'a'.repeat(2049), {}]) {
    assert.deepEqual(config('deepseek-cloud', official, key), { provider: 'unavailable' });
  }
  assert.deepEqual(config('deepseek-cloud', official, secret, 'bad model'), { provider: 'unavailable' });
});

test('compatible and legacy providers stay private, retain base path and accept keyless models', async (t) => {
  const mock = transport(t);
  mock.records = ['fd00::2', '10.0.0.9'];
  for (const provider of ['compatible', 'deepseek']) {
    assert.equal(config(provider, 'http://localhost:8080').path, '/v1/chat/completions');
    assert.equal(config(provider, 'https://1.1.1.1').provider, 'unavailable');
    const upstream = config(provider, 'http://lab.invalid:8080/api/v1/', '', 'lab/model:7b');
    assert.equal(await probeLanguage(upstream), true);
    const { secure, options, payload } = mock.calls.at(-1);
    assert.equal(secure, false);
    assert.equal(options.hostname, '10.0.0.9');
    assert.equal(options.headers.Host, 'lab.invalid:8080');
    assert.equal(options.headers.Authorization, undefined);
    assert.equal(options.path, '/api/v1/chat/completions');
    assert.equal(payload.thinking, undefined);
    assert.equal(payload.model, 'lab/model:7b');
  }
  mock.records.push('1.1.1.1');
  await rejected(probeLanguage(config('compatible', 'https://lab.invalid')), 'restricted');
  assert.equal(mock.calls.length, 2);
});

test('cloud probe sends one fixed prompt with verified TLS and a pinned public address', async (t) => {
  const mock = transport(t);
  const upstream = config('deepseek-cloud', official, secret, 'deepseek-flash');
  assert.equal(await probeLanguage({ ...upstream, context: 'confidential', history: 'private' }), true);
  assert.equal(mock.calls.length, 1);
  assert.deepEqual(mock.lookup.mock.calls[0].arguments, ['api.deepseek.com', { all: true, verbatim: true }]);
  const [{ secure, options, payload }] = mock.calls;
  assert.equal(secure, true);
  assert.equal(options.method, 'POST');
  assert.equal(options.hostname, '1.1.1.1');
  assert.equal(options.port, 443);
  assert.equal(options.path, '/chat/completions');
  assert.equal(options.servername, 'api.deepseek.com');
  assert.equal(options.rejectUnauthorized, true);
  assert.equal(options.minVersion, 'TLSv1.2');
  assert.equal(options.agent, false);
  assert.equal(options.headers.Host, 'api.deepseek.com');
  assert.equal(options.headers.Authorization, 'Bearer ' + secret);
  assert.deepEqual(payload, {
    messages: [{ role: 'user', content: 'Reply only OK.' }],
    model: 'deepseek-flash',
    stream: false,
    max_tokens: 16,
    thinking: { type: 'disabled' },
  });
});

test('cloud refuses private, mixed, reserved and transition DNS answers without sending any request', async (t) => {
  const mock = transport(t);
  const upstream = config();
  for (const address of [
    '127.0.0.1',
    '192.168.0.1',
    '172.30.10.1',
    '10.0.0.1',
    '100.64.0.1',
    '169.254.169.254',
    '0.0.0.0',
    '203.0.113.1',
    '224.0.0.1',
    '255.255.255.255',
    '::1',
    '::ffff:127.0.0.1',
    'fe80::1',
    'fc00::abcd',
    '2001:db8::1',
    '2002:7f00:1::1',
    'invalid',
  ]) {
    mock.records = ['1.1.1.1', address];
    await rejected(probeLanguage(upstream), 'restricted');
  }
  mock.records = [];
  await rejected(probeLanguage(upstream), 'restricted');
  await rejected(probeLanguage(languageConfig({})), 'restricted');
  assert.equal(mock.calls.length, 0);
});

test('probe classifies failures without leaking provider errors, credentials or redirect traffic', async (t) => {
  const mock = transport(t);
  const upstream = config();
  for (const [status, code] of [
    [307, 'restricted'],
    [401, 'auth'],
    [403, 'auth'],
    [404, 'model'],
    [429, 'rate'],
    [500, 'network'],
    [504, 'timeout'],
  ]) {
    mock.response = () => ({ status, body: JSON.stringify({ error: secret }) });
    await rejected(probeLanguage(upstream), code);
  }
  assert.equal(mock.calls.length, 7);
  for (const body of [
    'upstream-detail',
    'null',
    '{}',
    valid(' '),
    valid('<think>hidden</think>'),
    valid(secret),
    valid({ text: 'OK' }),
    valid().replace('"stop"', '"length"'),
  ]) {
    mock.response = () => ({ body });
    await rejected(probeLanguage(upstream), 'format');
  }
  mock.response = () => ({ type: 'text/html', body: 'upstream-detail' });
  await rejected(probeLanguage(upstream), 'format');
  mock.response = () => ({ error: new Error('upstream-detail ' + secret) });
  await rejected(probeLanguage(upstream), 'network');
});

test('aborted probes stop before sending, even when a pending DNS lookup completes later', async (t) => {
  const mock = transport(t);
  await rejected(probeLanguage(config(), AbortSignal.abort(new Error(secret))), 'timeout');
  assert.equal(mock.lookup.mock.callCount(), 0);
  const controller = new AbortController();
  let complete;
  mock.lookup.mock.mockImplementation(
    () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  );
  const probe = probeLanguage(config(), controller.signal);
  controller.abort(new Error(secret));
  await rejected(probe, 'timeout');
  complete([{ address: '1.1.1.1' }]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(mock.calls.length, 0);
});

test('cloud reuses one destination for tool selection and answer, suppressing thinking and intranet labels', async (t) => {
  const mock = transport(t);
  mock.records = ['2606:4700::1'];
  mock.response = () => ({ body: mock.calls.length === 1 ? valid('{"intent":"chat"}') : valid('回答') });
  const events = [];
  await runEnterprise(
    config(),
    { question: '说明当前项目', history: '', context: '研究概览', choices: [{ id: 'guide', label: '帮助' }] },
    new AbortController().signal,
    (type, text) => events.push([type, text]),
  );
  assert.equal(mock.lookup.mock.callCount(), 1);
  assert.deepEqual(
    mock.calls.map(({ payload }) => payload.stream),
    [false, true],
  );
  for (const { options, payload } of mock.calls) {
    assert.equal(options.hostname, '2606:4700::1');
    assert.deepEqual(payload.thinking, { type: 'disabled' });
  }
  assert.match(JSON.stringify(events), /DeepSeek 官方模型/);
  assert.doesNotMatch(JSON.stringify(events), /内网|hidden/);
  assert.deepEqual(events.at(-1), ['delta', '回答']);
});

test('automated branch decisions never resolve or contact the cloud even with a configured key', async (t) => {
  const mock = transport(t);
  await rejected(
    runEnterprise(config(), { purpose: 'study' }, new AbortController().signal, () => {}),
    'restricted',
  );
  assert.equal(mock.lookup.mock.calls.length, 0);
  assert.equal(mock.calls.length, 0);
});

test('the public cloud is unavailable for team design and member discussions', async (t) => {
  const mock = transport(t);
  await rejected(
    runEnterprise(config(), { purpose: 'council' }, new AbortController().signal, () => {}),
    'restricted',
  );
  assert.equal(mock.lookup.mock.calls.length, 0);
  assert.equal(mock.calls.length, 0);
});

test('model discovery refuses public and mixed records and pins the fallback to the first private DNS lookup', async (t) => {
  const mock = transport(t);
  const upstream = config('compatible', 'https://lab.invalid:8443/edge/v1');
  await rejected(discoverLanguage(config()), 'restricted');
  await rejected(discoverLanguage(upstream), 'restricted');
  mock.records = ['192.168.1.20', '1.1.1.1'];
  await rejected(discoverLanguage(upstream), 'restricted');
  assert.equal(mock.calls.length, 0);
  const before = mock.lookup.mock.calls.length;
  mock.records = ['192.168.1.20'];
  mock.response = () => {
    mock.records = ['1.1.1.1'];
    return mock.calls.length === 1
      ? { body: '{}', status: 405 }
      : { body: JSON.stringify({ model: 'lab/specialist' }) };
  };
  assert.deepEqual(await discoverLanguage(upstream), ['lab/specialist']);
  assert.equal(mock.lookup.mock.calls.length, before + 1);
  assert.equal(mock.calls.length, 2);
  const [get, post] = mock.calls;
  assert.equal(get.options.method, 'GET');
  assert.equal(get.options.path, '/edge/v1/models');
  assert.equal(get.payload, undefined);
  assert.equal(post.options.method, 'POST');
  assert.equal(post.options.path, '/edge/v1/chat/completions');
  assert.ok(!Object.hasOwn(post.payload, 'model'));
  for (const { options } of mock.calls) {
    assert.equal(options.hostname, '192.168.1.20');
    assert.equal(options.servername, 'lab.invalid');
    assert.equal(options.rejectUnauthorized, true);
    assert.equal(options.headers.Host, 'lab.invalid:8443');
    assert.ok(options.headers.Authorization === 'Bearer ' + secret);
  }
});
test('model discovery bounds the response and never follows redirects or retries rejected credentials', async (t) => {
  const mock = transport(t);
  mock.records = ['10.0.1.1'];
  const upstream = config('compatible', 'http://lab.invalid/v1');
  mock.response = () => ({
    body: JSON.stringify({ models: Array.from({ length: 140 }, (_, i) => ({ name: 'chat-' + i })) }),
  });
  const names = await discoverLanguage(upstream);
  assert.equal(names.length, 128);
  assert.equal(names.at(-1), 'chat-127');
  for (const [status, code] of [
    [301, 'restricted'],
    [403, 'auth'],
    [429, 'rate'],
    [503, 'network'],
  ]) {
    mock.response = () => ({ status, body: secret });
    await rejected(discoverLanguage(upstream), code);
  }
  mock.response = () => ({ body: 'x'.repeat(1024 * 1024 + 1) });
  await rejected(discoverLanguage(upstream), 'format');
  assert.equal(mock.calls.length, 6);
});
