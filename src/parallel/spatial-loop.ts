import type { LoopStage, LoopVisual } from './loop-types';

export const stages: LoopStage[] = ['experiment', 'evidence', 'review', 'proposal'];
export const names = {
  experiment: '实验跟踪',
  evidence: '实测对照',
  review: '团队复盘',
  proposal: '下一轮草稿',
};
export const stageColors = { experiment: 0x6bbcff, evidence: 0x47ebd1, review: 0xb79aff, proposal: 0xffbc6e };
export const metrics = { yield: '收率', purity: '纯度', duration: '时长', cost: '成本' };
export const phases = {
  watching: '跟踪中',
  received: '收到实测',
  deviation: '偏差待复核',
  reviewing: '团队复盘中',
  planning: '推演下一轮',
  draft: '草稿已生成',
  aligned: '已核对',
  blocked: '等待处理',
};
export const roles = { active: '复盘中', waiting: '等待', done: '已完成', error: '中断' };
const available = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
export const value = (n: number) => String(Number(n.toPrecision(7)));
export const reading = (v: number, u: string) => value(v) + (u === '%' ? '%' : ' ' + u);
// Keep the target molecule for an unbound study, never a stale enterprise
// value, status, membership or draft from the previous experiment.
export function presented(data: LoopVisual): LoopVisual {
  if (data.experimentId > 0) return data;
  return {
    experimentId: 0,
    code: '',
    batchId: null,
    phase: 'watching',
    status: '等待关联',
    paused: false,
    steps: [],
    stepTotal: null,
    metric: data.metric,
    unit: data.unit,
    team: [],
    name: data.name,
    smiles: data.smiles,
  };
}

export function projection(data: LoopVisual) {
  const actual = available(data.actual) ? data.actual : undefined;
  const validTime = actual === undefined || available(data.delta);
  const expected = validTime && available(data.expected) ? data.expected : undefined;
  const unit = data.unit === '%' ? ' 个百分点' : ' ' + data.unit;
  // The target and the forecast are separate facts. Never use a target
  // as a baseline for a prediction error or infer status from raw text.
  const delta =
    actual !== undefined && expected !== undefined && available(data.delta) ? data.delta : undefined;
  const diff = delta === undefined ? '' : (delta > 0 ? '+' : '') + value(delta) + unit;
  const forecast =
    expected === undefined
      ? available(data.expected)
        ? '预测不可比'
        : '未提供预测'
      : '预测 ' +
        reading(expected, data.unit) +
        (available(data.tolerance) ? ' ± ' + value(data.tolerance) + unit : '');
  const observed = actual === undefined ? '待实测' : reading(actual, data.unit);
  const goal = available(data.goal) ? '目标 ' + reading(data.goal, data.unit) : '';
  const alert =
    data.phase === 'deviation' ||
    (delta !== undefined && available(data.tolerance) && Math.abs(delta) > data.tolerance);
  const gaugeMax = Math.max(data.unit === '%' ? 100 : 1, actual ?? 0, expected ?? 0);
  const team = data.team;
  const finished = team.filter((m) => m.state === 'done').length;
  const active = team.find((m) => m.state === 'active');
  const total = data.stepTotal ?? data.steps.length;
  const status = {
    experiment: data.stepTotal !== null || total ? total + ' 条状态' : data.status || '待同步',
    evidence: observed,
    review: team.length ? finished + ' / ' + team.length + ' 人完成' : '待复盘',
    proposal: data.draft ? data.draft.steps + ' 步草稿' : data.phase === 'planning' ? '推演中' : '未生成',
  };
  const reached = {
    experiment: data.experimentId > 0,
    evidence: actual !== undefined,
    review: team.length > 0,
    proposal: !!data.draft,
  };
  const running =
    data.experimentId > 0 && !data.paused && ['watching', 'reviewing', 'planning'].includes(data.phase);
  const current: LoopStage =
    data.draft || data.phase === 'planning'
      ? 'proposal'
      : data.phase === 'reviewing' || (data.phase === 'blocked' && team.length > 0)
        ? 'review'
        : actual !== undefined
          ? 'evidence'
          : 'experiment';
  return {
    actual,
    expected,
    alert,
    diff,
    forecast,
    observed,
    goal,
    delta,
    active,
    finished,
    team,
    gaugeMax,
    status,
    reached,
    running,
    current,
  };
}
export type Readout = ReturnType<typeof projection>;

export interface Point {
  x: number;
  z: number;
}
export type Area = LoopStage | 'target';
export const home = { yaw: 0, tilt: 0.53, zoom: 1 };
export function stations(width: number, height: number) {
  const aspect = width / Math.max(height, 1);
  const compact = aspect < 1.42;
  const x = compact ? 3.95 : Math.min(5.52, 4.45 + (aspect - 1.42) * 1.55);
  const z = compact ? 4.05 : 3.14;
  const centers: Record<Area, Point> = {
    target: { x: 0, z: 0 },
    experiment: { x: -x, z: -z },
    evidence: { x: -x + 0.12, z },
    review: { x: x - 0.12, z },
    proposal: { x, z: -z },
  };
  return { centers, compact, x, z };
}
export type Layout = ReturnType<typeof stations>;
export const cameraTilt = (v: number) => Math.min(1.28, Math.max(0.31, v));
export const cameraZoom = (v: number) => Math.max(0.75, Math.min(2.25, v));
export function activities(data: LoopVisual, id?: string) {
  const found = Math.max(
    0,
    data.steps.findIndex((s) => s.id === id),
  );
  const current = data.steps[found];
  const auxiliary = data.steps.find((s, i) => i !== found && s.code !== current?.code);
  return { found, current, auxiliary };
}

export const parts: Area[] = ['experiment', 'evidence', 'proposal', 'review', 'target'];
export type Pose = typeof home & { focused?: Area; split: boolean };
export interface Spot {
  id: Area;
  x: number;
  y: number;
  radius: number;
  top: number;
  foot: number;
}
export function framing(layout: Layout, width: number, height: number, pose: Pose) {
  const sy = Math.sin(pose.yaw),
    cy = Math.cos(pose.yaw),
    st = Math.sin(pose.tilt),
    ct = Math.cos(pose.tilt);
  const extents = {
    experiment: { r: 2.18, h: pose.split ? 4.97 : 4.32 },
    evidence: { r: 1.53, h: 3.11 },
    review: { r: 1.55, h: 2.96 },
    proposal: { r: 1.58, h: 2.86 },
    target: { r: 2.39, h: 4.48 },
  };
  const spots = parts.map((id) => {
    const p = layout.centers[id],
      { r, h } = extents[id];
    const x = p.x * cy - p.z * sy,
      y = -st * (p.x * sy + p.z * cy);
    return { id, x, y, r, low: y - st * r - 0.14, high: y + ct * h + st * 0.55 };
  });
  const visible = pose.focused ? spots.filter((v) => v.id === pose.focused) : spots;
  const minX = Math.min(...visible.map((v) => v.x - v.r)),
    maxX = Math.max(...visible.map((v) => v.x + v.r));
  const minY = Math.min(...visible.map((v) => v.low)),
    maxY = Math.max(...visible.map((v) => v.high));
  const top = pose.focused ? 6 : 4,
    bottom = pose.focused ? 8 : 25;
  const scale =
    Math.max(
      1,
      Math.min((width - 16) / (maxX - minX + 0.49), (height - top - bottom) / (maxY - minY + 0.23)),
    ) * pose.zoom;
  return { x: (maxX + minX) / 2, y: (minY + maxY) / 2 - (bottom - top) / scale / 2, scale, spots };
}

export function screenSpots(width: number, height: number, frame: ReturnType<typeof framing>): Spot[] {
  const { x, y, scale } = frame;
  return frame.spots.map((v) => ({
    id: v.id,
    x: width * 0.5 + (v.x - x) * scale,
    y: height * 0.5 - (v.y - y) * scale,
    top: height * 0.5 - (v.high - y) * scale,
    foot: height * 0.5 - (v.low - y) * scale,
    radius: v.r * scale,
  }));
}

export function pick(spots: Spot[], x: number, y: number, focused?: Area) {
  let best = Infinity,
    hit: Area | undefined;
  for (const p of spots) {
    if (focused && p.id !== focused) continue;
    const distance = Math.hypot((x - p.x) / p.radius, (y - (p.foot + p.top) / 2) / ((p.foot - p.top) / 2));
    if (distance <= 1 && distance < best) {
      best = distance;
      hit = p.id;
    }
  }
  return hit;
}

export interface Callout {
  x: number;
  y: number;
  title: string;
  info: string;
}
export function labels(points: Callout[], width: number, height: number) {
  const sorted = points
    .filter((p) => p.x > 0 && p.x < width && p.y > 0 && p.y < height)
    .sort((a, b) => a.x - b.x);
  if (width < 560 || height < 212 || !sorted.length) return [];
  const rows = Math.min(4, Math.floor((height - 68) / 53)),
    n = Math.min(rows, Math.ceil(sorted.length / 2));
  const card = Math.min(170, width * 0.205);
  return [sorted.slice(0, n), sorted.slice(n, n + rows)].flatMap((items, side) => {
    const gap = Math.min(height * 0.26, (height - 72) / items.length);
    return items
      .sort((a, b) => a.y - b.y)
      .map((p, i) => {
        const top = height * 0.515 + gap * (i - (items.length - 1) * 0.5);
        const left = side ? width - card - width * 0.035 : width * 0.035;
        const end = side ? left : left + card;
        const knee = end + (side ? -1 : 1) * Math.min(width * 0.085, Math.abs(end - p.x) * 0.49);
        return { ...p, top, left, card, end, knee, side };
      });
  });
}

export function pinPositions(spots: Spot[], width: number, height: number) {
  const half = width <= 540 ? 14 : 42;
  const chosen: { id: Area; x: number; y: number }[] = [];
  for (const p of spots) {
    if (p.id === 'target') continue;
    const side = p.x < width / 2 ? -1 : 1;
    const candidates = [
      { x: p.x, y: p.foot + 7 },
      { x: p.x, y: p.top - 4 },
      { x: p.x + side * (p.radius + half + 5), y: (p.foot + p.top) / 2 },
      { x: p.x - side * (p.radius + half + 5), y: p.top + 24 },
      { x: p.x + side * p.radius * 0.5, y: 14 },
    ];
    const found = candidates.find(
      ({ x, y }) =>
        x >= half &&
        x <= width - half &&
        y >= 13 &&
        y <= height - 10 &&
        !chosen.some((v) => Math.abs(v.x - x) < 2 * half + 6 && Math.abs(v.y - y) < 26) &&
        !spots.some(
          (v) =>
            p.id !== v.id && Math.abs(v.x - x) < v.radius * 0.76 + half && y >= v.top - 6 && y <= v.foot + 7,
        ),
    );
    if (found) chosen.push({ id: p.id, ...found });
  }
  return chosen;
}
