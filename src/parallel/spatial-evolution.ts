import type { EvolutionNode, EvolutionFrame, EvolutionLink, LinkKind } from './evolution-types';
import { poolSkills, type PoolSkill } from './pool-types';

export const kinds: LinkKind[] = ['challenge', 'verify', 'agree', 'dissent'];
export const names = { challenge: '质疑', verify: '复核', agree: '一致', dissent: '分歧' };
export const frameNames = {
  evaluation: '能力评测',
  study: '研究',
  ruling: '裁决',
  result: '实验反馈',
  correction: '更正',
};
export const skills = Object.keys(poolSkills) as PoolSkill[];
export const edgeColor = { challenge: 0xb195ff, verify: 0x59e7d6, agree: 0x62b2ff, dissent: 0xff9e6a };
export const directed = (kind: LinkKind) => kind === 'challenge' || kind === 'verify';
export type Filter = 'all' | LinkKind;
export const keyFor = (a: string, b: string) => JSON.stringify([a, b].sort());

export function previousLink(link: EvolutionLink, prior?: EvolutionFrame) {
  return prior?.links.find(
    (l) =>
      l.kind === link.kind &&
      (directed(link.kind)
        ? l.from === link.from && l.to === link.to
        : keyFor(l.from, l.to) === keyFor(link.from, link.to)),
  );
}
export interface Pair {
  key: string;
  a: string;
  b: string;
  links: EvolutionLink[];
  kind: LinkKind;
  total: number;
  increased: boolean;
}
// One actual line per pair keeps dense networks readable. Preserve every
// directional count in the pair inspector, including reciprocal challenges.
export function relations(frame: EvolutionFrame, prior?: EvolutionFrame, filter: Filter = 'all') {
  const ids = new Set(frame.nodes.map((n) => n.id));
  const pairs = new Map<string, Pair>();
  const valid = frame.links.filter((l) => l.from !== l.to && l.count > 0 && ids.has(l.from) && ids.has(l.to));
  const totals = { challenge: 0, verify: 0, agree: 0, dissent: 0 };
  for (const link of valid) {
    const { from, to, kind, count } = link;
    totals[kind] += count;
    if (filter !== 'all' && kind !== filter) continue;
    const key = keyFor(from, to);
    let pair = pairs.get(key);
    if (!pair) {
      pair = { key, a: from, b: to, links: [], kind, total: 0, increased: false };
      pairs.set(key, pair);
    }
    const previous = previousLink(link, prior);
    const increased = count > (previous?.count ?? 0);
    if (
      (increased && !pair.increased) ||
      (increased === pair.increased && count > (pair.links[0]?.count ?? 0))
    ) {
      pair.kind = kind;
      pair.links.unshift(link);
    } else pair.links.push(link);
    pair.increased ||= increased;
    pair.total += count;
  }
  return { pairs: [...pairs.values()], totals };
}

export interface Camera {
  yaw: number;
  tilt: number;
}
export const overview: Camera = { yaw: 0, tilt: 1.13 };
export const pitch = (t: number) => Math.min(1.47, Math.max(0.58, t));
export interface Vertex {
  id: string;
  node: EvolutionNode;
  x: number;
  y: number;
  z: number;
  r: number;
}
export interface Network {
  width: number;
  height: number;
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  depth: number;
  nodes: Vertex[];
  core: number;
  yaw: number;
  tilt: number;
  team: ReturnType<typeof teamScore>;
  chip: number;
  labelH: number;
  small: boolean;
}

export function network(
  width: number,
  height: number,
  nodes: EvolutionNode[],
  selected: string | undefined,
  camera: Camera,
): Network {
  const n = nodes.length;
  const center = n === 1 ? 0 : n > 2 ? nodes.findIndex((e) => e.id === selected) : -1;
  const count = n - (center < 0 ? 0 : 1);
  const small = width < 510 || height < 246;
  const cx = width * 0.5,
    labelH = small ? 20 : 24,
    cy = (height - labelH) * 0.5;
  const chip = small ? Math.min(80, width * 0.2) : Math.min(139, width * 0.19);
  const desired =
    n < 3
      ? Math.min(small ? 25 : 45, width * 0.075, (height - labelH) * 0.145)
      : Math.min(small ? 19 : 32, width * 0.055, Math.max(12, (height - labelH) * 0.096));
  const rx = Math.max(30, Math.min((width - chip) * 0.5 - 9, height * 1.06));
  // Solve the minimum vertical separation at the steepest point of
  // the tilted ellipse. Also reserve room for the larger focus crystal.
  const floor = Math.max(44, (height - labelH) * 0.5 - 9);
  const minW = Math.min(chip, Math.max(39, desired * 2.5 + 3));
  const spacing = (chord: number) => Math.sqrt(Math.max(0.04, chord * chord - (minW / rx) ** 2));
  const chord = count > 1 ? spacing(2 * Math.sin(Math.PI / count)) : Infinity;
  const inner = count && center >= 0 ? spacing(1) : Infinity;
  const pad = labelH + 4;
  const cap = (d: number, ratio: number) => (Number.isFinite(d) ? (d * floor - pad) / (ratio + d) : Infinity);
  const size = Math.max(8, Math.min(desired, cap(chord, 2), cap(inner, 2.24)));
  const room = floor - size;
  const ry = Math.max(
    room * (0.39 + 0.61 * Math.sin(camera.tilt)),
    n === 2 ? Math.min(room, size + labelH + 39) : 0,
    (2 * size + pad) / chord,
    (2.24 * size + pad) / inner,
  );
  const depth = room * Math.cos(camera.tilt);
  let slot = 0;
  const projected = nodes.map((node, i) => {
    if (i === center) return { id: node.id, node, x: cx, y: cy, z: depth + 35, r: size * 1.24 };
    const a = camera.yaw + (count === 2 || count === 4 ? Math.PI / 2 : 0) + (slot++ * Math.PI * 2) / count;
    const side = Math.cos(a);
    return {
      id: node.id,
      node,
      x: cx + rx * Math.sin(a),
      y: cy - ry * side,
      z: -depth * side,
      r: size * (0.94 - 0.06 * side),
    };
  });
  // A label may be shortened near a neighbour, but never put one button
  // on top of another to compensate for a steep viewing angle.
  let w = chip;
  for (const [i, v] of projected.entries())
    for (const u of projected.slice(i + 1)) {
      if (Math.abs(u.y - v.y) < u.r + v.r + labelH + 3) w = Math.min(w, Math.abs(u.x - v.x) - 4);
    }
  const stationClearance = projected.map((v) => {
    const dx = Math.max(0, Math.abs(v.x - cx) - w * 0.5);
    const dy = Math.max(0, Math.abs(v.y - cy + v.r + labelH * 0.5) - labelH * 0.5);
    return Math.min(Math.hypot(dx, dy) - 8, Math.hypot(v.x - cx, v.y - cy) - v.r - 8);
  });
  const core = center < 0 && n ? Math.max(0, Math.min(111, rx * 0.36, ry * 0.54, ...stationClearance)) : 0;
  return {
    width,
    height,
    cx,
    cy,
    rx,
    ry,
    depth,
    core,
    yaw: camera.yaw,
    tilt: camera.tilt,
    team: teamScore(nodes),
    nodes: projected,
    chip: Math.max(30, w),
    labelH,
    small,
  };
}

type Point = { x: number; y: number; z: number };
export type Arc = {
  pair: Pair;
  strand: number;
  link: EvolutionLink;
  from: Vertex;
  to: Vertex;
  points: [Point, Point, Point, Point];
  strong: boolean;
  muted: boolean;
};
export function linksFor(l: Network, pairs: Pair[], selected?: string, active?: string): Arc[] {
  const focus = l.nodes.find((v) => v.id === selected);
  const result: Arc[] = [];
  for (const pair of pairs) {
    // For a small team, or on demand, fan reciprocal interactions apart.
    // Dense overviews have one representative path per pair.
    const list = l.nodes.length <= 4 || active === pair.key ? pair.links : pair.links.slice(0, 1);
    for (const [strand, main] of list.entries()) {
      const a = l.nodes.find((n) => n.id === main.from),
        b = l.nodes.find((n) => n.id === main.to);
      if (!a || !b) continue;
      const incident = focus === a || focus === b;
      const muted = active ? active !== pair.key : !!focus && !incident;
      const strong = active ? active === pair.key : !!focus && incident;
      const dx = b.x - a.x,
        dy = b.y - a.y,
        length = Math.max(1, Math.hypot(dx, dy));
      const mx = (a.x + b.x) / 2 - l.cx,
        my = (a.y + b.y) / 2 - l.cy;
      const near = focus && !incident && Math.hypot(mx, my) < focus.r * 2.7;
      const bend = near ? (focus.r + l.labelH + 10) * 1.42 : Math.min(length * 0.2, l.height * 0.16);
      const direction = dx * my - dy * mx >= 0 ? 1 : -1;
      const spread = list.length === 1 ? 0 : (strand / (list.length - 1) - 0.5) * 2;
      const fan = spread * (main.from === pair.a ? 1 : -1);
      const preferred =
        l.nodes.length === 2 && list.length > 1
          ? (fan * Math.min(l.ry * 0.9, length * 0.35)) / length
          : ((near ? direction : -direction) * bend + fan * Math.min(length * 0.16, l.height * 0.1)) / length;
      const k = clearance(l, a, b, preferred * length, strand, list.length) / length;
      const ctrl = (t: number) => ({
        x: a.x + dx * t - dy * k,
        y: a.y + dy * t + dx * k,
        z: a.z + (b.z - a.z) * t + (strong ? 48 : -60),
      });
      result.push({
        link: main,
        strand,
        from: a,
        to: b,
        pair,
        points: [a, ctrl(0.32), ctrl(0.68), b],
        strong,
        muted,
      });
    }
  }
  return result.sort((a, b) => Number(b.muted) - Number(a.muted) || Number(a.strong) - Number(b.strong));
}

export function pointOn([a, b, c, d]: Arc['points'], t: number) {
  const u = 1 - t;
  const interpolate = (key: keyof Point) =>
    a[key] * u * u * u + 3 * b[key] * t * u * u + 3 * c[key] * t * t * u + d[key] * t * t * t;
  return { x: interpolate('x'), y: interpolate('y'), z: interpolate('z') };
}

export const memberTone = (slot: string, i: number, light: boolean) => {
  const palette = light
    ? ['#00796e', '#6650c2', '#ad5612', '#1764af', '#a73787', '#5c7200', '#b63741', '#4056a2']
    : ['#45e8ce', '#ae94ff', '#ffaf62', '#76bdff', '#f58cce', '#b4db63', '#ff8c94', '#8597ff'];
  return palette[Number(slot.slice(1)) - 1] ?? palette[i % 8];
};

export function teamScore(nodes: EvolutionNode[]) {
  const scored = nodes.filter((n) => n.scores);
  if (!scored.length) return;
  const scores = skills.map((k) => scored.reduce((sum, n) => sum + n.scores![k], 0) / scored.length);
  return {
    scores,
    mean: scores.reduce((a, b) => a + b, 0) / skills.length,
    count: scored.length,
    group: scored
      .map((n) => n.id)
      .sort()
      .join('|'),
  };
}

// The cubic shares both tangents' offset. Clamp that offset in the chord's
// local frame so the entire selectable arc clears the instrument face.
function clearance(l: Network, a: Vertex, b: Vertex, offset: number, strand: number, n: number) {
  if (!l.core) return offset;
  const dx = b.x - a.x,
    dy = b.y - a.y,
    dist = Math.max(1, Math.hypot(dx, dy));
  const signed = (dx * (a.y - l.cy) - dy * (a.x - l.cx)) / dist;
  const start = (dx * (a.x - l.cx) + dy * (a.y - l.cy)) / dist;
  const guard = l.core + Math.max(l.nodes.length === 2 ? 15 : 7, l.core * 0.11);
  if (Math.abs(signed) > guard + Math.abs(offset)) return offset;
  const crossing = Math.abs(signed) < 1;
  const sign = crossing ? (a.id > b.id ? 1 : -1) * (strand % 2 === 0 ? 1 : -1) : signed >= 0 ? 1 : -1;
  let min = -Infinity;
  for (let j = 1; j < 36; j++) {
    const t = j / 36,
      u = 1 - t;
    const x = start + dist * (0.96 * t * u * u + 2.04 * t * t * u + t * t * t);
    if (Math.abs(x) >= guard) continue;
    min = Math.max(min, (Math.sqrt(guard * guard - x * x) - Math.abs(signed)) / (3 * t * u));
  }
  const lane = crossing ? Math.floor(strand / 2) : strand;
  const spacing = Math.min(28, l.ry * 0.22, dist / Math.max(5, n * 2));
  return sign * Math.max(min + lane * spacing, crossing ? 0 : sign * offset);
}
