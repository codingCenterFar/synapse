import * as T from 'three';
import { mandateDial } from './spatial-station-dial';
import { moleculeKit } from '../research-space/molecules';
import type { SpatialModel } from '../spatial/model';
import { studioSurfaces } from '../research-space/instrument-surfaces';
import {
  specimenRadius,
  palette,
  pageSize,
  tone,
  type StationLayout,
  type ViewAngle,
} from './spatial-station';
import { emergence, travel, type BranchTrace } from './spatial-station-dispatch';
import type { StationNode } from './station-types';

export interface StationScene {
  model?: SpatialModel;
  layout: StationLayout;
  angle: ViewAngle;
  current?: StationNode;
  lineage: StationNode[];
  event?: string;
  frame?: string;
  historical: boolean;
  births: string[];
  traces: BranchTrace[];
  light: boolean;
}
const tau = Math.PI * 2;
const colors = (n: StationNode) => palette[tone(n)];
export function openStation(canvas: HTMLCanvasElement, failed: () => void) {
  const renderer = new T.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
    powerPreference: 'low-power',
  });
  renderer.outputColorSpace = T.SRGBColorSpace;
  const scene = new T.Scene(),
    camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 4200);
  camera.position.z = 2100;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const studio = studioSurfaces(renderer, scene);
  const { graphite, chrome, silver, enamel, ceramic } = studio.palette;
  const raw = (color: number, opacity = 1) =>
    new T.MeshBasicMaterial({ color, opacity, transparent: opacity < 1, depthWrite: opacity === 1 });
  const dark = raw(0x15263e);
  const cylinder = new T.CylinderGeometry(1, 1, 1, 64),
    sphere = new T.SphereGeometry(1, 24, 18),
    bars = new T.BoxGeometry(1, 1, 1);
  const ringGeo = new T.TorusGeometry(1, 0.022, 7, 96),
    slimGeo = new T.TorusGeometry(1, 0.009, 6, 108);
  const glass = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    vertexShader: `
    varying vec3 vN; varying vec2 vUv;
    void main(){ vN=normalMatrix*normal;vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }
   `,
    fragmentShader: `
    varying vec3 vN;varying vec2 vUv;
    void main(){
      vec3 n=normalize(vN);
      float edge=pow(1.-abs(n.z),1.55);
      float shine=.46*exp(-pow(21.*abs(n.x+.5),2.))+.29*exp(-pow(13.*abs(n.x-.37),2.));
      float seam=.31*exp(-pow(26.*abs(vUv.y-.041),2.));
      vec3 light=mix(vec3(.10,.37,.66),vec3(.83,.98,1.),min(1.,edge+shine*1.63+vUv.y*.36));
      gl_FragColor=vec4(light,min(.93,.075+edge*.64+shine+seam));
      #include <encodings_fragment>
    }
   `,
  });
  const shell = new T.CylinderGeometry(1, 1, 1, 80, 1, true);
  const instances: T.InstancedMesh[] = [];
  function part(parent: T.Group, geometry: T.BufferGeometry, mat: T.Material, y: number) {
    const mesh = new T.Mesh(geometry, mat);
    mesh.position.y = y;
    parent.add(mesh);
    return mesh;
  }
  function disk(parent: T.Group, m: T.Material, y: number, r: number, h: number, open = false) {
    const mesh = part(parent, open ? shell : cylinder, m, y);
    mesh.scale.set(r, h, r);
    return mesh;
  }
  function rim(parent: T.Group, m: T.Material, y: number, r: number, slim = false) {
    const mesh = part(parent, slim ? slimGeo : ringGeo, m, y);
    mesh.rotation.x = -Math.PI * 0.5;
    mesh.scale.setScalar(r);
    return mesh;
  }
  function scale(parent: T.Group, m: T.Material, y: number, r: number, n: number, wide: number) {
    const marks = new T.InstancedMesh(bars, m, n),
      cursor = new T.Object3D();
    for (let i = 0; i < n; i++) {
      const a = (i * tau) / n;
      cursor.position.set(Math.sin(a) * r, y, Math.cos(a) * r);
      cursor.rotation.y = a;
      cursor.scale.set(wide * 0.22, wide * 0.12, wide * (i % 5 ? 0.46 : 1));
      cursor.updateMatrix();
      marks.setMatrixAt(i, cursor.matrix);
    }
    parent.add(marks);
    instances.push(marks);
  }
  const instrumentation = new T.Group(),
    lens = new T.Group();
  scene.add(instrumentation);
  const dial = mandateDial();
  instrumentation.add(lens, dial.mesh);
  const pulseColor = raw(0x78c3ff);
  const wake = raw(0x55cdff, 0.4);
  const centralTrace = rim(instrumentation, wake, -0.29, 1.09, true);
  disk(instrumentation, graphite, -0.38, 0.98, 0.15);
  disk(instrumentation, chrome, -0.289, 0.96, 0.049);
  disk(instrumentation, enamel, -0.241, 0.925, 0.051);
  disk(instrumentation, dark, -0.202, 0.89, 0.04);
  rim(instrumentation, chrome, -0.435, 0.966, true);
  rim(instrumentation, pulseColor, -0.359, 0.988, true);
  rim(instrumentation, silver, -0.19, 0.896);
  rim(instrumentation, pulseColor, -0.185, 0.772, true);
  scale(instrumentation, silver, -0.178, 0.835, 100, 0.082);
  disk(instrumentation, chrome, -0.13, 0.706, 0.077);
  disk(instrumentation, graphite, -0.072, 0.661, 0.058);
  scale(instrumentation, ceramic, -0.036, 0.616, 60, 0.058);
  const casing = new T.Group();
  lens.add(casing);
  disk(casing, glass, 0.429, 0.557, 0.935, true);
  rim(lens, silver, -0.022, 0.55);
  rim(casing, chrome, 0.899, 0.553);
  rim(casing, pulseColor, 0.924, 0.533, true);
  disk(casing, glass, 0.905, 0.539, 0.023);
  const molecules = moleculeKit(),
    specimen = new T.Group();
  let radius = 1;
  scene.add(specimen);
  const lightWell = disk(lens, raw(0x67c8fa, 0.055), 0.24, 0.62, 0.54, true);
  const rimLight = rim(lens, pulseColor, 0.014, 0.45, true);
  const crystal = new T.Group();
  lens.add(crystal);
  crystal.position.y = 0.49;
  const skin = new T.MeshStandardMaterial({
    color: 0x43cfda,
    metalness: 0.42,
    roughness: 0.16,
    emissiveIntensity: 0.34,
    envMapIntensity: 2.93,
    flatShading: true,
  });
  const sensor = part(crystal, new T.OctahedronGeometry(0.272), skin, 0);
  const gimbal = rim(crystal, pulseColor, 0, 0.378);
  const gimbal2 = rim(crystal, chrome, 0, 0.438);
  gimbal.rotation.set(0.77, 0.24, -0.32);
  gimbal2.rotation.set(0.34, -0.37, 0.67);
  const layers = Array.from({ length: 6 }, (_, i) => {
    const m = raw(0x528cff, 0.66);
    const trace = rim(lens, m, 0.089 + i * 0.142, 0.588, true);
    const bead = part(lens, sphere, m, 0.089 + i * 0.142);
    bead.scale.setScalar(0.029);
    return { m, trace, bead };
  });
  // The dormant optical head is empty until the server supplies a real item.
  const aperture = disk(lens, enamel, 0.016, 0.393, 0.056);
  const shoulder = new T.Group();
  lens.add(shoulder);
  for (const sign of [-1, 1]) {
    const post = part(shoulder, bars, silver, 0.372);
    post.scale.set(0.072, 0.875, 0.087);
    post.position.x = sign * 0.647;
    const foot = disk(shoulder, chrome, 0.047, 0.087, 0.166);
    foot.position.x = sign * 0.647;
    const latch = part(shoulder, bars, enamel, 0.81);
    latch.scale.set(0.156, 0.113, 0.18);
    latch.position.x = sign * 0.648;
    const lamp = part(shoulder, bars, pulseColor, 0.815);
    lamp.scale.set(0.112, 0.028, 0.011);
    lamp.position.set(sign * 0.648, 0.815, 0.094);
  }
  const table = new T.Group();
  scene.add(table);
  const satin = raw(0x6f9ac4, 0.39);
  const rail = rim(table, satin, 0, 1, true);
  const lane = rim(table, satin, 0, 0.942, true);
  const lower = disk(table, raw(0x6388c2, 0.062), -0.009, 0.999, 0.018);
  scale(table, satin, 0.003, 0.969, 144, 0.041);
  const stations = Array.from({ length: pageSize }, () => {
    const root = new T.Group(),
      unit = new T.Group();
    scene.add(root);
    root.add(unit);
    const color = raw(0x67bfff);
    const soft = raw(0xa4e7ff, 0.4);
    const glow = new T.MeshStandardMaterial({
      metalness: 0.28,
      roughness: 0.14,
      envMapIntensity: 2.5,
      emissiveIntensity: 0.32,
    });
    disk(root, graphite, 0.079, 0.979, 0.158);
    disk(root, silver, 0.212, 0.917, 0.107);
    disk(root, dark, 0.287, 0.859, 0.052);
    rim(root, color, 0.097, 0.982);
    rim(root, chrome, 0.282, 0.863);
    const active = rim(root, soft, 0.077, 1.083);
    scale(root, ceramic, 0.322, 0.761, 40, 0.113);
    disk(unit, chrome, 0.414, 0.657, 0.173);
    disk(unit, graphite, 0.539, 0.61, 0.098);
    disk(unit, glass, 1.107, 0.557, 1.051, true);
    disk(unit, enamel, 1.682, 0.61, 0.121);
    disk(unit, silver, 1.792, 0.676, 0.107);
    rim(unit, color, 0.644, 0.563);
    rim(unit, color, 1.582, 0.56);
    disk(unit, graphite, 1.88, 0.483, 0.064);
    disk(unit, glow, 1.927, 0.29, 0.045);
    const core = part(unit, new T.IcosahedronGeometry(0.32, 1), glow, 1.094);
    const rotor = rim(unit, color, 1.087, 0.437);
    const beacon = part(unit, sphere, raw(0xffb352), 2.085);
    beacon.scale.setScalar(0.12);
    for (const sign of [-1, 1]) {
      const post = disk(unit, chrome, 1.045, 0.048, 1.351);
      post.position.x = sign * 0.612;
      const collar = disk(unit, ceramic, 1.419, 0.089, 0.283);
      collar.position.x = sign * 0.612;
    }
    // A light guide identifies the selected station. Its shape never encodes
    // completion percentage or an unobserved physical quantity.
    const wire = new T.BufferGeometry();
    const attr = new T.BufferAttribute(new Float32Array(43 * 3), 3).setUsage(T.DynamicDrawUsage);
    wire.setAttribute('position', attr);
    const link = new T.Line(wire, soft);
    link.frustumCulled = false;
    scene.add(link);
    const tick = new T.Mesh(sphere, color);
    scene.add(tick);
    const orbitColor = raw(0x62fce5, 0.75);
    const halo = rim(root, orbitColor, 0.03, 1.12, true);
    const delivery = new T.Mesh(sphere, raw(0x74ffdf)),
      pulse = new T.Mesh(sphere, raw(0x62ffdd, 0.34));
    scene.add(delivery, pulse);
    const guide = new T.CubicBezierCurve3();
    return {
      root,
      unit,
      core,
      rotor,
      beacon,
      active,
      soft,
      glow,
      color,
      attr,
      guide,
      link,
      tick,
      halo,
      orbitColor,
      delivery,
      pulse,
    };
  });
  // Reusable points are a receipt trace, separate from all equipment.
  const dataStream = new T.InstancedMesh(sphere, raw(0xffffff, 0.79), pageSize * 18);
  dataStream.frustumCulled = false;
  scene.add(dataStream);
  instances.push(dataStream);
  const beaconPoint = new T.Object3D(),
    packetColor = new T.Color(),
    white = new T.Color(0xffffff);
  const vertex = new T.Vector3();
  let arrivalAt = 0;
  let state: StationScene | undefined,
    start = 0,
    animation = 0,
    visible = true,
    disposed = false;
  function update(next: StationScene) {
    const {
      angle,
      layout: { width, height, slots, cx, cy, core, rx, ry, yc },
      current,
      lineage,
      light,
    } = next;
    if (!state || state.layout.width !== width || state.layout.height !== height) {
      renderer.setPixelRatio(
        Math.min(2, Math.max(1.55, devicePixelRatio), Math.sqrt(3800000 / (width * height))),
      );
      renderer.setSize(width, height, false);
      Object.assign(camera, {
        left: -width * 0.5,
        right: width * 0.5,
        top: height * 0.5,
        bottom: -height * 0.5,
      });
      camera.updateProjectionMatrix();
    }
    if (
      !state ||
      state.frame !== next.frame ||
      state.current?.id !== current?.id ||
      state.current?.phase !== current?.phase ||
      state.current?.dispatch !== current?.dispatch
    )
      start = performance.now();
    // Never retain the previous experiment's structure while a different
    // local conformer is being prepared. Fit every atom with a single scale.
    if (next.model !== state?.model) {
      specimen.clear();
      if (next.model) {
        const { root, atoms } = molecules.make(next.model);
        radius = Math.max(0.01, ...atoms.map((atom) => atom.position.length() + atom.scale.x));
        specimen.add(root);
      }
    }
    if (next.births.length && next.births !== state?.births) arrivalAt = performance.now();
    state = next;
    const ink = current ? colors(current) : 0x7599ba;
    pulseColor.color.set(ink);
    wake.color.set(ink);
    skin.color.set(ink);
    skin.emissive.set(ink);
    const ready = !!current && !!next.model;
    specimen.visible = lightWell.visible = rimLight.visible = ready;
    casing.visible = shoulder.visible = !ready;
    crystal.visible = !!current && !ready;
    // Camera-facing specimen above the plinth. The field of view includes
    // the atom radii at every azimuth, even during a short phone replay.
    const span = specimenRadius(next.layout);
    specimen.position.set(cx - width * 0.5, height * 0.5 - cy + span * 0.98, core * 0.95);
    specimen.scale.setScalar(span / radius);
    aperture.visible = !current;
    layers.forEach(({ m, bead, trace }, i) => {
      trace.position.y = bead.position.y = ready ? 0.045 + i * 0.061 : 0.089 + i * 0.142;
      const item = lineage.slice(-layers.length)[i];
      bead.visible = trace.visible = !!item;
      if (item) m.color.set(colors(item));
    });
    instrumentation.position.set(cx - width / 2, height / 2 - cy, 0);
    instrumentation.scale.setScalar(core);
    instrumentation.rotation.set(angle.tilt, angle.yaw + 0.44, 0);
    dial.update(current, light, instrumentation.rotation.y);
    table.position.set(
      width * -0.5 + (slots.length > 1 ? width * 0.5 : cx),
      height * 0.5 - (slots.length > 1 ? yc : cy + core * 0.33),
      -570,
    );
    const ramp = slots.length > 1 ? ry : core * 0.74;
    const long = slots.length > 1 ? rx : core * 1.38;
    table.scale.set(long, 1, Math.hypot(ramp, (ramp * 0.52) / Math.tan(angle.tilt)));
    table.rotation.x = Math.atan(Math.tan(angle.tilt) / 0.52);
    table.visible = long > 0;
    rail.material.opacity = lane.material.opacity = light ? 0.39 : 0.49;
    lower.material.opacity = light ? 0.085 : 0.07;
    stations.forEach((obj, i) => {
      const slot = slots[i];
      obj.root.visible = !!slot;
      obj.link.visible = obj.tick.visible = obj.delivery.visible = obj.pulse.visible = false;
      if (!slot) return;
      const selected = slot.station.id === current?.id;
      const active = selected || slot.station.id === next.event;
      const hue = colors(slot.station);
      obj.root.position.set(slot.x - width * 0.5, height * 0.5 - slot.y, slot.z + 250);
      obj.root.scale.setScalar(slot.r);
      obj.root.rotation.set(0.34 + angle.tilt * 0.23, angle.yaw * 0.68 + 0.33, 0);
      obj.glow.color.set(hue);
      obj.glow.emissive.set(hue);
      obj.color.color.set(hue);
      obj.soft.color.set(hue);
      obj.orbitColor.color.set(hue);
      obj.soft.opacity = active ? 0.81 : 0.24;
      obj.active.visible = active;
      obj.beacon.visible = slot.station.unread > 0;
      obj.core.visible = slot.station.phase !== 'archived';
      obj.link.visible = selected;
      if (selected) {
        const curve = obj.guide;
        curve.v0.set(cx - width * 0.5, height * 0.5 - cy - core * 0.22, -core * 1.12);
        curve.v3.copy(obj.root.position);
        curve.v3.z = -core * 1.16;
        curve.v1.copy(curve.v0).lerp(curve.v3, 0.35);
        curve.v1.y += 35;
        curve.v2.copy(curve.v0).lerp(curve.v3, 0.72);
        curve.v2.y += 14;
        for (let j = 0; j <= 42; j++) {
          curve.getPoint(j / 42, vertex);
          obj.attr.setXYZ(j, vertex.x, vertex.y, vertex.z);
        }
        obj.attr.needsUpdate = true;
      }
    });
    request();
  }
  function request() {
    if (!animation && !disposed && visible && !document.hidden) animation = requestAnimationFrame(draw);
  }
  function draw(now: number) {
    animation = 0;
    if (!visible || disposed || !state || document.hidden) return;
    const { current, layout: graph, historical } = state;
    const age = reduced.matches ? Infinity : Math.max(0, now - start);
    const t = T.MathUtils.clamp(age / 4800, 0, 1);
    const eased = 1 - (1 - t) ** 3;
    const pulse = 1 - T.MathUtils.smootherstep(age, 0, 980);
    const emerged = emergence(reduced.matches ? Infinity : now - arrivalAt);
    const moving = !!current && (age < 4800 || (!!state.births.length && emerged.pulse < 1));
    sensor.rotation.set(0.36, 1.7 + eased * 2.7, 0.21);
    crystal.rotation.y = 0.54 + eased * 2;
    specimen.rotation.set(state.angle.tilt - 0.59 + 0.09, state.angle.yaw + 0.17 - pulse * 0.19, -0.074);
    centralTrace.visible = moving && !current?.autonomy;
    dial.pulse(historical ? 0 : pulse);
    centralTrace.scale.setScalar(1.05 + 0.18 * (1 - pulse));
    wake.opacity = 0.72 * pulse;
    shoulder.position.y = pulse * 0.067;
    layers.forEach(({ bead }, i) => {
      const angle = 0.63 * i + eased * 2;
      bead.position.x = 0.588 * Math.cos(angle);
      bead.position.z = 0.588 * Math.sin(angle);
    });
    let packets = 0;
    stations.forEach((obj, i) => {
      const slot = graph.slots[i];
      if (!slot) return;
      const selected = slot.station.id === current?.id;
      const dispatch = slot.station.dispatch;
      const arrival = state!.births.includes(slot.station.id);
      const flight = arrival ? state!.traces.find((trace) => trace.id === slot.station.id) : undefined;
      const waiting = dispatch === 'pending' || dispatch === 'uncertain';
      const transit = dispatch === 'sending' || dispatch === 'verifying';
      const platform = arrival ? emerged.platform : 1,
        body = arrival ? emerged.station : 1;
      // Grow the portfolio marker only after the server has published
      // the child. Nothing here issues, queues, or animates a device run.
      obj.root.visible = platform > 0.001;
      obj.root.scale.setScalar(slot.r * platform);
      obj.unit.visible = body > 0.001;
      obj.unit.scale.setScalar(body);
      obj.delivery.visible = obj.pulse.visible = !!flight && emerged.reach < 1;
      if (obj.delivery.visible && flight) {
        const v = travel(flight, emerged.reach);
        obj.delivery.position.set(v.x - graph.width * 0.5, graph.height * 0.5 - v.y, -520);
        obj.pulse.position.copy(obj.delivery.position);
        obj.delivery.scale.setScalar(3.6);
        obj.pulse.scale.setScalar(8.7);
      }
      obj.halo.visible = waiting || transit || (arrival && emerged.pulse < 1);
      if (obj.halo.visible) {
        const wave = arrival
          ? emerged.pulse
          : moving && !historical && !reduced.matches
            ? (age % 1450) / 1450
            : 0.43;
        if (arrival) obj.orbitColor.color.set(palette.teal);
        obj.halo.scale.setScalar(1 + wave * 0.44);
        obj.orbitColor.opacity = 0.97 * (1 - wave);
      }
      obj.unit.position.y = selected ? 0.066 + pulse * 0.096 : 0;
      obj.rotor.rotation.set(0.47, (dispatch ? 1 : eased) * 1.1 + i * 0.4, 0.31);
      obj.core.rotation.set(0.32, i + eased * 1.5, 0.67);
      obj.tick.visible =
        moving &&
        selected &&
        !historical &&
        !slot.station.paused &&
        slot.station.phase !== 'archived' &&
        (!dispatch || transit) &&
        (!arrival || emerged.station === 1);
      if ((obj.tick.visible && transit) || obj.delivery.visible) {
        const end = obj.delivery.visible ? emerged.reach : (age / 1980) % 1;
        const amount = Math.min(1, Math.max(0.57, slot.r / 27));
        packetColor.set(obj.delivery.visible ? palette.teal : colors(slot.station)).lerp(white, 0.21);
        for (let i = 1; i <= 18; i++) {
          const fraction = end - i * 0.007;
          if (fraction <= 0) break;
          if (flight && obj.delivery.visible) {
            const pos = travel(flight, fraction);
            beaconPoint.position.set(pos.x - graph.width / 2, graph.height / 2 - pos.y, -528);
          } else {
            obj.guide.getPoint(dispatch === 'sending' ? fraction : 1 - fraction, beaconPoint.position);
          }
          beaconPoint.scale.setScalar(amount * 2.94 * (1 - i / 19));
          beaconPoint.updateMatrix();
          dataStream.setMatrixAt(packets, beaconPoint.matrix);
          dataStream.setColorAt(packets++, packetColor);
        }
      }
      if (obj.tick.visible) {
        obj.guide.getPoint(
          dispatch === 'sending' ? (age / 1980) % 1 : 1 - ((age / 1980) % 1),
          obj.tick.position,
        );
        obj.tick.scale.setScalar(3.4);
      }
    });
    dataStream.count = packets;
    if (packets) {
      dataStream.instanceMatrix.needsUpdate = true;
      if (dataStream.instanceColor) dataStream.instanceColor.needsUpdate = true;
    }
    try {
      renderer.render(scene, camera);
    } catch {
      failed();
      return;
    }
    if (moving) request();
  }
  const watch = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    request();
  });
  watch.observe(canvas);
  document.addEventListener('visibilitychange', request);
  canvas.addEventListener('webglcontextlost', failed);
  return {
    update,
    dispose() {
      disposed = true;
      watch.disconnect();
      cancelAnimationFrame(animation);
      document.removeEventListener('visibilitychange', request);
      canvas.removeEventListener('webglcontextlost', failed);
      specimen.clear();
      molecules.dispose();
      const values = new Set<T.Material | T.BufferGeometry>();
      scene.traverse((o) => {
        if (o instanceof T.Mesh || o instanceof T.Line) {
          values.add(o.geometry);
          values.add(o.material);
        }
      });
      Object.values(studio.palette).forEach((m) => values.delete(m));
      values.forEach((item) => item.dispose());
      instances.forEach((batch) => batch.dispose());
      studio.dispose();
      renderer.dispose();
      queueMicrotask(() => {
        if (!canvas.isConnected && !renderer.getContext().isContextLost()) renderer.forceContextLoss();
      });
    },
  };
}
