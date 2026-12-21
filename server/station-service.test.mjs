import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate as flush } from 'node:timers/promises';
import { createScheduler } from './station-service.mjs';
import { stationStore } from './station-db.mjs';
const seed = {
  goal: {
    target: {
      id: 'aspirin',
      name: '阿司匹林',
      formula: 'C9H8O4',
      englishName: 'Aspirin',
      complexity: 'normal',
      smiles: 'CC(=O)Oc1ccccc1C(=O)O',
    },
    scope: 'full',
    text: '回环核查',
    preference: 'score',
    real: true,
    routeSource: 'local',
  },
  target: {
    id: 'ref-0000000000000001',
    projectId: 'study-one',
    branch: 'A',
    revision: 1,
    resultId: 'original-batch',
    routeId: 'original-route',
    candidate: 1,
    at: 20,
    steps: 2,
    score: 88,
    availability: 85,
    stock: true,
    total: 2,
    covered: 1,
    exact: 1,
    papers: 1,
    patents: 1,
    offline: false,
    warnings: 2,
    errors: 0,
    conflict: false,
  },
};
const now = Date.now();
const observation = (value = 55, rev = 1, id = 1) => ({
  experimentId: id,
  code: 'EXP-' + id,
  version: 1,
  batchId: 'A',
  status: 'COMPLETED',
  terminal: true,
  completedAt: now - 1100,
  updatedAt: now - 500 + rev,
  stepTotal: 0,
  steps: [],
  resultState: 'ready',
  forecasts: [
    { metric: 'yield', unit: '%', value: 80, tolerance: 5, forecastAt: now - 4000, source: 'PRE-01' },
  ],
  results: [
    {
      recordId: 'OBS',
      updateId: 'rev' + rev,
      metric: 'yield',
      unit: '%',
      value,
      observedAt: now - 1200,
      updatedAt: now - 500 + rev,
    },
  ],
});
function fixture(t, submitter, env = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'synapse-queue-'));
  const rows = new Map([
    [1, observation()],
    [2, observation(80, 1, 2)],
  ]);
  const calls = [],
    sent = [];
  const engine = {
    checkInitialRoute: () => true,
    async reflect(w, m) {
      calls.push(m.id);
      return { choice: 'Evidence', text: '复核出处' };
    },
    async generate(w, direction) {
      return { data: { id: w.id }, summary: { direction, steps: 2 } };
    },
    forNext() {
      return seed;
    },
  };
  engine.submission = (plan) => ({
    plan_id: plan.id,
    name: '待审草稿',
    target: seed.goal.target,
    steps: [{ name: '核对来源' }],
  });
  const notifier = {
    configured: true,
    async send(m) {
      sent.push(m);
    },
  };
  const bound = {
    async request(path) {
      const s = rows.get(Number(path.split('/').at(-2)));
      if (!s) throw Error('offline');
      return Response.json(s);
    },
  };
  const models = {
    list: () => ['S1', 'S2'].map((id) => ({ id, model: id, skills: ['review'], profileId: id })),
    close() {},
  };
  const make = () =>
    createScheduler({
      env: { SYNAPSE_STATION_DIR: dir, ...env },
      submitter,
      bound,
      models,
      notifier,
      engine,
    });
  let service = make();
  t.after(() => {
    service.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return {
    engine,
    dir,
    rows,
    calls,
    sent,
    notifier,
    get service() {
      return service;
    },
    restart() {
      service.close();
      service = make();
    },
    job: (i = 0) => service.state().jobs[i],
    async tick(n = 1) {
      for (let i = 0; i < n; i++) {
        service.tick();
        await flush();
      }
    },
    add: (id = 1, auto = true, extra = {}) =>
      service.add({
        seed,
        binding: { targetId: seed.target.id, snapshot: rows.get(id), metric: 'yield', auto, interval: 10 },
        ...extra,
      }),
    act: (j, action, direction) => service.action(j.id, { rev: j.rev, action, direction }),
  };
}
test('durable queue enforces sole ownership, reloads decisions and keeps settled jobs idempotent', async (t) => {
  const f = fixture(t);
  assert.throws(() => stationStore(f.dir));
  await f.add();
  await f.add(2);
  await assert.rejects(f.add(), /已由服务器/);
  assert.equal(f.job().phase, 'queued');
  f.restart();
  await f.tick(6);
  assert.equal(f.job().phase, 'draft');
  assert.equal(f.job(1).phase, 'aligned');
  assert.deepEqual(f.calls, ['S1', 'S2']);
  const first = f.service.state().notices[0];
  f.service.notice({ id: first.id, action: 'ack' });
  f.restart();
  await f.tick(4);
  assert.equal(f.job().unread, 1);
  assert.equal(f.calls.length, 2);
  assert.equal(f.sent.filter((a) => a.kind === 'draft').length, 1);
  assert.ok((await f.act(f.job(), 'plan')).data.id);
  assert.equal(f.job().smiles, seed.goal.target.smiles);
  assert.doesNotMatch(JSON.stringify(f.service.state().frames), /CC\(=O\)|profileId|project-secret/);
  assert.doesNotMatch(JSON.stringify(f.service.state()), /profileId|project-secret|apiKey|baseUrl/);
});
test('disagreement requires a human decision, version checks reject stale actions', async (t) => {
  const f = fixture(t);
  f.engine.reflect = async (w, m) => ({ choice: m.id === 'S1' ? 'Steps' : 'Materials', text: '需要核查' });
  await f.add();
  const old = f.job();
  await f.tick(3);
  assert.equal(f.job().phase, 'decision');
  assert.ok(f.sent.some((a) => a.kind === 'decision'));
  await assert.rejects(f.act(old, 'direct', 'Steps'), /已更新/);
  await assert.rejects(f.act(f.job(), 'direct', 'Alternate'), /方向无效/);
  await f.act(f.job(), 'direct', 'Materials');
  await f.tick(2);
  assert.equal(f.job().proposal.direction, 'Materials');
  assert.equal(f.job().team.length, 2);
});
test('correction cancels a pending plan and ignores a late result even if the provider ignores abort', async (t) => {
  const f = fixture(t);
  let finish;
  f.engine.generate = () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  await f.add();
  await f.tick();
  assert.equal(f.job().phase, 'planning');
  f.rows.set(1, observation(82, 2));
  await f.act(f.job(), 'refresh');
  finish({ data: { id: 42 }, summary: { steps: 2 } });
  await f.tick(3);
  assert.equal(f.job().phase, 'aligned');
  assert.equal(f.job().proposal, undefined);
  assert.equal(f.sent.filter((a) => a.kind === 'draft').length, 0);
  assert.equal(f.service.state().frames.at(-1).nodes[0].actual, 82);
  assert.equal(f.service.state().frames.at(-2).nodes[0].actual, 55);
});
test('restarts a partial review from its last confirmed member after polling, pause survives restart', async (t) => {
  const f = fixture(t);
  f.engine.reflect = async (w, m, models, signal) => {
    f.calls.push(m.id);
    if (m.id === 'S2' && f.calls.length === 2)
      await new Promise((_, reject) => signal.addEventListener('abort', reject));
    return { choice: 'Evidence', text: '复核记录' };
  };
  await f.add();
  await f.tick();
  assert.equal(f.job().team[0].state, 'done');
  await f.act(f.job(), 'pause');
  f.restart();
  await f.tick(2);
  assert.equal(f.job().paused, true);
  assert.equal(f.calls.length, 2);
  await f.act(f.job(), 'resume');
  await f.tick(2);
  assert.equal(f.job().phase, 'draft');
  assert.deepEqual(f.calls, ['S1', 'S2', 'S2']);
});
test('binding a second round reuses server-owned plan and freezes its descendants on correction', async (t) => {
  const f = fixture(t);
  await f.add();
  await f.tick(3);
  const parent = f.job();
  await f.add(2, true, { parentId: parent.id, parentRev: parent.rev, seed: null });
  assert.equal(f.job(1).round, 2);
  assert.equal(f.job(1).parent, parent.id);
  f.rows.set(1, observation(83, 2));
  await assert.rejects(f.act(parent, 'plan'), /已更新/);
  assert.equal(f.job(1).phase, 'blocked');
  assert.equal(f.job(1).paused, true);
  await f.act(f.job(1), 'resume');
  assert.equal(f.job(1).paused, false);
});
test('one inconsistent identity cannot overwrite another experiment, network failure cannot open a stale plan', async (t) => {
  const f = fixture(t);
  await f.add();
  await f.add(2);
  await f.tick(3);
  f.rows.delete(1);
  await assert.rejects(f.act(f.job(), 'plan'), /无法核对/);
  assert.equal(f.job(1).phase, 'aligned');
  f.rows.set(1, { ...observation(), batchId: 'other' });
  await f.act(f.job(), 'refresh');
  assert.equal(f.job().paused, true);
  assert.equal(f.job().phase, 'blocked');
  assert.equal(f.service.store.plan(f.job().id), null);
});
test('history pages do not project future experiments backwards and outbox retry survives restart', async (t) => {
  const f = fixture(t);
  f.notifier.send = async () => {
    throw Error('Unavailable');
  };
  await f.add(1, false);
  await f.tick();
  const n = f.service.state().notices[0];
  assert.equal(n.attempts, 1);
  assert.equal(n.delivery, 'pending');
  f.restart();
  for (let i = 0; i < 41; i++) {
    await f.act(f.job(), 'pause');
    await f.act(f.job(), 'resume');
  }
  await f.add(2);
  const page = f.service.state();
  assert.equal(page.frames.length, 80);
  const prev = f.service.state(null, page.before);
  assert.ok(prev.frames.length);
  assert.ok(prev.frames.every((row) => row.nodes.length === 1));
  assert.equal(page.frames[0].nodes.length, 1);
  assert.equal(page.frames.at(-1).nodes.length, 2);
  assert.equal(page.notices.find((v) => v.id === n.id).attempts, 1);
});
test('another signed-in client can reuse the original server branch without transferring local files', async (t) => {
  const f = fixture(t);
  await f.add();
  const root = f.job();
  await f.add(2, true, { reuseId: root.id, seed: null });
  assert.equal(f.job(1).round, 1);
  assert.equal(f.job(1).target.id, root.target.id);
  await f.act(f.job(), 'archive');
  await assert.rejects(f.add(2, true, { reuseId: root.id, seed: null }), /已归档/);
});

test('24 simulated hours: 48 watches keep separate readings, bounded polling and one notification per final reading', async (t) => {
  const f = fixture(t);
  let clock = now;
  t.mock.method(Date, 'now', () => clock);
  for (let id = 1; id <= 48; id++) {
    f.rows.set(id, {
      ...observation(80, 1, id),
      terminal: false,
      status: 'RUNNING',
      completedAt: null,
      resultState: 'pending',
      results: [],
    });
    await f.add(id, true, {
      binding: {
        targetId: seed.target.id,
        snapshot: f.rows.get(id),
        metric: 'yield',
        auto: true,
        interval: 300,
      },
    });
  }
  f.rows.set(49, observation(80, 1, 49));
  await assert.rejects(f.add(49), /48/);
  for (let i = 1; i <= 288; i++) {
    clock += 300000;
    if (i === 144) f.restart();
    if (i === 240) for (let id = 1; id <= 48; id++) f.rows.set(id, observation(id === 12 ? 55 : 80, 1, id));
    await f.tick(16);
    if (i === 1) assert.equal(f.service.state().jobs.filter((j) => j.checkedAt === clock).length, 48);
  }
  const state = f.service.state();
  assert.equal(state.jobs.length, 48);
  assert.ok(state.jobs.every((j) => j.checkedAt === clock));
  assert.equal(state.jobs.filter((j) => j.phase === 'aligned').length, 47);
  assert.equal(state.jobs[11].phase, 'draft');
  assert.equal(state.notices.length, 49);
  assert.equal(f.sent.length, 49);
  assert.equal(f.calls.length, 2);
});

test('two operators sharing a fresh ACCS read cannot commit conflicting decisions', async (t) => {
  const f = fixture(t);
  await f.add(1, false);
  const job = f.job();
  const settled = await Promise.allSettled([
    f.act(job, 'direct', 'Steps'),
    f.act(job, 'direct', 'Materials'),
  ]);
  assert.equal(settled.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(settled.filter((r) => r.status === 'rejected' && r.reason.status === 409).length, 1);
  const state = f.service.state();
  await f.act(f.job(), 'refresh');
  const changed = f.service.state(state.version);
  assert.equal(changed.sameHistory, true);
  assert.equal(changed.frames, undefined);
});

const receipt = { experimentId: 3, code: 'EXP-3', version: 1 };
async function proposed(t) {
  const sent = [],
    queries = [];
  const api = {
    configured: true,
    canLookup: true,
    identity: 'test-station',
    async create(v) {
      sent.push(v);
      return receipt;
    },
    async lookup(key) {
      queries.push(key);
      return receipt;
    },
  };
  const f = fixture(t, api);
  f.rows.set(3, {
    ...observation(50, 1, 3),
    batchId: null,
    forecasts: [],
    status: 'DRAFT',
    terminal: false,
    completedAt: null,
    resultState: 'pending',
    results: [],
  });

  await f.add(1, true, {
    binding: {
      targetId: seed.target.id,
      snapshot: f.rows.get(1),
      metric: 'yield',
      auto: true,
      interval: 10,
      goal: { operator: 'gte', value: 75 },
    },
  });
  await f.tick(3);
  assert.equal(f.job().dispatch, 'pending');
  assert.equal(f.sent.filter((e) => e.kind === 'approval').length, 1);
  const review = await f.act(f.job(), 'inspect');
  const approve = (extra = {}, authorize) =>
    f.service.action(
      review.id,
      {
        action: 'approve',
        rev: review.rev,
        fingerprint: review.fingerprint,
        planId: review.planId,
        confirmed: true,
        ...extra,
      },
      authorize,
    );
  return { f, sent, queries, api, approve };
}
test('one explicit approval creates exactly one draft and follows it without copying the old forecast', async (t) => {
  const { f, sent, approve } = await proposed(t);
  assert.equal(sent.length, 0);
  await assert.rejects(approve({ fingerprint: 'forged' }));
  await assert.rejects(approve({ confirmed: false }));
  await assert.rejects(approve({}, () => false));
  const both = await Promise.allSettled([approve(), approve()]);
  assert.equal(both.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal(f.job().dispatch, 'approved');
  await assert.rejects(f.act(f.job(), 'archive'));
  f.restart();
  await f.tick(5);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].body.origin.record_id, 'OBS');
  assert.equal(f.job().linkedId, 3);
  assert.equal(f.job(1).round, 2);
  assert.equal(f.job(1).parent, f.job().id);
  assert.equal(f.job(1).expected, undefined);
  assert.equal(f.job(1).goal.value, 75);
  assert.equal(f.job(1).auto, true);
  assert.equal(f.job(1).interval, 10);
  await assert.rejects(approve());
  f.restart();
  await f.tick(4);
  assert.equal(f.service.state().jobs.length, 2);
  assert.equal(sent.length, 1);
  const frames = f.service.state().frames;
  assert.ok(frames.some((x) => x.nodes[0].dispatch === 'verifying' && x.nodes.length === 1));
  assert.equal(frames.at(-1).nodes[0].dispatch, 'linked');
  f.rows.set(3, observation(50, 2, 3));
  await f.act(f.job(1), 'refresh');
  await f.tick(4);
  assert.equal(f.job(1).dispatch, 'pending');
  assert.equal(sent.length, 1);
});
test('withdrawal consumes the reviewed version without a create call', async (t) => {
  const { f, sent, approve } = await proposed(t);
  await approve({ action: 'withdraw', confirmed: false });
  await f.tick(4);
  assert.equal(f.job().dispatch, 'withdrawn');
  await assert.rejects(approve());
  assert.equal(sent.length, 0);
  await f.act(f.job(), 'direct', 'Steps');
  await f.tick(3);
  assert.equal(f.job().dispatch, 'pending');
  await assert.rejects(approve());
});
test('queued approval is voided by correction, changed gateway or a stale review', async (t) => {
  for (const condition of ['changed', 'before', 'restart']) {
    const { f, sent, approve, api } = await proposed(t);
    if (condition !== 'before') await approve();
    if (condition === 'restart') {
      api.identity = 'other';
      f.restart();
    } else f.rows.set(1, observation(80, 2));
    if (condition === 'before') await assert.rejects(approve());
    await f.tick(4);
    assert.equal(sent.length, 0);
    assert.equal(f.service.state().jobs.length, 1);
  }
});
test('interrupted POST is reconciled read-only, even if the old process later gets its receipt', async (t) => {
  const { f, approve, api, sent, queries } = await proposed(t);
  let finish;
  api.create = async (v) => {
    sent.push(v);
    return new Promise((resolve) => {
      finish = resolve;
    });
  };
  await approve();
  await f.tick(2);
  assert.equal(f.job().dispatch, 'sending');
  f.restart();
  assert.equal(f.job().dispatch, 'uncertain');
  finish(receipt);
  await f.tick(6);
  assert.deepEqual(queries, [sent[0].key]);
  assert.equal(sent.length, 1);
  assert.equal(f.job().dispatch, 'linked');
});
test('uncertain transport never retries POST or permits manual binding while the request is unresolved', async (t) => {
  const { f, approve, api, sent, queries } = await proposed(t);
  api.create = async (v) => {
    sent.push(v);
    throw Error('lost');
  };
  api.canLookup = false;
  await approve();
  await f.tick(4);
  f.restart();
  await f.tick(3);
  assert.equal(f.job().dispatch, 'uncertain');
  await assert.rejects(f.add(2, true, { parentId: f.job().id, parentRev: f.job().rev }));
  await assert.rejects(f.act(f.job(), 'review'));
  assert.equal(queries.length, 0);
  api.canLookup = true;
  await f.act(f.job(), 'reconcile');
  await f.tick(4);
  assert.equal(sent.length, 1);
  assert.equal(f.job().dispatch, 'linked');
});
test('delayed correction during a create keeps the receipt but cannot start a child', async (t) => {
  const { f, approve, api } = await proposed(t);
  let finish;
  api.create = () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  await approve();
  await f.tick(2);
  f.rows.set(1, observation(80, 2));
  await f.act(f.job(), 'refresh');
  finish(receipt);
  await f.tick(4);
  assert.equal(f.job().dispatch, 'invalidated');
  assert.equal(f.job().submission.receipt.experimentId, 3);
  assert.equal(f.service.state().jobs.length, 1);
});
test('mismatched code, reused ID, changed version and a definitive rejection cannot create a watch', async (t) => {
  for (const reply of [
    { ...receipt, code: 'OTHER' },
    { ...receipt, version: 2 },
    { ...receipt, experimentId: 1, code: 'EXP-1' },
    null,
  ]) {
    const { f, approve, api } = await proposed(t);
    api.create = async () => {
      if (!reply) throw Object.assign(Error(), { rejected: true });
      return reply;
    };
    await approve();
    await f.tick(5);
    assert.equal(f.job().dispatch, reply ? 'invalidated' : 'rejected');
    assert.equal(f.service.state().jobs.length, 1);
  }
});
test('an upstream revision while offline prevents sending an approved grandchild', async (t) => {
  const { f, sent, approve } = await proposed(t);
  await approve();
  await f.tick(4);
  f.rows.set(3, observation(50, 2, 3));
  await f.act(f.job(1), 'refresh');
  await f.tick(4);
  const review = await f.act(f.job(1), 'inspect');
  await f.service.action(review.id, { ...review, action: 'approve', confirmed: true });
  f.rows.set(1, observation(80, 2));
  f.restart();
  await f.tick(6);
  assert.equal(sent.length, 1);
  assert.equal(f.job(1).phase, 'blocked');
  assert.equal(f.job(1).dispatch, 'invalidated');
  const prior = f.service.state().frames.find((r) => r.kind === 'linked');
  assert.equal(prior.nodes[0].audit.receipt.experimentId, 3);
});
test('a 200 response describing a transient results outage freezes approval until reverified', async (t) => {
  const { f, approve, sent } = await proposed(t);
  await approve();
  f.rows.set(1, { ...observation(), resultState: 'unavailable', results: [] });
  await f.tick(3);
  assert.equal(sent.length, 0);
  assert.ok(f.job().problem);
  assert.equal(f.job().dispatch, 'approved');
  f.rows.set(1, observation());
  await f.act(f.job(), 'refresh');
  await f.tick(4);
  assert.equal(sent.length, 1);
  assert.equal(f.job().dispatch, 'linked');
});
test('conflicted and paused parents still reconcile lost receipts without linking invalidated children', async (t) => {
  const { f, api, approve, queries } = await proposed(t);
  api.create = async () => {
    throw Error('lost');
  };
  await approve();
  await f.tick(2);
  f.rows.set(1, { ...observation(), code: 'EXP-CHANGED' });
  await f.act(f.job(), 'refresh');
  assert.equal(f.job().paused, true);
  await f.act(f.job(), 'reconcile');
  await f.tick(3);
  assert.equal(queries.length, 1);
  assert.equal(f.job().dispatch, 'invalidated');
  assert.equal(f.job().submission.receipt.experimentId, 3);
  assert.equal(f.service.state().jobs.length, 1);
});

const mandate = {
  goal: { operator: 'gte', value: 85 },
  budgetCents: 50000,
  maxRounds: 3,
  maxSteps: 5,
  minExact: 50,
  allowSame: false,
  minReviewers: 2,
  directions: ['Steps', 'Evidence'],
};
async function autonomousFixture(t, opts = {}) {
  const posts = [],
    env = { SYNAPSE_STATION_ROUND_CAP_CENTS: '12500' };
  const api = {
    configured: true,
    identity: 'site-A',
    canLookup: true,
    async create(req) {
      posts.push(req);
      const id = posts.length + 2;
      return { experimentId: id, code: 'EXP-' + id, version: 1 };
    },
  };
  const f = fixture(t, api, env);
  f.engine.forNext = () => ({ ...seed, path: '0123456789abcdef' });
  f.engine.generate = async (w, direction) => ({
    data: { id: 'plan-' + w.id },
    summary: { direction, same: false, steps: 2, exact: 1, total: 2, ...opts },
  });
  for (const id of [1, 2, 3, 4, 5, 6])
    f.rows.set(id, {
      ...observation(55, 1, id),
      batchId: null,
      forecasts: [],
      status: 'DRAFT',
      terminal: false,
      completedAt: null,
      resultState: 'pending',
      results: [],
    });
  await f.add(1, false);
  const request = (j, action = 'authorize', settings = mandate, extra = {}) =>
    f.service.action(j.id, {
      action,
      rev: j.rev,
      settings,
      roundCents: 12500,
      grantVersion: j.autonomy?.version,
      grantId: j.autonomy?.id,
      confirmed: true,
      ...extra,
    });
  const observe = async (id, value, rev = 1) => {
    f.rows.set(id, observation(value, rev, id));
    const j = f.service.state().jobs.find((x) => x.experimentId === id);
    await f.act(j, 'refresh');
  };
  return { f, posts, api, env, request, observe };
}
test('autonomy: two new rounds without human approvals survive restart and stop on a favorable outlier', async (t) => {
  const { f, posts, request, observe } = await autonomousFixture(t);
  await request(f.job());
  await observe(1, 65);
  await f.tick(9);
  assert.equal(f.job(1)?.autonomy?.usedRounds, 1, JSON.stringify(f.job().autonomy));
  f.restart();
  await f.tick(3);
  await observe(3, 72);
  await f.tick(10);
  assert.equal(posts.length, 2);
  await observe(4, 96);
  await f.tick(12);
  const a = f.job(2).autonomy;
  assert.equal(a.state, 'achieved');
  assert.equal(a.latest, 96);
  assert.equal(a.reservedCents, 0);
  assert.equal(a.committedCents, 25000);
  assert.equal(a.usedRounds, 2);
  assert.equal(f.calls.length, 4);
  assert.equal(f.sent.length, 0);
  assert.equal(f.service.state().notices.length, 0);
  assert.ok(f.service.state().frames.some((r) => r.nodes.some((x) => x.autonomy?.reservedCents === 12500)));
  f.restart();
  await f.tick(4);
  assert.equal(posts.length, 2);
});
test('autonomy: reject malformed ranges, server price replacement, forbidden authority and stale forms', async (t) => {
  const { f, request } = await autonomousFixture(t);
  const j = f.job();
  for (const changes of [
    { maxRounds: 0 },
    { maxRounds: 48 },
    { budgetCents: 12499 },
    { budgetCents: 50000.1 },
    { maxSteps: 13 },
    { minExact: 101 },
    { minReviewers: 3 },
    { goal: { operator: 'gte', value: 101 } },
    { directions: [] },
    { directions: ['unknown'] },
    { directions: ['Steps', 'Steps'] },
    { allowSame: 1 },
  ]) {
    await assert.rejects(request(j, 'authorize', { ...mandate, ...changes }));
  }
  await assert.rejects(request(j, 'authorize', mandate, { roundCents: 1 }));
  await assert.rejects(request(j, 'authorize', mandate, { confirmed: false }));
  await assert.rejects(
    f.service.action(
      j.id,
      { action: 'authorize', rev: j.rev, settings: mandate, confirmed: true, roundCents: 12500 },
      () => false,
    ),
  );
  const race = await Promise.allSettled([request(j), request(j)]);
  assert.equal(race.filter((r) => r.status === 'fulfilled').length, 1);
  await assert.rejects(request(j));
  assert.equal(f.job().autonomy.budgetCents, 50000);
  assert.equal(f.job().autonomy.usedRounds, 0);
});
test('autonomy: limits stop at equality, preserve charges after increasing scope and alert once', async (t) => {
  for (const [field, value, text] of [
    ['budgetCents', 12500, '额度'],
    ['maxRounds', 1, '轮次'],
  ]) {
    const { f, request, observe, posts } = await autonomousFixture(t);
    await request(f.job(), 'authorize', { ...mandate, [field]: value });
    await observe(1, 67);
    await f.tick(8);
    await observe(3, 70);
    await f.tick(7);
    assert.deepEqual(
      f.sent.map((n) => n.kind),
      ['scope'],
    );
    assert.equal(posts.length, 1);
    assert.equal(f.calls.length, 2);
    assert.match(f.job(1).autonomy.message, new RegExp(text));
    f.restart();
    await f.tick(6);
    assert.equal(posts.length, 1);
    assert.equal(f.sent.length, 1);
    await request(f.job(1), 'amend', mandate);
    await f.tick(8);
    assert.equal(posts.length, 2);
    assert.equal(f.job(2).autonomy.committedCents, 25000);
    await assert.rejects(request(f.job(2), 'amend', { ...mandate, budgetCents: 12500 }));
  }
});
test('autonomy: direction, proof, repeat structure, step count and disagreement gates never call create', async (t) => {
  for (const [opt, allowed, choice] of [
    [{ same: true }],
    [{ same: undefined }],
    [{ steps: 7 }],
    [{ exact: 0 }],
    [{}, ['Steps']],
    [{}, undefined, true],
  ]) {
    const { f, request, observe, posts } = await autonomousFixture(t, opt);
    if (choice)
      f.engine.reflect = async (w, m) => ({ choice: m.id === 'S1' ? 'Steps' : 'Evidence', text: '核对来源' });
    await request(f.job(), 'authorize', { ...mandate, directions: allowed ?? mandate.directions });
    await observe(1, 66);
    await f.tick(10);
    const j = f.job();
    assert.equal(j.autonomy.state, 'attention');
    assert.equal(posts.length, 0);
    assert.equal(j.autonomy.reservedCents, 0);
    assert.deepEqual(
      f.sent.map((x) => x.kind),
      [choice ? 'decision' : 'scope'],
    );
    await assert.rejects(f.act(j, 'approve'));
    await assert.rejects(f.act(j, 'direct', 'Materials'));
    if (choice) {
      await f.act(j, 'direct', 'Steps');
      await f.tick(8);
      assert.equal(posts.length, 1);
      assert.equal(f.job(1).autonomy.usedRounds, 1);
    }
  }
});
test('autonomy: pause, change, resume, then revoke without changing another grant', async (t) => {
  const { f, request, observe, posts } = await autonomousFixture(t);
  await f.add(2, false);
  await request(f.job());
  await request(f.job(1));
  await request(f.job(), 'suspend');
  await request(f.job(), 'amend', { ...mandate, maxRounds: 2 });
  assert.equal(f.job().autonomy.state, 'paused');
  await observe(1, 63);
  await observe(2, 93);
  await f.tick(7);
  assert.equal(posts.length, 0);
  assert.equal(f.job(1).autonomy.state, 'achieved');
  await request(f.job(), 'continue');
  await request(f.job(), 'revoke');
  f.restart();
  await f.tick(6);
  assert.equal(f.job().autonomy.state, 'revoked');
  assert.equal(posts.length, 0);
  assert.equal(f.calls.length, 0);
  await assert.rejects(request(f.job(), 'continue'));
  await assert.rejects(request(f.job(), 'authorize'));
});
test('autonomy: a revoked in-flight request stays charged but its result cannot authorize another round', async (t) => {
  const { f, request, observe, api, posts } = await autonomousFixture(t);
  let complete;
  api.create = async (req) => {
    posts.push(req);
    return new Promise((resolve) => {
      complete = resolve;
    });
  };
  await request(f.job());
  await observe(1, 0);
  await f.tick(5);
  assert.equal(f.job().autonomy.reservedCents, 12500);
  await request(f.job(), 'revoke');
  complete(receipt);
  await f.tick(6);
  assert.equal(f.job().autonomy.committedCents, 12500);
  assert.equal(f.job(1).auto, false);
  await observe(3, 51);
  await f.tick(6);
  assert.equal(posts.length, 1);
});
test('autonomy: interrupted create holds the allocation through restart until the original receipt is found', async (t) => {
  const { f, request, observe, api, posts } = await autonomousFixture(t);
  api.create = async (req) => {
    posts.push(req);
    return new Promise(() => {});
  };
  const reads = [];
  api.lookup = async (k) => {
    reads.push(k);
    return receipt;
  };
  await request(f.job());
  await observe(1, 43);
  await f.tick(4);
  assert.equal(f.job().dispatch, 'sending');
  assert.equal(f.job().autonomy.reservedCents, 12500);
  f.restart();
  await f.tick(6);
  assert.deepEqual(reads, [posts[0].key]);
  assert.equal(posts.length, 1);
  assert.equal(f.job(1).autonomy.reservedCents, 0);
  assert.equal(f.job(1).autonomy.committedCents, 12500);
});
test('autonomy: upstream refusal releases reserve, changed quote or corrected observation prevents an automatic write', async (t) => {
  for (const cause of ['rejection', 'change', 'correction']) {
    const { f, request, observe, api, env, posts } = await autonomousFixture(t);
    if (cause === 'rejection')
      api.create = async (req) => {
        posts.push(req);
        throw Object.assign(Error(), { rejected: true });
      };
    await request(f.job());
    await observe(1, 42);
    await f.tick();
    if (cause === 'change') {
      env.SYNAPSE_STATION_ROUND_CAP_CENTS = '15000';
      f.restart();
    }
    if (cause === 'correction') await observe(1, 75, 2);
    await f.tick(8);
    assert.equal(posts.length, cause === 'rejection' ? 1 : 0);
    assert.equal(f.job().autonomy.committedCents, 0);
    assert.equal(f.job().autonomy.reservedCents, 0);
    assert.equal(f.job().autonomy.state, 'attention');
    assert.equal(f.sent.length, 1);
  }
});
test('autonomy: a new objective never inherits an earlier manual draft or consent', async (t) => {
  const { f, request, observe, posts } = await autonomousFixture(t);
  await observe(1, 65);
  await f.act(f.job(), 'review');
  await f.tick(4);
  assert.equal(f.job().dispatch, 'pending');
  const prior = f.calls.length;
  await request(f.job(), 'authorize', { ...mandate, goal: { operator: 'gte', value: 88 } });
  assert.equal(f.job().proposal, undefined);
  assert.equal(f.job().team.length, 0);
  await f.tick(10);
  assert.equal(f.calls.length, prior + 2);
  assert.equal(posts.length, 1);
});
test('autonomy: a sustained monitor failure and a lost receipt escalate only once and keep funds reserved', async (t) => {
  const { f, request, observe, api, posts } = await autonomousFixture(t);
  api.create = async (q) => {
    posts.push(q);
    throw Error();
  };
  api.lookup = async () => {
    throw Error();
  };
  await request(f.job());
  await observe(1, 55);
  await f.tick(4);
  for (let i = 0; i < 5; i++) {
    await f.act(f.job(), 'reconcile');
    await f.tick(2);
  }
  assert.equal(f.job().autonomy.state, 'attention');
  assert.equal(f.job().autonomy.reservedCents, 12500);
  assert.equal(posts.length, 1);
  assert.equal(f.sent.length, 1);
  const other = await autonomousFixture(t);
  await other.request(other.f.job());
  other.f.rows.delete(1);
  for (let n = 0; n < 5; n++) await other.f.act(other.f.job(), 'refresh');
  await other.f.tick(3);
  assert.equal(other.f.job().autonomy.state, 'attention');
  assert.equal(other.f.sent.length, 1);
});
test('autonomy: amendments cannot silently reuse a changed deployment or unverified structural key', async (t) => {
  const { f, request, observe, posts, env } = await autonomousFixture(t);
  await request(f.job());
  env.SYNAPSE_STATION_ROUND_CAP_CENTS = '15000';
  f.restart();
  await f.tick(2);
  assert.equal(f.job().autonomy.state, 'attention');
  await observe(1, 53);
  await f.tick(3);
  await assert.rejects(f.act(f.job(), 'review'), /单轮额度/);
  assert.equal(posts.length, 0);
  const other = await autonomousFixture(t);
  other.f.engine.checkInitialRoute = () => false;
  await other.f.add(2, false);
  await other.request(other.f.job(1));
  await other.observe(2, 64);
  await other.f.tick(5);
  assert.match(other.f.job(1).autonomy.message, /缺少可复核/);
  assert.equal(other.posts.length, 0);
});
test('autonomy: revoking the current authority stops model work on earlier corrected observations', async (t) => {
  const { f, request, observe, posts } = await autonomousFixture(t);
  await request(f.job());
  await observe(1, 61);
  await f.tick(6);
  const previous = f.calls.length;
  await request(f.job(1), 'revoke');
  await observe(1, 63, 2);
  await f.tick(8);
  assert.equal(f.calls.length, previous);
  assert.equal(posts.length, 1);
});
