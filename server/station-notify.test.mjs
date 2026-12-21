import assert from 'node:assert/strict';
import { once, EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import test from 'node:test';
import { createStationNotifier } from './station-notify.mjs';

const secret = randomUUID();
const credential = randomUUID();
const token = randomUUID();
const env = {
  SYNAPSE_STATION_WEBHOOK_URL: 'https://hooks.intra.invalid/notify',
  SYNAPSE_STATION_WEBHOOK_TOKEN: token,
  SYNAPSE_STATION_TOKEN: credential,
  SYNAPSE_ACCS_TOKEN: secret,
};
const event = { id: randomUUID(), watchId: randomUUID(), kind: 'decision', at: Date.now() };
const gateway = (url, extra = {}) =>
  createStationNotifier({ env: { ...env, SYNAPSE_STATION_WEBHOOK_URL: url, ...extra } });
async function local(t, handler) {
  const server = http.createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  return 'http://127.0.0.1:' + server.address().port;
}

test('no configuration is inert; incomplete or dangerous administrator settings are rejected', async () => {
  const disabled = createStationNotifier({ env: {} });
  assert.equal(disabled.configured, false);
  await disabled.send({ ...event, url: 'http://127.0.0.1:1' });
  for (const value of [
    'http://10.1.2.3/path',
    'http://webhook.intra.invalid/path',
    'file:///tmp/test',
    'https://credentials@hooks.intra.invalid',
    'https://example.invalid:0',
    'https://example.invalid/test?access_token=' + secret,
    'https://example.invalid/#' + secret,
    'https://example.invalid/\\malformed',
    'https://example.invalid//unsafe/path',
  ]) {
    assert.throws(() => gateway(value), /配置无效/);
  }
  for (const value of ['', undefined, 'line\nbreak', secret, credential]) {
    assert.throws(
      () => gateway(env.SYNAPSE_STATION_WEBHOOK_URL, { SYNAPSE_STATION_WEBHOOK_TOKEN: value }),
      /配置无效/,
    );
  }
  for (const name of ['SYNAPSE_STATION_KEY_1', 'SYNAPSE_ROUTE_API_KEY', 'SYNAPSE_ROUTE_API_TOKEN']) {
    assert.throws(() => gateway(env.SYNAPSE_STATION_WEBHOOK_URL, { [name]: token }), /配置无效/);
  }
  for (const origin of [
    'http://localhost',
    'https://example.invalid/not-root',
    'https://user@example.invalid',
  ]) {
    assert.throws(
      () => gateway(env.SYNAPSE_STATION_WEBHOOK_URL, { SYNAPSE_STATION_WEBHOOK_ORIGIN: origin }),
      /配置无效/,
    );
  }
});

test('only a private pinned HTTPS destination may receive data, including the optional return link', async (t) => {
  // Stub the entire TLS layer. Even valid cases must not contact a real gateway.
  const observed = [];
  t.mock.method(https, 'request', (options, reply) => {
    const req = new EventEmitter();
    req.end = (body) => {
      observed.push({ options, body: JSON.parse(body) });
      reply({ statusCode: 202, destroy() {} });
    };
    return req;
  });
  let attempts = 0;
  const lookup = async (host, options) => {
    attempts++;
    assert.deepEqual(options, { all: true, verbatim: true });
    if (host === 'work.intra.invalid') return [{ address: '172.22.0.9' }];
    if (host === 'hooks.intra.invalid') return [{ address: '10.0.1.6' }, { address: '192.168.1.10' }];
    return [{ address: '10.0.0.3' }, { address: '203.0.113.7' }];
  };
  const configured = { ...env, SYNAPSE_STATION_WEBHOOK_ORIGIN: 'https://work.intra.invalid' };
  const ok = createStationNotifier({ env: configured, lookup });
  await ok.send(event);
  assert.equal(attempts, 2);
  assert.equal(observed.length, 1);
  const { options, body } = observed[0];
  assert.equal(options.hostname, '10.0.1.6');
  assert.equal(options.servername, 'hooks.intra.invalid');
  assert.equal(options.headers.Host, 'hooks.intra.invalid');
  assert.equal(options.agent, false);
  assert.equal(options.minVersion, 'TLSv1.2');
  assert.equal(options.rejectUnauthorized, true);
  assert.equal(body.url, 'https://work.intra.invalid/#space/station');
  for (const change of [
    { SYNAPSE_STATION_WEBHOOK_ORIGIN: 'https://bad.invalid' },
    ...['mixed.invalid', '203.0.113.9', '169.254.169.254', '[::ffff:127.0.0.1]', '[fe80::1]'].map((host) => ({
      SYNAPSE_STATION_WEBHOOK_URL: 'https://' + host + '/notify',
    })),
  ]) {
    await assert.rejects(
      createStationNotifier({ env: { ...configured, ...change }, lookup }).send(event),
      /未送达/,
    );
  }
  assert.equal(observed.length, 1);
});

test('loopback sends only fixed content, separate bearer auth and the same idempotency header across retries', async (t) => {
  const rows = [];
  const base = await local(t, async (req, res) => {
    let body = '';
    req.setEncoding('utf8');
    for await (const chunk of req) body += chunk;
    rows.push({
      method: req.method,
      path: req.url,
      body: JSON.parse(body),
      auth: req.headers.authorization === 'Bearer ' + token,
      id: req.headers['idempotency-key'],
      extra: req.headers.cookie || req.headers['x-synapse-session'],
    });
    res.writeHead(204).end();
  });
  const notify = gateway(base + '/local');
  assert.equal(notify.configured, true);
  const cases = ['decision', 'decision', 'deviation', 'draft', 'corrected', 'blocked', 'aligned'];
  for (const kind of cases) {
    await notify.send({
      ...event,
      kind,
      url: base + '/other',
      request: secret,
      body: secret,
      token: credential,
      forecast: { value: 81 },
      text: 'confidential-raw',
      headers: { cookie: 'forbidden' },
      smiles: 'should-not-be-sent',
    });
  }
  assert.equal(rows.length, cases.length);
  for (const [index, row] of rows.entries()) {
    assert.equal(row.method, 'POST');
    assert.equal(row.path, '/local');
    assert.ok(row.auth);
    assert.equal(row.id, event.id);
    assert.equal(row.extra, undefined);
    assert.deepEqual(Object.keys(row.body).sort(), ['kind', 'request', 'task']);
    assert.equal(row.body.kind, cases[index]);
    assert.equal(row.body.task, event.watchId.slice(0, 8).toUpperCase());
    assert.match(row.body.request, /^[\p{L}，。]+$/u);
    const text = JSON.stringify(row.body);
    assert.ok(
      ![secret, credential, token, event.id, event.watchId, 'confidential-raw', 'should-not-be-sent'].some(
        (s) => text.includes(s),
      ),
    );
  }
  assert.deepEqual(rows[0], rows[1]);
  for (const invalid of [
    { kind: '__proto__' },
    { kind: 'message' },
    { id: secret + '\n' },
    { watchId: 'user text' },
    { at: Infinity },
  ]) {
    await assert.rejects(notify.send({ ...event, ...invalid }), /未送达/);
  }
  assert.equal(rows.length, cases.length);
});

test('does not follow redirects, retry, or expose upstream errors', async (t) => {
  const paths = [];
  const base = await local(t, (req, res) => {
    paths.push(req.url);
    res.writeHead(req.url === '/redirect' ? 307 : 503, { Location: '/other' }).end(secret);
  });
  for (const path of ['/redirect', '/down']) {
    await assert.rejects(
      gateway(base + path).send(event),
      (e) => e.message === '站点通知未送达，请检查内网服务及授权。',
    );
  }
  assert.deepEqual(paths, ['/redirect', '/down']);
});

test('caller abort closes a running request and ignores a late DNS answer', async (t) => {
  let requests = 0;
  const connected = Promise.withResolvers(),
    closed = Promise.withResolvers();
  const base = await local(t, (_req, res) => {
    requests++;
    connected.resolve();
    res.once('close', closed.resolve);
  });
  const abort = new AbortController();
  const sending = gateway(base + '/test').send(event, abort.signal);
  await connected.promise;
  abort.abort(Error(secret));
  await assert.rejects(sending, /已中止/);
  await closed.promise;
  await assert.rejects(gateway(base).send(event, AbortSignal.abort()), /已中止/);
  assert.equal(requests, 1);
  const tls = t.mock.method(https, 'request', () => {
    throw Error('unexpected TLS call');
  });
  const deferred = Promise.withResolvers();
  const late = new AbortController();
  const pending = createStationNotifier({ env, lookup: () => deferred.promise }).send(event, late.signal);
  late.abort();
  await assert.rejects(pending, /已中止/);
  deferred.resolve([{ address: '127.0.0.1' }]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(tls.mock.callCount(), 0);
});

test('an undelivered notification survives scheduler restart and keeps the same opaque delivery key', async (t) => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { stationStore } = await import('./station-db.mjs');
  const { createScheduler } = await import('./station-service.mjs');
  const directory = await mkdtemp(join(tmpdir(), 'station-notify-'));
  let scheduler;
  t.after(async () => {
    scheduler?.close();
    await rm(directory, { recursive: true, force: true });
  });
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const deliveries = [];
  const base = await local(t, async (req, res) => {
    req.setEncoding('utf8');
    let text = '';
    for await (const chunk of req) text += chunk;
    deliveries.push({ key: req.headers['idempotency-key'], body: JSON.parse(text) });
    res.writeHead(deliveries.length === 1 ? 503 : 204).end();
  });
  const open = () =>
    createScheduler({
      models: { list: () => [], close() {} },
      notifier: gateway(base),
      store: stationStore(directory),
    });
  scheduler = open();
  // A paused task has no polling or model work. Only the outbox is exercised.
  scheduler.store.save(
    { w: { id: event.watchId, paused: true, phase: 'decision' } },
    { id: event.watchId },
    { title: 'private ' + secret, kind: 'decision', notify: 'decision', webhook: true },
  );
  const queued = scheduler.store.next();
  async function attempt(expected) {
    scheduler.tick();
    for (let i = 0; i < 150; i++) {
      const [row] = scheduler.store.notices();
      if (row?.attempts === expected) return row.delivery;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw Error('Local queue delivery did not complete.');
  }
  assert.equal(await attempt(1), 'pending');
  scheduler.close();
  scheduler = open();
  assert.equal(scheduler.store.next(), undefined);
  t.mock.timers.tick(6000);
  assert.equal(await attempt(2), 'sent');
  assert.equal(deliveries.length, 2);
  assert.equal(deliveries[0].key, queued.id);
  assert.deepEqual(deliveries[0], deliveries[1]);
  assert.ok(!JSON.stringify(deliveries).includes(secret));
});
