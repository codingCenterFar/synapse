import * as T from 'three';
import type { studioSurfaces } from '../research-space/instrument-surfaces';
import type { Network } from './spatial-evolution';

// The six vertices encode arithmetic means along the six skill axes.
// Height only gives the faceted surface depth. Unmeasured teams have
// a hollow dial, never a fabricated ability profile.
export function teamInstrument(scene: T.Scene, palette: ReturnType<typeof studioSurfaces>['palette']) {
  const root = new T.Group(),
    shape = new T.Group();
  root.add(shape);
  scene.add(root);
  const raw = (c: number, opacity = 1) =>
    new T.MeshBasicMaterial({ color: c, transparent: opacity < 1, opacity, depthWrite: opacity === 1 });
  function ring(r: number, t: number, y: number, m: T.Material) {
    const rim = new T.Mesh(new T.TorusGeometry(r, t, 8, 96), m);
    rim.position.y = y;
    rim.rotation.x = Math.PI * 0.5;
    root.add(rim);
    return rim;
  }
  const base = new T.Mesh(new T.CylinderGeometry(0.925, 0.87, 0.136, 96), palette.graphite);
  base.position.y = -0.33;
  root.add(base);
  ring(0.89, 0.022, -0.39, palette.chrome);
  ring(0.93, 0.012, -0.32, raw(0x5b96ff));
  ring(0.91, 0.018, -0.263, palette.silver);
  ring(0.84, 0.014, -0.246, raw(0x69e1fa));
  ring(0.78, 0.012, -0.254, palette.chrome);
  ring(0.6, 0.006, -0.252, raw(0x6f8aff));
  const signal = ring(0.92, 0.009, -0.18, raw(0x66d7ff, 0.71));
  const pins = new T.InstancedMesh(new T.BoxGeometry(0.018, 0.018, 1), raw(0xacf7ff), 60);
  const needle = new T.Object3D();
  for (let i = 0; i < 60; i++) {
    const t = (i * Math.PI) / 30;
    needle.position.set(Math.sin(t) * 0.88, -0.236, Math.cos(t) * 0.88);
    needle.rotation.y = t;
    needle.scale.z = i % 5 === 0 ? 0.071 : 0.029;
    needle.updateMatrix();
    pins.setMatrixAt(i, needle.matrix);
  }
  root.add(pins);
  const vertices = new T.BufferAttribute(new Float32Array(6 * 6 * 3), 3);
  const facets = new T.BufferGeometry();
  facets.setAttribute('position', vertices);
  const colors: number[] = [];
  const gradient = [0xbbffff, 0x29ddcf, 0x4165e8, 0x8866ff, 0x447cd4, 0x5cdeed];
  for (let i = 0; i < 6; i++)
    for (const tone of [
      0xdffaff,
      gradient[i],
      gradient[(i + 1) % 6],
      0x4a40ce,
      gradient[(i + 1) % 6],
      gradient[i],
    ]) {
      const color = new T.Color(tone);
      colors.push(color.r, color.g, color.b);
    }
  facets.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  const gem = new T.Mesh(
    facets,
    new T.MeshStandardMaterial({
      vertexColors: true,
      side: T.DoubleSide,
      metalness: 0.22,
      roughness: 0.15,
      flatShading: true,
      envMapIntensity: 2.2,
      transparent: true,
      depthWrite: false,
      opacity: 0.86,
    }),
  );
  gem.frustumCulled = false;
  shape.add(gem);
  const cage = new T.LineSegments(
    facets,
    new T.LineBasicMaterial({ color: 0xcfffff, transparent: true, opacity: 0.72, depthWrite: false }),
  );
  cage.frustumCulled = false;
  shape.add(cage);
  const positions = Array.from({ length: 6 }, (_, i) => {
    const t = Math.PI - (i * Math.PI) / 3;
    const bead = new T.Mesh(new T.SphereGeometry(0.043, 16, 10), raw(0x8bffff));
    shape.add(bead);
    return { x: Math.sin(t), z: Math.cos(t), bead };
  });
  const peak = new T.Vector3(0, 0.88, 0),
    foot = new T.Vector3(0, -0.21, 0);
  let values: number[] = [],
    token = '',
    at = 0;
  function draw(network: Network, id: string, time: number, reduced: boolean) {
    root.visible = !!network.core;
    if (!root.visible) return;
    const { cx, cy, width, height, core, yaw, tilt, team } = network;
    root.position.set(cx - width * 0.5, height * 0.5 - cy, -144);
    root.scale.setScalar(core);
    root.rotation.set(0.47 + tilt * 0.19, -yaw + 0.32, 0);
    shape.visible = !!team;
    if (token !== id) {
      token = id;
      at = time;
    }
    const age = reduced ? 1 : Math.min(1, (time - at) / 1200);
    signal.position.y = -0.23 + age * 0.97;
    signal.material.opacity = 1 - age;
    signal.visible = age < 1;
    if (!team) {
      values = [];
      return;
    }
    let moving = false;
    positions.forEach(({ x, z, bead }, i) => {
      const delta = team.scores[i] - (values[i] ?? team.scores[i]);
      if (reduced || Math.abs(delta) < 0.01) values[i] = team.scores[i];
      else {
        values[i] += delta * 0.16;
        moving = true;
      }
      bead.position.set((x * values[i]) / 100, 0.14, (z * values[i]) / 100);
    });
    for (let i = 0; i < 6; i++) {
      const a = positions[i].bead.position,
        b = positions[(i + 1) % 6].bead.position;
      [peak, a, b, foot, b, a].forEach((p, j) => vertices.setXYZ(6 * i + j, p.x, p.y, p.z));
    }
    vertices.needsUpdate = true;
    return moving;
  }
  return { draw, dispose: () => pins.dispose() };
}
