import * as T from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

export type Station = {
  id: string;
  code: string;
  name: string;
  platformId?: number;
  parentId?: string;
  ordinal?: number;
};

const colors = new Map([
  ['ACT-CPP-Parameters', 0x39e6fd],
  ['ACT-SLP-Filter', 0x59f2bc],
  ['ACT-SLP-Drying', 0xb69aff],
  ['ACT-FRP-LiquidInput', 0x31c4ff],
  ['ACT-FRP-SolidInput', 0xffc252],
  ['ACT-FRP-GeneralReact', 0xff718e],
  ['ACT-SLP-Quenching', 0x729aff],
  ['ACT-SLP-Extract', 0xb6ed61],
  ['ACT-REP-TASK', 0xff965f],
]);
const platformColors = new Map([
  [2, 0x55dffa],
  [3, 0x4bd7a9],
  [4, 0xff996a],
  [5, 0xff8eb1],
  [6, 0x998cff],
  [7, 0x4de4e0],
  [8, 0xf181ee],
]);
export const palette = (code: string, platformId?: number) =>
  colors.get(code) ?? platformColors.get(platformId ?? 0) ?? 0x77c6fe;

// An abstract instrument for each catalog operation. The parts are illustrative,
// not equipment specifications. The root stays on the table while the lid opens.
export function instruments() {
  const textures = new Set<T.Texture>();
  const geometries = new Map<string, T.BufferGeometry>();
  const materials = new Map<string, T.Material>();
  function geometry(key: string, make: () => T.BufferGeometry) {
    if (!geometries.has(key)) geometries.set(key, make());
    return geometries.get(key)!;
  }
  function material<M extends T.Material>(key: string, make: () => M) {
    if (!materials.has(key)) materials.set(key, make());
    return materials.get(key)! as M;
  }
  function image(draw: (c: CanvasRenderingContext2D) => void, w = 128, h = 128) {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    draw(canvas.getContext('2d')!);
    const tex = new T.CanvasTexture(canvas);
    tex.colorSpace = T.SRGBColorSpace;
    textures.add(tex);
    return tex;
  }
  // Local studio light cards. Their reflections travel over the housing and
  // glass as the camera moves. No outside resources or HDR images are loaded.
  const faces = Array.from({ length: 6 }, (_, i) => {
    const face = document.createElement('canvas');
    face.width = face.height = 256;
    const ctx = face.getContext('2d')!;
    const grad = ctx.createLinearGradient(0, 0, 0, 256);
    for (const [at, color] of [
      [0, '#95c8ff'],
      [0.33, '#405579'],
      [0.49, '#0d1b35'],
      [0.51, '#9cb6ce'],
      [0.67, '#233044'],
      [1, '#081427'],
    ] as const)
      grad.addColorStop(at, color);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);
    ctx.fillStyle = '#f7ffff';
    ctx.fillRect(25, 8, 29, 186);
    ctx.fillRect(75, 8, 7, 186);
    ctx.fillStyle = i % 2 ? '#8bf4ff' : '#9b82fe';
    ctx.fillRect(199, 3, 33, 182);
    if (i === 2) {
      ctx.fillStyle = '#e2f7ff';
      ctx.fillRect(96, 0, 122, 248);
    }
    return face;
  });
  const env = new T.CubeTexture(faces);
  env.colorSpace = T.SRGBColorSpace;
  env.needsUpdate = true;
  textures.add(env);
  const powder = (color: number, metal = 0.13, shine = 43) =>
    material(
      'paint' + [color, metal, shine],
      () =>
        new T.MeshPhongMaterial({
          color,
          specular: 0x617086,
          shininess: shine,
          envMap: env,
          combine: T.MixOperation,
          reflectivity: metal,
        }),
    );
  const light = (color: number) => material('light' + color, () => new T.MeshBasicMaterial({ color }));
  const glass = (color: number, opacity: number) =>
    material(
      'glass' + [color, opacity],
      () =>
        new T.MeshPhongMaterial({
          color,
          transparent: true,
          opacity,
          depthWrite: false,
          shininess: 96,
          specular: 0xffffff,
          envMap: env,
          combine: T.MixOperation,
          reflectivity: 0.54,
        }),
    );
  const silver = powder(0x7f9bb8, 0.6, 110),
    trim = powder(0xe2ecfa, 0.43, 80),
    base = powder(0x101d39, 0.22, 48);
  const frame = powder(0x29395a, 0.28, 62),
    black = powder(0x081023, 0.04, 18),
    ceramic = powder(0xb6c8dd, 0.23, 72);
  const gloss = glass(0x9ddcff, 0.27),
    window = glass(0x6bccff, 0.2);
  const glowMap = image((c) => {
    const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, '#fff');
    g.addColorStop(0.36, '#ffffff6e');
    g.addColorStop(1, '#fff0');
    c.fillStyle = g;
    c.fillRect(0, 0, 128, 128);
  });
  function mesh(parent: T.Object3D, geom: T.BufferGeometry, mat: T.Material, x: number, y: number, z: number) {
    const item = new T.Mesh(geom, mat);
    item.position.set(x, y, z);
    parent.add(item);
    return item;
  }
  function block(
    g: T.Object3D,
    mat: T.Material,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    r = 0.028,
  ) {
    const geo = geometry('block' + [w, h, d, r], () =>
      r ? new RoundedBoxGeometry(w, h, d, 2, r) : new T.BoxGeometry(w, h, d),
    );
    return mesh(g, geo, mat, x, y, z);
  }
  function cylinder(
    g: T.Object3D,
    mat: T.Material,
    r: number,
    h: number,
    x: number,
    y: number,
    z: number,
    top = r,
    n = 40,
  ) {
    return mesh(
      g,
      geometry('cyl' + [r, h, top, n], () => new T.CylinderGeometry(top, r, h, n)),
      mat,
      x,
      y,
      z,
    );
  }
  function hoop(g: T.Object3D, mat: T.Material, r: number, t: number, x: number, y: number, z: number) {
    const m = mesh(
      g,
      geometry('ring' + [r, t], () => new T.TorusGeometry(r, t, 8, 64)),
      mat,
      x,
      y,
      z,
    );
    m.rotation.x = Math.PI / 2;
    return m;
  }
  function pipe(g: T.Object3D, mat: T.Material, points: number[][], r = 0.023) {
    const path = new T.CatmullRomCurve3(points.map(([x, y, z]) => new T.Vector3(x, y, z)));
    return mesh(
      g,
      geometry('tube' + [...points, r], () => new T.TubeGeometry(path, 40, r, 8, false)),
      mat,
      0,
      0,
      0,
    );
  }
  function haze(g: T.Object3D, color: number, x: number, y: number, z: number, w: number, h: number, power = 0.27) {
    const m = material(
      'glow' + [color, power],
      () =>
        new T.SpriteMaterial({
          map: glowMap,
          blending: T.AdditiveBlending,
          depthWrite: false,
          color,
          opacity: power,
        }),
    );
    const s = new T.Sprite(m);
    s.position.set(x, y, z);
    s.scale.set(w, h, 1);
    g.add(s);
  }
  function pad(g: T.Object3D, color: number, w: number, d: number, y: number, opacity = 0.55) {
    const m = material(
      'pad' + [color, opacity],
      () =>
        new T.MeshBasicMaterial({
          map: glowMap,
          color,
          transparent: true,
          depthWrite: false,
          opacity,
          blending: color ? T.AdditiveBlending : T.NormalBlending,
        }),
    );
    const plane = mesh(
      g,
      geometry('floor', () => new T.PlaneGeometry(1, 1)),
      m,
      0,
      y,
      0,
    );
    plane.scale.set(w, d, 1);
    plane.rotation.x = -Math.PI / 2;
  }
  function screen(g: T.Object3D, color: number, x: number, y: number, z: number, w: number, h: number) {
    const m = material('screen' + color, () => {
      const tex = image(
        (c) => {
          const ink = '#' + color.toString(16).padStart(6, '0');
          c.fillStyle = '#061c33';
          c.fillRect(0, 0, 256, 112);
          c.fillStyle = ink;
          for (let i = 0; i < 8; i++) c.fillRect(15 + i * 29, 14, 20, 4);
          c.strokeStyle = ink;
          c.lineWidth = 4;
          c.beginPath();
          for (let i = 0; i <= 228; i++)
            c.lineTo(
              14 + i,
              86 -
                36 * Math.exp(-(((i - 51) / 10) ** 2)) -
                54 * Math.exp(-(((i - 126) / 15) ** 2)) -
                23 * Math.exp(-(((i - 183) / 7) ** 2)),
            );
          c.stroke();
        },
        256,
        112,
      );
      return new T.MeshBasicMaterial({ map: tex });
    });
    block(g, black, w + 0.11, h + 0.11, 0.052, x, y, z, 0.025);
    mesh(
      g,
      geometry('floor', () => new T.PlaneGeometry(1, 1)),
      m,
      x,
      y,
      z + 0.029,
    ).scale.set(w, h, 1);
  }
  function baseDeck(g: T.Group, tone: number) {
    pad(g, 0, 4, 3.5, -0.015, 0.92);
    pad(g, tone, 4.05, 3.38, -0.012, 0.23);
    block(g, black, 2.54, 0.2, 2.2, 0, 0.11, 0, 0.09);
    block(g, light(tone), 2.64, 0.044, 2.28, 0, 0.22, 0, 0.02);
    block(g, base, 2.71, 0.22, 2.34, 0, 0.349, 0, 0.09);
    block(g, frame, 2.57, 0.07, 2.21, 0, 0.479, 0, 0.034);
    block(g, black, 2.37, 0.05, 2, 0, 0.52, 0, 0.024);
    block(g, light(tone), 0.55, 0.029, 0.03, -0.75, 0.35, 1.17, 0.01);
    haze(g, tone, -0.75, 0.35, 1.2, 1.45, 0.32, 0.5);
    for (let i = 0; i < 6; i++) block(g, silver, 0.044, 0.075, 0.022, 0.6 + i * 0.079, 0.35, 1.17, 0.01);
    for (const x of [-1.05, 1.05])
      for (const z of [-0.88, 0.88]) cylinder(g, silver, 0.052, 0.018, x, 0.55, z, 0.052, 6);
  }
  function vessel(g: T.Group, x: number, y: number, z: number, color: number, height: number, r: number) {
    const liquid = material(
      'liquid' + color,
      () =>
        new T.MeshPhongMaterial({
          color,
          emissive: color,
          emissiveIntensity: 0.29,
          shininess: 80,
          specular: 0xedffff,
        }),
    );
    cylinder(g, liquid, r * 0.93, height * 0.62, x, y + height * 0.31, z);
    hoop(g, light(color), r * 0.91, 0.011, x, y + height * 0.62, z);
    cylinder(g, gloss, r, height, x, y + height * 0.5, z);
    cylinder(g, gloss, r, 0.105, x, y + height + 0.052, z, r * 0.49);
    cylinder(g, silver, r * 0.53, 0.12, x, y + height + 0.157, z);
    cylinder(g, black, r * 0.57, 0.038, x, y + height + 0.214, z);
    hoop(g, trim, r, 0.014, x, y + 0.018, z);
  }
  function column(g: T.Group, head: T.Group, tone: number) {
    block(g, ceramic, 1.99, 0.38, 1.46, 0, 0.2, 0, 0.07);
    block(g, frame, 1.91, 0.285, 0.1, 0, 0.2, 0.728);
    screen(g, tone, -0.24, 0.19, 0.787, 0.83, 0.148);
    cylinder(g, trim, 0.089, 0.063, 0.63, 0.2, 0.82).rotation.x = Math.PI / 2;
    block(g, frame, 1.66, 2.02, 0.22, -0.1, 1.37, -0.49, 0.065);
    for (const x of [-0.78, 0.56]) cylinder(g, silver, 0.052, 2.25, x, 1.5, -0.35);
    for (const [i, x] of [-0.46, 0.18].entries()) {
      block(g, base, 0.47, 0.33, 0.74, x, 0.55, -0.07);
      cylinder(g, trim, 0.204, 0.13, x, 0.775, 0.12);
      cylinder(g, gloss, 0.171, 1.27, x, 1.44, 0.12);
      cylinder(g, powder(i ? 0x2caac7 : 0x335bad), 0.129, 1.16, x, 1.43, 0.12);
      cylinder(g, light(i ? 0x68eee7 : tone), 0.137, i ? 0.86 : 1.01, x, i ? 1.26 : 1.335, 0.12);
      for (let j = 0; j < 9; j++)
        block(g, trim, j % 3 ? 0.047 : 0.093, 0.01, 0.012, x + 0.05, 0.94 + j * 0.12, 0.28, 0);
      for (const yy of [0.89, 2.01]) {
        hoop(g, silver, 0.186, 0.038, x, yy, 0.12);
        cylinder(g, frame, 0.204, 0.084, x, yy + 0.061, 0.12);
      }
      cylinder(head, silver, 0.209, 0.16, x, 2.18, 0.12);
      cylinder(head, black, 0.126, 0.095, x, 2.304, 0.12);
      cylinder(head, light(tone), 0.13, 0.024, x, 2.35, 0.12);
      pipe(
        head,
        silver,
        [
          [x, 2.36, 0.12],
          [x, 2.56, 0.12],
          [x - 0.09, 2.63, -0.19],
          [x - 0.12, 2.51, -0.45],
        ],
        0.033,
      );
    }
    vessel(g, 0.776, 0.414, 0.23, 0x199fda, 0.62, 0.213);
    pipe(g, silver, [
      [0.78, 1.24, 0.23],
      [0.85, 1.43, 0.1],
      [0.81, 1.75, -0.32],
      [0.47, 1.78, -0.42],
    ]);
    block(head, ceramic, 1.74, 0.13, 0.52, -0.1, 2.47, -0.455);
    block(head, light(tone), 1.2, 0.033, 0.024, -0.12, 2.48, -0.19);
  }
  function filtration(g: T.Group, head: T.Group, tone: number) {
    cylinder(g, frame, 0.96, 0.24, 0, 0.127, 0);
    cylinder(g, silver, 0.91, 0.07, 0, 0.28, 0);
    hoop(g, light(tone), 0.9, 0.017, 0, 0.269, 0);
    for (const x of [-0.688, 0.688])
      for (const z of [-0.32, 0.32]) {
        cylinder(g, silver, 0.049, 1.15, x, 0.87, z);
        cylinder(g, base, 0.082, 0.13, x, 0.375, z);
      }
    vessel(g, 0, 0.322, 0, 0x19a994, 0.536, 0.36);
    cylinder(g, trim, 0.08, 0.177, 0, 1.056, 0, 0.31);
    cylinder(g, silver, 0.33, 0.24, 0, 1.214, 0, 0.692);
    cylinder(g, base, 0.906, 0.164, 0, 1.413, 0);
    hoop(g, light(tone), 0.875, 0.021, 0, 1.339, 0);
    cylinder(g, gloss, 0.722, 0.59, 0, 1.781, 0);
    cylinder(g, powder(0x168d89), 0.681, 0.32, 0, 1.65, 0);
    hoop(g, light(tone), 0.688, 0.016, 0, 1.819, 0);
    for (let i = 0; i < 10; i++) {
      const x = Math.cos((i * Math.PI) / 5) * 0.803,
        z = Math.sin((i * Math.PI) / 5) * 0.803;
      cylinder(g, silver, 0.028, 0.607, x, 1.809, z);
      cylinder(head, trim, 0.06, 0.076, x, 2.19, z, 0.06, 6);
    }
    cylinder(head, silver, 0.9, 0.1, 0, 2.095, 0);
    hoop(head, trim, 0.686, 0.045, 0, 2.151, 0);
    cylinder(head, base, 0.64, 0.06, 0, 2.15, 0);
    for (let i = 0; i < 6; i++) hoop(head, i === 4 ? light(tone) : silver, 0.15 + i * 0.075, 0.012, 0, 2.19, 0);
    cylinder(head, trim, 0.186, 0.141, 0, 2.25, 0);
    cylinder(head, base, 0.108, 0.153, 0, 2.374, 0);
    pipe(
      head,
      silver,
      [
        [0, 2.44, 0],
        [0, 2.63, 0],
        [0.17, 2.73, -0.1],
        [0.39, 2.68, -0.31],
        [0.4, 2.282, -0.48],
      ],
      0.044,
    );
    haze(g, tone, 0, 1.68, 0.6, 1.65, 0.62, 0.16);
  }
  function drying(g: T.Group, head: T.Group, tone: number) {
    block(g, ceramic, 1.92, 1.95, 1.48, 0, 1.03, 0, 0.105);
    block(g, frame, 1.79, 1.806, 0.14, 0, 1.046, 0.72, 0.056);
    block(g, black, 1.304, 1.45, 0.044, -0.144, 1.1, 0.804, 0.024);
    for (let i = 0; i < 3; i++) {
      const y = 0.59 + i * 0.397;
      block(g, silver, 1.106, 0.044, 0.12, -0.14, y, 0.85, 0.02);
      block(g, light(tone), 1.049, 0.014, 0.023, -0.14, y + 0.043, 0.918, 0.006);
      for (let j = 0; j < 5; j++) {
        const x = -0.54 + j * 0.197;
        cylinder(g, glass(0xb888f9, 0.66), 0.062, 0.197, x, y + 0.148, 0.861);
        cylinder(g, trim, 0.062, 0.034, x, y + 0.263, 0.861);
      }
    }
    block(g, window, 1.24, 1.39, 0.032, -0.14, 1.105, 0.931, 0.016);
    block(g, silver, 0.066, 0.71, 0.115, 0.532, 1.125, 0.92);
    screen(g, tone, 0.72, 1.596, 0.811, 0.204, 0.214);
    for (let i = 0; i < 4; i++)
      block(g, i ? black : light(tone), 0.15, 0.034, 0.04, 0.725, 1.19 - i * 0.115, 0.81, 0.012);
    for (let i = 0; i < 8; i++) block(g, base, 0.032, 0.044, 0.75, 0.955, 0.406 + i * 0.105, -0.17, 0.009);
    block(g, black, 1.6, 0.089, 0.03, 0, 0.235, 0.809, 0.024);
    block(g, light(tone), 1.45, 0.019, 0.02, 0, 0.241, 0.832, 0.008);
    block(head, base, 1.95, 0.113, 1.5, 0, 2.038, 0, 0.05);
    block(head, trim, 2, 0.117, 1.53, 0, 2.146, 0, 0.055);
    cylinder(head, frame, 0.394, 0.068, 0, 2.23, -0.14);
    hoop(head, light(tone), 0.355, 0.012, 0, 2.27, -0.14);
    for (let i = 0; i < 7; i++) block(head, black, 0.027, 0.018, 0.46, -0.24 + i * 0.08, 2.278, -0.14, 0);
    haze(g, tone, -0.14, 1.12, 1, 1.6, 1.6, 0.17);
  }
  // Self-contained category illustrations. No user fields alter the shapes,
  // fill levels, colors or dimensions. Only the global operation ordinal is data.
  function numberPlate(parent: T.Group, ordinal: number, tone: number) {
    const plate = material('ordinal-' + ordinal + '-' + tone, () => {
      const map = image(
        (ctx) => {
          const accent = '#' + tone.toString(16).padStart(6, '0');
          ctx.fillStyle = '#07142b';
          ctx.fillRect(0, 0, 256, 128);
          ctx.strokeStyle = accent;
          ctx.lineWidth = 8;
          ctx.strokeRect(4, 4, 248, 120);
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = '#f2fdff';
          ctx.font = 'bold ' + (ordinal >= 100 ? '94' : '108') + 'px monospace';
          ctx.fillText(String(ordinal).padStart(2, '0'), 128, 67);
        },
        256,
        128,
      );
      return new T.MeshBasicMaterial({ map });
    });
    // A sloping plaque remains legible from both front and overview angles.
    const label = mesh(
      parent,
      geometry('floor', () => new T.PlaneGeometry(1, 1)),
      plate,
      0,
      0.35,
      1.288,
    );
    label.rotation.x = -0.57;
    label.scale.set(0.84, 0.42, 1);
  }

  function globe(g: T.Group, mat: T.Material, r: number, x: number, y: number, z: number) {
    const sphere = mesh(
      g,
      geometry('sphere', () => new T.SphereGeometry(1, 40, 26)),
      mat,
      x,
      y,
      z,
    );
    sphere.scale.setScalar(r);
    return sphere;
  }
  function plinth(g: T.Group, tone: number, r = 0.91) {
    cylinder(g, frame, r, 0.18, 0, 0.1, 0);
    cylinder(g, silver, r * 0.95, 0.073, 0, 0.228, 0);
    hoop(g, light(tone), r * 0.94, 0.018, 0, 0.209, 0);
    cylinder(g, black, r * 0.87, 0.04, 0, 0.28, 0);
  }
  function pillar(g: T.Group, x: number, z: number, top: number) {
    cylinder(g, base, 0.115, 0.16, x, 0.382, z);
    cylinder(g, silver, 0.051, top - 0.4, x, (top + 0.4) / 2, z);
    cylinder(g, trim, 0.084, 0.085, x, top - 0.05, z);
  }

  // A paired glass silhouette with an offset central drop.
  function liquid(g: T.Group, cap: T.Group, tone: number) {
    block(g, ceramic, 2.03, 0.3, 1.46, 0, 0.17, 0, 0.07);
    block(g, base, 1.89, 0.14, 0.055, 0, 0.176, 0.735);
    block(g, light(tone), 1.37, 0.022, 0.03, 0, 0.18, 0.765);
    block(g, frame, 1.6, 1.97, 0.19, 0, 1.3, -0.53, 0.066);
    for (const sign of [-1, 1]) {
      const x = 0.579 * sign;
      pillar(g, sign * 0.853, -0.33, 2.53);
      cylinder(g, frame, 0.33, 0.21, x, 0.43, 0.04);
      vessel(g, x, 0.52, 0.04, sign < 0 ? tone : 0x4286db, 1.24, 0.267);
      for (const y of [0.56, 1.72]) hoop(g, silver, 0.278, 0.027, x, y, 0.04);
      cylinder(cap, ceramic, 0.222, 0.125, x, 2.045, 0.04);
      hoop(cap, light(tone), 0.217, 0.015, x, 2.07, 0.04);
      pipe(
        cap,
        trim,
        [
          [x, 2.09, 0.04],
          [x, 2.34, 0.04],
          [0.38 * sign, 2.49, 0.04],
          [0.09 * sign, 2.49, 0.04],
        ],
        0.041,
      );
    }
    block(cap, frame, 1.95, 0.16, 0.42, 0, 2.51, -0.39, 0.065);
    block(cap, light(tone), 1.25, 0.028, 0.03, 0, 2.51, -0.172);
    cylinder(cap, base, 0.148, 0.35, 0, 2.35, 0.043);
    cylinder(cap, silver, 0.09, 0.175, 0, 2.09, 0.043, 0.126);
    const curve = geometry(
      'drop',
      () =>
        new T.LatheGeometry(
          [
            [0, 0],
            [0.096, 0.024],
            [0.167, 0.095],
            [0.179, 0.168],
            [0.15, 0.261],
            [0.088, 0.363],
            [0.036, 0.48],
            [0, 0.6],
          ].map(([x, y]) => new T.Vector2(x, y)),
          32,
        ),
    );
    mesh(g, curve, powder(tone, 0.33, 110), 0, 1.26, 0.075);
    haze(g, tone, 0, 1.4, 0.2, 0.68, 0.78, 0.32);
    cylinder(g, base, 0.244, 0.158, 0, 0.41, 0.076);
    cylinder(g, gloss, 0.21, 0.425, 0, 0.691, 0.076);
    hoop(g, light(tone), 0.21, 0.015, 0, 0.895, 0.076);
  }

  // A faceted hopper and suspended crystals distinguish solids from liquids.
  function solids(g: T.Group, cap: T.Group, tone: number) {
    plinth(g, tone, 1.008);
    for (const x of [-0.798, 0.798]) pillar(g, x, -0.32, 2.19);
    cylinder(g, ceramic, 0.51, 0.23, 0, 0.43, 0, 0.64, 8);
    cylinder(g, black, 0.5, 0.042, 0, 0.554, 0, 0.5, 8);
    cylinder(g, silver, 0.16, 0.24, 0, 0.962, 0, 0.204, 8);
    cylinder(g, frame, 0.2, 0.52, 0, 1.311, 0, 0.797, 8);
    cylinder(g, light(tone), 0.794, 0.046, 0, 1.582, 0, 0.812, 8);
    cylinder(g, glass(0xffdf90, 0.25), 0.815, 0.709, 0, 1.961, 0, 0.888, 8);
    const crystal = geometry('crystal', () => new T.OctahedronGeometry(1));
    for (let i = 0; i < 13; i++) {
      const angle = 2.4 * i,
        r = 0.49 * Math.sqrt(i / 12);
      const jewel = mesh(
        g,
        crystal,
        i % 3 ? powder(tone, 0.23, 90) : light(0xffdd92),
        Math.sin(angle) * r,
        1.79 + 0.14 * (1 - r) + 0.09 * Math.cos(i),
        Math.cos(angle) * r,
      );
      jewel.scale.set(0.199, 0.21, 0.177);
      jewel.rotation.set(0.31 * i, 0.82 * i, 0.1 * i);
    }
    cylinder(cap, trim, 0.91, 0.11, 0, 2.347, 0, 0.864, 8);
    cylinder(cap, base, 0.715, 0.09, 0, 2.441, 0, 0.632, 8);
    cylinder(cap, light(tone), 0.323, 0.021, 0, 2.495, 0, 0.33, 8);
    block(cap, frame, 0.499, 0.108, 0.17, 0, 2.558, 0);
    haze(g, tone, 0, 1.84, 0.669, 1.83, 0.81, 0.21);
  }

  // A single spherical chamber inside two offset orbital frames.
  function reaction(g: T.Group, cap: T.Group, tone: number) {
    plinth(g, tone, 1.02);
    cylinder(g, base, 0.57, 0.295, 0, 0.439, 0, 0.435);
    hoop(g, light(tone), 0.45, 0.022, 0, 0.58, 0);
    for (const sign of [-1, 1]) {
      const x = 0.934 * sign;
      block(g, frame, 0.135, 1.17, 0.22, x, 0.857, 0, 0.043);
      const axle = cylinder(g, trim, 0.156, 0.213, x, 1.37, 0);
      axle.rotation.z = Math.PI / 2;
    }
    const ring = hoop(g, silver, 0.963, 0.052, 0, 1.37, 0);
    ring.rotation.set(0.07, 0.02, 0.2);
    const trace = hoop(g, light(tone), 0.833, 0.016, 0, 1.37, 0);
    trace.rotation.set(0.49, 0.68, -0.38);
    globe(g, glass(0xffadc4, 0.29), 0.704, 0, 1.37, 0);
    globe(g, powder(0xb82856, 0.45, 99), 0.563, 0, 1.37, 0);
    hoop(g, light(tone), 0.577, 0.026, 0, 1.37, 0);
    haze(g, tone, 0, 1.37, 0.62, 1.73, 1.38, 0.4);
    cylinder(g, gloss, 0.317, 0.292, 0, 2.085, 0, 0.22);
    cylinder(cap, frame, 0.386, 0.142, 0, 2.284, 0);
    hoop(cap, light(tone), 0.366, 0.021, 0, 2.346, 0);
    cylinder(cap, silver, 0.24, 0.21, 0, 2.45, 0);
    cylinder(cap, base, 0.174, 0.08, 0, 2.594, 0);
  }

  // A banded hexagonal jacket with frosted vertical facets.
  function quench(g: T.Group, cap: T.Group, tone: number) {
    plinth(g, tone, 1.019);
    cylinder(g, base, 0.864, 0.248, 0, 0.408, 0, 0.789, 6);
    cylinder(g, glass(0xa4cbff, 0.35), 0.775, 1.43, 0, 1.239, 0, 0.775, 6);
    cylinder(g, powder(0x3e5bbd, 0.36, 90), 0.6, 1.384, 0, 1.236, 0, 0.6, 6);
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3;
      const x = Math.sin(a) * 0.79,
        z = Math.cos(a) * 0.79;
      block(g, trim, 0.121, 1.475, 0.13, x, 1.244, z, 0.025).rotation.y = a;
      block(g, light(tone), 0.04, 1.249, 0.042, x * 1.09, 1.238, z * 1.09, 0.01).rotation.y = a;
    }
    for (let i = 0; i < 7; i++) hoop(g, i % 2 ? silver : light(0x93dfff), 0.785, 0.027, 0, 0.584 + 0.204 * i, 0);
    cylinder(cap, ceramic, 0.923, 0.143, 0, 2.003, 0, 0.784, 6);
    cylinder(cap, base, 0.669, 0.145, 0, 2.131, 0, 0.616, 6);
    cylinder(cap, gloss, 0.448, 0.235, 0, 2.308, 0, 0.364, 6);
    cylinder(cap, light(tone), 0.264, 0.206, 0, 2.285, 0, 0.185, 6);
    hoop(cap, trim, 0.379, 0.018, 0, 2.427, 0);
    haze(g, tone, 0, 1.3, 0.822, 1.24, 2.07, 0.23);
  }

  // A teardrop form with two clearly separated illustrative bands.
  function extraction(g: T.Group, cap: T.Group, tone: number) {
    plinth(g, tone, 0.947);
    pillar(g, -0.763, -0.25, 2.44);
    block(g, frame, 0.94, 0.122, 0.208, -0.387, 2.144, -0.19);
    cylinder(g, trim, 0.15, 0.133, 0.072, 0.738, 0.047);
    block(g, frame, 0.546, 0.073, 0.125, 0.072, 0.731, 0.047);
    const body = geometry(
      'pear',
      () =>
        new T.LatheGeometry(
          [
            [0, 0.779],
            [0.124, 0.806],
            [0.222, 1.032],
            [0.476, 1.387],
            [0.587, 1.67],
            [0.566, 1.865],
            [0.45, 2.039],
            [0.202, 2.198],
            [0.164, 2.351],
          ].map(([x, y]) => new T.Vector2(x, y)),
          40,
        ),
    );
    mesh(g, body, glass(0xd5ffe1, 0.384), 0.072, 0, 0.047);
    cylinder(g, powder(0x459992), 0.134, 0.473, 0.072, 1.15, 0.047, 0.427);
    cylinder(g, powder(0x84b746), 0.433, 0.308, 0.072, 1.542, 0.047, 0.533);
    hoop(g, light(tone), 0.462, 0.021, 0.072, 1.393, 0.047);
    hoop(g, light(0x80ffe2), 0.533, 0.018, 0.072, 1.695, 0.047);
    cylinder(g, silver, 0.263, 0.08, 0.072, 2.173, 0.047);
    cylinder(cap, frame, 0.199, 0.115, 0.072, 2.369, 0.047);
    cylinder(cap, ceramic, 0.205, 0.154, 0.072, 2.477, 0.047, 0.28);
    cylinder(cap, light(tone), 0.229, 0.024, 0.072, 2.558, 0.047);
    for (const x of [-0.245, 0.359]) {
      cylinder(g, gloss, 0.206, 0.265, x, 0.451, 0.196, 0.219);
      hoop(g, trim, 0.218, 0.016, x, 0.59, 0.196);
    }
    haze(g, tone, 0.098, 1.426, 0.537, 1.135, 0.719, 0.214);
  }

  // Two globes, a tilted yoke and an enamel spiral. The silhouette remains
  // distinct in the compact six-station overview.
  function evaporation(g: T.Group, cap: T.Group, tone: number) {
    block(g, frame, 2.087, 0.257, 1.324, 0, 0.145, 0, 0.08);
    block(g, silver, 2.002, 0.061, 1.192, 0, 0.285, 0);
    pillar(g, 0.015, -0.416, 2.143);
    block(g, frame, 1.356, 0.189, 0.245, 0.103, 1.655, -0.317);
    cylinder(g, ceramic, 0.478, 0.328, -0.53, 0.491, 0.087, 0.548);
    hoop(g, light(tone), 0.525, 0.024, -0.53, 0.643, 0.087);
    globe(g, glass(0xffcbb9, 0.39), 0.44, -0.535, 0.901, 0.087);
    globe(g, powder(0xbd5a39, 0.33, 95), 0.332, -0.535, 0.9, 0.087);
    cylinder(g, gloss, 0.143, 0.735, -0.245, 1.357, 0.087, 0.127).rotation.z = -0.556;
    cylinder(g, frame, 0.221, 0.393, 0.005, 1.697, 0.087).rotation.z = -0.556;
    globe(g, glass(0xb6f5ff, 0.416), 0.32, 0.672, 1.022, 0.042);
    globe(g, powder(0x419aaa, 0.34, 110), 0.227, 0.672, 1.027, 0.042);
    cylinder(g, silver, 0.099, 0.192, 0.672, 1.383, 0.042);
    cylinder(g, window, 0.295, 0.973, 0.672, 1.91, 0.042);
    const coil = Array.from({ length: 64 }, (_, i) => {
      const a = (i * 6 * Math.PI) / 63;
      return [0.672 + 0.19 * Math.cos(a), 1.514 + i * 0.0123, 0.042 + 0.19 * Math.sin(a)];
    });
    pipe(g, light(tone), coil, 0.027);
    for (const y of [1.482, 2.34]) hoop(g, trim, 0.302, 0.029, 0.672, y, 0.042);
    pipe(
      cap,
      trim,
      [
        [0.03, 1.853, 0.087],
        [0.02, 2.211, 0.052],
        [0.17, 2.468, 0.042],
        [0.478, 2.53, 0.042],
        [0.659, 2.422, 0.042],
      ],
      0.046,
    );
    cylinder(cap, frame, 0.34, 0.144, 0.672, 2.403, 0.042);
    hoop(cap, light(tone), 0.33, 0.014, 0.672, 2.449, 0.042);
    haze(g, tone, -0.533, 0.976, 0.338, 0.99, 1.005, 0.24);
  }

  // Platform-level visual motifs. Counts and dimensions are decorative and
  // intentionally independent of the operation's parameters or device state.
  function arrayPlatform(g: T.Group, cap: T.Group, tone: number) {
    block(g, ceramic, 2.17, 0.32, 1.72, 0, 0.175, 0, 0.08);
    block(g, base, 2.025, 0.165, 1.555, 0, 0.396, 0, 0.06);
    block(g, light(tone), 1.34, 0.026, 0.036, 0, 0.171, 0.865, 0.007);
    for (const sign of [-1, 1]) {
      const x = sign * 0.948;
      block(g, frame, 0.179, 1.95, 0.404, x, 1.342, -0.362, 0.056);
      block(g, silver, 0.064, 1.814, 0.043, x, 1.316, -0.145, 0.019);
      cylinder(g, trim, 0.043, 1.79, x, 1.349, 0.45);
      block(g, light(tone), 0.034, 1.391, 0.025, x, 1.406, -0.117, 0.008);
      block(cap, ceramic, 0.284, 0.215, 1.249, x, 2.302, 0, 0.062);
    }
    const core = powder(tone, 0.3, 92);
    for (let i = 0; i < 12; i++) {
      const x = ((i % 4) - 1.5) * 0.406,
        z = (Math.floor(i / 4) - 1) * 0.45;
      cylinder(g, gloss, 0.149, 0.284, x, 0.608, z);
      cylinder(g, core, 0.121, 0.157, x, 0.582, z, 0.121, 12);
      hoop(g, light(i % 3 ? tone : 0x72f1ef), 0.147, 0.012, x, 0.748, z);
    }
    block(cap, frame, 1.766, 0.164, 0.501, 0, 2.298, 0, 0.044);
    block(cap, trim, 1.243, 0.355, 0.655, 0, 2.234, 0, 0.07);
    block(cap, black, 1.074, 0.173, 0.054, 0, 2.232, 0.328, 0.03);
    block(cap, light(tone), 0.809, 0.042, 0.021, 0, 2.232, 0.36, 0.009);
    for (const x of [-0.47, 0, 0.47]) {
      cylinder(cap, frame, 0.119, 0.329, x, 1.912, 0);
      cylinder(cap, silver, 0.056, 0.209, x, 1.648, 0);
      hoop(cap, light(tone), 0.073, 0.019, x, 1.673, 0);
    }
    haze(g, tone, 0, 0.812, 0.076, 2.12, 0.476, 0.26);
  }

  function towerPlatform(g: T.Group, cap: T.Group, tone: number) {
    plinth(g, tone, 1);
    const x = -0.263;
    cylinder(g, ceramic, 0.419, 0.259, x, 0.42, 0, 0.324);
    cylinder(g, glass(0x9beeff, 0.35), 0.326, 1.698, x, 1.368, 0);
    cylinder(g, powder(0x308bae, 0.42, 92), 0.174, 1.666, x, 1.362, 0);
    for (let i = 0; i < 9; i++) {
      const y = 0.617 + i * 0.185;
      cylinder(g, i % 2 ? trim : frame, 0.333, 0.059, x, y, 0);
      hoop(g, light(tone), 0.303, 0.017, x, y + 0.049, 0);
    }
    for (const z of [-0.175, 0.175]) pillar(g, -0.758, z, 2.228);
    block(g, silver, 0.44, 0.073, 0.468, -0.649, 2.195, 0);
    cylinder(g, trim, 0.283, 0.282, 0.476, 0.432, 0.058, 0.212);
    cylinder(g, gloss, 0.214, 1.037, 0.476, 1.069, 0.058);
    for (const [i, y] of [0.658, 0.977, 1.296, 1.598].entries()) {
      hoop(g, i === 3 ? light(0xffc680) : silver, 0.227, 0.033, 0.476, y, 0.058);
    }
    cylinder(g, frame, 0.259, 0.125, 0.476, 1.526, 0.058);
    cylinder(cap, trim, 0.413, 0.154, x, 2.254, 0, 0.317);
    cylinder(cap, base, 0.245, 0.078, x, 2.371, 0);
    hoop(cap, light(tone), 0.241, 0.024, x, 2.381, 0);
    pipe(
      cap,
      silver,
      [
        [x, 2.402, 0],
        [x, 2.551, 0],
        [0.012, 2.666, 0],
        [0.39, 2.572, 0.056],
        [0.476, 2.254, 0.058],
        [0.476, 1.669, 0.058],
      ],
      0.052,
    );
    cylinder(cap, ceramic, 0.128, 0.108, 0.476, 1.667, 0.058);
    haze(g, tone, x, 1.427, 0.323, 0.859, 2.018, 0.195);
  }

  function carouselPlatform(g: T.Group, cap: T.Group, tone: number) {
    plinth(g, tone, 1.01);
    cylinder(g, trim, 0.904, 0.155, 0, 0.392, 0);
    cylinder(g, base, 0.882, 0.135, 0, 0.507, 0);
    hoop(g, light(tone), 0.892, 0.024, 0, 0.455, 0);
    cylinder(g, silver, 0.153, 1.566, 0, 1.345, 0);
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4,
        x = Math.sin(a) * 0.693,
        z = Math.cos(a) * 0.693;
      cylinder(g, frame, 0.186, 0.115, x, 0.625, z, 0.186, 16);
      cylinder(g, glass(0xb4ddff, 0.38), 0.154, 0.685, x, 1.003, z);
      cylinder(g, powder(tone, 0.25, 93), 0.115, 0.304, x, 0.859, z, 0.115, 16);
      hoop(g, trim, 0.155, 0.017, x, 1.316, z);
      cylinder(g, trim, 0.158, 0.107, x, 1.39, z, 0.158, 16);
      cylinder(g, light(i % 2 ? tone : 0xa690ff), 0.123, 0.024, x, 1.458, z, 0.123, 16);
    }
    cylinder(cap, frame, 0.352, 0.193, 0, 2.112, 0);
    for (const angle of [0, Math.PI / 2]) {
      block(cap, trim, 1.896, 0.154, 0.258, 0, 2.135, 0, 0.049).rotation.y = angle;
      block(cap, light(tone), 1.68, 0.014, 0.073, 0, 2.219, 0, 0.006).rotation.y = angle;
    }
    cylinder(cap, ceramic, 0.388, 0.222, 0, 2.285, 0, 0.318);
    hoop(cap, light(tone), 0.319, 0.019, 0, 2.392, 0);
    globe(cap, powder(tone, 0.38, 110), 0.153, 0, 2.401, 0);
    haze(g, tone, 0, 1.325, 0.127, 1.85, 0.926, 0.29);
  }

  // For uncatalogued operations avoid implying a particular apparatus.
  // Distinct faceted cores identify the parent platform in the overview.
  function abstractPlatform(g: T.Group, cap: T.Group, tone: number, platform?: number) {
    const facets = platform === 2 ? 3 : platform === 3 ? 4 : platform === 4 ? 5 : platform === 5 ? 6 : 8;
    plinth(g, tone, 0.965);
    cylinder(g, frame, 0.68, 0.223, 0, 0.401, 0, 0.526, facets);
    for (const sign of [-1, 1]) {
      block(g, silver, 0.104, 1.708, 0.232, sign * 0.793, 1.16, 0, 0.028);
      block(g, light(tone), 0.028, 1.241, 0.019, sign * 0.793, 1.205, 0.12, 0.006);
    }
    const core = geometry('prism', () => new T.OctahedronGeometry(0.52, 0));
    const gem = mesh(g, core, powder(tone, 0.32, 94), 0, 1.286, 0);
    gem.rotation.set(0.26, 0.16 * facets, 0.47);
    for (const i of [0, 1, 2]) {
      const ring = hoop(g, i === 1 ? light(tone) : glass(tone, 0.6), 0.648, 0.022, 0, 1.285, 0);
      ring.rotation.set(i * 0.86, 0.5, facets * 0.07);
    }
    cylinder(cap, trim, 0.898, 0.099, 0, 2.048, 0, 0.898, facets);
    cylinder(cap, frame, 0.614, 0.188, 0, 2.181, 0, 0.496, facets);
    cylinder(cap, light(tone), 0.383, 0.017, 0, 2.285, 0, 0.383, facets);
    haze(g, tone, 0, 1.246, 0.493, 1.67, 1.633, 0.2);
  }

  const designs = new Map<string, typeof column>([
    ['ACT-CPP-Parameters', column],
    ['ACT-SLP-Filter', filtration],
    ['ACT-SLP-Drying', drying],
    ['ACT-FRP-LiquidInput', liquid],
    ['ACT-FRP-SolidInput', solids],
    ['ACT-FRP-GeneralReact', reaction],
    ['ACT-SLP-Quenching', quench],
    ['ACT-SLP-Extract', extraction],
    ['ACT-REP-TASK', evaporation],
  ]);

  function make(station: Station) {
    const tone = palette(station.code, station.platformId);
    const root = new T.Group(),
      unit = new T.Group(),
      cap = new T.Group();
    baseDeck(root, tone);
    if (station.ordinal !== undefined) numberPlate(root, station.ordinal, tone);
    root.add(unit);
    unit.add(cap);
    unit.position.y = 0.562;
    const design = designs.get(station.code);
    if (design) design(unit, cap, tone);
    else if (station.platformId === 6) arrayPlatform(unit, cap, tone);
    else if (station.platformId === 7) towerPlatform(unit, cap, tone);
    else if (station.platformId === 8) carouselPlatform(unit, cap, tone);
    else abstractPlatform(unit, cap, tone, station.platformId);
    const marker = new T.Group();
    root.add(marker);
    hoop(marker, light(tone), 1.92, 0.016, 0, 0.008, 0);
    pad(marker, tone, 4.9, 4.9, 0.003, 0.49);
    for (let i = 0; i < 48; i++) {
      const angle = (i * Math.PI) / 24;
      block(
        marker,
        light(tone),
        0.02,
        0.01,
        i % 4 ? 0.065 : 0.15,
        Math.sin(angle) * 1.77,
        0.013,
        Math.cos(angle) * 1.77,
        0,
      ).rotation.y = angle;
    }
    root.traverse((obj) => {
      obj.userData.station = station.id;
    });
    return { root, unit, cap, marker };
  }
  function dispose() {
    geometries.forEach((g) => g.dispose());
    materials.forEach((m) => m.dispose());
    textures.forEach((t) => t.dispose());
  }
  return { make, dispose };
}
