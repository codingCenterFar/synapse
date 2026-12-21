import * as T from 'three';
import { studioSurfaces } from '../research-space/instrument-surfaces';
import { angle, axes, type Orbit, type AbilityLayout } from './spatial-ability';

export interface AbilityFrame {
  orbit: Orbit;
  layout: AbilityLayout;
  selected: number;
  compare: number;
  focus: number;
  measured: boolean[];
  scores?: number[];
  history: number[][];
  reference?: number[];
  light: boolean;
}

const cyan = 0x28eddf,
  amber = 0xffb456;
const up = new T.Vector3(0, 1, 0);
const axis = axes.map((_, i) => new T.Vector3(Math.sin(angle(i)), 0, Math.cos(angle(i))));
const stripe = new T.Vector3();
const zero = new T.Vector3();

// Each score is encoded solely by distance along a fixed 0‒100 axis.
// The chrome plinth, tinted side walls and gyroscope carry no extra metric.
export function openAbility(canvas: HTMLCanvasElement, failed: () => void) {
  const renderer = new T.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
    powerPreference: 'low-power',
  });
  renderer.outputColorSpace = T.SRGBColorSpace;
  const scene = new T.Scene(),
    dial = new T.Group();
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 3400);
  camera.position.z = 1500;
  scene.add(dial);
  const platform = new T.Group();
  dial.add(platform);
  const studio = studioSurfaces(renderer, scene);
  const { palette } = studio;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const raw = (color: number, opacity = 1) =>
    new T.MeshBasicMaterial({ color, opacity, transparent: opacity < 1, depthWrite: opacity === 1 });
  const matte = (color: number) =>
    new T.MeshStandardMaterial({
      color,
      roughness: 0.21,
      metalness: 0.42,
      envMapIntensity: 2.6,
      emissive: color,
      emissiveIntensity: 0.18,
      flatShading: true,
    });
  function add(parent: T.Group | T.Scene, g: T.BufferGeometry, m: T.Material) {
    const mesh = new T.Mesh(g, m);
    parent.add(mesh);
    return mesh;
  }
  function ring(parent: T.Group, r: number, w: number, y: number, m: T.Material) {
    const obj = add(parent, new T.TorusGeometry(r, w, 8, 132), m);
    obj.rotation.x = Math.PI * 0.5;
    obj.position.y = y;
    return obj;
  }
  function slab(r: number, top: number, h: number, m: T.Material) {
    add(platform, new T.CylinderGeometry(r, r * 0.985, h, 128), m).position.y = top - h * 0.5;
  }
  slab(1.04, -0.138, 0.046, palette.graphite);
  slab(1.023, -0.109, 0.023, palette.enamel);
  slab(0.99, -0.093, 0.014, raw(0x112845));
  ring(platform, 1.025, 0.011, -0.165, palette.silver);
  ring(platform, 1.032, 0.006, -0.139, raw(0x418bff));
  ring(platform, 1.016, 0.009, -0.108, palette.chrome);
  ring(platform, 0.995, 0.004, -0.088, raw(0x7dace1));
  ring(platform, 0.96, 0.002, -0.087, raw(0xa0bff2, 0.52));
  const mapLines = raw(0x81a7dc, 0.32);
  for (const r of [0.25, 0.5, 0.75, 0.92]) ring(platform, r, 0.0025, -0.089, mapLines);
  ring(platform, 0.94, 0.005, -0.089, raw(0x4a82ef));
  ring(platform, 0.896, 0.009, -0.09, palette.enamel);
  const ticks = new T.InstancedMesh(new T.BoxGeometry(0.006, 0.008, 1), raw(0xa9cdfd), 120);
  const unit = new T.Object3D();
  for (let i = 0; i < ticks.count; i++) {
    const t = (i * Math.PI * 2) / ticks.count;
    unit.rotation.y = t;
    unit.position.set(0.982 * Math.sin(t), -0.083, 0.982 * Math.cos(t));
    unit.scale.z = i % 5 ? 0.018 : 0.039;
    unit.updateMatrix();
    ticks.setMatrixAt(i, unit.matrix);
  }
  platform.add(ticks);
  const sphere = new T.SphereGeometry(1, 22, 16),
    strut = new T.CylinderGeometry(1, 1, 1, 9);
  function bar(link: T.Mesh, a: T.Vector3, b: T.Vector3, width: number) {
    stripe.subVectors(b, a);
    const length = stripe.length();
    link.visible = length > 1e-5;
    if (!link.visible) return;
    link.position.lerpVectors(a, b, 0.5);
    link.scale.set(width, length, width);
    link.quaternion.setFromUnitVectors(up, stripe.normalize());
  }
  const gridPoints: number[] = [];
  for (const [i, v] of axis.entries()) {
    gridPoints.push(0, 0, 0, v.x, 0, v.z);
    for (const step of [0.25, 0.5, 0.75, 1]) {
      const b = axis[(i + 1) % 6];
      gridPoints.push(v.x * step, 0, v.z * step, b.x * step, 0, b.z * step);
    }
  }
  const grid = new T.BufferGeometry();
  grid.setAttribute('position', new T.Float32BufferAttribute(gridPoints, 3));
  dial.add(
    new T.LineSegments(
      grid,
      new T.LineBasicMaterial({ color: 0xabcfff, transparent: true, opacity: 0.48, depthWrite: false }),
    ),
  );
  const guide = add(dial, strut, raw(0xc1fffc, 0.85));
  const core = new T.Group();
  dial.add(core);
  const heart = add(core, new T.OctahedronGeometry(0.088), palette.chrome);
  const orbit1 = ring(core, 0.117, 0.006, 0, raw(0x74f5f3)),
    orbit2 = ring(core, 0.144, 0.005, 0, palette.silver);
  orbit1.rotation.set(0.89, 0.21, 0.3);
  orbit2.rotation.set(-0.36, 0.68, 0.5);
  const points = axis.map((v) => {
    const m = add(dial, sphere, palette.silver);
    m.scale.setScalar(0.022);
    m.position.copy(v);
    return m;
  });
  function layer(compare: boolean) {
    const group = new T.Group();
    dial.add(group);
    const hue = compare ? amber : cyan;
    const ink = raw(hue),
      glass = matte(hue);
    const sideMat = new T.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: compare ? 0.15 : 0.52,
      depthWrite: false,
      side: T.DoubleSide,
    });
    const verts = new T.BufferAttribute(new Float32Array(6 * 9 * 3), 3).setUsage(T.DynamicDrawUsage);
    const geometry = new T.BufferGeometry();
    const colors: number[] = [];
    const outer = new T.Color(hue),
      inner = new T.Color(compare ? 0xea6f24 : 0x2d57bb),
      shadow = new T.Color(compare ? 0xb4572f : 0x17459c);
    for (const _ of axis) {
      for (const c of [inner, outer, outer, outer, shadow, outer, outer, shadow, shadow])
        colors.push(c.r, c.g, c.b);
    }
    geometry.setAttribute('position', verts);
    geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
    add(group, geometry, sideMat).frustumCulled = false;
    const knots = axis.map(() => ({
      pos: new T.Vector3(),
      edge: add(group, strut, ink),
      bead: add(group, compare ? new T.OctahedronGeometry(1) : sphere, glass),
      ring: add(group, new T.TorusGeometry(1, 0.12, 6, 36), ink),
    }));
    const values: number[] = [];
    let shown = false;
    function draw(
      goal: number[] | undefined,
      ease: number,
      focus: number,
      radius: number,
      tilt: number,
      yaw: number,
    ) {
      group.visible = !!goal;
      if (!goal) {
        shown = false;
        return false;
      }
      let moving = false;
      knots.forEach((m, i) => {
        const delta = goal[i] - (values[i] ?? goal[i]);
        if (shown && Math.abs(delta) > 0.02 && ease < 1) {
          values[i] += delta * ease;
          moving = true;
        } else values[i] = goal[i];
        m.pos.copy(axis[i]).multiplyScalar(values[i] * 0.01);
        if (compare) m.pos.y = 0.001;
        m.bead.position.copy(m.pos);
        const size = Math.max(3.8 / radius, i === focus ? 0.053 : 0.039);
        m.bead.scale.setScalar(size);
        m.bead.visible = values[i] > 0;
        m.ring.position.copy(m.pos);
        m.ring.scale.setScalar(Math.max(5.2 / radius, compare ? 0.061 : 0.078));
        m.ring.visible = compare || i === focus;
        m.ring.quaternion.copy(dial.quaternion).invert();
        m.bead.rotation.set(tilt, yaw + 0.53, 0);
      });
      knots.forEach(({ pos: a, edge }, i) => {
        const b = knots[(i + 1) % 6].pos;
        bar(edge, a, b, Math.max((compare ? 0.94 : 1.38) / radius, compare ? 0.005 : 0.008));
        const k = i * 9;
        function put(offset: number, v: T.Vector3, low = false) {
          verts.setXYZ(k + offset, v.x, low ? -0.085 : v.y, v.z);
        }
        put(0, zero);
        put(1, a);
        put(2, b);
        put(3, a);
        put(4, a, true);
        put(5, b);
        put(6, b);
        put(7, b, true);
        put(8, a, true);
      });
      verts.needsUpdate = true;
      shown = true;
      return moving;
    }
    return draw;
  }
  const drawModel = layer(false),
    drawReference = layer(true);
  // Each retained observation occupies one level. Vertical spacing represents
  // sequence only, not elapsed time or a change in the model's parameters.
  const planes = new T.Group();
  dial.add(planes);
  const stacks = new T.BufferGeometry(),
    stripes = new T.BufferGeometry();
  const data = (vertices: number) =>
    new T.BufferAttribute(new Float32Array(36 * 6 * vertices * 3), 3).setUsage(T.DynamicDrawUsage);
  const sides = data(6),
    colors = data(6),
    rules = data(4),
    tones = data(4);
  stacks.setAttribute('position', sides);
  stacks.setAttribute('color', colors);
  stripes.setAttribute('position', rules);
  stripes.setAttribute('color', tones);
  const body = add(
    planes,
    stacks,
    new T.MeshBasicMaterial({
      transparent: true,
      side: T.DoubleSide,
      vertexColors: true,
      opacity: 0.45,
      depthWrite: false,
    }),
  );
  body.frustumCulled = false;
  const lines = new T.LineSegments(
    stripes,
    new T.LineBasicMaterial({ transparent: true, opacity: 0.85, vertexColors: true, depthWrite: false }),
  );
  lines.frustumCulled = false;
  planes.add(lines);
  const low = new T.Color(0x8058f3),
    high = new T.Color(0x13cece);
  const violet = new T.Color(0xbda6ff),
    aqua = new T.Color(0x7dfcee);
  const color = new T.Color();
  const slice = data(1);
  const marks = new T.BufferGeometry();
  marks.setAttribute('position', slice);
  const beads = new T.Points(
    marks,
    new T.PointsMaterial({
      size: 2.2,
      color: 0xcffffa,
      transparent: true,
      opacity: 0.81,
      depthWrite: false,
      sizeAttenuation: false,
    }),
  );
  beads.frustumCulled = false;
  planes.add(beads);
  function trace({ layout: { depth }, history }: AbilityFrame) {
    const count = history.length - 1;
    planes.visible = count > 0 && depth > 0;
    if (!planes.visible) return;
    for (let j = 0; j < count; j++) {
      const start = j * 6;
      for (let i = 0; i < 6; i++) {
        const k = (i + 1) % 6;
        function vertex(
          position: T.BufferAttribute,
          colors: T.BufferAttribute | undefined,
          idx: number,
          dim: number,
          row: number,
        ) {
          const r = history[row][dim] / 100,
            u = row / count;
          position.setXYZ(idx, axis[dim].x * r, depth * (u - 1), axis[dim].z * r);
          if (colors) {
            if (position === sides) color.lerpColors(low, high, u);
            else color.lerpColors(violet, aqua, u);
            colors.setXYZ(idx, color.r, color.g, color.b);
          }
        }
        const m = (start + i) * 6,
          n = (start + i) * 4;
        vertex(sides, colors, m, i, j);
        vertex(sides, colors, m + 1, k, j);
        vertex(sides, colors, m + 2, k, j + 1);
        vertex(sides, colors, m + 3, i, j);
        vertex(sides, colors, m + 4, k, j + 1);
        vertex(sides, colors, m + 5, i, j + 1);
        vertex(rules, tones, n, i, j);
        vertex(rules, tones, n + 1, k, j);
        vertex(rules, tones, n + 2, i, j);
        vertex(rules, tones, n + 3, i, j + 1);
        vertex(slice, undefined, start + i, i, j);
      }
    }
    for (const buffer of [sides, colors, rules, tones, slice]) buffer.needsUpdate = true;
    stacks.setDrawRange(0, count * 36);
    stripes.setDrawRange(0, count * 24);
    marks.setDrawRange(0, count * 6);
  }

  const glyphs = Array.from({ length: 8 }, () => {
    const group = new T.Group();
    scene.add(group);
    const fill = matte(cyan),
      rim = raw(cyan);
    const stone = add(group, new T.IcosahedronGeometry(0.77), fill);
    const orbit = ring(group, 1, 0.054, 0, rim);
    orbit.rotation.set(1.12, 0.42, 0.81);
    return { group, fill, rim, stone };
  });
  let state: AbilityFrame | undefined;
  let frame = 0,
    last = 0,
    animateAt = 0,
    disposed = false,
    visible = true;
  function request() {
    if (!frame && !disposed && visible && !document.hidden) frame = requestAnimationFrame(draw);
  }
  function draw(time: number) {
    frame = 0;
    if (!state || !visible || document.hidden || disposed) return;
    const {
      orbit: { tilt, yaw },
      layout: { width, height, cx, cy, radius, slots },
      selected,
      compare,
      focus,
      measured,
      scores,
      reference,
      light,
    } = state;
    const ease = reduced.matches ? 1 : 1 - Math.exp(-Math.min(60, last ? time - last : 16) / 108);
    last = time;
    const age = reduced.matches ? 1 : T.MathUtils.clamp((time - animateAt) / 930, 0, 1);
    const settle = (1 - age) ** 3;
    dial.scale.setScalar(radius);
    dial.position.set(cx - width * 0.5, height * 0.5 - cy, 0);
    dial.rotation.set(tilt, yaw, 0);
    heart.rotation.set(0.22, 1.41 - settle * 3, 0.42);
    core.rotation.z = 0.4 + settle * 1.63;
    bar(guide, zero, axis[focus], Math.max(0.004, 1 / radius));
    points.forEach((m, i) => m.scale.setScalar(i === focus ? 0.036 : 0.02));
    const moving = drawModel(scores, ease, focus, radius, tilt, yaw);
    const tracing = drawReference(reference, ease, focus, radius, tilt, yaw);
    glyphs.forEach(({ group, stone, fill, rim }, i) => {
      const slot = slots[i];
      group.visible = !!slot?.icon;
      if (!group.visible) return;
      const chosen = selected === i;
      const hue = chosen
        ? light
          ? 0x008279
          : cyan
        : i === compare
          ? light
            ? 0xbc6113
            : amber
          : light
            ? 0x496fbe
            : 0x89a2ee;
      rim.color.set(hue);
      fill.color.set(hue);
      fill.emissive.set(hue);
      group.position.set(slot.x + slot.icon - width * 0.5, height * 0.5 - slot.y, 12);
      group.scale.setScalar((slot.icon === 19 ? 13 : 9) * (chosen ? 1.1 : 1));
      stone.rotation.set(0.4 + i, 0.45 + (chosen ? settle * 2 : 0), 0.13);
      stone.visible = measured[i];
    });
    try {
      renderer.render(scene, camera);
    } catch {
      failed();
      return;
    }
    if (age < 1 || moving || tracing) request();
  }
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    request();
  });
  observer.observe(canvas);
  canvas.addEventListener('webglcontextlost', failed);
  document.addEventListener('visibilitychange', request);
  return {
    update(next: AbilityFrame) {
      const { width, height } = next.layout;
      if (state?.layout.width !== width || state.layout.height !== height) {
        renderer.setPixelRatio(
          Math.min(2, Math.max(devicePixelRatio, 1.5), Math.sqrt(3800000 / (width * height))),
        );
        renderer.setSize(width, height, false);
        Object.assign(camera, { left: -width / 2, right: width / 2, top: height / 2, bottom: -height / 2 });
        camera.updateProjectionMatrix();
      }
      if (
        !state ||
        state.selected !== next.selected ||
        state.focus !== next.focus ||
        state.compare !== next.compare ||
        state.scores?.join() !== next.scores?.join()
      )
        animateAt = performance.now();
      platform.position.y = -next.layout.depth;
      if (state?.history !== next.history || state?.layout.depth !== next.layout.depth) trace(next);
      state = next;
      request();
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      canvas.removeEventListener('webglcontextlost', failed);
      document.removeEventListener('visibilitychange', request);
      const objects = new Set<T.Material | T.BufferGeometry>();
      scene.traverse((node) => {
        if (node instanceof T.Mesh || node instanceof T.LineSegments || node instanceof T.Points) {
          objects.add(node.geometry);
          objects.add(node.material);
        }
      });
      for (const m of Object.values(palette)) objects.delete(m);
      for (const item of objects) item.dispose();
      ticks.dispose();
      studio.dispose();
      renderer.dispose();
      queueMicrotask(() => {
        if (!canvas.isConnected && !renderer.getContext().isContextLost()) renderer.forceContextLoss();
      });
    },
  };
}
