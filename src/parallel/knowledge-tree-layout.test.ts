import { describe, it, expect } from 'vitest';
import type { KnowledgeExperiment, KnowledgeFrame, KnowledgeTarget } from './program-types';
import {
  ancestors,
  descendants,
  home,
  layers,
  morphTree,
  navigation,
  nextDepth,
  placeTree,
  proof,
  records,
} from './knowledge-tree-layout';
const theme = { unit: '%' as const, topic: '研究方向' };
const experiment: KnowledgeExperiment = {
  id: 'M1-A1',
  branchId: 'A1',
  round: 1,
  stage: 'measured',
  actual: 0,
  experimentId: 399,
  steps: 2,
  exact: 1,
  reason: '实测',
};
function frame(size = 6, rounds = 8): KnowledgeFrame {
  const papers = Array.from({ length: 6 }, (_, i) => ({
    id: 'P' + (i + 1),
    title: '测试记录',
    year: '2024',
    doi: 'test-' + i,
    journal: '测试',
    topic: '记录',
  }));
  const hypotheses = Array.from({ length: 3 }, (_, i) => ({
    id: 'H' + (i + 1),
    text: '假设',
    basis: '来源',
    paperIds: ['P' + (2 * i + 1), 'P' + (2 * i + 2)],
  }));
  const targets = Array.from(
    { length: size },
    (_, i): KnowledgeTarget => ({
      id: 'M' + (i + 1),
      name: '候选',
      smiles: 'O',
      hypothesisId: 'H' + (Math.floor(i / 2) + 1),
      score: 60,
      status: 'funded',
      basis: '依据',
      reason: '通过',
      allocatedCents: 30000,
      reservedCents: 2400,
      committedCents: 21000,
      experiments:
        i >= 3
          ? []
          : Array.from({ length: rounds }, (_, k) => ({
              ...experiment,
              id: 'M' + (i + 1) + '-A' + (k + 1),
              branchId: 'A' + (k + 1),
              round: k + 1,
            })),
    }),
  );
  return {
    id: 'f',
    title: '测试',
    at: 10,
    state: 'running',
    budgetCents: 200000,
    committedCents: 63000,
    reservedCents: 7200,
    papers,
    hypotheses,
    targets,
  };
}
describe('knowledge tree snapshots', () => {
  it('does not reuse later targets or readings as if present at the selected time', () => {
    const empty = { ...frame(0), papers: [], hypotheses: [] };
    const map = records(empty, theme);
    expect([...map.keys()]).toEqual(['root']);
    expect(nextDepth(map, 'root', 'root')).toBeUndefined();
    expect(proof({ ...experiment, stage: 'verifying' })).toBeUndefined();
    expect(records(frame(), theme).get('M1-A1')?.reading).toBe('0%');
  });
  it('returns through the actual article of a many-to-one hypothesis', () => {
    const map = records(frame(), theme);
    expect(navigation(map, 'M1-A5', ['root', 'P2'])).toEqual(['root', 'P2', 'H1', 'M1', 'M1-A5']);
    expect(ancestors(map, 'H1')).toEqual(new Set(['H1', 'P1', 'P2', 'root']));
    expect(descendants(map, 'H1').has('M3')).toBe(false);
    expect(
      layers(map, 'P1', 'M1')
        .flatMap((g) => g.nodes)
        .some((n) => n.id === 'P2'),
    ).toBe(false);
  });
  it('reflects only genuine changes of the same target and neighboring snapshots', () => {
    const a = frame(),
      b = frame();
    b.at++;
    b.targets[0].allocatedCents += 12500;
    b.targets[1].allocatedCents -= 12500;
    b.targets[2].smiles = 'CC';
    expect(records(b, theme, a).get('M1')?.change).toBe(12500);
    expect(records(b, theme, a).get('M2')?.change).toBe(-12500);
    expect(records(b, theme, a).get('M3')?.change).toBeUndefined();
    expect(records(a, theme, b).get('M1')?.change).toBeUndefined();
  });
  it('reveals all and only the child observations of the selected molecule', () => {
    const map = records(frame(), theme);
    const overview = layers(map, 'root', 'M1-A3');
    expect(overview.at(-1)?.nodes.map((n) => n.id)).toEqual(['M1-A3', 'M2-A8', 'M3-A8']);
    const leaves = layers(map, 'M1', 'M1');
    expect(leaves.at(-1)?.nodes).toHaveLength(8);
    const from = placeTree(920, 540, map, 'root', 'M1', home);
    const to = placeTree(920, 540, map, 'M1', 'M1', home);
    const mid = morphTree(from, to, 0.34, home);
    expect(mid.spots.every((s) => s.node.id.startsWith('M1'))).toBeTruthy();
    expect(mid.wires.every((w) => w.points.every((p) => Number.isFinite(p.x + p.y + p.z)))).toBeTruthy();
  });
  it.each([
    [274, 166],
    [350, 221],
    [420, 302],
    [720, 420],
    [980, 560],
    [1338, 710],
  ])('keeps node actions separate at %i × %i', (width, height) => {
    for (const n of [1, 2, 4, 6]) {
      const map = records(frame(n), theme);
      for (const root of ['root', 'P2', 'H1', 'M1', 'M1-A3'])
        for (const pitch of [-1.1, 0, 1.1])
          for (let k = 0; k < 8; k++) {
            const l = placeTree(width, height, map, root, root, { yaw: k * 0.82, pitch });
            const bounds = l.spots.map((s) => ({
              id: s.node.id,
              x: s.x - s.w / 2,
              y: s.y - s.r * 1.07,
              r: s.x + s.w / 2,
              b: s.y - s.r * 1.07 + s.h,
            }));
            for (const [i, b] of bounds.entries()) {
              if (
                b.x < 0 ||
                b.r > width ||
                b.b > height ||
                b.y < 0 ||
                bounds.slice(0, i).some((a) => a.r > b.x && b.r > a.x && b.b > a.y && a.b > b.y)
              )
                throw Error(JSON.stringify({ width, height, n, root, pitch, k, b, bounds }));
            }
          }
    }
  });
});
