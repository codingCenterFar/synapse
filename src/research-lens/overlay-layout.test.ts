import { describe, expect, it } from 'vitest';
import { DEMO_ROUTES } from '../data/routes';
import type { SynthesisRoute } from '../types';
import { makeStressRoute } from '../routes/stress';
import { belongs, laneAlpha, position, sourceFor, superpose } from './overlay-layout';

const [short, second, long] = DEMO_ROUTES.aspirin;
describe('three-dimensional superposition', () => {
  it('aligns a molecule once, retains both role records and keeps genuine extra chemistry separate', () => {
    const original = structuredClone([short, long]);
    const plan = superpose(short, long);
    expect(plan.nodes.filter((row) => row.lane === 'shared')).toHaveLength(3);
    expect(plan.nodes.filter((row) => row.lane === 'candidate')).toHaveLength(3);
    expect(plan.links.filter((row) => row.lane === 'shared')).toHaveLength(2);
    expect(plan.links.filter((row) => row.lane === 'candidate')).toHaveLength(3);
    const acid = plan.nodes.find((n) => n.base?.id === 'salicylic')!;
    expect(acid.base?.kind).toBe('starting');
    expect(acid.candidate?.kind).toBe('intermediate');
    expect(sourceFor(acid, 0)).toBe('base');
    expect(sourceFor(acid, 1)).toBe('candidate');
    expect(sourceFor(acid, 0.5, { side: 'base', id: 'salicylic' })).toBe('base');
    expect(belongs(acid, { side: 'candidate', id: 'salicylic' })).toBe(true);
    expect([short, long]).toEqual(original);
  });
  it('keeps the locked coordinates fixed for every comparison and viewport', () => {
    for (const routes of Object.values(DEMO_ROUTES)) {
      for (const base of routes) {
        const anchors = new Map();
        for (const candidate of routes) {
          const graph = superpose(base, candidate, routes);
          expect(graph.dense).toBe(false);
          for (const [w, h] of [
            [288, 306],
            [717, 360],
            [1010, 500],
          ]) {
            const cells = new Set();
            for (const n of graph.nodes) {
              const pos = position(n, graph.columns, w, h);
              expect(Math.abs(pos.x)).toBeLessThan(w * 0.5);
              expect(Math.abs(pos.y)).toBeLessThan(h * 0.5);
              expect(cells.has(pos.x + ' ' + pos.y)).toBe(false);
              cells.add(pos.x + ' ' + pos.y);
              if (!n.base) continue;
              const key = w + ' ' + n.uid;
              if (anchors.has(key)) expect(pos).toEqual(anchors.get(key));
              else anchors.set(key, pos);
            }
          }
        }
      }
    }
  });
  it('matches canonical molecules with a different traversal order, never a shared id alone', () => {
    const r = structuredClone(second);
    const acid = r.nodes.find((n) => n.id === 'salicylic')!;
    acid.smiles = 'Oc1ccccc1C(O)=O';
    acid.name = '替代显示名';
    const group = superpose(short, r).nodes.find((n) => n.base?.id === 'salicylic');
    expect(group?.candidate).toBe(acid);
    const wrong = structuredClone(r);
    wrong.nodes.find((n) => n.id === 'salicylic')!.smiles = 'C';
    expect(superpose(short, wrong).nodes.filter((n) => n.lane === 'shared')).toHaveLength(2);
  });
  it('keeps repeated structures separate and never overlays stereoisomers', () => {
    const duplicate = structuredClone(short);
    duplicate.nodes.unshift({ ...duplicate.nodes[0], id: 'another' });
    const repeated = superpose(short, duplicate).nodes.filter((n) => n.ambiguous);
    expect(repeated).toHaveLength(3);
    expect(repeated.every((n) => n.lane !== 'shared')).toBe(true);
    const left = structuredClone(short),
      right = structuredClone(short);
    left.nodes[0].smiles = 'F[C@@H](Cl)Br';
    right.nodes[0].smiles = 'F[C@H](Cl)Br';
    expect(superpose(left, right).nodes.filter((n) => n.lane === 'shared')).toHaveLength(2);
  });
  it('marks the two overlays as separate when the same endpoints belong to different transformations', () => {
    const variant: SynthesisRoute = structuredClone(short);
    variant.reactions[0].prediction = { template: 124, prior: 0.5, filter: 0.5 };
    const links = superpose(short, variant).links;
    expect(links).toHaveLength(4);
    expect(links.every((link) => link.lane !== 'shared' && link.fork)).toBe(true);
  });
  it('keeps mix read-only and hides only the requested lane', () => {
    const layer = (v: number) =>
      ['base', 'shared', 'candidate'].map((k) => laneAlpha(k as 'base' | 'shared' | 'candidate', v));
    expect(layer(0)).toEqual([1, 1, 0]);
    expect(layer(0.5)).toEqual([1, 1, 1]);
    expect(layer(1)).toEqual([0, 1, 1]);
    expect(superpose(short, short).nodes).toHaveLength(short.nodes.length);
  });
  it('retains every molecule in the index for large graphs and bounds rendering work', () => {
    const r = makeStressRoute(1000);
    const graph = superpose(r, r);
    expect(graph.dense).toBe(true);
    expect(graph.nodes).toHaveLength(1000);
    expect(graph.links).toEqual([]);
  });
});
