import { describe, it, expect } from 'vitest';
import {
  branchTrace,
  confirms,
  dispatchInfo,
  emergence,
  newBranches,
  reviewActivation,
  travel,
  verifiedChild,
} from './spatial-station-dispatch';
import { stationLayout, neutral, specimenRadius } from './spatial-station';
import type { StationNode, StationFrame, DispatchStage } from './station-types';

const base: StationNode = {
  id: 'origin',
  experimentId: 31,
  name: '示例',
  code: 'EX31',
  batchId: null,
  version: 2,
  round: 1,
  status: '结束',
  phase: 'draft',
  paused: false,
  metric: 'yield',
  unit: '%',
  steps: 2,
  checkedAt: 100,
  unread: 1,
};
const pending: StationNode = { ...base, dispatch: 'pending' };
const linked: StationNode = { ...base, dispatch: 'linked', linkedId: 32 };
const child: StationNode = {
  ...base,
  id: 'child',
  parent: base.id,
  round: 2,
  experimentId: 32,
  phase: 'queued',
};
const frame = (at: number, ...nodes: StationNode[]): StationFrame => ({
  id: String(at),
  at,
  nodes,
  watchId: nodes[0].id,
  kind: 'notice',
  title: '状态更新',
});

describe('receipt-driven growth', () => {
  it('opens the review only for the already focused, current pending item', () => {
    expect(reviewActivation(pending, pending.id, false)).toBe(true);
    expect(reviewActivation(pending, child.id, false)).toBe(false);
    expect(reviewActivation(pending, pending.id, true)).toBe(false);
    for (const n of [
      base,
      linked,
      { ...pending, paused: true },
      { ...pending, phase: 'archived' as const },
    ]) {
      expect(reviewActivation(n, n.id, false)).toBe(false);
    }
  });
  it('never substitutes a numeric receipt hint for a published experiment', () => {
    expect(verifiedChild(linked, [linked])).toBeUndefined();
    expect(newBranches(frame(1, pending), frame(2, linked))).toEqual([]);
    for (const stage of Object.keys(dispatchInfo) as DispatchStage[]) {
      const from = { ...linked, dispatch: stage };
      expect(confirms(from, child)).toBe(stage === 'linked');
      if (stage !== 'linked') expect(newBranches(frame(1, pending), frame(2, from, child))).toEqual([]);
    }
  });
  it('checks identities and direction rather than inferring continuity across unrelated watches', () => {
    expect(newBranches(frame(1, pending), frame(2, linked, child))).toEqual([child.id]);
    expect(newBranches(undefined, frame(2, linked, child))).toEqual([]);
    expect(newBranches(frame(2, pending), frame(1, linked, child))).toEqual([]);
    expect(newBranches(frame(1, linked, child), frame(2, linked, child))).toEqual([]);
    for (const wrong of [
      { ...child, id: base.id },
      { ...child, experimentId: 35 },
      { ...child, parent: 'other' },
    ])
      expect(newBranches(frame(1, pending), frame(2, linked, wrong))).toEqual([]);
  });
  it('keeps unconfirmed or off-page parents out of verified traces', () => {
    const single = stationLayout(890, 455, [child], neutral);
    expect(branchTrace(single.slots[0], single)).toBeUndefined();
    const pair = stationLayout(890, 455, [pending, child], neutral);
    expect(branchTrace(pair.slots[1], pair)).toBeUndefined();
  });
  it.each([
    [285, 142],
    [390, 272],
    [806, 550],
    [1330, 752],
  ])('connects published stations outside the molecule at %i px', (w, h) => {
    for (let n = 2; n <= (w < 300 ? 3 : 6); n++)
      for (let i = 0; i < 24; i++) {
        const extras = Array.from({ length: n - 2 }, (_, j) => ({
          ...base,
          id: 'other' + j,
          experimentId: 120 + j,
        }));
        const l = stationLayout(w, h, [linked, child, ...extras], { yaw: (i * Math.PI) / 12, tilt: 0.8 });
        const trace = branchTrace(l.slots[1], l)!;
        expect(travel(trace, 0).x).toBeCloseTo(l.slots[0].x);
        expect(travel(trace, 1).y).toBeCloseTo(l.slots[1].y);
        for (const p of trace.points) {
          const r = specimenRadius(l);
          if (p.x < 0 || p.x > w || p.y < 0 || p.y > h || Math.hypot(p.x - l.cx, p.y - l.cy + r * 0.98) < r)
            throw Error(JSON.stringify({ w, h, i, n, p, r }));
        }
      }
  });
  it('shows the connection before the station and makes the reduced-motion state final immediately', () => {
    expect(emergence(0)).toEqual({ reach: 0, station: 0, platform: 0, pulse: 0 });
    expect(emergence(400)).toMatchObject({ station: 0, platform: 0 });
    expect(emergence(1190).station).toBeGreaterThan(0.9);
    expect(emergence(Infinity)).toEqual({ reach: 1, station: 1, platform: 1, pulse: 1 });
  });
});
