import * as T from 'three';
import { instruments, type Station } from './stations';
import type { Anchor, Project } from './anchors';

export interface SceneState {
  selected: string;
  exploded: boolean;
  closeup: boolean;
  anchors?: readonly Anchor[];
}
export type LabAngle = 'front' | 'top' | 'default' | 'left' | 'right' | 'in' | 'out';
export type LabPose = { yaw: number; tilt: number; zoom: number };
export type LabInteraction = LabAngle | 'orbit' | 'pointer';

// Keep separate envelopes because the body and cap travel by different
// distances when the layers are split. Exclude decorative ground glow.
function envelope(group: T.Group, travel: number) {
  const box = new T.Box3();
  for (const child of group.children) {
    if (!(child instanceof T.Mesh) || (!travel && child.material.transparent)) continue;
    if (!child.geometry.boundingBox) child.geometry.computeBoundingBox();
    box.union(child.geometry.boundingBox.clone().applyMatrix4(child.matrixWorld));
  }
  return { box, travel };
}

// Different stations share materials. Only create private opacity variants
// while moving out of focus. Keep the original materials on the hero station.
function isolation(root: T.Group) {
  const variants = new Map<T.Material, T.Material>();
  const meshes: { mesh: T.Mesh | T.Sprite; original: T.Material; fade: T.Material }[] = [];
  let dimmed = false;
  return {
    apply(opacity: number) {
      if (!opacity || (opacity === 1 && !dimmed)) return;
      if (!meshes.length)
        root.traverse((obj) => {
          if (!(obj instanceof T.Mesh || obj instanceof T.Sprite) || Array.isArray(obj.material)) return;
          const original: T.Material = obj.material;
          let fade = variants.get(original);
          if (!fade) {
            fade = original.clone();
            fade.transparent = true;
            variants.set(original, fade);
          }
          meshes.push({ mesh: obj, original, fade });
        });
      if (opacity !== 1)
        variants.forEach((material, original) => {
          material.opacity = original.opacity * opacity;
        });
      if (dimmed !== (opacity !== 1)) {
        dimmed = opacity !== 1;
        for (const item of meshes) item.mesh.material = dimmed ? item.fade : item.original;
      }
    },
    dispose() {
      variants.forEach((copy) => copy.dispose());
    },
  };
}

export function createLab(
  canvas: HTMLCanvasElement,
  stations: Station[],
  links: [string, string][],
  select: (id: string) => void,
  failed: () => void,
  controls: {
    pose?: LabPose;
    manual?: (kind: LabInteraction) => void;
    project?: Project;
    hit?: (part: string) => void;
  } = {},
) {
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: true, powerPreference: 'low-power' });
  if (!gl) throw new Error('3D unavailable');
  const renderer = new T.WebGLRenderer({ canvas, context: gl, antialias: true, alpha: true });
  renderer.outputColorSpace = T.SRGBColorSpace;
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(27, 1, 0.05, 160);
  const rig = instruments();
  scene.add(new T.HemisphereLight(0xd9efff, 0x424371, 1.15));
  function flood(color: number, intensity: number, x: number, y: number, z: number) {
    const source = new T.DirectionalLight(color, intensity);
    source.position.set(x, y, z);
    scene.add(source);
  }
  flood(0xf3f8ff, 1.54, -4, 8, 6);
  flood(0x41cdff, 1.48, -5, 2, -4);
  flood(0xa999ff, 1.75, 4, 3, -3);
  const floor = new T.Mesh(
    new T.PlaneGeometry(100, 100),
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      vertexShader: `varying vec2 plane;
      void main(){plane=position.xy; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `varying vec2 plane;
      void main(){
        vec2 p=plane*1.1;
        vec2 lines=abs(fract(p-.5)-.5)/max(fwidth(p),vec2(.0001));
        float grid=1.-smoothstep(0.,1.,min(lines.x,lines.y));
        float crossPoint=1.-smoothstep(0.,1.4,length(lines));
        float falloff=1.-smoothstep(3.,14.,length(plane));
        gl_FragColor=vec4(.32,.66,.90,(.145*grid+.48*crossPoint)*falloff);
      }`,
    }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.035;
  scene.add(floor);
  const columns = stations.length === 4 ? 2 : Math.max(1, Math.min(3, stations.length)),
    rows = Math.ceil(stations.length / columns);
  // Wide, shallow workbenches have room for wider lanes. Recompute the
  // station bounds and the real edge geometry together when the pane resizes.
  const pods = stations.map((s, i) => {
    const group = rig.make(s),
      row = Math.floor(i / columns);
    const rowSize = Math.min(columns, stations.length - row * columns);
    group.root.position.set(((i % columns) - (rowSize - 1) * 0.5) * 3.5, 0, (row - (rows - 1) / 2) * 4.15);
    group.root.rotation.y = ((rowSize - 1) / 2 - (i % columns)) * 0.11;
    group.root.updateMatrixWorld(true);
    const bounds = [envelope(group.root, 0), envelope(group.unit, 0.45), envelope(group.cap, 1.13)];
    scene.add(group.root);
    return {
      ...group,
      id: s.id,
      bounds,
      lane: (i % columns) - (rowSize - 1) * 0.5,
      isolation: isolation(group.root),
      opacity: 1,
    };
  });
  // These curves show explicit saved edges only, never an order inferred from the row.
  const buildRoutes = () =>
    links.flatMap(([a, b]) => {
      const from = pods.find((p) => p.id === a),
        to = pods.find((p) => p.id === b);
      if (!from || !to || a === b) return [];
      const delta = to.root.position.clone().sub(from.root.position).normalize();
      const start = from.root.position.clone().addScaledVector(delta, 1.31);
      start.y = 0.31;
      const end = to.root.position.clone().addScaledVector(delta, -1.31);
      end.y = 0.31;
      const middle = start.clone().lerp(end, 0.5);
      middle.y = 0.48;
      const path = new T.CatmullRomCurve3([start, middle, end]);
      const tube = new T.Mesh(
        new T.TubeGeometry(path, 16, 0.028, 8, false),
        new T.MeshBasicMaterial({ color: 0x49cfd4 }),
      );
      const arrow = new T.Mesh(
        new T.ConeGeometry(0.094, 0.21, 16),
        new T.MeshBasicMaterial({ color: 0xd8fffa }),
      );
      arrow.position.copy(path.getPointAt(0.68));
      arrow.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), path.getTangentAt(0.68));
      scene.add(tube, arrow);
      return [{ tube, arrow, from, to }];
    });
  let routes = buildRoutes();
  let spacing = 3.5;
  function freeRoutes() {
    routes.forEach(({ tube, arrow }) => {
      scene.remove(tube, arrow);
      tube.geometry.dispose();
      tube.material.dispose();
      arrow.geometry.dispose();
      arrow.material.dispose();
    });
  }
  const mq = matchMedia('(prefers-reduced-motion: reduce)');
  let width = 0,
    height = 0,
    frame = 0,
    last = 0,
    closed = false,
    hover = '',
    start = 0;
  const defaultTilt = rows > 1 ? 0.724 : 0.392;
  const target = { yaw: 0.21, tilt: defaultTilt, zoom: 1, ...controls.pose, x: 0, z: 0, focus: 0, lift: 0 };
  const animateEntry = !mq.matches && !controls.pose;
  const view = { ...target, yaw: animateEntry ? 0.54 : target.yaw, zoom: animateEntry ? 0.86 : target.zoom };
  let state: SceneState = { selected: '', exploded: false, closeup: false };
  const smoothKeys = Object.keys(target) as (keyof typeof target)[];
  const pointer = new T.Vector2(),
    ray = new T.Raycaster();
  const pick = (event: PointerEvent) => {
    const b = canvas.getBoundingClientRect();
    pointer.set(((event.clientX - b.left) / b.width) * 2 - 1, 1 - ((event.clientY - b.top) / b.height) * 2);
    ray.setFromCamera(pointer, camera);
    return ray
      .intersectObjects(
        pods
          .filter((p) => p.root.visible && p.opacity > 0.8)
          .flatMap((p) => [
            p.unit,
            ...p.root.children.filter((n) => n instanceof T.Mesh && !n.material.transparent),
          ]),
        true,
      )
      .find((hit) => hit.object instanceof T.Mesh);
  };
  const anchorPosition = new T.Vector3();
  function worldPoint(pod: (typeof pods)[number], anchor: Anchor) {
    return anchorPosition.fromArray(anchor.at).applyMatrix4((anchor.cap ? pod.cap : pod.unit).matrixWorld);
  }
  function hitPart(id: string, hit: T.Intersection) {
    if (!controls.hit || id !== state.selected || !state.anchors?.length) return false;
    const pod = pods.find((p) => p.id === id);
    if (!pod) return false;
    // The number plate, deck and their edge glow are navigation, not parts.
    const layer = hit.object.parent;
    if (layer !== pod.cap && layer !== pod.unit) return false;
    let nearest = 1.12,
      label = '';
    for (const anchor of state.anchors) {
      if (anchor.part === '操作参数' || (anchor.cap ? pod.cap : pod.unit) !== layer) continue;
      const delta = worldPoint(pod, anchor).distanceTo(hit.point);
      if (delta < nearest) {
        nearest = delta;
        label = anchor.part;
      }
    }
    if (!label) return false;
    controls.hit(label);
    return true;
  }
  const request = () => {
    if (!frame && !closed) frame = requestAnimationFrame(draw);
  };
  const fit = () => {
    const focused = state.closeup && pods.find((p) => p.id === state.selected);
    target.focus = focused ? 1 : 0;
    target.x = focused ? focused.root.position.x : 0;
    target.z = focused ? focused.root.position.z : 0;
    target.lift = state.exploded ? 1 : 0;
    request();
  };
  // Solve for the camera distance required by all eight corners of each
  // layer in perspective. This also works for a lone station on the last page.
  const tanFov = Math.tan(T.MathUtils.degToRad(camera.fov / 2));
  const center = new T.Vector3();
  const maxHeight = Math.max(2, ...pods.flatMap((p) => p.bounds.map((b) => b.box.max.y)));
  let selectedAt = -Infinity;
  function draw(now: number) {
    frame = 0;
    if (closed || !width || !height || document.hidden) return;
    if (!start) start = now;
    const ease = mq.matches ? 1 : 1 - Math.exp(-Math.min(55, last ? now - last : 17) / 102);
    last = now;
    let motion = false;
    for (const key of smoothKeys) {
      const diff = target[key] - view[key];
      if (Math.abs(diff) < 0.001 || mq.matches) view[key] = target[key];
      else {
        view[key] += diff * ease;
        motion = true;
      }
    }
    const t = view.tilt,
      yaw = view.yaw;
    const cy = Math.cos(yaw),
      sy = Math.sin(yaw),
      ct = Math.cos(t),
      st = Math.sin(t);
    const midpoint = (maxHeight + 1.13 * view.lift) * 0.5;
    const margin = (1.09 - 0.046 * view.focus) / tanFov;
    let overview = 1,
      detail = 1;
    for (const pod of pods) {
      const selected = pod.id === state.selected;
      for (const { box, travel } of pod.bounds) {
        const offset = travel * view.lift - midpoint;
        for (let i = 0; i < 8; i++) {
          const x = i & 1 ? box.max.x : box.min.x,
            y = (i & 2 ? box.max.y : box.min.y) + offset,
            z = i & 4 ? box.max.z : box.min.z;
          const horizontal = x * cy - z * sy,
            depth = x * sy + z * cy;
          const distance =
            depth * ct +
            y * st +
            margin * Math.max(Math.abs(horizontal) / camera.aspect, Math.abs(y * ct - depth * st));
          overview = Math.max(overview, distance);
          if (selected) {
            const dx = x - pod.root.position.x,
              dz = z - pod.root.position.z;
            const along = dx * sy + dz * cy;
            detail = Math.max(
              detail,
              along * ct +
                y * st +
                margin * Math.max(Math.abs(dx * cy - dz * sy) / camera.aspect, Math.abs(y * ct - along * st)),
            );
          }
        }
      }
    }
    const dist = T.MathUtils.lerp(overview, detail, view.focus) / view.zoom;
    center.set(view.x, midpoint, view.z);
    if (dist + 16 > camera.far) {
      camera.far = dist + 32;
      camera.updateProjectionMatrix();
    }
    camera.position
      .set(Math.sin(yaw) * Math.cos(t) * dist, Math.sin(t) * dist, Math.cos(yaw) * Math.cos(t) * dist)
      .add(center);
    camera.lookAt(center);
    const settling = mq.matches ? 1 : T.MathUtils.clamp((now - selectedAt) / 460, 0, 1);
    if (settling < 1) motion = true;
    const detailReady = view.focus > 0.85 && Math.hypot(view.x - target.x, view.z - target.z) < 0.65;
    pods.forEach((p, i) => {
      const enter = !animateEntry ? 1 : T.MathUtils.clamp((now - start - i * 75) / 565, 0, 1);
      if (enter < 1) motion = true;
      p.root.position.y = -0.4 * (1 - enter) ** 3;
      p.unit.position.y = 0.56 + 0.45 * view.lift + 0.52 * (1 - enter) ** 3;
      p.cap.position.y = 0.68 * view.lift + 0.36 * (1 - enter) ** 3;
      // Clear a foreground obstruction when focusing a station in the rear row.
      const dx = p.root.position.x - view.x,
        dz = p.root.position.z - view.z;
      const front = dx * sy + dz * cy;
      const opacity = state.closeup && state.anchors?.length && p.id !== state.selected ? 0 : 1;
      if (opacity !== p.opacity) {
        const remaining = opacity - p.opacity;
        if (mq.matches || Math.abs(remaining) < 0.02 || (!animateEntry && start === now)) p.opacity = opacity;
        else {
          p.opacity += remaining * ease;
          motion = true;
        }
        p.isolation.apply(p.opacity);
      }
      p.root.visible =
        p.opacity > 0 &&
        !(
          detailReady &&
          p.id !== state.selected &&
          front > 1 &&
          front * st < 4.25 &&
          Math.abs(dx * cy - dz * sy) < 2.37
        );
      p.marker.visible = p.id === state.selected || p.id === hover;
      const arrival = p.id === state.selected ? 1 - settling : 0;
      p.marker.scale.setScalar((p.id === hover ? 1.05 : 1) - 0.14 * arrival * arrival);
      p.marker.rotation.y = 0.72 * arrival * arrival;
    });
    for (const { tube, arrow, from, to } of routes)
      tube.visible = arrow.visible =
        from.root.visible && to.root.visible && Math.min(from.opacity, to.opacity) > 0.72;
    renderer.render(scene, camera);
    if (state.closeup && state.anchors?.length && controls.project) {
      const pod = pods.find((p) => p.id === state.selected);
      if (pod)
        controls.project(
          state.anchors.map((anchor) => {
            const p = worldPoint(pod, anchor).project(camera);
            return {
              x: ((p.x + 1) * width) / 2,
              y: ((1 - p.y) * height) / 2,
              visible: pod.root.visible && Math.abs(p.z) < 1 && Math.abs(p.x) < 1 && Math.abs(p.y) < 1,
            };
          }),
          width,
          height,
          !motion,
        );
    }
    if (motion) request();
  }
  const resize = () => {
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h || closed) return;
    width = w;
    height = h;
    camera.aspect = w / h;
    const next =
      3.5 + Math.round(T.MathUtils.clamp((camera.aspect - 1.45) * (rows > 1 ? 2.9 : 0.9), 0, 2.6) * 4) / 4;
    if (next !== spacing && columns > 1) {
      for (const pod of pods) {
        const offset = new T.Vector3(pod.lane * (next - spacing), 0, 0);
        pod.root.position.add(offset);
        for (const { box } of pod.bounds) box.translate(offset);
      }
      spacing = next;
      freeRoutes();
      routes = buildRoutes();
      fit();
    }
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(
      Math.min(2, Math.max(1.4, devicePixelRatio), Math.sqrt(3500000 / (width * height))),
    );
    renderer.setSize(w, h, false);
    request();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  const touches = new Map<number, T.Vector2>();
  let drag: { x: number; y: number; yaw: number; tilt: number; moved: boolean } | undefined;
  let pinch: { span: number; zoom: number } | undefined;
  const armDrag = (point: T.Vector2, moved = false) => ({
    x: point.x,
    y: point.y,
    yaw: view.yaw,
    tilt: view.tilt,
    moved,
  });
  function zoom(factor: number) {
    target.zoom = T.MathUtils.clamp(factor, 0.68, 2.45);
    request();
  }
  canvas.onpointerdown = (e) => {
    if (e.button !== 0 || touches.size >= 2 || touches.has(e.pointerId)) return;
    controls.manual?.('pointer');
    canvas.focus({ preventScroll: true });
    canvas.setPointerCapture(e.pointerId);
    const point = new T.Vector2(e.clientX, e.clientY);
    touches.set(e.pointerId, point);
    if (touches.size === 1) drag = armDrag(point);
    else {
      drag = undefined;
      const [a, b] = [...touches.values()];
      pinch = { span: Math.max(a.distanceTo(b), 1), zoom: view.zoom };
    }
  };
  canvas.onpointermove = (e) => {
    const point = touches.get(e.pointerId);
    if (touches.size && !point) return;
    point?.set(e.clientX, e.clientY);
    if (pinch) {
      const [a, b] = [...touches.values()];
      zoom((pinch.zoom * a.distanceTo(b)) / pinch.span);
      view.zoom = target.zoom;
      return;
    }
    if (drag) {
      const dx = e.clientX - drag.x,
        dy = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < 4) return;
      if (!drag.moved) controls.manual?.('orbit');
      drag.moved = true;
      view.yaw = target.yaw = drag.yaw - dx * 0.008;
      view.tilt = target.tilt = T.MathUtils.clamp(drag.tilt + dy * 0.006, 0.07, 1.49);
      request();
      return;
    }
    if (e.pointerType === 'touch') return;
    const id = pick(e)?.object.userData.station ?? '';
    if (id !== hover) {
      hover = id;
      canvas.style.cursor = id ? 'pointer' : 'grab';
      request();
    }
  };
  function release(event: PointerEvent) {
    if (!touches.delete(event.pointerId)) return;
    const click = event.type === 'pointerup' && !pinch && drag && !drag.moved;
    pinch = undefined;
    // A finger remaining after pinch/cancellation may orbit, never tap through.
    drag = touches.size ? armDrag([...touches.values()][0], true) : undefined;
    if (click) {
      const hit = pick(event);
      const id = hit?.object.userData.station;
      if (hit && id && !hitPart(id, hit)) select(id);
    }
  }
  canvas.onpointerup = canvas.onpointercancel = canvas.onlostpointercapture = release;
  canvas.onpointerleave = () => {
    hover = '';
    request();
  };
  function angle(a: LabAngle) {
    if (a === 'left' || a === 'right') target.yaw += a === 'right' ? 0.49 : -0.49;
    if (a === 'in' || a === 'out') zoom(target.zoom * (a === 'in' ? 1.18 : 1 / 1.18));
    if (['default', 'front', 'top'].includes(a)) {
      const base = a === 'default' ? 0.21 : 0;
      target.yaw = Math.round((view.yaw - base) / (2 * Math.PI)) * Math.PI * 2 + base;
      target.tilt = a === 'front' ? 0.125 : a === 'top' ? 1.44 : defaultTilt;
      target.zoom = 1;
    }
    request();
  }
  canvas.onkeydown = (e) => {
    const key = (
      {
        ArrowLeft: 'left',
        ArrowRight: 'right',
        ArrowUp: 'top',
        ArrowDown: 'front',
        Home: 'default',
        '+': 'in',
        '-': 'out',
      } as Record<string, LabAngle>
    )[e.key];
    if (key) {
      e.preventDefault();
      e.stopPropagation();
      controls.manual?.(key);
      angle(key);
    }
  };
  canvas.onwheel = (e) => {
    if (e.deltaY) {
      e.preventDefault();
      controls.manual?.(e.deltaY > 0 ? 'out' : 'in');
      const pixels = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? height : 1);
      zoom(target.zoom * Math.exp(T.MathUtils.clamp(-pixels * (e.ctrlKey ? 0.009 : 0.0019), -0.23, 0.23)));
    }
  };
  const lost = (e: Event) => {
    e.preventDefault();
    failed();
  };
  canvas.addEventListener('webglcontextlost', lost);
  document.addEventListener('visibilitychange', request);
  mq.addEventListener('change', request);
  resize();
  return {
    angle,
    pose(): LabPose {
      return { yaw: target.yaw, tilt: target.tilt, zoom: target.zoom };
    },
    update(next: SceneState) {
      if (next.selected !== state.selected) selectedAt = performance.now();
      state = next;
      fit();
      if (!last && controls.pose) Object.assign(view, target);
    },
    dispose() {
      closed = true;
      cancelAnimationFrame(frame);
      ro.disconnect();
      document.removeEventListener('visibilitychange', request);
      mq.removeEventListener('change', request);
      canvas.removeEventListener('webglcontextlost', lost);
      canvas.onpointerdown =
        canvas.onpointermove =
        canvas.onpointerup =
        canvas.onpointercancel =
        canvas.onpointerleave =
        canvas.onlostpointercapture =
        canvas.onkeydown =
        canvas.onwheel =
          null;
      floor.geometry.dispose();
      floor.material.dispose();
      freeRoutes();
      pods.forEach((p) => p.isolation.dispose());
      rig.dispose();
      renderer.dispose();
      touches.clear();
      queueMicrotask(() => {
        if (!canvas.isConnected && !gl.isContextLost()) gl.getExtension('WEBGL_lose_context')?.loseContext();
      });
    },
  };
}
