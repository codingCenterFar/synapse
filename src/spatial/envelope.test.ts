import { describe, expect, it } from 'vitest';
import { buildEnvelope, envelopeMesh } from './envelope';
import type { SpatialModel } from './model';

const sample: SpatialModel = {
  atoms: [
    { xyz: [0, 0, 0], element: 'C', charge: 0, isotope: 0, source: 0 },
    { xyz: [1.18, 0.6, -0.4], element: 'O', charge: 0, isotope: 0, source: 1 },
    { xyz: [-0.5, 0.9, 0.31], element: 'H', charge: 0, isotope: 0, source: null },
  ],
  bonds: [
    { from: 0, to: 1, order: 2 },
    { from: 0, to: 2, order: 1 },
  ],
  formula: 'CHO',
  ambiguous: false,
};

describe('molecular silhouette geometry', () => {
  it('builds a closed skin with normalized normals and in-bounds triangles', () => {
    const before = JSON.stringify(sample);
    const { vertices, triangles } = buildEnvelope(sample, true)!;
    const count = vertices.length / 6;
    expect(count).toBeGreaterThan(1000);
    expect(vertices.every(Number.isFinite)).toBe(true);
    let maxError = 0;
    for (let i = 0; i < vertices.length; i += 6)
      maxError = Math.max(maxError, Math.abs(1 - Math.hypot(vertices[i + 3], vertices[i + 4], vertices[i + 5])));
    expect(maxError).toBeLessThan(1e-5);
    expect(triangles.length % 3).toBe(0);
    expect(triangles.every((n) => n < count)).toBe(true);
    const counts = new Map<number, number>();
    for (let i = 0; i < triangles.length; i += 3)
      for (let j = 0; j < 3; j++) {
        const a = triangles[i + j],
          b = triangles[i + ((j + 1) % 3)];
        const pair = Math.min(a, b) * count + Math.max(a, b);
        counts.set(pair, 1 + (counts.get(pair) ?? 0));
      }
    expect([...counts.values()].every((n) => n === 2)).toBe(true);
    expect(JSON.stringify(sample)).toBe(before);
  });
  it('separates H visibility and identity in its cache', () => {
    const a = envelopeMesh(sample, true)!;
    expect(envelopeMesh(sample, true)).toBe(a);
    expect(envelopeMesh(sample, false)!.vertices.length).not.toBe(a.vertices.length);
    expect(envelopeMesh({ ...sample, atoms: [] }, false)).toBeNull();
  });
});
