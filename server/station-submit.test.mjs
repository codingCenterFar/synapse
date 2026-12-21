import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import dns from 'node:dns/promises';
import { once } from 'node:events';
import { createServer } from 'node:http';
import https from 'node:https';
import test from 'node:test';
import { createStationSubmitter } from './station-submit.mjs';

const path = '/base-api/experiment/drafts/';
const lookup = '/base-api/experiment/receipts/{key}/';
const token = randomUUID();
const baseConfig = {
  SYNAPSE_ACCS_ORIGIN: 'https://station.invalid',
  SYNAPSE_STATION_SUBMIT_ENABLED: '1',
  SYNAPSE_STATION_SUBMIT_TOKEN: token,
  SYNAPSE_STATION_SUBMIT_PATH: path,
  SYNAPSE_STATION_SUBMIT_LOOKUP_PATH: lookup,
};
const body = {
  name: '合成测试记录',
  description: '结构评审示例',
  origin: {
    experiment_id: 17,
    code: 'TEST-17',
    current_version: 2,
    batch_id: 'B-3',
    record_id: 'ROW-5',
    update_id: 'v2',
  },
  round: 2,
  plan_id: 'fixture-plan',
  result_id: 'fixture-result',
  route_id: 'fixture-route',
  target: { name: '示例', smiles: 'CCO' },
  steps: [
    {
      id: 'node-a',
      name: '结构核查',
      inputs: ['CC', 'O'],
      output: 'CCO',
      sources: ['10.0000/TEST', 'TEST-REF'],
    },
  ],
};
const request = (changes = {}) => ({ key: randomUUID(), body, ...changes });
const success = (key) => ({
  success: true,
  request_id: key,
  data: { id: 108, code: 'DRAFT-108', current_version: 3, status: 'DRAFT' },
});
const denied = (key) => ({ success: false, request_id: key, rejected: true });
const result = { experimentId: 108, code: 'DRAFT-108', version: 3 };
function reply(res, status, content) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(typeof content === 'string' ? content : JSON.stringify(content));
}
async function ambiguous(promise) {
  await assert.rejects(promise, (e) => {
    assert.ok(e.rejected !== true);
    assert.equal(e.cause, undefined);
    assert.ok(
      !e.stack.includes(token) && !e.stack.includes('127.0.0.1') && !e.stack.includes('station.invalid'),
    );
    assert.doesNotMatch(e.stack, /private-response|private-record|upstream-header/);
    return true;
  });
}
async function mock(t, handler, config = {}) {
  const calls = [];
  const server = createServer(async (req, res) => {
    const bytes = [];
    for await (const piece of req) bytes.push(piece);
    const raw = Buffer.concat(bytes).toString('utf8');
    const key = req.method === 'POST' ? req.headers['idempotency-key'] : req.url.split('/').at(-2);
    calls.push({
      key,
      method: req.method,
      path: req.url,
      body: raw ? JSON.parse(raw) : null,
      bytes: Buffer.byteLength(raw),
      authorized: req.headers.authorization === 'Bearer ' + token,
      isolated:
        !req.headers.cookie &&
        !Object.keys(req.headers).some((k) => k.startsWith('x-synapse-')) &&
        !raw.includes(token),
      length: req.headers['content-length'],
    });
    handler(req, res, key);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    const done = once(server, 'close');
    server.close();
    server.closeAllConnections();
    await done;
  });
  const origin = 'http://127.0.0.1:' + server.address().port;
  const env = { ...baseConfig, SYNAPSE_ACCS_ORIGIN: origin, ...config };
  return { api: createStationSubmitter({ env }), env, calls };
}

test('draft submission is opt-in and only one origin and a dedicated credential can be configured', async () => {
  const disabled = createStationSubmitter({
    env: { ...baseConfig, SYNAPSE_STATION_SUBMIT_ENABLED: undefined },
  });
  assert.deepEqual([disabled.configured, disabled.canLookup, disabled.identity], [false, false, '']);
  assert.throws(() => disabled.validate(request()), /未启用/);
  await ambiguous(disabled.create(request()));
  await ambiguous(disabled.lookup(randomUUID()));
  const config = (patch) => createStationSubmitter({ env: { ...baseConfig, ...patch } });
  for (const origin of [
    'http://10.1.2.3',
    'http://internal.invalid',
    'https://8.8.8.8',
    'https://169.254.2.1',
    'https://[::ffff:127.0.0.1]',
    'https://user:pass@station.invalid',
    'https://station.invalid/path',
    'https://station.invalid?x=1',
    'https://station.invalid:0',
    'file:///tmp/gateway',
  ])
    assert.throws(() => config({ SYNAPSE_ACCS_ORIGIN: origin }), /配置无效/);
  for (const bad of [
    undefined,
    '/',
    '/api/drafts/',
    '//station.invalid/drafts/',
    '/base-api/other',
    '/base-api/experiment/drafts?submit=1',
    '/base-api/experiment/../drafts/',
    '/base-api/experiment/%2F/drafts/',
    '/base-api/experiment/execute/drafts/',
    '/base-api/experiment/schedule/experiment/',
    '/base-api/experiment/start/',
    '/base-api/device/draft',
    '/base-api/experiment/dispatch_job/draft',
    '/base-api/experiment/submit/draft',
    'https://external.invalid/base-api/drafts/',
  ])
    assert.throws(() => config({ SYNAPSE_STATION_SUBMIT_PATH: bad }), /配置无效/);
  for (const bad of [
    '',
    path,
    '/base-api/experiment/receipts/{key}?q=1',
    '/base-api/execute/receipts/{key}/',
    '/base-api/experiment/receipts/{key}/{key}/',
    '//host/receipts/{key}/',
    '/base-api/experiment/{key}/run/',
  ])
    assert.throws(() => config({ SYNAPSE_STATION_SUBMIT_LOOKUP_PATH: bad }), /配置无效/);
  for (const value of [undefined, '', 'bad key', 'key\r\nInjection: value'])
    assert.throws(() => config({ SYNAPSE_STATION_SUBMIT_TOKEN: value }), /配置无效/);
  for (const name of [
    'SYNAPSE_STATION_TOKEN',
    'SYNAPSE_STATION_KEY_1',
    'SYNAPSE_STATION_WEBHOOK_TOKEN',
    'SYNAPSE_LLM_API_KEY',
    'SYNAPSE_ROUTE_API_KEY',
    'SYNAPSE_ROUTE_API_TOKEN',
    'SYNAPSE_ACCS_TOKEN',
  ]) {
    assert.throws(() => config({ [name]: token }), /配置无效/);
  }
  for (const value of ['bad', '0', '61000'])
    assert.throws(() => config({ SYNAPSE_STATION_SUBMIT_TIMEOUT_MS: value }), /配置无效/);
});

test('the deployment identity tracks the target and contract but not lookup availability or rotated credentials', async () => {
  const baseline = createStationSubmitter({ env: baseConfig });
  assert.equal(baseline.configured, true);
  assert.equal(baseline.canLookup, true);
  assert.match(baseline.identity, /^[0-9a-f]{64}$/);
  assert.ok(
    !JSON.stringify(baseline).includes(token) && !JSON.stringify(baseline).includes('station.invalid'),
  );
  const revised = (patch) => createStationSubmitter({ env: { ...baseConfig, ...patch } });
  const disabled = revised({ SYNAPSE_STATION_SUBMIT_LOOKUP_PATH: undefined });
  assert.equal(disabled.canLookup, false);
  assert.equal(disabled.identity, baseline.identity);
  await ambiguous(disabled.lookup(randomUUID()));
  assert.equal(revised({ SYNAPSE_STATION_SUBMIT_TOKEN: randomUUID() }).identity, baseline.identity);
  assert.equal(revised({ SYNAPSE_ACCS_ORIGIN: 'https://station.invalid:443/' }).identity, baseline.identity);
  assert.notEqual(revised({ SYNAPSE_ACCS_ORIGIN: 'https://other.invalid' }).identity, baseline.identity);
  for (const suffix of ['experiment', 'experiment_draft', 'draft']) {
    const changed = revised({ SYNAPSE_STATION_SUBMIT_PATH: '/base-api/experiment/' + suffix + '/' });
    assert.notEqual(changed.identity, baseline.identity);
  }
});

test('one POST creates a draft-only package and each subsequent receipt check uses GET with no body', async (t) => {
  const { api, calls } = await mock(t, (req, res, key) =>
    reply(res, req.method === 'GET' ? 200 : 201, success(key)),
  );
  const value = request();
  assert.equal(api.validate(value), undefined);
  assert.equal(api.validate(value), undefined);
  assert.throws(() => api.validate({ ...value, body: { ...body, status: 'RUNNING' } }), /字段或请求编号无效/);
  assert.equal(calls.length, 0);
  assert.deepEqual(await api.create(value), result);
  assert.deepEqual(await api.lookup(value.key), result);
  await ambiguous(api.create(value));
  assert.equal(calls.length, 2);
  assert.deepEqual(
    calls.map((c) => [c.method, c.path]),
    [
      ['POST', path],
      ['GET', lookup.replace('{key}', value.key)],
    ],
  );
  assert.ok(calls.every((c) => c.authorized && c.isolated && c.key === value.key));
  assert.deepEqual(calls[0].body, {
    contract: 'synapse.accs.draft.v1',
    intent: 'create_draft',
    request_id: value.key,
    status: 'DRAFT',
    draft: body,
  });
  assert.equal(+calls[0].length, calls[0].bytes);
  assert.equal(calls[1].body, null);
});

test('a draft cannot introduce arbitrary routes, headers, execution arguments or hidden fields', async (t) => {
  const { api, calls } = await mock(t, (_req, res) => reply(res, 400, {}));
  for (const input of [
    { ...request(), url: 'http://localhost/' },
    { ...request(), headers: { authorization: 'Bearer test' } },
    request({ key: 'not-an-id' }),
    request({ key: token }),
    request({ key: '../jobs/7' }),
    ...[
      { status: 'RUNNING' },
      { schedule: {} },
      { description: 'Bearer private-record' },
      { name: token },
      { round: 0 },
      { origin: { ...body.origin, batch_id: null } },
      { origin: { ...body.origin, code: 'A', execute: true } },
      { target: { ...body.target, url: 'http://127.0.0.1' } },
      { steps: [] },
      { steps: [...body.steps, ...body.steps] },
      { steps: [{ ...body.steps[0], device: 'hidden' }] },
      { steps: [{ ...body.steps[0], action: 'start' }] },
      { steps: [{ ...body.steps[0], inputs: [] }] },
      { steps: [{ ...body.steps[0], sources: [{ url: 'outside' }] }] },
    ].map((patch) => request({ body: { ...body, ...patch } })),
  ])
    await ambiguous(api.create(input));
  await ambiguous(api.lookup('malformed'));
  await ambiguous(api.create(request(), AbortSignal.abort(Error(token))));
  assert.deepEqual(calls, []);
});

test('only a correlated, explicit terminal rejection on POST is classified as rejected', async (t) => {
  let status = 400,
    response = denied;
  const { api, calls } = await mock(t, (_, res, key) => reply(res, status, response(key)));
  for (status of [400, 403, 422]) {
    const value = request();
    await assert.rejects(api.create(value), (e) => e.rejected === true && !e.stack.includes(token));
    await ambiguous(api.lookup(value.key));
  }
  for (status of [200, 401, 409, 429, 500, 502, 503]) await ambiguous(api.create(request()));
  status = 422;
  for (response of [
    () => denied(randomUUID()),
    (key) => ({ ...denied(key), success: true }),
    (key) => ({ ...denied(key), rejected: false }),
    (key) => ({ ...denied(key), message: 'private-response' }),
    () => ({ error: token }),
  ])
    await ambiguous(api.create(request()));
  assert.equal(calls.length, 18);
});

test('GET recognizes only an explicit recorded rejection in a successful, correlated lookup', async (t) => {
  let status = 200,
    response = denied;
  const { api, calls } = await mock(t, (_, res, key) => reply(res, status, response(key)));
  const key = randomUUID();
  await assert.rejects(api.lookup(key), (e) => e.rejected === true);
  for (response of [
    () => denied(randomUUID()),
    (id) => ({ success: false, request_id: id }),
    (id) => ({ ...denied(id), rejected: false }),
    (id) => ({ ...denied(id), duplicate: true }),
  ]) {
    await ambiguous(api.lookup(key));
  }
  response = denied;
  for (status of [201, 400, 403, 404, 409, 422, 500]) await ambiguous(api.lookup(key));
  assert.equal(calls.length, 12);
  assert.ok(calls.every((c) => c.method === 'GET' && c.body === null));
});

test('malformed, duplicate, non-draft, unrelated and oversized replies never establish a draft', async (t) => {
  let next;
  const { api, calls } = await mock(t, (_req, res, key) => next(res, key));
  for (const patch of [
    { id: 0 },
    { id: -1 },
    { id: '108' },
    { id: 1.1 },
    { current_version: 0 },
    { current_version: null },
    { code: '' },
    { code: token },
    { code: 'http://station.invalid' },
    { code: '127.0.0.1' },
    { status: 'RUNNING' },
    { status: 'AVAILABLE' },
    { status: 'draft' },
    { duplicate: true },
  ]) {
    next = (res, key) => reply(res, 201, { ...success(key), data: { ...success(key).data, ...patch } });
    await ambiguous(api.create(request()));
  }
  for (next of [
    (res, key) => reply(res, 200, { ...success(key), success: false }),
    (res, key) => reply(res, 200, { ...success(key), duplicate: true }),
    (res) => reply(res, 201, success(randomUUID())),
    (res, key) => reply(res, 409, success(key)),
    (res, key) => reply(res, 202, success(key)),
    (res, key) => reply(res, 200, JSON.stringify(success(key)).replace('"id":108', '"id":109,"id":108')),
    (res, key) =>
      reply(
        res,
        200,
        JSON.stringify(success(key)).replace('"status":"DRAFT"', '"status":"DRAFT","status":"DRAFT"'),
      ),
    (res, key) =>
      reply(
        res,
        200,
        JSON.stringify(success(key)).replace('"success":true', '"success":false,"success":true'),
      ),
    (res) => reply(res, 200, '{bad JSON}'),
    (res) => reply(res, 200, 'x'.repeat(65537)),
    (res, key) => res.writeHead(200, { 'content-type': 'text/html' }).end(JSON.stringify(success(key))),
    (res, key) =>
      res.writeHead(307, { Location: '/should-never-be-followed' }).end(JSON.stringify(success(key))),
  ])
    await ambiguous(api.create(request()));
  assert.equal(calls.length, 26);
  assert.ok(calls.every((c) => c.method === 'POST' && c.path === path));
});

test('lost acknowledgements stay uncertain and can be reconciled later without a second write', async (t) => {
  const { api, calls, env } = await mock(
    t,
    (req, res, key) => {
      if (req.method === 'POST') req.socket.destroy();
      else reply(res, 200, success(key));
    },
    { SYNAPSE_STATION_SUBMIT_LOOKUP_PATH: undefined },
  );
  const value = request();
  await ambiguous(api.create(value));
  await ambiguous(api.create(value));
  const restored = createStationSubmitter({ env: { ...env, SYNAPSE_STATION_SUBMIT_LOOKUP_PATH: lookup } });
  assert.equal(api.identity, restored.identity);
  assert.deepEqual(await restored.lookup(value.key), result);
  assert.deepEqual(
    calls.map((x) => x.method),
    ['POST', 'GET'],
  );
});

test(
  'deadlines cover the entire reply, including stalled bodies, and concurrent attempts are not retried',
  { timeout: 4000 },
  async (t) => {
    let start;
    const sent = new Promise((resolve) => (start = resolve));
    const { api, calls } = await mock(
      t,
      (_req, res) => {
        res.writeHead(201, { 'content-type': 'application/json' });
        res.write('{"success":');
        start();
      },
      { SYNAPSE_STATION_SUBMIT_TIMEOUT_MS: '150' },
    );
    const value = request();
    const timeout = ambiguous(api.create(value));
    await sent;
    await ambiguous(api.create(value));
    await timeout;
    const ctrl = new AbortController();
    const pending = ambiguous(api.create(request(), ctrl.signal));
    ctrl.abort(Error(token));
    await pending;
    assert.equal(calls.length, 1);
  },
);

test('a mixed DNS response blocks transfer, while private DNS stays pinned and TLS verification remains enabled', async (t) => {
  const api = createStationSubmitter({ env: baseConfig });
  let addresses = ['10.0.0.5', '203.0.113.9'];
  const resolve = t.mock.method(dns, 'lookup', async () => addresses.map((address) => ({ address })));
  const transport = t.mock.method(https, 'request', () => {
    throw Error('upstream-header ' + token);
  });
  await ambiguous(api.create(request()));
  assert.equal(transport.mock.calls.length, 0);
  addresses = ['10.0.0.5'];
  await ambiguous(api.create(request()));
  assert.equal(resolve.mock.calls.length, 2);
  assert.equal(transport.mock.calls.length, 1);
  const options = transport.mock.calls[0].arguments[0];
  assert.equal(options.hostname, '10.0.0.5');
  assert.equal(options.servername, 'station.invalid');
  assert.equal(options.rejectUnauthorized, true);
  assert.equal(options.agent, false);
  assert.equal(options.method, 'POST');
});

test('only an explicitly enabled campaign may create an origin without a preceding experiment', async t=>{
 const {api,calls,env}=await mock(t,(_req,res,key)=>reply(res,201,success(key)),{SYNAPSE_STATION_CAMPAIGN_ENABLED:'1'});
 const origin={campaign_id:randomUUID(),branch_id:'B1'};
 const next=request({body:{...body,round:1,origin}});
 const ordinary=createStationSubmitter({env:{...env,SYNAPSE_STATION_CAMPAIGN_ENABLED:'0'}});
 assert.throws(()=>ordinary.validate(next));
 for(const delta of [{round:2},{origin:{...origin,experiment_id:1}},{origin:{...origin,branch_id:'A2'}},{origin:{...origin,campaign_id:'unknown'}}]){
   assert.throws(()=>api.validate(request({body:{...next.body,...delta}})));
 }
 assert.equal(calls.length,0);
 await api.create(next);
 assert.equal(calls.length,1);
 assert.equal(calls[0].body.contract,'synapse.accs.initial-draft.v1');
 assert.deepEqual(calls[0].body.draft.origin,origin);
 assert.equal(calls[0].body.status,'DRAFT');
});
