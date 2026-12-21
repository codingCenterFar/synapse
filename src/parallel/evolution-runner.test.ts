import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { challenges } from './ability-questions';
import type { BranchEvidence, LabOutcome, RecordedStudy } from './evolution-types';
import type { PoolEntry } from './pool-types';
import type { SelectAction, StudyQuery } from './study-model';
import type { ParallelProject } from './types';

const now = Date.UTC(2026, 0, 2);
const entry = (n: number): PoolEntry => ({
  id: 'P' + n,
  model: 'same-name',
  enabled: true,
  provider: 'compatible',
  deployment: String(n + 3).repeat(32),
  profileId: String(n + 6).repeat(32),
  binding: String(n).repeat(32),
  skills: ['planning'],
});
const entries = [entry(1), entry(2), entry(3)];
function branch(key: string, n: number): BranchEvidence {
  return {
    id: 'ref-' + String(n).repeat(16),
    projectId: 'internal-project',
    branch: key,
    revision: 2,
    at: now - 3000,
    candidate: n,
    resultId: 'internal-batch-' + key,
    routeId: 'internal-route-' + key,
    steps: n,
    score: 92 - 5 * n,
    availability: 84 + 4 * n,
    stock: true,
    total: n,
    covered: 1,
    exact: 1,
    papers: n,
    patents: 1,
    offline: false,
    warnings: n,
    errors: 0,
    limit: 3,
    conflict: false,
  };
}
function snapshot(cycle = 1): RecordedStudy {
  const participants = entries.map((e, i) => ({
    id: e.profileId!,
    model: e.model,
    slot: e.id,
    active: i < 2,
    role: '成员' + i,
  }));
  return {
    id: 's-' + String(cycle).padStart(16, '0'),
    projectId: 'internal-project',
    cycle,
    at: now - 2000,
    chair: participants[0].id,
    participants,
    branches: [branch('A', 1), branch('B', 2)],
    links: [{ from: participants[0].id, to: participants[1].id, kind: 'challenge', count: 1 }],
    votes: [
      { branch: 'A', revision: 2, guest: false },
      { branch: 'B', revision: 2, guest: false },
    ],
    gaps: 1,
    conflicts: 0,
    challenges: 2,
    ruled: 'A',
  };
}
function outcome(patch: Partial<LabOutcome> = {}): LabOutcome {
  return {
    id: 'reading-one',
    targetId: snapshot().branches[0].id,
    at: now,
    metric: 'yield',
    unit: '%',
    value: 80,
    operator: 'gte',
    threshold: 75,
    source: 'EXTERNAL-REPORT-1',
    observedAt: now - 1000,
    origin: 'manual',
    ...patch,
  };
}
function memory() {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    key: (i: number) => [...data.keys()][i] ?? null,
    setItem: (key: string, v: string) => data.set(key, v),
    getItem: (key: string) => data.get(key) ?? null,
    removeItem: (key: string) => data.delete(key),
  };
}
beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('localStorage', memory());
  vi.useFakeTimers();
  vi.setSystemTime(now);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function load() {
  const runner = await import('./evolution-runner');
  const book = await import('./evolution-book');
  const learning = await import('./pool-learning');
  const { createPool } = await import('./pool-plan');
  const state = () => book.useEvolution.getState();
  const profile = (n: number) => learning.profileFor(entries[n - 1])!;
  return { ...runner, ...book, ...learning, createPool, state, profile };
}
async function initialized() {
  const api = await load();
  for (const entry of entries)
    api.commitAssessment(
      entry,
      challenges.map((c, i) => ({
        id: c.id,
        answer: String(i % 3 === 0 ? c.expected : (c.expected + 1) % 4),
        correct: i % 3 === 0,
      })),
      130,
    );
  const round = snapshot();
  api.saveBook(api.mergeStudy(api.state().book, round), round, 'study', '首轮记录');
  const calls: { query: StudyQuery; poolId?: string; signal: AbortSignal }[] = [];
  // Match the shuffled answer label without relying on its display position.
  // P1 always returns a distractor and P2 the locally verified answer.
  const select: SelectAction = async (query, signal, expected) => {
    if (!expected?.seat) throw Error('未指定独立部署');
    const { model, provider, poolId } = expected.seat;
    calls.push({ query, poolId, signal });
    if (query.phase === 'author') return { model, provider, choice: 'Mix01' };
    const study = api.state().book.rounds.at(-1)!;
    const test = api
      .compileTasks({ ...study, plan: 'Mix01' }, api.state().book.outcomes)
      .find((q) => q.question === query.question && q.summary === query.summary)!;
    const label = test.options[test.expected];
    const choice = query.choices.find((c) => (poolId === 'P2') === (c.label === label))!.id;
    return { model, provider, choice };
  };
  return { ...api, calls, select, round, request: { studyId: round.id, entries } };
}
type Context = Awaited<ReturnType<typeof initialized>>;
async function startHeld(s: Context) {
  const task = s.state().tasks[0];
  let release!: () => void;
  const blocking: SelectAction = async (query, signal, expected) => {
    const result = await s.select(query, signal, expected);
    if (expected?.seat?.poolId !== 'P2') return result;
    return new Promise((resolve) => {
      release = () => resolve(result);
    });
  };
  const pending = s.runTrial({ ...s.request, taskId: task.id }, blocking);
  await vi.advanceTimersByTimeAsync(0);
  expect(s.useTrial.getState()).toMatchObject({ busy: true, done: 1, total: 2 });
  expect(s.state().marks).toHaveLength(0);
  return { signal: s.calls.at(-1)!.signal, pending, release };
}

describe('study-based assessments and their persisted evidence book', () => {
  it('refuses to attribute a valid answer to a spectator, unknown deployment or participant in another round', async () => {
    const s = await initialized();
    const task = s.state().tasks[0];
    const outside = {
      ...snapshot(2),
      participants: s.round.participants.map((p) => ({ ...p, active: true })),
    };
    const book = s.mergeStudy(s.state().book, outside);
    const receipts = [entries[2].profileId!, 'e'.repeat(32), entries[1].profileId!].map((profile) => ({
      profile,
      taskId: task.id,
      studyId: s.round.id,
      answer: task.expected,
      at: now,
    }));
    const graded = s.gradeBook({ ...book, receipts });
    expect(graded.map((m) => m.profile)).toEqual([entries[1].profileId]);
  });
  it('withdraws answers to an authored question if its supporting facts change in the same study', async () => {
    const s = await initialized();
    await s.runTrial(s.request, s.select);
    const old = s.state().marks.find((m) => m.task.id.startsWith('mix-'))!;
    expect(old.task.question).toContain('论文题录');
    const revised = { ...s.round, branches: s.round.branches.map((b) => ({ ...b, papers: b.papers + 3 })) };
    const next = s.mergeStudy(s.state().book, revised);
    const replacement = s.validTasks(next).find((t) => t.id.startsWith('mix-'))!;
    expect(replacement.summary).not.toEqual(old.task.summary);
    expect(replacement.id).not.toBe(old.task.id);
    expect(s.gradeBook(next).every((m) => !m.task.id.startsWith('mix-'))).toBe(true);
  });
  it('compiles an author plan, asks blind questions, and changes the next chair according to independently scored results', async () => {
    const s = await initialized();
    expect(s.createPool(entries, '侧重独立复核').chair).toBe('P1');
    const original = s.profile(1).base;
    await s.runTrial(s.request, s.select);
    expect(s.useTrial.getState()).toMatchObject({ busy: false, error: false });
    expect(s.calls[0]).toMatchObject({ poolId: 'P1', query: { phase: 'author' } });
    expect(s.calls[0].query.choices.map((o) => o.id)).toContain('Mix01');
    expect(s.state().book.rounds[0].plan).toBe('Mix01');
    expect(s.calls).toHaveLength(7);
    for (const { query, poolId } of s.calls.slice(1)) {
      expect(['P1', 'P2']).toContain(poolId);
      expect(Object.keys(query).sort()).toEqual(['choices', 'phase', 'question', 'summary']);
      expect(query.phase).toBe('benchmark');
      expect(query.choices.map((c) => c.id)).toEqual(['A', 'B', 'C', 'D']);
      expect(query.choices.every((c) => Object.keys(c).length === 2)).toBe(true);
      expect(JSON.stringify(query)).not.toMatch(
        /internal-project|internal-batch|internal-route|same-name|expected|explanation|correct/,
      );
    }
    const { marks, book } = s.state();
    expect(marks).toHaveLength(6);
    expect(marks.filter((m) => m.task.id.startsWith('mix-'))).toHaveLength(2);
    expect(marks.every((m) => m.correct === (m.profile === entries[1].profileId))).toBe(true);
    expect(book.frames.map((f) => f.kind)).toEqual(['study', 'evaluation']);
    expect(book.frames.at(-1)!.nodes.map((n) => [n.attempts, n.correct])).toEqual([
      [3, 0],
      [3, 3],
      [0, 0],
    ]);
    expect(s.profile(1).base).toEqual(original);
    expect(s.profile(1).scores.review).toBeLessThan(s.profile(2).scores.review);
    expect(s.createPool(entries, '侧重独立复核').chair).toBe('P2');
    expect(s.profile(3).dynamicCount).toBe(0);
    const serialized = localStorage.getItem('synapse.evolution.v1')!;
    expect(serialized).not.toMatch(/"expected"|"explanation"|"options"|"question"|"binding"/);
    vi.resetModules();
    const reopened = await load();
    expect(reopened.state().warning).toBe('');
    expect(reopened.state().marks).toEqual(marks);
    expect(reopened.profile(2).dynamicCount).toBe(3);
    expect(reopened.createPool(entries, '侧重独立复核').chair).toBe('P2');
    expect(reopened.useTrial.getState().busy).toBe(false);
  });
  it('falls back to local grading when the proposed plan is invalid but never accepts a mismatched model answer', async () => {
    const s = await initialized();
    await s.runTrial(s.request, async (...args) => {
      const result = await s.select(...args);
      return args[0].phase === 'author' ? { ...result, choice: 'Mix99' } : result;
    });
    expect(s.useTrial.getState().message).toContain('本地验算题');
    expect(s.state().book.rounds[0].plan).toBeUndefined();
    expect(s.state().marks.length).toBeGreaterThan(0);
    expect(s.state().marks.every((m) => !m.task.id.startsWith('mix-'))).toBe(true);
    const next = s.state().tasks.find((t) => s.unseen(t, entries[0], s.state().marks))!;
    const old = s.state().book;
    await s.runTrial({ ...s.request, taskId: next.id }, async (...args) => {
      const answer = await s.select(...args);
      return args[2]?.seat?.poolId === 'P2' ? { ...answer, model: 'unbound-model' } : answer;
    });
    expect(s.useTrial.getState().error).toBe(true);
    expect(s.state().book).toBe(old);
  });
  it.each(['stop', 'switch', 'disable-learning', 'disable-auto', 'change-record'])(
    'drops the entire batch on %s, including its completed first answer',
    async (reason) => {
      const s = await initialized();
      const held = await startHeld(s);
      if (reason === 'stop') s.stopTrial();
      if (reason === 'switch')
        s.observeEvolution(
          { id: 'other-project' } as ParallelProject,
          { id: 'internal-project' } as ParallelProject,
        );
      if (reason === 'disable-learning') s.setLearning(false);
      if (reason === 'disable-auto') s.setAutomatic(false);
      if (reason === 'change-record') s.applyOutcome(outcome());
      else expect(held.signal.aborted).toBe(true);
      held.release();
      await held.pending;
      expect(s.useTrial.getState().busy).toBe(false);
      expect(s.state().marks).toEqual([]);
      expect(s.state().book.receipts).toEqual([]);
      expect(s.profile(1).dynamicCount).toBe(0);
      expect(s.profile(2).dynamicCount).toBe(0);
      if (reason === 'disable-learning') {
        await s.runTrial({ ...s.request, manual: true }, s.select);
        expect(s.calls).toHaveLength(2);
        vi.resetModules();
        const reloaded = await load();
        expect(reloaded.useLearningStatus.getState().enabled).toBe(false);
      }
    },
  );
  it('rolls back provisional learning if local persistence fails', async () => {
    const s = await initialized();
    const previous = localStorage.getItem('synapse.evolution.v1');
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw Error('quota');
    });
    await s.runTrial(s.request, s.select);
    expect(s.useTrial.getState().error).toBe(true);
    expect(s.state().marks).toEqual([]);
    expect(s.profile(2).dynamicCount).toBe(0);
    expect(localStorage.getItem('synapse.evolution.v1')).toBe(previous);
  });
  it('suppresses a duplicate assessment for the same model even across a new cycle and session binding', async () => {
    const s = await initialized();
    const task = s.state().tasks.find((t) => t.trigger === 'dispute')!;
    await s.runTrial({ ...s.request, taskId: task.id }, s.select);
    expect(s.state().marks).toHaveLength(2);
    const round = snapshot(2);
    s.saveBook(s.mergeStudy(s.state().book, round), round, 'study', '重复材料');
    const repeated = s.state().tasks.find((t) => t.studyId === round.id && t.title === task.title)!;
    expect(repeated.id).not.toBe(task.id);
    const rotated = entries.map((e, i) => ({ ...e, binding: String(i + 4).repeat(32) }));
    await s.runTrial({ studyId: round.id, entries: rotated, taskId: repeated.id, manual: true }, s.select);
    expect(s.calls).toHaveLength(2);
    expect(s.useTrial.getState().message).toContain('不重复计分');
    const first = s.state().book.receipts[0];
    const forged = {
      ...s.state().book,
      receipts: [
        ...s.state().book.receipts,
        { ...first, taskId: repeated.id, studyId: round.id },
        { ...first, answer: 99 },
      ],
    };
    expect(s.gradeBook(forged)).toEqual(s.state().marks);
  });
  it('removes scores depending on a corrected result while retaining a second metric on that same branch and restoring after reload', async () => {
    const s = await initialized();
    const first = outcome();
    const second = outcome({
      id: 'duration-one',
      metric: 'duration',
      unit: 'min',
      operator: 'lte',
      value: 42,
      threshold: 45,
    });
    s.applyOutcome(first);
    s.applyOutcome(second);
    const tasks = s.state().tasks.filter((t) => t.trigger === 'outcome');
    expect(tasks).toHaveLength(3);
    for (const task of tasks) await s.runTrial({ ...s.request, taskId: task.id }, s.select);
    expect(s.state().marks).toHaveLength(6);
    expect(s.profile(2).dynamicCount).toBe(3);
    expect(s.profile(2).adaptive!.process).toBeGreaterThan(0);
    expect(s.profile(2).adaptive!.review).toBeGreaterThan(0);
    expect(s.profile(2).adaptive!.planning).toBeGreaterThan(0);
    const correction = outcome({ id: 'reading-two', value: 65, replaces: first.id });
    s.applyOutcome(correction);
    expect(s.state().marks).toHaveLength(2);
    expect(
      s.state().marks.every((m) => m.task.outcomeIds.length === 1 && m.task.outcomeIds[0] === second.id),
    ).toBe(true);
    expect(s.profile(2).adaptive!.process).toBe(0);
    expect(s.profile(2).adaptive!.review).toBe(0);
    expect(s.profile(2).adaptive!.planning).toBeGreaterThan(0);
    expect(s.state().book.frames.at(-1)!.kind).toBe('correction');
    expect(s.state().book.frames.at(-1)!.nodes[1]).toMatchObject({ attempts: 1, correct: 1 });
    expect(() =>
      s.applyOutcome(outcome({ id: 'stale-correction', value: 89, replaces: first.id })),
    ).toThrow();
    vi.resetModules();
    const again = await load();
    expect(again.state().marks).toHaveLength(2);
    expect(again.profile(2).dynamicCount).toBe(1);
    expect(again.profile(2).adaptive!.process).toBe(0);
    expect(again.state().tasks.some((t) => t.outcomeIds.includes(first.id))).toBe(false);
    expect(again.state().tasks.filter((t) => t.outcomeIds.includes(correction.id))).toHaveLength(2);
  });
});
