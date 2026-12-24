/**
 * Always-live Three.js PBR Molecular Turntable Stage for the Route Workbench inspector.
 * Renders a studio-lit glossy 3D molecule floating above an engraved graphite & brushed-chrome
 * instrument plinth (reusing studioSurfaces + moleculeKit) with smooth drag-to-orbit & auto-spin.
 */
import * as T from 'three';
import { studioSurfaces } from '../../research-space/instrument-surfaces';
import { moleculeKit } from '../../research-space/molecules';
import type { SpatialModel } from '../../spatial/model';

export interface HeroTurntableController {
  setModel: (model: SpatialModel | undefined, accentHex: number) => void;
  setSpin: (enabled: boolean) => void;
  reset: () => void;
  dispose: () => void;
}

export function mountHeroTurntable(
  canvas: HTMLCanvasElement,
  onFailed: () => void,
): HeroTurntableController {
  let renderer: T.WebGLRenderer;
  try {
    renderer = new T.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      powerPreference: 'low-power',
    });
  } catch {
    onFailed();
    return { setModel() {}, setSpin() {}, reset() {}, dispose() {} };
  }

  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.18;

  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(34, 1, 0.1, 60);
  camera.position.set(0, 1.4, 6.2);
  camera.lookAt(0, 0.1, 0);

  const studio = studioSurfaces(renderer, scene);
  const kit = moleculeKit();

  const keyLight = new T.DirectionalLight(0xd2c9ff, 1.25);
  keyLight.position.set(4, 6, 5);
  const rimLight = new T.DirectionalLight(0x3debd5, 0.95);
  rimLight.position.set(-5, 2, -4);
  const hemi = new T.HemisphereLight(0xe4eeff, 0x161b34, 0.75);
  scene.add(keyLight, rimLight, hemi);

  // Minimalist optical graduation ring below the molecule (no heavy cylinder puck)
  const plinth = new T.Group();
  plinth.position.y = -1.18;
  scene.add(plinth);

  const accentMat = new T.MeshBasicMaterial({ color: 0x8d7bff, transparent: true, opacity: 0.42 });
  const glowRing = new T.Mesh(new T.TorusGeometry(1.36, 0.012, 8, 84), accentMat);
  glowRing.rotation.x = Math.PI / 2;

  const innerRingMat = new T.MeshBasicMaterial({ color: 0x8ea4d6, transparent: true, opacity: 0.22 });
  const innerRing = new T.Mesh(new T.TorusGeometry(0.92, 0.008, 8, 64), innerRingMat);
  innerRing.rotation.x = Math.PI / 2;

  const tickGeo = new T.BoxGeometry(0.014, 0.008, 0.08);
  const tickMat = new T.MeshBasicMaterial({ color: 0x8ea4d6, transparent: true, opacity: 0.34 });
  const ticks = new T.InstancedMesh(tickGeo, tickMat, 36);
  const cursor = new T.Object3D();
  for (let i = 0; i < 36; i++) {
    const a = (i / 36) * Math.PI * 2;
    cursor.position.set(Math.cos(a) * 1.22, 0, Math.sin(a) * 1.22);
    cursor.rotation.y = -a + Math.PI / 2;
    cursor.scale.z = i % 6 === 0 ? 1.6 : 0.85;
    cursor.updateMatrix();
    ticks.setMatrixAt(i, cursor.matrix);
  }
  plinth.add(glowRing, innerRing, ticks);

  const holder = new T.Group();
  holder.position.y = 0.25;
  scene.add(holder);

  const goal = { yaw: 0.35, pitch: 0.18, zoom: 6.1 };
  const cur = { ...goal };
  let spin = true;
  let dragging = false;
  let lastPt = { x: 0, y: 0 };
  let width = 1;
  let height = 1;
  let disposed = false;
  let rafId = 0;
  let lastT = 0;

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(1, Math.floor(rect.width));
    const h = Math.max(1, Math.floor(rect.height));
    if (w !== width || h !== height) {
      width = w;
      height = h;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }
  }

  const onDown = (e: PointerEvent) => {
    dragging = true;
    lastPt = { x: e.clientX, y: e.clientY };
    canvas.setPointerCapture(e.pointerId);
  };
  const onMove = (e: PointerEvent) => {
    if (!dragging) return;
    goal.yaw += (e.clientX - lastPt.x) * 0.011;
    goal.pitch = Math.max(-1.0, Math.min(1.0, goal.pitch + (e.clientY - lastPt.y) * 0.009));
    lastPt = { x: e.clientX, y: e.clientY };
  };
  const onUp = (e: PointerEvent) => {
    dragging = false;
    if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
  };
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    goal.zoom = Math.max(3.6, Math.min(9.5, goal.zoom * (1 + Math.sign(e.deltaY) * 0.08)));
  };

  const onContextLost = (e: Event) => {
    e.preventDefault();
    if (!disposed) onFailed();
  };

  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('webglcontextlost', onContextLost);

  function animate(now: number) {
    if (disposed) return;
    rafId = requestAnimationFrame(animate);
    resize();
    const dt = lastT ? Math.min(0.05, (now - lastT) / 1000) : 0.016;
    lastT = now;

    if (spin && !dragging) goal.yaw += dt * 0.42;
    const damp = 1 - Math.exp(-dt * 9);
    cur.yaw += (goal.yaw - cur.yaw) * damp;
    cur.pitch += (goal.pitch - cur.pitch) * damp;
    cur.zoom += (goal.zoom - cur.zoom) * damp;

    holder.rotation.y = cur.yaw;
    holder.rotation.x = cur.pitch;
    holder.position.y = 0.25 + Math.sin(now * 0.0018) * 0.055;
    plinth.rotation.y = cur.yaw * 0.25;
    camera.position.z = cur.zoom;
    renderer.render(scene, camera);
  }

  rafId = requestAnimationFrame(animate);

  return {
    setModel(model, accentHex) {
      accentMat.color.setHex(accentHex);
      holder.clear();
      if (!model) return;
      const { root } = kit.make(model);
      root.scale.setScalar(0.84);
      holder.add(root);
    },
    setSpin(enabled) {
      spin = enabled;
    },
    reset() {
      goal.yaw = 0.35;
      goal.pitch = 0.18;
      goal.zoom = 6.1;
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(rafId);
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      tickGeo.dispose();
      tickMat.dispose();
      innerRingMat.dispose();
      glowRing.geometry.dispose();
      innerRing.geometry.dispose();
      accentMat.dispose();
      kit.dispose();
      studio.dispose();
      renderer.dispose();
      // React StrictMode immediately remounts on the same connected canvas;
      // only force-release the GPU context after true DOM removal.
      queueMicrotask(() => {
        if (!canvas.isConnected && !renderer.getContext().isContextLost()) {
          renderer.forceContextLoss();
        }
      });
    },
  };
}
