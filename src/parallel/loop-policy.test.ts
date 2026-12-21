import { describe, expect, it } from 'vitest';
import { acceptMonitor, bindWatch, comparisonOf, event, readingKey, sameExperiment } from './loop-policy';
import type { Forecast, MonitorSnapshot, Reading, WatchRequest } from './loop-types';

const start: MonitorSnapshot = {
  experimentId: 1101,
  code: 'EX-1101',
  version: 2,
  batchId: null,
  status: 'RUNNING',
  terminal: false,
  completedAt: null,
  updatedAt: 100,
  stepTotal: 0,
  steps: [],
  results: [],
  forecasts: [],
  resultState: 'pending',
};
const prediction: Forecast = {
  metric: 'yield',
  value: 60,
  unit: '%',
  tolerance: 5,
  source: 'FC-9',
  forecastAt: 120,
};
const first: Reading = {
  recordId: 'lab-1',
  updateId: 'v1',
  metric: 'yield',
  value: 55,
  unit: '%',
  observedAt: 200,
  updatedAt: 210,
};
const ready: MonitorSnapshot = {
  ...start,
  batchId: 'B-01',
  status: 'COMPLETED',
  terminal: true,
  completedAt: 230,
  updatedAt: 230,
  results: [first],
  resultState: 'ready',
};
const make = (config: Partial<WatchRequest> = {}) =>
  bindWatch({
    targetId: 'target-001',
    snapshot: start,
    interval: 30,
    auto: true,
    metric: 'yield',
    ...config,
  });
const observed = (patch: Partial<Reading> = {}, forecasts: Forecast[] = []): MonitorSnapshot => ({
  ...ready,
  results: [{ ...first, ...patch }],
  forecasts,
});

describe('ACCS monitor identity and chronology', () => {
  it('locks the first nonempty batch and rejects different experiment identities, versions or batches', () => {
    const waiting = make();
    const assigned = acceptMonitor(waiting, { ...start, batchId: 'B-01' });
    expect(waiting.batch).toBeNull();
    expect(assigned.batch).toBe('B-01');
    expect(assigned.binding.snapshot.batchId).toBeNull();
    for (const patch of [
      { experimentId: 1102 },
      { code: 'EX-2' },
      { version: 3 },
      { batchId: 'B-02' },
      { batchId: null },
    ]) {
      expect(() => acceptMonitor(assigned, { ...ready, ...patch })).toThrow();
    }
    const result = acceptMonitor(assigned, ready);
    expect(result.reading).toEqual(first);
    expect(result.phase).toBe('received');
    expect(() => acceptMonitor(result, { ...start, batchId: 'B-01', updatedAt: 240 })).toThrow();
  });
  it('never moves the last known enterprise timestamp backwards, even across an absent stamp', () => {
    const w = make();
    const missing = { ...start, updatedAt: null };
    const older = { ...start, updatedAt: 99 };
    expect(() => acceptMonitor(w, older)).toThrow();
    expect(sameExperiment(w, missing)).toBeTruthy();
    expect(() => acceptMonitor(w, missing)).toThrow();
  });
  it('records progress alone when evidence is unavailable, never consuming nonterminal or mismatched data', () => {
    const w = make();
    for (const resultState of [
      'unconfigured',
      'invalid-config',
      'unavailable',
      'empty',
      'pending',
    ] as const) {
      const snapshot = { ...start, resultState, results: [] };
      expect(acceptMonitor(w, snapshot).reading).toBeUndefined();
    }
    expect(acceptMonitor(w, { ...ready, terminal: false }).reading).toBeUndefined();
    expect(acceptMonitor(w, { ...ready, completedAt: null }).reading).toBeUndefined();
    expect(acceptMonitor(w, { ...ready, batchId: null }).reading).toBeUndefined();
    expect(() => acceptMonitor(w, { ...ready, resultState: 'mismatch' })).toThrow();
    const done = acceptMonitor(w, ready);
    expect(() => acceptMonitor(done, { ...ready, results: [], resultState: 'unavailable' })).toThrow();
    const other = { ...ready, results: [{ ...first, metric: 'purity' as const }] };
    expect(acceptMonitor(w, other).reading).toBeUndefined();
    expect(() => acceptMonitor(done, other)).toThrow();
  });
  it('keeps a bounded event trail with the change of status and no mutation of earlier checkpoints', () => {
    const original = make();
    let copy = original;
    for (let i = 0; i < 65; i++) copy = event(copy, 'watching', String(i));
    expect(copy.events).toHaveLength(60);
    expect(copy.events.at(-1)?.message).toBe('64');
    expect(original.events).toHaveLength(1);
  });
});

describe('independent forecasts and target thresholds', () => {
  it('keeps zero distinct from no reading and never invents a target or forecast', () => {
    const row = acceptMonitor(make(), observed({ value: 0 }));
    expect(row.reading?.value).toBe(0);
    expect(comparisonOf(row)).toMatchObject({
      delta: undefined,
      outside: undefined,
      missed: undefined,
      deviation: false,
    });
    expect(row.phase).toBe('received');
    const strict = acceptMonitor(make({ goal: { operator: 'gte', value: 1 } }), observed({ value: 0 }));
    expect(comparisonOf(strict)).toMatchObject({ delta: undefined, missed: true, deviation: true });
    expect(strict.phase).toBe('deviation');
    const zero = acceptMonitor(make({ goal: { operator: 'lte', value: 0 } }), observed({ value: 0 }));
    expect(zero.phase).toBe('aligned');
    expect(comparisonOf(zero).missed).toBe(false);
  });
  it.each([
    [55, -5, false],
    [65, 5, false],
    [54.9, -5.1, true],
    [65.1, 5.1, true],
    [0, -60, true],
  ] as const)('compares %s to the absolute percentage-point tolerance', (value, delta, outside) => {
    const watch = acceptMonitor(make({ forecast: prediction }), observed({ value }));
    expect(comparisonOf(watch)).toMatchObject({ delta, outside, missed: undefined, deviation: outside });
    expect(comparisonOf(watch).description).toContain('个百分点');
    expect(watch.phase).toBe(outside ? 'deviation' : 'aligned');
  });
  it('handles decimal tolerance and does not turn an acceptable prediction into a passing threshold', () => {
    const w = make({
      forecast: { ...prediction, value: 0.2, tolerance: 0.1 },
      goal: { operator: 'lte', value: 0.25 },
    });
    const c = comparisonOf(acceptMonitor(w, observed({ value: 0.3 })));
    expect(c).toMatchObject({ outside: false, missed: true, deviation: true, delta: 0.1 });
    const within = acceptMonitor(
      make({ forecast: prediction, goal: { operator: 'gte', value: 20 } }),
      observed({ value: 35 }),
    );
    expect(comparisonOf(within)).toMatchObject({ missed: false, outside: true, deviation: true });
  });
  it('uses a late-arriving forecast only when its source predates the original measurement', () => {
    const received = acceptMonitor(make(), ready);
    const updated = acceptMonitor(received, observed({}, [prediction]));
    expect(updated.locked).toEqual(prediction);
    expect(updated.phase).toBe('aligned');
    expect(() =>
      acceptMonitor(received, observed({}, [{ ...prediction, forecastAt: first.observedAt }])),
    ).toThrow();
    expect(() => acceptMonitor(updated, observed({}, [{ ...prediction, source: 'FC-new' }]))).toThrow();
    expect(() => acceptMonitor(updated, observed({}, [{ ...prediction, tolerance: 7 }]))).toThrow();
    expect(acceptMonitor(updated, ready).locked).toEqual(prediction);
  });
  it('rejects a post-observation prediction even after multiple corrections move observation times later', () => {
    let w = acceptMonitor(make(), ready);
    w = acceptMonitor(w, observed({ observedAt: 215, updateId: 'v2', updatedAt: 235 }));
    w = acceptMonitor(w, observed({ observedAt: 220, updateId: 'v3', updatedAt: 245 }));
    expect(() =>
      acceptMonitor(
        w,
        observed({ observedAt: 220, updateId: 'v3', updatedAt: 245 }, [{ ...prediction, forecastAt: 205 }]),
      ),
    ).toThrow();
    expect(
      acceptMonitor(w, observed({ observedAt: 220, updateId: 'v3', updatedAt: 245 }, [prediction])).locked,
    ).toEqual(prediction);
  });
  it('keeps the oldest observation from a single snapshot containing multiple revisions', () => {
    const revised = { ...first, updateId: 'v2', observedAt: 219, updatedAt: 242 };
    const w = acceptMonitor(make(), { ...ready, results: [revised, first] });
    expect(w.earliestObservedAt).toBe(first.observedAt);
    expect(() => acceptMonitor(w, observed(revised, [{ ...prediction, forecastAt: 211 }]))).toThrow();
  });
  it('rechecks the earliest observation if older rows arrive without a new head revision', () => {
    const revised = { ...first, updateId: 'v2', observedAt: 219, updatedAt: 242 };
    const w = acceptMonitor(make(), observed(revised));
    const completeHistory = { ...ready, results: [revised, first] };
    expect(acceptMonitor(w, completeHistory).earliestObservedAt).toBe(first.observedAt);
    const locked = acceptMonitor(make({ forecast: { ...prediction, forecastAt: 211 } }), observed(revised));
    expect(() => acceptMonitor(locked, completeHistory)).toThrow();
  });
});

describe('revision integrity', () => {
  it('deduplicates polls then invalidates the previous plan, summary and votes after a real correction', () => {
    const old = acceptMonitor(make({ forecast: prediction }), observed({ value: 10 }));
    const drafted = {
      ...old,
      phase: 'draft' as const,
      summary: 'old',
      decision: 'Evidence' as const,
      progress: 'done',
      plan: { id: 'old' } as NonNullable<typeof old.plan>,
    };
    const duplicate = acceptMonitor(drafted, observed({ value: 10 }));
    expect(duplicate.plan).toBe(drafted.plan);
    expect(duplicate.events).toEqual(drafted.events);
    const revised = { ...first, updateId: 'v2', updatedAt: 211, value: 60 };
    const next = acceptMonitor(duplicate, { ...ready, results: [{ ...first, value: 10 }, revised] });
    expect(next.reading).toEqual(revised);
    expect(next.phase).toBe('aligned');
    expect(next.plan).toBeUndefined();
    expect(next.summary).toBeUndefined();
    expect(next.decision).toBeUndefined();
    expect(next.progress).toBeUndefined();
    expect(readingKey(ready, revised)).not.toBe(readingKey(ready, first));
    expect(() => acceptMonitor(next, ready)).toThrow();
  });
  it('rejects ambiguous records, reused revision IDs with mutated data, or stale corrections', () => {
    const active = acceptMonitor(make(), ready);
    for (const patch of [
      { value: 0 },
      { recordId: 'other' },
      { observedAt: 190 },
      { updatedAt: 222 },
      { updateId: 'new', updatedAt: 205 },
      { updateId: 'new', updatedAt: 210 },
    ]) {
      expect(() => acceptMonitor(active, observed(patch))).toThrow();
    }
    expect(() =>
      acceptMonitor(make(), { ...ready, results: [first, { ...first, recordId: 'B' }] }),
    ).toThrow();
    expect(() =>
      acceptMonitor(make(), { ...ready, results: [first, { ...first, updateId: 'v2' }] }),
    ).toThrow();
  });
});
