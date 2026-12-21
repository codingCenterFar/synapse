import * as T from 'three';
import { moleculeKit } from '../research-space/molecules';
import { studioSurfaces } from '../research-space/instrument-surfaces';
import type { SpatialModel } from '../spatial/model';
import {
  clamp,
  shades,
  tint,
  type Angle,
  type GraphLayout,
  type KNode,
  type Position,
  type TreeLens,
} from './knowledge-tree-layout';

type SceneProps = {
  project: string;
  frame: string;
  at: number;
  layout: GraphLayout;
  models: Map<string, SpatialModel>;
  lens: TreeLens;
  view: Angle;
  day: boolean;
  historical: boolean;
};
const pi = Math.PI,
  tau = pi * 2;
const solid = (color: number, opacity = 1) =>
  new T.MeshBasicMaterial({ color, opacity, transparent: opacity < 1, depthWrite: opacity === 1 });
const luminary = (color: number) =>
  new T.MeshStandardMaterial({
    color,
    emissive: color,
    roughness: 0.17,
    metalness: 0.31,
    envMapIntensity: 2.86,
    emissiveIntensity: 0.27,
    flatShading: true,
  });
function shell() {
  return new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { hue: { value: new T.Color(0x94c8ff) } },
    vertexShader: `varying vec3 N;varying vec3 V;
  void main(){vec4 p=modelViewMatrix*vec4(position,1.);N=normalMatrix*normal;V=-p.xyz;gl_Position=projectionMatrix*p;}`,
    fragmentShader: `uniform vec3 hue;varying vec3 N;varying vec3 V;
  void main(){vec3 n=normalize(N);float edge=pow(1.-clamp(abs(dot(n,normalize(V))),0.,1.),2.);
   float line=exp(-pow(abs(n.x+.34+n.y*.62)*18.,2.))*.5*smoothstep(-.25,.55,n.y);
   line+=.24*exp(-pow(abs(n.x-.39-n.y*.49)*23.,2.));
   gl_FragColor=vec4(mix(hue,vec3(1.),.16+edge*.64+line),.074+.82*edge+line);
   #include <encodings_fragment>
  }`,
  });
}

// A shared index topology across all glass veins. The screen projection
// follows the endpoint cameras while each spine has its own non-planar bend.
const resolution = 36,
  facets = 8;
function conduit() {
  const geometry = new T.BufferGeometry();
  const positions = new T.BufferAttribute(new Float32Array((resolution + 1) * facets * 3), 3).setUsage(
    T.DynamicDrawUsage,
  );
  const along = [],
    indices = [];
  for (let i = 0; i <= resolution; i++)
    for (let j = 0; j < facets; j++) {
      along.push(i / resolution, j / facets);
      if (i === resolution) continue;
      const a = i * facets + j,
        b = i * facets + ((j + 1) % facets);
      indices.push(a, a + facets, b, b, a + facets, b + facets);
    }
  geometry.setIndex(indices);
  geometry.setAttribute('position', positions);
  geometry.setAttribute('uv', new T.Float32BufferAttribute(along, 2));
  const material = new T.ShaderMaterial({
    side: T.DoubleSide,
    transparent: true,
    depthWrite: false,
    uniforms: {
      hue: { value: new T.Color() },
      opacity: { value: 1 },
      flow: { value: -1 },
      cut: { value: 1 },
    },
    vertexShader: `varying vec2 V;void main(){V=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: `uniform vec3 hue;uniform float opacity,flow,cut;varying vec2 V;
    void main(){
      if(V.x>cut)discard;
      float seam=.5+.5*cos(V.y*12.56637);
      float pulse=smoothstep(.0,1.,max(0.,1.-abs(flow-V.x)*8.));
      float dots=step(.955,fract(V.x*8.));
      vec3 color=mix(hue,vec3(1.),.08+seam*.29+pulse*.52+dots*.04);
      gl_FragColor=vec4(color,min(.98,opacity*(.33+.52*seam+dots*.14)+pulse*.72));
      #include <encodings_fragment>
    }`,
  });
  const tube = new T.Mesh(geometry, material);
  tube.frustumCulled = false;
  const points = Array.from({ length: resolution + 1 }, () => new T.Vector3());
  const side = new T.Vector3(),
    up = new T.Vector3(),
    tangent = new T.Vector3(),
    eye = new T.Vector3(0, 0, 1);
  function reshape(width: number) {
    for (let i = 0; i <= resolution; i++) {
      const v = points[i];
      tangent.subVectors(points[Math.min(i + 1, resolution)], points[Math.max(i - 1, 0)]).normalize();
      side.crossVectors(tangent, eye).normalize();
      up.crossVectors(side, tangent).normalize();
      const r = width * (0.58 + 0.6 * (1 - i / resolution) ** 3 + 0.15 * (i / resolution) ** 4);
      for (let j = 0; j < facets; j++) {
        const a = r * Math.cos((j * tau) / facets),
          b = r * Math.sin((j * tau) / facets);
        positions.setXYZ(
          i * facets + j,
          v.x + side.x * a + up.x * b,
          v.y + side.y * a + up.y * b,
          v.z + side.z * a + up.z * b,
        );
      }
    }
    positions.needsUpdate = true;
  }
  return { tube, reshape, points, u: material.uniforms };
}

export function growKnowledge(canvas: HTMLCanvasElement, failed: () => void) {
  const gl = new T.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' });
  gl.outputColorSpace = T.SRGBColorSpace;
  const camera = new T.PerspectiveCamera(38, 1, 0.1, 6000),
    scene = new T.Scene();
  const studio = studioSurfaces(gl, scene);
  const { graphite, chrome, silver, ceramic, enamel } = studio.palette;
  const molecules = moleculeKit();
  const sphere = new T.SphereGeometry(1, 24, 20),
    rod = new T.BoxGeometry(1, 1, 1),
    crystal = new T.OctahedronGeometry(1),
    body = new T.IcosahedronGeometry(1, 1),
    frame = new T.TorusGeometry(1, 0.027, 7, 6),
    rim = new T.TorusGeometry(1, 0.018, 8, 96);
  const post = new T.CylinderGeometry(0.46, 0.96, 1.1, 5, 1);
  const base = new T.CylinderGeometry(1, 0.78, 1, 6, 1);
  const mesh = (parent: T.Object3D, g: T.BufferGeometry, m: T.Material, scale = 1, x = 0, y = 0, z = 0) => {
    const o = new T.Mesh(g, m);
    o.scale.setScalar(scale);
    o.position.set(x, y, z);
    parent.add(o);
    return o;
  };
  const prism = (
    parent: T.Object3D,
    m: T.Material,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
  ) => {
    const o = mesh(parent, rod, m, 1, x, y, z);
    o.scale.set(w, h, d);
    return o;
  };
  const glow = solid(0xffffee, 0.73);
  function build(kind: KNode['kind']) {
    const root = new T.Group(),
      swing = new T.Group(),
      gem = new T.Group(),
      sample = new T.Group();
    scene.add(root);
    root.add(swing, sample);
    swing.add(gem);
    const color = solid(shades.blue),
      shade = solid(shades.blue, 0.61),
      light = luminary(shades.blue),
      glass = shell();
    const fallback = new T.Group();
    gem.add(fallback);
    if (kind === 'root') {
      for (let i = 0; i < 5; i++) {
        const h = i === 2 ? 1 : i % 2 ? 0.728 : 0.49;
        const x = (i - 2) * 0.336;
        const stem = new T.Group();
        gem.add(stem);
        stem.rotation.z = -0.263 * (i - 2);
        stem.position.set(x * 0.59, -0.19, Math.abs(x) * 0.09);
        const tip = mesh(stem, crystal, i === 2 ? light : i % 2 ? glass : chrome, 1, 0, h * 0.43, 0);
        tip.scale.set(0.27, 0.83 * h, 0.274);
        mesh(stem, sphere, color, 0.058, 0, h * 1.28, 0);
      }
      const stem = mesh(gem, post, glass, 1, 0, -0.18, 0);
      stem.scale.set(0.555, 0.67, 0.555);
      [graphite, chrome, color, graphite, silver].forEach((m, i) => {
        const slab = mesh(gem, base, m, 1, 0, -0.716 + i * 0.083, 0);
        slab.scale.set(0.676 + 0.045 * i, 0.117, 0.676 + 0.045 * i);
        slab.rotation.y = pi / 6;
      });
    } else if (kind === 'paper') {
      const pages = new T.Group();
      gem.add(pages);
      pages.rotation.set(-0.11, -0.16, -0.098);
      for (let i = 0; i < 3; i++) {
        const page = new T.Group();
        pages.add(page);
        page.position.set((i - 1) * 0.14, i * 0.087 - 0.078, 0.251 * i);
        page.rotation.z = (i - 2) * 0.105;
        prism(page, i === 2 ? ceramic : i === 1 ? graphite : light, 0, 0, 0, 1.19, 1.51, 0.081);
        prism(page, i === 2 ? light : chrome, -0.567, 0, 0.061, 0.09, 1.498, 0.041);
        if (i === 2) {
          prism(page, enamel, -0.085, 0.486, 0.061, 0.69, 0.107, 0.04);
          for (let j = 0; j < 3; j++)
            prism(
              page,
              graphite,
              j === 2 ? -0.082 : 0.032,
              0.241 - j * 0.151,
              0.064,
              j === 2 ? 0.698 : 0.926,
              0.046,
              0.035,
            );
          for (let j = 0; j < 4; j++)
            prism(
              page,
              j === 2 ? light : enamel,
              -0.321 + j * 0.201,
              -0.52 + j * 0.027,
              0.063,
              0.138,
              0.18 + 0.072 * j,
              0.042,
            );
        }
      }
    } else if (kind === 'hypothesis') {
      mesh(swing, frame, chrome, 0.972, 0, 0, -0.11).rotation.z = 0.52;
      mesh(swing, frame, color, 0.864, 0, 0, 0.09).rotation.z = 0.52;
      mesh(gem, crystal, light, 0.592).rotation.y = 0.29;
      mesh(gem, body, glass, 0.737);
      for (let i = 0; i < 6; i++)
        mesh(
          swing,
          sphere,
          i % 2 ? chrome : color,
          0.085,
          Math.sin((i * tau) / 6) * 0.91,
          Math.cos((i * tau) / 6) * 0.91,
        );
    } else if (kind === 'target') {
      // The cage is an optical boundary. Until the local conformer is
      // available its center remains empty instead of showing another model.
      mesh(swing, rim, shade, 0.991).rotation.set(0.28, 0.34, 0.18);
      mesh(swing, rim, chrome, 0.942).rotation.set(-0.66, 0.42, -0.17);
      for (let sign of [-1, 1]) mesh(gem, sphere, color, 0.063, sign * 0.888, 0.184 * sign, 0.24);
      mesh(fallback, frame, shade, 0.38);
      mesh(fallback, frame, shade, 0.55).rotation.z = pi / 6;
    } else {
      const cut = mesh(gem, body, light, 0.514);
      cut.scale.y = 0.64;
      mesh(swing, sphere, glass, 0.811);
      for (let i = 0; i < 2; i++) {
        const edge = mesh(swing, rim, i ? color : chrome, 0.856);
        edge.rotation.set(0.86, i ? 0.46 : -0.38, 0.24);
      }
      mesh(gem, sphere, chrome, 0.096, 0.625, 0.33, 0.24);
    }
    return {
      root,
      swing,
      gem,
      sample,
      light,
      glass,
      shade,
      color,
      fallback,
      kind,
      tip: '',
      model: undefined as SpatialModel | undefined,
      visible: false,
      bornAt: 0,
      changeAt: 0,
    };
  }
  const artifacts = new Map<string, ReturnType<typeof build>>();
  const bundles = new Map<string, ReturnType<typeof conduit>>();
  const beam = new T.InstancedMesh(sphere, glow, 72 * 8);
  beam.frustumCulled = false;
  scene.add(beam);
  const pencil = new T.Object3D();
  const colors = new T.Color();
  let raf = 0,
    visible = true,
    destroyed = false,
    started = 0,
    current: SceneProps | undefined;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const rad = (pi * camera.fov) / 360;
  const turn = (obj: T.Vector3, p: Position, dz = 0) => {
    const { width: w, height: h } = current!.layout;
    const z = p.z + dz;
    const factor = 1 - z / camera.position.z;
    obj.set((p.x - w * 0.5) * factor, (h * 0.5 - p.y) * factor, z);
    return factor;
  };
  let drift = new Map<string, number>();
  function update(input: SceneProps) {
    const l = input.layout,
      prev = current,
      now = performance.now();
    if (!prev || l.width !== prev.layout.width || l.height !== prev.layout.height) {
      gl.setPixelRatio(
        Math.min(Math.max(devicePixelRatio, 1.45), 2, Math.sqrt(3600000 / (l.width * l.height))),
      );
      gl.setSize(l.width, l.height, false);
      camera.aspect = l.width / l.height;
      camera.position.z = (l.height * 0.5) / Math.tan(rad);
      camera.updateProjectionMatrix();
    }
    current = input;
    const reset = prev?.project !== input.project;
    const advanced = !reset && input.frame !== prev?.frame && input.at >= (prev?.at ?? Infinity);
    if (
      !prev ||
      reset ||
      advanced ||
      input.lens !== prev.lens ||
      input.layout.spots.find((s) => s.hot)?.node.id !== prev.layout.spots.find((s) => s.hot)?.node.id
    )
      started = now;
    if (reset || prev?.frame !== input.frame) {
      drift = new Map();
      if (advanced)
        for (const s of l.spots) {
          if (s.node.kind === 'target' && s.node.change) drift.set(s.node.id, Math.sign(s.node.change));
        }
    }
    artifacts.forEach((m) => (m.root.visible = false));
    bundles.forEach((m) => (m.tube.visible = false));
    for (const s of l.spots) {
      const n = s.node;
      let info = artifacts.get(n.id);
      if (!info) {
        info = build(n.kind);
        artifacts.set(n.id, info);
      }
      const a = info;
      const previous = prev?.layout.spots.find((p) => p.node.id === n.id);
      if (advanced && !previous) a.bornAt = now;
      else if (!previous || reset || (prev?.frame !== input.frame && !advanced)) a.bornAt = 0;
      const signature = n.tag + '|' + n.reading + '|' + n.cost;
      if (signature !== a.tip) {
        a.tip = signature;
        a.changeAt = now;
      }
      const size = turn(a.root.position, s);
      a.root.scale.setScalar(Math.max(0.0001, size * s.r));
      a.root.visible = s.r > 0.1;
      a.visible = a.root.visible;
      const hue = shades[tint(n, input.lens)];
      a.light.color.set(hue);
      a.light.emissive.set(hue);
      a.color.color.set(hue);
      a.shade.color.set(hue);
      a.glass.uniforms.hue.value.set(hue);
      if (input.day) {
        a.shade.color.multiplyScalar(0.58);
        a.color.color.multiplyScalar(0.65);
      }
      const model = n.smiles ? input.models.get(n.smiles) : undefined;
      if (a.model !== model) {
        a.sample.clear();
        a.model = model;
        if (model) {
          const { root, atoms } = molecules.make(model);
          const r = Math.max(...atoms.map((x) => x.position.length() + x.scale.x), 0.01);
          root.scale.setScalar(0.934 / r);
          a.sample.add(root);
        }
      }
      a.fallback.visible = !model;
      a.sample.position.z = 0.349;
    }
    for (const edge of l.wires) {
      let b = bundles.get(edge.key);
      if (!b) {
        b = conduit();
        bundles.set(edge.key, b);
        scene.add(b.tube);
      }
      const target = l.spots.find((s) => s.node.id === edge.to)!;
      const focus =
        input.lens === 'papers' ? ['paper', 'hypothesis'].includes(target.node.kind) : edge.active;
      const weight =
        input.lens === 'budget' && target.node.kind === 'target' ? (target.node.cost ? 1.53 : 0.62) : 1;
      const width =
        clamp(target.r * 0.127, 0.95, 4.7) *
        (focus ? 1.196 : 0.703) *
        (target.node.kind === 'paper' ? 1.49 : 1) *
        weight;
      b.tube.visible = true;
      b.u.hue.value.set(shades[tint(target.node, input.lens)]);
      if (input.day) b.u.hue.value.multiplyScalar(0.47);
      b.u.opacity.value = target.node.retired ? 0.23 : focus ? 0.96 : 0.48;
      edge.points.forEach((p, i) => turn(b!.points[i], p, -target.r * 0.65));
      b.reshape(width);
    }
    request();
  }
  function request() {
    if (!destroyed && visible && !document.hidden && !raf) raf = requestAnimationFrame(draw);
  }
  function draw(now: number) {
    raf = 0;
    if (!visible || destroyed || document.hidden || !current) return;
    const { layout: l, view, frame, lens, historical } = current;
    const time = reduced.matches ? Infinity : Math.max(0, now - started);
    const move = time < 4700;
    const ease = 1 - (1 - clamp(time / 4700)) ** 3;
    const growth = new Map<string, number>();
    for (const [i, s] of l.spots.entries()) {
      const a = artifacts.get(s.node.id)!;
      const fresh = a.bornAt && !reduced.matches ? clamp((now - a.bornAt) / 817) : 1;
      const flare = reduced.matches ? 0 : 1 - clamp((now - a.changeAt) / 1270);
      growth.set(s.node.id, clamp(fresh * 1.32));
      const turn = clamp((fresh - 0.44) * 1.85);
      a.swing.scale.setScalar(Math.max(0.001, turn));
      a.sample.scale.setScalar(Math.max(0.001, turn));
      a.swing.rotation.set(
        0.23 + 0.15 * view.pitch,
        Math.sin(0.86 * i + view.yaw) * 0.34,
        0.034 * Math.sin(i * 0.66),
      );
      a.gem.rotation.y =
        (s.node.kind === 'target' || s.node.kind === 'hypothesis' ? 1.68 : 0) * ease + view.yaw * 0.05;
      a.sample.rotation.set(view.pitch + 0.09, view.yaw + 0.16 + 0.187 * ease, -0.036);
      a.light.emissiveIntensity = s.node.retired ? 0.04 : 0.21 + flare * 0.54;
      a.shade.opacity = s.hot ? 0.96 : 0.55;
    }
    let count = 0;
    for (const [index, wire] of l.wires.entries()) {
      const b = bundles.get(wire.key)!;
      const direct = drift.get(wire.to);
      const target = l.spots.find((v) => v.node.id === wire.to)!;
      const reach = growth.get(wire.to) ?? 1;
      const moving =
        move && (reach < 1 || direct || wire.active || (lens === 'papers' && target.node.kind === 'paper'));
      const phase = reach < 1 ? reach : move ? (time / 2210 + 0.084 * index) % 1 : 0;
      const k = direct === -1 ? 1 - phase : phase;
      b.u.cut.value = reach;
      b.u.flow.value = moving ? k : -1;
      if (!moving || (target.node.retired && !direct)) continue;
      colors.set(direct ? shades.gold : shades[tint(target.node, lens)]);
      for (let i = 0; i < 8; i++) {
        const t = k - 0.011 * i * (direct === -1 ? -1 : 1);
        if (t < 0 || t > 1 || count >= 72 * 8) break;
        const j = Math.min(resolution - 1, Math.floor(t * resolution));
        pencil.position.copy(b.points[j]).lerp(b.points[j + 1], t * resolution - j);
        pencil.position.z += 1.4;
        pencil.scale.setScalar(clamp(target.r * 0.115, 1.7, 4) * (1 - i / 8));
        pencil.updateMatrix();
        beam.setMatrixAt(count, pencil.matrix);
        beam.setColorAt(count++, colors);
      }
    }
    beam.count = count;
    if (count) {
      beam.instanceMatrix.needsUpdate = true;
      beam.instanceColor!.needsUpdate = true;
    }
    try {
      gl.render(scene, camera);
    } catch {
      failed();
      return;
    }
    if (move) request();
  }
  const ob = new IntersectionObserver(([e]) => {
    visible = e.isIntersecting;
    request();
  });
  ob.observe(canvas);
  document.addEventListener('visibilitychange', request);
  canvas.addEventListener('webglcontextlost', failed);
  return {
    update,
    dispose() {
      destroyed = true;
      ob.disconnect();
      cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', request);
      canvas.removeEventListener('webglcontextlost', failed);
      for (const a of artifacts.values()) a.sample.clear();
      molecules.dispose();
      beam.dispose();
      const assets = new Set<T.Material | T.BufferGeometry>();
      scene.traverse((o) => {
        if (o instanceof T.Mesh) {
          assets.add(o.geometry);
          assets.add(o.material);
        }
      });
      for (const a of artifacts.values()) for (const r of [a.color, a.light, a.shade, a.glass]) assets.add(r);
      Object.values(studio.palette).forEach((m) => assets.delete(m));
      assets.forEach((r) => r.dispose());
      studio.dispose();
      gl.dispose();
      queueMicrotask(() => {
        if (!canvas.isConnected && !gl.getContext().isContextLost()) gl.forceContextLoss();
      });
    },
  };
}
