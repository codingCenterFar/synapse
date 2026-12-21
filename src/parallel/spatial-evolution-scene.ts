import * as T from 'three';
import { studioSurfaces } from '../research-space/instrument-surfaces';
import { teamInstrument } from './spatial-evolution-core';
import {
  memberTone,
  directed,
  edgeColor,
  pointOn,
  skills,
  type Arc,
  type Network,
} from './spatial-evolution';

export interface NetworkFrame {
  graph: Network;
  arcs: Arc[];
  token: string;
  selected?: string;
  current?: string;
  light: boolean;
}
const segments = 34;
// Six pairs × up to six directional relations, or 28 dense links and
// at most five more when a pair expands.
const maxPairs = 36;

export function openNetwork(canvas: HTMLCanvasElement, failed: () => void) {
  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: 'low-power',
  });
  renderer.outputColorSpace = T.SRGBColorSpace;
  const scene = new T.Scene(),
    camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 4300);
  camera.position.z = 2100;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const studio = studioSurfaces(renderer, scene);
  const instrument = teamInstrument(scene, studio.palette);
  const base = new T.IcosahedronGeometry(0.51, 1),
    shell = new T.IcosahedronGeometry(0.62),
    ring = new T.TorusGeometry(0.81, 0.028, 8, 56);
  const bead = new T.SphereGeometry(1, 12, 8);
  const dial = new T.Group();
  scene.add(dial);
  function rim(radius: number, width: number, color: number, opacity: number) {
    const mesh = new T.Mesh(
      new T.TorusGeometry(radius, width, 6, 168),
      new T.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false }),
    );
    mesh.renderOrder = -2;
    dial.add(mesh);
    return mesh;
  }
  const orbitRim = rim(1, 0.0038, 0x6898e9, 0.51);
  rim(0.95, 0.0022, 0x587ebb, 0.52);
  rim(0.57, 0.002, 0x86a7da, 0.4);
  const groove = new T.Mesh(
    new T.RingGeometry(0.958, 0.995, 144),
    new T.MeshBasicMaterial({ color: 0x5680bc, transparent: true, opacity: 0.12, depthWrite: false }),
  );
  dial.add(groove);
  const ticks = new T.InstancedMesh(
    new T.BoxGeometry(0.0034, 1, 0.0034),
    new T.MeshBasicMaterial({ color: 0x82a2cf, transparent: true, opacity: 0.62, depthWrite: false }),
    144,
  );
  const notch = new T.Object3D();
  for (let i = 0; i < ticks.count; i++) {
    const t = (i * Math.PI * 2) / ticks.count;
    notch.position.set(0.975 * Math.sin(t), 0.975 * Math.cos(t), 0);
    notch.rotation.z = -t;
    notch.scale.y = i % 6 === 0 ? 0.035 : 0.016;
    notch.updateMatrix();
    ticks.setMatrixAt(i, notch.matrix);
  }
  dial.add(ticks);
  const nodes = Array.from({ length: 8 }, (_, i) => {
    const group = new T.Group();
    const color = new T.MeshStandardMaterial({
      metalness: 0.43,
      roughness: 0.19,
      emissiveIntensity: 0.26,
      flatShading: true,
      envMapIntensity: 2.6,
    });
    const stone = new T.Mesh(base, color);
    const line = new T.MeshBasicMaterial();
    const wire = new T.Mesh(
      shell,
      new T.MeshBasicMaterial({ transparent: true, opacity: 0.52, wireframe: true, depthWrite: false }),
    );
    const orbit = new T.Mesh(ring, studio.palette.silver);
    const band = new T.Mesh(ring, line);
    const satellite = new T.Mesh(bead, line);
    satellite.scale.setScalar(0.108);
    satellite.position.x = 0.81;
    band.add(satellite);
    const crown = new T.Group();
    // The six separate bands encode the actual skill scores clockwise.
    const bars = skills.map((_, j) => {
      const geometry = new T.RingGeometry(0.915, 0.988, 100, 1, 0, Math.PI / 3 - 0.095);
      const m = new T.Mesh(geometry, line);
      m.rotation.z = Math.PI / 2 - ((j + 1) * Math.PI) / 3 + 0.05;
      crown.add(m);
      return m;
    });
    const face = new T.Mesh(new T.TorusGeometry(0.85, 0.009, 6, 60), line);
    group.add(stone, wire, orbit, band, crown, face);
    scene.add(group);
    return { group, color, stone, wire, orbit, band, line, bars, face, crown, i };
  });
  // Batch every relation into one dynamic ribbon mesh rather than rendering
  // dozens of separate tube meshes each time the camera moves.
  const ribbon = new T.BufferGeometry();
  const buffer = () =>
    new T.BufferAttribute(new Float32Array(maxPairs * segments * 6 * 3), 3).setUsage(T.DynamicDrawUsage);
  const points = buffer(),
    colors = buffer();
  ribbon.setAttribute('position', points);
  ribbon.setAttribute('color', colors);
  const mesh = new T.Mesh(
    ribbon,
    new T.MeshBasicMaterial({
      vertexColors: true,
      side: T.DoubleSide,
      transparent: true,
      opacity: 0.91,
      depthWrite: false,
    }),
  );
  mesh.frustumCulled = false;
  const sparks = new T.InstancedMesh(bead, new T.MeshBasicMaterial(), maxPairs * 2);
  sparks.frustumCulled = false;
  const cursor = new T.Object3D();
  const hue = new T.Color();
  scene.add(mesh, sparks);
  let state: NetworkFrame | undefined,
    disposed = false,
    onscreen = true,
    start = 0,
    animation = 0;
  function request() {
    if (!disposed && onscreen && !document.hidden && !animation) animation = requestAnimationFrame(draw);
  }
  function update(next: NetworkFrame) {
    const {
      graph: { width, height },
      arcs,
      selected,
      current,
      light,
    } = next;
    if (state?.graph.width !== width || state.graph.height !== height) {
      renderer.setPixelRatio(
        Math.min(2, Math.max(devicePixelRatio, 1.5), Math.sqrt(3700000 / (width * height))),
      );
      renderer.setSize(width, height, false);
      Object.assign(camera, { left: -width / 2, right: width / 2, top: height / 2, bottom: -height / 2 });
      camera.updateProjectionMatrix();
    }
    if (state?.token !== next.token || state.selected !== selected || state.current !== current)
      start = performance.now();
    state = next;
    const {
      graph: { cx, cy, rx, ry, depth },
    } = next;
    dial.position.set(cx - width * 0.5, height * 0.5 - cy, -650);
    dial.scale.set(rx, Math.hypot(ry, depth), ry);
    dial.rotation.x = -Math.atan2(depth, ry);
    orbitRim.material.opacity = light ? 0.45 : 0.62;
    nodes.forEach(({ group, color, wire, line, bars, face }, i) => {
      const v = next.graph.nodes[i];
      group.visible = !!v;
      if (!v) return;
      const chosen = v.id === selected;
      const tone = memberTone(v.node.slot, i, light);
      color.emissiveIntensity = chosen ? 0.36 : v.node.active ? 0.24 : 0.07;
      color.color.set(tone);
      color.emissive.set(tone);
      wire.material.color.set(light ? 0x164c85 : 0xc6deff);
      line.color.set(tone);
      if (!v.node.active && !chosen) line.color.lerp(new T.Color(0x7388ab), 0.43);
      group.position.set(v.x - width * 0.5, height * 0.5 - v.y, 360 + v.z);
      group.scale.setScalar(v.r);
      face.visible = chosen || v.node.active;
      bars.forEach((bar, j) => {
        const score = v.node.scores?.[skills[j]];
        bar.visible = !!score;
        if (!score) return;
        bar.geometry.setDrawRange(0, 6 * Math.round(score));
      });
    });
    let k = 0;
    for (const arc of arcs) {
      const widthPx = arc.muted ? 0.62 : arc.strong ? 1.73 : 1.05;
      hue.set(edgeColor[arc.link.kind]);
      if (light) hue.multiplyScalar(0.51);
      if (arc.muted) hue.lerp(new T.Color(light ? 0xe7eef8 : 0x111e32), 0.85);
      const put = (p: { x: number; y: number; z: number }, dx: number, dy: number) => {
        points.setXYZ(k, p.x - width * 0.5 + dx, height * 0.5 - p.y - dy, p.z);
        colors.setXYZ(k++, hue.r, hue.g, hue.b);
      };
      let a = arc.points[0];
      for (let j = 1; j <= segments; j++) {
        const b = pointOn(arc.points, j / segments),
          dx = b.x - a.x,
          dy = b.y - a.y;
        const ratio = widthPx / Math.max(0.1, Math.hypot(dx, dy)),
          x = -dy * ratio,
          y = dx * ratio;
        put(a, x, y);
        put(a, -x, -y);
        put(b, x, y);
        put(b, x, y);
        put(a, -x, -y);
        put(b, -x, -y);
        a = b;
      }
    }
    points.needsUpdate = colors.needsUpdate = true;
    ribbon.setDrawRange(0, k);
    request();
  }
  function draw(time: number) {
    animation = 0;
    if (!state || !onscreen || document.hidden || disposed) return;
    const {
      graph: { width, height },
      arcs,
    } = state;
    const age = reduced.matches ? Infinity : Math.max(0, time - start);
    const intro = 1 - T.MathUtils.smootherstep(age, 0, 860);
    const morphing = instrument.draw(state.graph, state.token, time, reduced.matches);
    const moving = age < 5800;
    const t = Math.min(1, age / 5800),
      motion = 1 - (1 - t) ** 2;
    nodes.forEach(({ group, stone, wire, orbit, band, crown, i }) => {
      if (!group.visible) return;
      const v = state!.graph.nodes[i];
      const drive = v.node.active || v.id === state!.selected ? motion * 1.75 : motion * 0.36;
      stone.rotation.set(0.3 + i, 0.45 + drive + intro, 0.23);
      wire.rotation.set(0.4, drive * -0.26, 0.5 * i);
      orbit.rotation.set(0.92, drive, 0.67);
      band.rotation.set(0.55 + i * 0.31, -0.72, 0.4 + drive * 1.33);
      crown.scale.setScalar(1 + intro * 0.05);
    });
    let visible = 0;
    for (const [i, arc] of arcs.entries()) {
      if (arc.muted || !moving || (!arc.strong && !arc.pair.increased)) continue;
      const directedLink = directed(arc.link.kind);
      const u = (age / 2300 + i * 0.187) % 1;
      hue.set(edgeColor[arc.link.kind]).lerp(new T.Color(0xffffff), 0.37);
      for (const fraction of directedLink ? [u] : [u * 0.5, 1 - u * 0.5]) {
        const p = pointOn(arc.points, fraction);
        cursor.position.set(p.x - width * 0.5, height * 0.5 - p.y, p.z + 3);
        cursor.scale.setScalar((arc.strong ? 3.9 : 3) * Math.sin(Math.PI * u));
        cursor.updateMatrix();
        sparks.setMatrixAt(visible, cursor.matrix);
        sparks.setColorAt(visible++, hue);
      }
    }
    sparks.count = visible;
    if (visible) {
      sparks.instanceMatrix.needsUpdate = true;
      if (sparks.instanceColor) sparks.instanceColor.needsUpdate = true;
    }
    try {
      renderer.render(scene, camera);
    } catch {
      failed();
      return;
    }
    if (moving || morphing) request();
  }
  const watch = new IntersectionObserver(([e]) => {
    onscreen = e.isIntersecting;
    request();
  });
  watch.observe(canvas);
  canvas.addEventListener('webglcontextlost', failed);
  document.addEventListener('visibilitychange', request);
  function dispose() {
    disposed = true;
    cancelAnimationFrame(animation);
    watch.disconnect();
    canvas.removeEventListener('webglcontextlost', failed);
    document.removeEventListener('visibilitychange', request);
    const items = new Set<T.Material | T.BufferGeometry>();
    scene.traverse((node) => {
      if (node instanceof T.Mesh) {
        items.add(node.material);
        items.add(node.geometry);
      }
    });
    Object.values(studio.palette).forEach((m) => items.delete(m));
    instrument.dispose();
    items.forEach((item) => item.dispose());
    sparks.dispose();
    ticks.dispose();
    studio.dispose();
    renderer.dispose();
    queueMicrotask(() => {
      if (!canvas.isConnected && !renderer.getContext().isContextLost()) renderer.forceContextLoss();
    });
  }
  return { update, dispose };
}
