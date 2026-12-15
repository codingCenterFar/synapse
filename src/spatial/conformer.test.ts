import { readFileSync } from 'node:fs';
import { Resources, Molecule } from 'openchemlib';
import { beforeAll, describe, expect, it } from 'vitest';
import { DEMO_ROUTES } from '../data/routes';
import { EXAMPLES } from '../data/examples';
import { alignCandidates, compareStructures } from '../routes/difference';
import { calculateConformer } from './conformer';
import { separation } from './model';
import { initialCamera, pickAtom, project, rotate } from './projection';

beforeAll(() => {
  Resources.register(readFileSync('node_modules/openchemlib/dist/resources.json', 'utf8'));
});

describe('read-only spatial models', () => {
  it('validates the example graph, atom correspondence, added H and stereo uncertainty', () => {
    const inputs = new Set(
      Object.values(DEMO_ROUTES)
        .flat()
        .flatMap((r) => r.nodes.map((n) => n.smiles)),
    );
    const warnings = [];
    for (const smiles of inputs) {
      const input = Molecule.fromSmiles(smiles);
      const result = calculateConformer(smiles);
      if ('error' in result) throw new Error(smiles + ' ' + result.error);
      const { atoms, bonds, formula, ambiguous } = result.model;
      expect(formula).toBe(input.getMolecularFormula().formula);
      if (ambiguous) warnings.push(smiles);
      atoms.forEach((atom, i) => {
        expect(atom.xyz.every(Number.isFinite)).toBe(true);
        if (i < input.getAllAtoms()) {
          expect(atom.source).toBe(i);
          expect(atom.element).toBe(input.getAtomLabel(i));
        } else {
          expect(atom.element).toBe('H');
          expect(atom.source).toBeNull();
        }
      });
      expect(bonds.filter((b) => b.from < input.getAllAtoms() && b.to < input.getAllAtoms())).toHaveLength(
        input.getAllBonds(),
      );
      for (const { from, to, order } of bonds) {
        const length = separation(atoms[from].xyz, atoms[to].xyz);
        expect(length).toBeGreaterThan(0.1);
        if (atoms[from].source !== null && atoms[to].source !== null) {
          expect(order).toBe(input.getBondOrder(input.getBond(from, to)));
        }
      }
    }
    expect(inputs.size).toBe(19);
    expect(warnings).toHaveLength(2);
    expect(warnings).toContain(EXAMPLES.find((e) => e.id === 'ibuprofen')!.smiles);
  }, 30000);
  it('keeps explicit stereochemistry and does not combine disconnected inputs', () => {
    for (const smiles of ['C[C@H](F)Cl', 'C[C@@H](F)Cl', 'C/C=C/C', 'C/C=C\\C']) {
      const data = calculateConformer(smiles);
      expect(data).toMatchObject({ model: { ambiguous: false } });
    }
    for (const s of ['CCO.CCO', 'C>>O', 'invalid', '', 'C'.repeat(130)])
      expect(calculateConformer(s)).toHaveProperty('error');
  }, 10000);
  it('fits the full model, preserves handedness, and picks the front atom', () => {
    const result = calculateConformer(EXAMPLES[0].smiles);
    if ('error' in result) throw new Error(result.error);
    const model = result.model;
    expect([model.atoms.length, model.bonds.length]).toEqual([21, 21]);
    const pose = rotate(initialCamera(model), 0.53, 0.29);
    const [a, b, c] = pose;
    const det =
      a[0] * (b[1] * c[2] - c[1] * b[2]) + a[1] * (b[2] * c[0] - c[2] * b[0]) + a[2] * (b[0] * c[1] - c[0] * b[1]);
    expect(det).toBeCloseTo(1, 8);
    for (const [w, h] of [
      [284, 220],
      [3840, 2160],
    ]) {
      const image = project(model, pose, w, h, 1, 0, true);
      for (const atom of image.points) {
        expect(atom.x - atom.radius).toBeGreaterThan(0);
        expect(atom.x + atom.radius).toBeLessThan(w);
        expect(atom.y - atom.radius).toBeGreaterThan(0);
        expect(atom.y + atom.radius).toBeLessThan(h);
      }
    }
    const p = { index: 0, x: 10, y: 10, z: 0, radius: 4, tint: 'red' };
    expect(pickAtom([p, { ...p, z: 3, index: 1 }], 10, 10)).toBe(1);
    expect(pickAtom([p], 20, 20)).toBeNull();
    expect(project(model, pose, 580, 400, 1, 1, false).points).toHaveLength(13);
  }, 10000);
  it('compares chemical identity separately from role and avoids merging repeated occurrences', () => {
    const [a, , c] = DEMO_ROUTES.aspirin;
    const delta = compareStructures(a, c);
    expect(delta).toMatchObject({ shared: 3, leftOnly: 0, rightOnly: 3, ambiguous: 0 });
    expect(delta.changes.map((row) => row.before.name)).toEqual(['水杨酸', '乙酸酐']);
    expect(delta.changes.map((row) => row.after.kind)).toEqual(['intermediate', 'intermediate']);
    const repeated = compareStructures({ ...a, nodes: [...a.nodes, { ...a.nodes[0], id: 'another' }] }, c);
    const renamed = {
      ...a,
      nodes: a.nodes.map((n) => ({ ...n, id: 'new-' + n.id })),
      edges: a.edges.map((e) => ({ ...e, source: 'new-' + e.source, target: 'new-' + e.target })),
    };
    expect(alignCandidates(renamed, c)?.positions.get('new-salicylic')).toBe('salicylic');
    expect(alignCandidates(a, DEMO_ROUTES.benzene[2])).toBeUndefined();
    expect(repeated.ambiguous).toBe(1);
    expect(repeated.changes).toHaveLength(1);
  });
});
