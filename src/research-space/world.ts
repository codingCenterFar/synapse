import * as T from 'three';
import { LensGate, pixels, type Aim, type Direction, type Destination, type Gate } from './wheel';
import {
  angleTo,
  boundedZoom,
  ease,
  fly,
  homePan,
  poseKeys,
  wheelFactor,
  type Passage,
  type ViewPose,
} from './optics';
import { measurementPlane } from './stage';
import { atomName, separation } from '../spatial/model';
import { aperture } from './aperture';
import { opticalInsert } from './plinth';
import { makeEnvelope } from './envelope';
import { createInstruments } from './instruments';
import { film } from './film';
import { moleculeKit } from './molecules';
import { placement, type Exhibit, type Specimen } from './layout';
import type { SpatialModel } from '../spatial/model';

export type CameraIntent = 'home' | 'top' | 'closer' | 'farther' | 'spin' | 'reset';
type EngineEvents = {
  choose: (id: string, enter: boolean, atom?: number) => void;
  gate: (info?: Gate) => void;
  destination: (direction: Direction, hit?: Aim) => Destination | undefined;
  optics: (zoom: number, motion: 'in' | 'out' | 'idle', progress: number) => void;
  pin: (id: string, x: number, y: number, alpha: number) => void;
  label: (index: number, text: string, x: number, y: number) => void;
  inspect: (index: number, name: string) => void;
  probe: (text: string, x: number, y: number) => void;
  spinning: (on: boolean) => void;
  fail: () => void;
};
type Body = {
  key: string;
  item: Specimen;
  root: T.Group;
  model?: SpatialModel;
  atoms?: T.Mesh[];
  split?: (n: number) => void;
  anchors?: { name: string; object: T.Object3D }[];
  born?: number;
  shell?: ReturnType<typeof makeEnvelope>;
  newly?: boolean;
  start: T.Vector3;
  end: T.Vector3;
  s0: number;
  s1: number;
  gone: boolean;
};
export function openWorld(canvas: HTMLCanvasElement, events: EngineEvents) {
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    antialias: true,
    powerPreference: 'high-performance',
  });
  if (!gl) throw Error('WebGL 2 unavailable');
  const renderer = new T.WebGLRenderer({ canvas, context: gl, alpha: true, antialias: true });
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  const scene = new T.Scene(),
    cam = new T.PerspectiveCamera(25, 1, 0.045, 460);
  const rig = createInstruments(renderer, scene);
  const chemistry = moleculeKit();
  const shots = film(renderer, scene, rig);
  const assets: T.Material[] = [],
    geometry: T.BufferGeometry[] = [];
  function material<M extends T.Material>(obj: M) {
    assets.push(obj);
    return obj;
  }
  function geo<G extends T.BufferGeometry>(obj: G) {
    geometry.push(obj);
    return obj;
  }
  const shadow = new T.Mesh(
    geo(new T.PlaneGeometry(130, 130)),
    material(new T.ShadowMaterial({ opacity: 0.165, transparent: true, color: 0x113e60, depthWrite: false })),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.receiveShadow = true;
  shadow.position.y = -0.015;
  scene.add(shadow);
  const floor = measurementPlane(scene);
  const objective = aperture(scene);
  const ringGeo = geo(new T.TorusGeometry(1.66, 0.021, 8, 120));
  const accent = material(new T.MeshBasicMaterial({ color: 0x087ed7 }));
  const teal = material(new T.MeshBasicMaterial({ color: 0x0cb69f }));
  const ring = new T.Mesh(ringGeo, accent);
  ring.rotation.x = Math.PI / 2;
  scene.add(ring);
  const hoverRing = new T.Mesh(ringGeo, teal);
  hoverRing.rotation.x = Math.PI / 2;
  scene.add(hoverRing);
  const atomCircle = new T.Mesh(ringGeo, teal);
  scene.add(atomCircle);
  const metal = material(
    new T.MeshStandardMaterial({ color: 0xb9ccd9, envMapIntensity: 4.7, roughness: 0.26, metalness: 0.84 }),
  );
  const inset = material(
    new T.MeshStandardMaterial({ color: 0xedf7fc, envMapIntensity: 1.6, roughness: 0.29, metalness: 0.25 }),
  );
  const cobalt = material(
    new T.MeshStandardMaterial({ color: 0x34536a, roughness: 0.32, metalness: 0.74, envMapIntensity: 3.9 }),
  );
  const base = geo(new T.CylinderGeometry(1.54, 1.58, 0.06, 96));
  const turntable = geo(new T.CylinderGeometry(1.43, 1.51, 0.045, 96));
  const ruler = geo(new T.BufferGeometry());
  const marks: number[] = [];
  for (let i = 0; i < 96; i++) {
    const t = (i * Math.PI) / 48;
    for (const r of [i % 8 === 0 ? 1.29 : 1.37, 1.408]) marks.push(Math.sin(t) * r, 0.219, Math.cos(t) * r);
  }
  ruler.setAttribute('position', new T.Float32BufferAttribute(marks, 3));
  const ticks = material(new T.LineBasicMaterial({ color: 0x5e8ba5, transparent: true, opacity: 0.75 }));
  const rim = geo(new T.TorusGeometry(1.514, 0.017, 8, 112));
  const inner = geo(new T.TorusGeometry(1.2, 0.005, 6, 96));
  const lens = geo(new T.CircleGeometry(1.18, 112));
  const glass = material(opticalInsert());
  const bead = geo(new T.SphereGeometry(0.072, 12, 9));
  const deck = geo(new T.CylinderGeometry(1.64, 1.68, 0.115, 88));
  const cone = geo(new T.ConeGeometry(0.105, 0.29, 16));
  const rail = material(new T.MeshBasicMaterial({ color: 0x77919f }));
  const pointer = new T.Vector2(),
    ray = new T.Raycaster();
  const mq = matchMedia('(prefers-reduced-motion: reduce)');
  const bodies = new Map<string, Body>();
  const models = new Map<string, SpatialModel>();
  type Connector = {
    pipe: T.Mesh<T.TubeGeometry, T.MeshBasicMaterial>;
    end: T.Mesh;
    pulse?: T.Mesh;
    arc: T.CubicBezierCurve3;
  };
  let lines: Connector[] = [];
  let current: Exhibit | undefined,
    width = 0,
    height = 0,
    frame = 0,
    disposed = false;
  let progress = 0,
    animateAt = 0,
    previous = 0,
    spinning = false,
    hover = '';
  let hoverAtom: number | undefined;
  let hoverPart: string | undefined;
  let flowAt = 0;
  const v = new T.Vector3(),
    center = new T.Vector3();
  const goal: ViewPose = {
    yaw: 0.1,
    pitch: 0.47,
    x: 0,
    y: 1.6,
    z: 0,
    distance: 35,
    ...homePan,
    detail: 0,
    envelope: 0,
    grid: 0,
    split: 0,
  };
  const eye = { ...goal, distance: 46, pitch: 0.73 };
  let closeup: ViewPose | undefined;
  type Frame = { pose: ViewPose; closeup?: ViewPose; part?: ViewPose; aspect: number };
  const snapshot = (): Frame => ({ pose: { ...goal }, closeup, part: partPose, aspect: width / stageHeight });
  let returning: Frame | undefined;
  let passage: Passage | undefined;
  let pendingFit = false;
  const gate = new LensGate<{ frame: Frame; direction: Direction; hit?: Aim; label: string }>();
  const surface = canvas.parentElement!;
  let feedbackFrame = 0,
    expireTimer = 0,
    showing = false;
  let origin: Frame | undefined, focusOrigin: ViewPose | undefined;
  let lastPick = '',
    lastTime = 0,
    lastX = 0,
    lastY = 0;
  let duration = 520;
  let partPose: ViewPose | undefined;
  const from = new T.Vector3(),
    to = new T.Vector3();
  let stageHeight = 0;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  const request = () => {
    if (!frame && !disposed) frame = requestAnimationFrame(draw);
  };
  const rotate = (on: boolean) => {
    if (spinning !== on) {
      spinning = on;
      events.spinning(on);
    }
    request();
  };
  function resetLines() {
    for (const obj of lines) {
      scene.remove(obj.pipe, obj.end);
      if (obj.pulse) scene.remove(obj.pulse);
      obj.pipe.geometry.dispose();
    }
    lines = [];
  }
  function connect(ex: Exhibit) {
    flowAt = performance.now() + (passage ? duration * 0.85 : 350);
    resetLines();
    const visible = Array.from(bodies.values()).filter((b) => !b.gone);
    const index = new Map(visible.map((b) => [b.item.id, b]));
    for (const link of ex.wires) {
      const a = index.get(link.source),
        b = index.get(link.target);
      if (!a || !b || a === b) continue;
      const dir = b.end.clone().sub(a.end).normalize();
      const from = a.end.clone().addScaledVector(dir, 1.68 * a.s1),
        to = b.end.clone().addScaledVector(dir, -1.75 * b.s1);
      const dx = Math.abs(from.x - to.x);
      from.y = to.y = 0.07;
      const arc = new T.CubicBezierCurve3(
        from,
        from.clone().add(new T.Vector3(dx * 0.46, 0.035, 0)),
        to.clone().sub(new T.Vector3(dx * 0.46, -0.035, 0)),
        to,
      );
      const active = ex.selected === link.source || ex.selected === link.target;
      const ink = active ? accent : rail;
      const pipe = new T.Mesh(new T.TubeGeometry(arc, 36, active ? 0.035 : 0.024, 6, false), ink);
      const end = new T.Mesh(cone, ink);
      end.position.copy(arc.getPointAt(0.9));
      end.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), arc.getTangentAt(0.9));
      const pulse = active && !mq.matches ? new T.Mesh(bead, teal) : undefined;
      if (pulse) scene.add(pulse);
      scene.add(pipe, end);
      lines.push({ pipe, end, pulse, arc });
    }
  }
  const shapeKey = (it: Specimen) => JSON.stringify([it.identity, it.smiles, it.code, it.platform]);
  function molecular(body: Body, model: SpatialModel) {
    if (body.atoms) body.root.remove(body.atoms[0].parent!);
    const { root, atoms } = chemistry.make(model);
    root.position.y = 2.34;
    body.born = passage ? undefined : performance.now();
    renderer.shadowMap.needsUpdate = true;
    root.rotation.x = -0.21;
    body.root.add(root);
    body.atoms = atoms;
    body.model = model;
  }
  function make(item: Specimen) {
    const root = new T.Group();
    const body: Body = {
      root,
      key: shapeKey(item),
      item,
      start: new T.Vector3(),
      end: new T.Vector3(),
      s0: 0,
      s1: 1,
      gone: false,
    };
    if (item.smiles) {
      const pad = new T.Mesh(deck, metal);
      pad.position.y = 0.112;
      pad.receiveShadow = true;
      pad.castShadow = true;
      const foot = new T.Mesh(base, cobalt);
      foot.position.y = 0.035;
      const table = new T.Mesh(turntable, inset);
      table.receiveShadow = true;
      table.position.y = 0.194;
      const outer = new T.Mesh(rim, cobalt);
      outer.position.y = 0.175;
      outer.rotation.x = Math.PI / 2;
      const gauge = new T.Mesh(inner, metal);
      gauge.position.y = 0.22;
      gauge.rotation.x = Math.PI / 2;
      const insert = new T.Mesh(lens, glass);
      insert.rotation.x = -Math.PI / 2;
      insert.position.y = 0.219;
      insert.userData.noPick = true;
      root.add(insert, foot, pad, table, outer, gauge, new T.LineSegments(ruler, ticks));
      const mol = models.get(item.smiles);
      if (mol) molecular(body, mol);
    } else {
      const equipment = rig.make(item.code || '', item.platform ?? 0);
      root.add(equipment.root);
      body.split = equipment.split;
      body.anchors = equipment.anchors;
    }
    scene.add(root);
    bodies.set(body.key, body);
    return body;
  }
  function arrange(ex: Exhibit, changed: boolean, back: boolean, reset = false) {
    const aspect = width / Math.max(stageHeight, 1),
      pos = placement(ex, aspect);
    let maxX = 0,
      maxZ = 0,
      top = 0;
    const oldFocus = current?.items.find((it) => it.id === current?.selected);
    const nextFocus = ex.items.find((it) => it.id === ex.selected);
    // When entering an unselected object, it leads the flight but the previous
    // selection must still be restored. Trace the shared object in both directions.
    const shared = back && oldFocus && ex.items.find((it) => shapeKey(it) === shapeKey(oldFocus));
    const tracked = shared || nextFocus;
    const source = (tracked && bodies.get(shapeKey(tracked))) || (oldFocus && bodies.get(shapeKey(oldFocus)));
    const start = source?.root.position.clone() ?? new T.Vector3();
    const traveling =
      current &&
      (current.level !== ex.level || current.focus !== ex.focus || (ex.focus && ex.atom !== current.atom));
    from.copy(start);
    to.copy(start);
    if (tracked && pos.has(tracked.id)) {
      const point = pos.get(tracked.id)!;
      to.set(point.x, 0, point.z);
    }
    bodies.forEach((b) => {
      b.gone = true;
      b.newly = false;
      b.start.copy(b.root.position);
      b.s0 = b.root.scale.x;
      b.s1 = 0;
    });
    for (const item of ex.items) {
      const destination = pos.get(item.id)!;
      const k = shapeKey(item);
      let b = bodies.get(k);
      if (!b) {
        b = make(item);
        b.newly = true;
        b.start.set(destination.x, -0.14, destination.z - 1.1);
        if (traveling) b.start.copy(start);
        b.root.position.copy(b.start);
        b.root.scale.setScalar(0.001);
      }
      b.item = item;
      b.gone = false;
      b.end.set(destination.x, 0, destination.z);
      b.s1 = destination.scale;
      maxX = Math.max(maxX, Math.abs(destination.x) + 1.91 * destination.scale);
      maxZ = Math.max(maxZ, Math.abs(destination.z) + 1.63 * destination.scale);
      top = Math.max(top, (item.smiles ? 4.15 : 4.5) * destination.scale);
    }
    const single = ex.items.length === 1,
      close = ex.level === 'equipment' || ex.level === 'evidence' || ex.level === 'molecule';
    const pitch = close ? 0.21 : single ? 0.29 : maxZ >= 4 ? 0.755 : 0.385;
    const yaw = close ? 0.23 : single ? 0.19 : 0.095;
    const hh = top * Math.cos(pitch) + (maxZ * 2 + maxX * 0.19) * Math.sin(pitch);
    const fitH = Math.max(4.4, hh, (maxX * 2 + maxZ * 0.21) / Math.max(0.3, aspect));
    const object = ex.items.find((i) => i.id === ex.selected);
    const point = object && pos.get(object.id);
    if (ex.focus && current && !current.focus && !changed) closeup = focusOrigin ?? { ...goal };
    focusOrigin = undefined;
    if (changed || reset) {
      const rotation =
        traveling && source && !source.gone && !reset && single
          ? eye.yaw + (ex.level === 'evidence' ? -0.44 : 0.165)
          : angleTo(eye.yaw, yaw);
      Object.assign(goal, { yaw: rotation, pitch, ...homePan });
    }
    const tan = Math.tan((cam.fov * Math.PI) / 360);
    Object.assign(goal, {
      distance: (fitH * (single ? 1.07 : 1.12)) / (2 * tan) + maxZ * 0.74,
      x: 0,
      y: top * (close ? 0.475 : 0.45),
      z: 0,
      split: ex.split ? 1 : 0,
      detail: ex.level === 'molecule' ? 1 : 0,
      envelope: ex.level === 'molecule' && ex.envelope ? 1 : 0,
    });
    if (ex.level === 'overview' && ex.items.length === 3 && aspect > 1.6) goal.distance *= 0.9;
    if (ex.level === 'molecule' && single && !ex.focus)
      Object.assign(goal, {
        distance: Math.min(goal.distance, Math.max(11.32, 11.7 / Math.max(0.3, aspect))),
        y: 2.19,
      });
    if (ex.level === 'evidence' && single) {
      goal.distance *= 0.83;
      goal.pitch = 0.34;
    }
    const atom = object && ex.atom !== undefined ? bodies.get(shapeKey(object))?.atoms?.[ex.atom] : undefined;
    if (ex.focus && point)
      Object.assign(goal, {
        x: point.x,
        z: point.z,
        y: atom
          ? 2.34 + (atom.position.y * Math.cos(0.24) + atom.position.z * Math.sin(0.24)) * 1.16
          : 2.19 * point.scale,
        ...(atom
          ? {
              x: atom.position.x * 1.16,
              z: (atom.position.z * Math.cos(0.24) - atom.position.y * Math.sin(0.24)) * 1.16,
            }
          : {}),
        distance: (atom ? 5.4 : single ? 8.9 : 13.2) * point.scale,
        pitch: 0.29,
        ...homePan,
      });
    if (traveling && !back && single && !ex.focus && source && !source.gone && !current?.focus && !partPose) {
      // A zoomed-in subject should not get smaller when it becomes a detail.
      const molecularScale = (1.02 + eye.detail * 0.14) / (1.02 + goal.detail * 0.14);
      const apparent = (goal.distance * source.s0 * eye.zoom * molecularScale) / eye.distance;
      goal.zoom = boundedZoom(
        T.MathUtils.clamp(apparent, 1, ex.level === 'molecule' ? 1.23 : 1.48),
        goal.distance,
      );
    }
    if (back && returning) {
      const distance = goal.distance;
      Object.assign(goal, returning.pose, {
        split: ex.split ? 1 : 0,
        envelope: ex.level === 'molecule' && ex.envelope ? 1 : 0,
      });
      if (Math.abs(returning.aspect - aspect) > 0.25 && !ex.focus && !returning.part)
        goal.distance = distance;
      closeup = returning.closeup;
    } else if (current?.focus && !ex.focus && !changed && closeup) {
      Object.assign(goal, closeup, { split: goal.split, envelope: goal.envelope });
      closeup = undefined;
    } else if (changed) closeup = undefined;
    const reverse =
      back ||
      (!!current?.focus && !ex.focus && !changed) ||
      (ex.level === 'overview' && !!current && current.level !== 'overview');
    const reveal = reverse
      ? ex.items.length <= 1 && (current?.items.length ?? 0) > 1
      : ex.items.length > 1 && (current?.items.length ?? 0) <= 1;
    const diverging = traveling && (!source || source.gone || reveal);
    if (diverging && !reverse && !back && !reveal) goal.grid = Math.round(eye.grid) + 1;
    if (traveling && reveal && !back) goal.grid = Math.round(eye.grid) + (reverse ? -2 : 2);
    passage =
      traveling && !mq.matches
        ? {
            from: { ...eye },
            pivot: {
              x: reverse ? to.x : from.x,
              z: reverse ? to.z : from.z,
              y: 2.12 * ((reverse ? point?.scale : source?.root.scale.x) ?? 1),
            },
            reverse,
            reveal: !!diverging,
          }
        : undefined;
    if (traveling) {
      gate.block(performance.now());
      // Retire the old neighbours sideways, beyond the frustum. Their size
      // stays physical as the lens passes, including on the return journey.
      const scatter = (point: T.Vector3, origin: T.Vector3, pose: ViewPose) => {
        const right = new T.Vector3(Math.cos(pose.yaw), 0, -Math.sin(pose.yaw));
        const side = point.clone().sub(origin).dot(right) >= 0 ? 1 : -1;
        const spread = (pose.distance / pose.zoom) * tan * aspect + 5;
        point.addScaledVector(right, side * spread);
      };
      for (const b of bodies.values()) {
        if (b.gone) {
          b.end.copy(b.start).sub(from).add(to);
          scatter(b.end, to, goal);
          b.s1 = b.s0;
        }
        if (b.newly && !diverging) {
          b.start.copy(b.end).sub(to).add(from);
          scatter(b.start, from, eye);
          b.s0 = b.s1;
        }
      }
      lastPick = '';
      hoverAtom = undefined;
    }
    // Re-enter the saved camera directly. Replaying the initial fly-in from
    // the origin would make a restored device look like a different object.
    const resumed = !current && !!returning;
    if (resumed) {
      Object.assign(eye, goal);
      for (const b of bodies.values()) {
        b.start.copy(b.end);
        b.s0 = b.s1;
        b.newly = false;
      }
    }
    if (changed || reset) partPose = returning?.part;
    returning = undefined;
    animateAt = performance.now() - (resumed ? 610 : 0);
    duration = passage ? (changed ? 1120 : 720) : current ? 490 : 610;
    progress = 0;
    renderer.shadowMap.needsUpdate = true;
    connect(ex);
    current = ex;
    if (changed) {
      canvas.style.cursor = 'grab';
      hoverAtom = undefined;
      hoverPart = undefined;
      hover = '';
      rotate(false);
    }
    request();
  }
  function update(ex: Exhibit, back: boolean | Frame = false) {
    if (ex !== current) disarm();
    const changed = current?.key !== ex.key;
    returning = typeof back === 'object' ? back : undefined;
    const moved =
      changed ||
      !current ||
      ex.items.length !== current.items.length ||
      ex.items.some((it, i) => shapeKey(it) !== shapeKey(current!.items[i])) ||
      ex.wires.length !== current.wires.length ||
      ex.wires.some((w, i) => w.source !== current!.wires[i].source || w.target !== current!.wires[i].target);
    accent.color.set(ex.dark ? 0x64d6ff : 0x0076c6);
    rail.color.set(ex.dark ? 0x68879b : 0x7396a7);
    floor.theme(ex.dark);
    glass.uniforms.night.value = ex.dark ? 1 : 0;
    if (
      moved ||
      !!returning ||
      ex.focus !== current?.focus ||
      ((current?.selected !== ex.selected || current?.atom !== ex.atom) && ex.focus)
    ) {
      arrange(ex, changed, !!back, !ex.focus && !!current?.focus);
    } else {
      if (current?.selected !== ex.selected) connect(ex);
      current = ex;
      goal.split = ex.split ? 1 : 0;
      goal.envelope = ex.level === 'molecule' && ex.envelope ? 1 : 0;
      request();
    }
  }
  function locate(obj: T.Object3D, dy: number = 0) {
    obj.getWorldPosition(v);
    v.y += dy;
    v.project(cam);
    return [(1 + v.x) * width * 0.5, (1 - v.y) * height * 0.5, v.z <= 1 && v.z >= -1];
  }
  function draw(time: number) {
    frame = 0;
    if (!width || !height || disposed || !current || document.hidden) return;
    const elapsed = Math.min(56, Math.max(1, time - previous || 16));
    previous = time;
    const k = mq.matches ? 1 : 1 - Math.exp(-elapsed / 87);
    let moving = false;
    const t = mq.matches ? 1 : Math.max(0, Math.min(1, (time - animateAt) / duration));
    progress = ease(t);
    const flight = passage;
    if (flight) {
      fly(eye, goal, flight, t);
      if (t >= 1) {
        passage = undefined;
        gate.block(performance.now());
      }
    } else {
      if (spinning && !mq.matches) {
        goal.yaw += elapsed * 0.00018;
        moving = true;
      }
      for (const key of poseKeys) {
        const d = goal[key] - eye[key];
        if (Math.abs(d) < 0.0005) eye[key] = goal[key];
        else {
          eye[key] += d * k;
          moving = true;
        }
      }
    }
    events.optics(eye.zoom, passage ? (passage.reverse ? 'out' : 'in') : 'idle', t);
    if (t < 1 || flight || Math.abs(eye.split - goal.split) > 0.0001) renderer.shadowMap.needsUpdate = true;
    center.set(eye.x + eye.panX, eye.y + eye.panY, eye.z + eye.panZ);
    const dist = eye.distance / eye.zoom;
    cam.position
      .set(
        Math.sin(eye.yaw) * Math.cos(eye.pitch),
        Math.sin(eye.pitch),
        Math.cos(eye.yaw) * Math.cos(eye.pitch),
      )
      .multiplyScalar(dist)
      .add(center);
    cam.lookAt(center);
    cam.updateMatrixWorld();
    const selected = current.selected;
    ring.visible = hoverRing.visible = atomCircle.visible = false;
    const markers = new Map<string, [number, number, boolean]>();
    let probing = false;
    let labels = 0;
    let activeBody: Body | undefined;
    for (const [id, b] of bodies) {
      if (t >= 1 && b.gone) {
        b.shell?.dispose();
        scene.remove(b.root);
        bodies.delete(id);
        continue;
      }
      const travel =
        flight && b.gone
          ? T.MathUtils.smoothstep(t, 0.17, 0.94)
          : flight && b.newly
            ? T.MathUtils.smoothstep(t, flight.reveal ? 0.31 : 0.18, 1)
            : progress;
      // The tracked specimen and the lens use the same drift. This prevents
      // a selected corner station swinging across the frame on approach.
      const drift =
        flight && !b.newly && !b.gone && !flight.reveal
          ? flight.reverse
            ? 1 - T.MathUtils.smoothstep(1 - t, 0.29, 1)
            : T.MathUtils.smoothstep(t, 0.29, 1)
          : travel;
      b.root.position.lerpVectors(b.start, b.end, drift);
      const s = T.MathUtils.lerp(b.s0, b.s1, travel);
      b.root.scale.setScalar(Math.max(0.0001, s));
      const active = !b.gone && b.item.id === selected;
      if (active) activeBody = b;
      b.split?.(eye.split * (active || current.level === 'lab' ? 1 : 0));
      if (b.atoms?.length) {
        const mol = b.atoms[0].parent!;
        mol.rotation.x = -0.24;
        const arrival = mq.matches || !b.born ? 1 : T.MathUtils.smoothstep(time - b.born, 0, 400);
        mol.scale.setScalar((0.74 + 0.26 * arrival) * (1.02 + (active || b.gone ? eye.detail * 0.14 : 0)));
        if (arrival < 1) {
          moving = true;
          renderer.shadowMap.needsUpdate = true;
        }
        if (active && goal.envelope && !b.shell) {
          b.shell = makeEnvelope(b.atoms);
          mol.add(b.shell.root);
        }
        if (b.shell) {
          b.shell.update(eye.envelope, current.dark);
          if (!eye.envelope && !goal.envelope) {
            b.shell.dispose();
            b.shell = undefined;
          }
        }
        if (
          active &&
          current.level === 'molecule' &&
          b.model &&
          !flight &&
          hoverAtom !== undefined &&
          b.atoms[hoverAtom]
        ) {
          const ball = b.atoms[hoverAtom],
            a = b.model.atoms[hoverAtom];
          const [ax, ay, ok] = locate(ball);
          const selectedAtom = current.atom !== undefined && b.model.atoms[current.atom];
          if (ok && a) {
            const length =
              selectedAtom && current.atom !== hoverAtom
                ? '  ·  ' + separation(a.xyz, selectedAtom.xyz).toFixed(2) + ' Å'
                : '';
            events.probe(atomName(a, hoverAtom) + length, Number(ax), Number(ay));
            probing = true;
          }
        }
        if (active && current.atom !== undefined && b.atoms[current.atom]) {
          const ball = b.atoms[current.atom];
          ball.getWorldPosition(atomCircle.position);
          atomCircle.quaternion.copy(cam.quaternion);
          atomCircle.scale.setScalar(ball.scale.x * s * mol.scale.x * 0.82);
          atomCircle.visible = true;
        }
      }
      if (b.gone) continue;
      const [x, y, inView] = locate(b.root, -0.52 * s);
      if (active || b.item.id === hover) {
        const outline = active ? ring : hoverRing;
        outline.visible = !!inView;
        outline.position.copy(b.root.position);
        outline.position.y += 0.075;
        outline.scale.setScalar(Math.max(0.01, s));
      }
      markers.set(b.item.id, [Number(x), Number(y) + 10, !!inView]);
      if (active && b.anchors && current.level === 'equipment' && t > 0.76 && !passage) {
        for (const point of b.anchors.slice(0, 3)) {
          const [ax, ay, ok] = locate(point.object);
          events.label(labels++, ok ? point.name : '', Number(ax), Number(ay));
          if (!ok || point.name !== (hoverPart || current.part)) continue;
          point.object.getWorldPosition(atomCircle.position);
          atomCircle.quaternion.copy(cam.quaternion);
          atomCircle.scale.setScalar((dist / stageHeight) * 3.6);
          atomCircle.visible = true;
        }
      }
    }
    objective.draw(cam, center, activeBody?.root.position, flight ? t : 1, !!flight?.reverse, current.dark);
    if (!probing) events.probe('', 0, 0);
    floor.draw(
      activeBody?.root.position.x ?? 0,
      activeBody?.root.position.z ?? 0,
      activeBody?.root.scale.x ?? 0,
      eye.grid,
      flight ? Math.sin(progress * Math.PI) : 0,
    );
    for (let j = labels; j < 3; j++) events.label(j, '', 0, 0);
    for (const { pipe, end, pulse, arc } of lines) {
      const trace = T.MathUtils.smoothstep(t, flight ? 0.63 : 0.16, 1);
      pipe.visible = trace > 0;
      pipe.geometry.setDrawRange(0, Math.ceil(36 * trace) * 36);
      end.visible = trace > 0.91;
      if (pulse) {
        const travel = (time - flowAt) / 1380;
        pulse.visible = travel >= 0 && travel < 1;
        if (pulse.visible) pulse.position.copy(arc.getPointAt(travel));
        if (travel < 1) moving = true;
      }
    }
    const maxZInFrame = Math.max(0, ...[...bodies.values()].filter((b) => !b.gone).map((b) => b.end.z));
    const occupied: { x: number; y: number }[] = [];
    const order = [...current.items].sort((a, b) => Number(b.id === selected) - Number(a.id === selected));
    for (const item of order) {
      const m = markers.get(item.id);
      if (!m) continue;
      let [x, y, ok] = m;
      if (current.items.length >= 4 && !current.focus) {
        const body = bodies.get(shapeKey(item));
        const rowInFront = body && eye.pitch > 0.4 && body.end.z < maxZInFrame;
        if (rowInFront && body) {
          const sign = x > width / 2 ? 1 : -1;
          x += sign * Math.min(width * 0.068, 78);
          y -= Math.min(50, height * 0.078);
        }
      }
      const a =
        ok &&
        t > (flight ? 0.73 : 0.36) &&
        x > 12 &&
        x < width - 12 &&
        y > 2 &&
        y < stageHeight + 22 &&
        !occupied.some(
          (prev) => Math.abs(prev.x - x) < (width < 600 ? 72 : 108) && Math.abs(prev.y - y) < 32,
        );
      if (a) occupied.push({ x, y });
      events.pin(item.id, x, y, a ? 1 : 0);
    }
    renderer.render(scene, cam);
    if (pendingFit && !passage) {
      pendingFit = false;
      if (!partPose) arrange(current, false, false);
    }
    if (t < 1 || moving || (spinning && !mq.matches)) request();
  }
  function resize() {
    if (disposed) return;
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h) return;
    const fitted = canvas.parentElement?.clientHeight || h;
    if (w === width && h === height && fitted === stageHeight) return;
    disarm();
    stageHeight = fitted;
    width = w;
    height = h;
    cam.setViewOffset(w, stageHeight, 0, 0, w, h);
    cam.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(2, Math.max(1.25, devicePixelRatio), Math.sqrt(3250000 / (w * h))));
    renderer.setSize(w, h, false);
    if (current && passage) pendingFit = true;
    else if (current && !partPose) arrange(current, false, false);
    request();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();
  function pick(e: MouseEvent): Aim | undefined {
    const box = canvas.getBoundingClientRect();
    pointer.set(((e.clientX - box.left) / width) * 2 - 1, 1 - ((e.clientY - box.top) / height) * 2);
    ray.setFromCamera(pointer, cam);
    const instances = [...bodies.values()].filter((b) => !b.gone);
    for (const hit of ray.intersectObjects(
      instances.map((b) => b.root),
      true,
    )) {
      let p: T.Object3D | null = hit.object;
      if (p.userData.noPick) continue;
      while (p?.parent && p.parent !== scene) p = p.parent;
      const b = instances.find((i) => i.root === p);
      if (!b) continue;
      const target: Aim = { id: b.item.id, atom: hit.object.userData.atom as number | undefined };
      if (current?.level === 'equipment' && b.anchors?.length) {
        // Meshes are batched by finish inside each physical part. Match the
        // actual ray hit within that part, never a neighbouring assembly.
        let distance = 1.22 * b.root.scale.x;
        for (const [index, marker] of b.anchors.entries()) {
          if (marker.object.parent !== hit.object.parent) continue;
          const d = marker.object.getWorldPosition(v).distanceTo(hit.point);
          if (d < distance) {
            target.anchor = { index, name: marker.name };
            distance = d;
          }
        }
      }
      return target;
    }
  }
  const touches = new Map<number, T.Vector2>();
  let drag:
    | { x: number; y: number; yaw: number; pitch: number; pan: boolean; offset: T.Vector3; moved: boolean }
    | undefined;
  let pinch: { span: number; zoom: number; mid: T.Vector2; offset: T.Vector3 } | undefined;
  const offset = () => new T.Vector3(goal.panX, goal.panY, goal.panZ);
  const pan = (p: T.Vector3) => {
    const span = goal.distance * 0.47;
    p.clampLength(0, span);
    goal.panX = p.x;
    goal.panY = p.y;
    goal.panZ = p.z;
  };
  function inPlane(dx: number, dy: number, zoom: number) {
    return new T.Vector3(dx, -dy, 0)
      .applyQuaternion(cam.quaternion)
      .multiplyScalar((2 * Math.tan((cam.fov * Math.PI) / 360) * goal.distance) / (stageHeight * zoom));
  }
  function zoom(value: number, at?: T.Vector2, base = goal.zoom, start = offset(), cursor = at) {
    const next = boundedZoom(value, goal.distance);
    if (at && cursor) {
      const rect = canvas.getBoundingClientRect();
      const x = rect.left + width / 2,
        y = rect.top + stageHeight / 2;
      // Hold the point under the pointer on the focal plane without selecting it.
      const origin = inPlane(at.x - x, at.y - y, base);
      const dest = inPlane(cursor.x - x, cursor.y - y, next);
      const delta = start.clone().add(origin).sub(dest);
      if (next < 1 && base >= next) delta.multiplyScalar(Math.min(1, next / base));
      pan(delta);
    }
    goal.zoom = next;
    request();
  }
  canvas.onpointerdown = (e) => {
    disarm();
    if ((e.button !== 0 && e.button !== 1) || touches.size >= 2 || passage) return;
    canvas.focus({ preventScroll: true });
    rotate(false);
    touches.set(e.pointerId, new T.Vector2(e.clientX, e.clientY));
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {}
    if (touches.size === 2) {
      const [a, b] = [...touches.values()];
      pinch = { span: a.distanceTo(b) || 1, zoom: goal.zoom, mid: a.clone().lerp(b, 0.5), offset: offset() };
      drag = undefined;
      lastPick = '';
    } else
      drag = {
        x: e.clientX,
        y: e.clientY,
        yaw: eye.yaw,
        pitch: eye.pitch,
        pan: e.shiftKey || e.button === 1,
        offset: offset(),
        moved: false,
      };
  };
  canvas.onpointermove = (e) => {
    if (passage) return;
    gate.move(e.clientX, e.clientY);
    if (showing) feedback();
    if (!touches.has(e.pointerId)) {
      const hit = pick(e);
      const id = hit?.id ?? '';
      if (hover !== id || hoverAtom !== hit?.atom || hoverPart !== hit?.anchor?.name) {
        hover = id;
        hoverAtom = hit?.atom;
        hoverPart = hit?.anchor?.name;
        canvas.style.cursor = id ? 'pointer' : 'grab';
        request();
      }
      return;
    }
    touches.get(e.pointerId)?.set(e.clientX, e.clientY);
    if (pinch && touches.size === 2) {
      const [a, b] = [...touches.values()];
      zoom(
        (pinch.zoom * a.distanceTo(b)) / pinch.span,
        pinch.mid,
        pinch.zoom,
        pinch.offset,
        a.clone().lerp(b, 0.5),
      );
      return;
    }
    if (!drag) return;
    const dx = e.clientX - drag.x,
      dy = e.clientY - drag.y;
    drag.moved ||= Math.hypot(dx, dy) >= 5;
    if (!drag.moved) return;
    hoverAtom = undefined;
    hoverPart = undefined;
    if (drag.pan) pan(drag.offset.clone().sub(inPlane(dx, dy, eye.zoom)));
    else {
      eye.yaw = goal.yaw = drag.yaw - dx * 0.0078;
      eye.pitch = goal.pitch = T.MathUtils.clamp(drag.pitch + dy * 0.0056, 0.06, 1.48);
    }
    request();
  };
  canvas.onpointerup =
    canvas.onpointercancel =
    canvas.onlostpointercapture =
      (e) => {
        if (!touches.delete(e.pointerId)) return;
        const click =
          drag &&
          !drag.pan &&
          !drag.moved &&
          Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5 &&
          e.type === 'pointerup' &&
          !pinch &&
          !passage;
        drag = undefined;
        pinch = undefined;
        const target = click ? pick(e) : undefined;
        if (!target) {
          lastPick = '';
          return;
        }
        const now = performance.now();
        const enter =
          target.id === lastPick &&
          now - lastTime < 390 &&
          Math.hypot(e.clientX - lastX, e.clientY - lastY) < 10;
        if (target.anchor && !enter) {
          hoverPart = undefined;
          events.inspect(target.anchor.index, target.anchor.name);
        } else if (enter || !current?.part) events.choose(target.id, enter, target.atom);
        lastPick = enter ? '' : target.id;
        lastTime = now;
        lastX = e.clientX;
        lastY = e.clientY;
      };
  // The same aim remains valid while the projection moves under a stationary
  // pointer. A new object can only be targeted with a fresh approach.
  function aim(e: WheelEvent): Aim | undefined {
    const hit = pick(e);
    const area = canvas.getBoundingClientRect();
    const x = e.clientX - area.left,
      y = e.clientY - area.top;
    const body = hit && [...bodies.values()].find((b) => !b.gone && b.item.id === hit.id);
    if (body && current?.level === 'equipment' && body.anchors?.length) {
      const choices = body.anchors.map(({ name, object }, index) => {
        const [ax, ay] = locate(object);
        return { index, name, d: Math.hypot(x - Number(ax), y - Number(ay)) };
      });
      const { index, name } = choices.sort((a, b) => a.d - b.d)[0];
      return { ...hit, anchor: { index, name } };
    }
    if (hit?.atom !== undefined) return hit;
    // Gaps in a ball-and-stick model can be smaller than the pointer. Give
    // atoms a small hit margin, without making the entire plinth selectable
    // as an atom or treating the blank background as a project.
    let nearest: Aim | undefined;
    let best = body ? 48 : 24;
    for (const b of body ? [body] : bodies.values()) {
      if (!b.atoms || b.gone) continue;
      for (const [index, ball] of b.atoms.entries()) {
        const [ax, ay, ok] = locate(ball);
        const d = Math.hypot(x - Number(ax), y - Number(ay));
        if (ok && d < best) {
          best = d;
          nearest = { id: b.item.id, atom: index };
        }
      }
    }
    return nearest ?? hit;
  }

  function partFlight(end: ViewPose, reverse: boolean) {
    const pivot = reverse ? eye : end;
    if (!mq.matches) {
      // An assistant can retarget a part while its station is still arriving.
      // Continue from its current pose, without replaying the entrance.
      for (const b of bodies.values()) {
        b.start.copy(b.root.position);
        b.s0 = b.root.scale.x;
        b.newly = false;
      }
      passage = { from: { ...eye }, pivot: { x: pivot.x, y: pivot.y, z: pivot.z }, reverse, reveal: false };
      animateAt = performance.now();
      duration = 680;
    }
    gate.block(performance.now());
    Object.assign(goal, end);
  }
  function feedback() {
    cancelAnimationFrame(feedbackFrame);
    clearTimeout(expireTimer);
    feedbackFrame = expireTimer = 0;
    const time = performance.now();
    const info = gate.read(time);
    if (!info) {
      if (showing) events.gate();
      showing = false;
      return;
    }
    showing = true;
    if (info.recoil && !mq.matches && info.progress > 0.2) {
      const offset = info.recoil * (1 - T.MathUtils.smoothstep(info.progress, 0.2, 0.92));
      const next = info.edge + offset;
      if (Math.abs(goal.zoom - next) > 0.0001) zoom(next, new T.Vector2(info.x, info.y));
    }
    events.gate({
      label: info.target.label,
      state: info.state,
      x: info.x,
      y: info.y,
      direction: info.direction,
      progress: info.progress,
    });
    if (info.state === 'braking') feedbackFrame = requestAnimationFrame(feedback);
    else expireTimer = window.setTimeout(feedback, info.remaining + 1);
  }
  function disarm() {
    gate.clear();
    if (showing) feedback();
  }
  function leave() {
    hoverPart = undefined;
    disarm();
    hover = '';
    hoverAtom = undefined;
    canvas.style.cursor = 'grab';
    request();
  }
  function onVisibility() {
    if (document.hidden) disarm();
    else request();
  }
  const wheel = (e: WheelEvent) => {
    if (!e.deltaY || !current || canvas.hidden) return;
    e.preventDefault();
    // Use input timestamps so a long render frame cannot manufacture a pause
    // in a queued train of trackpad events.
    const now = performance.now();
    const time = e.timeStamp > 0 && e.timeStamp <= now + 1 ? e.timeStamp : now;
    if (passage || touches.size) {
      gate.block(time);
      feedback();
      return;
    }
    lastPick = '';
    rotate(false);
    hoverAtom = undefined;
    const at = new T.Vector2(e.clientX, e.clientY);
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      disarm();
      if (!e.shiftKey && Math.abs(e.deltaX) <= Math.abs(e.deltaY))
        zoom(goal.zoom * wheelFactor(e.deltaY, e.deltaMode, height, e.ctrlKey), at);
      return;
    }
    const edge =
      e.deltaY > 0 ? 0.72 : current.items.length > 4 ? 2.18 : current.items.length > 1 ? 1.76 : 1.74;
    const delta = pixels(e.deltaY, e.deltaMode, height);
    const result = gate.sample(
      { x: at.x, y: at.y, time, pixels: delta, zoom: goal.zoom, distance: goal.distance, edge },
      (direction) => {
        const hit = direction === 'in' ? aim(e) : undefined;
        if (direction === 'in' && !hit) return;
        const path = events.destination(direction, hit);
        if (!path) return;
        if (hit) hover = hit.id;
        return { direction, hit, label: path.label, frame: snapshot() };
      },
    );
    feedback();
    if (result.commit) {
      const { direction, hit, label, frame } = result.commit;
      const path = events.destination(direction, hit);
      if (!path || path.label !== label) return;
      // Navigation consumes the frame at the start of the approach. The
      // animated departure, in contrast, begins at the current lens pose.
      origin = frame;
      try {
        path.go();
      } finally {
        origin = undefined;
      }
    } else if (result.zoom !== undefined) zoom(result.zoom, at);
  };
  const lost = (e: Event) => {
    e.preventDefault();
    events.fail();
  };
  surface.addEventListener('wheel', wheel, { passive: false });
  surface.addEventListener('pointerleave', leave);
  window.addEventListener('blur', leave);
  canvas.addEventListener('webglcontextlost', lost);
  document.addEventListener('visibilitychange', onVisibility);
  return {
    update,
    refresh: request,
    partIndex(name: string) {
      const item = current?.items.find((i) => i.id === current?.selected);
      return item ? (bodies.get(shapeKey(item))?.anchors?.findIndex((a) => a.name === name) ?? -1) : -1;
    },
    thumbnail: shots.take,
    snapshot() {
      return origin ?? snapshot();
    },
    moving() {
      return !!passage;
    },
    focusFromWheel() {
      focusOrigin = origin?.pose;
    },
    leavePart() {
      if (!partPose) return;
      disarm();
      partFlight(partPose, true);
      partPose = undefined;
      request();
    },
    inspect(index: number) {
      const item = current?.items.find((i) => i.id === current?.selected);
      const b = item && bodies.get(shapeKey(item));
      const anchor = b?.anchors?.[index];
      if (!anchor || !b) return;
      // During a level change the root still occupies its previous slot and
      // the moving component may be halfway through its separation. Aim at
      // the final coordinates on the detail plinth, never that transient hit.
      b.split?.(goal.split);
      const p = b.root.worldToLocal(anchor.object.getWorldPosition(new T.Vector3()));
      p.multiplyScalar(b.s1).add(b.end);
      b.split?.(eye.split);
      rotate(false);
      disarm();
      partPose ??= origin?.pose ?? { ...goal };
      partFlight({ ...goal, x: p.x, y: p.y, z: p.z, distance: 5.65, ...homePan }, false);
      request();
    },
    load(smiles: string, model: SpatialModel) {
      models.set(smiles, model);
      if (models.size > 26) models.delete(models.keys().next().value!);
      for (const b of bodies.values()) if (b.item.smiles === smiles && !b.model) molecular(b, model);
      request();
    },
    control(action: CameraIntent) {
      disarm();
      if (!current) return;
      if (action === 'spin') {
        rotate(!spinning);
        return;
      }
      rotate(false);
      if (action === 'home' || action === 'reset') {
        closeup = undefined;
        arrange(current, false, false, true);
      }
      if (action === 'top') {
        goal.pitch = 1.45;
        goal.yaw = 0;
      }
      if (action === 'closer' || action === 'farther') zoom(goal.zoom * (action === 'closer' ? 1.26 : 0.79));
      request();
    },
    dispose() {
      disposed = true;
      observer.disconnect();
      cancelAnimationFrame(frame);
      cancelAnimationFrame(feedbackFrame);
      clearTimeout(expireTimer);
      window.removeEventListener('blur', leave);
      surface.removeEventListener('pointerleave', leave);
      document.removeEventListener('visibilitychange', onVisibility);
      canvas.removeEventListener('webglcontextlost', lost);
      surface.removeEventListener('wheel', wheel);
      canvas.onpointerdown =
        canvas.onpointerup =
        canvas.onpointercancel =
        canvas.onlostpointercapture =
        canvas.onpointermove =
        canvas.onpointerleave =
          null;
      resetLines();
      for (const b of bodies.values()) b.shell?.dispose();
      floor.dispose();
      objective.dispose();
      shots.dispose();
      rig.dispose();
      chemistry.dispose();
      geometry.forEach((g) => g.dispose());
      assets.forEach((m) => m.dispose());
      renderer.dispose();
      queueMicrotask(() => {
        if (!canvas.isConnected && !gl.isContextLost()) gl.getExtension('WEBGL_lose_context')?.loseContext();
      });
    },
  };
}
export type World = ReturnType<typeof openWorld>;
export type CameraFrame = ReturnType<World['snapshot']>;
