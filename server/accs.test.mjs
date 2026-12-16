import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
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
  assert.equal(traversal.calls[0][0], origin + '/base-api/experiment/experiment/step_traverse/?experiment_id=7');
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
    [() => new Response('{}', { headers: { 'content-type': 'application/json', 'content-length': '10000000' } }), 502],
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
  assert.equal((await request('', { headers: { host: '127.0.0.1:5175', origin: undefined } })).data.autoOpen, true);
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
    (await request('', { trustedOrigin: 'https://127.0.0.1:5188', headers: { origin: 'https://127.0.0.1:5188' } }))
      .statusCode,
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
