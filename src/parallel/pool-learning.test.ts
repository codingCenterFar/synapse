import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { benchmarkModel } from './pool-benchmark';
import { challenges } from './ability-questions';
import { createPool, matchTeam } from './pool-plan';
import {
  commitAssessment,
  dimensions,
  observeStudy,
  profileFor,
  resetProfile,
  setLearning,
} from './pool-learning';
import type { PoolEntry } from './pool-types';
import type { ParallelProject } from './types';
import type { Council, Member } from './council-types';
import type { SelectAction } from './study-model';

function entry(n: number): PoolEntry {
  return {
    provider: 'compatible',
    id: 'P' + n,
    model: 'same-deployment-name',
    binding: String(n).repeat(32),
    deployment: String(6 + n).repeat(32),
    profileId: String(n + 2).repeat(32),
    enabled: true,
    skills: [...dimensions],
  };
}
const models = [entry(1), entry(2), entry(3)];
const marks = (scores: number[]) =>
  challenges.map((item, i) => {
    const correct = i % 3 < scores[Math.floor(i / 3)];
    return { id: item.id, answer: String(correct ? item.expected : (item.expected + 1) % 4), correct };
  });
const roles: Member[] = [
  {
    id: 'R1',
    primary: 'exact',
    secondary: 'coverage',
    weight: 70,
    role: '文献专家',
    brief: '回查专利原文',
    strategy: '核对专利',
  },
  {
    id: 'R2',
    primary: 'stock',
    secondary: 'steps',
    weight: 75,
    role: '供应评审',
    brief: '核对原料供应',
    strategy: '原料评审',
  },
];
const target = '研究目标，关注原料可得性';
function board(phase: 'split' | 'ruled', cycle = 1) {
  const pool = matchTeam({ ...createPool(models, target), size: 2 }, roles, target).pool;
  pool.core = ['P1', 'P2'];
  pool.phase = 'complete';
  const council: Council = {
    pool,
    members: roles,
    agenda: [],
    messages: [],
    cycle,
    stage: 'complete',
    ballot: {
      phase,
      winner: phase === 'ruled' ? 'B' : undefined,
      votes: roles.map((m, i) => ({
        speaker: m.id,
        model: models[i].model,
        revision: 1,
        text: 'private statement',
        fact: 'sensitive citation',
        branch: 'AB'[i],
      })),
    },
  };
  return {
    id: 'project-1',
    branches: [],
    director: { phase: 'complete' },
    council,
  } as unknown as ParallelProject;
}
const data = new Map<string, string>();
beforeEach(() => {
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => data.set(k, v),
    removeItem: (k: string) => data.delete(k),
  });
  setLearning(true);
});
afterEach(() => {
  models.forEach(resetProfile);
  data.clear();
  vi.unstubAllGlobals();
});
describe('measured pool profiles and feedback', () => {
  it('runs an isolated 18-item assessment and scores the returned labels after shuffling', async () => {
    const calls: string[] = [];
    const run: SelectAction = async (query, _, expected) => {
      expect(query.phase).toBe('benchmark');
      expect(expected?.seat?.poolId).toBe('P1');
      const item = challenges.find((q) => q.question === query.question)!;
      expect(query.summary).toBe(item.summary);
      expect(query.choices.map((x) => x.id)).toEqual(['A', 'B', 'C', 'D']);
      expect(JSON.stringify(query)).not.toContain(item.explanation);
      const right = query.choices.find((x) => x.label === item.options[item.expected])!;
      calls.push(item.id);
      return { ...models[0], choice: right.id };
    };
    const p = await benchmarkModel(models[0], new AbortController().signal, () => {}, run);
    expect(new Set(calls).size).toEqual(18);
    for (const k of dimensions) {
      expect(challenges.filter((q) => q.skill === k)).toHaveLength(3);
      expect(p.base[k]).toBe(100);
      expect(p.scores[k]).toBe(80);
    }
    expect(p.results.filter((x) => x.correct)).toHaveLength(18);
    expect(
      profileFor({
        ...models[0],
        deployment: '7'.repeat(32),
        binding: 'd'.repeat(32),
        id: 'P8',
      } as PoolEntry),
    ).toEqual(p);
    expect(profileFor(models[1])).toBeUndefined();
  });
  it('keeps the prior assessment on interruption, wrong model or invalid result', async () => {
    const old = commitAssessment(models[0], marks([1, 0, 3, 1, 2, 3]), 20);
    for (const fault of ['cancel', 'identity', 'invalid']) {
      const controller = new AbortController();
      const select: SelectAction = async () => ({
        ...models[0],
        model: fault === 'identity' ? 'replaced' : models[0].model,
        choice: fault === 'invalid' ? 'Z' : 'A',
      });
      await expect(
        benchmarkModel(
          models[0],
          controller.signal,
          (n) => {
            if (n === 5) controller.abort();
          },
          select,
        ),
      ).rejects.toThrow();
      expect(profileFor(models[0])).toEqual(old);
    }
  });
  it('uses the measured task, not general tags, for the principal investigator and second role', () => {
    commitAssessment(models[0], marks([1, 2, 3, 0, 1, 2]), 100);
    commitAssessment(models[1], marks([2, 3, 2, 3, 2, 1]), 90);
    commitAssessment(models[2], marks([3, 1, 2, 2, 2, 3]), 10);
    const pool = createPool(models, target);
    expect(pool.chair).toBe('P3');
    const team = matchTeam({ ...pool, size: 2 }, roles, target);
    expect(team.pool.core).toEqual(['P3', 'P2']);
    expect(team.pool.reasons[1]).toContain('原料评估调度分 80');
  });
  it('updates a completed study once, learns from a ruling separately and changes the next otherwise tied team', () => {
    for (const m of models) commitAssessment(m, marks([3, 2, 2, 3, 1, 2]), 2);
    expect(createPool(models, target).chair).toBe('P1');
    const before = board('split'),
      after = board('ruled');
    observeStudy(before, undefined);
    expect(profileFor(models[0])?.studies).toBe(0);
    observeStudy(before, { ...before, council: undefined });
    observeStudy(before, { ...before, council: undefined });
    expect(profileFor(models[0])).toMatchObject({ studies: 1, rulings: 0 });
    observeStudy(after, before);
    observeStudy(after, before);
    const first = profileFor(models[0])!,
      second = profileFor(models[1])!;
    expect(first.history.map((x) => x.kind)).toEqual(['assessment', 'study', 'ruling']);
    expect(first.base.planning).toEqual(100);
    expect(first.performance.planning).toBe(3);
    expect(first.preference.planning).toBe(-2);
    expect(second.scores.materials).toBe(85);
    expect(second.rulings).toBe(1);
    expect(profileFor(models[2])).toMatchObject({ studies: 0, rulings: 0 });
    expect(createPool(models, target).chair).toBe('P2');
    const team = matchTeam({ ...createPool(models, target), size: 2 }, roles, target);
    expect(team.members[0]).toMatchObject({ id: 'R1', primary: 'stock' });
    expect(team.members[1]).toMatchObject({ id: 'R2', primary: 'exact' });
    expect(JSON.stringify([...data.values()])).not.toMatch(
      /private statement|sensitive citation|same-deployment-name/,
    );
  });
  it('honors pause, tracks rejected opinions separately and limits repeated preference shifts', () => {
    commitAssessment(models[0], marks([3, 3, 3, 3, 3, 3]), 40);
    setLearning(false);
    observeStudy(board('ruled'), board('split'));
    setLearning(true);
    expect(profileFor(models[0])!.studies).toBe(0);
    const one = board('ruled');
    one.council!.ballot!.votes[0].withheld = true;
    observeStudy(one, board('split'));
    expect(profileFor(models[0])).toMatchObject({ studies: 1, rulings: 0, performance: { planning: -3 } });
    for (let cycle = 2; cycle <= 80; cycle++) observeStudy(board('ruled', cycle), board('split', cycle));
    const data = profileFor(models[0])!;
    expect(data.history).toHaveLength(36);
    expect(data.preference.planning).toBeGreaterThanOrEqual(-6);
    expect(data.performance.planning).toBeLessThanOrEqual(12);
    const retest = commitAssessment(models[0], marks([0, 1, 1, 0, 2, 1]), 3);
    expect(retest.rulings).toEqual(data.rulings);
    expect(retest.base.planning).toBe(0);
    resetProfile(models[0]);
    expect(profileFor(models[0])).toBeUndefined();
  });
});
