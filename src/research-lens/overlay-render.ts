import * as T from 'three';
import { initialCamera } from '../spatial/projection';
import { elementStyle, type SpatialModel } from '../spatial/model';
import {
  belongs,
  laneAlpha,
  position,
  sourceFor,
  type OverlayProps,
  type Spot,
  type Superposition,
} from './overlay-layout';

type PublicState = Pick<OverlayProps, 'selected' | 'mix' | 'onSelect'> & { graph: Superposition };
type Pose = ReturnType<typeof position>;
type Sample = {
  spot: Spot;
  key: string;
  mesh?: ReturnType<typeof specimen>;
  label: HTMLElement;
  target: Pose;
  pose: Pose;
  point: T.Vector3;
  scale: number;
  opacity: number;
};

// The projection is an undistorted rigid basis. Multiple bonds are parallel
// cylinders and generated hydrogens are omitted from the small structures.
function specimen(model: SpatialModel, sphere: T.SphereGeometry, cylinder: T.CylinderGeometry) {
  const basis = initialCamera(model);
  const dense = model.atoms.filter((a) => a.element !== 'H').length > 1;
  const positions = model.atoms.map(
    (atom) =>
      new T.Vector3(
        ...basis.map((axis) => axis[0] * atom.xyz[0] + axis[1] * atom.xyz[1] + axis[2] * atom.xyz[2]),
      ),
  );
  const mask = model.atoms.map((a) => !dense || a.element !== 'H' || !!a.isotope || !!a.charge);
  const visible = positions.filter((_, i) => mask[i]);
  const center = new T.Box3().setFromPoints(visible).getCenter(new T.Vector3());
  positions.forEach((p) => p.sub(center));
  const radius = Math.max(...visible.map((p) => p.length())) + 0.54;
  const coat = new T.MeshPhongMaterial({ shininess: 44, specular: '#99b3c8' });
  const atoms = new T.InstancedMesh(sphere, coat, visible.length);
  const rodCoat = new T.MeshPhongMaterial({ color: '#9fb8cf', shininess: 61, specular: '#f3fcff' });
  const bonds = new T.InstancedMesh(
    cylinder,
    rodCoat,
    model.bonds.reduce((total, b) => total + b.order, 0),
  );
  const transform = new T.Object3D();
  const group = new T.Group();
  let vertex = 0,
    segment = 0;
  model.atoms.forEach((atom, i) => {
    if (!mask[i]) return;
    const { color, radius } = elementStyle(atom.element);
    transform.position.copy(positions[i]);
    transform.scale.setScalar(radius * 1.45);
    transform.updateMatrix();
    atoms.setMatrixAt(vertex, transform.matrix);
    atoms.setColorAt(vertex++, new T.Color(atom.element === 'C' ? '#385069' : color));
  });
  const axis = new T.Vector3(0, 1, 0);
  for (const bond of model.bonds) {
    if (!mask[bond.from] || !mask[bond.to]) continue;
    const a = positions[bond.from],
      b = positions[bond.to];
    const vector = b.clone().sub(a);
    const length = vector.length();
    vector.normalize();
    const lateral = vector.clone().cross(new T.Vector3(0, 0, 1));
    if (lateral.lengthSq() < 0.0001) lateral.crossVectors(vector, axis);
    lateral.normalize();
    const diameter = bond.order > 1 ? 0.082 : 0.115;
    transform.quaternion.setFromUnitVectors(axis, vector);
    transform.scale.set(diameter, length, diameter);
    for (let j = 0; j < bond.order; j++) {
      transform.position
        .copy(a)
        .lerp(b, 0.5)
        .addScaledVector(lateral, (j - (bond.order - 1) / 2) * 0.25);
      transform.updateMatrix();
      bonds.setMatrixAt(segment++, transform.matrix);
    }
  }
  bonds.count = segment;
  group.add(atoms);
  if (segment) group.add(bonds);
  return {
    group,
    radius,
    atoms,
    alpha(amount: number) {
      const ghost = amount < 0.992;
      if (ghost !== coat.transparent) {
        coat.transparent = rodCoat.transparent = ghost;
        coat.depthWrite = rodCoat.depthWrite = !ghost;
        coat.needsUpdate = rodCoat.needsUpdate = true;
      }
      coat.opacity = rodCoat.opacity = amount;
    },
    dispose() {
      group.removeFromParent();
      atoms.dispose();
      bonds.dispose();
      coat.dispose();
      rodCoat.dispose();
    },
  };
}

type Vector = { x: number; y: number };
type Camera = { yaw: number; pitch: number; zoom: number; x: number; y: number };
const home = (): Camera => ({ yaw: 0, pitch: 0, zoom: 1, x: 0, y: 0 });
const clamp = T.MathUtils.clamp;
const num = (x: number) => Math.round(x * 10) / 10;
export function openOverlay(host: HTMLElement, canvas: HTMLCanvasElement, onFailure: () => void) {
  let renderer: T.WebGLRenderer | undefined;
  try {
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      antialias: true,
      powerPreference: 'high-performance',
    });
    if (gl) {
      renderer = new T.WebGLRenderer({ canvas, context: gl, antialias: true, alpha: true });
      renderer.outputColorSpace = T.SRGBColorSpace;
    }
  } catch {
    renderer = undefined;
  }
  const scene = new T.Scene();
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.05, 9000);
  camera.position.set(0, 0, 3600);
  camera.updateMatrixWorld();
  const sky = new T.HemisphereLight(0xf5fbff, 0x9caddb, 0.65);
  const keyLight = new T.DirectionalLight(0xfff9f4, 1.04);
  const fill = new T.DirectionalLight(0x87c6ff, 0.55);
  const rim = new T.DirectionalLight(0x77ebfa, 1.28);
  keyLight.position.set(-3, 6, 5);
  fill.position.set(5, 1, 4);
  rim.position.set(2, 4, -4);
  scene.add(sky, keyLight, fill, rim);
  const sphere = new T.SphereGeometry(1, 32, 22);
  const cylinder = new T.CylinderGeometry(1, 1, 1, 18);
  let samples = new Map<string, Sample>();
  const retiring = new Set<NonNullable<Sample['mesh']>>();
  let controls: PublicState | undefined;
  let frame = 0,
    last = 0,
    disposed = false,
    width = 0,
    height = 0;
  let paths: SVGGElement[] = [];
  const media = matchMedia('(prefers-reduced-motion: reduce)');
  const cameraNow = home(),
    goal = home();
  const pivot = new T.Euler();
  const ray = new T.Raycaster();
  const pointers = new Map<number, Vector>();
  const zoomLabel = host.querySelector<HTMLElement>('.ol-zoom')!;
  const enlarge = host.querySelector<HTMLButtonElement>('[data-camera=plus]')!;
  const shrink = host.querySelector<HTMLButtonElement>('[data-camera=minus]')!;
  function project(sample: Sample) {
    const { pose, point } = sample;
    point.set(pose.x, pose.y, pose.z).applyEuler(pivot);
    point.multiplyScalar(cameraNow.zoom);
    point.x += cameraNow.x;
    point.y += cameraNow.y - 5;
  }
  function draw(time: number) {
    frame = 0;
    if (disposed || !controls || !width || !height) return;
    const dt = last ? Math.min(66, time - last) : 16;
    last = time;
    const u = media.matches ? 1 : 1 - Math.exp(-dt / (pointers.size ? 34 : 78));
    let pending = false;
    function slide(from: number, to: number) {
      if (Math.abs(from - to) < 0.001 || u === 1) return to;
      pending = true;
      return from + (to - from) * u;
    }
    for (const key of Object.keys(goal) as (keyof Camera)[])
      cameraNow[key] = slide(cameraNow[key], goal[key]);
    const { yaw, pitch, zoom } = cameraNow;
    shrink.disabled = goal.zoom <= 0.54;
    enlarge.disabled = goal.zoom >= 2.7;
    // Rotate the compounds freely while limiting the graph parallax. All
    // labels and paths stay registered to the very same projected centres.
    pivot.set(0.28 * Math.sin(pitch), 0.36 * Math.sin(yaw), 0);
    for (const sample of samples.values()) {
      const { spot, target, pose, mesh, label } = sample;
      for (const axis of ['x', 'y', 'z', 'size'] as const) pose[axis] = slide(pose[axis], target[axis]);
      const chosen = belongs(spot, controls.selected);
      sample.scale = slide(sample.scale, chosen ? 1.12 : 1);
      sample.opacity = slide(sample.opacity, laneAlpha(spot.lane, controls.mix));
      project(sample);
      const pt = sample.point;
      const size = num(pose.size * sample.scale * zoom);
      label.style.transform =
        'translate3d(' + num(width / 2 + pt.x) + 'px,' + num(height / 2 - pt.y) + 'px,0)';
      label.style.setProperty('--ol-size', size + 'px');
      label.style.opacity = String(sample.opacity);
      label.style.zIndex = String(chosen ? 1100 : Math.max(0, 500 + Math.round(pt.z)));
      const shown = sample.opacity > 0.025;
      label.style.visibility = shown ? 'visible' : 'hidden';
      if (mesh) {
        mesh.group.visible = sample.opacity > 0.015;
        mesh.group.position.copy(pt);
        mesh.group.rotation.set(pitch, yaw, 0, 'YXZ');
        mesh.group.scale.setScalar((size * 0.5) / mesh.radius);
        mesh.alpha(sample.opacity);
      }
    }
    for (const fading of retiring) {
      fading.group.scale.multiplyScalar(1 - u);
      fading.alpha(0.34);
      if (fading.group.scale.x < 1) {
        fading.dispose();
        retiring.delete(fading);
      } else pending = true;
    }
    for (const [idx, link] of controls.graph.links.entries()) {
      const group = paths[idx];
      if (!group) continue;
      const source = samples.get(link.from.uid)!;
      const dest = samples.get(link.to.uid)!;
      const a = source.point,
        b = dest.point;
      const dirX = b.x - a.x,
        dirY = a.y - b.y;
      const length = Math.max(1, Math.hypot(dirX, dirY));
      const X = dirX / length,
        Y = dirY / length;
      const r0 = Math.min(length * 0.33, source.pose.size * source.scale * 0.45 * zoom);
      const r1 = Math.min(length * 0.33, dest.pose.size * dest.scale * 0.48 * zoom);
      const x0 = width / 2 + a.x + X * r0,
        y0 = height / 2 - a.y + Y * r0;
      const x1 = width / 2 + b.x - X * r1,
        y1 = height / 2 - b.y - Y * r1;
      const dy = y1 - y0,
        dx = x1 - x0;
      const vertical = Math.abs(dirY) > Math.abs(dirX) * 1.25;
      const offset = link.fork ? (link.lane === 'candidate' ? 12 : -12) : Math.min(10, length * 0.055);
      const c1 = x0 + (vertical ? 0.1 : 0.49) * dx - Y * offset,
        d1 = y0 + (vertical ? 0.49 : 0.1) * dy + X * offset;
      const c2 = x1 - (vertical ? 0.1 : 0.49) * dx - Y * offset,
        d2 = y1 - (vertical ? 0.49 : 0.1) * dy + X * offset;
      const path = 'M' + num(x0) + ' ' + num(y0) + ' C' + [c1, d1, c2, d2, x1, y1].map(num).join(' ');
      for (let k = 0; k < 3; k++) group.children[k].setAttribute('d', path);
      group.children[3].setAttribute(
        'transform',
        'translate(' +
          num(x1) +
          ' ' +
          num(y1) +
          ') rotate(' +
          num((Math.atan2(y1 - d2, x1 - c2) * 180) / Math.PI) +
          ')',
      );
      group.style.opacity = String(
        Math.min(source.opacity, dest.opacity, laneAlpha(link.lane, controls.mix)),
      );
    }
    const label = Math.round(zoom * 100) + '%';
    if (zoomLabel.textContent !== label) zoomLabel.textContent = label;
    host.dataset.zoom = zoom.toFixed(2);
    host.dataset.motion = pending ? 'moving' : 'idle';
    try {
      renderer?.render(scene, camera);
    } catch {
      fallback();
    }
    if (pending) request();
    else last = 0;
  }

  function request() {
    if (!disposed && !frame) frame = requestAnimationFrame(draw);
  }
  function arrange() {
    if (!controls || !width || !height) return;
    const w = Math.max(width - 32, width * 0.93),
      h = Math.max(120, height - 84);
    const portrait = controls.graph.columns > 3 && w < 505;
    host.dataset.portrait = String(portrait);
    const { graph } = controls;
    const rows = Math.max(1, ...graph.nodes.map((n) => n.count));
    const reserved = portrait ? rows : graph.columns;
    const cap = Math.max(54, Math.min(174, w / reserved - (portrait ? 62 : 7)));
    host.style.setProperty('--ol-pin-cap', cap + 'px');
    host.dataset.compact = String(cap < 114 || rows > 3);
    for (const sample of samples.values()) {
      if (portrait && sample.spot.count === 1)
        sample.label.style.setProperty('--ol-pin-cap', Math.min(172, w * 0.46) + 'px');
      else sample.label.style.removeProperty('--ol-pin-cap');
      const target = position(sample.spot, graph.columns, w, h);
      if (!sample.target.size) {
        const enter = sample.spot.lane === 'candidate' && !media.matches;
        sample.pose = { ...target, size: enter ? 1 : target.size, x: target.x + (enter ? 16 : 0) };
      }
      sample.target = target;
    }
    request();
  }
  function resize() {
    const oldWidth = width,
      oldHeight = height;
    width = host.clientWidth;
    height = host.clientHeight;
    if (oldWidth && oldHeight && width && height) {
      goal.x *= width / oldWidth;
      goal.y *= height / oldHeight;
    }
    if (!width || !height) return;
    camera.left = -width / 2;
    camera.right = width / 2;
    camera.top = height / 2;
    camera.bottom = -height / 2;
    camera.updateProjectionMatrix();
    renderer?.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2, 2200 / Math.max(width, height)));
    renderer?.setSize(width, height, false);
    arrange();
  }
  function update(next: PublicState) {
    const old = controls;
    controls = next;
    if (old?.graph !== next.graph) {
      const labels = host.querySelectorAll<HTMLElement>('.ol-spot');
      const created = new Map<string, Sample>();
      for (const [idx, spot] of next.graph.nodes.entries()) {
        const key = (spot.base ?? spot.candidate)!.smiles;
        const prev = samples.get(spot.uid);
        const zero = { x: 0, y: 0, z: 0, size: 0 };
        const entry =
          prev?.key === key
            ? prev
            : {
                key,
                pose: zero,
                target: zero,
                point: new T.Vector3(),
                scale: 1,
                opacity: laneAlpha(spot.lane, next.mix),
              };
        created.set(spot.uid, { ...entry, spot, label: labels[idx] });
      }
      for (const [uid, s] of samples) {
        if (s.mesh && s.mesh !== created.get(uid)?.mesh) retiring.add(s.mesh);
      }
      samples = created;
      paths = Array.from(host.querySelectorAll<SVGGElement>('.ol-arc'));
      if (old && old.graph.nodes[0]?.base !== next.graph.nodes[0]?.base) Object.assign(goal, home());
      arrange();
    }
    if (
      next.selected &&
      (old?.selected?.id !== next.selected.id || old?.selected?.side !== next.selected.side)
    ) {
      const current = [...samples.values()].find((s) => belongs(s.spot, next.selected));
      if (
        current &&
        (Math.abs(current.point.x) > width / 2 - current.pose.size * 0.48 ||
          Math.abs(current.point.y) > height / 2 - current.pose.size * 0.48)
      ) {
        const point = new T.Vector3(current.target.x, current.target.y, current.target.z).applyEuler(pivot);
        goal.x = -point.x * goal.zoom;
        goal.y = -point.y * goal.zoom;
      }
    }
    request();
  }

  function attach(uid: string, key: string, model: SpatialModel) {
    const sample = samples.get(uid);
    if (!sample || sample.key !== key || !renderer || sample.mesh) return;
    sample.mesh = specimen(model, sphere, cylinder);
    scene.add(sample.mesh.group);
    request();
  }
  function fallback() {
    renderer?.dispose();
    renderer = undefined;
    if (!disposed) onFailure();
  }
  function lost(e: Event) {
    e.preventDefault();
    fallback();
  }
  function zoomBy(factor: number, x = 0, y = 0) {
    const next = clamp(goal.zoom * factor, 0.54, 2.7),
      ratio = next / goal.zoom;
    goal.x = x + (goal.x - x) * ratio;
    goal.y = y + (goal.y - y) * ratio;
    goal.zoom = next;
    shrink.disabled = next <= 0.54;
    enlarge.disabled = next >= 2.7;
    request();
  }
  function reset() {
    Object.assign(goal, home());
    shrink.disabled = enlarge.disabled = false;
    request();
  }
  function focus(sample: Sample) {
    goal.x = goal.y = 0;
    goal.zoom = clamp(192 / sample.target.size, 1.08, 2.7);
    const p = new T.Vector3(sample.target.x, sample.target.y, sample.target.z).applyEuler(pivot);
    goal.x = -goal.zoom * p.x;
    goal.y = -goal.zoom * p.y;
    request();
  }
  function local(e: MouseEvent) {
    const box = host.getBoundingClientRect();
    return { x: e.clientX - box.left - width / 2, y: height / 2 - (e.clientY - box.top) };
  }
  function hit(p: Vector) {
    ray.setFromCamera(new T.Vector2((2 * p.x) / width, (2 * p.y) / height), camera);
    let found: Sample | undefined,
      distance = Infinity;
    for (const sample of samples.values()) {
      if (sample.opacity < 0.1 || !controls || laneAlpha(sample.spot.lane, controls.mix) < 0.1) continue;
      const d = Math.hypot(p.x - sample.point.x, p.y - sample.point.y);
      if (d > sample.pose.size * sample.scale * cameraNow.zoom * 0.58) continue;
      const atom = sample.mesh && ray.intersectObject(sample.mesh.atoms)[0];
      const score = atom ? atom.distance * 0.00001 : d;
      if (score < distance) {
        found = sample;
        distance = score;
      }
    }
    return found;
  }
  function choose(s: Sample) {
    if (!controls) return;
    const side = controls.graph.single ? 'base' : sourceFor(s.spot, controls.mix, controls.selected);
    controls.onSelect(side, s.spot[side]!.id);
  }
  let from: Vector | undefined,
    dragged = false,
    span = 0;
  function separation() {
    const [a, b] = [...pointers.values()];
    return a && b ? Math.max(5, Math.hypot(a.x - b.x, a.y - b.y)) : 0;
  }
  const controlsTarget = (event: MouseEvent) =>
    event.target instanceof Element && !!event.target.closest('.ol-controls');
  function start(e: PointerEvent) {
    if (controlsTarget(e) || e.button !== 0 || pointers.size >= 2) return;
    const p = local(e);
    pointers.set(e.pointerId, p);
    if (pointers.size === 1) {
      from = p;
      dragged = false;
    } else {
      span = separation();
      dragged = true;
    }
    // A drag may start on the molecule's label. Keep button clicks native
    // but send the same drag and pinch gestures through the projection.
    if (e.target instanceof Element && e.isTrusted) e.target.setPointerCapture(e.pointerId);
    canvas.style.cursor = 'grabbing';
  }
  function move(e: PointerEvent) {
    const p = local(e),
      prior = pointers.get(e.pointerId);
    if (!prior) {
      if (e.target === canvas) canvas.style.cursor = hit(p) ? 'pointer' : 'grab';
      return;
    }
    pointers.set(e.pointerId, p);
    if (pointers.size === 2) {
      const distance = separation();
      const [a, b] = [...pointers.values()];
      zoomBy(distance / span, (a.x + b.x) / 2, (a.y + b.y) / 2);
      span = distance;
      return;
    }
    if (from && Math.hypot(p.x - from.x, p.y - from.y) > 4) dragged = true;
    if (!dragged) return;

    const dx = p.x - prior.x,
      dy = p.y - prior.y;
    if (e.shiftKey || !renderer || (e.pointerType === 'touch' && goal.zoom > 1.12)) {
      goal.x = clamp(goal.x + dx, -width * goal.zoom, width * goal.zoom);
      goal.y = clamp(goal.y + dy, -height * goal.zoom, height * goal.zoom);
    } else {
      goal.yaw += dx * 0.011;
      goal.pitch -= dy * 0.011;
    }
    request();
  }
  function end(e: PointerEvent) {
    if (!pointers.delete(e.pointerId)) return;
    const p = local(e);
    if (
      e.target === canvas &&
      !pointers.size &&
      !dragged &&
      e.type === 'pointerup' &&
      from &&
      Math.hypot(p.x - from.x, p.y - from.y) < 5
    ) {
      const sample = hit(p);
      if (sample) choose(sample);
    }
    if (!pointers.size) {
      from = undefined;
      canvas.style.cursor = 'grab';
    }
  }
  function wheel(e: WheelEvent) {
    if (!e.deltaY || controlsTarget(e)) return;
    e.preventDefault();
    const p = local(e);
    zoomBy(
      Math.exp(
        -clamp(e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 100 : 1) * 0.0017, -0.24, 0.24),
      ),
      p.x,
      p.y,
    );
  }
  function suppressDrag(e: MouseEvent) {
    if (dragged && e.detail && !controlsTarget(e)) {
      e.preventDefault();
      e.stopPropagation();
    }
  }
  function close(e: MouseEvent) {
    if (controlsTarget(e) || dragged) return;
    const uid =
      e.target instanceof Element ? e.target.closest<HTMLElement>('.ol-pin')?.dataset.key : undefined;
    const sample = uid ? samples.get(uid) : hit(local(e));
    if (sample) focus(sample);
  }
  function command(name: string) {
    if (name === 'plus') zoomBy(1.2);
    else if (name === 'minus') zoomBy(1 / 1.2);
    else if (name === 'home') reset();
    else if (name === 'focus') {
      const current = [...samples.values()].find(
        (s) => s.opacity > 0.35 && belongs(s.spot, controls?.selected),
      );
      if (current) focus(current);
    } else if (name === 'left' || name === 'right') {
      goal.yaw += name === 'left' ? -0.38 : 0.38;
      request();
    } else if (name === 'up' || name === 'down') {
      goal.pitch += name === 'up' ? -0.38 : 0.38;
      request();
    }
  }
  const obs = new ResizeObserver(resize);
  obs.observe(host);
  resize();
  canvas.addEventListener('webglcontextlost', lost);
  host.addEventListener('pointerdown', start);
  host.addEventListener('pointermove', move);
  host.addEventListener('pointerup', end);
  host.addEventListener('pointercancel', end);
  host.addEventListener('lostpointercapture', end);
  host.addEventListener('wheel', wheel, { passive: false });
  host.addEventListener('dblclick', close);
  host.addEventListener('click', suppressDrag, true);
  return {
    update,
    attach,
    command,
    three: !!renderer,
    dispose() {
      disposed = true;
      obs.disconnect();
      cancelAnimationFrame(frame);
      canvas.removeEventListener('webglcontextlost', lost);
      host.removeEventListener('pointerdown', start);
      host.removeEventListener('pointermove', move);
      host.removeEventListener('pointerup', end);
      host.removeEventListener('pointercancel', end);
      host.removeEventListener('lostpointercapture', end);
      host.removeEventListener('wheel', wheel);
      host.removeEventListener('dblclick', close);
      host.removeEventListener('click', suppressDrag, true);
      for (const sample of samples.values()) sample.mesh?.dispose();
      for (const mesh of retiring) mesh.dispose();
      sphere.dispose();
      cylinder.dispose();
      renderer?.dispose();
    },
  };
}
