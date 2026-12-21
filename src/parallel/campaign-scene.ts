import * as T from 'three';
import { studioSurfaces } from '../research-space/instrument-surfaces';
import { moleculeKit } from '../research-space/molecules';
import type { SpatialModel } from '../spatial/model';
import type { CampaignFrame, Campaign } from './campaign-types';
import {
  clamp,
  inks,
  tone,
  experimentId,
  type TreeLayout,
  type Angle,
  type Lens,
} from './campaign-scene-layout';

type View = {
  project: Campaign;
  frame: CampaignFrame;
  layout: TreeLayout;
  angle: Angle;
  hot?: string;
  model?: SpatialModel;
  mode: Lens;
  day: boolean;
  historical: boolean;
};
const pi = Math.PI,
  tau = pi * 2;
const smooth = (x: number) => {
  x = clamp(x);
  return x * x * (3 - 2 * x);
};
const basic = (color: number, opacity = 1) =>
  new T.MeshBasicMaterial({ color, opacity, transparent: opacity < 1, depthWrite: opacity === 1 });
const luminous = (color: number) =>
  new T.MeshStandardMaterial({
    color,
    emissive: color,
    emissiveIntensity: 0.31,
    roughness: 0.21,
    metalness: 0.42,
    envMapIntensity: 2.22,
  });

// A tube and a translucent jacket follow the same samples. Grow from
// parent to child by advancing the index range without rebuilding meshes.
function guide() {
  const sides = 9,
    length = 72;
  const geo = new T.BufferGeometry();
  const positions = new T.BufferAttribute(new Float32Array((length + 1) * sides * 3), 3).setUsage(
    T.DynamicDrawUsage,
  );
  const normals = new T.BufferAttribute(new Float32Array((length + 1) * sides * 3), 3).setUsage(
    T.DynamicDrawUsage,
  );
  const index = [];
  for (let i = 0; i < length; i++)
    for (let k = 0; k < sides; k++) {
      const a = sides * i + k,
        b = sides * i + ((k + 1) % sides);
      index.push(a, b, b + sides, a, b + sides, a + sides);
    }
  geo.setAttribute('position', positions);
  geo.setAttribute('normal', normals);
  geo.setIndex(index);
  return {
    geo,
    write(points: T.Vector3[], radius: number) {
      const tangent = new T.Vector3(),
        up = new T.Vector3(0, 0, 1),
        u = new T.Vector3(),
        v = new T.Vector3();
      for (let i = 0; i < points.length; i++) {
        const p = points[i];
        tangent
          .subVectors(points[Math.min(i + 1, points.length - 1)], points[Math.max(i - 1, 0)])
          .normalize();
        u.crossVectors(tangent, up).normalize();
        v.crossVectors(u, tangent).normalize();
        const r = radius * (0.67 + 0.43 * Math.pow(1 - i / (points.length - 1), 3));
        for (let k = 0; k < sides; k++) {
          const x = Math.cos((k * tau) / sides),
            y = Math.sin((k * tau) / sides);
          const a = u.x * x + v.x * y,
            b = u.y * x + v.y * y,
            c = u.z * x + v.z * y;
          positions.setXYZ(i * sides + k, p.x + r * a, p.y + r * b, p.z + r * c);
          normals.setXYZ(i * sides + k, a, b, c);
        }
      }
      positions.needsUpdate = normals.needsUpdate = true;
    },
    extend(n: number, t: number) {
      geo.setDrawRange(0, Math.round((n - 1) * clamp(t)) * sides * 6);
    },
  };
}

export function campaignScene(canvas: HTMLCanvasElement, failed: () => void) {
  const renderer = new T.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
    powerPreference: 'low-power',
  });
  renderer.outputColorSpace = T.SRGBColorSpace;
  const scene = new T.Scene();
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 5000);
  camera.position.z = 2400;
  const env = studioSurfaces(renderer, scene);
  const { silver, chrome, graphite, ceramic, enamel } = env.palette;
  const bead = new T.SphereGeometry(1, 28, 18),
    hex = new T.IcosahedronGeometry(0.44, 1),
    diamond = new T.OctahedronGeometry(0.41, 0);
  const ring = new T.TorusGeometry(1, 0.021, 9, 120),
    fine = new T.TorusGeometry(1, 0.0065, 6, 128);
  const disk = new T.CylinderGeometry(1, 1, 1, 96),
    strut = new T.BoxGeometry(1, 1, 1);
  const objects: T.InstancedMesh[] = [];
  const item = (root: T.Object3D, geo: T.BufferGeometry, m: T.Material, scale = 1) => {
    const o = new T.Mesh(geo, m);
    o.scale.setScalar(scale);
    root.add(o);
    return o;
  };
  const level = (root: T.Group, material: T.Material, y: number, r: number, h: number) => {
    const o = item(root, disk, material);
    o.position.y = y;
    o.scale.set(r, h, r);
  };
  function hoop(root: T.Object3D, material: T.Material, r: number, rx: number, ry = 0, slim = false, y = 0) {
    const o = item(root, slim ? fine : ring, material, r);
    o.rotation.set(rx, ry, 0);
    o.position.y = y;
    return o;
  }
  const scratch = new T.Object3D();
  function marks(root: T.Group, material: T.Material, n: number, r: number, w: number, y: number) {
    const ticks = new T.InstancedMesh(strut, material, n);
    root.add(ticks);
    objects.push(ticks);
    for (let i = 0; i < n; i++) {
      const a = (tau * i) / n;
      scratch.position.set(r * Math.sin(a), y, r * Math.cos(a));
      scratch.rotation.set(0, a, 0);
      scratch.scale.set(0.012, 0.014, i % 5 ? w * 0.48 : w);
      scratch.updateMatrix();
      ticks.setMatrixAt(i, scratch.matrix);
    }
  }
  function aura(m: number) {
    return new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { hue: { value: new T.Color(m) }, opacity: { value: 0.9 } },
      vertexShader: `varying vec3 normalEye;void main(){normalEye=normalMatrix*normal;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `uniform vec3 hue;uniform float opacity;varying vec3 normalEye;
 void main(){vec3 n=normalize(normalEye);float edge=pow(1.-abs(n.z),2.0);float light=.45*exp(-pow(abs(n.x+n.y*.51+.4)*18.,2.))*smoothstep(.0,.8,n.y);
 float rim=.2*exp(-pow(abs(n.x+n.y*.63-.63)*28.,2.));
 gl_FragColor=vec4(mix(hue,vec3(1.),.23+light),(.044+.71*edge+light+rim)*opacity);
 #include <encodings_fragment>
 }`,
    });
  }
  const core = new T.Group(),
    base = new T.Group(),
    modelGroup = new T.Group(),
    orbits = new T.Group();
  scene.add(core, modelGroup);
  core.add(base, orbits);
  const active = basic(inks.mint),
    secondary = basic(inks.sky, 0.48),
    gimbal = basic(inks.mint, 0.86);
  const globe = item(core, bead, aura(inks.sky), 0.85);
  globe.position.z = -0.27;
  const energy = item(core, new T.IcosahedronGeometry(0.18, 2), luminous(inks.sky));
  const symbol = item(
    core,
    new T.IcosahedronGeometry(0.38, 0),
    new T.MeshBasicMaterial({ wireframe: true, color: inks.sky, transparent: true, opacity: 0.64 }),
  );
  const hoopA = hoop(orbits, secondary, 0.984, 0.46, 0.66, true);
  const hoopB = hoop(orbits, gimbal, 1.053, -0.72, -0.48, true);
  const hoopC = hoop(orbits, silver, 0.91, -1.43, 0.06, false);
  const hoopD = hoop(orbits, secondary, 1.128, 0.63, 0.82, true);
  const satellites = [hoopA, hoopB, hoopD].map((h, i) => {
    const p = item(h, bead, i === 1 ? chrome : active, 0.035);
    return p;
  });
  const horizon = new T.Group();
  core.add(horizon);
  const violet = basic(inks.violet, 0.68);
  hoop(horizon, violet, 1.19, 1.17, 0.27, true);
  hoop(horizon, active, 1.19, 1.165, 0.27, true, -0.029);
  level(base, graphite, -0.13, 0.788, 0.164);
  level(base, chrome, -0.031, 0.864, 0.061);
  level(base, enamel, 0.028, 0.824, 0.066);
  level(base, graphite, 0.083, 0.807, 0.064);
  level(base, chrome, 0.143, 0.675, 0.062);
  level(base, graphite, 0.185, 0.625, 0.042);
  level(base, ceramic, 0.209, 0.391, 0.06);
  level(base, graphite, 0.262, 0.34, 0.053);
  hoop(base, active, 0.778, pi / 2, 0, false, -0.143);
  hoop(base, silver, 0.826, pi / 2, 0, false, 0.103);
  hoop(base, active, 0.515, pi / 2, 0, true, 0.214);
  hoop(base, active, 0.337, pi / 2, 0, false, 0.283);
  marks(base, silver, 100, 0.743, 0.091, 0.117);
  // TorusGeometry walks longitudinal strips. Reorder triangles sector
  // by sector so a draw range represents a measured fraction of the dial.
  function arc(radius: number, tube: number, minor: number, steps: number) {
    const geo = new T.TorusGeometry(radius, tube, minor, steps);
    const index = geo.index!.array;
    const ordered: number[] = [];
    for (let j = 0; j < steps; j++)
      for (let i = 0; i < minor; i++)
        for (let k = 0; k < 6; k++) ordered.push(index[6 * (i * steps + j) + k]);
    return geo.setIndex(ordered);
  }
  const budgetArc = arc(1, 0.033, 10, 144);
  const used = item(base, budgetArc, basic(inks.mint));
  used.rotation.x = -pi / 2;
  used.scale.setScalar(0.93);
  used.position.y = 0.02;
  const held = item(base, budgetArc.clone(), basic(inks.amber));
  held.rotation.x = -pi / 2;
  held.scale.setScalar(0.93);
  held.position.y = 0.02;
  hoop(base, secondary, 0.93, pi / 2, 0, true, 0.018);
  const halo = hoop(base, gimbal, 1.16, pi / 2, 0, true, 0.01);
  const legs = Array.from({ length: 3 }, (_, i) => {
    const g = new T.Group();
    base.add(g);
    g.rotation.y = (tau * i) / 3;
    const bar = item(g, strut, silver);
    bar.position.set(0.53, 0.22, 0);
    bar.scale.set(0.092, 0.243, 0.11);
    bar.rotation.z = -0.24;
    const lamp = item(g, bead, active, 0.043);
    lamp.position.set(0.565, 0.358, 0);
    return g;
  });
  const floor = new T.Group();
  scene.add(floor);
  const haze = basic(0x7daacc, 0.16);
  for (const r of [0.66, 0.99, 1.065]) hoop(floor, haze, r, pi / 2, 0, true);
  marks(floor, haze, 108, 1.032, 0.058, 0.06);
  const molecule = moleculeKit();
  let radius = 1;
  const nodes = Array.from({ length: 6 }, () => {
    const root = new T.Group(),
      gyro = new T.Group(),
      arm = new T.Group();
    root.add(gyro, arm);
    scene.add(root);
    const hue = basic(inks.sky),
      inner = luminous(inks.sky),
      diffuse = basic(inks.sky, 0.44);
    const gem = item(gyro, diamond, inner);
    const result = item(gyro, hex, inner);
    const membrane = aura(inks.sky);
    const shell = item(root, bead, membrane, 0.704);
    shell.renderOrder = 2;
    hoop(root, hue, 0.765, 1.39, 0.34);
    hoop(root, silver, 0.822, 0.98, -0.52);
    hoop(arm, hue, 0.904, -0.55, 0.42, true);
    hoop(arm, diffuse, 0.959, 0.2, 0.08, true);
    [-1, 1].forEach((sign) => {
      const b = item(arm, bead, chrome, 0.097);
      b.position.set(0, 0.935 * sign, 0);
      return b;
    });
    const periphery = hoop(root, hue, 1.037, 0.05, -0.09, true);
    const cap = item(root, arc(1, 0.046, 8, 84), hue, 1.036);
    const rivets = Array.from({ length: 6 }, (_, i) => {
      const b = item(root, bead, hue, 0.043);
      b.position.set(0.94 * Math.cos((i * tau) / 6), 0.94 * Math.sin((i * tau) / 6), 0.017);
      return b;
    });
    const stem = guide(),
      jacket = guide();
    const cord = item(scene, stem.geo, hue),
      sheath = item(scene, jacket.geo, diffuse);
    cord.frustumCulled = sheath.frustumCulled = false;
    const emitter = item(scene, bead, hue, 3);
    const trail = new T.InstancedMesh(bead, hue, 17);
    trail.frustumCulled = false;
    scene.add(trail);
    objects.push(trail);
    const samples = Array.from({ length: 73 }, () => new T.Vector3());
    return {
      root,
      gyro,
      arm,
      hue,
      inner,
      diffuse,
      membrane,
      gem,
      result,
      cap,
      rivets,
      periphery,
      stem,
      jacket,
      cord,
      sheath,
      emitter,
      trail,
      samples,
      id: '',
      birth: 0,
      changed: 0,
    };
  });
  let raf = 0,
    disposed = false,
    inView = true,
    view: View | undefined;
  let motionAt = 0;
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const previous = new Map<string, { birth: number; changed: number; stage: string }>();
  function update(v: View) {
    const { layout: l, project: p, frame: f } = v;
    if (!view || view.layout.width !== l.width || view.layout.height !== l.height) {
      renderer.setPixelRatio(
        Math.min(Math.max(devicePixelRatio, 1.5), 2, Math.sqrt(3800000 / (l.width * l.height))),
      );
      renderer.setSize(l.width, l.height, false);
      Object.assign(camera, {
        left: -l.width * 0.5,
        right: l.width * 0.5,
        top: l.height * 0.5,
        bottom: -l.height * 0.5,
      });
      camera.updateProjectionMatrix();
    }
    const changed =
      view?.project.id !== p.id || view?.frame.id !== f.id || view.hot !== v.hot || view.mode !== v.mode;
    const now = performance.now();
    if (view?.project.id !== p.id) previous.clear();
    if (changed) motionAt = now;
    if (v.model !== view?.model) {
      modelGroup.clear();
      if (v.model) {
        const { root, atoms } = molecule.make(v.model);
        radius = Math.max(0.01, ...atoms.map((a) => a.position.length() + a.scale.x));
        modelGroup.add(root);
      }
    }
    if (v.frame.id !== view?.frame.id || v.project.id !== view?.project.id) {
      const old = new Map(previous);
      previous.clear();
      for (const [i, b] of f.branches.entries()) {
        const before = old.get(b.id);
        previous.set(b.id, {
          stage: b.stage,
          birth: before?.birth ?? (view && f.at >= view.frame.at ? now + (i % 3) * 115 : 0),
          changed: before?.stage === b.stage ? before.changed : now,
        });
      }
    }
    view = v;
    const x = l.center.x - l.width * 0.5,
      y = l.height * 0.5 - l.center.y;
    core.position.set(x, y, 58);
    core.scale.setScalar(l.radius);
    base.position.set(0, -0.831, 0.03);
    base.rotation.set(0.397 + v.angle.pitch * 0.115, v.angle.yaw * 0.37 + 0.22, 0);
    floor.position.set(x, y - 0.866 * l.radius, -414);
    floor.scale.set(1.59 * l.radius, l.radius * 0.48, 1.26 * l.radius);
    floor.rotation.x = 0.49;
    modelGroup.position.set(x, y + l.radius * 0.024, l.radius + 91);
    modelGroup.scale.setScalar((0.832 * l.radius) / radius);
    const hot = f.branches.find((b) => b.id === v.hot);
    const ink = hot ? inks[tone(hot)] : inks.sky;
    active.color.set(ink);
    gimbal.color.set(ink);
    secondary.color.set(v.day ? 0x2982b5 : 0x56bcfa);
    haze.color.set(v.day ? 0x48708f : 0x92daff);
    globe.visible = true;
    energy.visible = symbol.visible = !v.model;
    modelGroup.visible = !!v.model;
    const bucket = Math.max(1, f.budgetCents ?? p.budgetCents);
    const segments = used.geometry.index!.count;
    const a = (Math.round(clamp(f.committedCents / bucket) * 144) * segments) / 144;
    const b = (Math.round(clamp((f.committedCents + f.reservedCents) / bucket) * 144) * segments) / 144;
    used.geometry.setDrawRange(0, a);
    held.geometry.setDrawRange(a, b - a);
    nodes.forEach((n, i) => {
      const t = l.tips[i];
      n.root.visible = n.emitter.visible = n.cord.visible = n.sheath.visible = n.trail.visible = !!t;
      if (!t) return;
      const branch = t.branch;
      const memo = previous.get(t.id);
      n.birth = memo?.birth ?? 0;
      n.changed = memo?.changed ?? 0;
      n.id = t.id;
      n.root.position.set(t.x - l.width * 0.5, l.height * 0.5 - t.y, t.z + 122);
      const c = inks[tone(branch)],
        selected = t.id === v.hot;
      n.hue.color.set(c);
      if (v.day) n.hue.color.multiplyScalar(0.61);
      n.inner.color.set(c);
      n.inner.emissive.set(c);
      n.diffuse.color.copy(n.hue.color);
      n.membrane.uniforms.hue.value.set(c);
      n.membrane.uniforms.opacity.value = selected ? 1 : 0.78;
      n.diffuse.opacity = branch.stage === 'retired' ? 0.086 : selected ? 0.24 : 0.147;
      n.gem.visible = !experimentId(branch);
      n.result.visible = !n.gem.visible;
      n.rivets.forEach((o) => (o.visible = selected));
      n.periphery.visible = selected || branch.stage === 'winner';
      n.cap.visible = v.mode === 'budget' || selected;
      const fraction =
        v.mode === 'budget' ? branch.allocationCents / bucket : branch.exact / Math.max(1, branch.steps);
      n.cap.geometry.setDrawRange(0, Math.round(clamp(fraction) * 84) * 48);
      n.cap.rotation.z = pi / 2;
      const path = l.veins[i];
      path.points.forEach((point, j) =>
        n.samples[j].set(point.x - l.width * 0.5, l.height * 0.5 - point.y, point.z - 110),
      );
      const pts = n.samples.slice(0, path.points.length);
      const thickness = Math.min(4, t.r * 0.092) * (path.selected ? 1.12 : 0.76);
      n.stem.write(pts, thickness);
      n.jacket.write(pts, thickness * 2.8);
    });
    request();
  }
  function request() {
    if (!raf && !disposed && inView && !document.hidden) raf = requestAnimationFrame(paint);
  }
  function paint(now: number) {
    raf = 0;
    if (disposed || !inView || !view || document.hidden) return;
    const { frame: f, layout: l, angle, historical } = view;
    const age = calm.matches ? Infinity : now - motionAt;
    const elapsed = smooth(age / 6400);
    const lift = 1 - smooth(age / 930);
    const active = f.state !== 'stopped' && f.state !== 'paused' && f.state !== 'achieved' && !historical;
    const animating = age < 6400;
    modelGroup.rotation.set(0.075 + angle.pitch, angle.yaw + 0.17 - lift * 0.18, -0.06);
    orbits.rotation.set(angle.pitch * 0.36, angle.yaw * 0.32, 0.28 + 0.26 * elapsed);
    satellites.forEach((s, i) =>
      s.position.set(Math.cos(elapsed * 2.1 + 2 * i), Math.sin(elapsed * 2.1 + 2 * i), 0),
    );
    horizon.rotation.y = 0.35 + angle.yaw * 0.42;
    symbol.rotation.set(0.3, angle.yaw + elapsed, 0.61);
    energy.rotation.y = elapsed * 1.58;
    halo.scale.setScalar(1.08 + lift * 0.245);
    gimbal.opacity = 0.56 + lift * 0.29;
    legs.forEach((o, i) => (o.position.y = 0.033 * lift * (i % 2 ? 1 : -1)));
    nodes.forEach((n, i) => {
      const t = l.tips[i];
      if (!t) return;
      const path = l.veins[i],
        b = t.branch,
        retired = b.stage === 'retired';
      const birth = calm.matches || !n.birth ? Infinity : now - n.birth;
      const reach = smooth(birth / 710);
      const growth = smooth((birth - 466) / 502);
      const hot = view!.hot === n.id;
      const pulse = calm.matches ? 0 : 1 - smooth((now - n.changed) / 1260);
      n.root.visible = growth > 0.001;
      n.root.scale.setScalar(t.r * growth * (1 + 0.05 * pulse));
      n.gyro.rotation.set(0.5 + angle.pitch, 0.7 + 0.91 * i + elapsed * 1.63 + angle.yaw, 0.52);
      n.arm.rotation.set(
        0.17,
        0.4 * Math.sin(i + elapsed) + 0.15 * angle.pitch,
        i * 0.78 + (retired ? 0.126 : elapsed * 0.8),
      );
      n.inner.emissiveIntensity = retired ? 0.03 : 0.18 + 0.33 * pulse;
      n.stem.extend(path.points.length, reach);
      n.jacket.extend(path.points.length, reach);
      const show =
        reach < 1 ||
        (animating &&
          active &&
          !retired &&
          (hot || b.stage === 'sending' || b.stage === 'verifying' || b.stage === 'reserved'));
      n.trail.visible = n.emitter.visible = show;
      if (!show) return;
      const end = reach < 1 ? reach : (age / 2450 + i * 0.171) % 1;
      const point = (u: number, obj: T.Object3D) => {
        const p = clamp(u) * (path.points.length - 1),
          k = Math.min(path.points.length - 2, Math.floor(p));
        obj.position.copy(n.samples[k]).lerp(n.samples[k + 1], p - k);
        obj.position.z += 6;
      };
      point(end, n.emitter);
      n.emitter.scale.setScalar(Math.min(t.r * 0.18, 4.46));
      for (let q = 0; q < 17; q++) {
        point(end - (q + 1) * 0.007, scratch);
        scratch.scale.setScalar((1 - q / 17) * Math.min(t.r * 0.146, 3.28));
        scratch.updateMatrix();
        n.trail.setMatrixAt(q, scratch.matrix);
      }
      n.trail.instanceMatrix.needsUpdate = true;
    });
    try {
      renderer.render(scene, camera);
    } catch {
      failed();
      return;
    }
    if (animating) request();
  }
  const observer = new IntersectionObserver(([e]) => {
    inView = e.isIntersecting;
    request();
  });
  observer.observe(canvas);
  canvas.addEventListener('webglcontextlost', failed);
  document.addEventListener('visibilitychange', request);
  return {
    update,
    dispose() {
      disposed = true;
      observer.disconnect();
      cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', request);
      canvas.removeEventListener('webglcontextlost', failed);
      modelGroup.clear();
      molecule.dispose();
      const assets = new Set<T.Material | T.BufferGeometry>();
      scene.traverse((o) => {
        if (o instanceof T.Mesh) {
          assets.add(o.geometry);
          assets.add(o.material);
        }
      });
      Object.values(env.palette).forEach((m) => assets.delete(m));
      for (const a of assets) a.dispose();
      objects.forEach((a) => a.dispose());
      env.dispose();
      renderer.dispose();
      queueMicrotask(() => {
        if (!canvas.isConnected && !renderer.getContext().isContextLost()) renderer.forceContextLoss();
      });
    },
  };
}
