import { describe, it, expect } from 'vitest';
import { collection, family, partition, treeLayout, viewport, origin, interpolate } from './tree-layout';
import type { Source, Finding, Design, Marks } from './types';

const sources: Source[] = Array.from({ length: 500 }, (_, i) => ({
  id: 's' + i,
  title: '本机记录' + i,
  kind: i % 3 === 0 ? 'paper' : i % 3 === 1 ? 'experiment' : 'patent',
  reference: 'R' + i,
  text: '资料',
  keywords: [],
  smiles: [],
}));
const designs = (id: number, sourceIds: string[]): Design[] =>
  Array.from({ length: 6 }, (_, k) => ({
    id: 'd' + id + '-' + k,
    sourceIds: [sourceIds[k % sourceIds.length]],
    name: '候选',
    smiles: 'CO',
    change: '评审',
    basis: '记录',
    parent: 'CC',
    score: 50,
  }));
const findings: Finding[] = Array.from({ length: 24 }, (_, i) => {
  const sourceIds = ['s' + 2 * i, 's' + (2 * i + 1)];
  return {
    id: 'f' + i,
    title: '方向',
    terms: [],
    hypothesis: '待验证假设',
    basis: '记录',
    sourceIds,
    designs: designs(i, sourceIds),
  };
});
function extended() {
  const cases = structuredClone(findings);
  for (const [suffix, p, g] of [
    ['v', 'd0-0', 2],
    ['x', 'v1', 3],
  ] as const) {
    for (let i = 0; i < 4; i++)
      cases[0].designs.push({ ...cases[0].designs[0], id: suffix + i, derivedFrom: p, generation: g });
  }
  return cases;
}
const corpus = (marks: Marks = {}) => collection({ sources, marks, findings: extended() });
describe('frontier graph and instrument layout', () => {
  it('leaves an empty instrument without synthetic sources, hypotheses or designs', () => {
    const data = partition(collection({ sources: [], findings: [], marks: {} }), {});
    expect(treeLayout(960, 480, data, origin)).toMatchObject({ spots: [], links: [] });
  });
  it('includes any selected node among 500 sources and 24 directions without expanding every label', () => {
    const graph = corpus();
    for (const selected of ['s499', 's47', 'f23', 'd23-4', 'x1']) {
      const data = viewport(partition(graph, {}, selected), false);
      expect(data.sources.length).toBeLessThanOrEqual(6);
      expect(data.findings.length).toBeLessThanOrEqual(4);
      expect(data.designs.length).toBeLessThanOrEqual(6);
      expect([...data.sources, ...data.findings, ...data.designs].some((n) => n.id === selected)).toBe(true);
    }
  });
  it('traces the direct evidence and the real intermediate computational ancestors', () => {
    const graph = corpus();
    expect(family(graph, 'x1')).toEqual(new Set(['x1', 'v1', 'd0-0', 'f0', 's0']));
    const data = partition(graph, {}, 'x1', 'x1');
    const l = treeLayout(910, 476, data, origin);
    expect(l.links.map((e) => [e.from, e.to])).toEqual([
      ['s0', 'f0'],
      ['f0', 'd0-0'],
      ['d0-0', 'v1'],
      ['v1', 'x1'],
    ]);
    expect(l.spots.filter((s) => s.n.kind === 'design').map((s) => s.n.generation)).toEqual([1, 2, 3]);
    expect(l.links.some((e) => e.from === 'f0' && e.to === 'x1')).toBe(false);
  });
  it('keeps a selected parent and all its new children accessible', () => {
    const data = partition(corpus(), {}, 'd0-0', undefined, ['v0', 'v1', 'v2', 'v3']);
    expect(viewport(data, true).designs.map((n) => n.id)).toEqual(['d0-0', 'v0', 'v1', 'v2', 'v3']);
  });
  it('respects marks and never projects a removed node from an earlier view', () => {
    const data = corpus({ s0: 'exclude', f0: 'exclude', f17: 'pin' });
    expect(data.has('s0')).toBe(false);
    expect(data.has('x2')).toBe(false);
    const first = treeLayout(982, 497, partition(corpus(), {}, 'f0'), origin);
    const second = treeLayout(982, 497, partition(data, { f17: 'pin' }), origin);
    expect(second.spots.some((s) => s.n.id === 'f17')).toBe(true);
    expect(interpolate(first, second, 0.62).spots.some((s) => s.n.id === 'f0')).toBe(false);
  });
  it.each([
    [278, 232],
    [322, 345],
    [370, 372],
    [550, 298],
    [622, 320],
    [800, 485],
    [979, 546],
    [1310, 666],
  ])('keeps physical targets reachable at %i by %i', (w, h) => {
    const graph = corpus();
    for (const selected of ['s499', 'f2', 'd0-0', 'v1', 'x0'])
      for (const scope of [undefined, selected])
        for (const elevation of [-1.16, 0, 1.16])
          for (let k = 0; k < 7; k++) {
            const layer = treeLayout(w, h, partition(graph, {}, selected, scope), {
              yaw: k * 0.97,
              elevation,
            });
            const boxes = layer.spots.map((s) => ({
              left: s.x - s.w / 2,
              right: s.x + s.w / 2,
              top: s.y - s.r * 1.09,
              bottom: s.y - s.r * 1.09 + s.h,
            }));
            boxes.forEach((box, i) => {
              if (
                box.left < 0 ||
                box.right > w ||
                box.top < 0 ||
                box.bottom > h ||
                boxes
                  .slice(0, i)
                  .some(
                    (r) =>
                      r.left < box.right && r.right > box.left && r.top < box.bottom && r.bottom > box.top,
                  )
              )
                throw Error(JSON.stringify({ w, h, selected, scope, elevation, k, i, box }));
            });
          }
  });
});
