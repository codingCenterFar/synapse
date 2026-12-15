import * as T from 'three';
import { instruments, type Station } from './stations';

export interface SceneState {
  selected: string;
  exploded: boolean;
  closeup: boolean;
}
export type LabAngle = 'front' | 'top' | 'default' | 'left' | 'right' | 'in' | 'out';

export function createLab(
  canvas: HTMLCanvasElement,
  stations: Station[],
  links: [string, string][],
  select: (id: string) => void,
  failed: () => void,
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
  const columns = Math.min(3, stations.length),
    rows = Math.ceil(stations.length / columns);
  const pods = stations.map((s, i) => {
    const group = rig.make(s),
      row = Math.floor(i / columns);
    const rowSize = Math.min(columns, stations.length - row * columns);
    group.root.position.set(((i % columns) - (rowSize - 1) * 0.5) * 3.5, 0, (row - (rows - 1) / 2) * 4.15);
    group.root.rotation.y = (1 - (i % 3)) * 0.11;
    scene.add(group.root);
    return { ...group, id: s.id };
  });
  // These curves show explicit saved edges only, never an order inferred from the row.
  const routes = links.flatMap(([a, b]) => {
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
    const arrow = new T.Mesh(new T.ConeGeometry(0.094, 0.21, 16), new T.MeshBasicMaterial({ color: 0xd8fffa }));
    arrow.position.copy(path.getPointAt(0.68));
    arrow.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), path.getTangentAt(0.68));
    scene.add(tube, arrow);
    return [{ tube, arrow }];
  });
  const mq = matchMedia('(prefers-reduced-motion: reduce)');
  let width = 0,
    height = 0,
    frame = 0,
    last = 0,
    closed = false,
    hover = '',
    start = 0;
  const target = { yaw: 0.21, tilt: rows > 1 ? 0.69 : 0.392, zoom: 1, x: 0, z: 0, focus: 0, lift: 0 };
  const view = { ...target, yaw: mq.matches ? target.yaw : 0.54, zoom: mq.matches ? 1 : 0.86 };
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
        pods.flatMap((p) => [
          p.unit,
          ...p.root.children.filter((n) => n instanceof T.Mesh && !n.material.transparent),
        ]),
        true,
      )
      .find((hit) => hit.object instanceof T.Mesh)?.object.userData.station as string | undefined;
  };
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
    const range = 3.5 * columns,
      depth = rows * 4.15 - 1.8;
    const w = range * Math.abs(Math.cos(yaw)) + depth * Math.abs(Math.sin(yaw));
    const h =
      (range * Math.abs(Math.sin(yaw)) + depth * Math.abs(Math.cos(yaw))) * Math.sin(t) +
      (3.33 + view.lift * 0.98) * Math.cos(t);
    const overview = Math.max((w * 1.09) / camera.aspect, h * 1.09);
    const detail = Math.max(4.8 / camera.aspect, 5.26 + view.lift * 0.84);
    const dist =
      ((overview * (1 - view.focus) + detail * view.focus) / (2 * Math.tan(Math.PI * 0.075)) + 1.1) / view.zoom;
    const center = new T.Vector3(view.x, 1.48 + view.lift * 0.46, view.z);
    camera.position
      .set(Math.sin(yaw) * Math.cos(t) * dist, Math.sin(t) * dist, Math.cos(yaw) * Math.cos(t) * dist)
      .add(center);
    camera.lookAt(center);
    pods.forEach((p, i) => {
      const enter = mq.matches ? 1 : T.MathUtils.clamp((now - start - i * 75) / 565, 0, 1);
      if (enter < 1) motion = true;
      p.root.position.y = -0.4 * (1 - enter) ** 3;
      p.unit.position.y = 0.56 + 0.45 * view.lift + 0.52 * (1 - enter) ** 3;
      p.cap.position.y = 0.68 * view.lift + 0.36 * (1 - enter) ** 3;
      p.marker.visible = p.id === state.selected || p.id === hover;
      p.marker.scale.setScalar(p.id === hover ? 1.05 : 1);
    });
    renderer.render(scene, camera);
    if (motion) request();
  }
  const resize = () => {
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h || closed) return;
    width = w;
    height = h;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(2, Math.max(1.4, devicePixelRatio), Math.sqrt(3500000 / (width * height))));
    renderer.setSize(w, h, false);
    request();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  let drag: { x: number; y: number; yaw: number; tilt: number; id: number; moved: boolean } | undefined;
  canvas.onpointerdown = (e) => {
    if (e.button !== 0 || drag) return;
    canvas.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, y: e.clientY, yaw: view.yaw, tilt: view.tilt, id: e.pointerId, moved: false };
  };
  canvas.onpointermove = (e) => {
    if (drag) {
      if (drag.id !== e.pointerId) return;
      const dx = e.clientX - drag.x,
        dy = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < 4) return;
      drag.moved = true;
      view.yaw = target.yaw = drag.yaw - dx * 0.008;
      view.tilt = target.tilt = T.MathUtils.clamp(drag.tilt + dy * 0.006, 0.07, 1.49);
      request();
      return;
    }
    const id = pick(e) ?? '';
    if (id !== hover) {
      hover = id;
      canvas.style.cursor = id ? 'pointer' : 'grab';
      request();
    }
  };
  canvas.onpointerup = (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    if (!drag.moved) {
      const id = pick(e);
      if (id) select(id);
    }
    drag = undefined;
  };
  canvas.onpointerleave = () => {
    hover = '';
    request();
  };
  canvas.onlostpointercapture = () => {
    drag = undefined;
  };
  function angle(a: LabAngle) {
    if (a === 'left' || a === 'right') target.yaw += a === 'right' ? 0.49 : -0.49;
    if (a === 'in' || a === 'out')
      target.zoom = T.MathUtils.clamp(target.zoom * (a === 'in' ? 1.18 : 1 / 1.18), 0.7, 2.25);
    if (['default', 'front', 'top'].includes(a)) {
      const base = a === 'default' ? 0.21 : 0;
      target.yaw = Math.round((view.yaw - base) / (2 * Math.PI)) * Math.PI * 2 + base;
      target.tilt = a === 'front' ? 0.125 : a === 'top' ? 1.44 : rows > 1 ? 0.69 : 0.392;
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
      angle(key);
    }
  };
  canvas.onwheel = (e) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      angle(e.deltaY > 0 ? 'out' : 'in');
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
    update(next: SceneState) {
      state = next;
      fit();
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
        canvas.onpointerleave =
        canvas.onlostpointercapture =
        canvas.onkeydown =
        canvas.onwheel =
          null;
      floor.geometry.dispose();
      floor.material.dispose();
      routes.forEach(({ tube, arrow }) => {
        tube.geometry.dispose();
        tube.material.dispose();
        arrow.geometry.dispose();
        arrow.material.dispose();
      });
      rig.dispose();
      renderer.dispose();
      queueMicrotask(() => {
        if (!canvas.isConnected && !gl.isContextLost()) gl.getExtension('WEBGL_lose_context')?.loseContext();
      });
    },
  };
}
