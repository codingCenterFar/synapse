import { describe, expect, it } from 'vitest';
import { autonomyFocus, autonomyGauges, autonomySeries, signalOf, money } from './spatial-station-autonomy';
import { newBranches } from './spatial-station-dispatch';
import type { AutonomyView, StationFrame, StationNode } from './station-types';

const autonomy: AutonomyView = {
  id: 'grant',
  anchorId: 'A',
  currentId: 'C',
  state: 'active',
  message: '',
  version: 1,
  at: 0,
  baseline: 60,
  latest: 75,
  goal: { operator: 'gte', value: 90 },
  budgetCents: 240000,
  maxRounds: 4,
  roundCents: 60000,
  usedRounds: 2,
  reservedRounds: 1,
  committedCents: 120000,
  reservedCents: 60000,
  maxSteps: 8,
  minExact: 50,
  minReviewers: 2,
  directions: ['Steps'],
  allowSame: false,
};
const root: StationNode = {
  id: 'A',
  experimentId: 107,
  code: 'EX-A',
  name: '核查',
  batchId: null,
  version: 1,
  round: 1,
  status: 'COMPLETED',
  phase: 'draft',
  metric: 'yield',
  unit: '%',
  steps: 1,
  actual: 60,
  checkedAt: 99,
  unread: 0,
  paused: false,
  dispatch: 'linked',
  linkedId: 108,
  autonomy,
};
const child: StationNode = {
  ...root,
  id: 'B',
  experimentId: 108,
  parent: 'A',
  round: 2,
  actual: 69,
  linkedId: 109,
};
const frontier: StationNode = {
  ...root,
  id: 'C',
  experimentId: 109,
  parent: 'B',
  round: 3,
  actual: 75,
  dispatch: 'sending',
  linkedId: undefined,
};
const frame = (at: number, nodes: StationNode[]): StationFrame => ({
  id: String(at),
  at,
  nodes,
  kind: 'update',
  title: '状态',
  watchId: 'C',
});

describe('autonomy observations', () => {
  it('tracks a measured gap from the first real observation, and never falls back to the forecast', () => {
    expect(autonomyGauges(autonomy)).toMatchObject({ gap: 15, progress: 0.5 });
    expect(autonomyGauges({ ...autonomy, latest: 54 }).progress).toBe(0);
    expect(autonomyGauges({ ...autonomy, latest: 94 }).progress).toBe(1);
    expect(autonomyGauges({ ...autonomy, latest: undefined }).progress).toBeUndefined();
    expect(autonomyGauges({ ...autonomy, baseline: undefined }).progress).toBeUndefined();
  });
  it('keeps a real zero and inverts progress for lower-is-better goals', () => {
    const a = { ...autonomy, goal: { operator: 'lte' as const, value: 0 }, baseline: 40, latest: 10 };
    expect(autonomyGauges(a)).toMatchObject({ progress: 0.75, gap: 10 });
    expect(autonomyGauges({ ...a, latest: 0 })).toMatchObject({ progress: 1, gap: 0 });
    expect(autonomyGauges({ ...a, baseline: 0, latest: 0 })).toMatchObject({ progress: 1, gap: 0 });
  });
  it('keeps held limits distinct from posted amounts, including exact cent values', () => {
    expect(autonomyGauges(autonomy)).toMatchObject({
      rounds: { used: 0.5, held: 0.25 },
      budget: { used: 0.5, held: 0.25 },
    });
    expect(autonomyGauges({ ...autonomy, committedCents: 240000 }).budget).toEqual({ used: 1, held: 0 });
    expect(autonomyGauges({ ...autonomy, maxRounds: 0 }).rounds).toEqual({ used: 0, held: 0 });
    expect(money(12345)).toBe('¥123.45');
  });
  it('uses the watched tip, avoiding unrelated experiments and missing grants', () => {
    const other = { ...frontier, id: 'D', parent: 'B', actual: 94 };
    expect(autonomyFocus(autonomy, [root, child, frontier, other])).toBe(frontier);
    expect(autonomyFocus(autonomy, [root, child, other])).toBeUndefined();
    expect(autonomyFocus({ ...autonomy, id: 'different' }, [frontier])).toBeUndefined();
    expect(signalOf(child)).toBeUndefined();
    expect(signalOf({ ...frontier, autonomy: { ...autonomy, state: 'attention' } })?.title).toBe('需要介入');
    expect(signalOf({ ...frontier, autonomy: { ...autonomy, state: 'achieved' } })?.title).toBe('目标达成');
  });
  it('draws no invented observations across an interrupted series or a boundary', () => {
    const series = autonomySeries(autonomy, [root, child, frontier]);
    expect(series.points.map((p) => p.node.id)).toEqual(['A', 'B', 'C']);
    expect(series.threshold).toBeLessThan(series.points[2].y);
    expect(series.path).toContain('L');
    const gap = autonomySeries(autonomy, [root, { ...child, actual: undefined }, frontier]);
    expect(gap.path).not.toContain('L');
    expect(gap.points.map((p) => p.node.id)).toEqual(['A', 'C']);
    expect(
      autonomySeries(autonomy, [root, { ...child, metric: 'purity' }, frontier]).points.map((p) => p.node.id),
    ).toEqual(['C']);
    expect(autonomySeries(autonomy, [root, child]).points).toHaveLength(0);
    expect(
      autonomySeries({ ...autonomy, anchorId: 'B' }, [root, child, frontier]).points.map((p) => p.node.id),
    ).toEqual(['B', 'C']);
  });
  it('grows the first verified edge once even when join and receipt arrive in separate frames', () => {
    const verifying = { ...child, dispatch: 'verifying' as const };
    const pending = frame(1, [root, verifying]);
    const joined = frame(2, [root, verifying, frontier]);
    const linked = frame(3, [root, child, frontier]);
    expect(newBranches(pending, joined)).toEqual([]);
    expect(newBranches(joined, linked)).toEqual(['C']);
    expect(newBranches(linked, frame(4, linked.nodes))).toEqual([]);
  });
});
