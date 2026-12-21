import { describe, it, expect, vi, afterEach } from 'vitest';
import { scores, weighted, rankRecipe, formula } from './council-policy';
import { addQuestion, turnsFor, newCouncil, councilReview } from './council';
import { parseMembers } from './council-checkpoint';
import { begin } from '../assistant/mission/engine';
import { DEMO_ROUTES } from '../data/routes';
import { EXAMPLES } from '../data/examples';
import { builtinTemplate } from '../workflow/catalog';
import type { Member } from './council-types';
import type { ParallelProject, ParallelBranch } from './types';
import type { EvidenceBundle } from '../evidence/types';
import type { SynthesisRoute } from '../types';

const members: Member[] = [
  {
    id: 'R1',
    role: '文献评审员',
    brief: '核对原始出处',
    strategy: '来源权衡',
    primary: 'exact',
    secondary: 'score',
    weight: 71,
  },
  {
    id: 'R2',
    role: '结构分析员',
    brief: '复核原料结构',
    strategy: '采购精简',
    primary: 'simplicity',
    secondary: 'stock',
    weight: 60,
  },
];
const goal = {
  text: '研究阿司匹林，重视专利与原料',
  scope: 'full' as const,
  preference: 'score' as const,
  target: EXAMPLES[0],
  real: true,
  routeSource: 'local' as const,
};
const routes = DEMO_ROUTES.aspirin;
const iso = new Date().toISOString();
function make(id: string): ParallelBranch {
  const route = routes[0];
  return {
    id,
    name: members[0].strategy,
    author: 'R1',
    options: { strategy: 'balanced', maxSteps: 8, maxRoutes: 5 },
    startedAt: iso,
    updatedAt: iso,
    run: {
      ...begin(goal),
      status: 'complete',
      draft: builtinTemplate('blank'),
      ranking: { chosen: route, ranked: routes, risks: [], blocked: [], comparisons: [], explanation: '' },
      result: {
        id,
        source: 'api',
        routes,
        input: { smiles: goal.target.smiles, mode: 'molecule' },
        createdAt: iso,
      },
    },
  };
}
function project(): ParallelProject {
  return {
    id: 'abc',
    branches: [make('A'), make('B')],
    goal,
    startedAt: iso,
    updatedAt: iso,
    director: { phase: 'reviewing', budget: 8, history: [], round: 0 },
    council: { ...newCouncil(), stage: 'discussion', members },
  };
}
function source(route: SynthesisRoute): EvidenceBundle {
  return {
    version: 1,
    resultId: 'A',
    routeId: route.id,
    steps: route.reactions.map((r, i) => ({
      reactionId: r.id,
      model: 'fixture',
      state: 'weak',
      topic: 'test',
      literature: 'empty',
      retrievedAt: iso,
      papers: [],
      predictions: [],
      neighbors: 1,
      patents: [
        {
          id: 'US123456' + i,
          row: 1,
          match: route === routes[1] ? 'exact' : 'analog',
          similarity: 0.9,
          conditions: {},
        },
      ],
    })),
  };
}
afterEach(() => vi.restoreAllMocks());
describe('computable member strategies and scope', () => {
  it('retains continuous weights and rejects mathematically identical recipes', () => {
    expect(formula(members[0])).toBe('结构匹配 71% + 综合评分 29%');
    const values = scores(routes[0], source(routes[0]), [routes[0]]);
    expect(values.diversity).toEqual(0);
    expect(weighted(values, members[0])).toBeCloseTo(0.96 * 0.29);
    expect(() =>
      parseMembers([members[0], { ...members[1], primary: 'score', secondary: 'exact', weight: 29 }]),
    ).toThrow();
  });
  it('changes rank when a different model-authored measure takes priority, attaching the winning record only', async () => {
    const b = make('A');
    const ranked = await rankRecipe(b, members[0], [], new AbortController().signal, async (_, route) =>
      source(route),
    );
    expect(ranked.run.agentPick).toBe(2);
    expect(ranked.bundle).toEqual(source(routes[1]));
    const revised = await rankRecipe(
      b,
      { ...members[0], primary: 'score', secondary: 'steps' },
      [],
      new AbortController().signal,
    );
    expect(revised.run.agentPick).toBe(1);
    expect(revised.bundle).toBeUndefined();
  });
  it('never uses a conflicted source to eliminate or merge a clean result', () => {
    const p = project();
    p.council!.messages.push({
      id: 'm',
      at: iso,
      cycle: 0,
      speaker: 'R1',
      phase: 'verify',
      branch: 'A',
      revision: 1,
      verification: 'conflict',
      text: '核对不一致',
    });
    const menu = councilReview(p).options;
    expect(menu.some((o) => o.id === 'MergeBA' || o.id === 'PruneB')).toBe(false);
    expect(turnsFor(p, { speaker: 'R2', phase: 'decide' }).query.choices.map((x) => x.id)).toEqual(['PickB']);
  });
  it('binds a direct question to the named role and branch and leaves unrelated versions out', () => {
    const p = addQuestion(project(), 'B 的评分能代表成功率吗？', 'R2');
    const next = p.council!.agenda[0];
    const query = turnsFor(p, next).query;
    expect(next.speaker).toBe('R2');
    expect(query.summary).toContain('结构分析员');
    expect(query.choices.length).toBeGreaterThan(0);
    expect(query.choices.every((o) => o.id.startsWith('B_'))).toBe(true);
    expect(() => addQuestion(p, '是否可靠？', 'R4')).toThrow();
  });
  it('answers early questions without letting them take over subsequent roles or review', () => {
    const p = project();
    for (const b of p.branches) b.run = { ...begin(goal), stage: 'search' };
    const question = '我担心库存，这个指标可靠吗？';
    const asked = addQuestion(p, question, 'R2');
    const query = turnsFor(asked, asked.council!.agenda[0]).query;
    expect(query.question).toBe(question);
    expect(query.choices.find((c) => c.id === 'B_stock')?.label).toContain('实际库存未知');
    expect(turnsFor(asked, { phase: 'propose', speaker: 'R1' }).query.summary).not.toContain(question);
    expect(councilReview(asked).query.summary).not.toContain(question);
  });
});
