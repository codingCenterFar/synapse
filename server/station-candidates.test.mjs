// Run npm run station:build before these tests. The deterministic fixtures
// exercise the same service boundary as the optional bundled-model check.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { campaignTarget, exploreCampaign, restorePlan, submission, forNext } from './station-kernel.mjs';

function search(bridge, extra = {}, signal = new AbortController().signal, log = () => {}) {
  return exploreCampaign(
    {
      target: campaignTarget('CCO'),
      source: 'intranet',
      directions: ['Evidence', 'Steps', 'Materials'],
      exclude: [],
      limit: 3,
      round: 1,
      ...extra,
    },
    signal,
    log,
    bridge,
  );
}

function mock({
  routes = ['CC', 'C(C)', 'C', 'O'],
  drop = [],
  partial = [],
  faults = [],
  offline = false,
} = {}) {
  const calls = [];
  let active = 0,
    peak = 0;
  const bridge = {
    intranet: true,
    async request(path, init) {
      const body = JSON.parse(init.body);
      calls.push({ path, body });
      active++;
      peak = Math.max(peak, active);
      try {
        await wait(4, undefined, { signal: init.signal });
        if (path === '/__synapse/evidence') {
          if (offline) return Response.json({}, { status: 503 });
          const { resultId, routeId, steps } = body;
          return Response.json({
            version: 1,
            resultId,
            routeId,
            steps: steps.map((step) => {
              const input = step.inputs[0],
                empty = drop.includes(input);
              return {
                reactionId: step.reactionId,
                topic: 'fixture',
                model: 'fixture',
                retrievedAt: new Date().toISOString(),
                neighbors: empty ? 0 : 1,
                patents: empty
                  ? []
                  : [
                      {
                        id: 'US1000000',
                        row: 1,
                        match: partial.includes(input) ? 'analog' : 'exact',
                        similarity: partial.includes(input) ? 0.5 : 1,
                        conditions: {},
                      },
                    ],
                papers: [],
                predictions: [],
                state: empty ? 'empty' : 'weak',
                literature: 'empty',
              };
            }),
          });
        }
        const key = body.options.strategy;
        if (faults.includes(key)) throw Error('private adapter detail');
        return Response.json({
          id: 'batch-' + key,
          source: 'api',
          createdAt: new Date().toISOString(),
          model: { name: 'test', version: 'test', dataset: 'test', stock: 'test', elapsedMs: 3 },
          routes: routes.map((smiles, i) => ({
            id: key + '-route-' + i,
            name: '测试路线 ' + i,
            duration: '未预测',
            score: 89 - i,
            availability: 100,
            description: '仅用于测试',
            steps: 1,
            model: { solved: true, matched: 1, total: 1 },
            nodes: [
              { id: key + '-target', kind: 'target', name: 'T', smiles: body.input.smiles },
              { id: 'input', kind: 'starting', name: 'I', smiles, referenceStock: true },
            ],
            edges: [{ id: 'edge', source: 'input', target: key + '-target', label: '' }],
            reactions: [
              {
                id: 'reaction-' + key,
                name: '测试关系',
                description: '',
                inputs: ['input'],
                output: key + '-target',
                prediction: { template: 1, prior: 0.5, filter: 0.5 },
              },
            ],
          })),
        });
      } finally {
        active--;
      }
    },
  };
  return { bridge, calls, peak: () => peak };
}

test('server resolves names by chemical identity and rejects malformed, multiple and non-SMILES inputs', () => {
  assert.equal(campaignTarget(' C1=CC=CC=C1 ').name, '苯');
  assert.equal(campaignTarget('CCO').formula, 'C2H6O');
  for (const value of [
    undefined,
    {},
    '',
    'aspirin',
    'CCO>C>CO',
    'CC.O',
    'C1CC',
    'C((C))',
    'CC(=O',
    'CCO extra',
  ])
    assert.throws(() => campaignTarget(value));
});
test('parallel retrieval deduplicates equivalent structures before looking up evidence and round-trips every selected source', async () => {
  const { bridge, calls, peak } = mock();
  const rows = await search(bridge, { target: { name: 'forged', smiles: 'CCO' } });
  assert.equal(peak(), 2);
  assert.equal(rows.length, 3);
  assert.equal(new Set(rows.map((r) => r.path)).size, 3);
  assert.deepEqual(
    rows.map((r) => r.direction),
    ['Evidence', 'Steps', 'Materials'],
  );
  assert.equal(calls.filter((r) => r.path === '/__synapse/evidence').length, 3);
  assert.ok(
    calls.filter((r) => r.path === '/__synapse/route-provider').every((r) => r.body.input.name !== 'forged'),
  );
  for (const { plan, seed, path, exact } of JSON.parse(JSON.stringify(rows))) {
    const restored = restorePlan(plan, seed);
    const draft = submission(plan, seed);
    assert.equal(plan.result.routeProvider, 'intranet');
    assert.equal(restored.target.exact, exact);
    assert.equal(forNext(plan, seed).path, path);
    assert.equal(draft.route_id, seed.target.routeId);
    assert.deepEqual(draft.steps[0].sources, ['US1000000']);
    assert.equal(draft.steps.length, 1);
    assert.ok(!('nodes' in draft || 'operations' in draft || 'parameters' in draft));
  }
});
test('a later candidate with full matches wins and an excluded route is never recycled', async () => {
  const { bridge } = mock({ routes: ['CC', 'C', 'O'], partial: ['CC'], drop: ['C'] });
  const first = await search(bridge, { limit: 1, directions: ['Evidence'] });
  assert.equal(first[0].seed.target.candidate, 3);
  const second = await search(bridge, { exclude: [first[0].path], directions: ['Steps'], round: 2 });
  assert.equal(second.length, 1);
  assert.equal(second[0].direction, 'Steps');
  assert.equal(second[0].exact, 0);
  assert.equal(second[0].seed.target.candidate, 1);
  assert.deepEqual(await search(bridge, { exclude: [first[0].path, second[0].path], round: 3 }), []);
});
test('explicit local and intranet sources never cross; unsupported or malformed options make no request', async () => {
  const { bridge, calls } = mock();
  for (const opts of [
    { source: 'demo' },
    { limit: 13 },
    { round: -1 },
    { directions: ['invented'] },
    { exclude: ['route-id'] },
  ]) {
    await assert.rejects(search(bridge, opts));
  }
  await assert.rejects(search({ ...bridge, intranet: false }), /未配置/);
  assert.equal(calls.length, 0);
  const rows = await search(bridge, { source: 'local', directions: [], limit: 2 });
  assert.ok(rows.every((r) => r.plan.result.routeProvider === 'local'));
  assert.ok(calls.every((c) => ['/__synapse/evidence', '/__synapse/retro'].includes(c.path)));
  assert.deepEqual(
    new Set(calls.filter((c) => c.path === '/__synapse/retro').map((r) => r.body.options.strategy)),
    new Set(['balanced', 'shortest', 'available']),
  );
});
test('preserve working channels but distinguish a real empty response from failure of all providers', async () => {
  const faults = ['balanced', 'shortest', 'available'];
  await assert.rejects(
    search(mock({ faults }).bridge),
    (e) => /路线推理/.test(e.message) && !e.message.includes('private'),
  );
  await assert.rejects(search(mock({ offline: true }).bridge), /证据服务/);
  assert.deepEqual(await search(mock({ routes: [] }).bridge), []);
  const good = await search(mock({ faults: ['balanced'] }).bridge);
  assert.ok(good.length && good.every((r) => r.direction !== 'Evidence'));
});
test('stop prevents subsequent evidence requests and never returns an incomplete plan', async () => {
  const { bridge, calls } = mock(),
    ctrl = new AbortController();
  await assert.rejects(
    search(bridge, {}, ctrl.signal, (stage) => {
      if (stage.includes('去重')) ctrl.abort();
    }),
    { name: 'AbortError' },
  );
  assert.ok(calls.every((r) => r.path !== '/__synapse/evidence'));
});

test(
  'optional real bundled local model and evidence index produce two aspirin candidates and a distinct descendant',
  { skip: process.env.SYNAPSE_TEST_CAMPAIGN_LOCAL !== '1', timeout: 160000 },
  async () => {
    const { Readable } = await import('node:stream');
    const { EventEmitter } = await import('node:events');
    const handlers = new Map();
    for (const module of ['retro', 'evidence']) {
      const { default: plugin } = await import('./' + module + '.mjs');
      plugin().configureServer({ middlewares: { use: (fn) => handlers.set('/__synapse/' + module, fn) } });
    }
    const bridge = {
      intranet: false,
      request(path, init) {
        const req = Readable.from([init.body]);
        req.headers = { 'content-type': 'application/json', host: '127.0.0.1', origin: 'http://127.0.0.1' };
        req.socket = { remoteAddress: '127.0.0.1' };
        req.url = path;
        req.method = 'POST';
        return new Promise((resolve, reject) => {
          const res = new EventEmitter();
          const abort = () => {
            res.destroyed = true;
            res.emit('close');
            reject(init.signal.reason);
          };
          init.signal.addEventListener('abort', abort, { once: true });
          res.setHeader = () => {};
          res.end = (value) => {
            init.signal.removeEventListener('abort', abort);
            res.writableEnded = true;
            res.emit('close');
            resolve(
              new Response(value, {
                status: res.statusCode,
                headers: { 'content-type': 'application/json' },
              }),
            );
          };
          handlers
            .get(path)(req, res, () => reject(Error('意外路径')))
            .catch(reject);
        });
      },
    };
    const base = { target: campaignTarget('CC(=O)Oc1ccccc1C(=O)O'), source: 'local' };
    const first = await search(bridge, { ...base, limit: 2 });
    assert.equal(first.length, 2);
    const next = await search(bridge, { ...base, limit: 1, exclude: first.map((c) => c.path), round: 2 });
    assert.equal(next.length, 1);
    const all = [...first, ...next];
    assert.equal(new Set(all.map((c) => c.path)).size, 3);
    for (const { plan, seed } of JSON.parse(JSON.stringify(all))) {
      const body = submission(plan, seed);
      assert.equal(plan.result.routeProvider, 'local');
      assert.equal(restorePlan(plan, seed).target.exact, body.steps.length);
      assert.ok(body.steps.every((step) => step.sources.length > 0));
    }
  },
);
