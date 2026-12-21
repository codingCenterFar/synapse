import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate as flush } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import { createScheduler } from './station-service.mjs';

const input = {
  target: { smiles: 'CCO', name: '测试目标' },
  goal: { operator: 'gte', value: 80 },
  metric: 'yield',
  maxRounds: 3,
  width: 2,
  budgetCents: 37500,
};
function suite(t) {
  const dir = mkdtempSync(join(tmpdir(), 'synapse-campaign-'));
  const env = {
    SYNAPSE_STATION_DIR: dir,
    SYNAPSE_STATION_ROUND_CAP_CENTS: '12500',
    SYNAPSE_STATION_CAMPAIGN_ENABLED: '1',
    SYNAPSE_ACCS_ORIGIN: 'http://127.0.0.1:55555',
    SYNAPSE_ACCS_TOKEN: randomUUID(),
    SYNAPSE_ACCS_RESULT_PATH: '/base-api/experiment/results/?experiment_id={id}',
  };
  const events = [],
    posts = [],
    reviews = [],
    lookups = [],
    explorations = [],
    rows = new Map();
  const api = {
    configured: true,
    canLookup: true,
    identity: 'accs-1',
    async create(req) {
      const id = 701 + posts.length;
      posts.push(req);
      rows.set(id, {
        experimentId: id,
        code: 'EXP-' + id,
        version: 1,
        batchId: null,
        terminal: false,
        completedAt: null,
        updatedAt: 10,
        status: 'DRAFT',
        stepTotal: 0,
        steps: [],
        resultState: 'pending',
        forecasts: [],
        results: [],
      });
      return { experimentId: id, code: 'EXP-' + id, version: 1 };
    },
    async lookup(key) {
      lookups.push(key);
      return { experimentId: 701, code: 'EXP-701', version: 1 };
    },
    validate(req) {
      assert.ok(req.body.steps.length);
    },
  };
  const models = {
    list: () =>
      ['S1', 'S2'].map((id, i) => ({
        id,
        model: 'model-' + i,
        profileId: id,
        skills: i ? ['process'] : ['planning', 'review'],
      })),
    close() {},
    async review(id, q) {
      reviews.push([id, q]);
      return { choice: 'Evidence', text: '核对出处' };
    },
  };
  const engine = {
    async exploreCampaign(q, signal, progress) {
      explorations.push(q);
      progress('并行探索');
      return Array.from({ length: q.limit }, (_, i) => ({
        path: 'route-' + q.round + '-' + i,
        score: 80 - i,
        steps: 1,
        exact: 1,
        title: 'trial-' + q.round + '-' + i,
        direction: q.directions[i % q.directions.length],
        plan: { id: randomUUID() },
        seed: { goal: { target: q.target } },
      }));
    },
    submission(plan, seed) {
      return { plan_id: plan.id, target: seed.goal.target, steps: [{ id: 'step-1' }] };
    },
  };
  const bound = {
    intranet: false,
    async request(path) {
      const id = Number(path.split('/').at(-2));
      return rows.has(id) ? Response.json(rows.get(id)) : new Response(null, { status: 503 });
    },
  };
  const make = () =>
    createScheduler({
      env,
      models,
      submitter: api,
      bound,
      engine,
      notifier: {
        configured: true,
        async send(n) {
          events.push(n);
        },
      },
    });
  let service = make();
  t.after(() => {
    service.close();
    rmSync(dir, { recursive: true, force: true });
  });
  let time = Date.now();
  t.mock.method(Date, 'now', () => time);
  const id = randomUUID(),
    get = () => service.campaign.list().find((c) => c.id === id);
  const start = (data = input, changes = {}) =>
    service.campaign.launch({ id, input: data, price: 12500, confirmed: true, ...changes });
  const command = (action, body = {}) =>
    service.campaign.action(id, { action, confirmed: true, rev: get().rev, ...body });
  function finish(id, value, rev = 1) {
    const row = rows.get(id);
    Object.assign(row, {
      terminal: true,
      batchId: 'batch-' + id,
      completedAt: 100,
      updatedAt: 100 + rev,
      status: 'COMPLETED',
      resultState: 'ready',
      results: [
        {
          metric: 'yield',
          value,
          unit: '%',
          observedAt: 99,
          updatedAt: 100 + rev,
          recordId: 'result-' + id,
          updateId: 'v' + rev,
        },
      ],
    });
  }
  async function tick(n = 1) {
    for (let i = 0; i < n; i++) {
      time += 10500;
      service.tick();
      await flush();
    }
  }
  async function pending() {
    start();
    await tick(12);
    assert.equal(get().branches.filter((b) => b.stage === 'tracking').length, 2, get().title);
  }
  return {
    get service() {
      return service;
    },
    id,
    env,
    get,
    start,
    command,
    pending,
    api,
    engine,
    models,
    posts,
    events,
    reviews,
    lookups,
    explorations,
    finish,
    rows,
    tick,
    restart() {
      service.close();
      service = make();
    },
  };
}
test('one mandate starts from no experiments, compares real readings and reallocates the last slot', async (t) => {
  const x = suite(t);
  await x.pending();
  assert.equal(x.posts.length, 2);
  assert.deepEqual(x.posts[0].body.origin, { campaign_id: x.id, branch_id: 'A1' });
  assert.equal(x.get().committedCents, 25000);
  const historical = x.get().frames.find((f) => f.reservedCents === 25000);
  assert.ok(historical && historical.branches.every((b) => b.stage === 'reserved'));
  x.restart();
  x.finish(701, 56);
  x.finish(702, 68);
  await x.tick(12);
  const p = x.get();
  assert.equal(p.branches[0].stage, 'retired');
  assert.equal(p.branches[1].stage, 'advanced');
  assert.equal(p.branches[2].parent, 'B1');
  assert.deepEqual(x.explorations[1].exclude, ['route-1-0', 'route-1-1']);
  assert.equal(x.posts[2].body.origin.experiment_id, 702);
  assert.equal(x.posts[2].body.origin.update_id, 'v1');
  assert.equal(p.branches[2].stage, 'tracking');
  x.finish(703, 85);
  await x.tick(10);
  assert.equal(x.get().state, 'achieved');
  assert.equal(x.get().reservedCents, 0);
  assert.equal(x.posts.length, 3);
  assert.equal(x.events.length, 0);
  assert.equal(x.reviews.length, 4);
  assert.ok(x.get().frames.every((f) => f.reservedCents + f.committedCents <= f.budgetCents));
  assert.equal(x.command('plan', { branchId: 'B1' }).data.id, x.posts[1].body.plan_id);
});
test('invalid inputs, missing permission and alternate spellings cannot duplicate a research mandate', async (t) => {
  const x = suite(t);
  for (const edit of [
    { metric: 'other' },
    { budgetCents: 1 },
    { width: 0 },
    { width: 4 },
    { maxRounds: 9 },
    { goal: { operator: 'gte', value: 101 } },
    { target: { smiles: 'C.C' } },
    { price: 1 },
  ]) {
    assert.throws(() => x.start({ ...input, ...edit }));
  }
  assert.throws(() => x.start(input, { confirmed: false }));
  assert.throws(() => x.start(input, { price: 1 }));
  assert.equal(x.start().id, x.start().id);
  assert.throws(() => x.start({ ...input, target: { smiles: 'OCC' } }, { id: randomUUID() }));
  assert.throws(() => x.start({ ...input, width: 1 }));
  await x.tick();
  assert.equal(x.service.campaign.list().length, 1);
});
test('budget cannot go below reservations, manual retirement releases only unsent funds', async (t) => {
  const x = suite(t);
  x.start();
  await x.tick(3);
  assert.equal(x.get().reservedCents, 25000);
  assert.throws(() => x.command('budget', { maxRounds: 3, budgetCents: 24999 }));
  x.command('retire', { branchId: 'B1' });
  assert.equal(x.get().reservedCents, 12500);
  x.command('pause');
  x.restart();
  await x.tick(6);
  assert.equal(x.posts.length, 0);
  x.command('resume');
  await x.tick(4);
  x.command('retire', { branchId: 'A1' });
  await x.tick(3);
  assert.equal(x.get().committedCents, 12500);
  assert.equal(x.get().state, 'stopped');
  assert.throws(() => x.command('resolve', { direction: 'Evidence' }));
});
test('priority overrides ranking and exhaustion requests one intervention, budget changes keep the ledger', async (t) => {
  const x = suite(t);
  x.start({ ...input, budgetCents: 25000 });
  await x.tick(10);
  x.command('prioritize', { branchId: 'B1' });
  x.finish(701, 70);
  x.finish(702, 60);
  await x.tick(8);
  assert.equal(x.get().issue, 'budget');
  assert.equal(x.events.length, 1);
  x.command('budget', { budgetCents: 37500, maxRounds: 4 });
  x.command('resume');
  await x.tick(10);
  assert.equal(x.posts[2].body.origin.experiment_id, 702);
  assert.equal(x.get().committedCents, 37500);
});
test('reviewers disagreeing on a measured wave wait for explicit ruling, including after restart', async (t) => {
  const x = suite(t);
  await x.pending();
  x.models.review = async (id) => ({ choice: id === 'S1' ? 'Steps' : 'Materials', text: '请核对' });
  x.finish(701, 70);
  x.finish(702, 59);
  await x.tick(7);
  assert.equal(x.get().issue, 'conflict');
  assert.equal(x.events.length, 1);
  x.env.SYNAPSE_STATION_CAMPAIGN_ENABLED = '0';
  x.restart();
  x.env.SYNAPSE_STATION_CAMPAIGN_ENABLED = '1';
  x.restart();
  await x.tick(4);
  assert.equal(x.posts.length, 2);
  assert.throws(() => x.command('resume'));
  x.command('resolve', { direction: 'Materials' });
  await x.tick(7);
  assert.equal(x.posts.length, 3);
  assert.deepEqual(x.explorations.at(-1).directions, ['Materials']);
});
test('a correction between allocation and dispatch invalidates the second round, even across restart', async (t) => {
  const x = suite(t);
  await x.pending();
  x.finish(701, 61);
  x.finish(702, 60);
  await x.tick(4);
  assert.equal(x.get().reservedCents, 12500);
  x.finish(702, 90, 2);
  x.restart();
  await x.tick(7);
  assert.equal(x.get().issue, 'source');
  assert.equal(x.posts.length, 2);
  assert.equal(x.get().reservedCents, 0);
});
test('lost response + reboot uses the original lookup, never a replacement POST', async (t) => {
  const x = suite(t),
    create = x.api.create;
  x.api.create = async (req) => {
    await create(req);
    throw Error('unreachable');
  };
  x.start({ ...input, width: 1 });
  await x.tick(4);
  assert.equal(x.get().reservedCents, 12500);
  x.restart();
  await x.tick(6);
  assert.equal(x.posts.length, 1);
  assert.equal(x.get().committedCents, 12500);
  assert.equal(x.get().reservedCents, 0);
  assert.deepEqual(x.lookups, [x.posts[0].key]);
  assert.equal(x.get().branches[0].stage, 'tracking');
});
test('a late success while stopped remains charged and cannot restart the other branches', async (t) => {
  const x = suite(t),
    create = x.api.create;
  let resolve;
  x.api.create = async (req) => {
    const r = await create(req);
    return new Promise((done) => {
      resolve = () => done(r);
    });
  };
  x.start();
  await x.tick(4);
  x.command('stop');
  resolve();
  await x.tick(6);
  assert.equal(x.get().state, 'stopped');
  assert.equal(x.posts.length, 1);
  assert.equal(x.get().committedCents, 12500);
  assert.equal(x.get().reservedCents, 0);
});
test('pending reservations cannot go to a new gateway or a misconfigured result adapter', async (t) => {
  for (const key of ['SYNAPSE_ACCS_RESULT_PATH', 'SYNAPSE_STATION_ROUND_CAP_CENTS']) {
    const x = suite(t);
    x.start();
    await x.tick(3);
    x.env[key] = key.includes('RESULT') ? 'https://invalid.example/' : '13000';
    x.restart();
    await x.tick(6);
    assert.equal(x.get().state, 'attention');
    assert.equal(x.posts.length, 0);
  }
});
test('a failed sending checkpoint never reaches the gateway', async (t) => {
  const x = suite(t);
  x.start();
  await x.tick(3);
  const saved = x.service.store.saveCampaign;
  x.service.store.saveCampaign = () => {
    throw Error('storage full');
  };
  await x.tick();
  assert.equal(x.posts.length, 0);
  assert.equal(x.get().branches[0].stage, 'reserved');
  x.service.store.saveCampaign = saved;
  await x.tick(8);
  assert.equal(x.posts.length, 2);
});

const blueprint = {
  topic: '芳香酯的绿色合成',
  budgetCents: 62500,
  maxProjects: 2,
  maxRounds: 5,
  metric: 'yield',
  goal: { operator: 'gte', value: 80 },
};
function portfolio(t) {
  const f = suite(t);
  f.env.SYNAPSE_STATION_PROGRAM_ENABLED = '1';
  f.engine.searchDirection = async () => ({
    papers: [
      {
        id: 'P1',
        title: 'Test paper',
        topic: 'esterification',
        year: '2022',
        doi: '10.1000/example',
        journal: 'test',
      },
    ],
    source: 'offline',
    revision: 'a1',
  });
  f.engine.screenDirection = async () => ({
    hypotheses: [{ id: 'H1', text: 'hypothesis', paperIds: ['P1'], basis: 'fixture' }],
    targets: ['CCO', 'CCCO', 'CCCCO'].map((smiles, i) => ({
      id: 'M' + (i + 1),
      name: '目标' + (i + 1),
      smiles,
      score: 95 - i,
      basis: 'test',
      hypothesisId: 'H1',
    })),
  });
  f.restart();
  const service = () => f.service.campaign.programs;
  const launch = (input = blueprint, extra = {}) =>
    service().launch({ id: f.id, input, confirmed: true, price: 12500, ...extra });
  const view = () =>
    service()
      .list()
      .find((g) => f.id === g.id);
  const act = (action, extra = {}) =>
    service().action(f.id, { action, confirmed: true, rev: view().rev, ...extra });
  return { f, launch, act, view };
}
test('program: empty station launches independent projects and transfers share within one ceiling across a reboot', async (t) => {
  const { f, launch, act, view } = portfolio(t);
  launch();
  await f.tick(18);
  assert.equal(f.posts.length, 2, view().title);
  assert.deepEqual(
    view().targets.map((t) => t.allocatedCents),
    [37500, 25000, 0],
  );
  assert.equal(view().committedCents, 25000);
  const c = f.service.campaign.list()[0];
  assert.throws(
    () =>
      f.service.campaign.action(c.id, {
        action: 'budget',
        rev: c.rev,
        budgetCents: 1e6,
        maxRounds: 8,
        confirmed: true,
      }),
    /统一管理/,
  );
  assert.throws(() => act('budget', { budgetCents: 24999 }));
  act('pause');
  f.restart();
  f.finish(701, 68);
  f.finish(702, 56);
  await f.tick(8);
  assert.equal(f.posts.length, 2);
  act('resume');
  await f.tick(18);
  assert.equal(f.posts.length, 3, view().title);
  assert.equal(f.posts[2].body.origin.experiment_id, 701);
  assert.equal(view().targets[0].allocatedCents, 50000);
  assert.equal(view().targets[1].allocatedCents, 12500);
  f.finish(703, 86);
  await f.tick(6);
  assert.equal(view().state, 'achieved');
  assert.equal(f.events.length, 0);
  assert.equal(view().committedCents, 37500);
  f.restart();
  await f.tick(6);
  assert.equal(f.posts.length, 3);
  assert.equal(view().targets[0].status, 'winner');
  assert.ok(
    view().frames.every(
      (x) =>
        x.committedCents + x.reservedCents <= x.budgetCents &&
        x.targets.reduce((a, t) => a + t.allocatedCents, 0) <= x.budgetCents,
    ),
  );
});

async function fundedPair(s) {
  s.launch();
  await s.f.tick(18);
  const funded = s.view().targets.filter((t) => t.campaignId);
  assert.equal(funded.length, 2);
  assert.ok(funded.every((t) => t.experiments.length === 1 && t.experiments[0].stage === 'tracking'));
  return funded.map((t) => t.experiments[0].experimentId);
}
test('program: explicit priority after the first measurement survives restart and beats distance ranking', async (t) => {
  const s = portfolio(t),
    { f, act, view } = s;
  const [first, second] = await fundedPair(s);
  f.finish(first, 75);
  await f.tick(4);
  assert.equal(view().targets[0].latest, 75);
  assert.equal(f.posts.length, 2);
  act('prioritize', { targetId: 'M2' });
  assert.equal(view().priority, 'M2');
  f.restart();
  assert.equal(view().priority, 'M2');
  f.finish(second, 53);
  await f.tick(20);
  assert.equal(f.posts.length, 3, view().title);
  assert.equal(f.posts[2].body.origin.experiment_id, second);
  assert.equal(f.posts[2].body.origin.update_id, 'v1');
  assert.equal(view().committedCents, 37500);
  assert.equal(view().reservedCents, 0);
  assert.equal(view().targets[1].committedCents, 25000);
  assert.equal(view().priority, undefined);
  assert.equal(f.events.length, 0);
});
test('program: a revised peer measurement freezes a reserved round before any new draft', async (t) => {
  const s = portfolio(t),
    { f, view, act } = s;
  const [leader, peer] = await fundedPair(s);
  f.finish(leader, 72);
  f.finish(peer, 52);
  let reserved;
  for (let i = 0; i < 20 && !reserved; i++) {
    await f.tick();
    reserved = f.service.campaign
      .list()
      .find((p) => p.branches.some((b) => b.round === 2 && b.stage === 'reserved'));
  }
  assert.ok(reserved, 'no second generation reservation');
  assert.equal(f.posts.length, 2);
  f.finish(peer, 90, 2);
  f.restart();
  await f.tick(12);
  assert.equal(view().state, 'attention', view().title);
  assert.equal(view().issue, 'source');
  assert.equal(view().committedCents, 25000);
  assert.equal(f.posts.length, 2);
  assert.equal(f.events.length, 1);
  assert.throws(() => act('resume'));
  f.restart();
  await f.tick(5);
  assert.equal(f.posts.length, 2);
  assert.equal(f.events.length, 1);
  act('stop');
  assert.equal(view().reservedCents, 0);
  assert.equal(view().state, 'stopped');
});
test('program: no literature never invents hypotheses, targets, calls or charges after restart', async (t) => {
  const { f, launch, view, act } = portfolio(t);
  f.engine.searchDirection = async () => ({ papers: [], source: 'empty' });
  f.restart();
  launch();
  await f.tick(5);
  f.restart();
  await f.tick(5);
  assert.equal(view().state, 'attention');
  assert.equal(view().issue, 'papers');
  for (const items of [
    view().papers,
    view().hypotheses,
    view().targets,
    f.posts,
    f.reviews,
    f.explorations,
    f.service.campaign.list(),
  ])
    assert.deepEqual(items, []);
  assert.equal(view().reservedCents + view().committedCents, 0);
  assert.equal(f.events.length, 1);
  assert.throws(() => act('resume'));
});
test('program: authorization is mandatory, bounded and cannot contain browser-supplied research artifacts', async (t) => {
  const { f, launch, view, act } = portfolio(t);
  for (const edit of [
    { topic: '' },
    { topic: '方向\n建议' },
    { topic: 'https://catalog.invalid' },
    { metric: 'other' },
    { goal: { operator: 'x', value: 85 } },
    { goal: { operator: 'gte', value: 101 } },
    { budgetCents: 12499 },
    { budgetCents: 123456.78 },
    { budgetCents: 1e11 },
    { maxProjects: 4 },
    { maxProjects: 0 },
    { maxRounds: 9 },
    { maxRounds: -1 },
    { campaignId: randomUUID() },
    { targets: [] },
    { papers: [] },
    { prices: [12500] },
    { model: 'unverified' },
  ])
    assert.throws(() => launch({ ...blueprint, ...edit }));
  for (const edit of [{ id: 'old' }, { price: 1 }, { confirmed: false }, { confirmed: 'yes' }])
    assert.throws(() => launch(blueprint, edit));
  assert.equal(view(), undefined);
  f.env.SYNAPSE_STATION_PROGRAM_ENABLED = '0';
  f.restart();
  assert.throws(() => launch());
  f.env.SYNAPSE_STATION_PROGRAM_ENABLED = '1';
  f.restart();
  const id = launch().id;
  assert.equal(launch().id, id);
  assert.throws(() => launch({ ...blueprint, budgetCents: 100000 }));
  assert.throws(() => launch(blueprint, { id: randomUUID() }));
  assert.throws(() => act('stop', { confirmed: false }));
  assert.throws(() => act('budget', { rev: 0, budgetCents: 150000 }));
  assert.throws(() => act('budget', { budgetCents: 1000 }));
  assert.equal(view().budgetCents, blueprint.budgetCents);
  assert.equal(f.posts.length, 0);
});
test('program: a campaign ID cannot be reused as a direction ID', (t) => {
  const { f, launch, view } = portfolio(t);
  f.start();
  assert.throws(() => launch());
  assert.equal(view(), undefined);
});
test('program: a direction ID cannot be reused as a standalone campaign ID', (t) => {
  const { f, launch } = portfolio(t);
  launch();
  f.restart();
  assert.throws(() => f.start());
  assert.equal(f.service.campaign.list().length, 0);
});
test('program: temporary discovery model outage can resume without recreating the authorization', async (t) => {
  const { f, launch, view, act } = portfolio(t),
    review = f.models.review;
  f.models.review = async () => {
    throw Error('private diagnostic');
  };
  launch();
  await f.tick(5);
  assert.equal(view().state, 'attention');
  assert.equal(view().issue, 'discovery');
  assert.equal(f.posts.length, 0);
  assert.equal(f.events.length, 1);
  assert.doesNotMatch(JSON.stringify(view()), /private diagnostic/);
  f.models.review = review;
  f.restart();
  act('resume');
  await f.tick(20);
  assert.equal(view().state, 'running', view().title);
  assert.equal(view().committedCents, 25000);
  assert.equal(f.posts.length, 2);
  assert.equal(f.events.length, 1);
});
test('program: a transient child review outage resumes through its owner and keeps existing charges', async (t) => {
  const s = portfolio(t),
    { f, view, act } = s,
    review = f.models.review;
  const [leader, peer] = await fundedPair(s);
  f.models.review = async () => {
    throw Error('temporary model failure');
  };
  f.finish(leader, 73);
  f.finish(peer, 58);
  await f.tick(24);
  assert.equal(view().state, 'attention');
  assert.equal(view().issue, 'models');
  assert.equal(f.posts.length, 2);
  assert.equal(f.events.length, 1);
  const failed = f.service.campaign.list().find((c) => c.state === 'attention');
  assert.ok(failed);
  assert.throws(() =>
    f.service.campaign.action(failed.id, { action: 'resume', confirmed: true, rev: failed.rev }),
  );
  f.models.review = review;
  f.restart();
  act('resume');
  await f.tick(20);
  assert.equal(f.posts.length, 3, view().title);
  assert.equal(f.posts[2].body.origin.experiment_id, leader);
  assert.equal(view().committedCents, 37500);
  assert.equal(f.events.length, 1);
});

test('program: failed allocation commit freezes writes, then persists the pause before explicit recovery', async (t) => {
  const s = portfolio(t),
    { f, view, act } = s;
  const [leader, peer] = await fundedPair(s);
  const original = f.service.store.saveProgram;
  let failed = false;
  f.service.store.saveProgram = (g, updates, ...rest) => {
    if (failed || updates.some((project) => project.budgetCents > 12500)) {
      failed = true;
      throw Error('storage unavailable');
    }
    return original(g, updates, ...rest);
  };
  f.finish(leader, 70);
  f.finish(peer, 60);
  await f.tick(12);
  assert.equal(failed, true);
  assert.equal(view().state, 'attention');
  assert.equal(view().issue, 'storage');
  assert.equal(f.posts.length, 2);
  assert.equal(view().committedCents, 25000);
  assert.equal(view().reservedCents, 0);
  const accounts = f.service.store.campaigns();
  assert.ok(accounts.every((project) => project.budgetCents === 12500));
  f.service.store.saveProgram = original;
  await f.tick(5);
  assert.equal(view().state, 'attention');
  assert.equal(view().issue, 'service');
  assert.equal(f.posts.length, 2);
  f.restart();
  await f.tick(4);
  assert.equal(view().state, 'attention');
  assert.equal(f.posts.length, 2);
  act('resume');
  await f.tick(18);
  assert.equal(f.posts.length, 3);
  assert.equal(f.posts[2].body.origin.experiment_id, leader);
  assert.equal(view().committedCents, 37500);
  assert.equal(view().reservedCents, 0);
});
test('program: a held peer with no previous measurement can reach the goal and preempt a reserved POST', async (t) => {
  const { f, launch, view, act } = portfolio(t);
  launch();
  for (
    let i = 0;
    i < 12 && f.service.campaign.list().filter((c) => c.reservedCents === 12500).length < 2;
    i++
  )
    await f.tick();
  assert.equal(f.service.campaign.list().filter((c) => c.reservedCents === 12500).length, 2);
  assert.equal(f.posts.length, 0);
  // One reservation waits while the first watch is linked. Swap the held
  // project after the first receipt, before the sibling dispatches.
  act('hold', { targetId: 'M2' });
  await f.tick(6);
  assert.equal(f.posts.length, 1);
  assert.equal(view().reservedCents, 12500);
  const first = view().targets[0].experiments[0];
  assert.equal(first.stage, 'tracking');
  assert.equal(first.actual, undefined);
  act('hold', { targetId: 'M1' });
  act('unhold', { targetId: 'M2' });
  f.finish(first.experimentId, 91);
  await f.tick(12);
  assert.equal(f.posts.length, 1);
  assert.equal(view().state, 'achieved', view().title);
  assert.equal(view().targets[0].latest, 91);
  assert.equal(view().committedCents, 12500);
  assert.equal(view().reservedCents, 0);
  f.restart();
  await f.tick(5);
  assert.equal(f.posts.length, 1);
  assert.equal(f.events.length, 0);
});
test('program: scoring is reevaluated after regression across three live projects and exhausted budget needs a grant', async (t) => {
  const { f, view, launch, act } = portfolio(t);
  launch({ ...blueprint, maxProjects: 3 });
  await f.tick(25);
  assert.equal(f.posts.length, 3, view().title);
  const ids = view().targets.map((t) => t.experiments[0].experimentId);
  [71, 62, 66].forEach((v, i) => f.finish(ids[i], v));
  await f.tick(22);
  assert.equal(f.posts.length, 4);
  assert.equal(f.posts[3].body.origin.experiment_id, ids[0]);
  f.finish(704, 55);
  await f.tick(22);
  assert.equal(f.posts.length, 5);
  assert.equal(f.posts[4].body.origin.experiment_id, ids[2]);
  assert.deepEqual(
    view().frames.flatMap((f) => (f.allocation ? [f.allocation.target] : [])),
    ['M1', 'M3'],
  );
  f.finish(705, 73);
  await f.tick(16);
  assert.equal(view().issue, 'budget');
  assert.equal(view().committedCents, 62500);
  act('budget', { budgetCents: 75000 });
  await f.tick(6);
  assert.equal(f.posts.length, 5);
  act('resume');
  await f.tick(18);
  assert.equal(f.posts.length, 6);
  assert.equal(f.posts[5].body.origin.experiment_id, 705);
  assert.equal(view().committedCents, 75000);
});
test('program: missing paper references stop at the last committed checkpoint and do not trigger an endless search', async (t) => {
  const { f, view, launch } = portfolio(t);
  const screen = f.engine.screenDirection;
  let calls = 0;
  f.engine.screenDirection = async () => {
    calls++;
    const data = await screen();
    data.hypotheses[0].paperIds = ['gone'];
    return data;
  };
  f.restart();
  launch();
  await f.tick(9);
  assert.equal(view().issue, 'discovery');
  assert.equal(view().targets.length, 0);
  assert.equal(f.posts.length, 0);
  assert.equal(calls, 1);
});
test('program: interrupted pre-screening does not overwrite revised budget or duplicate children', async (t) => {
  const { f, view, act, launch } = portfolio(t);
  const screen = f.engine.screenDirection;
  let complete;
  f.engine.screenDirection = () =>
    new Promise((resolve) => {
      complete = resolve;
    });
  f.restart();
  launch();
  await f.tick(4);
  assert.equal(view().state, 'screening');
  act('budget', { budgetCents: 12500 });
  complete(await screen());
  await flush();
  f.engine.screenDirection = screen;
  f.restart();
  await f.tick(14);
  assert.equal(view().budgetCents, 12500);
  assert.equal(f.posts.length, 1);
  assert.equal(view().targets.filter((t) => t.campaignId).length, 1);
  assert.equal(f.events.length, 0);
});
