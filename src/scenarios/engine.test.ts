import { describe, it, expect } from 'vitest';
import {
  activeProcessFilterCount,
  blankRules,
  buildAtlas,
  condition,
  pin,
  relief,
  routeProfileKey,
  scanImpact,
  setProcessFilter,
  solve,
  type PortfolioChemistryIntel,
  type Target,
} from './engine';
import { buildInstantPortfolioIntel } from './portfolio-intel';
import { rankCheckQuestions } from './sensitivity';
import { examples, getTargets, chooseTargets } from './sources';
import { createSnapshot, signature, validateSession } from './records';
import { createWorkspaceStore } from '../store/useWorkspace';
import { moleculeIdentity } from '../lib/chemistry';

const atlas = buildAtlas(examples);
const base = blankRules();
const key = atlas.substances.find((s) => s.name === '乙酸酐')!.key;
const buy = condition(base, key, 'buy');
const exclude = condition(base, key, 'exclude');

describe('multi-target counterfactual analysis', () => {
  it('uses chemical identity and counts one hit per route even with repeated nodes', () => {
    expect(atlas.total).toBe(12);
    expect(atlas.substances).toHaveLength(15);
    expect(atlas.substances.find((s) => s.key === key)).toMatchObject({
      targets: 3,
      uses: 7,
      starts: 5,
      essential: 2,
    });
    const r = examples[0].routes[0];
    const repeated = {
      ...r,
      nodes: [...r.nodes, { ...r.nodes[1], id: 'copy', name: '另一名称', smiles: 'CC(OC(C)=O)=O' }],
    };
    const a = buildAtlas([{ ...examples[0], routes: [repeated] }]);
    expect(a.substances.find((s) => s.key === key)).toMatchObject({ uses: 1, starts: 1, aliases: ['另一名称'] });
    expect(moleculeIdentity('C[C@H](O)C(=O)O')).not.toBe(moleculeIdentity('C[C@@H](O)C(=O)O'));
  });
  it('distinguishes sourcing from full exclusion and handles a zero-coverage group', () => {
    const all = solve(atlas, base);
    expect(all).toMatchObject({ covered: 4, combinations: 81, tested: 81, remaining: 12, exact: true });
    expect(all.plan).toMatchObject({ steps: 4, distinct: 6, sharedPairs: 1 });
    expect(all.choices!.independent.sharedPairs).toBe(0);
    expect(all.choices!.supply.availability).toBeGreaterThan(all.plan!.availability);
    const result = solve(atlas, buy);
    expect(result).toMatchObject({ covered: 4, combinations: 6, remaining: 7, exact: true });
    expect(result.plan!.steps).toBe(9);
    expect(result.groups.map((g) => g.passing.length)).toEqual([1, 3, 1, 2]);
    const banned = solve(atlas, exclude);
    expect(banned).toMatchObject({ remaining: 5, covered: 2, combinations: 0, plan: null });
    expect(banned.groups.map((g) => g.passing.length)).toEqual([0, 3, 0, 2]);
    const repair = relief(banned.groups[0], exclude)!;
    expect(repair.next).toEqual(buy);
    expect(solve(atlas, repair.next).covered).toBe(4);
    expect(exclude.conditions[0].mode).toBe('exclude');
  });
  it('matches independent recomputation for each dependency under stacked restrictions', () => {
    for (const rules of [base, buy, { ...exclude, limit: 2 }]) {
      const r = solve(atlas, rules);
      for (const mode of ['buy', 'exclude'] as const) {
        for (const loss of scanImpact(atlas, r.groups, mode)) {
          const existing = rules.conditions.find((c) => c.key === loss.substance.key);
          const alt = solve(
            atlas,
            condition(rules, loss.substance.key, existing?.mode === 'exclude' ? 'exclude' : mode),
          );
          expect(loss.lostRoutes).toBe(r.remaining - alt.remaining);
          expect(loss.lostTargets).toBe(r.covered - alt.covered);
        }
      }
    }
  });
  it('keeps pins local and never relaxes a condition silently', () => {
    const locked = pin({ ...buy, limit: 2 }, examples[0].id, examples[0].routes[0].id);
    const r = solve(atlas, locked);
    expect(r.groups[0].passing).toHaveLength(0);
    expect(r.groups[1].passing).toHaveLength(3);
    const repair = relief(r.groups[0], locked)!;
    expect(repair.actions).toHaveLength(1);
    expect(solve(atlas, repair.next).groups[0].passing.map((c) => c.route.id)).toEqual(['aspirin-direct']);
    expect(locked.conditions).toHaveLength(1);
    const none = solve(buildAtlas([{ ...examples[0], routes: [] }]), base);
    expect(none.plan).toBeNull();
    expect(relief(none.groups[0], base)).toBeNull();
  });
  it('exposes the approximate search without sampling the combination count', () => {
    const large: Target[] = examples.map((t) => ({
      ...t,
      routes: Array.from({ length: 40 }, (_, i) => ({ ...t.routes[i % 3], id: String(i) })),
    }));
    const r = solve(buildAtlas(large), base);
    expect(r.exact).toBe(false);
    expect(r.tested).toBeLessThan(r.combinations);
    expect(r.combinations).toBe(40 ** 4);
    expect(r.plan!.routes).toHaveLength(4);
  });
  it('isolates source batches and rejects stale or conflicting choices', () => {
    expect(() => buildAtlas([examples[0], { ...examples[0], id: 'repeat' }])).toThrow('同一个目标');
    expect(() => buildAtlas([examples[0], { ...examples[1], origin: 'api' }])).toThrow('同一类');
    expect(() => chooseTargets(examples, ['missing'])).toThrow();
    expect(() => buildAtlas([{ ...examples[0], routes: examples[1].routes }])).toThrow();
    expect(() => validateSession(atlas, { ids: [], rules: pin(base, 'unknown', 'unknown') })).toThrow();
    expect(() =>
      validateSession(atlas, { ids: [], rules: { ...base, conditions: [{ key: 'missing', mode: 'buy' }] } }),
    ).toThrow();
  });
  it('moves only the requested demo into history, preserving the editor and the adoption record', () => {
    const store = createWorkspaceStore();
    const before = store.getState().input;
    store.getState().openExample('paracetamol');
    const result = store.getState();
    expect(result.selectedRouteId).toBeNull();
    expect(result.input).toEqual(before);
    expect(result.result?.source).toBe('demo');
    expect(result.history).toHaveLength(1);
    const t = getTargets(result.history).at(-1)!;
    expect(t.id).toBe('batch:' + result.activeBatchId);
    expect(t.routes).toHaveLength(3);
    const sig = signature([t]);
    expect(signature([{ ...t, adopted: t.routes[0].id }])).toBe(sig);
    expect(signature([{ ...t, resultId: 'other' }])).not.toBe(sig);
  });
  it('exports reproducible inputs, failed candidates and the reason for review', () => {
    const state = { ids: examples.map((t) => t.id), focus: key };
    const saved = createSnapshot(
      atlas,
      state,
      exclude,
      solve(atlas, base),
      solve(atlas, exclude),
      '演示复核',
      '需要检查',
    );
    expect(saved.report).toContain('覆盖 2/4');
    expect(saved.report).toContain('乙酸酐是中间体');
    expect(saved.report).toContain('需要检查');
    expect(saved.report).toContain('内置演示');
    expect(saved.report).toContain('preset:aspirin');
    expect(saved.report).not.toContain('undefined');
    expect(validateSession(atlas, JSON.parse(JSON.stringify(saved)))).toEqual(exclude);
  });

  it('supports stocked positive preference, dual consolidate/independent objectives, and mixed-origin mixing', () => {
    const stocked = condition(base, key, 'stock');
    const solvedStocked = solve(atlas, stocked);
    // Positive mode must never exclude any routes or targets
    expect(solvedStocked.remaining).toBe(12);
    expect(solvedStocked.covered).toBe(4);
    expect(solvedStocked.combinations).toBe(81);
    expect(solvedStocked.choices!.consolidate.sharedPairs).toBeGreaterThan(
      solvedStocked.choices!.independent.sharedPairs,
    );
    expect(solvedStocked.choices!.consolidate.stockedHits).toBeGreaterThan(0);

    // Cross-source mixing works explicitly when allowMixedOrigins is true, while default remains strict
    const mixed = buildAtlas([examples[0], { ...examples[1], origin: 'api' }], undefined, {
      allowMixedOrigins: true,
    });
    expect(mixed.groups).toHaveLength(2);
  });

  it('integrates real chemistry CMC bottlenecks, PaRoutes stock filters, relief, and sensitivity priority', () => {
    const instant = buildInstantPortfolioIntel(atlas);
    // Instant client-fallback scale rules must detect Ibuprofen CO toxic gas & Benzene >400°C dehydrogenation
    const ibuCoKey = routeProfileKey('preset:ibuprofen', 'ibuprofen-direct');
    expect(instant.routeProfiles[ibuCoKey]?.hardBottlenecks).toBeGreaterThan(0);

    const noHard = setProcessFilter(base, 'excludeHardBottlenecks', true);
    expect(activeProcessFilterCount(noHard.processFilters)).toBe(1);
    const filtered = solve(atlas, noHard, instant);
    expect(filtered.remaining).toBeLessThan(12);
    const ibuGroup = filtered.groups.find((g) => g.target.id === 'preset:ibuprofen')!;
    expect(ibuGroup.passing.some((c) => c.route.id === 'ibuprofen-direct')).toBe(false);
    // Since all 3 built-in ibuprofen routes use CO carbonylation, relief must suggest relaxing excludeHardBottlenecks
    const ibuRelief = relief(ibuGroup, noHard);
    expect(ibuRelief?.actions.some((a) => a.includes('排除放大硬瓶颈'))).toBe(true);
    expect(ibuRelief?.next).toEqual(base);

    // On targets with bottleneck-free candidates (aspirin, benzene, paracetamol), CMC objective picks 0 hard bottlenecks
    const cleanSubset = buildAtlas(examples.slice(0, 3));
    const subsetIntel = buildInstantPortfolioIntel(cleanSubset);
    const subsetSolved = solve(cleanSubset, noHard, subsetIntel);
    expect(subsetSolved.covered).toBe(3);
    expect(subsetSolved.choices!.cmc.hardBottlenecks).toBe(0);

    // Removing the filter strips processFilters cleanly
    expect(setProcessFilter(noHard, 'excludeHardBottlenecks', false)).toEqual(base);

    // PaRoutes stock filter & sensitivity priority with simulated PaRoutes hits
    const nonStockSub = atlas.substances.find((s) => s.name === '水杨酸')!;
    const stockVerifiedKeys = new Set(
      atlas.substances.filter((s) => s.key !== nonStockSub.key).map((s) => s.key),
    );
    const mockIntel: PortfolioChemistryIntel = {
      ...instant,
      ready: true,
      engine: 'rdkit+uspto',
      stockCatalogSize: 20342,
      stockVerifiedKeys,
      routeProfiles: Object.fromEntries(
        Object.entries(instant.routeProfiles).map(([k, prof]) => {
          const [tid, rid] = k.split('::');
          const cand = atlas.groups
            .find((g) => g.target.id === tid)
            ?.options.find((o) => o.route.id === rid);
          const unverified = cand
            ? [...cand.starting].filter((sk) => !stockVerifiedKeys.has(sk))
            : [];
          return [
            k,
            {
              ...prof,
              stockHits: cand ? cand.starting.size - unverified.length : 0,
              stockTotal: cand ? cand.starting.size : 0,
              unverifiedStartingKeys: unverified,
            },
          ];
        }),
      ),
    };

    const stockOnly = setProcessFilter(base, 'requireReferenceStock', true);
    const stockRes = solve(atlas, stockOnly, mockIntel);
    expect(stockRes.remaining).toBeLessThan(12);

    const qs = rankCheckQuestions(atlas, base, solve(atlas, base, mockIntel), { intel: mockIntel });
    const salQ = qs.questions.find((q) => q.substance.key === nonStockSub.key && q.mode === 'buy');
    expect(salQ?.stockVerified).toBe(false);
  });
});
