import * as T from 'three';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { makeEnvelope } from './envelope';
import { moleculeKit } from './molecules';

const sharedSphere = new T.SphereGeometry(2, 12, 8);
const sharedMaterial = new T.MeshBasicMaterial();
afterAll(() => {
  sharedSphere.dispose();
  sharedMaterial.dispose();
});

function atom(x: number, y = 0, z = 0, r = 0.38) {
  const ball = new T.Mesh(sharedSphere, sharedMaterial);
  ball.position.set(x, y, z);
  ball.scale.setScalar(r / 2);
  return ball;
}

function inspect(atoms: T.Mesh[]) {
  const shell = makeEnvelope(atoms);
  const mesh = shell.root.children[0] as T.Mesh<T.BufferGeometry, T.ShaderMaterial>;
  const positions = mesh.geometry.getAttribute('position') as T.BufferAttribute & { array: Float32Array };
  const normals = mesh.geometry.getAttribute('normal') as T.BufferAttribute & { array: Float32Array };
  const indices = mesh.geometry.getIndex()!.array as Uint16Array | Uint32Array;
  return { shell, mesh, positions, normals, indices };
}

function componentCount(size: number, indices: ArrayLike<number>) {
  const parent = Int32Array.from({ length: size }, (_, i) => i);
  function find(i: number) {
    while (i !== parent[i]) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  }
  for (let i = 0; i < indices.length; i += 3) {
    const a = find(indices[i]);
    parent[find(indices[i + 1])] = a;
    parent[find(indices[i + 2])] = a;
  }
  return new Set(parent.map((_, i) => find(i))).size;
}

describe('research-space display envelope', () => {
  it('follows local atom positions and actual sphere radii, with closed outward winding and smooth normals', () => {
    const ball = atom(2, -4, 3, 0.5);
    const parent = new T.Group();
    parent.rotateX(0.46);
    parent.position.set(17, 20, 35);
    parent.scale.setScalar(1.45);
    parent.add(ball);
    const { shell, mesh, positions, normals, indices } = inspect([ball]);
    parent.add(shell.root);
    const sphere = mesh.geometry.boundingSphere!;
    expect(sphere.center.distanceTo(ball.position)).toBeLessThan(0.01);
    expect(sphere.radius).toBeCloseTo(0.9, 1);
    expect(positions.count).toBeGreaterThan(500);
    expect(positions.count).toBe(normals.count);
    // A closed triangular surface has exactly two incident faces per edge.
    const incidence = new Map<string, number>();
    const a = new T.Vector3(),
      b = new T.Vector3(),
      c = new T.Vector3(),
      normal = new T.Vector3();
    let minimum = 1;
    for (let i = 0; i < indices.length; i += 3) {
      for (let j = 0; j < 3; j++) {
        const u = indices[i + j],
          v = indices[i + ((j + 1) % 3)];
        const edge = Math.min(u, v) + ':' + Math.max(u, v);
        incidence.set(edge, (incidence.get(edge) ?? 0) + 1);
      }
      a.fromBufferAttribute(positions, indices[i]);
      b.fromBufferAttribute(positions, indices[i + 1]);
      c.fromBufferAttribute(positions, indices[i + 2]);
      normal.fromBufferAttribute(normals, indices[i]);
      const face = b.sub(a).cross(c.sub(a)).normalize();
      minimum = Math.min(minimum, normal.dot(a.sub(ball.position).normalize()), normal.dot(face));
    }
    expect([...incidence.values()].every((n) => n === 2)).toBe(true);
    expect(minimum).toBeGreaterThan(0.96);
    shell.dispose();
    expect(parent.children).toEqual([ball]);
  });

  it('smoothly joins neighboring spheres but keeps distant fragments separate', () => {
    const adjacent = inspect([atom(-0.5), atom(0.5)]);
    const distant = inspect([atom(-20), atom(20)]);
    expect(componentCount(adjacent.positions.count, adjacent.indices)).toBe(1);
    expect(componentCount(distant.positions.count, distant.indices)).toBe(2);
    expect(Array.from(distant.positions.array).every((x, i) => i % 3 !== 0 || Math.abs(x) > 19)).toBe(true);
    adjacent.shell.dispose();
    distant.shell.dispose();
  });

  it('preserves the ball-and-stick kit, atom picking and GPU buffers across visibility and theme updates', () => {
    const kit = moleculeKit();
    const { root, atoms } = kit.make({
      formula: 'fixture',
      ambiguous: false,
      atoms: [
        { element: 'C', xyz: [0, 0, 0], charge: 0, isotope: 0, source: 0 },
        { element: 'O', xyz: [1.34, 0, 0], charge: 0, isotope: 0, source: 1 },
      ],
      bonds: [{ from: 0, to: 1, order: 1 }],
    });
    const { shell, mesh, positions } = inspect(atoms);
    root.add(shell.root);
    const released = vi.fn(),
      releasedMaterial = vi.fn(),
      atomReleased = vi.fn();
    mesh.geometry.addEventListener('dispose', released);
    mesh.material.addEventListener('dispose', releasedMaterial);
    atoms[0].geometry.addEventListener('dispose', atomReleased);
    expect(shell.root.userData.noPick).toBe(true);
    expect(mesh.userData.noPick).toBe(true);
    expect(mesh.material).toMatchObject({
      depthWrite: false,
      depthTest: true,
      transparent: true,
      side: T.FrontSide,
    });
    shell.update(0, true);
    expect(shell.root.visible).toBe(false);
    shell.update(0.41, false);
    expect(shell.root.visible).toBe(true);
    expect(mesh.material.uniforms.opacity.value).toBe(0.41);
    expect(mesh.material.uniforms.night.value).toBe(0);
    shell.update(2, true);
    expect(mesh.material.uniforms.opacity.value).toBe(1);
    expect(mesh.material.uniforms.night.value).toBe(1);
    expect(mesh.geometry.getAttribute('position')).toBe(positions);
    root.updateMatrixWorld(true);
    const ray = new T.Raycaster(
      atoms[0].position.clone().add(new T.Vector3(0, 0, 5)),
      new T.Vector3(0, 0, -1),
    );
    expect(ray.intersectObject(shell.root, true)).toHaveLength(0);
    expect(ray.intersectObject(root, true)[0].object).toBe(atoms[0]);
    shell.dispose();
    shell.update(1, true);
    shell.dispose();
    expect(shell.root.parent).toBeNull();
    expect(shell.root.visible).toBe(false);
    expect(released).toHaveBeenCalledTimes(1);
    expect(releasedMaterial).toHaveBeenCalledTimes(1);
    expect(atomReleased).not.toHaveBeenCalled();
    kit.dispose();
  });

  it('bounds the output and keeps valid 32-bit indices for a 299-atom fixture', () => {
    const atoms = Array.from({ length: 299 }, (_, i) =>
      atom((i % 9) * 0.5, (Math.floor(i / 9) % 7) * 0.52, Math.floor(i / 63) * 0.5, i % 5 ? 0.18 : 0.12),
    );
    const { shell, positions, normals, indices } = inspect(atoms);
    expect(indices.length).toBeGreaterThan(0);
    expect(indices).toBeInstanceOf(Uint32Array);
    expect(indices.every((i) => i < positions.count)).toBe(true);
    expect(positions.array.every(Number.isFinite)).toBe(true);
    expect(normals.array.every(Number.isFinite)).toBe(true);
    expect(positions.array.byteLength + normals.array.byteLength + indices.byteLength).toBeLessThan(
      10 * 1024 * 1024,
    );
    shell.dispose();
  });

  it('ignores unavailable or collapsed atoms without allocating an invalid surface', () => {
    const empty = makeEnvelope([atom(NaN), atom(0, 0, 0, 0)]);
    empty.update(1, true);
    expect(empty.root.visible).toBe(false);
    expect(empty.root.children).toHaveLength(0);
    empty.dispose();
  });
});
