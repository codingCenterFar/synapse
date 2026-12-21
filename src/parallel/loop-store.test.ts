import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import { EXAMPLES } from '../data/examples';
import { DEMO_ROUTES } from '../data/routes';
import type { EvidenceBundle } from '../evidence/types';
import type { RecordedStudy } from './evolution-types';
import type { LoopSeed, MonitorSnapshot, WatchRequest } from './loop-types';
import type { PoolEntry } from './pool-types';
import type { Consult } from './study-model';

const seed: LoopSeed = {
  goal: {
    target: EXAMPLES[0],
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
const models: PoolEntry[] = [1, 2].map((n) => ({
  id: 'P' + n,
  provider: 'compatible',
  model: 'model-' + n,
  binding: String(n).repeat(32),
  deployment: String(n + 2).repeat(32),
  profileId: String(n + 4).repeat(32),
  skills: [n === 1 ? 'review' : 'process'],
  enabled: true,
}));
const round: RecordedStudy = {
  id: 's-0000000000000001',
  projectId: seed.target.projectId,
  cycle: 1,
  at: 60,
  chair: models[0].profileId!,
  participants: models.map((m) => ({
    id: m.profileId!,
    slot: m.id,
    active: true,
    model: m.model,
    role: '原评审',
  })),
  branches: [seed.target],
  votes: [],
  challenges: 0,
  conflicts: 0,
  gaps: 1,
  links: [],
};
const start: MonitorSnapshot = {
  experimentId: 7301,
  code: 'EX-7301',
  version: 2,
  batchId: 'B-41',
  status: 'RUNNING',
  completedAt: null,
  updatedAt: 100,
  stepTotal: 1,
  steps: [{ id: 'step-one', code: 'TASK-1', name: '核对记录', status: 'RUNNING' }],
  results: [],
  terminal: false,
  resultState: 'pending',
  forecasts: [
    { metric: 'yield', unit: '%', value: 85, tolerance: 5, forecastAt: 90, source: 'TEST-FORECAST' },
  ],
};
const completed = (value = 59, version = 1): MonitorSnapshot => ({
  ...start,
  status: 'COMPLETED',
  terminal: true,
  completedAt: 250,
  updatedAt: 300 + version,
  steps: start.steps.map((s) => ({ ...s, status: 'COMPLETED' })),
  resultState: 'ready',
  results: [
    {
      recordId: 'OBS-7',
      updateId: 'update-' + version,
      observedAt: 200,
      updatedAt: 260 + version,
      metric: 'yield',
      unit: '%',
      value,
    },
  ],
});
const request: WatchRequest = {
  targetId: seed.target.id,
  snapshot: start,
  metric: 'yield',
  auto: true,
  interval: 10,
  goal: { operator: 'gte', value: 75 },
};
function storage() {
  const raw = new Map<string, string>();
  return {
    get length() {
      return raw.size;
    },
    key: (i: number) => [...raw.keys()][i] ?? null,
    getItem: (k: string) => raw.get(k) ?? null,
    setItem: (k: string, v: string) => raw.set(k, v),
    removeItem: (k: string) => raw.delete(k),
  };
}
function deferred<T>() {
  let release!: (result: T) => void;
  const pending = new Promise<T>((resolve) => (release = resolve));
  return { release, pending };
}
const advance = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const cleanup = new Set<() => void>();
beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.setSystemTime(Date.UTC(2026, 1, 10));
  vi.stubGlobal('localStorage', storage());
  vi.stubGlobal('sessionStorage', storage());
  vi.stubGlobal('location', { hostname: '127.0.0.1' });
});
afterEach(() => {
  for (const dispose of cleanup) dispose();
  cleanup.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

// Keep the actual polling transport, validation, evidence book and archive.
// Deliberately allow a mocked upstream to finish after cancellation.
async function harness() {
  const { createLoopStore } = await import('./loop-store');
  const { reviewDeviation, prepareLoopPlan } = await import('./loop-research');
  const { useEvolution, saveBook, mergeStudy } = await import('./evolution-book');
  const state = () => useEvolution.getState();
  saveBook(mergeStudy(state().book, round), round, 'study', '来源记录');
  const queue: Array<MonitorSnapshot | Promise<MonitorSnapshot> | number> = [];
  const signals: AbortSignal[] = [],
    asked: string[] = [],
    inferences: string[] = [];
  let holdReview: Promise<void> | undefined;
  let holdPlan: Promise<void> | undefined;
  const ask: Consult = async (_query, signal, expected) => {
    const seat = expected!.seat!;
    asked.push(seat.poolId!);
    if (holdReview) await holdReview;
    return {
      model: seat.model,
      provider: seat.provider,
      payload: { choice: 'Steps', text: '请核对原始记录' },
    };
  };
  const review: typeof reviewDeviation = (watch, seed, entries, previous, signal, publish) =>
    reviewDeviation(watch, seed, entries, previous, signal, publish, ask);
  const prepare: typeof prepareLoopPlan = async (source, dir, signal, progress) => {
    const ready = await prepareLoopPlan(source, dir, signal, progress);
    if (holdPlan) await holdPlan;
    return ready;
  };
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    if (path === '/__synapse/accs/experiments/7301/monitor') {
      signals.push(init.signal!);
      const next = await queue.shift();
      if (next === undefined) throw Error('未安排的额外读取');
      return typeof next === 'number'
        ? Response.json({ error: 'test' }, { status: next })
        : Response.json(next);
    }
    if (path === '/__synapse/retro') {
      inferences.push(path);
      const r = structuredClone(DEMO_ROUTES.aspirin[0]);
      const leaves = r.nodes.filter((n) => n.kind === 'starting');
      leaves.forEach((n) => (n.referenceStock = true));
      r.model = { solved: true, matched: leaves.length, total: leaves.length };
      r.reactions.forEach((x) => (x.prediction = { template: 1, prior: 0.4, filter: 0.9 }));
      return Response.json({
        id: 'batch-' + inferences.length,
        source: 'api',
        createdAt: new Date().toISOString(),
        routes: [r],
        model: { name: 'fixture', version: '1', stock: 'test', dataset: 'test', elapsedMs: 1 },
      });
    }
    if (path === '/__synapse/evidence') {
      const body: EvidenceBundle = JSON.parse(String(init.body));
      return Response.json({
        ...body,
        steps: body.steps.map(({ reactionId }) => ({
          reactionId,
          topic: 'fixture',
          model: 'test',
          retrievedAt: new Date().toISOString(),
          literature: 'empty',
          state: 'empty',
          neighbors: 0,
          papers: [],
          predictions: [],
          patents: [],
        })),
      });
    }
    throw Error('意外的请求路径');
  });
  const create = () => {
    const store = createLoopStore({ pool: () => models, review, prepare });
    cleanup.add(store.getState().dispose);
    return store.getState;
  };
  const get = create();
  return {
    get,
    state,
    queue,
    signals,
    asked,
    inferences,
    create,
    holdReview: (p: Promise<void>) => {
      holdReview = p;
    },
    holdPlan: (p: Promise<void>) => {
      holdPlan = p;
    },
  };
}
describe('read-only ACCS tracking through the real loop scheduler', () => {
  it('disallows a second binding for the same experiment and metric until the existing batch is known', async () => {
    const s = await harness();
    const pending = { ...start, batchId: null };
    const id = s.get().bind({ ...request, snapshot: pending }, seed);
    expect(() => s.get().bind(request, seed)).toThrow('已经关联');
    expect(s.get().items).toHaveLength(1);
    s.queue.push(start);
    await s.get().refresh(id);
    expect(s.get().items[0].batch).toBe(start.batchId);
    expect(() => s.get().bind({ ...request, snapshot: pending }, seed)).toThrow('已经关联');
    expect(s.get().items).toHaveLength(1);
  });
  it('requires explicit confirmation when a manual result would be replaced and deduplicates the confirmed sync', async () => {
    const s = await harness();
    const { applyOutcome } = await import('./evolution-book');
    const manual = {
      id: 'manual-1',
      targetId: seed.target.id,
      metric: 'yield' as const,
      unit: '%' as const,
      threshold: 75,
      value: 82,
      operator: 'gte' as const,
      origin: 'manual' as const,
      source: 'MANUAL-1',
      observedAt: 150,
      at: 200,
    };
    applyOutcome(manual);
    const id = s.get().bind({ ...request, snapshot: completed(), auto: false }, seed);
    expect(s.state().book.outcomes).toEqual([manual]);
    expect(s.get().items[0].syncProblem).toContain('已有其他来源');
    s.get().sync(id, true);
    s.get().sync(id, true);
    expect(s.state().book.outcomes).toHaveLength(2);
    expect(s.state().book.outcomes[1]).toMatchObject({ origin: 'accs', replaces: manual.id, value: 59 });
    expect(s.get().items[0].syncProblem).toBeUndefined();
    expect(s.asked).toEqual([]);
  });
  it('polls at the configured interval, deduplicates across reloads and invalidates an earlier proposal on correction', async () => {
    const s = await harness();
    const id = s.get().bind(request, seed);
    expect(() => s.get().bind(request, seed)).toThrow('已经关联');
    s.queue.push(start, completed(), completed(), completed(), completed(84, 2), completed(84, 2));
    await advance(9999);
    expect(s.signals).toHaveLength(0);
    await advance(1);
    expect(s.signals).toHaveLength(1);
    expect(s.get().items[0].phase).toBe('watching');
    expect(s.asked).toEqual([]);
    await advance(10000);
    const copy = s.get().items[0];
    expect(copy).toMatchObject({
      phase: 'draft',
      reading: { value: 59 },
      decision: 'Steps',
      plan: { direction: 'Steps', run: { status: 'complete', audit: { errors: 0 } } },
    });
    expect(s.state().book.outcomes).toHaveLength(1);
    expect(s.state().book.outcomes[0]).toMatchObject({
      id: copy.outcomeId,
      origin: 'accs',
      targetId: seed.target.id,
      value: 59,
    });
    expect(s.state().tasks.some((t) => t.outcomeIds.includes(copy.outcomeId!))).toBe(true);
    s.get().approve(id, 'kept-draft');
    await advance(10000);
    expect(s.asked).toEqual(['P1', 'P2']);
    expect(s.inferences).toHaveLength(1);
    expect(s.state().book.outcomes).toHaveLength(1);
    s.get().dispose();
    const restored = s.create();
    expect(restored().warning).toBeUndefined();
    expect(restored().items[0].plan).toMatchObject({ retainedId: 'kept-draft', target: copy.plan!.target });
    await restored().refresh(id);
    await advance();
    expect(s.asked).toHaveLength(2);
    expect(s.inferences).toHaveLength(1);
    expect(s.state().book.outcomes).toHaveLength(1);
    await advance(10000);
    const corrected = restored().items[0];
    expect(corrected).toMatchObject({
      phase: 'aligned',
      reading: { value: 84, updateId: 'update-2' },
      team: [],
    });
    expect(corrected.plan).toBeUndefined();
    expect(corrected.decision).toBeUndefined();
    expect(s.state().book.outcomes[1]).toMatchObject({
      id: corrected.outcomeId,
      replaces: copy.outcomeId,
      value: 84,
    });
    expect(s.state().tasks.some((t) => t.outcomeIds.includes(copy.outcomeId!))).toBe(false);
    expect(s.state().tasks.some((t) => t.outcomeIds.includes(corrected.outcomeId!))).toBe(true);
    await advance(10000);
    expect(s.state().book.outcomes).toHaveLength(2);
    expect(s.asked).toHaveLength(2);
    expect(s.signals).toHaveLength(6);
  });
  it('deduplicates overlapping refreshes, aborts on pause, and rejects a delayed earlier response after resume', async () => {
    const s = await harness();
    const first = deferred<MonitorSnapshot>();
    const id = s.get().bind(request, seed);
    s.queue.push(first.pending, completed(84, 2));
    const old = s.get().refresh(id);
    await s.get().refresh(id);
    expect(s.signals).toHaveLength(1);
    expect(s.get().fetching).toEqual([id]);
    s.get().pause(id);
    expect(s.signals[0].aborted).toBe(true);
    expect(s.get().fetching).toEqual([]);
    await advance(30000);
    expect(s.signals).toHaveLength(1);
    s.get().resume(id);
    await advance();
    expect(s.get().items[0].phase).toBe('aligned');
    first.release(completed());
    await old;
    expect(s.get().items[0].reading?.value).toBe(84);
    expect(s.state().book.outcomes.map((o) => o.value)).toEqual([84]);
    expect(s.asked).toEqual([]);
  });
  it.each(['detach', 'dispose'] as const)(
    'cancels polling on %s and ignores a response after teardown',
    async (action) => {
      const s = await harness();
      const delayed = deferred<MonitorSnapshot>();
      s.queue.push(delayed.pending);
      const id = s.get().bind(request, seed);
      const poll = s.get().refresh(id);
      if (action === 'detach') s.get().detach(id);
      else s.get().dispose();
      expect(s.signals[0].aborted).toBe(true);
      delayed.release(completed());
      await poll;
      await advance(30000);
      expect(s.signals).toHaveLength(1);
      expect(s.get().items[0]?.reading).toBeUndefined();
      expect(s.state().book.outcomes).toEqual([]);
    },
  );
  it.each(['review', 'planning'] as const)(
    'prevents an older %s result from restoring a proposal after a newer ACCS observation',
    async (phase) => {
      const s = await harness();
      const hold = deferred<void>();
      if (phase === 'review') s.holdReview(hold.pending);
      else s.holdPlan(hold.pending);
      const id = s.get().bind({ ...request, snapshot: completed() }, seed);
      await advance();
      expect(s.get().items[0].phase).toBe(phase === 'review' ? 'reviewing' : 'planning');
      s.queue.push(completed(84, 2));
      await s.get().refresh(id);
      hold.release();
      await advance();
      expect(s.get().items[0]).toMatchObject({ phase: 'aligned', reading: { value: 84 }, team: [] });
      expect(s.get().items[0].plan).toBeUndefined();
      expect(s.state().book.outcomes.map((v) => v.value)).toEqual([59, 84]);
    },
  );
  it('restores an interrupted discussion as blocked without replaying a costly model call', async () => {
    const s = await harness();
    const hold = deferred<void>();
    s.holdReview(hold.pending);
    const id = s.get().bind({ ...request, snapshot: completed() }, seed);
    expect(s.get().items[0].phase).toBe('reviewing');
    s.get().dispose();
    const restored = s.create();
    expect(restored().items[0].phase).toBe('blocked');
    s.queue.push(completed());
    await restored().refresh(id);
    hold.release();
    await advance();
    expect(restored().items[0].phase).toBe('blocked');
    expect(s.inferences).toHaveLength(0);
    expect(s.asked).toHaveLength(1);
  });
  it('backs off after network failure and restores the normal interval after a successful poll', async () => {
    const s = await harness();
    s.get().bind(request, seed);
    s.queue.push(503, start, completed(84));
    await advance(10000);
    expect(s.get().items[0].problem).toBeTruthy();
    await advance(19999);
    expect(s.signals).toHaveLength(1);
    await advance(1);
    expect(s.get().items[0].problem).toBeUndefined();
    await advance(10000);
    expect(s.signals).toHaveLength(3);
    expect(s.get().items[0].phase).toBe('aligned');
  });
  it.each(['batch', 'version', 'stale', 'same-update'] as const)(
    'quarantines a %s mismatch and retires the old draft without accepting new evidence',
    async (reason) => {
      const s = await harness();
      const id = s.get().bind({ ...request, snapshot: completed() }, seed);
      await advance();
      expect(s.get().items[0].plan).toBeDefined();
      const latest = completed(71, 2);
      if (reason === 'batch') latest.batchId = 'B-42';
      if (reason === 'version') latest.version = 3;
      if (reason === 'stale') latest.updatedAt = 150;
      if (reason === 'same-update') latest.results[0].updateId = 'update-1';
      s.queue.push(latest);
      await s.get().refresh(id);
      expect(s.get().items[0]).toMatchObject({ phase: 'blocked', paused: true, reading: { value: 59 } });
      expect(s.get().items[0].plan).toBeUndefined();
      expect(s.state().book.outcomes).toHaveLength(1);
      await advance(30000);
      expect(s.signals).toHaveLength(1);
    },
  );
  it('keeps manual mode read-only until a direction is explicitly selected', async () => {
    const s = await harness();
    const id = s.get().bind({ ...request, auto: false, snapshot: completed() }, seed);
    await advance();
    expect(s.get().items[0].phase).toBe('deviation');
    expect(s.asked).toEqual([]);
    expect(s.inferences).toHaveLength(0);
    await s.get().review(id, 'Steps');
    expect(s.get().items[0].phase).toBe('draft');
    expect(s.asked).toEqual([]);
    expect(s.inferences).toHaveLength(1);
  });
});
