import { describe, it, expect } from 'vitest';
import type { StationNode, StationFrame } from './station-types';
import {
  ancestry,
  specimenRadius,
  eventIndexes,
  inspectLayout,
  neutral,
  observation,
  stateText,
  stationLayout,
  stationPage,
  tone,
} from './spatial-station';

const nodes: StationNode[] = Array.from({ length: 48 }, (_, i) => ({
  id: 'w' + i,
  experimentId: 1001 + i,
  code: 'EX' + i,
  round: Math.floor(i / 2) + 1,
  parent: i >= 2 ? 'w' + (i - 2) : undefined,
  name: '目标',
  status: '处理中',
  phase: i % 3 === 0 ? 'decision' : 'watching',
  batchId: null,
  paused: false,
  version: 1,
  unread: i % 2,
  metric: 'yield',
  unit: '%',
  steps: i,
  checkedAt: null,
}));
const frames: StationFrame[] = nodes.map((n, i) => ({
  id: 'f' + i,
  watchId: n.id,
  nodes: nodes.slice(0, i + 1),
  at: i + 1,
  kind: 'event',
  title: '本次记录',
}));

describe('station snapshots', () => {
  it('follows exact node identities through the recorded parent links, not reused experiment codes', () => {
    const data = frames.slice(0, 7);
    expect(eventIndexes(data, 'w2')).toEqual([0, 2, 4, 6]);
    expect(eventIndexes(data, 'w5')).toEqual([1, 3, 5]);
    expect(ancestry(data[4].nodes, nodes[4]).map((n) => n.id)).toEqual(['w0', 'w2', 'w4']);
    const broken = data.map((f) => ({
      ...f,
      nodes: f.nodes.map((n) => ({ ...n, experimentId: 1, parent: 'missing' })),
    }));
    expect(eventIndexes(broken, 'w2')).toEqual([2]);
    const cycle = [
      { ...nodes[0], parent: 'w1' },
      { ...nodes[1], parent: 'w0' },
    ];
    expect(ancestry(cycle, cycle[1])).toHaveLength(2);
  });
  it('never leaks a future result into a historical selection', () => {
    const prior = stationPage(frames[0], nodes[7].id);
    expect(prior.current?.id).toBe('w0');
    expect(prior.unread).toBe(0);
    expect(prior.pages).toBe(1);
    const latest = stationPage(frames.at(-1));
    expect(latest.page).toBe(7);
    expect(latest.pages).toBe(8);
    expect(latest.items).toHaveLength(6);
    expect(latest.unread).toBe(24);
    expect(latest.decisions).toHaveLength(16);
    expect(stationPage(undefined)).toMatchObject({ items: [], current: undefined, unread: 0, decisions: [] });
  });
  it('distinguishes status record counts, true zero measurements and paused monitoring', () => {
    expect(observation(nodes[0])).toBe('0 条步骤记录');
    expect(observation({ ...nodes[1], actual: 0 })).toBe('收率 0%');
    expect(stateText({ ...nodes[1], paused: true })).toBe('已暂停');
    expect(tone(nodes[0])).toBe('amber');
  });
  it('gives an idle instrument but no dummy run to an empty station', () => {
    const layout = stationLayout(880, 370, [], neutral);
    expect(layout.slots).toHaveLength(0);
    expect(layout.core).toBeGreaterThan(90);
    expect(inspectLayout(stationLayout(880, 370, nodes.slice(0, 5), neutral), 1).slots).toHaveLength(0);
  });
  it.each([
    [300, 200],
    [390, 282],
    [510, 277],
    [710, 284],
    [910, 366],
    [1320, 572],
  ])('keeps the equipment, core and labels separated at %i px across full orbits', (w, h) => {
    for (let count = 1; count <= 6; count++)
      for (let i = 0; i < 90; i += 3)
        for (const tilt of [0.33, 0.7, 1.12]) {
          const g = stationLayout(w, h, nodes.slice(0, count), { yaw: (i * Math.PI) / 180, tilt });
          const bounds = g.slots.map((s) => ({
            x: s.x,
            y: s.y - 0.71 * s.r + g.label * 0.5,
            w: g.chip,
            h: 2.82 * s.r + g.label,
          }));
          bounds.push({ x: g.cx, y: g.cy, w: g.core * 1.75, h: g.core * 1.76 });
          for (const [j, a] of bounds.entries()) {
            const collision = bounds
              .slice(j + 1)
              .some((b) => Math.abs(a.x - b.x) < (a.w + b.w) / 2 && Math.abs(a.y - b.y) < (a.h + b.h) / 2);
            const clipped = a.x - a.w / 2 < 0 || a.x + a.w / 2 > w || a.y - a.h / 2 < 0 || a.y + a.h / 2 > h;
            if (collision || clipped)
              throw Error(JSON.stringify({ count, i, tilt, collision, clipped, a, core: g.core }));
          }
        }
  });
});

it('keeps the entire rotating molecule above the plinth and clear of other models', () => {
  for (const w of [300, 612, 910]) {
    const height = w === 300 ? 215 : 510;
    for (let n = 1; n <= 6; n++)
      for (let i = 0; i < 60; i++) {
        const l = stationLayout(w, height, nodes.slice(0, n), { yaw: (i * Math.PI) / 30, tilt: 0.76 });
        const r = specimenRadius(l);
        if (l.cy - r * 1.98 <= 0) throw Error('Molecule clipped');
        for (const p of l.slots) {
          if (
            Math.abs(p.x - l.cx) < l.chip / 2 + r &&
            p.y - p.r * 2.12 < l.cy + 0.02 * r &&
            p.y + 0.7 * p.r + l.label > l.cy - r * 1.98
          )
            throw Error('Molecule obscures station');
        }
      }
  }
});
