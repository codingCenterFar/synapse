import { Assembly, Part, tau, type Pt } from './instrument-kit';

// These are display models for browsing. Their geometry is deliberately
// independent of the user's process data, materials and device settings.
type ModelTools = {
  tray: (s: Part, w?: number, d?: number) => void;
  post: (s: Part, x: number, z: number, from: number, to: number) => void;
};

export function modelCollection({ tray, post }: ModelTools) {
  function column(m: Assembly, s: Part) {
    tray(s, 1.88, 1.6);
    const head = m.part([0, 0.465, 0]),
      tower = m.part([0, 0.188, 0]);
    post(s, -0.594, -0.284, 0.713, 3.544);
    post(s, 0.594, -0.284, 0.713, 3.544);
    s.block('enamel', [0, 1.286, -0.459], [1.237, 1.142, 0.184], 0.039);
    for (const side of [-1, 1]) {
      s.disk('silver', [0.481 * side, 0.82, 0.401], 0.244, 0.211);
      s.vial(0.481 * side, 0.911, 0.401, 0.166, 0.528, side === 1 ? 0.247 : 0.163, side === 1);
      s.hoop('chrome', [0.481 * side, 0.941, 0.401], 0.173, 0.018);
    }
    s.bevel('graphite', [0, 0.894, -0.085], 0.332, 0.352);
    s.disk('chrome', [0, 1.173, -0.085], 0.157, 0.205);
    for (const y of [1.343, 3.254]) {
      tower.block('silver', [0, y, -0.225], [1.379, 0.145, 0.221], 0.031);
      tower.bevel('silver', [0, y, 0], 0.391, 0.18);
      tower.hoop('chrome', [0, y + 0.047, 0], 0.385, 0.021);
      for (const side of [-1, 1]) {
        tower.disk('enamel', [side * 0.59, y, -0.28], 0.092, 0.187);
        tower.rod('graphite', [side * 0.59, y, -0.16], [side * 0.59, y, -0.075], 0.037);
      }
    }
    tower.vial(0, 1.411, 0, 0.334, 1.79, 1.093);
    tower.scales(-0.077, 1.555, 0.332, 21);
    for (const y of [1.498, 2.588, 3.078]) tower.hoop('chrome', [0, y, 0], 0.337, 0.016);
    tower.rod('ice', [0, 1.429, 0], [0, 3.208, 0], 0.099);
    tower.tag('玻璃柱', [-0.228, 2.419, 0.212]);
    head.bevel('ceramic', [0, 3.421, 0], 0.291, 0.157);
    head.bevel('enamel', [0, 3.538, 0], 0.217, 0.078);
    head.pipe(
      'chrome',
      [
        [0, 3.542, 0],
        [0, 3.742, 0.014],
        [0.199, 3.849, 0.021],
        [0.475, 3.833, -0.078],
        [0.613, 3.753, -0.158],
        [0.617, 3.562, -0.283],
      ],
      0.039,
    );
    head.hoop('chrome', [0, 3.468, 0], 0.292, 0.013);
    head.tag('上部接头', [0.181, 3.505, 0.17]);
  }

  function filtration(m: Assembly, s: Part) {
    const cover = m.part([0, 0.59, 0]),
      funnel = m.part([0, 0.215, 0]);
    tray(s, 1.91, 1.56);
    s.bevel('enamel', [0, 0.823, 0], 0.681, 0.22);
    s.bevel('chrome', [0, 0.942, 0], 0.663, 0.047);
    s.vial(0, 0.96, 0, 0.597, 0.995, 0.408);
    s.scales(-0.082, 1.123, 0.598, 9);
    s.bevel('silver', [0, 1.995, 0], 0.678, 0.148);
    s.hoop('graphite', [0, 1.923, 0], 0.642, 0.019);
    post(s, -0.845, -0.459, 0.706, 2.54);
    s.rod('chrome', [-0.852, 2.372, -0.458], [-0.341, 2.372, -0.354], 0.054);
    s.rod('edge', [0.454, 1.712, -0.037], [0.871, 1.814, -0.037], 0.081);
    s.rod('silver', [0.84, 1.806, -0.037], [0.997, 1.846, -0.037], 0.092);
    s.tag('接收瓶', [-0.368, 1.339, 0.456]);
    funnel.lathe(
      'clear',
      [0, 0, 0],
      [
        [0.123, 2.024],
        [0.127, 2.235],
        [0.362, 2.36],
        [0.689, 2.476],
        [0.818, 2.568],
        [0.818, 3.202],
      ],
    );
    funnel.lathe(
      'silver',
      [0, 0, 0],
      [
        [0.172, 2.195],
        [0.215, 2.198],
        [0.761, 2.483],
        [0.779, 2.524],
        [0.756, 2.543],
        [0.185, 2.262],
        [0.172, 2.195],
      ],
    );
    funnel.disk('ice', [0, 2.558, 0], 0.777, 0.031);
    funnel.hoop('graphite', [0, 2.556, 0], 0.82, 0.036);
    funnel.hoop('chrome', [0, 2.603, 0], 0.836, 0.024);
    funnel.hoop('edge', [0, 3.174, 0], 0.82, 0.026);
    funnel.vial(0, 2.555, 0, 0.773, 0.554, 0.178);
    for (let i = 0; i < 8; i++) {
      const x = 0.809 * Math.sin((i * tau) / 8),
        z = 0.809 * Math.cos((i * tau) / 8);
      funnel.disk('chrome', [x, 2.861, z], 0.022, 0.592);
    }
    funnel.tag('滤杯', [0.58, 2.884, 0.581]);
    cover.bevel('silver', [0, 3.249, 0], 0.886, 0.142);
    cover.bevel('ceramic', [0, 3.349, 0], 0.712, 0.072);
    cover.screws([0, 3.343, 0], 0.801, 8);
    cover.disk('chrome', [0, 3.472, 0], 0.135, 0.188);
    cover.disk('teal', [0, 3.568, 0], 0.138, 0.044);
    cover.tag('上盖', [0.579, 3.292, 0.65]);
  }

  function cabinet(m: Assembly, s: Part) {
    const door = m.part([0.194, 0, 0.547]),
      lid = m.part([0, 0.47, 0]);
    tray(s, 2.216, 1.55);
    const panel: Pt = [-0.17, 1.82, 0.735];
    for (const k of [-1, 1]) {
      s.block('ceramic', [k * 1.02, 1.842, 0], [0.134, 2.28, 1.481], 0.043);
      s.block('enamel', [k * 0.981, 1.86, 0.705], [0.065, 2.036, 0.058], 0.009);
    }
    s.block('graphite', [0, 1.87, -0.658], [2.087, 2.258, 0.138], 0.033);
    s.block('enamel', [0, 2.876, 0], [2.11, 0.162, 1.436], 0.048);
    s.block('silver', [0.864, 1.864, 0.688], [0.302, 2.037, 0.12], 0.042);
    s.block('graphite', [0.876, 1.929, 0.744], [0.186, 1.526, 0.061], 0.024);
    for (let i = 0; i < 8; i++)
      s.block(i === 0 ? 'teal' : 'stamp', [0.876, 2.508 - i * 0.172, 0.779], [0.088, 0.028, 0.014], 0);
    for (const [order, y] of [0.885, 1.537, 2.188].entries()) {
      s.block('silver', [-0.119, y, -0.031], [1.575, 0.047, 1.172], 0.017);
      for (let i = 0; i < 5; i++) {
        const x = -0.703 + i * 0.283;
        s.disk('ice', [x, y + 0.214, 0.247], 0.095, 0.354, 0.095, 20);
        s.disk('chrome', [x, y + 0.403, 0.247], 0.084, 0.04, 0.084, 16);
        s.disk(i === 2 && order === 1 ? 'azure' : 'ceramic', [x, y + 0.46, 0.247], 0.106, 0.082, 0.106, 16);
      }
    }
    const [x, y, z] = panel;
    for (const sign of [-1, 1]) {
      door.block('silver', [x + 0.835 * sign, y, z], [0.131, 2.175, 0.123], 0.035);
      door.block('silver', [x, y + 1.021 * sign, z], [1.562, 0.129, 0.123], 0.021);
    }
    door.block('edge', panel, [1.58, 1.958, 0.032], 0.012);
    for (const sy of [-1, 1])
      door.rod('chrome', [0.514, y + 0.394 * sy, 0.774], [0.514, y + 0.394 * sy, 0.9], 0.038);
    door.disk('enamel', [0.514, y, 0.9], 0.042, 0.868);
    door.tag('观察窗', [-0.716, 2.034, 0.754]);
    s.tag('样品托架', [0.551, 1.536, 0.453]);
    lid.block('ceramic', [0, 3.037, 0], [2.201, 0.178, 1.559], 0.065);
    lid.bevel('graphite', [0, 3.178, 0], 0.454, 0.116);
    for (let i = 1; i <= 6; i++) lid.hoop('silver', [0, 3.242, 0], 0.064 * i, 0.013);
    lid.screws([0, 3.129, 0], 0.574);
  }

  function liquid(m: Assembly, s: Part) {
    tray(s);
    const yoke = m.part([0, 0.533, 0]);
    s.block('enamel', [0, 1.884, -0.51], [1.907, 2.318, 0.203], 0.049);
    s.block('ceramic', [0, 1.904, -0.398], [1.797, 2.097, 0.05], 0.022);
    for (const side of [-1, 1]) {
      post(s, side * 0.95, -0.38, 0.71, 3.277);
      const x = side * 0.548;
      s.disk('graphite', [x, 0.821, 0.097], 0.344, 0.217);
      s.vial(x, 0.931, 0.097, 0.296, 1.64, side < 0 ? 0.692 : 1.181);
      s.scales(x - 0.065, 1.148, 0.396, 16);
      for (const y of [0.989, 2.525]) s.hoop('chrome', [x, y, 0.097], 0.295, 0.027);
      s.disk('ceramic', [x, 2.616, 0.097], 0.309, 0.127);
      s.disk('enamel', [x, 2.731, 0.097], 0.127, 0.148);
      yoke.pipe(
        'chrome',
        [
          [x, 2.82, 0.097],
          [x, 3.117, 0.097],
          [side * 0.417, 3.227, 0.097],
          [side * 0.218, 3.227, 0.097],
          [side * 0.147, 3.148, 0.097],
        ],
        0.034,
      );
    }
    s.vial(0, 0.726, 0.359, 0.124, 0.491, 0);
    yoke.block('silver', [0, 3.198, -0.357], [2.13, 0.204, 0.335], 0.044);
    yoke.block('enamel', [0, 3.162, -0.023], [0.291, 0.163, 0.424], 0.033);
    yoke.disk('ceramic', [0, 2.987, 0.125], 0.132, 0.282);
    yoke.disk('chrome', [0, 2.787, 0.125], 0.094, 0.144, 0.13);
    s.tag('计量腔', [-0.687, 1.469, 0.332]);
    yoke.tag('分配头', [0.079, 2.861, 0.239]);
  }

  function solid(m: Assembly, s: Part) {
    const lid = m.part([0, 0.589, 0]),
      hopper = m.part([0, 0.174, 0]);
    tray(s, 2.08, 1.67);
    for (const sign of [-1, 1]) post(s, sign * 0.861, -0.211, 0.71, 2.981);
    s.bevel('enamel', [0, 0.841, 0], 0.579, 0.256);
    s.vial(0, 0.982, 0, 0.413, 0.342, 0);
    hopper.disk('graphite', [0, 1.762, 0], 0.135, 0.485, 0.182);
    hopper.disk('silver', [0, 2.094, 0], 0.145, 0.678, 0.761, 12);
    hopper.hoop('enamel', [0, 2.426, 0], 0.758, 0.036);
    hopper.lathe(
      'clear',
      [0, 0, 0],
      [
        [0.725, 2.408],
        [0.781, 2.489],
        [0.781, 3.124],
      ],
      60,
    );
    hopper.hoop('edge', [0, 3.117, 0], 0.777, 0.019);
    for (let i = 0; i < 58; i++) {
      const a = i * 2.4,
        d = 0.614 * Math.sqrt(i / 57);
      hopper.block(
        i % 5 ? 'ice' : 'ceramic',
        [d * Math.sin(a), 2.654 - d * 0.18 + 0.092 * Math.sin(3 * a), d * Math.cos(a)],
        [0.155, 0.179, 0.152],
        0,
        [i * 0.371, a, i * 0.285],
      );
    }
    hopper.tag('料仓', [-0.469, 2.616, 0.558]);
    lid.bevel('ceramic', [0, 3.172, 0], 0.831, 0.129);
    lid.bevel('chrome', [0, 3.257, 0], 0.531, 0.048);
    lid.bevel('enamel', [0, 3.338, 0], 0.232, 0.143);
    lid.screws([0, 3.252, 0], 0.662, 8);
    s.tag('接收座', [0.473, 0.835, 0.319]);
  }

  function extraction(m: Assembly, s: Part) {
    const lid = m.part([0, 0.536, 0]);
    tray(s, 2.048, 1.537);
    post(s, -0.753, -0.384, 0.719, 3.355);
    s.rod('silver', [-0.755, 3.021, -0.377], [0.024, 3.021, -0.242], 0.068);
    const x = 0.1,
      z = 0.041;
    s.disk('chrome', [x, 1.584, z], 0.085, 0.362);
    s.block('graphite', [x, 1.577, z], [0.514, 0.062, 0.067]);
    s.vial(x, 0.721, z, 0.369, 0.579, 0.17);
    s.lathe(
      'clear',
      [x, 0, z],
      [
        [0.073, 1.746],
        [0.18, 1.915],
        [0.448, 2.166],
        [0.594, 2.377],
        [0.626, 2.586],
        [0.596, 2.748],
        [0.483, 2.901],
        [0.314, 3.037],
        [0.187, 3.11],
        [0.18, 3.258],
      ],
    );
    s.lathe(
      'blue',
      [x, 0, z],
      [
        [0.04, 1.786],
        [0.152, 1.915],
        [0.423, 2.166],
        [0.571, 2.377],
        [0.589, 2.463],
        [0, 2.463],
      ],
    );
    s.lathe(
      'warm',
      [x, 0, z],
      [
        [0.592, 2.469],
        [0.608, 2.586],
        [0.568, 2.748],
        [0.55, 2.77],
        [0, 2.77],
      ],
    );
    s.hoop('edge', [x, 2.468, z], 0.595, 0.009);
    s.hoop('enamel', [x, 3.038, z], 0.302, 0.029);
    s.hoop('edge', [x, 3.229, z], 0.187, 0.028);
    lid.disk('ceramic', [x, 3.321, z], 0.154, 0.187, 0.217);
    lid.bevel('silver', [x, 3.434, z], 0.282, 0.058);
    s.tag('分液腔', [0.552, 2.639, 0.446]);
    s.tag('旋塞', [-0.141, 1.577, 0.065]);
  }

  function quench(m: Assembly, s: Part) {
    tray(s, 1.909, 1.622);
    const cap = m.part([0, 0.618, 0]);
    s.bevel('silver', [0, 0.838, 0], 0.806, 0.24);
    s.vial(0, 0.982, 0, 0.664, 1.693, 1.344);
    s.vial(0, 0.928, 0, 0.797, 1.748, 0);
    s.coil(0, 0, 1.085, 2.593, 0.72, 8);
    for (const y of [1.056, 2.567]) {
      s.hoop('chrome', [0, y, 0], 0.805, 0.044);
      s.hoop('enamel', [0, y + 0.064, 0], 0.799, 0.013);
    }
    for (let i = 0; i < 6; i++) {
      const a = (i * tau) / 6;
      s.disk('silver', [0.834 * Math.sin(a), 1.858, 0.834 * Math.cos(a)], 0.024, 1.514);
    }
    cap.bevel('ceramic', [0, 2.746, 0], 0.868, 0.172);
    cap.bevel('enamel', [0, 2.893, 0], 0.6, 0.129);
    cap.screws([0, 2.838, 0], 0.739, 8);
    cap.vial(0, 2.962, 0, 0.215, 0.318, 0);
    cap.hoop('chrome', [0, 3.269, 0], 0.217, 0.021);
    s.tag('外层夹套', [-0.58, 1.912, 0.537]);
    cap.tag('上盖', [0.555, 2.759, 0.656]);
  }

  function array(m: Assembly, s: Part) {
    const cap = m.part([0, 0.58, 0]);
    tray(s, 2.162, 1.796);
    s.block('enamel', [0, 0.912, 0.082], [1.783, 0.367, 1.235], 0.05);
    for (let i = 0; i < 12; i++) {
      const x = ((i % 4) - 1.5) * 0.405,
        z = (Math.floor(i / 4) - 1) * 0.39 + 0.071;
      s.vial(x, 1.078, z, 0.146, 0.685, 0.245);
    }
    for (const sign of [-1, 1]) post(s, sign * 0.914, -0.672, 0.715, 2.954);
    cap.block('ceramic', [0, 2.923, -0.539], [2.133, 0.358, 0.559], 0.069);
    cap.block('enamel', [0, 2.681, -0.102], [1.772, 0.22, 0.861], 0.049);
    for (let i = 0; i < 4; i++) cap.disk('chrome', [(i - 1.5) * 0.405, 2.4, 0.051], 0.05, 0.36);
    cap.tag('移动组件', [0.596, 2.752, 0.31]);
    s.tag('阵列托盘', [-0.729, 0.969, 0.691]);
  }

  function tower(m: Assembly, s: Part) {
    const cap = m.part([0, 0.473, 0]);
    tray(s, 1.834, 1.348);
    const x = -0.241;
    post(s, -0.814, -0.281, 0.707, 3.539);
    s.bevel('enamel', [x, 0.852, 0], 0.479, 0.264);
    s.vial(x, 0.986, 0, 0.368, 2.547, 0.624);
    for (let i = 0; i < 8; i++) s.disk(i % 2 ? 'chrome' : 'ice', [x, 1.155 + i * 0.31, 0], 0.379, 0.042);
    s.vial(0.558, 0.716, 0, 0.232, 0.93, 0.38);
    cap.bevel('silver', [x, 3.566, 0], 0.409, 0.103);
    cap.pipe(
      'chrome',
      [
        [x, 3.605, 0],
        [x, 3.789, 0],
        [0.222, 3.872, 0],
        [0.545, 3.767, 0],
        [0.555, 3.491, 0],
        [0.555, 1.74, 0],
      ],
      0.036,
      42,
    );
    s.tag('塔体', [-0.481, 2.631, 0.263]);
    s.tag('侧筒', [0.724, 1.119, 0.166]);
  }

  function carousel(m: Assembly, s: Part) {
    const head = m.part([0, 0.623, 0]);
    tray(s, 2.134, 1.866);
    s.bevel('silver', [0, 0.945, 0.02], 0.968, 0.44);
    s.bevel('enamel', [0, 1.224, 0.02], 0.953, 0.132);
    for (let i = 0; i < 8; i++) {
      const x = 0.696 * Math.cos((i * tau) / 8),
        z = 0.696 * Math.sin((i * tau) / 8) + 0.02;
      s.vial(x, 1.274, z, 0.18, 0.583, 0.216);
      s.disk('ceramic', [x, 1.906, z], 0.154, 0.087);
    }
    post(s, 0, 0, 1.294, 2.979);
    head.disk('enamel', [0, 2.884, 0], 0.274, 0.376);
    head.block('ceramic', [0, 2.961, 0], [0.528, 0.416, 1.88], 0.061);
    for (const sign of [-1, 1]) head.disk('chrome', [0, 2.545, sign * 0.703], 0.066, 0.422);
    head.bevel('silver', [0, 3.246, 0], 0.293, 0.134);
    s.tag('转盘', [0.75, 1.1, 0.568]);
    head.tag('上部组件', [0.207, 2.996, 0.726]);
  }

  return {
    actions: new Map<string, (m: Assembly, s: Part) => void>([
      ['ACT-CPP-Parameters', column],
      ['ACT-SLP-Filter', filtration],
      ['ACT-SLP-Drying', cabinet],
      ['ACT-FRP-LiquidInput', liquid],
      ['ACT-FRP-SolidInput', solid],
      ['ACT-SLP-Extract', extraction],
      ['ACT-SLP-Quenching', quench],
    ]),
    platforms: new Map<number, (m: Assembly, s: Part) => void>([
      [6, array],
      [7, tower],
      [8, carousel],
    ]),
  };
}
