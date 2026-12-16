import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import routeProvider, {
  markRouteProvider,
  normalizeRouteResponse,
  routeProviderConfigured,
} from './route-provider.mjs';

// Tests execute the middleware against streams and an injected transport.
// No actual server, network request, credential or enterprise sample is used.
const host = '127.0.0.1:5188';
const env = {
  SYNAPSE_ROUTE_API_URL: 'https://routes.example.invalid/v1/routes',
  SYNAPSE_ROUTE_API_TOKEN: 'sample-test-credential',
};
const request = {
  input: { mode: 'molecule', smiles: 'CCO', name: '示例输入' },
  options: { maxRoutes: 3, maxSteps: 6, strategy: 'balanced' },
};
const direct = {
  id: 'fixture',
  createdAt: '2026-12-16T00:00:00Z',
  source: 'api',
  routes: [
    {
      id: 'candidate',
      name: '示例图',
      description: '模拟响应',
      steps: 1,
      availability: 75,
      score: 32,
      duration: '未知',
      nodes: [
        { id: 'a', name: 'A', smiles: 'C', kind: 'starting' },
        { id: 'b', name: 'B', smiles: 'CCO', kind: 'target' },
      ],
      edges: [{ id: 'ab', source: 'a', target: 'b', label: '关联' }],
      reactions: [{ id: 'rx', name: '关联', inputs: ['a'], output: 'b', description: '' }],
    },
  ],
};
const answer = (data) => new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } });
function send({
  fetchImpl = async () => {
    throw Error('unexpected transport');
  },
  settings = env,
  body = request,
  method = 'POST',
  headers = {},
  url = '/__synapse/route-provider',
  origin,
  ip = '127.0.0.1',
} = {}) {
  const plugin = routeProvider({ env: settings, fetchImpl });
  let handler;
  plugin.configureServer({
    trustedOrigin: origin,
    middlewares: {
      use(fn) {
        handler = fn;
      },
    },
  });
  const req = Readable.from([Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))]);
  Object.assign(req, {
    method,
    url,
    socket: { remoteAddress: ip },
    headers: {
      host,
      origin: 'http://' + host,
      'content-type': 'application/json',
      'sec-fetch-site': 'same-origin',
      ...headers,
    },
  });
  const res = new EventEmitter();
  Object.assign(res, {
    headers: {},
    setHeader(k, v) {
      this.headers[k] = v;
    },
    end(raw) {
      this.writableEnded = true;
      this.data = JSON.parse(raw);
    },
  });
  const done = handler(req, res, () => {
    res.passed = true;
  }).then(() => res);
  return { res, done };
}

test('configuration is server-only and injected at runtime, never at build time', async () => {
  const html = '<html lang="zh-Hans" data-synapse-network="offline"><body></body></html>';
  const plugin = routeProvider({ env });
  const connect = {
    middlewares: {
      use() {
        return () => {};
      },
    },
  };
  assert.equal(plugin.configureServer(connect), undefined);
  assert.equal(plugin.configurePreviewServer(connect), undefined);
  assert.equal(routeProviderConfigured({}), false);
  assert.equal(plugin.transformIndexHtml(html, {}), html);
  const live = plugin.transformIndexHtml(html, { server: {} });
  assert.match(live, /data-synapse-route-provider="configured"/);
  assert.equal(markRouteProvider(live, env), live);
  assert.equal(markRouteProvider(live, {}), html);
  assert.doesNotMatch(live, /example\.invalid|sample-test-credential/);
  const health = await send({ method: 'GET' }).done;
  assert.deepEqual(health.data, { configured: true });
  assert.equal(health.headers['Cache-Control'], 'no-store');
  assert.deepEqual((await send({ method: 'GET', settings: {} }).done).data, { configured: false });
  assert.equal((await send({ url: '/__synapse/other' }).done).passed, true);
});

test('a missing or invalid provider is unavailable and cannot be enabled by user input', async () => {
  let requests = 0;
  for (const settings of [
    {},
    { ...env, SYNAPSE_ROUTE_API_KEY: 'second-key' },
    { ...env, SYNAPSE_ROUTE_API_URL: 'file:///temp' },
    { ...env, SYNAPSE_ROUTE_API_URL: 'https://test:value@example.invalid/private' },
    { ...env, SYNAPSE_ROUTE_API_TOKEN: 'one\r\nother: two' },
    { ...env, SYNAPSE_ROUTE_TIMEOUT_MS: '-5' },
  ]) {
    const res = await send({
      settings,
      body: { ...request, url: 'https://other.invalid' },
      fetchImpl: async () => {
        requests++;
      },
    }).done;
    assert.equal(res.statusCode, 503);
    assert.doesNotMatch(JSON.stringify(res.data), /credential|example|second-key/);
  }
  assert.equal(requests, 0);
});

test('same-origin checks, method checks and bounds apply before contacting the provider', async () => {
  let requests = 0;
  for (const [opts, status] of [
    [{ ip: '10.0.0.5' }, 403],
    [{ headers: { origin: 'https://other.invalid' } }, 403],
    [{ headers: { 'sec-fetch-site': 'cross-site' } }, 403],
    [{ headers: { origin: undefined } }, 403],
    [{ method: 'DELETE' }, 405],
    [{ headers: { 'content-type': 'text/plain' } }, 415],
    [{ headers: { 'content-length': '3000000' } }, 413],
    [{ body: 'x'.repeat(2 * 1024 * 1024 + 1) }, 413],
    [{ body: '{' }, 400],
    [{ body: { input: request.input, options: { ...request.options, maxSteps: 21 } } }, 400],
  ]) {
    assert.equal(
      (
        await send({
          ...opts,
          fetchImpl: async () => {
            requests++;
          },
        }).done
      ).statusCode,
      status,
    );
  }
  assert.equal(requests, 0);
});

test('projects a complete nested response and never passes browser auth or provider metadata through', async () => {
  const raw = structuredClone(direct);
  raw.apiURL = env.SYNAPSE_ROUTE_API_URL;
  raw.routes[0].secret = env.SYNAPSE_ROUTE_API_TOKEN;
  raw.routes[0].nodes[0].debug = { token: env.SYNAPSE_ROUTE_API_TOKEN };
  const calls = [];
  const res = await send({
    headers: { authorization: 'browser-token', cookie: 'sess=fake' },
    body: {
      ...request,
      url: 'https://other.invalid',
      headers: { Authorization: 'browser-token' },
      options: { ...request.options, header: 'drop' },
      input: { ...request.input, clientSecret: 'drop' },
    },
    fetchImpl: async (url, options) => {
      calls.push([url, options]);
      return answer({ success: true, code: 0, data: { result: raw }, headers: { Authorization: 'not-public' } });
    },
  }).done;
  assert.equal(calls.length, 1);
  const [url, options] = calls[0];
  assert.equal(url, env.SYNAPSE_ROUTE_API_URL);
  assert.equal(options.headers.Authorization, 'Bearer ' + env.SYNAPSE_ROUTE_API_TOKEN);
  assert.equal(options.headers.cookie, undefined);
  assert.equal(options.redirect, 'error');
  assert.equal(options.credentials, 'omit');
  assert.deepEqual(JSON.parse(options.body), request);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.data, direct);
});

test('supports X-API-Key, trusted TLS origin, JSON media types, and explicitly empty routes', async () => {
  const key = 'example-not-a-production-key';
  const origin = 'https://proxy.example.invalid';
  const requests = [];
  const res = await send({
    origin,
    headers: { host: 'proxy.example.invalid', origin },
    settings: { SYNAPSE_ROUTE_API_URL: env.SYNAPSE_ROUTE_API_URL, SYNAPSE_ROUTE_API_KEY: key },
    fetchImpl: async (_url, opts) => {
      requests.push(opts.headers);
      return new Response(JSON.stringify({ payload: { code: '200', data: { ...direct, routes: [] } } }), {
        headers: { 'content-type': 'application/vnd.business+json; charset=UTF-8' },
      });
    },
  }).done;
  assert.equal(res.statusCode, 200);
  assert.equal(requests[0]['X-API-Key'], key);
  assert.equal(requests[0].Authorization, undefined);
  assert.deepEqual(res.data.routes, []);
});

test('declines ambiguous, failed, demo and incomplete envelopes without inventing graph fields', () => {
  for (const payload of [
    { result: direct, data: direct },
    { data: { result: { data: { response: direct } } } },
    { code: 401, data: direct },
    { success: false, result: direct },
    { ...direct, source: 'demo' },
    { routes: [] },
    { ...direct, createdAt: 'invalid' },
    { ...direct, routes: [{ name: 'bare' }] },
  ]) {
    assert.throws(() => normalizeRouteResponse(payload), /协议/);
  }
  assert.deepEqual(normalizeRouteResponse({ response: { data: direct } }), direct);
});

test('rejects credential echoes, gateway errors, oversized responses and invalid content types safely', async () => {
  for (const [fetchImpl, status] of [
    [async () => answer({ ...direct, notice: env.SYNAPSE_ROUTE_API_TOKEN }), 502],
    [async () => answer({ ...direct, notice: env.SYNAPSE_ROUTE_API_URL }), 502],
    [async () => answer({ ...direct, notice: 'operation on routes.example.invalid' }), 502],
    [
      async () => {
        throw Error(env.SYNAPSE_ROUTE_API_TOKEN);
      },
      502,
    ],
    [async () => new Response(env.SYNAPSE_ROUTE_API_TOKEN, { status: 401, headers: { 'Set-Cookie': 'secret' } }), 401],
    [async () => new Response('<html>login</html>'), 502],
    [
      async () => new Response('{}', { headers: { 'Content-Type': 'application/json', 'Content-Length': '20000000' } }),
      502,
    ],
  ]) {
    const response = await send({ fetchImpl }).done;
    assert.equal(response.statusCode, status);
    assert.doesNotMatch(JSON.stringify(response.data), /sample-test-credential|example\.invalid|login/);
    assert.equal(response.headers['Set-Cookie'], undefined);
  }
});

test('propagates timeout and client disconnect to the upstream abort signal', async () => {
  const wait = new Promise((resolveSignal) => {
    const { res, done } = send({
      settings: { ...env, SYNAPSE_ROUTE_TIMEOUT_MS: '5000' },
      fetchImpl: async (_url, { signal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            resolveSignal(signal.aborted);
            reject(signal.reason);
          });
          res.destroyed = true;
          res.emit('close');
        }),
    });
    done.then(() => assert.equal(res.writableEnded, undefined));
  });
  assert.equal(await wait, true);
  const timeout = await send({
    settings: { ...env, SYNAPSE_ROUTE_TIMEOUT_MS: '10' },
    fetchImpl: async (_url, { signal }) =>
      new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason))),
  }).done;
  assert.equal(timeout.statusCode, 504);
});
