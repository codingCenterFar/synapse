import * as T from 'three';
import type { Layout, Wire } from './spatial-layout';

// Each luminous rail has depth and a moving leading edge. The projection
// doubles as the accessible SVG path when a WebGL context cannot be created.
export function filaments(scene: T.Scene, tones: number[], reduced: MediaQueryList) {
  const sphere = new T.SphereGeometry(1, 18, 12);
  const slots = tones.map((color) => {
    const material = new T.MeshStandardMaterial({
      color,
      emissive: color,
      emissiveIntensity: 0.42,
      roughness: 0.36,
      metalness: 0.26,
      transparent: true,
      depthWrite: false,
    });
    const glow = new T.MeshBasicMaterial({ color, transparent: true, depthWrite: false });
    const bead = new T.Mesh(sphere, glow);
    const knot = new T.Mesh(sphere, glow);
    const group = new T.Group();
    group.add(bead, knot);
    group.visible = false;
    scene.add(group);
    return {
      material,
      glow,
      bead,
      knot,
      group,
      path: new T.CubicBezierCurve3(),
      tube: undefined as T.Mesh<T.TubeGeometry> | undefined,
      signature: '',
      start: 0,
      reversed: false,
      retired: false,
      initial: false,
    };
  });
  let count = 0;
  const v = new T.Vector3();
  function update(w: Wire, i: number, { width, height, diameter }: Layout) {
    const s = slots[i];
    const { path } = s;
    const now = performance.now();
    const signature = [w.id, w.junction, w.disposition].join(':');
    if (!s.group.visible || s.signature !== signature) {
      s.initial = !count;
      s.start = now + (s.initial ? i * 110 : 30);
      s.signature = signature;
    }
    s.group.visible = true;
    s.reversed = w.disposition === 'merged';
    s.retired = !!w.disposition;
    const depth = -diameter * 0.72;
    const points = [path.v0, path.v1, path.v2, path.v3];
    let changed = false;
    w.points.forEach(({ x, y }, j) => {
      v.set(x - width / 2, height / 2 - y, depth + [0, -50, 28, 12][j]);
      if (!points[j].equals(v)) {
        changed = true;
        points[j].copy(v);
      }
    });
    if (changed || !s.tube) {
      path.updateArcLengths();
      const geometry = new T.TubeGeometry(path, 48, 1.55, 8, false);
      if (s.tube) {
        s.tube.geometry.dispose();
        s.tube.geometry = geometry;
      } else {
        s.tube = new T.Mesh(geometry, s.material);
        s.group.add(s.tube);
      }
    }
    s.knot.visible = !!w.junction;
    s.knot.position.copy(path.v0);
  }
  return {
    layout(layout: Layout) {
      layout.wires.forEach((w, i) => update(w, i, layout));
      count = layout.wires.length;
      for (let i = count; i < slots.length; i++) slots[i].group.visible = false;
    },
    draw(time: number, selected: number, preferred: number) {
      let moving = false;
      for (let i = 0; i < count; i++) {
        const s = slots[i];
        const t = reduced.matches ? 1 : T.MathUtils.clamp((time - s.start) / 880, 0, 1);
        if (t < 1) moving = true;
        const fraction = t * t * (3 - 2 * t);
        const extent = s.retired ? 1 - fraction : fraction;
        const focus = selected === i || preferred === i;
        const geometry = s.tube!.geometry;
        geometry.setDrawRange(0, Math.floor(48 * extent) * 8 * 6);
        s.material.opacity = (focus ? 0.94 : 0.58) * (s.retired ? 0.85 : 1);
        s.glow.opacity = s.retired ? 0.52 : 1;
        const spark = t > 0 && t < 1;
        s.bead.visible = spark;
        if (spark) {
          s.path.getPointAt(extent, s.bead.position);
          s.bead.scale.setScalar(2.8 + Math.sin(fraction * Math.PI) * 2.1);
        }
        s.knot.scale.setScalar((focus ? 4.25 : 3.4) * (s.reversed ? 1 : fraction));
      }
      return moving;
    },
    dispose() {
      sphere.dispose();
      for (const s of slots) {
        s.tube?.geometry.dispose();
        s.material.dispose();
        s.glow.dispose();
        scene.remove(s.group);
      }
    },
  };
}
