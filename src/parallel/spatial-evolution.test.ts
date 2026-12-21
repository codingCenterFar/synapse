import { describe, it, expect } from 'vitest';
import type { EvolutionFrame, EvolutionNode } from './evolution-types';
import {
  teamScore,
  memberTone,
  network,
  relations,
  linksFor,
  pointOn,
  overview,
  keyFor,
} from './spatial-evolution';

const nodes: EvolutionNode[] = Array.from({ length: 8 }, (_, i) => ({
  id: 'entry-' + i,
  slot: 'P' + (i + 1),
  model: 'Model ' + i,
  role: '分析',
  active: i < 5,
  runs: 1,
  correct: 0,
  attempts: 0,
}));
const a = nodes[0].id,
  b = nodes[1].id,
  c = nodes[2].id;
const first: EvolutionFrame = {
  id: 'frame1',
  at: 1,
  kind: 'study',
  label: '研究',
  nodes,
  links: [
    { from: a, to: b, kind: 'agree', count: 3 },
    { from: a, to: c, kind: 'dissent', count: 1 },
  ],
};
const next: EvolutionFrame = {
  ...first,
  id: 'frame2',
  at: 2,
  links: [
    { from: b, to: a, kind: 'agree', count: 3 },
    { from: a, to: b, kind: 'challenge', count: 2 },
    { from: b, to: a, kind: 'verify', count: 1 },
    { from: b, to: a, kind: 'challenge', count: 1 },
    { from: c, to: a, kind: 'dissent', count: 1 },
  ],
};

describe('team review projection', () => {
  it('keeps reciprocal counts explicit but renders a single selectable pair', () => {
    const { pairs, totals } = relations(next, first);
    expect(totals).toEqual({ challenge: 3, agree: 3, verify: 1, dissent: 1 });
    expect(pairs).toHaveLength(2);
    expect(pairs[0]).toMatchObject({ kind: 'challenge', total: 7, increased: true });
    expect(pairs[1]).toMatchObject({ kind: 'dissent', total: 1, increased: false });
    expect(pairs[0].links[0]).toEqual(next.links[1]);
    expect(keyFor(b, a)).toBe(keyFor(a, b));
    expect(relations(next, first, 'challenge').pairs[0].links).toEqual([next.links[1], next.links[3]]);
  });
  it('omits missing or reflexive endpoints and never invents an edge for an unobserved model', () => {
    expect(
      relations({
        ...first,
        links: [
          { from: a, to: a, count: 3, kind: 'agree' },
          { from: b, to: 'absent', count: 1, kind: 'verify' },
        ],
      }).pairs,
    ).toEqual([]);
    expect(relations({ ...first, links: [] }).pairs).toEqual([]);
  });
  it('separates reciprocal interactions in a small team without moving the endpoints', () => {
    const layout = network(720, 315, nodes.slice(0, 2), undefined, overview);
    const arcs = linksFor(layout, relations({ ...next, nodes: nodes.slice(0, 2) }).pairs);
    expect(arcs).toHaveLength(4);
    expect(new Set(arcs.map((arc) => Math.round(pointOn(arc.points, 0.5).y))).size).toBe(4);
    expect(arcs.every((arc) => arc.from.id === arc.link.from && arc.to.id === arc.link.to)).toBe(true);
  });
  it('maps relation picking to the same endpoints during rotation and focus', () => {
    const { pairs } = relations(next, first);
    for (const yaw of [0, -1.33, 4]) {
      const layout = network(880, 380, nodes, b, { ...overview, yaw });
      const selected = linksFor(layout, pairs, b, keyFor(a, b)).find((arc) => arc.strong)!;
      const x = layout.nodes[0],
        y = layout.nodes[1];
      expect(pointOn(selected.points, 0)).toEqual({ x: x.x, y: x.y, z: x.z });
      expect(pointOn(selected.points, 1)).toEqual({ x: y.x, y: y.y, z: y.z });
      expect(y.x).toEqual(layout.cx);
    }
  });
  it.each([
    [300, 230],
    [390, 280],
    [510, 250],
    [620, 295],
    [910, 358],
    [1430, 610],
  ])('fits models and badges through a full orbit at %i px', (width, height) => {
    for (const tilt of [0.58, 0.91, 1.47])
      for (let k = 0; k < 90; k += 2)
        for (let n = 1; n <= 8; n++)
          for (const focused of [a, undefined]) {
            const g = network(width, height, nodes.slice(0, n), focused, { tilt, yaw: (k * Math.PI) / 180 });
            for (const [i, v] of g.nodes.entries()) {
              const clipped =
                v.x - g.chip * 0.5 < 0 ||
                v.x + g.chip * 0.5 > width ||
                v.y - v.r < 0 ||
                v.y + v.r + g.labelH > height;
              const overlap = g.nodes
                .slice(i + 1)
                .some((u) => Math.abs(v.x - u.x) < g.chip && Math.abs(v.y - u.y) < u.r + v.r + g.labelH);
              if (clipped || overlap)
                throw Error(
                  JSON.stringify({ width, height, k, n, tilt, focused, clipped, overlap, chip: g.chip }),
                );
            }
          }
  });
});

it('uses only measured profiles for the crystal and distinct station colors', () => {
  expect(teamScore(nodes)).toBeUndefined();
  const scores = { planning: 84, reasoning: 80, literature: 82, materials: 74, process: 64, review: 52 };
  const p = teamScore([
    ...nodes.slice(2),
    { ...nodes[0], scores },
    { ...nodes[1], scores: { ...scores, planning: 0 } },
  ])!;
  expect(p.count).toBe(2);
  expect(p.scores).toEqual([42, 80, 82, 74, 64, 52]);
  expect(new Set(nodes.map((n, i) => memberTone(n.slot, i, false))).size).toBe(8);
});
it('keeps selectable links clear of the team instrument throughout rotation', () => {
  for (const n of [2, 3, 4, 8])
    for (const yaw of [0, 0.1, 0.5, 1.14, 2.71]) {
      const view = network(870, 403, nodes.slice(0, n), undefined, { yaw, tilt: 0.87 });
      const links = view.nodes.flatMap((a, i) =>
        view.nodes.slice(i + 1).map((b) => ({ from: a.id, to: b.id, kind: 'agree' as const, count: 1 })),
      );
      for (const arc of linksFor(view, relations({ ...first, links }).pairs)) {
        for (let t = 0; t <= 80; t++) {
          const p = pointOn(arc.points, t / 80);
          if (Math.hypot(p.x - view.cx, p.y - view.cy) < view.core + 2)
            throw Error('Link obscured by instrument');
        }
      }
    }
});
