import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { screenDirection, searchDirection, validateTargets } from './station-discovery.mjs';
import { validateCatalog } from './scholar.mjs';
import { campaignTarget, moleculeIdentity } from './station-kernel.mjs';

const input = { topic: '芳香酯的绿色合成', metric: 'yield', goal: { operator: 'gte', value: 80 } };
const controller = new AbortController();
const signal = controller.signal;
const catalog = async (name) =>
  JSON.parse(await readFile(new URL('./catalog/' + name + '.json', import.meta.url), 'utf8'));
const localData = existsSync(new URL('./models/evidence/train.csv', import.meta.url));
const local = { skip: localData ? false : 'Local pinned training data unavailable' };
test('offline search returns authentic, deduplicated title metadata and identical bilingual topics', async () => {
  const records = validateCatalog(await catalog('papers'));
  const zh = await searchDirection(input.topic, signal);
  const en = await searchDirection('Green synthesis of aromatic esters', signal);
  assert.deepEqual(en, zh);
  assert.equal(zh.papers.length, 6);
  assert.equal(new Set(zh.papers.map((p) => p.doi)).size, 6);
  assert.match(zh.source, /OpenAlex/);
  for (const p of zh.papers) {
    const matches = records.get(p.topic);
    assert.ok(
      matches.some(
        (r) => p.doi === r.doi && p.title === r.title && p.year === r.year && p.journal === r.journal,
      ),
    );
    assert.ok(['esterification', 'acetylation'].includes(p.topic));
  }
});
test('specific aliases only; unsupported, negated, mixed and path-like requests fail closed', async () => {
  for (const query of [
    '酰胺类的合成路线',
    '芳香醚的低成本合成',
    'Alcohol oxidation',
    'Low-cost synthesis of aromatic ethers',
  ]) {
    assert.ok((await searchDirection(query, signal)).papers.length > 0, query);
  }
  for (const topic of [
    '未知',
    '非芳香酯',
    '不要研究芳香醚',
    '芳香酯和酰胺',
    'esterases',
    '../esters',
    'antimicrobial aromatic esters',
    'http://localhost/amide',
  ]) {
    const search = await searchDirection(topic, signal);
    assert.deepEqual(search.papers, [], topic);
    assert.deepEqual(await screenDirection(search, { ...input, topic }, signal, () => assert.fail(), {}), {
      targets: [],
      hypotheses: [],
    });
  }
});
test('invalid dataset references, extra fields and ambiguous aliases reject the entire index', async () => {
  const data = await catalog('targets');
  assert.equal(validateTargets(data).families.length, data.families.length);
  for (const edit of [
    (d) => (d.revision = 'alternate'),
    (d) => (d.families[0].topics[0] = 'other'),
    (d) => d.families[0].aliases.push('AMIDES'),
    (d) => (d.families[1].targets[0].row = 0),
    (d) => (d.families[1].targets[0].smiles = 'CC.C'),
    (d) => (d.families[1].targets[0].url = 'https://example.invalid'),
  ]) {
    const copy = structuredClone(data);
    edit(copy);
    assert.throws(() => validateTargets(copy));
  }
});
test('cannot substitute new papers after the search or continue after cancellation', async () => {
  const search = await searchDirection(input.topic, signal);
  await assert.rejects(
    screenDirection({ ...search, revision: 'different' }, input, signal, () => assert.fail(), {}),
  );
  search.papers[0].title = 'forged';
  await assert.rejects(screenDirection(search, input, signal, () => assert.fail(), {}));
  await assert.rejects(searchDirection(input.topic, AbortSignal.abort()), { name: 'AbortError' });
});
// Only the route response is a fixture. Read every real local product
// identity and citation, and verify that no fixtures turn into outcomes.
const fixture = {
  campaignTarget,
  moleculeIdentity,
  async exploreCampaign({ target, directions, source }) {
    const row = {
      direction: directions[0],
      path: 'path',
      score: 75,
      steps: 2,
      exact: 1,
      seed: {
        target: { covered: 2, total: 2, exact: 1, stock: true, availability: 75 },
        path: 'path',
        goal: { target },
      },
      plan: { result: { source: 'api', routeProvider: source } },
    };
    return [
      row,
      row,
      {
        ...row,
        path: 'other',
        exact: 0,
        seed: { ...row.seed, path: 'other', target: { ...row.seed.target, exact: 0 } },
      },
    ];
  },
};
test(
  'all bundled families have verifiable USPTO product rows and form measurable, unfunded hypotheses',
  local,
  async () => {
    for (const f of (await catalog('targets')).families) {
      const lookup = await searchDirection(f.name, signal);
      const v = await screenDirection(lookup, { ...input, topic: f.name }, signal, () => {}, {
        engine: fixture,
        bound: { intranet: false },
        directions: ['Evidence', 'Steps', 'Materials'],
      });
      assert.equal(v.targets.length, 3);
      assert.equal(v.hypotheses.length, 3);
      for (const t of v.targets) {
        const h = v.hypotheses.find((h) => h.id === t.hypothesisId);
        assert.ok(h.paperIds.length && h.paperIds.every((id) => lookup.papers.some((p) => p.id === id)));
        assert.match(h.text, /80%/);
        assert.match(t.basis, /预检 2 条不同路径/);
        assert.equal(t.status, 'shortlist');
        assert.equal(t.allocatedCents + t.committedCents + t.reservedCents, 0);
        assert.deepEqual(t.experiments, []);
        assert.ok(t.score >= 0 && t.score <= 100);
      }
    }
  },
);
test(
  'empty provider responses never backfill demo targets; failures and empty matches remain distinct',
  local,
  async () => {
    const lookup = await searchDirection(input.topic, signal);
    const screen = (exploreCampaign) =>
      screenDirection(lookup, input, signal, () => {}, {
        engine: { ...fixture, exploreCampaign },
        bound: { intranet: true },
      });
    assert.deepEqual(await screen(async () => []), { targets: [], hypotheses: [] });
    await assert.rejects(
      screen(async () => {
        throw Error('private details');
      }),
      /预筛服务/,
    );
  },
);
