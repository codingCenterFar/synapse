import { describe, expect, it } from 'vitest';
import { blankRules, buildAtlas, condition, solve, type Target } from './engine';
import { examples } from './sources';
import { createSnapshot } from './records';
import { formatSensitivitySummary, rankCheckQuestions, scanDoubleDisruptions } from './sensitivity';
import type { SynthesisRoute } from '../types';

function makeRoute(id: string, name: string, targetSmiles: string, starting: [string, string][], intermediates: [string, string][] = []): SynthesisRoute {
  const nodes = [
    { id: 't', name: 'Target', smiles: targetSmiles, kind: 'target' as const },
    ...starting.map(([smiles, label], i) => ({ id: `s${i}`, name: label, smiles, kind: 'starting' as const })),
    ...intermediates.map(([smiles, label], i) => ({ id: `m${i}`, name: label, smiles, kind: 'intermediate' as const })),
  ];
  return {
    id,
    name,
    description: name,
    score: 80,
    steps: Math.max(1, intermediates.length + 1),
    availability: 80,
    duration: '2h',
    nodes,
    edges: [],
    reactions: [],
  };
}

describe('P2 scenario decision sensitivity & double disruption', () => {
  const atlas = buildAtlas(examples);
  const base = blankRules();

  it('ranks critical target-breaking questions above plan-changing and deferrable ones', () => {
    const report = rankCheckQuestions(atlas, base);
    expect(report.evaluated).toBeGreaterThan(0);
    expect(report.questions.length).toBeGreaterThan(0);

    // 乙酸酐: exclude breaks 2 targets (critical), while buy changes optimal plan from 4 steps to 9 steps (high)
    const acKey = atlas.substances.find((s) => s.name === '乙酸酐')!.key;
    const acExclude = report.questions.find((q) => q.substance.key === acKey && q.mode === 'exclude')!;
    const acBuy = report.questions.find((q) => q.substance.key === acKey && q.mode === 'buy')!;

    expect(acExclude).toBeDefined();
    expect(acExclude.priority).toBe('critical');
    expect(acExclude.lostTargets).toBe(2);
    expect(acExclude.combinationsBefore).toBe(81);
    expect(acExclude.combinationsAfter).toBe(0);
    expect(acExclude.changedRoutes.length).toBeGreaterThan(0);

    expect(acBuy).toBeDefined();
    expect(acBuy.priority).toBe('high');
    expect(acBuy.lostTargets).toBe(0);
    expect(acBuy.planChanged).toBe(true);
    expect(acBuy.stepsBefore).toBe(4);
    expect(acBuy.stepsAfter).toBe(9);
    expect(acBuy.stepDelta).toBe(5);
    expect(acBuy.combinationsAfter).toBe(6);

    // Critical must strictly precede high, and high must precede low
    const firstHigh = report.questions.findIndex((q) => q.priority === 'high');
    const lastCritical = report.questions.map((q) => q.priority).lastIndexOf('critical');
    if (firstHigh !== -1 && lastCritical !== -1) {
      expect(lastCritical).toBeLessThan(firstHigh);
    }
    const firstLow = report.questions.findIndex((q) => q.priority === 'low');
    const lastHigh = report.questions.map((q) => q.priority).lastIndexOf('high');
    if (firstLow !== -1 && lastHigh !== -1) {
      expect(lastHigh).toBeLessThan(firstLow);
    }
  });

  it('detects coupled double-disruptions while strictly excluding redundant single-blocking pairs', () => {
    // Target T1 has 2 routes:
    //   R1 uses A + Shared (Shared is single-point essential!)
    //   R2 uses B + Shared
    // So:
    //   - Shared alone blocks T1 (single point -> MUST NOT produce redundant (Shared, A) or (Shared, B) pairs!)
    //   - A alone leaves R2, B alone leaves R1, but (A + B) simultaneously blocks T1!
    // Target T2 has 2 independent routes using C and D (no overlap with A/B/Shared).
    const t1: Target = {
      id: 't1',
      origin: 'demo',
      resultId: 'res-1',
      name: '目标甲',
      smiles: 'CCO',
      routes: [
        makeRoute('r1', '路线一', 'CCO', [
          ['CC', '原料A'],
          ['O', '单点必需S'],
        ]),
        makeRoute('r2', '路线二', 'CCO', [
          ['CCC', '原料B'],
          ['O', '单点必需S'],
        ]),
      ],
    };
    const t2: Target = {
      id: 't2',
      origin: 'demo',
      resultId: 'res-2',
      name: '目标乙',
      smiles: 'CCCCO',
      routes: [
        makeRoute('r3', '路线三', 'CCCCO', [['CCCC', '原料C']]),
        makeRoute('r4', '路线四', 'CCCCO', [['CCCCC', '原料D']]),
      ],
    };

    const customAtlas = buildAtlas([t1, t2]);
    const scan = scanDoubleDisruptions(customAtlas, base, 'buy');

    const pairNames = scan.pairs.map((p) => [p.a.name, p.b.name].sort().join('+'));
    expect(pairNames).toContain('原料A+原料B');
    expect(pairNames).toContain('原料C+原料D');
    // Must never pair single-point '单点必需S' with A or B for T1
    expect(pairNames.some((name) => name.includes('单点必需S'))).toBe(false);

    const ab = scan.pairs.find((p) => [p.a.name, p.b.name].sort().join('+') === '原料A+原料B')!;
    expect(ab.breaksPortfolio).toBe(true);
    expect(ab.singleA.lostTargets).toBe(0);
    expect(ab.singleB.lostTargets).toBe(0);
    expect(ab.newlyBlockedTargets.map((t) => t.name)).toEqual(['目标甲']);
    expect(solve(customAtlas, ab.nextRules).combinations).toBe(0);
  });

  it('finds real coupled double-disruptions on the built-in four-target atlas and respects search budgets', () => {
    const scan = scanDoubleDisruptions(atlas, base, 'buy');
    expect(scan.evaluatedPairs).toBeGreaterThan(0);
    expect(scan.pairs.length).toBeGreaterThan(0);
    for (const pair of scan.pairs) {
      expect(pair.newlyBlockedTargets.length).toBeGreaterThan(0);
      // Verify consistency with exact solve
      const resA = solve(atlas, condition(base, pair.a.key, 'buy'));
      const resB = solve(atlas, condition(base, pair.b.key, 'buy'));
      const resAB = solve(atlas, pair.nextRules);
      for (const target of pair.newlyBlockedTargets) {
        expect(resA.groups.find((g) => g.target.id === target.id)!.passing.length).toBeGreaterThan(0);
        expect(resB.groups.find((g) => g.target.id === target.id)!.passing.length).toBeGreaterThan(0);
        expect(resAB.groups.find((g) => g.target.id === target.id)!.passing.length).toBe(0);
      }
    }

    const capped = scanDoubleDisruptions(atlas, base, 'buy', solve(atlas, base), { maxPairs: 3 });
    expect(capped.evaluatedPairs).toBe(3);
    expect(capped.truncated).toBe(true);
  });

  it('formats actionable sensitivity and double-disruption sections for Markdown reports', () => {
    const result = solve(atlas, base);
    const md = formatSensitivitySummary(atlas, base, result).join('\n');
    expect(md).toContain('## 待查证优先级');
    expect(md).toContain('乙酸酐');
    expect(md).toContain('## 双重中断风险');

    const snapshot = createSnapshot(
      atlas,
      { ids: examples.map((t) => t.id), rules: base },
      base,
      result,
      result,
      'P2 决策审计验证',
      '核验待查证与双重中断导出。',
    );
    expect(snapshot.report).toContain('## 待查证优先级');
    expect(snapshot.report).toContain('## 双重中断风险');
    expect(snapshot.report).not.toContain('undefined');
  });
});
