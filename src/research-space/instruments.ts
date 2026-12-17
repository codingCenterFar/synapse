import * as T from 'three';
import { Assembly, Part, type Pt, tau } from './instrument-kit';
import { modelCollection } from './instrument-models';
import { studioSurfaces } from './instrument-surfaces';

// Illustrated CAD assets, not assembly instructions or equipment parameters.
// Rendered levels and colors are visual cues independent of any draft values.
function stand(m: Assembly) {
  const s = m.part();
  s.foot([0, 0.009, 0], 3.85);
  s.bevel('graphite', [0, 0.055, 0], 1.367, 0.096);
  s.bevel('ceramic', [0, 0.188, 0], 1.49, 0.217, 0.045);
  s.hoop('chrome', [0, 0.125, 0], 1.485, 0.013);
  s.hoop('enamel', [0, 0.296, 0], 1.346, 0.006);
  s.hoop('chrome', [0, 0.295, 0], 1.373, 0.006);
  // Milled indexing marks rather than a luminous arcade ring.
  for (let i = -14; i <= 14; i++) {
    const a = 0.044 * i;
    s.block(
      i ? 'enamel' : 'azure',
      [1.423 * Math.sin(a), 0.297, 1.423 * Math.cos(a)],
      [i ? 0.007 : 0.025, 0.005, i % 5 ? 0.03 : 0.062],
      0,
      [0, a, 0],
    );
  }
  return s;
}

function tray(s: Part, w = 2.29, d = 1.61) {
  s.foot([0, 0.303, 0], w * 1.42, d / w);
  // Stepped shadow gap below the milled enclosure.
  s.block('chrome', [0, 0.428, 0], [w - 0.023, 0.022, d - 0.022], 0.01);
  s.block('graphite', [0, 0.367, 0], [w - 0.08, 0.135, d - 0.095], 0.05);
  s.block('silver', [0, 0.53, 0], [w, 0.24, d], 0.067);
  s.block('ceramic', [0, 0.673, 0], [w - 0.046, 0.079, d - 0.048], 0.033);
  s.block('graphite', [-0.36, 0.53, d * 0.5], [0.836, 0.146, 0.026], 0.012);
  for (const x of [-1, 1]) {
    for (const z of [-1, 1]) {
      const p: Pt = [x * (w * 0.5 - 0.115), 0.713, z * (d * 0.5 - 0.115)];
      s.disk('silver', p, 0.032, 0.008, 0.032, 12);
      s.disk('graphite', [p[0], 0.719, p[2]], 0.014, 0.005, 0.014, 6);
    }
  }
  s.block('teal', [-0.51, 0.53, d * 0.5 + 0.015], [0.397, 0.024, 0.009], 0);
  for (const sign of [-1, 1]) {
    for (let i = 0; i < 6; i++) {
      s.block('graphite', [(sign * w) / 2, 0.544, -0.411 + 0.077 * i], [0.009, 0.083, 0.029], 0);
    }
  }
  // Satin encoder with a ribbed grip and concentric turned-metal face.
  for (let i = 0; i < 30; i++) {
    const a = (i * tau) / 30;
    s.block(
      'enamel',
      [0.55 + 0.089 * Math.cos(a), 0.53 + 0.089 * Math.sin(a), d * 0.5 + 0.081],
      [0.007, 0.009, 0.061],
      0,
      [0, 0, a],
    );
  }
  for (let i = 0; i < 3; i++)
    s.block('stamp', [-0.19 + i * 0.053, 0.53, d * 0.5 + 0.015], [0.021, 0.027, 0.009], 0);
  s.hoop('chrome', [0.55, 0.53, d * 0.5 + 0.005], 0.119, 0.008, [0, 0, 1]);
  for (let i = -7; i <= 7; i++) {
    const a = i * 0.214;
    s.block(
      'graphite',
      [0.55 + Math.sin(a) * 0.136, 0.53 + Math.cos(a) * 0.119, d * 0.5 + 0.003],
      [0.005, 0.016, 0.007],
      0,
      [0, 0, -a],
    );
  }
  s.rod('graphite', [0.55, 0.53, d * 0.5], [0.55, 0.53, d * 0.5 + 0.033], 0.108);
  s.rod('chrome', [0.55, 0.53, d * 0.5 + 0.035], [0.55, 0.53, d * 0.5 + 0.118], 0.088);
  s.rod('enamel', [0.55, 0.53, d * 0.5 + 0.115], [0.55, 0.53, d * 0.5 + 0.121], 0.072);
  s.block('stamp', [0.55, 0.577, d * 0.5 + 0.124], [0.009, 0.051, 0.005], 0);
}

function post(s: Part, x: number, z: number, from: number, to: number) {
  s.foot([x, 0.716, z], 0.314);
  s.disk('enamel', [x, from + 0.066, z], 0.108, 0.132);
  s.disk('chrome', [x, (from + to) / 2, z], 0.046, to - from);
  s.disk('silver', [x, to - 0.093, z], 0.071, 0.132);
  s.hoop('graphite', [x, to - 0.052, z], 0.072, 0.009);
  s.disk('chrome', [x, to, z], 0.06, 0.054, 0.06, 6);
}

function rotary(m: Assembly, s: Part) {
  tray(s, 2.38, 1.44);
  const x = -0.82,
    z = 0.026;
  post(s, -1.064, -0.357, 0.71, 3.51);
  for (const y of [2.01, 3.392]) {
    s.disk('silver', [-1.064, y, -0.357], 0.087, 0.116);
    s.rod('chrome', [-1.064, y, -0.357], [-0.832, y, -0.284], 0.044);
    s.rod('graphite', [-1.064, y, -0.36], [-1.232, y, -0.36], 0.03);
    s.rod('chrome', [-1.19, y, -0.36], [-1.28, y, -0.36], 0.058, 0.056, 12);
    s.hoop('silver', [x, y, z], 0.334, 0.016);
  }
  s.block('enamel', [-0.195, 0.794, -0.245], [0.46, 0.155, 0.545], 0.055);
  s.block('silver', [-0.195, 1.579, -0.25], [0.33, 1.755, 0.41], 0.075);
  s.block('graphite', [-0.183, 1.61, -0.04], [0.146, 1.451, 0.032], 0.016);
  s.block('chrome', [-0.182, 1.606, -0.022], [0.045, 1.4, 0.019], 0.008);
  // Horizontal external arm, condenser and receiver on the left.
  const body = m.part([0, 0.16, 0]);
  body.rod('silver', [-0.172, 2.32, -0.39], [-0.172, 2.32, 0.09], 0.169);
  body.rod('edge', [x, 2.396, z], [-0.085, 2.396, z], 0.091);
  body.vial(x, 1.76, z, 0.328, 1.888, 0);
  body.lathe(
    'clear',
    [x, 0, z],
    [
      [0.082, 1.569],
      [0.088, 1.635],
      [0.268, 1.69],
      [0.328, 1.757],
    ],
  );
  body.lathe(
    'clear',
    [x, 0, z],
    [
      [0.328, 3.645],
      [0.31, 3.728],
      [0.256, 3.795],
      [0.153, 3.838],
      [0.085, 3.838],
    ],
  );
  body.coil(x, z, 1.856, 3.586, 0.203, 6);
  body.rod('edge', [x, 1.785, z], [x, 3.87, z], 0.056);
  body.hoop('chrome', [x, 3.856, z], 0.081, 0.018);
  for (const y of [1.812, 3.578]) {
    body.rod('edge', [x - 0.252, y, z], [x - 0.513, y, z], 0.06);
    body.rod('chrome', [x - 0.466, y, z], [x - 0.566, y, z], 0.072);
    body.hoop('silver', [x - 0.568, y, z], 0.067, 0.015, [1, 0, 0]);
  }
  body.flask([x, 1.147, z], 0.312, 0.079, 0.25);
  body.lathe(
    'edge',
    [x, 0, z],
    [
      [0.079, 1.446],
      [0.077, 1.51],
      [0.078, 1.584],
    ],
    28,
  );
  body.disk('ceramic', [x, 1.581, z], 0.125, 0.124);
  body.hoop('chrome', [x, 1.557, z], 0.123, 0.011);
  body.tag('冷凝管', [x - 0.19, 3.13, z + 0.25]);
  // Machined collars and coaxial glass neck.
  const flask: Pt = [0.675, 1.51, 0.056];
  const n: Pt = [-0.749, 0.662, 0];
  const axial = (d: number): Pt => [flask[0] + d * n[0], flask[1] + d * n[1], flask[2]];
  body.rod('clear', axial(0.55), axial(0.905), 0.178, 0.091);
  body.rod('ceramic', axial(0.774), axial(0.978), 0.155, 0.157);
  body.rod('graphite', axial(0.973), axial(1.55), 0.207, 0.217);
  body.rod('silver', axial(1.079), axial(1.462), 0.278, 0.296);
  for (const [i, d] of [0.74, 0.84, 0.949, 1.009, 1.067, 1.125, 1.39, 1.434, 1.486].entries())
    body.hoop(
      i % 3 === 0 ? 'chrome' : i === 4 ? 'copper' : 'enamel',
      axial(d),
      d < 0.94 ? 0.152 : d < 1.07 || d > 1.46 ? 0.207 : 0.287,
      0.013,
      n,
    );
  // Brushed locking grip and a perpendicular axle cap on the cradle.
  for (let i = 0; i < 26; i++) {
    const a = (tau * i) / 26;
    const v = 0.205 * Math.cos(a),
      depth = 0.205 * Math.sin(a);
    const off = (d: number): Pt => [axial(d)[0] + v * n[1], axial(d)[1] - v * n[0], flask[2] + depth];
    body.rod('enamel', off(1.023), off(1.055), 0.009, 0.009, 6);
  }
  s.rod('graphite', [-0.19, 2.0, -0.081], [-0.19, 2.0, 0.036], 0.097);
  s.rod('silver', [-0.19, 2.0, 0.036], [-0.19, 2.0, 0.055], 0.084);
  s.rod('enamel', [-0.19, 2.0, 0.055], [-0.19, 2.0, 0.065], 0.034, 0.034, 6);
  body.hoop('edge', axial(0.625), 0.183, 0.016, n);
  body.flask(flask, 0.637, 0.198, 0.352, true);
  body.tag('旋转瓶', [1.044, 1.428, 0.557]);
  body.lathe('clear', flask, [
    [0.198, 0.605],
    [0.193, 0.621],
    [0.191, 0.714],
    [0.196, 0.733],
    [0.207, 0.752],
    [0.198, 0.761],
    [0.18, 0.759],
    [0.174, 0.693],
  ]);
  body.hoop('edge', [flask[0], 2.244, flask[2]], 0.197, 0.029);
  const cap = m.part([0, 0.67, 0]);
  cap.lathe(
    'silver',
    [flask[0], 2.271, flask[2]],
    [
      [0.17, 0],
      [0.232, 0],
      [0.238, 0.01],
      [0.238, 0.098],
      [0.23, 0.109],
      [0.17, 0.109],
      [0.17, 0],
    ],
  );
  cap.hoop('chrome', [flask[0], 2.368, flask[2]], 0.239, 0.006);
  cap.screws([flask[0], 2.38, flask[2]], 0.205, 4);
  s.foot([0.63, 0.715, 0.057], 1.805);
  s.disk('graphite', [0.63, 0.767, 0.057], 0.659, 0.104);
  s.lathe(
    'silver',
    [0.63, 0.803, 0.057],
    [
      [0.04, 0],
      [0.656, 0],
      [0.68, 0.036],
      [0.68, 0.32],
      [0.668, 0.349],
      [0.61, 0.356],
      [0.603, 0.08],
      [0, 0.08],
    ],
  );
  s.hoop('chrome', [0.63, 1.142, 0.057], 0.665, 0.022);
  s.hoop('enamel', [0.63, 0.914, 0.057], 0.68, 0.009);
  s.hoop('chrome', [0.63, 1.103, 0.057], 0.679, 0.006);
  for (let i = 0; i < 57; i++) {
    const a = (i - 28) * 0.039;
    s.block(
      'enamel',
      [0.63 + 0.679 * Math.sin(a), 0.86, 0.057 + 0.679 * Math.cos(a)],
      [0.007, 0.041, 0.005],
      0,
      [0, a, 0],
    );
  }
  s.tag('承托座', [0.729, 0.977, 0.724]);
}

function chamber(m: Assembly, s: Part) {
  const cap = m.part([0, 0.615, 0]);
  const lid = m.part([0, 0.285, 0]);
  tray(s, 2.124, 1.79);
  s.foot([0, 0.717, 0], 2.217);
  s.bevel('enamel', [0, 0.79, 0], 0.856, 0.15);
  s.bevel('chrome', [0, 0.907, 0], 0.854, 0.118);
  s.vial(0, 0.933, 0, 0.726, 1.747, 0.932);
  s.vial(0, 0.951, 0, 0.812, 1.733, 0);
  s.scales(-0.074, 1.074, 0.813, 22);
  for (const sign of [-1, 1]) {
    post(s, sign * 0.93, -0.47, 0.719, 2.931);
    s.rod('chrome', [sign * 0.93, 2.592, -0.47], [sign * 0.592, 2.592, -0.47], 0.044);
    s.rod('edge', [sign * 0.718, 1.141, 0], [sign * 1.123, 1.141, 0], 0.083);
    s.rod('chrome', [sign * 1.076, 1.141, 0], [sign * 1.175, 1.141, 0], 0.094);
  }
  for (const y of [1.01, 2.537]) {
    s.hoop('silver', [0, y, 0], 0.821, 0.031);
    s.hoop('graphite', [0, y + 0.059, 0], 0.82, 0.012);
  }
  s.tag('玻璃腔体', [-0.458, 1.954, 0.66]);
  lid.bevel('silver', [0, 2.716, 0], 0.884, 0.116);
  lid.disk('enamel', [0, 2.84, 0], 0.818, 0.132);
  lid.hoop('teal', [0, 2.896, 0], 0.817, 0.014);
  lid.screws([0, 2.917, 0], 0.731, 8);
  lid.disk('silver', [0, 2.941, 0], 0.496, 0.078);
  lid.rod('chrome', [0, 1.22, 0], [0, 2.72, 0], 0.039);
  for (const sign of [-1, 1]) {
    lid.block('silver', [0.239 * sign, 1.27, 0], [0.485, 0.12, 0.086], 0.018, [0.05, 0.2, sign * 0.21]);
  }
  for (const x of [-0.598, 0.598]) {
    lid.disk('silver', [x, 2.977, 0.14], 0.071, 0.174);
    lid.disk('graphite', [x, 3.068, 0.14], 0.084, 0.042);
    lid.disk('chrome', [x, 3.148, 0.14], 0.054, 0.122, 0.037);
  }
  cap.bevel('graphite', [0, 3.043, 0], 0.336, 0.135);
  cap.bevel('ceramic', [0, 3.37, 0], 0.381, 0.556, 0.046);
  cap.hoop('chrome', [0, 3.178, 0], 0.38, 0.016);
  cap.hoop('enamel', [0, 3.518, 0], 0.38, 0.016);
  for (let i = 0; i < 25; i++) {
    const a = (i * tau) / 25;
    cap.block('enamel', [0.38 * Math.sin(a), 3.325, 0.38 * Math.cos(a)], [0.022, 0.135, 0.009], 0, [0, a, 0]);
  }
  cap.bevel('silver', [0, 3.683, 0], 0.31, 0.073);
  cap.tag('驱动单元', [0.291, 3.436, 0.259]);
  s.tag('控制面板', [-0.517, 0.539, 0.92]);
}

function universal(m: Assembly, s: Part, platform: number) {
  tray(s);
  const cap = m.part([0, 0.596, 0]);
  const color = platform % 2 === 0 ? 'teal' : 'azure';
  const count = platform + 3;
  for (const sign of [-1, 1]) post(s, 0.921 * sign, -0.452, 0.714, 2.93);
  s.bevel('enamel', [0, 0.838, 0], 0.68, 0.256);
  s.vial(0, 0.96, 0, 0.515, 1.54, 0.376);
  for (let i = 0; i < count; i++) s.hoop('silver', [0, 1.158 + (1.157 * i) / (count - 1), 0], 0.522, 0.019);
  cap.bevel(color, [0, 2.58, 0], 0.681, 0.156);
  cap.bevel('ceramic', [0, 2.845, 0], 0.576, 0.371);
  cap.screws([0, 3.04, 0], 0.497);
  s.tag('平台基座', [0.91, 0.577, 0.694]);
  cap.tag('组件外壳', [0.405, 2.864, 0.417]);
}

export function createInstruments(renderer: T.WebGLRenderer, scene: T.Scene) {
  const studio = studioSurfaces(renderer, scene);
  const cache = new Map<string, Assembly>();
  const { actions, platforms } = modelCollection({ tray, post });
  actions.set('ACT-REP-TASK', rotary);
  actions.set('ACT-FRP-GeneralReact', chamber);
  function make(code: string, platformId: number) {
    const platform = Number.isInteger(platformId) && platformId >= 2 && platformId <= 8 ? platformId : 0;
    const design = actions.get(code) ?? platforms.get(platform);
    const key = actions.has(code) ? code : 'platform-' + platform;
    let model = cache.get(key);
    if (!model) {
      model = new Assembly();
      const base = stand(model);
      if (design && code !== 'ACT-SLP-Drying' && code !== 'ACT-FRP-SolidInput') base.caustic();
      if (design) design(model, base);
      else universal(model, base, platform);
      model.bake();
      cache.set(key, model);
    }
    return model.spawn(studio.palette);
  }
  return {
    make,
    dispose() {
      for (const model of cache.values()) model.dispose();
      cache.clear();
      studio.dispose();
    },
  };
}
