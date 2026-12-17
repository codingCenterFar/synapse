import * as T from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Finish, studioSurfaces } from './instrument-surfaces';

export type Pt = [number, number, number];
type Pair = [number, number];
type Materials = ReturnType<typeof studioSurfaces>['palette'];
export const tau = Math.PI * 2;
const vector = (p: Pt) => new T.Vector3(...p);
const axis = new T.Vector3(0, 1, 0);

export class Part {
  private pieces = new Map<Finish, T.BufferGeometry[]>();
  private labels: { name: string; at: Pt }[] = [];
  private meshes: { finish: Finish; geometry: T.BufferGeometry; shadow: boolean }[] = [];
  private travel: T.Vector3;
  constructor(offset: Pt = [0, 0, 0]) {
    this.travel = vector(offset);
  }
  private put(f: Finish, geo: T.BufferGeometry, at: Pt) {
    if (!geo.index) geo.setIndex(Array.from({ length: geo.getAttribute('position').count }, (_, i) => i));
    geo.translate(...at);
    if (!this.pieces.has(f)) this.pieces.set(f, []);
    this.pieces.get(f)!.push(geo);
  }
  tag(name: string, at: Pt) {
    this.labels.push({ name, at });
  }
  disk(f: Finish, p: Pt, r: number, h: number, top = r, n = r > 0.34 ? 56 : r > 0.13 ? 32 : 16) {
    this.put(f, new T.CylinderGeometry(top, r, h, n), p);
  }
  // Solid of revolution. Each point is [radius, height]. Profiles can return
  // down the inside of the lip for a physically open well.
  lathe(f: Finish, p: Pt, line: Pair[], n = 56) {
    this.put(
      f,
      new T.LatheGeometry(
        line.map(([r, y]) => new T.Vector2(r, y)),
        n,
      ),
      p,
    );
  }
  bevel(f: Finish, p: Pt, r: number, h: number, b = Math.min(0.028, h * 0.32)) {
    this.lathe(
      f,
      p,
      [
        [0, -h / 2],
        [r - b, -h / 2],
        [r - 0.29 * b, -h / 2 + 0.29 * b],
        [r, -h / 2 + b],
        [r, h / 2 - b],
        [r - 0.29 * b, h / 2 - 0.29 * b],
        [r - b, h / 2],
        [0, h / 2],
      ],
      r > 0.9 ? 72 : r > 0.59 ? 56 : r > 0.3 ? 40 : 26,
    );
  }
  hoop(f: Finish, p: Pt, r: number, b = 0.016, normal: Pt = [0, 1, 0]) {
    const geo = new T.TorusGeometry(
      r,
      b,
      b < 0.015 ? 6 : 8,
      r > 0.84 ? 72 : r > 0.48 ? 56 : r > 0.23 ? 36 : r > 0.14 ? 26 : 18,
    );
    geo.applyQuaternion(
      new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 0, 1), vector(normal).normalize()),
    );
    this.put(f, geo, p);
  }
  // An open neck and a single refractive shell replace the nested
  // opaque caps. Rays through it resolve the meniscus and fluid volume.
  flask(p: Pt, r: number, neck: number, fill: number, warm = false) {
    const start = Math.asin(neck / r);
    const geo = new T.SphereGeometry(
      r,
      r > 0.45 ? 72 : 44,
      r > 0.45 ? 40 : 26,
      0,
      tau,
      start,
      Math.PI - start,
    );
    const uv = geo.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) uv.setXY(i, warm ? 1 : 0, fill);
    this.put('flask', geo, p);
  }
  rod(f: Finish, start: Pt, end: Pt, r: number, top = r, n = r > 0.14 ? 44 : 16) {
    const a = vector(start),
      b = vector(end),
      dir = b.clone().sub(a);
    const geo = new T.CylinderGeometry(top, r, dir.length(), n);
    geo.applyQuaternion(new T.Quaternion().setFromUnitVectors(axis, dir.normalize()));
    this.put(f, geo, a.lerp(b, 0.5).toArray());
  }
  pipe(f: Finish, pts: Pt[], r: number, n = 32) {
    const curve = new T.CatmullRomCurve3(pts.map(vector));
    this.put(f, new T.TubeGeometry(curve, n, r, 10, false), [0, 0, 0]);
  }
  block(f: Finish, p: Pt, size: Pt, bevel = 0.022, turn: Pt = [0, 0, 0]) {
    const geo = bevel
      ? new RoundedBoxGeometry(...size, Math.max(...size) < 0.47 ? 1 : 2, bevel)
      : new T.BoxGeometry(...size);
    this.put(f, geo.applyQuaternion(new T.Quaternion().setFromEuler(new T.Euler(...turn))), p);
  }
  caustic() {
    this.put(
      'caustic',
      new T.PlaneGeometry(1.83, 1.08).rotateX(-Math.PI / 2).rotateY(0.21),
      [1.46, 0.012, -0.741],
    );
  }
  foot(p: Pt, size: number, aspect = 1) {
    this.put('occlusion', new T.PlaneGeometry(size, size * aspect).rotateX(-Math.PI / 2), p);
  }
  // A glass wall, a second curved rim and a distinct liquid meniscus.
  vial(x: number, base: number, z: number, r: number, h: number, level: number, warm = false) {
    const top = base + h,
      y = base + level;
    this.lathe(
      'clear',
      [x, base, z],
      [
        [0, 0],
        [r * 0.83, 0],
        [r, 0.04],
        [r, h - 0.027],
        [r * 0.99, h],
        [r * 0.93, h],
      ],
      r > 0.4 ? 56 : 28,
    );
    if (r > 0.21) this.hoop('edge', [x, base + 0.045, z], r * 0.96, 0.015);
    this.hoop('edge', [x, top, z], r, 0.019);
    if (!level) return;
    const rr = r * 0.95;
    this.lathe(
      warm ? 'warm' : 'blue',
      [x, base, z],
      [
        [0, 0.04],
        [rr * 0.82, 0.04],
        [rr, 0.065],
        [rr, level],
      ],
      r > 0.4 ? 56 : 28,
    );
    this.lathe(
      warm ? 'amber' : 'surface',
      [x, y, z],
      [
        [rr, 0.015],
        [rr * 0.93, 0],
        [0, 0],
      ],
      r > 0.4 ? 56 : 28,
    );
    // The curved upper profile includes its own reflective rim.
    // No overlapping torus here, which can alias against the meniscus.
  }
  screws(p: Pt, r: number, count = 6) {
    for (let i = 0; i < count; i++) {
      const x = p[0] + r * Math.cos((i * tau) / count),
        z = p[2] + r * Math.sin((i * tau) / count);
      this.disk('chrome', [x, p[1], z], 0.043, 0.032, 0.043, 18);
      this.disk('graphite', [x, p[1] + 0.017, z], 0.021, 0.004, 0.021, 6);
    }
  }
  scales(x: number, y: number, z: number, max: number) {
    for (let i = 0; i <= max; i++) {
      const major = i % 5 === 0;
      const width = major ? 0.127 : 0.063;
      this.block('enamel', [x + width / 2, y + 0.066 * i, z], [width, major ? 0.011 : 0.007, 0.008], 0);
    }
  }
  coil(x: number, z: number, low: number, high: number, r: number, loops: number) {
    const count = 24 * loops;
    const points = Array.from({ length: count + 1 }, (_, i): Pt => {
      const a = (tau * i) / 24;
      return [x + r * Math.cos(a), low + ((high - low) * i) / count, z + r * Math.sin(a)];
    });
    this.pipe('edge', points, 0.034, 18 * loops);
    this.pipe('ice', points, 0.017, 16 * loops);
  }
  // Batch by material within a moving part; a second instance of a design
  // references these buffers directly rather than rebuilding its hardware.
  bake() {
    const extent = new T.Vector3();
    for (const [finish, shapes] of this.pieces) {
      // Tiny fasteners and engraving fall below the directional shadow
      // texel size. Leave them visible but skip those entire caster batches.
      const shadow = shapes.some((shape) => {
        shape.computeBoundingBox();
        shape.boundingBox!.getSize(extent);
        return Math.max(extent.x * extent.y, extent.y * extent.z, extent.x * extent.z) > 0.055;
      });
      const geometry = shapes.length === 1 ? shapes[0] : mergeGeometries(shapes);
      if (shapes.length > 1) shapes.forEach((g) => g.dispose());
      this.meshes.push({ finish, geometry, shadow });
    }
    this.pieces.clear();
  }
  spawn(materials: Materials) {
    const group = new T.Group();
    for (const { geometry, finish, shadow } of this.meshes) {
      const material = materials[finish];
      const mesh = new T.Mesh(geometry, material);
      if (!material.transparent && finish !== 'stamp') {
        mesh.castShadow = shadow;
        mesh.receiveShadow = true;
      }
      if (finish === 'occlusion' || finish === 'caustic') mesh.raycast = () => {};
      mesh.renderOrder = material.userData.layer ?? 0;
      group.add(mesh);
    }
    const anchors = this.labels.map(({ name, at }) => {
      const object = new T.Object3D();
      object.name = name;
      object.position.set(...at);
      group.add(object);
      return { name, object };
    });
    return { group, anchors, set: (v: number) => group.position.copy(this.travel).multiplyScalar(v) };
  }
  dispose() {
    this.meshes.forEach((m) => m.geometry.dispose());
  }
}

export class Assembly {
  private parts: Part[] = [];
  part(travel?: Pt) {
    const p = new Part(travel);
    this.parts.push(p);
    return p;
  }
  bake() {
    this.parts.forEach((p) => p.bake());
  }
  spawn(materials: Materials) {
    const root = new T.Group();
    const pods = this.parts.map((p) => p.spawn(materials));
    for (const p of pods) root.add(p.group);
    const anchors = pods.flatMap((p) => p.anchors).sort((a, b) => b.object.position.y - a.object.position.y);
    return {
      root,
      anchors,
      split(value: number) {
        const t = Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
        for (const pod of pods) pod.set(t);
      },
    };
  }
  dispose() {
    this.parts.forEach((p) => p.dispose());
  }
}
