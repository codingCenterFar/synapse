import { elementStyle, type SpatialModel, type Vec3 } from './model';

export type Camera = [Vec3, Vec3, Vec3];
export interface ProjectedAtom {
  index: number;
  x: number;
  y: number;
  z: number;
  radius: number;
  tint: string;
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: Vec3, b: Vec3) => a.map((x, i) => x - b[i]) as Vec3;
function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function unit(v: Vec3) {
  const length = Math.hypot(...v) || 1;
  return v.map((x) => x / length) as Vec3;
}

export function rotate(camera: Camera, yaw: number, pitch: number, roll = 0): Camera {
  const axes = camera.slice() as Camera;
  const turn = (i: number, j: number, angle: number) => {
    if (!angle) return;
    const a = axes[i],
      b = axes[j],
      c = Math.cos(angle),
      s = Math.sin(angle);
    axes[i] = a.map((x, k) => c * x + s * b[k]) as Vec3;
    axes[j] = b.map((x, k) => c * x - s * a[k]) as Vec3;
  };
  turn(0, 2, yaw);
  turn(1, 2, pitch);
  turn(1, 0, roll);
  return axes;
}

// Pick a right-handed view with a wide silhouette and minimal projected overlap.
// The view basis is independent of the initial orientation returned by the generator.
export function initialCamera(model: SpatialModel): Camera {
  const heavy = model.atoms.filter((a) => a.element !== 'H');
  const atoms = heavy.length >= 2 ? heavy : model.atoms;
  const start = atoms[0].xyz;
  let x: Vec3 = [1, 0, 0],
    longest = 0;
  for (const a of atoms) {
    const delta = sub(a.xyz, start);
    if (dot(delta, delta) > longest) {
      x = unit(delta);
      longest = dot(delta, delta);
    }
  }
  let normal: Vec3 = unit(cross(x, Math.abs(x[1]) < 0.8 ? [0, 1, 0] : [0, 0, 1]));
  let area = 0.0001;
  for (const a of atoms) {
    const v = cross(x, sub(a.xyz, start));
    if (dot(v, v) > area) {
      normal = unit(v);
      area = dot(v, v);
    }
  }
  const basis: Camera = [x, cross(normal, x), normal];
  let best = basis,
    min = Infinity;
  // Bounded search. No computed coordinates are changed or mirrored.
  for (const yaw of [0.18, -0.22, 0]) {
    for (const pitch of [0.35, -0.34, 0.12, -0.12, 0.62, -0.62]) {
      const pose = rotate(basis, yaw, pitch, -0.19);
      const xy = model.atoms.map((a) => [dot(a.xyz, pose[0]), dot(a.xyz, pose[1])]);
      let cost = 0;
      for (let i = 0; i < xy.length; i++) {
        for (let j = 0; j < i; j++) {
          const d2 = (xy[i][0] - xy[j][0]) ** 2 + (xy[i][1] - xy[j][1]) ** 2;
          if (d2 < 0.85) cost += (0.85 - d2) ** 2;
        }
      }
      if (cost < min) {
        best = pose;
        min = cost;
      }
    }
  }
  return best;
}

export function project(
  model: SpatialModel,
  camera: Camera,
  width: number,
  height: number,
  zoom: number,
  fill: number,
  showH: boolean,
  skin = 0,
) {
  const points: ProjectedAtom[] = [];
  let left = Infinity,
    bottom = Infinity,
    right = -Infinity,
    top = -Infinity,
    near = 0;
  for (const [index, atom] of model.atoms.entries()) {
    if (!showH && atom.element === 'H') continue;
    const style = elementStyle(atom.element);
    const radius = style.radius * (1.16 + fill * 2.16);
    const bound = radius + skin * Math.max(0, style.radius * 2.62 - radius);
    const [x, y, z] = camera.map((axis) => dot(atom.xyz, axis));
    left = Math.min(left, x - bound);
    right = Math.max(right, x + bound);
    bottom = Math.min(bottom, y - bound);
    top = Math.max(top, y + bound);
    near = Math.max(near, Math.abs(z) + radius);
    points.push({ index, x, y, z, radius, tint: style.color });
  }
  const scale =
    Math.min((width * 0.91) / (right - left), (height * 0.905) / (top - bottom), Math.min(width, height) / 3.7) *
    zoom;
  for (const p of points) {
    p.x = width / 2 + (p.x - (left + right) / 2) * scale;
    p.y = height / 2 + (p.y - (bottom + top) / 2) * scale;
    p.z *= scale;
    p.radius *= scale;
  }
  return { points, scale, depth: near * scale + 1 };
}

export function pickAtom(points: ProjectedAtom[], x: number, y: number) {
  let best: number | null = null,
    front = -Infinity;
  for (const p of points) {
    const zSquared = p.radius ** 2 - (p.x - x) ** 2 - (p.y - y) ** 2;
    if (zSquared < 0) continue;
    const surface = p.z + Math.sqrt(zSquared);
    if (surface > front) {
      front = surface;
      best = p.index;
    }
  }
  return best;
}
