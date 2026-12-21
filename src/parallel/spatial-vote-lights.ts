import * as T from 'three';
import { actorColors, type ConferenceLayout } from './spatial-council';
import { ballotPaths, type BallotView } from './spatial-ballot';

const steps = 60;
const points = (line: T.CubicBezierCurve3) => [line.v0, line.v1, line.v2, line.v3];

// Four small reusable geometry buffers share the orthographic stage with the
// conformer. Keep the beams behind the chemistry. A ruling interpolates each
// original vote into the chosen path instead of replacing the scene.
export function voteLights(scene: T.Group, reduced: MediaQueryList) {
  const group = new T.Group();
  scene.add(group);
  const ball = new T.SphereGeometry(1, 16, 10);
  const origin = new T.Vector3(),
    normal = new T.Vector3(),
    aim = new T.Vector3();
  const seats = actorColors.slice(0, 4).map((color, i) => {
    const base = new T.Color(color);
    const edge = new T.MeshBasicMaterial({ color, transparent: true, depthWrite: false, side: T.DoubleSide });
    const tip = new T.MeshBasicMaterial({
      color: base.clone().lerp(new T.Color(0xffffff), 0.65),
      transparent: true,
      depthWrite: false,
    });
    const glow = new T.MeshBasicMaterial({ color, transparent: true, opacity: 0.23, depthWrite: false });
    const surface = new T.BufferGeometry();
    const vertices = new T.BufferAttribute(new Float32Array((steps + 1) * 3 * 3), 3).setUsage(
      T.DynamicDrawUsage,
    );
    const faces: number[] = [];
    for (let j = 0; j < steps; j++) {
      const k = j * 3;
      faces.push(k, k + 1, k + 3, k + 1, k + 4, k + 3, k + 1, k + 2, k + 4, k + 2, k + 5, k + 4);
    }
    surface.setAttribute('position', vertices);
    surface.setIndex(faces);
    const ribbon = new T.Mesh(surface, edge);
    ribbon.frustumCulled = false;
    const bead = new T.Mesh(ball, tip);
    const pulse = new T.Mesh(ball, glow);
    const endcap = new T.Mesh(ball, edge);
    const bundle = new T.Group();
    bundle.add(ribbon, bead, pulse, endcap);
    bundle.visible = false;
    group.add(bundle);
    const arc = new T.CubicBezierCurve3();
    return {
      edge,
      tip,
      glow,
      vertices,
      surface,
      bead,
      pulse,
      endcap,
      arc,
      bundle,
      i,
      from: points(arc).map((v) => v.clone()),
      to: points(arc).map((v) => v.clone()),
      now: points(arc),
      at: 0,
      morph: false,
      dirty: true,
      lastWidth: 0,
    };
  });
  let mode: BallotView['phase'];
  let highlight = -1;
  function update(layout: ConferenceLayout, board: BallotView | undefined, selected: number) {
    const previous = mode;
    mode = board?.phase;
    highlight = selected;
    const paths = board && mode ? ballotPaths(layout, board) : [];
    const time = performance.now();
    for (const s of seats) {
      const path = paths.find((p) => p.actor === s.i);
      if (!path) {
        s.bundle.visible = false;
        continue;
      }
      const depth = -layout.diameter * 0.82;
      const changed = path.points.some(
        (p, index) =>
          !aim
            .set(p.x - layout.width * 0.5, layout.height * 0.5 - p.y, depth - [0, 15, 33, 0][index])
            .equals(s.to[index]),
      );
      if (!changed && s.bundle.visible && previous === mode) continue;
      s.at = time + s.i * 55;
      s.dirty = true;
      s.morph = s.bundle.visible && previous === 'split' && mode === 'ruled';
      path.points.forEach((p, index) => {
        s.to[index].set(p.x - layout.width * 0.5, layout.height * 0.5 - p.y, depth - [0, 15, 33, 0][index]);
        s.from[index].copy(s.morph ? s.now[index] : s.to[index]);
      });
      s.bundle.visible = true;
    }
  }
  function draw(time: number) {
    if (!mode) return false;
    let moving = false;
    const live = mode === 'assessing' || mode === 'voting';
    for (const s of seats) {
      if (!s.bundle.visible) continue;
      const active = highlight === s.i,
        muted = highlight >= 0 && !active;
      const elapsed = reduced.matches ? Infinity : time - s.at;
      const t = T.MathUtils.clamp(elapsed / (s.morph ? 960 : 580), 0, 1);
      const k = t * t * (3 - 2 * t);
      const reach = s.morph ? 1 : k;
      const width = active ? 1.7 : muted ? 0.75 : 1.18;
      if (s.dirty || s.lastWidth !== width) {
        for (let i = 0; i < 4; i++) s.now[i].lerpVectors(s.from[i], s.to[i], k);
        for (let i = 0; i <= steps; i++) {
          const f = i / steps;
          s.arc.getPoint(f, origin);
          s.arc.getTangent(f, normal);
          normal.set(-normal.y, normal.x, 0).normalize().multiplyScalar(width);
          s.vertices.setXYZ(i * 3, origin.x + normal.x, origin.y + normal.y, origin.z);
          s.vertices.setXYZ(i * 3 + 1, origin.x, origin.y, origin.z + 0.9);
          s.vertices.setXYZ(i * 3 + 2, origin.x - normal.x, origin.y - normal.y, origin.z);
        }
        s.vertices.needsUpdate = true;
        s.dirty = s.morph && t < 1;
        s.lastWidth = width;
      }
      s.surface.setDrawRange(0, Math.floor(steps * reach) * 12);
      const traveling = !reduced.matches && (live || elapsed < (mode === 'split' ? 4300 : 3100));
      moving ||= traveling;
      s.edge.opacity = muted ? 0.22 : active ? 0.98 : live ? 0.51 : 0.7;
      s.endcap.position.copy(s.now[3]);
      s.endcap.scale.setScalar(active ? 4 : 3.1);
      s.endcap.visible = t === 1;
      s.bead.visible = s.pulse.visible = traveling && elapsed > 0;
      if (s.bead.visible) {
        const along =
          reach < 1 ? reach : (Math.max(0, elapsed - (s.morph ? 0 : 580)) / (live ? 1190 : 1590)) % 1;
        s.arc.getPoint(along, s.bead.position);
        s.pulse.position.copy(s.bead.position);
        const radius = muted ? 2 : active ? 4.3 : 3.35;
        s.tip.opacity = muted ? 0.4 : 1;
        s.bead.scale.setScalar(radius);
        s.pulse.scale.setScalar(radius * 2);
      }
    }
    return moving;
  }
  function dispose() {
    scene.remove(group);
    ball.dispose();
    for (const s of seats) {
      s.surface.dispose();
      s.edge.dispose();
      s.tip.dispose();
      s.glow.dispose();
    }
  }
  return { update, draw, dispose };
}
