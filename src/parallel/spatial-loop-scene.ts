import * as T from 'three';
import type { SpatialModel } from '../spatial/model';
import type { LoopVisual, LoopStage } from './loop-types';
import { buildLab } from './spatial-loop-lab';
import {
  type Callout,
  framing,
  home,
  screenSpots,
  stageColors,
  stations,
  type Area,
  type Spot,
  type Pose,
  type Layout,
  type Readout,
} from './spatial-loop';

export type LabFrame = {
  data: LoopVisual;
  readout: Readout;
  stage: LoopStage;
  step?: string;
  model?: SpatialModel;
  width: number;
  height: number;
  light: boolean;
  pose: Pose;
};

function conduit(scene: T.Scene) {
  const wires = Object.keys(stageColors).map((id, index) => {
    const material = new T.MeshBasicMaterial({
      color: stageColors[id as LoopStage],
      transparent: true,
      opacity: 0.8,
      depthWrite: false,
    });
    const ghost = new T.MeshBasicMaterial({
      color: 0x5885b5,
      transparent: true,
      opacity: 0.33,
      depthWrite: false,
    });
    const track = new T.Mesh(new T.BufferGeometry(), ghost);
    const light = new T.Mesh(track.geometry, material);
    const dot = new T.Mesh(new T.SphereGeometry(0.073, 14, 10), new T.MeshBasicMaterial({ color: 0xe2fbff }));
    const halo = new T.Mesh(
      new T.SphereGeometry(0.161, 14, 10),
      new T.MeshBasicMaterial({
        color: stageColors[id as LoopStage],
        transparent: true,
        opacity: 0.23,
        depthWrite: false,
      }),
    );
    const curve = new T.CubicBezierCurve3();
    scene.add(track, light, dot, halo);
    return { id: id as LoopStage, index, curve, track, light, dot, halo };
  });
  function layout(l: Layout) {
    const sequence: Area[] = ['target', 'experiment', 'evidence', 'review', 'proposal'];
    for (const wire of wires) {
      const { index, track, light, curve } = wire;
      const a = l.centers[sequence[index]],
        b = l.centers[sequence[index + 1]];
      const offset = index === 2 ? 1.45 : index === 0 ? -1.91 : 0;
      curve.v0.set(a.x, 0.091, a.z);
      curve.v3.set(b.x, 0.091, b.z);
      curve.v1.set(
        a.x + (index === 1 ? -2.67 : index === 3 ? 2.52 : 0),
        0.34,
        a.z + (b.z - a.z) * 0.21 + offset,
      );
      curve.v2.set(
        b.x + (index === 1 ? -2.46 : index === 3 ? 2.57 : 0),
        0.27,
        b.z + (a.z - b.z) * 0.21 + offset,
      );
      curve.updateArcLengths();
      const old = track.geometry;
      light.geometry = track.geometry = new T.TubeGeometry(curve, 56, 0.038, 7, false);
      old.dispose();
    }
  }
  function draw(state: LabFrame, age: number, reduced: boolean) {
    const { readout, data, stage } = state;
    for (const { id, index, light, dot, track, halo, curve } of wires) {
      const reached = id === 'experiment' ? data.experimentId > 0 && !!data.smiles : readout.reached[id];
      const live = readout.current === id && readout.running;
      const visible = !state.pose.focused && (reached || live);
      light.visible = visible;
      track.visible = !state.pose.focused && !visible;
      light.material.opacity = light.visible ? (stage === id || live ? 0.95 : 0.59) : 0;
      light.material.color.set(id === 'evidence' && readout.alert ? 0xff885d : stageColors[id]);
      dot.visible = halo.visible =
        !reduced && visible && !data.paused && data.phase !== 'blocked' && (live || age < 2900);
      if (dot.visible) {
        const t = 0.198 + ((age / 1820 + index * 0.33) % 1) * 0.604;
        curve.getPointAt(t, dot.position);
        halo.position.copy(dot.position);
        dot.material.color.set(state.light ? stageColors[id] : 0xf0ffff);
      }
    }
  }
  function dispose() {
    for (const { light, track, dot, halo } of wires) {
      track.geometry.dispose();
      track.material.dispose();
      light.material.dispose();
      dot.geometry.dispose();
      dot.material.dispose();
      halo.geometry.dispose();
      halo.material.dispose();
    }
  }
  return { layout, draw, dispose };
}

export function openLoop(
  canvas: HTMLCanvasElement,
  failed: () => void,
  place: (spots: Spot[], anchors: Callout[]) => void,
) {
  const renderer = new T.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
    powerPreference: 'low-power',
  });
  renderer.outputColorSpace = T.SRGBColorSpace;
  const scene = new T.Scene(),
    camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 80);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const lab = buildLab(scene, renderer),
    flow = conduit(scene);
  const grid = new T.GridHelper(56, 56, 0x5087b1, 0x5283ac);
  const gridMaterial = grid.material as T.Material;
  gridMaterial.transparent = true;
  gridMaterial.opacity = 0.18;
  gridMaterial.depthWrite = false;
  grid.position.y = -0.024;
  scene.add(grid);
  let layout: Layout, state: LabFrame | undefined;
  let visible = true,
    disposed = false,
    frame = 0,
    last = 0,
    stamp = '',
    started = 0,
    elapsed = 0;
  const pose = { ...home, x: 0, y: 0, scale: 0, split: 0 };
  function request() {
    if (!disposed && visible && !document.hidden && !frame) frame = requestAnimationFrame(draw);
  }
  function draw(time: number) {
    frame = 0;
    if (!state || disposed || !visible || document.hidden) return;
    const { width, height, data, stage, pose: goal } = state;
    const age = time - started,
      dt = Math.max(1, Math.min(last ? time - last : 16, 52));
    last = time;
    const ease = reduced.matches ? 1 : 1 - Math.exp(-dt / 99);
    let settling = false;
    function easeTo(k: keyof typeof pose, v: number) {
      const d = v - pose[k];
      const still = Math.abs(d) < (k === 'scale' ? 0.007 : 0.0005) || reduced.matches;
      pose[k] = still ? v : pose[k] + d * ease;
      if (!still) settling = true;
    }
    easeTo('yaw', goal.yaw);
    easeTo('tilt', goal.tilt);
    easeTo('split', Number(goal.split));
    easeTo('zoom', goal.zoom);
    const view = framing(layout, width, height, { ...goal, yaw: pose.yaw, tilt: pose.tilt, zoom: pose.zoom });
    if (!pose.scale) {
      pose.x = view.x;
      pose.y = view.y;
      pose.scale = view.scale;
    } else {
      easeTo('x', view.x);
      easeTo('y', view.y);
      easeTo('scale', view.scale);
    }
    const w = (width * 0.5) / pose.scale,
      h = (height * 0.5) / pose.scale;
    const u = 26 * Math.cos(pose.tilt);
    camera.position.set(u * Math.sin(pose.yaw), 26 * Math.sin(pose.tilt), u * Math.cos(pose.yaw));
    camera.lookAt(0, 0, 0);
    Object.assign(camera, { left: pose.x - w, right: pose.x + w, top: pose.y + h, bottom: pose.y - h });
    camera.updateProjectionMatrix();

    const moving = !reduced.matches && !data.paused && (state.readout.running || age < 3050);
    if (moving) elapsed += dt;
    const animating = lab.draw(data, goal.focused ?? stage, pose.split, elapsed, ease, goal.focused);
    flow.draw(state, age, reduced.matches);
    const annotations: Callout[] = [];
    if (goal.focused && width >= 560 && Math.abs(view.scale - pose.scale) < 2) {
      camera.updateMatrixWorld();
      const p = new T.Vector3();
      for (const { title, info, object } of lab.anchors(goal.focused, data, state.readout)) {
        object.getWorldPosition(p).project(camera);
        annotations.push({
          x: Math.round(((p.x + 1) * width) / 2),
          y: Math.round(((1 - p.y) * height) / 2),
          title,
          info,
        });
      }
    }
    place(
      screenSpots(width, height, { spots: view.spots, x: pose.x, y: pose.y, scale: pose.scale }),
      annotations,
    );
    try {
      renderer.render(scene, camera);
    } catch {
      failed();
      return;
    }
    if (settling || animating || moving) request();
  }
  function update(next: LabFrame) {
    if (!next.width || !next.height) return;
    const { width, height, data, step, stage } = next;
    if (!state || state.width !== width || state.height !== height) {
      layout = stations(width, height);
      flow.layout(layout);
      renderer.setPixelRatio(
        Math.min(2, Math.max(1.5, devicePixelRatio), Math.sqrt(3600000 / (width * height))),
      );
      renderer.setSize(width, height, false);
      pose.scale = 0;
    }
    const key = [
      data.experimentId,
      stage,
      data.phase,
      step,
      data.status,
      data.actual,
      data.draft?.steps,
      data.team.map((m) => m.state).join('/'),
    ].join(':');
    if (key !== stamp) {
      stamp = key;
      started = performance.now();
    }
    lab.setModel(next.model);
    if (
      !state ||
      state.data !== data ||
      state.step !== step ||
      state.width !== width ||
      state.height !== height
    )
      lab.update(data, next.readout, layout, step);
    gridMaterial.opacity = next.light ? 0.19 : 0.215;
    state = next;
    request();
  }
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    request();
  });
  observer.observe(canvas);
  document.addEventListener('visibilitychange', request);
  canvas.addEventListener('webglcontextlost', failed);
  return {
    update,
    dispose() {
      disposed = true;
      observer.disconnect();
      cancelAnimationFrame(frame);
      canvas.removeEventListener('webglcontextlost', failed);
      document.removeEventListener('visibilitychange', request);
      lab.dispose();
      flow.dispose();
      grid.dispose();
      renderer.dispose();
      queueMicrotask(() => {
        if (!canvas.isConnected && !renderer.getContext().isContextLost()) renderer.forceContextLoss();
      });
    },
  };
}
