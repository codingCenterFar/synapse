import { describe, expect, it } from 'vitest';
import * as T from 'three';
import { createInstruments } from './instruments';
import { OPERATIONS } from '../workflow/catalog';

const renderer = { useLegacyLights: true, capabilities: { maxTextureSize: 1024 } } as T.WebGLRenderer;
const meshes = (root: T.Object3D) => {
  const result: T.Mesh[] = [];
  root.traverse((n) => {
    if (n instanceof T.Mesh) result.push(n);
  });
  return result;
};

describe('research space instrument models', () => {
  it('preserves distinct assemblies and moves labels with each part without rebuilding geometry', () => {
    const scene = new T.Scene();
    const rig = createInstruments(renderer, scene);
    const cases = [...OPERATIONS, ...[6, 7, 8, 0].map((platformId) => ({ code: 'other', platformId }))];
    const variants = new Set<string>();
    for (const { code, platformId } of cases) {
      const part = rig.make(code, platformId);
      const other = rig.make(code, platformId);
      const draw = meshes(part.root);
      const buffers = draw.map((m) => m.geometry);
      expect(draw.length).toBeLessThanOrEqual(30);
      expect(draw.filter((m) => m.castShadow).length).toBeLessThanOrEqual(15);
      const repeat = meshes(other.root);
      expect(buffers.every((g, i) => g === repeat[i].geometry)).toBe(true);
      expect(
        buffers.every((g) =>
          Object.values(g.attributes).every((attribute) =>
            Array.prototype.every.call(attribute.array, Number.isFinite),
          ),
        ),
      ).toBe(true);
      variants.add(buffers.map((g) => g.index?.count).join('/'));
      const points = () => part.anchors.map((a) => a.object.getWorldPosition(new T.Vector3()));
      const before = points();
      const size = () => new T.Box3().setFromObject(part.root).max.y;
      const height = size();
      part.split(1);
      expect(size()).toBeGreaterThan(height);
      expect(size()).toBeLessThan(4.5);
      expect(part.anchors.length).toBeGreaterThanOrEqual(2);
      expect(new T.Box3().setFromObject(other.root).max.y).toBe(height);
      part.split(0);
      expect(points()).toEqual(before);
    }
    expect(variants.size).toBe(cases.length);
    rig.dispose();
    expect(scene.children).toHaveLength(0);
    expect(scene.environment).toBeNull();
  });

  it('batches the two refractive flasks and disposes the studio without changing a preexisting environment', () => {
    const scene = new T.Scene();
    const previous = new T.Texture();
    scene.environment = previous;
    const rig = createInstruments(renderer, scene);
    const items = meshes(rig.make('ACT-REP-TASK', 4).root);
    const lenses = items.filter((m) => m.renderOrder === 4);
    expect(lenses).toHaveLength(1);
    const uv = lenses[0].geometry.getAttribute('uv');
    const tint = new Set<number>();
    for (let i = 0; i < uv.count; i++) tint.add(uv.getX(i));
    expect(tint).toEqual(new Set([0, 1]));
    let freed = 0;
    for (const item of items)
      item.geometry.addEventListener('dispose', () => {
        freed++;
      });
    expect(
      scene.children.find((l): l is T.DirectionalLight => l instanceof T.DirectionalLight && l.castShadow)
        ?.shadow?.mapSize.x,
    ).toBe(1024);
    rig.dispose();
    expect(freed).toBe(items.length);
    expect(scene.environment).toBe(previous);
  });
});
