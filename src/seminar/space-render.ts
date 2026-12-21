import * as T from 'three';
import { moleculeKit } from '../research-space/molecules';
import { studioSurfaces } from '../research-space/instrument-surfaces';
import type { SpatialModel } from '../spatial/model';
import { clamp, hues, type Angle, type Layout, type Position, type NodeKind } from './space-layout';

interface View {
  id: string;
  round: number;
  layout: Layout;
  models: Map<string, SpatialModel>;
  motion: boolean;
  light: boolean;
  angle: Angle;
  focus: boolean;
}
const pi = Math.PI,
  tau = pi * 2;
const paint = (color: number, opacity = 1) =>
  new T.MeshBasicMaterial({ color, opacity, transparent: opacity !== 1, depthWrite: opacity === 1 });
const solid = () =>
  new T.MeshStandardMaterial({
    roughness: 0.16,
    metalness: 0.47,
    flatShading: true,
    envMapIntensity: 2.95,
    emissiveIntensity: 0.37,
  });
function optics() {
  return new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { hue: { value: new T.Color() } },
    vertexShader: `varying vec3 N;varying vec3 eye;void main(){vec4 p=modelViewMatrix*vec4(position,1.);eye=-p.xyz;N=normalMatrix*normal;gl_Position=projectionMatrix*p;}`,
    fragmentShader: `uniform vec3 hue;varying vec3 N;varying vec3 eye;void main(){
   vec3 n=normalize(N);
   float edge=pow(1.-clamp(abs(dot(n,normalize(eye))),0.,1.),2.);
   float reflection=.46*exp(-pow(20.*abs(n.x+n.y*.47+.52),2.))+.19*exp(-pow(17.*abs(n.x-n.y*.63-.58),2.));
   gl_FragColor=vec4(mix(hue,vec3(1.),.2+reflection+.37*edge),min(.95,.046+.68*edge+reflection));
   #include <encodings_fragment>
  }`,
  });
}

// Every cable has a spine in three dimensions. The outer glass is softer
// than the core. Both are driven by the same current-round sample sequence.
function bundle() {
  const geometry = new T.BufferGeometry(),
    facets = 8,
    length = 40;
  const pos = new T.BufferAttribute(new Float32Array((length + 1) * facets * 3), 3).setUsage(
    T.DynamicDrawUsage,
  );
  const indices = [],
    uv = [];
  for (let i = 0; i <= length; i++)
    for (let j = 0; j < facets; j++) {
      uv.push(i / length, j / facets);
      if (i < length) {
        const a = i * facets + j,
          b = i * facets + ((j + 1) % facets);
        indices.push(a, b, a + facets, b, b + facets, a + facets);
      }
    }
  geometry.setIndex(indices);
  geometry.setAttribute('position', pos);
  geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  const material = new T.ShaderMaterial({
    side: T.DoubleSide,
    transparent: true,
    depthWrite: false,
    uniforms: {
      tint: { value: new T.Color() },
      power: { value: 1 },
      arrival: { value: 1 },
      head: { value: -1 },
      dashed: { value: 0 },
    },
    vertexShader: `varying vec2 c;void main(){c=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: `uniform vec3 tint;uniform float power,arrival,head,dashed;varying vec2 c;void main(){
    if(c.x>arrival)discard;
    float edge=.5+.5*cos((c.y-.042)*12.56637);
    float packet=smoothstep(0.,1.,1.-abs(c.x-head)*11.);
    float stripe=1.-dashed*.81*step(.69,fract(c.x*21.));
    gl_FragColor=vec4(mix(tint,vec3(1.),.056+.31*edge*edge+.58*packet),min(.98,(.129+.68*edge)*power*stripe+packet*.72));
    #include <encodings_fragment>
  }`,
  });
  const mesh = new T.Mesh(geometry, material);
  mesh.frustumCulled = false;
  const points = Array.from({ length: length + 1 }, () => new T.Vector3());
  const tangent = new T.Vector3(),
    u = new T.Vector3(),
    v = new T.Vector3(),
    eye = new T.Vector3(0, 0, 1);
  const write = (size: number) => {
    for (let i = 0; i <= length; i++) {
      const p = points[i];
      tangent.subVectors(points[Math.min(i + 1, length)], points[Math.max(i - 1, 0)]).normalize();
      u.crossVectors(tangent, eye).normalize();
      v.crossVectors(u, tangent).normalize();
      const r = size * (0.68 + 0.34 * (1 - i / length) ** 2);
      for (let k = 0; k < facets; k++) {
        const a = r * Math.sin((k * tau) / facets),
          b = r * Math.cos((k * tau) / facets);
        pos.setXYZ(i * facets + k, p.x + u.x * a + v.x * b, p.y + u.y * a + v.y * b, p.z + u.z * a + v.z * b);
      }
    }
    pos.needsUpdate = true;
  };
  return { mesh, points, write, props: material.uniforms };
}

export function startSeminar(canvas: HTMLCanvasElement, failed: () => void) {
  const gl = new T.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' });
  gl.outputColorSpace = T.SRGBColorSpace;
  const camera = new T.PerspectiveCamera(38, 1, 0.1, 6000),
    scene = new T.Scene();
  const studio = studioSurfaces(gl, scene);
  const { chrome, silver, enamel, ceramic, graphite } = studio.palette;
  const molecules = moleculeKit();
  const orb = new T.SphereGeometry(1, 24, 14),
    glass = new T.IcosahedronGeometry(1, 2),
    chip = new T.BoxGeometry(1, 1, 1);
  const octa = new T.OctahedronGeometry(1, 0),
    iris = new T.TorusGeometry(1, 0.012, 7, 128);
  const arc = new T.TorusGeometry(1, 0.037, 8, 52, pi * 0.416);
  const gate = new T.TorusGeometry(1, 0.043, 8, 6);
  const little = new T.DodecahedronGeometry(1, 0);
  const cursor = new T.Object3D(),
    color = new T.Color();
  function add(parent: T.Object3D, g: T.BufferGeometry, m: T.Material, r = 1, x = 0, y = 0, z = 0) {
    const o = new T.Mesh(g, m);
    parent.add(o);
    o.scale.setScalar(r);
    o.position.set(x, y, z);
    return o;
  }
  function bar(
    parent: T.Object3D,
    m: T.Material,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
  ) {
    const o = add(parent, chip, m, 1, x, y, z);
    o.scale.set(w, h, d);
    return o;
  }
  function ticks(parent: T.Group, m: T.Material, N: number, r: number) {
    const gauge = new T.InstancedMesh(chip, m, N);
    parent.add(gauge);
    for (let i = 0; i < N; i++) {
      const a = (tau * i) / N;
      cursor.rotation.set(0, 0, -a);
      cursor.position.set(r * Math.sin(a), r * Math.cos(a), 0);
      cursor.scale.set(0.009, i % 6 ? 0.042 : 0.114, 0.018);
      cursor.updateMatrix();
      gauge.setMatrixAt(i, cursor.matrix);
    }
  }
  function create(kind: NodeKind) {
    const root = new T.Group(),
      body = new T.Group(),
      cage = new T.Group(),
      spin = new T.Group(),
      molecule = new T.Group();
    scene.add(root);
    root.add(body);
    body.add(cage, molecule);
    cage.add(spin);
    const edge = paint(hues.sky),
      wash = paint(hues.mint, 0.42),
      core = solid(),
      shell = optics();
    const halo = add(root, iris, wash, 1.055);
    const dormant = new T.Group(),
      crown = new T.Group(),
      amended = new T.Group();
    cage.add(dormant, crown, amended);
    if (kind === 'passage') {
      for (let k = 0; k < 3; k++) {
        const layer = new T.Group();
        spin.add(layer);
        layer.rotation.z = (k - 1) * 0.09;
        layer.position.set((k - 1) * 0.14, k * 0.081 - 0.09, 0.16 * k);
        bar(layer, k === 2 ? ceramic : k === 1 ? graphite : core, 0, 0, 0, 1.22, 1.43, 0.088);
        bar(layer, edge, -0.58, 0, 0.046, 0.116, 1.45, 0.076);
        if (k === 2) {
          bar(layer, enamel, -0.159, 0.45, 0.069, 0.607, 0.092, 0.031);
          for (let j = 0; j < 4; j++)
            bar(layer, graphite, 0.048, 0.196 - j * 0.158, 0.066, 0.902, 0.048, 0.02);
          bar(layer, edge, 0.254, -0.485, 0.071, 0.472, 0.103, 0.034);
        }
      }
    } else if (kind === 'agent') {
      // A model's inner photonic core is enclosed by a three-axis gimbal.
      add(spin, octa, core, 0.486);
      add(cage, glass, shell, 0.658);
      const marker = add(spin, gate, edge, 0.543);
      marker.rotation.set(0.79, 0.46, -0.32);
      const cradle = add(cage, gate, chrome, 0.856, 0, 0, -0.15);
      cradle.rotation.z = pi / 6;
      const inner = add(cage, gate, edge, 0.764, 0, 0, -0.184);
      inner.rotation.z = pi / 6;
      for (let i = 0; i < 6; i++) {
        const jaw = new T.Group();
        cage.add(jaw);
        jaw.rotation.z = (i * tau) / 6;
        const fin = bar(jaw, graphite, 0, 0.811, -0.066, 0.28, 0.233, 0.32);
        fin.rotation.x = 0.47;
        const cap = bar(jaw, silver, 0, 0.872, 0.09, 0.237, 0.118, 0.169);
        cap.rotation.x = 0.19;
        bar(jaw, edge, 0, 0.839, 0.185, 0.174, 0.034, 0.014);
        add(jaw, orb, edge, 0.048, 0, 0.719, 0.171);
      }
      add(cage, iris, wash, 1.005);
    } else if (kind === 'proposal') {
      add(cage, iris, wash, 0.924);
      const loop = add(cage, iris, chrome, 0.958);
      loop.rotation.set(-0.327, 0.3, -0.154);
      ticks(spin, silver, 60, 0.967);
      for (const sign of [-1, 1]) {
        const bracket = add(cage, arc, edge, 0.98);
        bracket.rotation.z = (sign * pi) / 2 - pi * 0.208;
        add(spin, orb, edge, 0.049, sign * 0.942, 0, 0.04);
        const lip = bar(cage, enamel, sign * 0.914, 0, 0.03, 0.059, 0.162, 0.068);
        lip.rotation.z = 0.06;
        const crownSector = add(crown, arc, edge, 1.022);
        crownSector.rotation.z = (sign === 1 ? 0 : pi) - pi * 0.208;
      }
      add(dormant, iris, wash, 0.348);
      add(dormant, iris, wash, 0.434).rotation.y = 0.62;
      const gem = add(amended, little, core, 0.104, 0.693, 0.668, 0.109);
      gem.rotation.z = 0.34;
      add(amended, iris, edge, 0.126, 0.693, 0.668, 0.111);
      molecule.position.z = 0.36;
    } else {
      add(dormant, little, core, 0.486);
      add(dormant, orb, shell, 0.831);
      add(cage, iris, edge, 0.944).rotation.set(0.75, 0.44, 0.21);
      add(cage, iris, chrome, 0.932).rotation.set(-0.55, -0.36, 0.28);
    }
    return {
      root,
      body,
      cage,
      spin,
      molecule,
      edge,
      wash,
      core,
      shell,
      halo,
      dormant,
      crown,
      amended,
      kind,
      model: undefined as SpatialModel | undefined,
      stamp: '',
      start: 0,
    };
  }
  const actors = new Map<string, ReturnType<typeof create>>(),
    links = new Map<string, ReturnType<typeof bundle>>();
  const fly = new T.InstancedMesh(orb, paint(0xffffff, 0.93), 896);
  fly.frustumCulled = false;
  scene.add(fly);
  const quiet = matchMedia('(prefers-reduced-motion: reduce)');
  let state: View | undefined,
    id = 0,
    disposed = false,
    visible = true,
    since = 0,
    held: number | undefined;
  function project(p: Position, v: T.Vector3, bias = 0) {
    const z = p.z + bias,
      t = 1 - z / camera.position.z;
    const { w, h } = state!.layout;
    v.set((p.x - 0.5 * w) * t, (0.5 * h - p.y) * t, z);
    return t;
  }
  function release(a: ReturnType<typeof create>) {
    scene.remove(a.root);
    a.molecule.clear();
    a.root.traverse((n) => {
      if (n instanceof T.InstancedMesh) n.dispose();
    });
    a.core.dispose();
    a.shell.dispose();
    a.edge.dispose();
    a.wash.dispose();
  }
  function update(s: View) {
    const prev = state;
    state = s;
    const now = performance.now();
    const { w, h, slots, edges } = s.layout;
    if (!prev || w !== prev.layout.w || h !== prev.layout.h) {
      gl.setPixelRatio(Math.min(2, Math.max(1.55, devicePixelRatio), Math.sqrt(3600000 / (w * h))));
      gl.setSize(w, h, false);
      camera.position.z = (h * 0.5) / Math.tan((camera.fov * pi) / 360);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }
    if (!s.motion && held === undefined) held = now;
    if (s.motion && held !== undefined) {
      since += now - held;
      for (const a of actors.values()) if (a.start) a.start += now - held;
      held = undefined;
    }
    const reset = prev?.id !== s.id || prev?.round !== s.round;
    if (
      reset ||
      prev?.layout.slots.find((x) => x.chosen)?.v.key !== slots.find((x) => x.chosen)?.v.key ||
      edges.length !== prev?.layout.edges.length
    )
      since = now;
    for (const a of actors.values()) a.root.visible = false;
    for (const b of links.values()) b.mesh.visible = false;
    for (const slot of slots) {
      const n = slot.v;
      const key = n.kind + '|' + n.key;
      let a = actors.get(key);
      if (!a) {
        a = create(n.kind);
        actors.set(key, a);
      }
      const k = n.version;
      if (reset || a.stamp !== k) {
        const emerging = reset || !a.stamp;
        a.stamp = k;
        a.start = emerging && prev && s.motion && !quiet.matches ? now : 0;
        since = now;
      }
      a.root.visible = slot.r > 0.01;
      const size = project(slot, a.root.position);
      a.root.scale.setScalar(Math.max(0.001, size * slot.r));
      const hue = hues[n.hue];
      a.core.color.set(hue);
      a.core.emissive.set(hue);
      a.edge.color.set(hue);
      a.wash.color.set(hue);
      a.shell.uniforms.hue.value.set(hue);
      if (s.light) a.edge.color.multiplyScalar(0.54);
      a.halo.visible = slot.chosen;
      a.crown.visible = !!n.chosen;
      a.amended.visible = !!n.revised;
      const model = n.smiles ? s.models.get(n.smiles) : undefined;
      if (a.model !== model) {
        a.model = model;
        a.molecule.clear();
        if (model) {
          const { root, atoms } = molecules.make(model);
          const r = Math.max(0.01, ...atoms.map((b) => b.position.length() + b.scale.x));
          root.scale.setScalar(0.814 / r);
          a.molecule.add(root);
        }
      }
      a.dormant.visible = !model;
    }
    for (const edge of edges) {
      let b = links.get(edge.key);
      if (!b) {
        b = bundle();
        scene.add(b.mesh);
        links.set(edge.key, b);
      }
      b.mesh.visible = true;
      const talk = edge.kind === 'reject' || edge.kind === 'revise' || edge.kind === 'support';
      b.props.tint.value.set(hues[edge.hue]);
      if (s.light) b.props.tint.value.multiplyScalar(0.486);
      b.props.dashed.value = talk || edge.kind === 'history' ? 1 : 0;
      b.props.power.value = edge.lit ? 0.91 : 0.237;
      const from = slots.find((a) => a.v.key === edge.a)!,
        to = slots.find((a) => a.v.key === edge.b)!;
      const radius = clamp(Math.min(from.r, to.r) * 0.118, 1.26, 4.5) * (edge.lit ? 1 : 0.696);
      edge.points.forEach((p, i) => project(p, b!.points[i], -Math.min(from.r, to.r) * 0.819));
      b.write(talk ? 0.704 * radius : radius);
    }
    if (actors.size > 34)
      for (const [key, a] of actors)
        if (!a.root.visible) {
          release(a);
          actors.delete(key);
        }
    if (links.size > 108)
      for (const [key, b] of links)
        if (!b.mesh.visible) {
          scene.remove(b.mesh);
          b.mesh.geometry.dispose();
          b.mesh.material.dispose();
          links.delete(key);
        }
    request();
  }
  function request() {
    if (!id && !disposed && visible && !document.hidden) id = requestAnimationFrame(draw);
  }
  function draw(now: number) {
    id = 0;
    if (!visible || !state || disposed || document.hidden) return;
    const { layout, angle, motion } = state;
    const stamp = held ?? now,
      age = quiet.matches ? Infinity : Math.max(0, stamp - since);
    const moving = age < 5800;
    const drift = 1 - Math.pow(1 - clamp(age / 5800), 3);
    const growth = new Map<string, number>();
    for (const s of layout.slots) {
      const a = actors.get(s.v.kind + '|' + s.v.key)!;
      const duration = a.start && moving ? clamp((stamp - a.start) / 885) : 1;
      const t = clamp((duration - 0.25) * 1.34);
      growth.set(s.v.key, clamp(duration * 1.57));
      a.body.scale.setScalar(Math.max(0.001, 1 - (1 - t) ** 3));
      a.cage.rotation.set(
        0.171 + angle.tilt * 0.17,
        0.262 * Math.sin(angle.yaw + s.z * 0.017),
        s.v.kind === 'passage' ? -0.122 : 0.025,
      );
      if (s.v.kind === 'proposal') a.spin.rotation.z = drift * 1.051;
      else
        a.spin.rotation.set(
          0.158 + 0.29 * angle.tilt,
          s.v.kind === 'passage' ? -0.44 : angle.yaw + drift * 1.4,
          0.061,
        );
      a.molecule.rotation.set(0.094 + angle.tilt, angle.yaw + 0.23 - 0.175 * drift, -0.081);
      a.core.emissiveIntensity = s.active ? 0.24 : 0.036;
      a.halo.scale.setScalar(1.064 + 0.114 * (1 - drift));
      a.wash.opacity = s.active ? 0.657 : 0.267;
    }
    let count = 0;
    layout.edges.forEach((wire, i) => {
      const b = links.get(wire.key)!;
      const through = growth.get(wire.b) ?? 1;
      const k = through < 1 ? through : moving && wire.lit ? (age / 2050 + 0.107 * i) % 1 : -1;
      b.props.arrival.value = through;
      b.props.head.value = k;
      if (k < 0) return;
      color.set(hues[wire.hue]);
      for (let j = 0; j < 10; j++) {
        const t = k - j * 0.009;
        if (t < 0 || count >= 896) break;
        const p = t * 40,
          idx = Math.min(39, Math.floor(p));
        cursor.position.copy(b.points[idx]).lerp(b.points[idx + 1], p - idx);
        cursor.position.z += 3.16;
        cursor.scale.setScalar(Math.min(4.06, layout.w * 0.0051) * (1 - j / 10));
        cursor.updateMatrix();
        fly.setMatrixAt(count, cursor.matrix);
        fly.setColorAt(count++, color);
      }
    });
    fly.count = count;
    if (count) {
      fly.instanceMatrix.needsUpdate = true;
      fly.instanceColor!.needsUpdate = true;
    }
    try {
      gl.render(scene, camera);
    } catch {
      failed();
      return;
    }
    if (moving && motion) request();
  }

  const ob = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    request();
  });
  ob.observe(canvas);
  document.addEventListener('visibilitychange', request);
  canvas.addEventListener('webglcontextlost', failed);
  return {
    update,
    dispose() {
      disposed = true;
      ob.disconnect();
      cancelAnimationFrame(id);
      document.removeEventListener('visibilitychange', request);
      canvas.removeEventListener('webglcontextlost', failed);
      actors.forEach(release);
      links.forEach((b) => {
        b.mesh.geometry.dispose();
        b.mesh.material.dispose();
      });
      for (const g of [orb, glass, chip, octa, iris, arc, gate, little]) g.dispose();
      fly.dispose();
      fly.material.dispose();
      studio.dispose();
      gl.dispose();
      queueMicrotask(() => {
        if (!canvas.isConnected && !gl.getContext().isContextLost()) gl.forceContextLoss();
      });
    },
  };
}
