import * as T from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

export type Station = {
  id: string;
  code: string;
  name: string;
  parentId?: string;
};

export const palette = (code: string) =>
  code === 'ACT-CPP-Parameters'
    ? 0x39e6fd
    : code === 'ACT-SLP-Filter'
      ? 0x59f2bc
      : code === 'ACT-SLP-Drying'
        ? 0xb69aff
        : 0x92afd2;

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
  function make(station: Station) {
    const tone = palette(station.code);
    const root = new T.Group(),
      unit = new T.Group(),
      cap = new T.Group();
    baseDeck(root, tone);
    root.add(unit);
    unit.add(cap);
    unit.position.y = 0.562;
    if (station.code === 'ACT-CPP-Parameters') column(unit, cap, tone);
    else if (station.code === 'ACT-SLP-Filter') filtration(unit, cap, tone);
    else if (station.code === 'ACT-SLP-Drying') drying(unit, cap, tone);
    else {
      block(unit, frame, 1.8, 1.23, 1.27, 0, 0.64, 0, 0.09);
      block(cap, ceramic, 1.8, 0.13, 1.27, 0, 1.3, 0);
      screen(unit, tone, 0, 0.72, 0.641, 1, 0.32);
    }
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
