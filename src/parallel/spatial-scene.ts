import * as T from 'three';
import type { BallotView } from './spatial-ballot';
import { poolOrbits } from './spatial-pool-orbits';
import type { PoolProjection } from './spatial-pool';
import { councilOrbits } from './spatial-orbits';
import type { ConferenceActivity, ConferenceLayout } from './spatial-council';
import { filaments } from './spatial-filaments';
import { moleculeKit } from '../research-space/molecules';
import { studioSurfaces } from '../research-space/instrument-surfaces';
import type { SpatialModel } from '../spatial/model';
import type { Layout, Sample } from './spatial-layout';

const tones = [0xb9aaff, 0xffbd77, 0x54e5ce, 0x7fc6ff, 0xff9cd7, 0xc1db75, 0xffa29b, 0x87b8ef];

// A rigid, independently rotatable conformer. Screen-space units keep its
// platform registered to the branch paths even at non-integer pixel ratios.
export function openStage(canvas: HTMLCanvasElement, failed: () => void) {
  const renderer = new T.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
    powerPreference: 'low-power',
  });
  renderer.outputColorSpace = T.SRGBColorSpace;
  const scene = new T.Scene();
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 4400);
  camera.position.z = 2200;
  const studio = studioSurfaces(renderer, scene);
  const kit = moleculeKit();
  const { palette } = studio;
  const deck = new T.Group(),
    holder = new T.Group();
  const corona = new T.MeshBasicMaterial({
    side: T.BackSide,
    color: 0x46f1db,
    transparent: true,
    opacity: 0.8,
    depthWrite: false,
  });
  let highlights: { element: string; outline: T.Mesh }[] = [];
  const previews = tones.map(() => new T.Group());
  const sampleMix = previews.map(() => 0);
  let samples: Sample[] = [];
  scene.add(deck, holder, ...previews);
  deck.rotation.x = 0.225;
  const focus = new T.MeshBasicMaterial({ color: tones[0] });
  const segments = tones.map((color) => new T.MeshBasicMaterial({ color }));
  function ring(
    r: number,
    thickness: number,
    y: number,
    material: T.Material,
    angle = 0,
    length = Math.PI * 2,
  ) {
    const m = new T.Mesh(new T.TorusGeometry(r, thickness, 9, 144, length), material);
    m.rotation.x = -Math.PI / 2;
    m.rotation.z = angle;
    m.position.y = y;
    deck.add(m);
    return m;
  }
  function disk(r: number, y: number, h: number, material: T.Material) {
    const m = new T.Mesh(new T.CylinderGeometry(r, r, h, 144), material);
    m.position.y = y;
    deck.add(m);
  }
  disk(0.493, -0.024, 0.048, palette.graphite);
  ring(0.472, 0.01, -0.047, palette.chrome);
  ring(0.494, 0.004, -0.027, focus);
  ring(0.497, 0.008, -0.006, palette.silver);
  disk(0.449, 0.005, 0.013, palette.enamel);
  ring(0.434, 0.005, 0.012, palette.chrome);
  ring(0.332, 0.004, 0.014, focus);
  ring(0.258, 0.004, 0.014, palette.stamp);
  // Every arc indicates one real branch; hidden slots never light up.
  const arcs = segments.map((material) => ring(0.518, 0.007, 0, material, 0, Math.PI * 2));
  const locator = ring(0.552, 0.006, 0, focus, 0, 0.17 * Math.PI);
  const ticks = new T.InstancedMesh(new T.BoxGeometry(0.004, 0.007, 1), palette.stamp, 96);
  const cursor = new T.Object3D();
  for (let i = 0; i < ticks.count; i++) {
    const angle = (i * Math.PI) / 48;
    cursor.position.set(0.392 * Math.sin(angle), 0.012, 0.392 * Math.cos(angle));
    cursor.rotation.y = angle;
    cursor.scale.z = i % 4 === 0 ? 0.046 : 0.018;
    cursor.updateMatrix();
    ticks.setMatrixAt(i, cursor.matrix);
  }
  deck.add(ticks);
  const light = new T.DirectionalLight(tones[0], 0.76);
  light.position.set(-0.45, -0.7, 0.8);
  scene.add(light);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const links = filaments(scene, tones, reduced);
  let pool: ReturnType<typeof poolOrbits> | undefined;
  let conference: ReturnType<typeof councilOrbits> | undefined;
  let preferred = -1;
  const goal = { yaw: 0, pitch: 0, zoom: 1, x: 0, y: 0, size: 0 };
  const current = { ...goal };
  let viewWidth = 0,
    viewHeight = 0;
  let selected = 0,
    spin = false,
    frame = 0,
    last = 0,
    diameter = 1,
    onscreen = true,
    disposed = false;
  function draw(time: number) {
    frame = 0;
    if (!onscreen || document.hidden || disposed) return;
    const dt = last ? Math.min(48, time - last) : 16;
    last = time;
    const ease = reduced.matches ? 1 : 1 - Math.exp(-dt / 109);
    if (spin) goal.yaw += dt * 0.00036;
    let moving = links.draw(time, selected, preferred) || spin;
    if (conference?.draw(time, ease)) moving = true;
    if (pool?.draw(time)) moving = true;
    for (const k of ['pitch', 'yaw', 'zoom', 'x', 'y', 'size'] as const) {
      const diff = goal[k] - current[k];
      current[k] += diff * ease;
      if (Math.abs(diff) > 0.001) moving = true;
    }
    previews.forEach((group) => {
      group.visible = false;
    });
    samples.forEach(({ size, x, y, index: i }) => {
      const preview = previews[i];
      if (!preview.children.length) return;
      preview.visible = true;
      const diff = 1 - sampleMix[i];
      sampleMix[i] += diff * ease;
      if (diff > 0.002) moving = true;
      preview.scale.setScalar((sampleMix[i] * size) / 3.7);
      preview.position.set(x - viewWidth / 2, viewHeight / 2 - y, 0);
      preview.rotation.set(current.pitch * 0.6, current.yaw, -0.08, 'YXZ');
    });
    const accent = segments[selected].color;
    if (
      Math.abs(accent.r - focus.color.r) +
        Math.abs(accent.g - focus.color.g) +
        Math.abs(accent.b - focus.color.b) >
      0.005
    )
      moving = true;
    focus.color.lerp(accent, ease);
    locator.rotation.z =
      arcs[selected].rotation.z + arcs[selected].geometry.parameters.arc / 2 - 0.085 * Math.PI;
    locator.visible = arcs[selected].visible;
    light.color.copy(focus.color);
    holder.rotation.set(current.pitch, current.yaw, -0.08, 'YXZ');
    holder.scale.setScalar((current.zoom * current.size) / 3.7);
    holder.position.set(current.x, current.y, current.size * 0.25);
    deck.position.set(current.x, current.y - current.size * 0.39, -current.size * 0.5);
    deck.scale.setScalar(current.size);
    try {
      renderer.render(scene, camera);
    } catch {
      failed();
      return;
    }
    if (moving) request();
  }
  function request() {
    if (!frame && !disposed) frame = requestAnimationFrame(draw);
  }
  function reset() {
    const yaw = [-0.15, 0.22, 0, 0.3, -0.35, 0.18, -0.22, 0.1][selected];
    // Return by the shorter arc, regardless of elapsed spin time.
    goal.yaw = yaw + 2 * Math.PI * Math.round((current.yaw - yaw) / (2 * Math.PI));
    goal.pitch = [0.1, -0.05, 0.24][selected % 3];
    goal.zoom = 1;
    request();
  }
  const visibility = new IntersectionObserver(([entry]) => {
    onscreen = entry.isIntersecting;
    request();
  });
  visibility.observe(canvas);
  document.addEventListener('visibilitychange', request);
  canvas.addEventListener('webglcontextlost', failed);
  return {
    setModel(model?: SpatialModel) {
      holder.clear();
      highlights = [];
      if (model) {
        const { atoms, root } = kit.make(model);
        holder.add(root);
        highlights = atoms.map((atom, i) => {
          // Reuse the exact sphere and atom transform. The outline is a
          // separate visual overlay, never part of the molecular geometry.
          const outline = new T.Mesh(atom.geometry, corona);
          outline.visible = false;
          outline.scale.setScalar(1.16);
          atom.add(outline);
          return { element: model.atoms[i].element, outline };
        });
      }
      reset();
      if (!reduced.matches) {
        current.zoom = 0.76;
        current.yaw = goal.yaw - 0.45;
      }
    },
    highlight(symbol?: string) {
      highlights.forEach(({ element, outline }) => {
        outline.visible = element === symbol;
      });
      request();
    },
    setSample(i: number, model?: SpatialModel) {
      const preview = previews[i];
      preview.clear();
      if (model) preview.add(kit.make(model).root);
      sampleMix[i] = 0;
      request();
    },
    pool(projection?: PoolProjection) {
      if (!projection) {
        pool?.dispose();
        pool = undefined;
      } else {
        pool ??= poolOrbits(scene, reduced);
        pool.update(projection);
      }
      request();
    },
    council(layout?: ConferenceLayout, state?: ConferenceActivity, ballot?: BallotView) {
      if (!state || !layout) {
        conference?.dispose();
        conference = undefined;
      } else {
        conference ??= councilOrbits(scene, palette, reduced);
        conference.update(layout, state, ballot);
      }
      request();
    },
    layout(layout: Layout) {
      const { width, height, center, diameter: d, samples: slots, wires } = layout;
      links.layout(layout);
      arcs.forEach((mesh, i) => {
        mesh.visible = !!wires[i] && !wires[i].disposition;
        if (!mesh.visible) return;
        const sector = (2 * Math.PI) / wires.length;
        const angle = sector * 0.89;
        // TorusGeometry indexes cross sections first, so changing only its
        // draw range would cut the tube lengthwise instead of splitting it.
        if (mesh.geometry.parameters.arc !== angle) {
          mesh.geometry.dispose();
          mesh.geometry = new T.TorusGeometry(0.518, 0.007, 9, Math.ceil(144 / wires.length), angle);
        }
        mesh.rotation.z = Math.PI * 0.5 - i * sector - angle * 0.5;
      });
      samples = slots;
      diameter = d;
      goal.x = center.x - width * 0.5;
      goal.y = height * 0.5 - center.y;
      goal.size = d;
      if (width !== viewWidth || height !== viewHeight) {
        current.x = goal.x;
        current.y = goal.y;
        current.size = goal.size;
        viewWidth = width;
        viewHeight = height;
        renderer.setPixelRatio(
          Math.min(2, Math.max(devicePixelRatio, 1.5), Math.sqrt(3800000 / (width * height))),
        );
        renderer.setSize(width, height, false);
        Object.assign(camera, { left: -width / 2, right: width / 2, top: height / 2, bottom: -height / 2 });
        camera.updateProjectionMatrix();
      }

      request();
    },
    select(index: number, recommendation = -1) {
      preferred = recommendation;
      selected = index < 0 ? 0 : index;
      reset();
    },
    spin(enable: boolean) {
      spin = enable;
      request();
    },
    rotate(x: number, y: number) {
      goal.yaw += x;
      goal.pitch = T.MathUtils.clamp(goal.pitch + y, -Math.PI / 2, Math.PI / 2);
      request();
    },
    zoom(ratio: number) {
      const max = Math.min(
        1.48,
        ((viewHeight * 0.5 - holder.position.y - 5) * 1.87) / diameter,
        (viewWidth - 10) / diameter,
      );
      goal.zoom = T.MathUtils.clamp(goal.zoom * ratio, 0.58, max);
      request();
    },
    reset,
    dispose() {
      disposed = true;
      cancelAnimationFrame(frame);
      visibility.disconnect();
      document.removeEventListener('visibilitychange', request);
      canvas.removeEventListener('webglcontextlost', failed);
      deck.children.forEach((node) => {
        if (node instanceof T.Mesh) node.geometry.dispose();
      });
      conference?.dispose();
      pool?.dispose();
      links.dispose();
      ticks.dispose();
      corona.dispose();
      focus.dispose();
      segments.forEach((m) => m.dispose());
      kit.dispose();
      studio.dispose();
      renderer.dispose();
      // A layout cleanup runs before DOM removal. Strict Mode may immediately
      // reuse the canvas, so only release the context after actual removal.
      queueMicrotask(() => {
        if (!canvas.isConnected && !renderer.getContext().isContextLost()) renderer.forceContextLoss();
      });
    },
  };
}
