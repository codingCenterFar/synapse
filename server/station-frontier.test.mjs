import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate as flush } from 'node:timers/promises';
import { build } from 'esbuild';
import { reproduce } from './station-frontier.mjs';
import { createScheduler } from './station-service.mjs';

// Compare a separately compiled browser target to the actual station
// worker. Only fixed test modules enter the bundle, never imported data.
const fixture = await build({
  stdin: {
    contents: `
   export {exampleSources} from './src/frontier/import-data';
   export {processCorpus} from './src/frontier/process';
   export {verifyFrontier} from './src/frontier/verify';
 `,
    resolveDir: process.cwd(),
  },
  bundle: true,
  write: false,
  platform: 'browser',
  target: 'es2022',
  format: 'esm',
  minify: true,
});
const client = await import(
  'data:text/javascript;base64,' + Buffer.from(fixture.outputFiles[0].contents).toString('base64')
);
function selection(derive = false) {
  const sources = structuredClone(client.exampleSources);
  const marks = { [sources[0].id]: 'pin' };
  const base = client.processCorpus(sources, marks).findings.find((f) => f.sourceIds.includes(sources[0].id));
  assert.ok(base?.designs.length >= 2);
  const expansions = derive ? [{ finding: base.id, parent: base.designs[0].id }] : [];
  const finding = client.processCorpus(sources, marks, expansions).findings.find((f) => f.id === base.id);
  const designs = derive
    ? finding.designs.filter((d) => d.derivedFrom === base.designs[0].id)
    : finding.designs;
  assert.ok(designs.length >= 2);
  return {
    sources,
    marks,
    expansions,
    findingId: finding.id,
    designIds: designs.slice(0, 2).map((d) => d.id),
  };
}
test('browser graph, derived structures and server reproduction agree without copying documents or readings', async () => {
  for (const derived of [false, true]) {
    const seed = selection(derived);
    const expected = client.verifyFrontier(seed);
    const data = await reproduce(JSON.parse(JSON.stringify(seed)));
    assert.deepEqual(data, expected);
    assert.equal(data.targets.length, 2);
    assert.deepEqual(
      data.targets.map((x) => x.id),
      seed.designIds,
    );
    assert.ok(
      data.targets.every((t) => t.refs.length && t.refs.every((id) => data.papers.some((p) => p.id === id))),
    );
    assert.doesNotMatch(JSON.stringify(data), /"(?:reading|value|keywords|text|experiments|actual)"\s*:/);
    assert.ok(seed.sources.every((s) => !s.text || !JSON.stringify(data).includes(s.text)));
    if (derived) await assert.rejects(reproduce({ ...seed, expansions: [] }));
  }
});
test('worker never accepts arbitrary structures, forged source IDs, excluded parents or substituted selections', async () => {
  const seed = selection();
  const requests = [
    { ...seed, targets: [{ smiles: 'CCO' }] },
    { ...seed, findingId: 'unknown' },
    { ...seed, designIds: [seed.designIds[0], 'unknown'] },
    { ...seed, designIds: [seed.designIds[0], seed.designIds[0]] },
    { ...seed, marks: { unknown: 'pin' } },
    { ...seed, marks: Object.fromEntries(seed.sources.map((s) => [s.id, 'exclude'])) },
    { ...seed, sources: seed.sources.map((s) => ({ ...s, smiles: [] })) },
    { ...seed, sources: seed.sources.map((s, i) => (i ? s : { ...s, reference: 'forged' })) },
    { ...seed, sources: [...seed.sources, seed.sources[0]] },
    { ...seed, sources: seed.sources.map((s, i) => (i ? s : { ...s, smiles: ['C.C'] })) },
  ];
  for (const value of requests) {
    assert.throws(() => client.verifyFrontier(value));
    await assert.rejects(reproduce(value), /invalid/);
  }
});
test('worker busy lock is released after rejected and completed verifications', async () => {
  const seed = selection();
  const pending = reproduce(seed);
  await assert.rejects(reproduce(seed), /busy/);
  await pending;
  await assert.rejects(reproduce(null), /invalid/);
  assert.equal((await reproduce(seed)).findingId, seed.findingId);
});
test('launch consumes only the reproduced selection, persists its evidence and never treats imported measurements as fresh results', async (t) => {
  const seed = selection();
  const data = await reproduce(seed);
  const dir = mkdtempSync(join(tmpdir(), 'synapse-frontier-'));
  const posts = [],
    reviews = [];
  const rows = new Map();
  const buildStation = () =>
    createScheduler({
      env: {
        SYNAPSE_STATION_DIR: dir,
        SYNAPSE_STATION_ROUND_CAP_CENTS: '12500',
        SYNAPSE_STATION_CAMPAIGN_ENABLED: '1',
        SYNAPSE_STATION_PROGRAM_ENABLED: '1',
        SYNAPSE_ACCS_ORIGIN: 'http://127.0.0.1:55012',
        SYNAPSE_ACCS_TOKEN: randomUUID(),
        SYNAPSE_ACCS_RESULT_PATH: '/base-api/experiment/results/?experiment_id={id}',
      },
      submitter: {
        configured: true,
        canLookup: false,
        identity: 'fixture',
        validate: () => {},
        async create(req) {
          const id = 501 + posts.length;
          posts.push(req.body);
          const code = 'TEST-' + id;
          rows.set(id, {
            experimentId: id,
            code,
            version: 1,
            terminal: false,
            batchId: null,
            completedAt: null,
            updatedAt: 1,
            status: 'DRAFT',
            stepTotal: 0,
            steps: [],
            resultState: 'pending',
            forecasts: [],
            results: [],
          });
          return { experimentId: id, code, version: 1 };
        },
      },
      engine: {
        async exploreCampaign({ target, source, directions }) {
          const path = 'fixture-' + target.smiles;
          return [
            {
              path,
              score: 81,
              steps: 1,
              exact: 1,
              title: '测试路线',
              direction: directions[0],
              plan: { id: randomUUID(), result: { source: 'api', routeProvider: source } },
              seed: { target: { covered: 1, total: 1, exact: 1 }, goal: { target }, path },
            },
          ];
        },
        submission(plan, seed) {
          return { plan_id: plan.id, target: seed.goal.target, steps: [{ id: 'test-1' }] };
        },
      },
      models: {
        list: () => [{ id: 'S1', profileId: 'one', model: 'offline', skills: ['review', 'literature'] }],
        close() {},
        async review(id, q) {
          reviews.push(q);
          return { choice: 'Evidence', text: '核对资料来源' };
        },
      },
      bound: {
        intranet: false,
        async request(path) {
          const record = rows.get(Number(path.split('/').at(-2)));
          return Response.json(record);
        },
      },
      notifier: { configured: false },
    });
  let service = buildStation();
  t.after(() => {
    service.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const body = {
    id: randomUUID(),
    input: {
      topic: data.title,
      goal: { value: 80, operator: 'gte' },
      metric: 'yield',
      budgetCents: 25000,
      maxRounds: 2,
      maxProjects: 2,
    },
    confirmed: true,
    price: 12500,
  };
  const launch = (extra = {}, input = {}) =>
    service.campaign.programs.launch({ ...body, ...extra, input: { ...body.input, ...input } }, data);
  assert.throws(() => launch({ confirmed: false }));
  assert.throws(() => launch({}, { topic: '替代方向' }));
  assert.throws(() => launch({}, { maxProjects: 3 }));
  assert.throws(() => launch({}, { targets: data.targets }));
  assert.deepEqual(launch(), { id: body.id });
  assert.deepEqual(launch(), { id: body.id });
  const tick = async () => {
    for (let i = 0; i < 22; i++) {
      service.tick();
      await flush();
    }
  };
  await tick();
  const [live] = service.campaign.programs.list();
  assert.equal(live.findingId, data.findingId);
  assert.equal(live.committedCents, 25000, live.title);
  assert.equal(live.reservedCents, 0);
  assert.deepEqual(live.papers, data.papers);
  assert.deepEqual(live.targets.map((t) => t.designId).sort(), seed.designIds.slice().sort());
  assert.equal(posts.length, 2);
  assert.ok(
    live.targets.every(
      (t) => t.latest === undefined && t.experiments.length === 1 && t.experiments[0].stage === 'tracking',
    ),
  );
  assert.deepEqual(posts.map((x) => x.target.smiles).sort(), data.targets.map((t) => t.smiles).sort());
  assert.ok(seed.sources.every((s) => !JSON.stringify(reviews).includes(s.reference)));
  assert.equal(reviews.length, 3);
  service.close();
  service = buildStation();
  await tick();
  assert.equal(service.campaign.programs.list()[0].findingId, data.findingId);
  assert.equal(posts.length, 2);
});
