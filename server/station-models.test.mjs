import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import dns from 'node:dns/promises';
import { once } from 'node:events';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { localModelReady } from './assistant.mjs';
import { createStationModels } from './station-models.mjs';

const item = {
  phase: 'retrospect',
  question: '请核对本次记录偏差，选择下一轮评审方向。',
  summary: '实测 59%，事前预测 85%，容差 5 个百分点。两步中仅一步有结构匹配的出处。',
  choices: [
    { id: 'Evidence', label: '核查原始来源' },
    { id: 'Steps', label: '复查步骤数' },
  ],
};
const signal = new AbortController().signal;
const model = 'intranet/shared-name';
const record = (n, baseUrl) => ({
  id: 'S' + n,
  provider: 'compatible',
  model,
  baseUrl,
  skills: [n === 1 ? 'literature' : 'review'],
  apiKeyEnv: 'SYNAPSE_STATION_KEY_' + n,
});
function setup(t, entries, extra = {}) {
  const env = { SYNAPSE_STATION_MODELS: JSON.stringify(entries), ...extra };
  const pool = createStationModels({ env });
  t.after(() => pool.close());
  return pool;
}
function wait() {
  let release;
  const promise = new Promise((resolve) => (release = resolve));
  return { promise, release };
}
async function fixtures(t) {
  const channels = [];
  for (const n of [1, 2]) {
    const secret = randomUUID(),
      visits = [],
      blocks = [];
    const server = createServer(async (req, res) => {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const request = JSON.parse(raw);
      const content = JSON.parse(request.messages[1].content);
      visits.push({
        path: req.url,
        model: request.model,
        question: content.研究目标,
        summary: content.研究摘要,
        options: content.证据菜单,
        safe:
          req.method === 'POST' &&
          req.headers.authorization === 'Bearer ' + secret &&
          !raw.includes(secret) &&
          !req.headers.cookie &&
          !Object.keys(req.headers).some((k) => k.startsWith('x-synapse-')) &&
          request.messages.length === 2 &&
          request.messages[0].content.includes('实测') &&
          !request.stream,
      });
      const blocked = blocks.shift();
      if (blocked) {
        blocked.started.release();
        await blocked.response.promise;
      }
      const answer = { choice: n === 1 ? 'Evidence' : 'Steps', text: '请复核原始记录。' };
      if (content.研究目标 === '超出范围') answer.choice = 'PickA';
      if (content.研究目标 === '夸大证据') answer.text = '该路线实验成功。';
      if (content.研究目标 === '回显密钥') answer.text = secret;
      if (content.研究目标 === '上游错误') {
        res.writeHead(403, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ error: secret, url: 'http://internal.invalid/hidden' }));
      }
      if (!res.destroyed)
        res.writeHead(200, { 'content-type': 'application/json' }).end(
          JSON.stringify({
            choices: [
              {
                message: { content: JSON.stringify(answer), reasoning_content: secret },
                finish_reason: 'stop',
              },
            ],
          }),
        );
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const base = 'http://127.0.0.1:' + server.address().port + '/tenant/v1';
    channels.push({
      base,
      secret,
      visits,
      entry: record(n, base),
      block() {
        const block = { started: wait(), response: wait() };
        blocks.push(block);
        return block;
      },
    });
    t.after(async () => {
      const closed = once(server, 'close');
      server.close();
      server.closeAllConnections();
      await closed;
    });
  }
  const entries = channels.map((c) => c.entry);
  const env = {
    SYNAPSE_STATION_KEY_1: channels[0].secret,
    SYNAPSE_STATION_KEY_2: channels[1].secret,
    SYNAPSE_LLM_PROVIDER: 'deepseek-cloud',
    SYNAPSE_LLM_API_KEY: 'global-key-must-never-be-used',
  };
  return { channels, entries, env };
}

test('empty station exposes only the actual local model, never a global or browser setting', (t) => {
  const station = createStationModels({
    env: {
      SYNAPSE_LLM_PROVIDER: 'compatible',
      SYNAPSE_LLM_BASE_URL: 'http://127.0.0.1:9/v1',
      SYNAPSE_LLM_API_KEY: 'global-secret',
    },
  });
  t.after(() => station.close());
  assert.deepEqual(
    station.list().map((m) => m.provider),
    localModelReady() ? ['local'] : [],
  );
  if (localModelReady()) {
    const manual = setup(t, [{ provider: 'local', id: 'S1' }]);
    assert.deepEqual(station.list(), manual.list());
    assert.equal(manual.list()[0].model, 'Qwen3 1.7B');
  }
  station.close();
  assert.deepEqual(station.list(), []);
});

test(
  'same-name internal models have isolated credentials, safe metadata, and independent parallel reviews',
  { timeout: 5000 },
  async (t) => {
    const {
      channels: [a, b],
      entries,
      env,
    } = await fixtures(t);
    const station = setup(t, entries, env);
    const members = station.list();
    assert.deepEqual(
      members.map((m) => [m.id, m.model, m.provider, m.skills]),
      [
        ['S1', model, 'compatible', ['literature']],
        ['S2', model, 'compatible', ['review']],
      ],
    );
    assert.ok(members.every((m) => /^[0-9a-f]{32}$/.test(m.profileId)));
    assert.notEqual(members[0].profileId, members[1].profileId);
    assert.doesNotMatch(
      JSON.stringify(station.list()),
      /127\.0\.0\.1|tenant|apiKey|baseUrl|SYNAPSE|session|binding/,
    );
    members[0].skills.pop();
    assert.deepEqual(station.list()[0].skills, ['literature']);
    assert.equal(a.visits.length + b.visits.length, 0);
    const slow = a.block(),
      fast = b.block();
    const one = station.review('S1', item, signal),
      two = station.review('S2', item, signal);
    await Promise.all([slow.started.promise, fast.started.promise]);
    fast.response.release();
    assert.deepEqual(await two, { choice: 'Steps', text: '请复核原始记录。' });
    slow.response.release();
    assert.deepEqual(await one, { choice: 'Evidence', text: '请复核原始记录。' });
    for (const channel of [a, b])
      assert.deepEqual(channel.visits, [
        {
          path: '/tenant/v1/chat/completions',
          model,
          question: item.question,
          summary: item.summary,
          options: { Evidence: '核查原始来源', Steps: '复查步骤数' },
          safe: true,
        },
      ]);
    const clone = setup(t, [{ ...entries[0], baseUrl: a.base + '/chat/completions/' }, entries[1]], {
      ...env,
      SYNAPSE_STATION_KEY_1: 'rotated',
    });
    assert.deepEqual(clone.list(), station.list());
  },
);

test(
  'a deployment serializes jobs and drops queued, aborted and shutdown responses',
  { timeout: 5000 },
  async (t) => {
    const {
      channels: [a],
      entries,
      env,
    } = await fixtures(t);
    const station = setup(t, entries, env);
    const first = a.block();
    const current = station.review('S1', { ...item, question: '第一份' }, signal);
    await first.started.promise;
    const stale = new AbortController();
    const waiting = station.review('S1', { ...item, question: '不应发送' }, stale.signal);
    const second = station.review('S1', { ...item, question: '下一份' }, signal);
    stale.abort(Error(a.secret));
    await assert.rejects(waiting, (e) => e.name === 'AbortError' && !e.message.includes(a.secret));
    assert.equal(a.visits.length, 1);
    first.response.release();
    await Promise.all([current, second]);
    assert.deepEqual(
      a.visits.map((r) => r.question),
      ['第一份', '下一份'],
    );
    const slow = a.block();
    const active = new AbortController();
    const cancel = station.review('S1', item, active.signal);
    await slow.started.promise;
    active.abort();
    await assert.rejects(cancel, { name: 'AbortError' });
    slow.response.release();
    const last = a.block();
    const pending = station.review('S1', item, signal);
    await last.started.promise;
    station.close();
    await assert.rejects(pending, { name: 'AbortError' });
    last.response.release();
    await assert.rejects(station.review('S1', item, signal), { name: 'AbortError' });
    assert.equal(a.visits.length, 4);
  },
);

test('station validation enforces the server roster and review menu and never returns upstream secrets', async (t) => {
  const {
    channels: [a, b],
    entries,
    env,
  } = await fixtures(t);
  const station = setup(t, entries, env);
  for (const invalid of [
    { ...item, phase: 'ballot' },
    { ...item, history: 'secret' },
    { ...item, summary: a.secret },
    { ...item, summary: 'Bearer ' + b.secret },
    { ...item, question: a.base },
    { ...item, choices: [] },
    { ...item, choices: [{ id: 'PickA', label: '无效' }] },
    { ...item, choices: [item.choices[0], item.choices[0]] },
    { ...item, choices: [{ id: 'Steps', label: '步骤', answer: true }] },
  ]) {
    await assert.rejects(station.review('S1', invalid, signal), /材料或候选/);
  }
  await assert.rejects(station.review('P1', item, signal), /不可用/);
  await assert.rejects(station.review('S3', item, signal), /不可用/);
  await assert.rejects(station.review('S1', item, AbortSignal.abort()), { name: 'AbortError' });
  assert.equal(a.visits.length + b.visits.length, 0);
  for (const question of ['超出范围', '回显密钥', '上游错误']) {
    await assert.rejects(
      station.review('S1', { ...item, question }, signal),
      (e) =>
        !e.stack.includes(a.secret) &&
        !e.stack.includes('internal.invalid') &&
        !e.stack.includes(a.base) &&
        !e.stack.includes('global-key') &&
        e.cause === undefined,
    );
  }
  const held = await station.review('S1', { ...item, question: '夸大证据' }, signal);
  assert.ok(held.withheld);
  assert.equal(held.choice, 'Evidence');
  assert.doesNotMatch(held.text, /实验成功/);
  assert.equal(b.visits.length, 0);
});

test('invalid manifests fail closed, without inheriting service credentials or falling back to local', async (t) => {
  const {
    channels: [a, b],
    entries,
    env,
  } = await fixtures(t);
  const [first, second] = entries;
  assert.equal(setup(t, [first], env).list().length, 1);
  for (const rows of [
    [],
    null,
    {},
    [first, first],
    Array.from({ length: 9 }, (_, i) => record(i + 1, a.base)),
    [first, { ...second, baseUrl: a.base + '/chat/completions/' }],
    [first, { ...second, id: 'P2' }],
    [first, { ...second, skills: ['invalid'] }],
    [first, { ...second, skills: ['review', 'review'] }],
    [first, { ...second, apiKey: a.secret }],
    [first, { ...second, session: a.secret }],
    [first, { ...second, provider: 'deepseek-cloud' }],
    [first, { ...second, model: a.secret }],
    [first, { ...second, model: a.base }],
    [first, { ...second, model: 'ssh://hidden.invalid' }],
    [first, { ...second, baseUrl: 'https://1.1.1.1/v1' }],
    [first, { ...second, baseUrl: 'https://name:pass@localhost/v1' }],
    [first, { ...second, apiKeyEnv: 'SYNAPSE_LLM_API_KEY' }],
    [first, { ...second, apiKeyEnv: 'SYNAPSE_STATION_KEY_MISSING' }],
  ]) {
    assert.throws(
      () => setup(t, rows, env),
      (e) => e.message.includes('配置无效') && !e.stack.includes(a.base) && !e.stack.includes(a.secret),
    );
  }
  assert.throws(() => setup(t, entries, { ...env, SYNAPSE_LLM_ALLOWED_URLS: a.base }), /配置无效/);
  assert.throws(() => setup(t, entries, { ...env, SYNAPSE_STATION_MODELS_FILE: 'another.json' }), /配置无效/);
  assert.throws(
    () => createStationModels({ env: { ...env, SYNAPSE_STATION_MODELS: 'bad json' } }),
    /配置无效/,
  );
  const all = setup(
    t,
    Array.from({ length: 8 }, (_, i) => ({ ...first, id: 'S' + (i + 1), model: 'deployment-' + i })),
    env,
  );
  assert.equal(all.list().length, 8);
  assert.equal(a.visits.length + b.visits.length, 0);
});

test('only an external, bounded regular JSON file may provide the station roster', async (t) => {
  const { entries, env } = await fixtures(t);
  const dir = await mkdtemp(join(tmpdir(), 'synapse-station-models-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'roster.json');
  const open = (path) => createStationModels({ env: { ...env, SYNAPSE_STATION_MODELS_FILE: path } });
  await writeFile(file, JSON.stringify(entries), { mode: 0o600 });
  const station = open(file);
  t.after(() => station.close());
  assert.deepEqual(station.list(), setup(t, entries, env).list());
  assert.throws(() => open(dir), /配置无效/);
  assert.throws(() => open('roster.json'), /配置无效/);
  if (process.platform !== 'win32') {
    const link = join(dir, 'link.json');
    await symlink(file, link);
    assert.throws(() => open(link), /配置无效/);
  }
  await writeFile(file, ' '.repeat(65 * 1024));
  assert.throws(() => open(file), /配置无效/);
});

test('a mixed public DNS result never reaches the internal gateway', async (t) => {
  const {
    entries,
    env,
    channels: [a],
  } = await fixtures(t);
  const lookup = t.mock.method(dns, 'lookup', async () => [
    { address: '127.0.0.1' },
    { address: '203.0.113.2' },
  ]);
  const station = setup(
    t,
    [{ ...entries[0], baseUrl: a.base.replace('127.0.0.1', 'station.invalid') }, entries[1]],
    env,
  );
  await assert.rejects(station.review('S1', item, signal), /未能提供/);
  assert.equal(lookup.mock.calls.length, 1);
  assert.equal(a.visits.length, 0);
});
