import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  bindingProblem,
  fetchMonitor,
  manualForecastAllowed,
  validateSnapshot,
  validateWatch,
} from './watch-binding';
import type { LabOutcome } from './evolution-types';
import type { Forecast, MonitorSnapshot, Reading, WatchRequest } from './loop-types';

const snapshot: MonitorSnapshot = {
  experimentId: 17,
  code: 'X-17',
  version: 9,
  batchId: null,
  terminal: false,
  status: 'RUNNING',
  completedAt: null,
  updatedAt: 1000,
  stepTotal: 1,
  steps: [{ id: 'n1', name: '核验', code: 'ACT-Q', status: 'RUNNING' }],
  resultState: 'pending',
  results: [],
  forecasts: [],
};
const request: WatchRequest = { targetId: 'ref-1', metric: 'yield', snapshot, interval: 30, auto: true };
const prediction: Forecast = {
  metric: 'yield',
  unit: '%',
  value: 60,
  tolerance: 0,
  source: '报告-Q/3',
  forecastAt: 1100,
};
const result: Reading = {
  recordId: 'x1',
  updateId: '1',
  metric: 'yield',
  unit: '%',
  value: 0,
  observedAt: 1200,
  updatedAt: 1300,
};
const completed: MonitorSnapshot = {
  ...snapshot,
  status: 'COMPLETED',
  batchId: 'B-1',
  terminal: true,
  completedAt: 1250,
  updatedAt: 1350,
  stepTotal: 0,
  steps: [],
  results: [result],
  forecasts: [prediction],
  resultState: 'ready',
};
const validate = (s: unknown) => validateSnapshot(s, 17);

describe('typed ACCS snapshots', () => {
  it('rebuilds only permitted fields and preserves a measured zero', () => {
    const raw = {
      ...completed,
      account: 'unused',
      results: [{ ...result, cookie: 'unused' }],
      forecasts: [{ ...prediction, token: 'unused' }],
    };
    const typed = validate(raw);
    expect(typed).toEqual(completed);
    expect(typed.results[0].value).toBe(0);
    expect(typed.results[0]).not.toBe(raw.results[0]);
    expect(validate({ ...snapshot, steps: [{ ...snapshot.steps[0], token: 'unused' }] })).toEqual(snapshot);
  });
  it('fails closed when an observation lacks a matching completed experiment, revision, batch or source', () => {
    for (const patch of [
      { experimentId: 18 },
      { version: null },
      { batchId: null },
      { completedAt: null },
      { terminal: false },
      { code: null },
      { status: 'FAILED' },
      { status: 'RUNNING' },
      { stepTotal: 1, steps: snapshot.steps },
      { results: [] },
      { resultState: 'empty' },
      { results: [{ ...result, recordId: null }] },
      { results: [{ ...result, unit: 'min' }] },
      { results: [{ ...result, value: '0' }] },
      { results: [{ ...result, value: -1 }] },
      { results: [{ ...result, value: 101 }] },
      { results: [{ ...result, updatedAt: 900 }] },
      { results: [result, result] },
      { results: [result, { ...result, updateId: '2' }] },
      { results: [result, { ...result, metric: 'purity', updateId: '2', updatedAt: 1400 }] },
      { forecasts: [{ ...prediction, forecastAt: result.observedAt }] },
      { forecasts: [prediction, prediction] },
      { forecasts: [{ ...prediction, source: 'https://example.invalid' }] },
    ])
      expect(() => validate({ ...completed, ...patch })).toThrow();
    expect(
      validate({ ...completed, results: [result, { ...result, updateId: '2', value: 1, updatedAt: 1450 }] })
        .results,
    ).toHaveLength(2);
  });
  it('rejects malformed or oversized step data, raw credentials and nonfinite measurements', () => {
    for (const patch of [
      { experimentId: '17' },
      { batchId: 'token=123' },
      { code: 'https://example.invalid' },
      { stepTotal: null },
      { stepTotal: 0 },
      { steps: [...snapshot.steps, ...snapshot.steps], stepTotal: 2 },
      { stepTotal: 501, steps: Array(501).fill(snapshot.steps[0]) },
      { terminal: true },
      { status: 'COMPLETED' },
      { updatedAt: Date.now() + 100000 },
      { forecasts: [{ ...prediction, tolerance: NaN }] },
      { forecasts: [{ ...prediction, value: Infinity }] },
      { forecasts: [{ ...prediction, metric: 'score' }] },
    ])
      expect(() => validate({ ...snapshot, ...patch })).toThrow();
  });
});
describe('watch configuration and pre-observation constraints', () => {
  it('accepts unassigned pending runs, pending forecasts and explicit thresholds including zero', () => {
    expect(validateWatch(request)).toEqual(request);
    for (const interval of [10, 30, 60, 300]) {
      const combination = { ...request, interval, forecast: prediction, goal: { operator: 'gte', value: 0 } };
      expect(validateWatch(combination)).toEqual(combination);
    }
    expect(
      validateWatch({ ...request, snapshot: completed, goal: { value: 0, operator: 'lte' } }).forecast,
    ).toBeUndefined();
  });
  it('does not reinterpret goals, model scores or inventory as predictions and refuses postdating', () => {
    const row = { targetId: request.targetId } as LabOutcome;
    expect(manualForecastAllowed(snapshot, 'yield', request.targetId, [row])).toBe(false);
    expect(manualForecastAllowed(snapshot, 'yield', 'another', [row])).toBe(true);
    for (const candidate of [
      completed,
      { ...snapshot, resultState: 'unconfigured' as const },
      { ...snapshot, forecasts: [prediction] },
      { ...snapshot, resultState: 'unavailable' as const },
    ]) {
      expect(manualForecastAllowed(candidate, 'yield', request.targetId, [])).toBe(false);
      expect(() => validateWatch({ ...request, snapshot: candidate, forecast: prediction })).toThrow();
    }
    expect(
      validateWatch({ ...request, score: 99, stock: true, goal: { value: 45, operator: 'lte' } }).forecast,
    ).toBeUndefined();
    for (const patch of [
      { forecast: { ...prediction, source: '' } },
      { forecast: { ...prediction, metric: 'purity' } },
      { forecast: { ...prediction, tolerance: -1 } },
      { forecast: { ...prediction, source: 'sk-abcdef123456789' } },
      { forecast: { ...prediction, source: '参考库存' } },
      { forecast: { ...prediction, source: '路线评分' } },
      { snapshot: { ...completed, results: [result, { ...result, recordId: 'x2' }] } },
      { goal: { operator: 'lte', value: 101 } },
      { goal: { operator: 'eq', value: 5 } },
      { goal: null },
      { interval: 1 },
      { auto: 'true' },
      { metric: 'score' },
    ])
      expect(() => validateWatch({ ...request, ...patch })).toThrow();
  });
  it('cannot bind missing or conflicting identities', () => {
    for (const s of [
      { ...snapshot, version: null },
      { ...snapshot, code: null },
      { ...completed, batchId: null },
      { ...snapshot, resultState: 'mismatch' as const },
    ]) {
      expect(bindingProblem(s)).toBeTruthy();
      expect(() => validateWatch({ ...request, snapshot: s })).toThrow();
    }
  });
});
describe('same-origin monitor endpoint', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('uses the fixed GET path without sending credentials or looking up extra metadata', async () => {
    vi.stubGlobal('location', { hostname: 'localhost' });
    const request = vi.fn(async () => Response.json(snapshot));
    vi.stubGlobal('fetch', request);
    const { signal } = new AbortController();
    await expect(fetchMonitor(17, signal)).resolves.toEqual(snapshot);
    expect(request).toHaveBeenCalledExactlyOnceWith('/__synapse/accs/experiments/17/monitor', {
      method: 'GET',
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      signal,
    });
  });
  it('validates the ID, respects cancellation, and never exposes raw upstream errors', async () => {
    vi.stubGlobal('location', { hostname: '127.0.0.1' });
    const request = vi.fn(async () => Response.json({ error: 'secret-raw-message' }, { status: 403 }));
    vi.stubGlobal('fetch', request);
    const { signal } = new AbortController();
    for (const id of [0, -1, 3.2, Number.MAX_SAFE_INTEGER + 1])
      await expect(fetchMonitor(id, signal)).rejects.toThrow();
    await expect(fetchMonitor(17, AbortSignal.abort())).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
    await expect(fetchMonitor(17, signal)).rejects.toThrow('企业服务未授权读取此实验。');
  });
});
