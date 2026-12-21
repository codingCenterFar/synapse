import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import accs, { accsConfigured } from './accs.mjs';

// All fields below are synthetic. The route is exercised entirely in memory.
const host = '127.0.0.1:5188';
const base = '/__synapse/accs';
const origin = 'https://accs.example.invalid';
const env = { SYNAPSE_ACCS_ORIGIN: origin, SYNAPSE_ACCS_TOKEN: 'fixture-token' };
const table = (data) => ({ success: true, total: data.length, data });
const json = (value, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json', 'set-cookie': 'fixture=not-public' },
  });
function send(path, opts = {}) {
  const calls = [];
  const transport = (...args) => {
    calls.push(args);
    return opts.fetchImpl ? opts.fetchImpl(...args) : Promise.resolve(json(opts.reply ?? table([])));
  };
  let handler;
  const plugin = accs({ env: opts.settings ?? env, fetchImpl: transport });
  const mount = opts.preview ? plugin.configurePreviewServer : plugin.configureServer;
  assert.equal(
    mount({
      trustedOrigin: opts.trustedOrigin,
      config: opts.root ? { root: opts.root } : undefined,
      middlewares: {
        use(fn) {
          handler = fn;
          return () => {};
        },
      },
    }),
    undefined,
  );
  const payload = opts.body ?? { nodes: [], edges: [] };
  const req = Object.assign(
    Readable.from([Buffer.from(typeof payload === 'string' ? payload : JSON.stringify(payload))]),
    {
      method: opts.method ?? 'GET',
      url: base + path,
      socket: { remoteAddress: opts.ip ?? '127.0.0.1' },
      headers: {
        host,
        origin: 'http://' + host,
        'content-type': 'application/json',
        'sec-fetch-site': 'same-origin',
        ...opts.headers,
      },
    },
  );
  const res = Object.assign(new EventEmitter(), {
    headers: {},
    setHeader(k, v) {
      this.headers[k] = v;
    },
    end(content) {
      this.data = content === undefined ? undefined : JSON.parse(content);
      this.writableEnded = true;
    },
  });
  return {
    res,
    calls,
    done: handler(req, res, () => {
      res.passed = true;
    }).then(() => res),
  };
}

const account = {
  permissions: ['TEST_ONLY'],
  email: 'demo@example.invalid',
  access_token: 'should-not-be-returned',
};
const platform = { id: 2, name: '演示平台', code: 'MODULE-2', color: '#000000' };
const category = { id: 8, name: '样例分类', code: 'CAT-8' };
const tag = { id: 3, key: 'review', namespace: 'experiment', label: '样例标签', color: '#cccccc' };
const line = {
  id: 7,
  name: '示例实验',
  code: 'EXP',
  status: 'draft',
  current_version: 3,
  category_id: 8,
  category,
  tags: [tag],
  module_nodes: [platform],
};
const gridNode = {
  id: 'a',
  type: 'operation',
  parentNode: 'group',
  moduleNodeId: 2,
  position: { x: 1, y: 2 },
  dimensions: { width: 75, height: 90 },
  data: {
    id: 34,
    code: 'OP',
    name: '样例步骤',
    category: 'mock',
    module_node: platform,
    preset: {
      id: 13,
      object_id: 42,
      content_type_id: 10,
      name: '预设',
      operation_code: 'OP',
      operation_type: 'example',
      platform: 'fixture',
      properties: [
        {
          properties: [
            {
              id: 1,
              key: 'object',
              name: '预设对象',
              required: true,
              category: 'OBJECT',
              meta_data: {
                model: 'fixture',
                schema: [
                  { key: 'name', name: '名称', category: 'STRING' },
                  { key: 'count', name: '计数', category: 'INTEGER', meta_data: { unit: '项', max: 10 } },
                  {
                    key: 'visible',
                    name: '显示',
                    category: 'BOOLEAN',
                    meta_data: { display_condition: { property: 'count', value: true } },
                  },
                  {
                    key: 'nested',
                    category: 'OBJECT',
                    meta_data: { schema: [{ key: 'code', category: 'STRING' }] },
                  },
                ],
              },
              value: { name: '内层对象', count: 0, visible: false, nested: { code: 'LOCAL' } },
            },
            {
              id: 2,
              key: 'choice',
              name: '选项',
              category: 'ENUM',
              required: false,
              value: 0,
              meta_data: { options: [{ label: '保留', value: 0 }] },
            },
            { id: 3, key: 'empty', name: '未填写', value: '', category: 'STRING' },
          ],
        },
      ],
    },
  },
};
const edge = {
  id: 'link',
  source: 'a',
  target: 'b',
  type: 'default',
  label: '',
  data: { sourceType: 'in', targetType: 'out' },
};
const nodeB = { id: 'b', type: 'end', data: { name: '终点' } };
const detail = { ...line, nodes: [gridNode, nodeB], edges: [edge] };

test('no configured service or network access by default, including read-only discovery', async () => {
  for (const settings of [
    {},
    { SYNAPSE_ACCS_ORIGIN: origin },
    { ...env, SYNAPSE_ACCS_ORIGIN: 'file:///etc/' },
    { ...env, SYNAPSE_ACCS_ORIGIN: origin + '/path' },
    { ...env, SYNAPSE_ACCS_ORIGIN: origin + '?q=1' },
    { ...env, SYNAPSE_ACCS_ORIGIN: 'https://user:pass@accs.example.invalid' },
    { ...env, SYNAPSE_ACCS_AUTH_SCHEME: 'Other' },
    { ...env, SYNAPSE_ACCS_TOKEN: 'first\r\nX-Other: value' },
  ]) {
    assert.equal(accsConfigured(settings), false);
    const discovery = send('', { settings });
    assert.deepEqual((await discovery.done).data, { configured: false });
    assert.equal(discovery.calls.length, 0);
    const modules = send('/modules', { settings });
    assert.equal((await modules.done).statusCode, 503);
    assert.equal(modules.calls.length, 0);
  }
  const discovery = send('');
  assert.deepEqual((await discovery.done).data, { configured: true });
  assert.equal(discovery.calls.length, 0);
});

test('restricts methods, origins and query/path shapes before the injected transport is called', async () => {
  for (const [path, opts, code] of [
    ['/modules', { method: 'POST' }, 405],
    ['', { method: 'POST' }, 405],
    ['/validate', {}, 405],
    ['/experiments/7', { method: 'PATCH' }, 405],
    ['/experiments/7', { method: 'DELETE' }, 405],
    ['/experiments/7/start', {}, 404],
    ['/modules?url=https://example.invalid', {}, 400],
    ['/categories?save=true', {}, 400],
    ['/experiments?current=1&current=2', {}, 400],
    ['/experiments?current=0', {}, 400],
    ['/experiments?pageSize=101', {}, 400],
    ['/experiments?o=id', {}, 400],
    ['/experiments/../8', {}, 404],
    ['/experiments/%2F', {}, 404],
    ['/experiments/7?experiment_id=8', {}, 400],
    ['/experiments/7/steps', { method: 'POST' }, 405],
    ['/tags?namespace=other', {}, 400],
    ['/modules', { headers: { origin: 'https://other.invalid' } }, 403],
    ['/modules', { ip: '10.0.0.2' }, 403],
    ['/tags', { headers: { 'sec-fetch-site': 'cross-site' } }, 403],
    ['/validate', { method: 'POST', headers: { origin: undefined } }, 403],
    ['/validate', { method: 'POST', headers: { 'content-type': 'text/html' } }, 415],
    ['/validate', { method: 'POST', body: 'x'.repeat(2 * 1024 * 1024 + 1) }, 413],
    ['/validate', { method: 'POST', body: { nodes: [null], edges: [] } }, 400],
    ['/validate', { method: 'POST', body: { nodes: [], edges: Array(1501).fill({}) } }, 400],
    ['/validate', { method: 'POST', body: '{' }, 400],
  ]) {
    const req = send(path, opts);
    assert.equal((await req.done).statusCode, code, path);
    assert.equal(req.calls.length, 0, path);
  }
  assert.equal((await send('-other').done).passed, true);
});

test('fixed read paths send server-owned headers only and project minimal catalog fields', async () => {
  for (const [path, endpoint, item] of [
    ['/modules', '/base-api/experiment/module_node/', platform],
    ['/categories', '/base-api/experiment/experiment_template_category/', category],
    ['/tags', '/base-api/misc/tag/?namespace=experiment', tag],
  ]) {
    const req = send(path, {
      preview: true,
      headers: { cookie: 'browser=sample', authorization: 'client value' },
      reply: table([{ ...item, created_by: account, unknown: 'private', description: 'hidden' }]),
    });
    const res = await req.done;
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.data, table([item]));
    assert.equal(res.headers['Cache-Control'], 'no-store');
    assert.equal(res.headers['set-cookie'], undefined);
    assert.equal(req.calls.length, 1);
    const [[url, init]] = req.calls;
    assert.equal(url, origin + endpoint);
    assert.equal(init.method, 'GET');
    assert.equal(init.body, undefined);
    assert.equal(init.credentials, 'omit');
    assert.equal(init.redirect, 'error');
    assert.deepEqual(init.headers, {
      Accept: 'application/json',
      Authorization: 'Bearer ' + env.SYNAPSE_ACCS_TOKEN,
    });
  }
});

test('Token authorization and anonymous mode must be explicitly configured', async () => {
  const trustedOrigin = 'https://workspace.example.invalid';
  const req = send('/tags', {
    trustedOrigin,
    headers: { host: 'workspace.example.invalid', origin: trustedOrigin },
    settings: { ...env, SYNAPSE_ACCS_AUTH_SCHEME: 'Token' },
  });
  assert.equal((await req.done).statusCode, 200);
  assert.equal(req.calls[0][1].headers.Authorization, 'Token ' + env.SYNAPSE_ACCS_TOKEN);
  const open = send('/modules', {
    settings: { SYNAPSE_ACCS_ORIGIN: origin + '/', SYNAPSE_ACCS_ALLOW_ANONYMOUS: '1' },
  });
  assert.equal((await open.done).statusCode, 200);
  assert.equal(open.calls[0][1].headers.Authorization, undefined);
});

test('experiment listing uses fixed descending id order and strips user, policy, URL and credential fields', async () => {
  const unsafe = {
    ...line,
    created_by: account,
    updated_by_id: 4,
    executed_by: account,
    notes: 'not-public',
    token: 'private',
    description: 'see https://invalid.example',
    created_by_id: 111,
    permissions: ['internal'],
    tags: [{ ...tag, created_by: account }],
    category: { ...category, account },
    module_nodes: [{ ...platform, owner: account }],
  };
  for (const [path, page] of [
    ['/experiments', 'current=1&pageSize=10'],
    ['/experiments?pageSize=5&current=2', 'current=2&pageSize=5'],
  ]) {
    const req = send(path, { reply: { success: true, total: 10, data: [unsafe] } });
    const res = await req.done;
    assert.equal(req.calls[0][0], origin + '/base-api/experiment/experiment/?o=-id&' + page);
    assert.deepEqual(res.data, { success: true, total: 10, data: [{ ...line, description: '' }] });
  }
});

test('detail and traversal retain nested OBJECT and false/zero field values without stale or unlisted properties', async () => {
  const unsafe = structuredClone(detail);
  const first = unsafe.nodes[0];
  first.events = { write: 'remove' };
  first.data.module_node.created_by_id = 93;
  first.data.created_by = account;
  first.data.preset.accessToken = 'private';
  const obj = first.data.preset.properties[0].properties[0];
  obj.meta_data.schema.push({ key: 'password', category: 'STRING' });
  Object.assign(obj.value, { injected: 'private', password: 'secret' });
  obj.value.nested.owner = account;
  unsafe.edges[0].sourceNode = { stale: true };
  unsafe.edges[0].targetNode = { stale: true };
  const request = send('/experiments/7', { reply: unsafe });
  assert.deepEqual((await request.done).data, detail);
  assert.equal(request.calls[0][0], origin + '/base-api/experiment/experiment/7/');
  const traversal = send('/experiments/7/steps', { reply: { data: [first], account } });
  assert.deepEqual((await traversal.done).data, { data: [gridNode] });
  assert.equal(
    traversal.calls[0][0],
    origin + '/base-api/experiment/experiment/step_traverse/?experiment_id=7',
  );
  assert.equal((await send('/experiments/8', { reply: unsafe }).done).statusCode, 502);
});

test('file and status responses never reveal records, links or user details', async () => {
  for (const [resource, path] of [
    ['files', 'experiment_file'],
    ['status', 'latest_step_status'],
  ]) {
    const request = send('/experiments/7/' + resource, {
      reply: { total: 24, data: [account], file: 'https://other.invalid' },
    });
    assert.deepEqual((await request.done).data, { total: 24 });
    assert.equal(request.calls[0][0], origin + '/base-api/experiment/' + path + '/?experiment_id=7');
  }
});

test('only the graph goes to the read-only validation endpoint; embedded edge nodes reflect current edits', async () => {
  const body = {
    ...detail,
    edges: [{ ...edge, sourceNode: { stale: true }, targetNode: { stale: true } }],
    url: 'https://other.invalid',
    user: account,
  };
  for (const valid of [true, false]) {
    const request = send('/validate', {
      method: 'POST',
      body,
      reply: { valid, message: valid ? '流程有效' : '流程需核对', account },
    });
    assert.deepEqual((await request.done).data, { valid, message: valid ? '流程有效' : '流程需核对' });
    const [[url, init]] = request.calls;
    assert.equal(url, origin + '/base-api/experiment/experiment_template/validation/');
    assert.equal(init.method, 'POST');
    assert.deepEqual(JSON.parse(init.body), {
      nodes: detail.nodes,
      edges: [{ ...edge, sourceNode: gridNode, targetNode: nodeB }],
    });
  }
});

test('downstream errors, redirects, invalid payloads and reflected secrets cannot cross the relay', async () => {
  for (const [fetchImpl, code] of [
    [() => json({ message: env.SYNAPSE_ACCS_TOKEN }, 401), 401],
    [() => json(account, 403), 403],
    [() => json(account, 429), 429],
    [() => new Response(null, { status: 302, headers: { location: 'https://other.invalid' } }), 502],
    [() => new Response('<html>upstream details</html>'), 502],
    [
      () =>
        new Response('{}', { headers: { 'content-type': 'application/json', 'content-length': '10000000' } }),
      502,
    ],
    [() => json(table([{ ...platform, name: 'Token ' + env.SYNAPSE_ACCS_TOKEN }])), 502],
    [() => json({ success: false, total: 0, data: [] }), 502],
    [
      () => {
        throw new Error(env.SYNAPSE_ACCS_TOKEN);
      },
      502,
    ],
  ]) {
    const response = await send('/modules', { fetchImpl }).done;
    assert.equal(response.statusCode, code);
    assert.doesNotMatch(JSON.stringify(response.data), /fixture-token|upstream details|other.invalid/);
  }
});

test('timeout and browser disconnect abort the upstream request', async () => {
  const pending = (_url, { signal }) =>
    new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  const timeout = send('/modules', {
    settings: { ...env, SYNAPSE_ACCS_TIMEOUT_MS: '10' },
    fetchImpl: pending,
  });
  assert.equal((await timeout.done).statusCode, 504);
  const closing = send('/experiments/7', { fetchImpl: pending });
  closing.res.destroyed = true;
  closing.res.emit('close');
  await closing.done;
  assert.equal(closing.calls[0][1].signal.aborted, true);
  assert.equal(closing.res.writableEnded, undefined);
});

const preview = '/local-preview';
const previewHeader = { 'x-synapse-preview': '1' };
const previewConfig = { experimentId: 7, operation: 1, split: true, theme: 'dark', autoPorts: [5188] };
async function temporaryPreview(t) {
  const root = await mkdtemp(join(tmpdir(), 'synapse-preview-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const offline = join(root, 'offline');
  await mkdir(offline);
  const save = (name, data) => writeFile(join(offline, name), JSON.stringify(data));
  const request = async (query = '', options = {}) => {
    const req = send(preview + query, {
      root,
      settings: {},
      ...options,
      headers: { ...previewHeader, ...options.headers },
    });
    const response = await req.done;
    assert.equal(req.calls.length, 0);
    assert.equal(response.headers['Cache-Control'], 'no-store');
    return response;
  };
  return { root, offline, request, save };
}

test('local preview is inert without its private files or an allowed automatic port', async (t) => {
  const { request, save } = await temporaryPreview(t);
  assert.equal((await request()).statusCode, 204);
  assert.equal((await request('?id=7')).data, undefined);
  await save('lab-preview.json', previewConfig);
  assert.equal((await request()).statusCode, 204);
  await save('ACCS-7.json', { ...detail, created_by: account, token: 'not-public' });
  const automatic = await request();
  assert.equal(automatic.statusCode, 200);
  assert.deepEqual(automatic.data, { detail, operation: 1, split: true, theme: 'dark', autoOpen: true });
  await save('lab-preview.json', { ...previewConfig, theme: 'light', split: false, autoPorts: [5175] });
  assert.equal((await request()).statusCode, 204);
  const explicit = await request('?id=7', { settings: env, preview: true });
  assert.deepEqual(explicit.data, { detail, operation: 1, split: false, theme: 'light', autoOpen: false });
  assert.equal(
    (await request('', { headers: { host: '127.0.0.1:5175', origin: undefined } })).data.autoOpen,
    true,
  );
});

test('local preview refuses cross-site, proxy, non-loopback, missing header and arbitrary path requests', async (t) => {
  const { request, save } = await temporaryPreview(t);
  await save('lab-preview.json', previewConfig);
  await save('ACCS-7.json', detail);
  await save('ACCS-8.json', { ...detail, id: 8 });
  for (const headers of [
    { 'x-synapse-preview': undefined },
    { 'x-synapse-preview': 'true' },
    { 'sec-fetch-site': undefined },
    { 'sec-fetch-site': 'none' },
    { 'sec-fetch-site': 'same-site' },
    { host: 'untrusted.invalid', origin: undefined },
    { origin: 'https://other.invalid' },
  ])
    assert.equal((await request('', { headers })).statusCode, 403);
  assert.equal((await request('', { ip: '10.0.0.9' })).statusCode, 403);
  assert.equal((await request('', { method: 'POST' })).statusCode, 405);
  assert.equal(
    (
      await request('', {
        trustedOrigin: 'https://127.0.0.1:5188',
        headers: { origin: 'https://127.0.0.1:5188' },
      })
    ).statusCode,
    403,
  );
  for (const q of [
    '?id=8',
    '?id=07',
    '?id=7&id=8',
    '?id=7&file=other',
    '?file=ACCS-7.json',
    '?id=../7',
    '?id=%2f7',
    '?id=7/../8',
  ])
    assert.equal((await request(q)).statusCode, 404);
  await save('ACCS-7.json', { ...detail, id: 8 });
  assert.equal((await request('?id=7')).statusCode, 404);
  await save('lab-preview.json', { ...previewConfig, experimentId: '../other' });
  assert.equal((await request()).statusCode, 404);
});

test('local preview forbids links to a config, a detail or an entire preview directory', async (t) => {
  const { root, offline, save, request } = await temporaryPreview(t);
  const outside = join(root, 'elsewhere');
  await mkdir(outside);
  await writeFile(join(outside, 'config.json'), JSON.stringify(previewConfig));
  await writeFile(join(outside, 'detail.json'), JSON.stringify(detail));
  const cfg = join(offline, 'lab-preview.json');
  try {
    await symlink(join(outside, 'config.json'), cfg);
  } catch (e) {
    if (e.code === 'EPERM' && process.platform === 'win32') {
      t.skip('Windows test user cannot create symlinks');
      return;
    }
    throw e;
  }
  assert.equal((await request()).statusCode, 404);
  await rm(cfg);
  await save('lab-preview.json', previewConfig);
  await symlink(join(outside, 'detail.json'), join(offline, 'ACCS-7.json'));
  assert.equal((await request('?id=7')).statusCode, 404);
  await rm(offline, { recursive: true, force: true });
  await symlink(outside, offline, 'dir');
  assert.equal((await request()).statusCode, 404);
});

const monitorPath = '/experiments/7/monitor';
const mapped = {
  ...env,
  SYNAPSE_ACCS_RESULT_PATH: '/base-api/experiment/reports/?experiment_id={id}',
  SYNAPSE_ACCS_FORECAST_FIELDS: '{}',
};
const complete = {
  ...detail,
  code: 'EXP-7',
  current_version: 3,
  template_version: 5,
  batch_id: 81,
  status: 'COMPLETED',
  executed_at: '2024-07-20 12:00:00',
  completed_at: '2024-07-20 13:00:00',
  updated_at: '2024-07-20 13:10:00',
  forecasts: [
    {
      metric: 'yield',
      unit: '%',
      value: 81,
      tolerance: 4,
      forecast_at: '2024-07-20 11:55:00',
      source: 'PLAN-7',
      account,
    },
  ],
  distribute_data: { purity: 77, secret: 'not a measurement' },
  created_by: account,
};
const measurement = {
  id: 'observation-1',
  update_id: 'update-a',
  experiment_id: 7,
  experiment_code: 'EXP-7',
  current_version: 3,
  batch_id: 81,
  metric: 'yield',
  unit: '%',
  value: 0,
  observed_at: '2024-07-20T04:25:00Z',
  updated_at: '2024-07-20T04:35:00Z',
  account,
  recipe: 'do-not-project',
  file_url: 'https://sensitive.invalid/lab-reports',
};
const stage = { id: 'step-one', name: '复核记录', code: 'CHECK', status: 'COMPLETED', account };
function checkMonitor({
  data = complete,
  states = table([stage]),
  reports = table([measurement]),
  settings = mapped,
} = {}) {
  const call = send(monitorPath, {
    settings,
    fetchImpl: async (url) => {
      const response = url.includes('latest_step_status')
        ? states
        : url.endsWith('/experiment/experiment/7/')
          ? data
          : reports;
      return response instanceof Response ? response : json(response);
    },
  });
  return call.done.then(({ data, statusCode }) => ({ data, statusCode, calls: call.calls }));
}

test('monitor projects only read-only metadata, checks current version and converts local ACCS time without relying on the host timezone', async () => {
  const { data, statusCode, calls } = await checkMonitor();
  assert.equal(statusCode, 200);
  assert.deepEqual(
    calls.map(([url]) => url),
    [
      origin + '/base-api/experiment/experiment/7/',
      origin + '/base-api/experiment/latest_step_status/?experiment_id=7',
      origin + '/base-api/experiment/reports/?experiment_id=7',
    ],
  );
  assert.deepEqual(data, {
    experimentId: 7,
    code: 'EXP-7',
    batchId: '81',
    version: 3,
    terminal: true,
    status: 'COMPLETED',
    completedAt: Date.parse('2024-07-20T05:00:00Z'),
    updatedAt: Date.parse('2024-07-20T05:10:00Z'),
    stepTotal: 1,
    steps: [{ id: 'step-one', name: '复核记录', code: 'CHECK', status: 'COMPLETED' }],
    forecasts: [
      {
        metric: 'yield',
        unit: '%',
        value: 81,
        tolerance: 4,
        forecastAt: Date.parse('2024-07-20T03:55:00Z'),
        source: 'PLAN-7',
      },
    ],
    resultState: 'ready',
    results: [
      {
        recordId: 'observation-1',
        updateId: 'update-a',
        metric: 'yield',
        unit: '%',
        value: 0,
        observedAt: Date.parse(measurement.observed_at),
        updatedAt: Date.parse(measurement.updated_at),
      },
    ],
  });
  for (const [, init] of calls) {
    assert.equal(init.method, 'GET');
    assert.equal(init.redirect, 'error');
    assert.equal(init.credentials, 'omit');
    assert.equal(init.body, undefined);
    assert.deepEqual(init.headers, {
      Accept: 'application/json',
      Authorization: 'Bearer ' + env.SYNAPSE_ACCS_TOKEN,
    });
  }
  const alternate = await checkMonitor({ settings: { ...mapped, SYNAPSE_ACCS_UTC_OFFSET: '+09:00' } });
  assert.equal(alternate.data.completedAt, Date.parse('2024-07-20T04:00:00Z'));
  assert.equal(alternate.data.results[0].observedAt, data.results[0].observedAt);
});

test('monitor keeps scheduling, blocked states and unavailable readings separate without inventing results or forecasts', async () => {
  for (const status of ['DRAFT', 'AVAILABLE', 'SCHEDULING', 'RUNNING', 'FAILED', 'CANCELLED', 'not-known']) {
    const r = await checkMonitor({
      data: { ...complete, status, completed_at: null, batch_id: null, forecasts: [] },
      states: table([]),
    });
    assert.equal(r.calls.length, 2);
    assert.equal(r.data.terminal, false);
    assert.equal(
      r.data.resultState,
      ['FAILED', 'CANCELLED', 'not-known'].includes(status) ? 'mismatch' : 'pending',
    );
    assert.equal(r.data.stepTotal, 0);
    assert.deepEqual(r.data.results, []);
    assert.deepEqual(r.data.forecasts, []);
  }
  const live = await checkMonitor({
    data: { ...complete, status: 'RUNNING', completed_at: null },
    states: table([{ ...stage, status: 'RUNNING' }]),
  });
  assert.equal(live.data.forecasts.length, 1);
  assert.equal(live.data.results.length, 0);
  const unconfigured = await checkMonitor({ settings: env });
  assert.equal(unconfigured.calls.length, 2);
  assert.equal(unconfigured.data.resultState, 'unconfigured');
  assert.equal(unconfigured.data.terminal, true);
  assert.equal(unconfigured.data.forecasts.length, 0);
  assert.equal((await checkMonitor({ reports: table([]) })).data.resultState, 'empty');
  const blocked = await checkMonitor({ states: table([{ ...stage, status: 'RUNNING' }]) });
  assert.equal(blocked.data.resultState, 'mismatch');
  assert.equal(blocked.calls.length, 2);
  const unknownSteps = await checkMonitor({ states: json(account, 503) });
  assert.equal(unknownSteps.data.stepTotal, null);
  assert.equal(unknownSteps.data.resultState, 'unavailable');
  assert.equal(unknownSteps.calls.length, 2);
  for (const reports of [
    json(account, 401),
    json(account, 429),
    json(account, 500),
    new Response('', { status: 302, headers: { location: 'https://outside.invalid' } }),
    new Response('login page'),
  ]) {
    const r = await checkMonitor({ reports });
    assert.equal(r.statusCode, 200);
    assert.equal(r.data.status, 'COMPLETED');
    assert.equal(r.data.resultState, 'unavailable');
    assert.deepEqual(r.data.results, []);
    assert.doesNotMatch(JSON.stringify(r.data), /login page|outside|access_token/);
  }
});

test('only a complete matching batch can publish measurements, with no partial results on a wrong or missing field', async () => {
  for (const patch of [
    { code: null },
    { batch_id: null },
    { current_version: null },
    { current_version: 0 },
    { completed_at: '2024-02-30 12:00:00' },
    { completed_at: null },
    { executed_at: '2024-07-21 12:00:00' },
    { batch_id: env.SYNAPSE_ACCS_TOKEN },
  ]) {
    const r = await checkMonitor({ data: { ...complete, ...patch } });
    assert.equal(r.data.resultState, 'mismatch');
    assert.equal(r.calls.length, 2);
  }
  for (const patch of [
    { experiment_id: 8 },
    { experiment_code: 'EXP-8' },
    { current_version: 5 },
    { batch_id: '82' },
    { experiment_code: null },
    { metric: 'result' },
    { unit: 'min' },
    { value: null },
    { value: '89.4' },
    { value: 101 },
    { id: null },
    { id: env.SYNAPSE_ACCS_TOKEN },
    { update_id: '' },
    { status: 'DRAFT' },
    { is_prediction: true },
    { is_deleted: true },
    { observed_at: null },
    { observed_at: '2024-07-20T03:59:59Z' },
    { observed_at: '2024-07-20T04:45:00Z' },
    { updated_at: '2099-01-01 00:00:00' },
    { updated_at: '2024-07-20T04:24:59Z' },
    { updated_at: null },
  ]) {
    const reports = table([measurement, { ...measurement, id: 'additional-record', ...patch }]);
    const { data } = await checkMonitor({ reports });
    assert.equal(data.resultState, 'mismatch', JSON.stringify(Object.keys(patch)));
    assert.deepEqual(data.results, []);
  }
  for (const reports of [
    table([measurement, measurement]),
    { ...table([measurement]), total: 2 },
    table([
      measurement,
      { ...measurement, metric: 'purity', update_id: 'next', updated_at: '2024-07-20T05:11:00Z' },
    ]),
  ]) {
    assert.equal((await checkMonitor({ reports })).data.resultState, 'mismatch');
  }
  const correction = { ...measurement, update_id: 'update-b', value: 91, updated_at: '2024-07-21T14:00:00Z' };
  const r = await checkMonitor({ reports: table([measurement, correction]) });
  assert.deepEqual(
    r.data.results.map((item) => [item.updateId, item.value]),
    [
      ['update-b', 91],
      ['update-a', 0],
    ],
  );
  assert.equal((await checkMonitor({ data: { ...complete, id: 8 } })).statusCode, 502);
});

test('configured nested fields support an early forecast only, and censor unsafe or ambiguous plans', async () => {
  const settings = {
    ...mapped,
    SYNAPSE_ACCS_COMPLETED_STATUSES: 'DONE,FINISHED',
    SYNAPSE_ACCS_RESULT_PATH: '/base-api/experiment/{id}/quality/',
    SYNAPSE_ACCS_RESULT_FIELDS: JSON.stringify({
      rows: 'measurements.items',
      value: 'sample.value',
      unit: 'sample.unit',
      source: 'prior.plan_id',
      forecastValue: 'prior.value',
      tolerance: 'prior.error_limit',
      forecastAt: 'prior.date',
    }),
    SYNAPSE_ACCS_FORECAST_FIELDS: JSON.stringify({ rows: 'plans.data' }),
  };
  const prior = { value: 83, error_limit: 6, date: '2024-07-20T04:10:00Z', plan_id: 'EARLY-7' };
  const input = { ...measurement, unit: null, value: 0, sample: { value: 87, unit: '%' }, prior };
  const mappedRead = (previous, predictions = []) =>
    checkMonitor({
      settings,
      data: { ...complete, status: 'FINISHED', plans: { data: predictions } },
      reports: { measurements: { items: [{ ...input, prior: previous }] } },
    });
  const r = await mappedRead(prior);
  assert.equal(r.calls.at(-1)[0], origin + '/base-api/experiment/7/quality/');
  assert.equal(r.data.results[0].value, 87);
  assert.equal(r.data.forecasts[0].value, 83);
  for (const patch of [
    { date: measurement.observed_at },
    { date: null },
    { date: '2024-07-20T04:43:00Z' },
    { error_limit: null },
    { error_limit: -1 },
    { value: null },
    { plan_id: 'http://else.invalid' },
    { plan_id: env.SYNAPSE_ACCS_TOKEN },
  ]) {
    const result = await mappedRead({ ...prior, ...patch });
    assert.equal(result.data.results.length, 1);
    assert.deepEqual(result.data.forecasts, []);
  }
  assert.deepEqual((await mappedRead(prior, complete.forecasts)).data.forecasts, []);
  assert.equal((await mappedRead(undefined, complete.forecasts)).data.forecasts[0].source, 'PLAN-7');
});

test('monitor rejects open-proxy configuration, writes and reflected credentials without forwarding any caller secrets', async () => {
  for (const [opts, code] of [
    [{ method: 'POST' }, 405],
    [{ method: 'PATCH' }, 405],
    [{ ip: '10.0.0.1' }, 403],
    [{ headers: { origin: 'https://bad.invalid' } }, 403],
  ]) {
    const r = send(monitorPath, opts);
    assert.equal((await r.done).statusCode, code);
    assert.equal(r.calls.length, 0);
  }
  for (const path of [
    monitorPath + '?id=8',
    monitorPath + '?redirect=foo',
    '/experiments/abc/monitor',
    '/experiments/7/monitor/start',
  ]) {
    const r = send(path);
    assert.ok([400, 404].includes((await r.done).statusCode));
    assert.equal(r.calls.length, 0);
  }
  for (const path of [
    '//other.invalid/{id}',
    'https://outside.invalid/{id}',
    '/base-api/../{id}',
    '/base-api/report/?id={id}&key=secret',
    '/base-api/report/%2e%2e/{id}',
    '/base-api/secret/{id}/#next',
    '/base-api/experiment/execute/{id}/',
    '/base-api/{id}/again/{id}',
    '/base-api/account/?token={id}',
  ]) {
    const r = await checkMonitor({ settings: { ...mapped, SYNAPSE_ACCS_RESULT_PATH: path } });
    assert.equal(r.calls.length, 2);
    assert.equal(r.data.resultState, 'invalid-config');
  }
  for (const override of [
    { SYNAPSE_ACCS_RESULT_FIELDS: 'bad json' },
    { SYNAPSE_ACCS_RESULT_FIELDS: '{"value":"user.account"}' },
    { SYNAPSE_ACCS_RESULT_FIELDS: '{"source":"__proto__.user"}' },
    { SYNAPSE_ACCS_RESULT_FIELDS: '{"recordId":"id","value":"id"}' },
    { SYNAPSE_ACCS_RESULT_FIELDS: '{"url":"https://outside.invalid"}' },
    { SYNAPSE_ACCS_COMPLETED_STATUSES: 'DRAFT' },
    { SYNAPSE_ACCS_UTC_OFFSET: '+14:30' },
  ]) {
    const r = await checkMonitor({ settings: { ...mapped, ...override } });
    assert.equal(r.calls.length, 2);
    assert.equal(r.data.resultState, 'invalid-config');
  }
  const safe = await checkMonitor({
    states: table([
      stage,
      { ...stage, id: 'other', name: 'Bearer ' + env.SYNAPSE_ACCS_TOKEN },
      { ...stage, id: 'extra', status: 'not-approved' },
    ]),
  });
  assert.equal(safe.data.stepTotal, 3);
  assert.deepEqual(safe.data.steps, [
    { id: 'step-one', name: '复核记录', code: 'CHECK', status: 'COMPLETED' },
  ]);
  assert.doesNotMatch(
    JSON.stringify(safe.data),
    /fixture-token|permissions|do-not-project|sensitive.invalid|secret|email/,
  );
});

test('real loopback monitor reads the fixed status endpoints, preserves auth isolation and ignores redirects and stale batches', async (t) => {
  async function listen(handler) {
    const service = createServer(handler);
    service.listen(0, '127.0.0.1');
    await once(service, 'listening');
    t.after(async () => {
      const closed = once(service, 'close');
      service.close();
      service.closeAllConnections();
      await closed;
    });
    return 'http://127.0.0.1:' + service.address().port;
  }
  const calls = [];
  let scenario = 'running';
  const upstream = await listen((req, res) => {
    calls.push({
      path: req.url,
      method: req.method,
      authorized: req.headers.authorization === 'Token ' + env.SYNAPSE_ACCS_TOKEN,
      isolated: !req.headers.cookie && !req.headers['x-synapse-session'] && !req.headers['x-forwarded-host'],
    });
    const reply = (payload, code = 200) =>
      res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(payload));
    if (req.url === '/base-api/experiment/experiment/7/') {
      if (scenario === 'forbidden') return reply({ message: env.SYNAPSE_ACCS_TOKEN }, 403);
      return reply(
        scenario === 'running' ? { ...complete, status: 'RUNNING', completed_at: null } : complete,
      );
    }
    if (req.url === '/base-api/experiment/latest_step_status/?experiment_id=7') return reply(table([stage]));
    if (req.url !== '/base-api/experiment/reports/?experiment_id=7') return reply({}, 404);
    if (scenario === 'redirect') return res.writeHead(302, { Location: upstream + '/not-allowed' }).end();
    if (scenario === 'mismatch') return reply(table([{ ...measurement, batch_id: 82 }]));
    if (scenario === 'correction')
      return reply(
        table([{ ...measurement, update_id: 'update-b', updated_at: '2024-07-20T05:15:00Z', value: 80 }]),
      );
    if (scenario === 'empty') return reply(table([]));
    return reply(table([measurement]));
  });
  let handle;
  const proxy = await listen((req, res) => handle(req, res, () => res.writeHead(404).end()));
  accs({
    env: { ...mapped, SYNAPSE_ACCS_ORIGIN: upstream, SYNAPSE_ACCS_AUTH_SCHEME: 'Token' },
  }).configureServer({
    middlewares: {
      use(fn) {
        handle = fn;
      },
    },
  });
  async function poll(mode) {
    scenario = mode;
    const response = await fetch(proxy + base + monitorPath, {
      headers: {
        Origin: proxy,
        Authorization: 'Bearer user-test',
        Cookie: 'not-forwarded=yes',
        'x-synapse-session': 'not-forwarded',
        'x-forwarded-host': 'invalid.invalid',
      },
    });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const raw = await response.text();
    assert.doesNotMatch(
      raw,
      /fixture-token|not-forwarded|invalid.invalid|user-test|127\.0\.0\.1|permissions/,
    );
    return { ...JSON.parse(raw), httpCode: response.status };
  }
  assert.equal((await poll('running')).resultState, 'pending');
  assert.equal(calls.length, 2);
  assert.equal((await poll('empty')).resultState, 'empty');
  assert.equal((await poll('redirect')).resultState, 'unavailable');
  assert.equal((await poll('mismatch')).resultState, 'mismatch');
  assert.equal((await poll('complete')).results[0].value, 0);
  assert.equal((await poll('correction')).results[0].updateId, 'update-b');
  assert.equal((await poll('forbidden')).httpCode, 403);
  assert.equal(calls.length, 18);
  assert.ok(
    calls.every((c) => c.authorized && c.isolated && c.method === 'GET' && !c.path.includes('not-allowed')),
  );
});
