import { describe, it, expect } from 'vitest';
import {
  activities,
  cameraTilt,
  cameraZoom,
  framing,
  home,
  labels,
  parts,
  pick,
  pinPositions,
  presented,
  projection,
  screenSpots,
  stations,
} from './spatial-loop';
import type { LoopVisual } from './loop-types';
const data: LoopVisual = {
  experimentId: 42,
  code: 'EX42',
  status: '等待确认',
  batchId: null,
  phase: 'watching',
  paused: false,
  steps: [],
  stepTotal: null,
  metric: 'yield',
  unit: '%',
  goal: 80,
  team: [],
};

describe('loop observations', () => {
  it('keeps molecular context without leaking prior readings after unbinding', () => {
    const clean = presented({ ...data, smiles: 'CC', experimentId: 0, actual: 89, expected: 91, delta: -2 });
    expect(clean.smiles).toBe('CC');
    const view = projection(clean);
    expect(view.actual).toBeUndefined();
    expect(view.expected).toBeUndefined();
    expect(view.goal).toBe('');
    expect(view.diff).toBe('');
    expect(Object.values(view.reached).some(Boolean)).toBe(false);
  });
  it('never invents a forecast from a goal, an unmatched reading or missing records', () => {
    const empty = projection(data);
    expect(empty.expected).toBeUndefined();
    expect(empty.diff).toBe('');
    expect(empty.observed).toBe('待实测');
    expect(empty.goal).toBe('目标 80%');
    expect(projection({ ...data, actual: 0, expected: 80 }).forecast).toBe('预测不可比');
    expect(projection({ ...data, actual: 12, delta: -68 }).delta).toBeUndefined();
    expect(projection({ ...data, experimentId: 0 }).running).toBe(false);
  });
  it('retains zero, signed percentage points, monetary amounts and out-of-tolerance states', () => {
    const zero = projection({ ...data, actual: 0, expected: 0, tolerance: 0, delta: 0 });
    expect(zero.observed).toBe('0%');
    expect(zero.diff).toBe('0 个百分点');
    expect(zero.alert).toBe(false);
    const gap = projection({
      ...data,
      phase: 'reviewing',
      expected: 80,
      actual: 78.5,
      delta: -1.5,
      tolerance: 1,
    });
    expect(gap.diff).toBe('-1.5 个百分点');
    expect(gap.alert).toBe(true);
    const cost = projection({ ...data, metric: 'cost', unit: 'CNY', expected: 820, actual: 874, delta: 54 });
    expect(cost.gaugeMax).toBe(874);
    expect(cost.diff).toBe('+54 CNY');
  });
  it('separates status row counts from completion and only marks present review members', () => {
    const step = { id: 'one', name: '平台记录', code: 'X', status: '未知' };
    const state = { ...data, stepTotal: 10, steps: [step, { ...step, id: 'two', code: 'Y' }] };
    const view = projection({
      ...state,
      phase: 'reviewing',
      paused: true,
      team: [{ id: 'P1', state: 'error', role: '核对', model: 'model' }],
    });
    expect(view.status.experiment).toBe('10 条状态');
    expect(view.status.review).toBe('0 / 1 人完成');
    expect(view.running).toBe(false);
    expect(activities(state, 'two').current?.code).toBe('Y');
    expect(activities(state, 'expired').current?.id).toBe('one');
    expect(activities(state, 'two').auxiliary).toEqual(step);
  });
});
describe('3D bench projection', () => {
  it('does not pick hidden equipment in focused view', () => {
    const view = [{ id: 'experiment' as const, x: 80, y: 80, top: 45, foot: 120, radius: 34 }];
    expect(pick(view, 80, 80)).toBe('experiment');
    expect(pick(view, 80, 80, 'target')).toBeUndefined();
  });
  it('constrains direct manipulation without blocking overview recovery', () => {
    expect(cameraTilt(-12)).toBeGreaterThan(0);
    expect(cameraTilt(40)).toBeLessThan(Math.PI / 2);
    expect(cameraZoom(0)).toBeGreaterThan(0);
  });
  it.each([
    [300, 266],
    [390, 315],
    [510, 306],
    [740, 362],
    [980, 400],
    [1400, 680],
  ])('keeps the overview and focus in frame at %i px', (w, h) => {
    const layout = stations(w, h);
    for (const tilt of [0.31, 0.53, 1.28])
      for (let yaw = 0; yaw < 6.28; yaw += 0.31) {
        const view = framing(layout, w, h, { yaw, tilt, zoom: 1, split: false });
        const spots = screenSpots(w, h, view);
        const pins = pinPositions(spots, w, h);
        for (const p of spots) {
          if (p.x - p.radius < 0 || p.x + p.radius > w || p.foot > h || p.top < 0)
            throw Error('Out of frame ' + p.id);
        }
        expect(pins.every((a) => a.x > 0 && a.x < w && a.y > 0 && a.y < h)).toBe(true);
      }
    const overview = screenSpots(w, h, framing(layout, w, h, { ...home, split: false }));
    for (const area of parts) {
      const p = overview.find((v) => v.id === area)!;
      expect(pick(overview, p.x, (p.foot + p.top) * 0.5)).toBe(area);
      const focused = screenSpots(w, h, framing(layout, w, h, { ...home, focused: area, split: true })).find(
        (s) => s.id === area,
      )!;
      expect(focused.x).toBeCloseTo(w * 0.5);
      expect(focused.top).toBeGreaterThan(0);
      expect(focused.foot).toBeLessThan(h);
    }
  });
  it('hides cropped technical annotations, avoiding collisions and narrow layouts', () => {
    const marks = Array.from({ length: 8 }, (_, i) => ({
      title: '成员 ' + i,
      info: '角色',
      x: 400 + i * 10,
      y: 150 + i,
    }));
    const panels = labels(marks, 890, 340);
    expect(panels).toHaveLength(8);
    expect(labels(marks, 390, 300)).toHaveLength(0);
    for (const [i, p] of panels.entries())
      expect(panels.slice(i + 1).some((q) => p.side === q.side && Math.abs(p.top - q.top) < 50)).toBe(false);
  });
});
