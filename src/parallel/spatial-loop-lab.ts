import * as T from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { moleculeKit } from '../research-space/molecules';
import { createInstruments } from '../research-space/instruments';
import type { SpatialModel } from '../spatial/model';
import type { LoopVisual } from './loop-types';
import { activities, roles, stageColors, type Area, type Readout, type Layout } from './spatial-loop';

const tau = Math.PI * 2;
const positions: Area[] = ['experiment', 'evidence', 'review', 'proposal', 'target'];
type Material = T.Material;
type Parent = T.Group | T.Scene;

// All assemblies here represent data stations. In particular the two
// graduated columns show measurements, not chemical volumes or setpoints.
export function buildLab(scene: T.Scene, renderer: T.WebGLRenderer) {
  const kit = moleculeKit();
  const devices = createInstruments(renderer, scene);
  const managed = new Set<T.BufferGeometry | Material>();
  const batches: T.InstancedMesh[] = [];
  function keep<A extends T.BufferGeometry | Material>(resource: A) {
    managed.add(resource);
    return resource;
  }
  const geometry = {
    disk: keep(new T.CylinderGeometry(1, 1, 1, 72)),
    sphere: keep(new T.SphereGeometry(1, 24, 16)),
    crystal: keep(new T.IcosahedronGeometry(1)),
    rod: keep(new T.CylinderGeometry(1, 1, 1, 10)),
    box: keep(new T.BoxGeometry(1, 1, 1)),
  };
  const paint = (color: number, metalness = 0.44, roughness = 0.28, intensity = 2.4) =>
    keep(new T.MeshStandardMaterial({ color, metalness, roughness, envMapIntensity: intensity }));
  const raw = (color: number, opacity = 1) =>
    keep(new T.MeshBasicMaterial({ color, opacity, transparent: opacity < 1, depthWrite: opacity === 1 }));
  const alloy = paint(0x9bb7d0, 0.87, 0.22, 3.8),
    chrome = paint(0xddeaff, 0.96, 0.17, 4.5),
    graphite = paint(0x15283e, 0.54, 0.31),
    navy = paint(0x1a364e),
    pearl = paint(0xd9e6f8, 0.38, 0.19, 2.7);
  const glass = keep(
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: T.DoubleSide,
      vertexShader: `
     varying vec3 normalView,eye; varying vec2 surface;
     void main(){
       vec4 pos=modelViewMatrix*vec4(position,1.);
       normalView=normalMatrix*normal;
       eye=-pos.xyz; surface=uv;
       gl_Position=projectionMatrix*pos;
     }
   `,
      fragmentShader: `
     varying vec3 normalView,eye; varying vec2 surface;
     void main(){
       vec3 n=normalize(normalView);
       float fresnel=pow(1.-abs(dot(n,normalize(eye))),1.65);
       float strip=exp(-pow(18.*abs(n.x+.36),2.))*.36+.31*exp(-pow(23.*abs(n.x-.53),2.));
       float caustic=.45*exp(-pow(24.*abs(surface.y-.047),2.));
       vec3 tint=mix(vec3(.08,.32,.58),vec3(.96,.99,1.),clamp(strip*2.+fresnel+.38*surface.y,.0,1.));
       gl_FragColor=vec4(tint,clamp(.095+fresnel*.64+strip+caustic,.0,.95));
       #include <encodings_fragment>
     }
   `,
    }),
  );
  const measured = raw(0x41ebdf);
  const glowColumn = (color: number) =>
    keep(
      new T.ShaderMaterial({
        uniforms: { hue: { value: new T.Color(color) } },
        transparent: true,
        depthWrite: false,
        vertexShader: `varying vec3 v;varying vec2 s;void main(){v=normalMatrix*normal;s=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
        fragmentShader: `
     uniform vec3 hue;varying vec3 v;varying vec2 s;
     void main(){
       vec3 n=normalize(v);
       float f=.42+.44*abs(n.z);
       float sheen=pow(max(0.,dot(n,normalize(vec3(-.38,.05,.9)))),32.);
       float meniscus=smoothstep(.895,1.,s.y);
       vec3 c=hue*f*(.46+s.y*.44)+vec3(.23,.31,.32)*(sheen+meniscus);
       gl_FragColor=vec4(c,.87);
       #include <encodings_fragment>
     }
   `,
      }),
    );
  const slate = raw(0x163149),
    cyan = raw(0x41ebdf),
    amber = raw(0xffb866),
    blue = raw(0x76c4ff);
  function part(parent: Parent, g: T.BufferGeometry, m: Material, x = 0, y = 0, z = 0) {
    const obj = new T.Mesh(g, m);
    obj.position.set(x, y, z);
    parent.add(obj);
    return obj;
  }
  function disk(parent: Parent, m: Material, r: number, h: number, y: number, x = 0, z = 0) {
    const obj = part(parent, geometry.disk, m, x, y, z);
    obj.scale.set(r, h, r);
    return obj;
  }
  function band(parent: Parent, m: Material, r: number, tube: number, y: number, x = 0, z = 0) {
    const obj = part(parent, keep(new T.TorusGeometry(r, tube, 7, 88)), m, x, y, z);
    obj.rotation.x = -Math.PI / 2;
    return obj;
  }
  function block(
    parent: Parent,
    m: Material,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    r = 0,
  ) {
    if (r) return part(parent, keep(new RoundedBoxGeometry(w, h, d, 2, r)), m, x, y, z);
    const obj = part(parent, geometry.box, m, x, y, z);
    obj.scale.set(w, h, d);
    return obj;
  }
  function marks(parent: Parent, m: Material, n: number, r: number, y: number, len: number) {
    const mesh = new T.InstancedMesh(geometry.box, m, n);
    const s = new T.Object3D();
    for (let i = 0; i < n; i++) {
      const t = (i * tau) / n;
      s.rotation.y = t;
      s.position.set(r * Math.sin(t), y, r * Math.cos(t));
      s.scale.set(0.014, 0.008, len * (i % 5 ? 0.57 : 1));
      s.updateMatrix();
      mesh.setMatrixAt(i, s.matrix);
    }
    parent.add(mesh);
    batches.push(mesh);
  }
  const areas = Object.fromEntries(
    positions.map((id) => {
      const mount = new T.Group(),
        r = id === 'target' ? 2.25 : id === 'experiment' ? 1.68 : 1.46;
      scene.add(mount);
      const pigment = id === 'target' ? 0x58dfdf : stageColors[id];
      const light = raw(pigment, 0.84);
      const under = raw(pigment, 0.14);
      const shadow = raw(0x000915, 0.21);
      disk(mount, shadow, r * 1.04, 0.015, 0.003);
      disk(mount, graphite, r, 0.16, 0.095);
      disk(mount, alloy, r * 0.965, 0.062, 0.204);
      disk(mount, navy, r * 0.92, 0.022, 0.246);
      band(mount, chrome, r * 0.951, 0.015, 0.214);
      band(mount, light, r * 0.999, 0.018, 0.139);
      const wave = band(mount, under, r * 1.035, 0.023, 0.037);
      const body = new T.Group();
      body.position.y = 0.258;
      mount.add(body);
      return [id, { id, mount, r, body, light, under, wave, pigment }];
    }),
  ) as Record<
    Area,
    {
      id: Area;
      mount: T.Group;
      r: number;
      body: T.Group;
      light: T.MeshBasicMaterial;
      under: T.MeshBasicMaterial;
      wave: T.Mesh;
      pigment: number;
    }
  >;
  const target = areas.target.body;
  disk(target, chrome, 1.93, 0.15, 0.083);
  disk(target, graphite, 1.88, 0.134, 0.19);
  disk(target, slate, 1.77, 0.054, 0.273);
  band(target, cyan, 1.84, 0.015, 0.228);
  band(target, alloy, 1.67, 0.013, 0.309);
  band(target, cyan, 1.43, 0.011, 0.303);
  band(target, alloy, 1.31, 0.008, 0.306);
  band(target, chrome, 0.83, 0.016, 0.302);
  marks(target, pearl, 120, 1.567, 0.311, 0.124);
  marks(target, graphite, 160, 2.027, 0.006, 0.093);
  const hub = band(target, raw(0x5ce4ff, 0.5), 1.22, 0.009, 0.39);
  const lens = part(
    target,
    keep(new T.CylinderGeometry(1.54, 0.94, 2.18, 72, 1, true)),
    raw(0x46ecff, 0.045),
    0,
    1.41,
  );
  lens.material.side = T.DoubleSide;
  const dotted = raw(0x81d7fc, 0.54);
  const cage = new T.Group();
  target.add(cage);
  cage.position.y = 2.11;
  const arc = part(cage, keep(new T.TorusGeometry(1.87, 0.011, 7, 90, Math.PI * 1.27)), dotted);
  arc.rotation.set(0.84, 0.27, 0.41);
  const axis = part(cage, keep(new T.TorusGeometry(1.89, 0.008, 7, 90, Math.PI * 0.72)), dotted);
  axis.rotation.set(-0.51, 0.21, 0.6);
  const holder = new T.Group();
  target.add(holder);
  holder.position.y = 2.34;
  let model: SpatialModel | undefined;
  let atoms: T.Mesh[] = [];
  function setModel(next?: SpatialModel) {
    if (next === model) return;
    model = next;
    holder.clear();
    atoms = [];
    if (model) {
      const structure = kit.make(model);
      atoms = structure.atoms;
      holder.add(structure.root);
    }
    holder.scale.setScalar(1.05);
  }
  const experiment = areas.experiment.body;
  const mainSlot = new T.Group(),
    backSlot = new T.Group();
  experiment.add(mainSlot, backSlot);
  type Equipment = ReturnType<typeof devices.make>;
  let main: Equipment | undefined,
    extra: Equipment | undefined,
    deviceKey = '';
  function equipment(data: LoopVisual, step?: string) {
    const { current, auxiliary } = activities(data, step);
    // Missing action codes use a neutral illustration. A second device
    // comes from an actual different operation or the explicit empty state.
    const code = current?.code ?? 'ACT-FRP-GeneralReact';
    const secondary = current ? auxiliary?.code : 'ACT-REP-TASK';
    const key = JSON.stringify([code, secondary]);
    if (key === deviceKey) return;
    deviceKey = key;
    mainSlot.clear();
    backSlot.clear();
    main = devices.make(code, 0);
    mainSlot.add(main.root);
    extra = secondary ? devices.make(secondary, 0) : undefined;
    if (extra) backSlot.add(extra.root);
    mainSlot.scale.setScalar(extra ? 0.82 : 0.95);
    mainSlot.position.set(extra ? 0.29 : 0, 0, extra ? 0.29 : 0);
    mainSlot.rotation.y = 0.36;
    backSlot.scale.setScalar(0.64);
    backSlot.position.set(-1.39, -0.13, -1.22);
    backSlot.rotation.y = 0.19;
  }
  const ray = raw(0x80dfff, 0.18);
  for (let i = 0; i < 12; i++) {
    const a = (tau * i) / 12;
    block(target, ray, 0.008, 0.415, 0.008, Math.cos(a) * 1.41, 0.566, Math.sin(a) * 1.41);
  }
  const gauge = areas.evidence.body;
  block(gauge, graphite, 2.12, 0.25, 1.43, 0, 0.13, 0, 0.1);
  block(gauge, pearl, 2.21, 0.32, 1.47, 0, 0.34, 0, 0.093);
  block(gauge, alloy, 2.04, 0.069, 1.33, 0, 0.508, 0, 0.03);
  block(gauge, graphite, 0.92, 0.18, 0.026, -0.32, 0.336, 0.74, 0.015);
  block(gauge, cyan, 0.59, 0.021, 0.012, -0.38, 0.333, 0.76);
  const barPair = [blue, measured].map((ink, i) => {
    const x = i ? 0.48 : -0.48;
    disk(gauge, chrome, 0.414, 0.12, 0.588, x);
    disk(gauge, graphite, 0.369, 0.047, 0.659, x);
    disk(gauge, glass, 0.329, 1.812, 1.587, x);
    disk(gauge, chrome, 0.346, 0.08, 2.51, x);
    disk(gauge, pearl, 0.321, 0.052, 2.576, x);
    band(gauge, ink, 0.359, 0.015, 0.683, x);
    for (let j = 1; j <= 9; j++)
      block(
        gauge,
        j % 5 ? alloy : pearl,
        j % 5 ? 0.11 : 0.2,
        0.018,
        0.026,
        x - 0.105,
        0.687 + j * 0.174,
        0.316,
      );
    const fluid = glowColumn(i ? 0x18ffd1 : 0x4f9eff);
    const fill = disk(gauge, fluid, 0.28, 1, 0.695, x);
    const top = band(gauge, ink, 0.305, 0.025, 0.7, x);
    return { fill, fluid, top, goal: 0, amount: 0, present: false };
  });
  const needle = disk(gauge, alloy, 0.102, 0.191, 0.355, 0.71, 0.797);
  needle.rotation.x = Math.PI / 2;
  gauge.rotation.y = 0.16;
  for (const x of [-0.48, 0.48]) {
    for (const d of [-0.1, 0.1]) disk(gauge, chrome, 0.018, 1.88, 1.56, x + d, -0.343);
    band(gauge, alloy, 0.341, 0.016, 2.427, x);
    band(gauge, alloy, 0.341, 0.019, 0.752, x);
    disk(gauge, graphite, 0.212, 0.035, 2.625, x);
    disk(gauge, chrome, 0.17, 0.037, 2.661, x);
  }
  const crew = areas.review.body;
  disk(crew, alloy, 1.24, 0.1, 0.06);
  disk(crew, graphite, 1.19, 0.06, 0.132);
  band(crew, chrome, 1.08, 0.023, 0.17);
  marks(crew, pearl, 90, 1.147, 0.169, 0.076);
  disk(crew, glass, 0.77, 0.94, 0.688);
  band(crew, chrome, 0.77, 0.025, 1.154);
  disk(crew, navy, 0.76, 0.085, 0.21);
  band(crew, cyan, 0.65, 0.014, 0.256);
  disk(crew, chrome, 0.37, 0.22, 0.36);
  disk(crew, navy, 0.31, 0.08, 0.508);
  band(crew, cyan, 0.24, 0.018, 0.548);
  const dataRelay = part(crew, keep(new T.OctahedronGeometry(0.226)), paint(0xb4bafe, 0.47, 0.23), 0, 0.77);
  const relayRing = band(crew, raw(0xb195ff), 0.37, 0.016, 0.77);
  relayRing.rotation.z = 0.47;
  const people = [0x2cd9bb, 0xaf8dfd, 0xffac61, 0x68bdff, 0xff7cbb, 0xc1df6b, 0x37c3ed, 0xfda49b].map((c) => {
    const node = new T.Group(),
      line = raw(c),
      color = paint(c, 0.24, 0.15, 2.56);
    color.emissive.set(c);
    const gem = part(node, geometry.crystal, color);
    gem.scale.setScalar(0.232);
    const orbit = band(node, line, 0.312, 0.017, 0);
    orbit.rotation.x = 0.67;
    const beam = part(crew, geometry.rod, raw(c, 0.59));
    crew.add(node);
    return { node, gem, orbit, beam, color, line };
  });
  const proposal = areas.proposal.body;
  block(proposal, chrome, 2.01, 0.116, 1.69, 0, 0.072, 0, 0.05);
  block(proposal, graphite, 1.926, 0.074, 1.6, 0, 0.17, 0, 0.034);
  block(proposal, amber, 1.46, 0.015, 0.023, 0, 0.19, 0.81);
  block(proposal, alloy, 1.73, 0.102, 1.436, 0, 0.244, 0, 0.045);
  block(proposal, navy, 1.48, 0.07, 1.22, 0, 0.32, 0, 0.024);
  for (const x of [-0.86, 0.86]) {
    block(proposal, chrome, 0.077, 0.443, 0.154, x, 0.47, -0.24, 0.028);
    block(proposal, graphite, 0.169, 0.23, 0.32, x, 0.5, -0.16, 0.04);
  }
  const sheet = new T.Group();
  proposal.add(sheet);
  sheet.position.set(0, 1.28, 0);
  sheet.rotation.set(-0.34, -0.38, 0);
  block(sheet, alloy, 2.46, 1.914, 0.109, 0, 0, -0.062, 0.048);
  block(sheet, slate, 2.409, 1.85, 0.02, 0, 0, 0.007, 0.008);
  block(sheet, raw(0x2578a3, 0.2), 2.36, 1.805, 0.084, 0, 0, 0.013, 0.038);
  const lines = raw(0x71bff9, 0.24);
  for (let i = -4; i <= 4; i++) block(sheet, lines, 0.006, 1.68, 0.004, i * 0.236, 0, 0.057);
  for (let i = -3; i <= 3; i++) block(sheet, lines, 2.16, 0.006, 0.004, 0, i * 0.228, 0.057);
  const connectors: { mesh: T.Mesh; after: number }[] = [];
  const ink = raw(0xffbe6f, 0.85);
  for (const x of [-1.16, 1.16]) block(sheet, ink, 0.031, 1.783, 0.029, x, 0, 0.017);
  for (const y of [-0.883, 0.883]) block(sheet, ink, 2.34, 0.031, 0.028, 0, y, 0.017);
  block(sheet, ink, 1.3, 0.062, 0.017, -0.253, 0.65, 0.062);
  const pieces = Array.from({ length: 12 }, (_, i) => {
    const row = Math.floor(i / 4),
      x = -0.73 + (row % 2 ? 3 - (i % 4) : i % 4) * 0.49,
      y = 0.327 - row * 0.426;
    if (i)
      connectors.push({
        mesh:
          i % 4 === 0
            ? block(sheet, ink, 0.024, 0.245, 0.015, x, y + 0.21, 0.07)
            : block(sheet, ink, 0.24, 0.028, 0.016, x + (row % 2 ? 0.245 : -0.245), y, 0.07),
        after: i,
      });
    const pad = block(sheet, i % 2 ? blue : amber, 0.324, 0.236, 0.039, x, y, 0.067, 0.012);
    return pad;
  });
  function update(data: LoopVisual, readout: Readout, layout: Layout, step?: string) {
    for (const area of positions) {
      const p = layout.centers[area];
      areas[area].mount.position.set(p.x, 0, p.z);
    }
    equipment(data, step);
    const { actual, expected, gaugeMax } = readout;
    barPair.forEach((bar, i) => {
      const v = i ? actual : expected;
      bar.present = v !== undefined;
      bar.goal = ((v ?? 0) * 1.72) / gaugeMax;
      if (!bar.present) bar.amount = 0;
    });
    measured.color.set(readout.alert ? 0xff9276 : 0x41ebdf);
    barPair[1].fluid.uniforms.hue.value.set(readout.alert ? 0xff7552 : 0x1bf0cd);
    people.forEach(({ node, gem, beam, color, line }, i) => {
      const m = data.team[i];
      node.visible = beam.visible = !!m;
      if (!m) return;
      const n = data.team.length;
      const a = (i * tau) / n + 0.33,
        x = n === 1 ? 0 : Math.sin(a) * 1.07,
        y = 1.58 + (n <= 4 ? Math.sin(a) * 0.09 : (i % 2) * 0.51),
        z = n === 1 ? 0 : Math.cos(a) * 1.07;
      node.position.set(x, y, z);
      const tone = m.state === 'error' ? 0xff6e7c : line.color;
      color.emissive.set(tone);
      color.emissiveIntensity = m.state === 'active' ? 0.68 : m.state === 'done' ? 0.24 : 0.08;
      gem.visible = m.state !== 'waiting';
      const dest = new T.Vector3(0, 0.3, 0),
        dir = dest.clone().sub(node.position);
      beam.position.lerpVectors(node.position, dest, 0.5);
      beam.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), dir.clone().normalize());
      beam.scale.set(0.012, dir.length(), 0.012);
    });
    dataRelay.visible = relayRing.visible = data.team.length > 0;
    pieces.forEach((p, i) => {
      p.visible = !!data.draft && i < data.draft.steps;
    });
    connectors.forEach(({ mesh, after }) => (mesh.visible = !!data.draft && data.draft.steps > after));
    ink.opacity = data.draft ? 0.98 : data.phase === 'planning' ? 0.64 : 0.25;
  }
  let close = 0;
  function draw(data: LoopVisual, chosen: Area, split: number, age: number, ease: number, focused?: Area) {
    let settle = false;
    const pulse = 0.5 + 0.5 * Math.sin(age * 0.0038);
    for (const a of positions) {
      const { light, under, wave, body, mount } = areas[a];
      const scale = (focused && focused !== a ? 0 : 1) - mount.scale.x;
      mount.scale.setScalar(
        Math.abs(scale) < 0.003 ? (focused && focused !== a ? 0 : 1) : mount.scale.x + scale * ease,
      );
      mount.visible = mount.scale.x > 0.015;
      if (Math.abs(scale) > 0.002) settle = true;
      const selected = a === chosen;
      light.opacity = selected ? 1 : 0.63;
      under.opacity = selected ? 0.59 + pulse * 0.34 : 0.11;
      wave.scale.setScalar(selected ? 1.03 + pulse * 0.06 : 1);
      const dy = (selected ? 0.406 : 0.258) - body.position.y;
      body.position.y += dy * ease;
      if (Math.abs(dy) > 0.001) settle = true;
    }
    close += (Number(focused === 'experiment') - close) * ease;
    const ratio = 1 - close;
    mainSlot.position.set(extra ? 0.29 * ratio : 0, 0, extra ? 0.29 * ratio : 0);
    mainSlot.scale.setScalar(extra ? 0.82 + close * 0.21 : 0.95 + close * 0.08);
    backSlot.scale.setScalar(0.64 * ratio);
    backSlot.visible = ratio > 0.03;
    main?.split(split);
    holder.rotation.set(-0.57, Math.sin(age * 0.00039) * 0.21 + 0.11, -0.066);
    dataRelay.rotation.set(0.56, age * 0.00061, 0.09);
    relayRing.rotation.y = age * 0.00041;
    hub.position.y = 0.39 + 0.04 * pulse;
    lens.visible = cage.visible = !!model;
    barPair.forEach(({ fill, top, present, goal }, i) => {
      const bar = barPair[i];
      const d = goal - bar.amount;
      bar.amount += d * ease;
      if (Math.abs(d) > 0.001) settle = true;
      fill.visible = top.visible = present;
      fill.scale.y = Math.max(0.002, bar.amount);
      fill.position.y = 0.689 + bar.amount * 0.5;
      top.position.y = 0.695 + bar.amount;
    });
    people.forEach(({ node, gem, orbit }, i) => {
      const member = data.team[i];
      if (!member) return;
      gem.rotation.set(0.63, 0.21 + i + age * 0.0006, 0.18);
      orbit.rotation.z = 0.6 + age * 0.00026;
      node.scale.setScalar(member.state === 'active' ? 1.14 + pulse * 0.23 : 1);
    });
    sheet.position.y = 1.28 + (data.draft ? pulse * 0.046 : 0);
    return settle;
  }
  function dispose() {
    for (const mesh of batches) mesh.dispose();
    managed.forEach((item) => item.dispose());
    devices.dispose();
    kit.dispose();
  }
  function anchors(area: Area, data: LoopVisual, values: Readout) {
    if (area === 'experiment')
      return main?.anchors.map(({ name, object }) => ({ title: name, info: '组件示意', object })) ?? [];
    if (area === 'evidence')
      return [
        {
          title: '事前预测',
          info: values.forecast.replace(/^预测 /, ''),
          object: barPair[0].present ? barPair[0].top : gauge,
        },
        { title: '实测结果', info: values.observed, object: barPair[1].present ? barPair[1].top : gauge },
      ];
    if (area === 'review')
      return data.team
        .slice(0, people.length)
        .map((m, i) => ({ title: m.role + ' · ' + roles[m.state], info: m.model, object: people[i].node }));
    if (area === 'proposal')
      return [
        {
          title: data.draft?.title ?? '待生成',
          info: data.draft
            ? data.draft.steps + ' 步' + (data.draft.steps > 12 ? ' · 图示前 12 步' : ' · 数量示意')
            : (data.direction ?? '下一轮草稿'),
          object: sheet,
        },
      ];
    if (!model) return [];
    const elements = new Map<string, { count: number; object: T.Mesh }>();
    model.atoms.forEach((a, i) => {
      const item = elements.get(a.element);
      if (item) item.count++;
      else elements.set(a.element, { count: 1, object: atoms[i] });
    });
    return [...elements.entries()].map(([title, item]) => ({
      title,
      info: item.count + ' 个原子',
      object: item.object,
    }));
  }
  return { areas, holder, setModel, update, draw, anchors, dispose };
}
