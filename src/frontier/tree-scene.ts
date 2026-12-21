import * as T from 'three';
import { studioSurfaces } from '../research-space/instrument-surfaces';
import { moleculeKit } from '../research-space/molecules';
import type { SpatialModel } from '../spatial/model';
import { clamp, pigments, type Angle, type Layout, type Item, type Point } from './tree-layout';
export interface SceneView {
  layout: Layout;
  view: Angle;
  models: Map<string, SpatialModel>;
  fresh: string[];
  day: boolean;
  paused: boolean;
}
const pi = Math.PI,
  tau = 2 * pi;
const dye = (color: number, opacity = 1) =>
  new T.MeshBasicMaterial({ color, opacity, depthWrite: opacity === 1, transparent: opacity < 1 });
const crystal = (color: number) =>
  new T.MeshStandardMaterial({
    color,
    roughness: 0.2,
    metalness: 0.38,
    emissive: color,
    emissiveIntensity: 0.27,
    flatShading: true,
    envMapIntensity: 2.35,
  });

function optical(color: number) {
  return new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { tint: { value: new T.Color(color) }, power: { value: 1 } },
    vertexShader: `varying vec3 n;varying vec3 eye;void main(){vec4 p=modelViewMatrix*vec4(position,1.);eye=-p.xyz;n=normalMatrix*normal;gl_Position=projectionMatrix*p;}`,
    fragmentShader: `varying vec3 n;varying vec3 eye;uniform vec3 tint;uniform float power;
  void main(){
   vec3 N=normalize(n);
   float rim=pow(1.-clamp(abs(dot(normalize(eye),N)),0.,1.),2.);
   float light=exp(-pow(21.*abs(N.x+N.y*.29+.47),2.))*.62*smoothstep(-.6,.49,N.y)+exp(-pow(29.*abs(N.x-.56),2.))*.4;
   gl_FragColor=vec4(mix(tint,vec3(1.),.17+rim*.61+light),min(1.,.054+rim*.69+light)*power);
   #include <encodings_fragment>
  }`,
  });
}

// A tapered light conductor in perspective. The jacket and moving pulse
// share a dynamic mesh so their paths remain continuous during camera motion.
function fiber() {
  const geo = new T.BufferGeometry();
  const sides = 8,
    segments = 44;
  const coord = new T.BufferAttribute(new Float32Array((segments + 1) * sides * 3), 3).setUsage(
    T.DynamicDrawUsage,
  );
  const uv = [],
    indices = [];
  for (let i = 0; i <= segments; i++)
    for (let j = 0; j < sides; j++) {
      uv.push(i / segments, j / sides);
      if (i === segments) continue;
      const a = i * sides + j,
        b = i * sides + ((j + 1) % sides);
      indices.push(a, a + sides, b, b, a + sides, b + sides);
    }
  geo.setAttribute('position', coord);
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  geo.setIndex(indices);
  const material = new T.ShaderMaterial({
    side: T.DoubleSide,
    transparent: true,
    depthWrite: false,
    uniforms: {
      ink: { value: new T.Color() },
      cut: { value: 1 },
      signal: { value: -1 },
      strength: { value: 1 },
    },
    vertexShader: `varying vec2 q;void main(){q=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: `varying vec2 q;uniform vec3 ink;uniform float cut,signal,strength;
  void main(){
    if(q.x>cut)discard;
    float stem=.5+.5*cos((q.y+.01)*12.566371);
    float gloss=pow(stem,3.);
    float wave=smoothstep(0.,1.,1.-abs(q.x-signal)*10.);
    vec3 color=mix(ink,vec3(1.),.43*gloss+.55*wave);
    gl_FragColor=vec4(color,min(.99,(.14+.5*stem+.23*gloss)*strength+wave*.84));
    #include <encodings_fragment>
  }`,
  });
  const tube = new T.Mesh(geo, material);
  tube.frustumCulled = false;
  const positions = Array.from({ length: segments + 1 }, () => new T.Vector3());
  const dir = new T.Vector3(),
    up = new T.Vector3(),
    v = new T.Vector3(),
    eye = new T.Vector3(0, 0, 1);
  function shape(r: number) {
    for (let i = 0; i <= segments; i++) {
      const c = positions[i];
      dir.subVectors(positions[Math.min(i + 1, segments)], positions[Math.max(i - 1, 0)]).normalize();
      up.crossVectors(dir, eye).normalize();
      v.crossVectors(up, dir).normalize();
      const radius = r * (0.711 + 0.44 * (1 - i / segments) ** 3);
      for (let j = 0; j < sides; j++) {
        const x = Math.sin((j * tau) / sides) * radius,
          y = Math.cos((j * tau) / sides) * radius;
        coord.setXYZ(
          i * sides + j,
          c.x + x * up.x + y * v.x,
          c.y + x * up.y + y * v.y,
          c.z + x * up.z + y * v.z,
        );
      }
    }
    coord.needsUpdate = true;
  }
  return { tube, positions, shape, u: material.uniforms };
}
export function openTree(canvas: HTMLCanvasElement, fallback: () => void) {
  const renderer = new T.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
    powerPreference: 'low-power',
  });
  renderer.outputColorSpace = T.SRGBColorSpace;
  const camera = new T.PerspectiveCamera(37, 1, 0.1, 6200),
    scene = new T.Scene();
  const studio = studioSurfaces(renderer, scene);
  const { graphite, chrome, ceramic, silver, enamel, copper } = studio.palette;
  const kit = moleculeKit();
  const sphere = new T.SphereGeometry(1, 26, 18),
    rod = new T.BoxGeometry(1, 1, 1),
    diamond = new T.OctahedronGeometry(1),
    bevel = new T.IcosahedronGeometry(1, 1);
  const tube = new T.CylinderGeometry(1, 1, 1, 48),
    hex = new T.CylinderGeometry(1, 1, 1, 6),
    ring = new T.TorusGeometry(1, 0.022, 8, 112),
    skinny = new T.TorusGeometry(1, 0.008, 6, 104);
  const web = new T.TorusGeometry(1, 0.033, 6, 6),
    lozenge = new T.TorusGeometry(1, 0.039, 6, 4);
  const dummy = new T.Object3D(),
    tint = new T.Color();
  const clones: T.InstancedMesh[] = [];
  function piece(p: T.Object3D, g: T.BufferGeometry, m: T.Material, r = 1, x = 0, y = 0, z = 0) {
    const o = new T.Mesh(g, m);
    p.add(o);
    o.scale.setScalar(r);
    o.position.set(x, y, z);
    return o;
  }
  function line(
    p: T.Object3D,
    m: T.Material,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
  ) {
    const o = piece(p, rod, m, 1, x, y, z);
    o.scale.set(w, h, d);
    return o;
  }
  function layer(p: T.Object3D, m: T.Material, y: number, r: number, h: number, facets = false) {
    const o = piece(p, facets ? hex : tube, m, 1, 0, y, 0);
    o.scale.set(r, h, r);
    return o;
  }
  function graduations(root: T.Group, m: T.Material, r: number, count: number) {
    const ticks = new T.InstancedMesh(rod, m, count);
    for (let i = 0; i < count; i++) {
      const a = (i * tau) / count;
      dummy.position.set(r * Math.sin(a), r * Math.cos(a), 0);
      dummy.rotation.set(0, 0, -a);
      dummy.scale.set(0.014, i % 6 ? 0.047 : 0.103, 0.028);
      dummy.updateMatrix();
      ticks.setMatrixAt(i, dummy.matrix);
    }
    root.add(ticks);
    clones.push(ticks);
  }
  function build(n: Item) {
    const base = new T.Group(),
      head = new T.Group(),
      axis = new T.Group(),
      sample = new T.Group();
    scene.add(base);
    base.add(head, sample);
    head.add(axis);
    const hue = pigments[n.icon];
    const beam = dye(hue),
      lit = crystal(hue),
      shell = optical(hue),
      wash = dye(hue, 0.5);
    const halo = piece(base, skinny, wash, 1.045);
    const vacant = new T.Group();
    axis.add(vacant);
    if (n.icon === 'paper') {
      for (let i = 0; i < 3; i++) {
        const page = new T.Group();
        axis.add(page);
        page.position.set((i - 1) * 0.13, 0.064 * (i - 1), i * 0.225);
        page.rotation.z = (i - 1) * 0.159;
        line(page, i === 2 ? ceramic : i === 1 ? enamel : lit, 0, 0, 0, 1.092, 1.38, 0.091);
        line(page, i === 2 ? lit : chrome, -0.505, 0, 0.062, 0.092, 1.37, 0.048);
        if (i === 2) {
          line(page, graphite, -0.083, 0.48, 0.064, 0.66, 0.102, 0.022);
          for (let j = 0; j < 3; j++)
            line(
              page,
              graphite,
              j === 2 ? -0.062 : 0.05,
              0.273 - j * 0.135,
              0.066,
              j === 2 ? 0.63 : 0.83,
              0.042,
              0.018,
            );
          for (let j = 0; j < 4; j++)
            line(
              page,
              j === 2 ? lit : enamel,
              -0.254 + 0.19 * j,
              -0.448 + j * 0.029,
              0.066,
              0.12,
              0.18 + 0.058 * j,
              0.025,
            );
        }
      }
    } else if (n.icon === 'patent') {
      axis.rotation.x = pi * 0.5;
      layer(axis, graphite, 0, 0.954, 0.28, true);
      layer(axis, copper, 0.154, 0.94, 0.136, true);
      layer(axis, graphite, 0.24, 0.838, 0.046, true);
      layer(axis, lit, 0.277, 0.713, 0.043, true);
      layer(axis, enamel, 0.304, 0.621, 0.046, true);
      piece(axis, diamond, lit, 0.456, 0, 0.378, 0).rotation.y = 0.35;
      for (let i = 0; i < 6; i++)
        piece(
          axis,
          sphere,
          ceramic,
          0.048,
          0.766 * Math.cos((i * tau) / 6),
          0.297,
          0.766 * Math.sin((i * tau) / 6),
        );
    } else if (n.icon === 'experiment') {
      layer(axis, silver, -0.703, 0.602, 0.125);
      layer(axis, graphite, -0.597, 0.55, 0.092);
      layer(axis, shell, -0.014, 0.51, 1.186);
      layer(axis, lit, -0.333, 0.396, 0.487);
      layer(axis, beam, -0.072, 0.428, 0.032);
      layer(axis, chrome, 0.578, 0.52, 0.093);
      layer(axis, graphite, 0.732, 0.592, 0.209);
      layer(axis, beam, 0.852, 0.535, 0.046);
      for (let i = 0; i < 4; i++)
        line(axis, ceramic, -0.107, 0.077 + i * 0.092, 0.482, i === 0 ? 0.33 : 0.18, 0.021, 0.035);
    } else if (n.icon === 'finding') {
      // Interlocking faceted crystal suspension, separate from source seals.
      piece(head, lozenge, chrome, 1.002);
      piece(head, lozenge, beam, 0.895, 0, 0, 0.028);
      piece(axis, bevel, shell, 0.696);
      piece(axis, diamond, lit, 0.56).rotation.z = 0.164;
      const orbit = piece(axis, ring, beam, 0.769);
      orbit.rotation.set(0.86, 0.28, 0.27);
      const counter = piece(axis, skinny, chrome, 0.851);
      counter.rotation.set(-0.6, -0.4, -0.2);
      for (let i = 0; i < 4; i++) {
        const x = 0.939 * Math.cos(i * pi * 0.5),
          y = 0.939 * Math.sin(i * pi * 0.5);
        piece(head, bevel, silver, 0.111, x, y, 0.039);
        piece(head, sphere, beam, 0.055, x, y, 0.127);
      }
    } else {
      const primary = piece(head, ring, beam, 0.988);
      primary.rotation.set(-0.19, -0.14, 0.245);
      const guide = piece(head, skinny, chrome, 1.035);
      guide.rotation.set(0.432, 0.366, -0.19);
      const rotors = new T.Group();
      axis.add(rotors);
      graduations(rotors, chrome, 1.025, 48);
      for (const sign of [-1, 1]) {
        piece(rotors, sphere, beam, 0.042, 0.979 * sign, 0, 0.041);
        const bracket = line(rotors, silver, 0, 0.979 * sign, 0.011, 0.213, 0.055, 0.041);
        bracket.rotation.z = 0.04 * sign;
      }
      piece(vacant, web, wash, 0.311);
      piece(vacant, web, wash, 0.459).rotation.z = 0.46;
    }
    return {
      base,
      head,
      axis,
      sample,
      beam,
      lit,
      shell,
      wash,
      halo,
      vacant,
      model: undefined as SpatialModel | undefined,
    };
  }
  const pieces = new Map<string, ReturnType<typeof build>>(),
    cables = new Map<string, ReturnType<typeof fiber>>();
  const packets = new T.InstancedMesh(sphere, dye(0xffffff, 0.96), 720);
  packets.frustumCulled = false;
  scene.add(packets);
  clones.push(packets);
  // A purely decorative seed for an empty dataset. No labels, synthetic
  // observations or identifiers are added before the first source arrives.
  const cloud = new T.Group();
  scene.add(cloud);
  const particles = new T.InstancedMesh(bevel, dye(0xffffff, 0.59), 360);
  cloud.add(particles);
  clones.push(particles);
  for (let i = 0; i < 360; i++) {
    const k = i % 60,
      a = ((i % 6) * tau) / 6 + taper(k) * 0.7;
    const phase = i * 2.399,
      offset = Math.sin(phase) * 0.109;
    const r = 0.145 + 0.021 * k + offset;
    dummy.position.set(Math.cos(a) * r, Math.sin(a) * r, 0.59 * Math.sin(phase) + 0.47 * Math.cos(i * 0.045));
    dummy.scale.setScalar((i % 11 === 0 ? 0.018 : 0.0065) * (0.91 + 0.26 * Math.sin(i)));
    dummy.updateMatrix();
    particles.setMatrixAt(i, dummy.matrix);
    particles.setColorAt(
      i,
      tint.set(i % 3 === 1 ? pigments.paper : i % 3 === 2 ? pigments.finding : pigments.design),
    );
  }
  function taper(k: number) {
    return Math.cos(k * 0.17) + 0.04 * k;
  }
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let raf = 0,
    visible = true,
    disposed = false,
    current: SceneView | undefined,
    changed = 0;
  const intro = new Map<string, number>();
  let freeze: number | undefined;
  function projected(out: T.Vector3, p: Point, zShift = 0) {
    const z = p.z + zShift,
      scale = 1 - z / camera.position.z;
    const { width, height } = current!.layout;
    out.set((p.x - width / 2) * scale, (height / 2 - p.y) * scale, z);
    return scale;
  }
  function update(v: SceneView) {
    const prior = current;
    current = v;
    const { layout: l, day } = v;
    if (!prior || l.width !== prior.layout.width || l.height !== prior.layout.height) {
      glSize(l.width, l.height);
    }
    const now = performance.now();
    if (v.paused && freeze === undefined) freeze = now;
    if (!v.paused && freeze !== undefined) {
      changed += now - freeze;
      for (const [id, stamp] of intro) intro.set(id, stamp + now - freeze);
      freeze = undefined;
    }
    const fresh = new Set(v.fresh),
      oldIds = new Set(prior?.layout.spots.map((o) => o.n.id));
    if (
      !prior ||
      l.spots.some(
        (s) =>
          !oldIds.has(s.n.id) || s.selected !== prior?.layout.spots.find((t) => t.n.id === s.n.id)?.selected,
      ) ||
      v.fresh.some((id) => !prior.fresh.includes(id))
    )
      changed = now;
    if (motion.matches) intro.clear();
    cloud.visible = !l.spots.length;
    cloud.scale.setScalar(Math.min(l.width, l.height) * 0.408);
    const occupied = new Set(l.spots.map((s) => s.n.id));
    for (const id of intro.keys()) if (!occupied.has(id)) intro.delete(id);
    for (const m of pieces.values()) m.base.visible = false;
    for (const b of cables.values()) b.tube.visible = false;
    for (const s of l.spots) {
      const { n } = s;
      const key = n.icon + '|' + n.id;
      let m = pieces.get(key);
      if (!m) {
        m = build(n);
        pieces.set(key, m);
      }
      if (
        !v.paused &&
        !motion.matches &&
        fresh.has(n.id) &&
        (!prior?.fresh.includes(n.id) || !oldIds.has(n.id))
      )
        intro.set(n.id, now);
      const size = projected(m.base.position, s);
      m.base.visible = s.r > 0;
      m.base.scale.setScalar(size * s.r);
      const color = pigments[n.icon];
      m.beam.color.set(color);
      m.lit.color.set(color);
      m.lit.emissive.set(color);
      m.wash.color.set(color);
      m.shell.uniforms.tint.value.set(color);
      if (day) m.beam.color.multiplyScalar(0.624);
      m.halo.visible = s.selected;
      const model = n.smiles ? v.models.get(n.smiles) : undefined;
      if (m.model !== model) {
        m.sample.clear();
        if (model) {
          const { root, atoms } = kit.make(model);
          const radius = Math.max(0.01, ...atoms.map((a) => a.position.length() + a.scale.x));
          root.scale.setScalar(0.838 / radius);
          m.sample.add(root);
        }
        m.model = model;
      }
      m.vacant.visible = !model;
    }
    for (const wire of l.links) {
      let b = cables.get(wire.key);
      if (!b) {
        b = fiber();
        scene.add(b.tube);
        cables.set(wire.key, b);
      }
      const t = l.spots.find((s) => s.n.id === wire.to)!;
      const color = pigments[t.n.icon];
      b.tube.visible = true;
      b.u.ink.value.set(color);
      if (day) b.u.ink.value.multiplyScalar(0.53);
      b.u.strength.value = wire.lit ? 0.974 : 0.291;
      const width = clamp(t.r * 0.098, 1.22, 4.25) * (wire.lit ? 1.17 : 0.65);
      wire.points.forEach((p, i) => projected(b!.positions[i], p, -t.r * 0.95));
      b.shape(width);
    }
    // Bound the GPU cache when switching between large unrelated corpora.
    // Shared studio assets and molecule geometry live for the whole viewport.
    if (pieces.size > 34)
      for (const [key, m] of pieces)
        if (!m.base.visible) {
          m.sample.clear();
          scene.remove(m.base);
          m.base.traverse((o) => {
            if (o instanceof T.InstancedMesh) {
              o.dispose();
              const i = clones.indexOf(o);
              if (i !== -1) clones.splice(i, 1);
            }
          });
          m.shell.dispose();
          m.wash.dispose();
          m.lit.dispose();
          m.beam.dispose();
          pieces.delete(key);
        }
    if (cables.size > 64)
      for (const [key, b] of cables)
        if (!b.tube.visible) {
          scene.remove(b.tube);
          b.tube.geometry.dispose();
          b.tube.material.dispose();
          cables.delete(key);
        }
    wake();
  }
  function glSize(w: number, h: number) {
    renderer.setPixelRatio(Math.min(2, Math.max(1.47, devicePixelRatio), Math.sqrt(3600000 / (w * h))));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.position.z = (h * 0.5) / Math.tan((camera.fov * pi) / 360);
    camera.updateProjectionMatrix();
  }
  function wake() {
    if (!raf && !disposed && visible && !document.hidden) raf = requestAnimationFrame(draw);
  }
  function draw(now: number) {
    raf = 0;
    if (!current || disposed || !visible || document.hidden) return;
    const { layout: l, paused, view } = current;
    const stamp = freeze ?? now;
    const age = motion.matches ? Infinity : Math.max(0, stamp - changed);
    const ease = 1 - (1 - clamp(age / 4700)) ** 3;
    const moving = age < 4700;
    cloud.rotation.set(0.145 * Math.sin(ease), 0.18, 0.162 * ease);
    let count = 0;
    for (const s of l.spots) {
      const a = pieces.get(s.n.icon + '|' + s.n.id)!;
      const born = intro.get(s.n.id);
      const t = born && moving ? clamp((stamp - born - (s.n.kind === 'design' ? 209 : 0)) / 864) : 1;
      const grow = 1 - (1 - clamp((t - 0.35) * 1.53)) ** 3;
      a.head.scale.setScalar(Math.max(0.001, grow));
      a.sample.scale.setScalar(Math.max(0.001, grow));
      a.head.rotation.set(
        0.13 + view.elevation * 0.135,
        0.25 * Math.sin(view.yaw + s.z * 0.017),
        0.04 * Math.sin(s.z),
      );
      if (s.n.kind === 'finding') a.axis.rotation.set(0.38 + view.elevation, 0.88 * ease + view.yaw, 0.29);
      else if (s.n.kind === 'design') a.axis.rotation.z = 0.54 * ease;
      else
        a.axis.rotation.y = (s.n.icon === 'patent' ? 0.16 : -0.201) + 0.22 * Math.sin(view.yaw + s.z * 0.06);
      a.sample.rotation.set(view.elevation + 0.065, view.yaw + 0.151 * ease, -0.037);
      a.lit.emissiveIntensity = s.glow ? 0.32 : 0.086;
      a.halo.scale.setScalar(1.071 + 0.185 * (1 - ease));
      a.wash.opacity = 0.34 + 0.56 * (1 - ease);
    }
    for (const [i, wire] of l.links.entries()) {
      const b = cables.get(wire.key)!;
      const born = intro.get(wire.to),
        start = born && moving ? clamp((stamp - born) / 822) : 1;
      const progress =
        start < 1 ? clamp(start * 1.34) : moving && wire.lit ? (age / 2480 + 0.219 * i) % 1 : -1;
      b.u.cut.value = start < 1 ? progress : 1;
      b.u.signal.value = progress;
      if (progress < 0) continue;
      const s = l.spots.find((p) => p.n.id === wire.to)!;
      tint.set(pigments[s.n.icon]);
      for (let j = 0; j < 9; j++) {
        const t = progress - 0.008 * j;
        if (t < 0 || count >= 720) break;
        const k = Math.min(43, Math.floor(t * 44));
        dummy.position.copy(b.positions[k]).lerp(b.positions[k + 1], t * 44 - k);
        dummy.position.z += 2.8;
        dummy.scale.setScalar((1 - j / 9) * clamp(0.108 * s.r, 1.68, 4));
        dummy.updateMatrix();
        packets.setMatrixAt(count, dummy.matrix);
        packets.setColorAt(count++, tint);
      }
    }
    packets.count = count;
    if (count) {
      packets.instanceMatrix.needsUpdate = true;
      packets.instanceColor!.needsUpdate = true;
    }
    try {
      renderer.render(scene, camera);
    } catch {
      fallback();
      return;
    }
    if (moving && !paused) wake();
  }
  const observer = new IntersectionObserver(([e]) => {
    visible = e.isIntersecting;
    wake();
  });
  observer.observe(canvas);
  canvas.addEventListener('webglcontextlost', fallback);
  document.addEventListener('visibilitychange', wake);
  return {
    update,
    dispose() {
      disposed = true;
      observer.disconnect();
      cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', wake);
      canvas.removeEventListener('webglcontextlost', fallback);
      for (const m of pieces.values()) m.sample.clear();
      kit.dispose();
      const assets = new Set<T.Material | T.BufferGeometry>([
        sphere,
        rod,
        diamond,
        bevel,
        tube,
        hex,
        ring,
        skinny,
        web,
        lozenge,
      ]);
      scene.traverse((o) => {
        if (o instanceof T.Mesh) {
          assets.add(o.geometry);
          assets.add(o.material);
        }
      });
      for (const m of pieces.values()) for (const x of [m.shell, m.beam, m.lit, m.wash]) if (x) assets.add(x);
      Object.values(studio.palette).forEach((m) => assets.delete(m));
      assets.forEach((x) => x.dispose());
      clones.forEach((o) => o.dispose());
      studio.dispose();
      renderer.dispose();
      queueMicrotask(() => {
        if (!canvas.isConnected && !renderer.getContext().isContextLost()) renderer.forceContextLoss();
      });
    },
  };
}
