import type { KnowledgeExperiment, KnowledgeFrame, KnowledgeTarget, Program } from './program-types';

export type TreeLens = 'tree' | 'papers' | 'budget';
export const kinds = ['root', 'paper', 'hypothesis', 'target', 'experiment'] as const;
export type KnowledgeKind = (typeof kinds)[number];
export const kindLabel = {
  root: '研究方向',
  paper: '资料',
  hypothesis: '假设',
  target: '分子',
  experiment: '实验',
};
export const shades = {
  blue: 0x63b6ff,
  teal: 0x38e6ca,
  violet: 0xc19fff,
  gold: 0xffb052,
  rose: 0xff778b,
  quiet: 0x8a9db7,
};
export type Hue = keyof typeof shades;
export interface KNode {
  id: string;
  kind: KnowledgeKind;
  parents: string[];
  title: string;
  tag: string;
  tone: Hue;
  change?: number;
  smiles?: string;
  cost?: number;
  reading?: string;
  badge?: string;
  verified?: number;
  retired?: boolean;
}
export type KMap = Map<string, KNode>;
export const clamp = (x: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
export const funds = (fen: number) => '¥' + (fen / 100).toLocaleString('zh-CN', { maximumFractionDigits: 2 });
export const home = { yaw: 0, pitch: 0 };
export type Angle = typeof home;
export function proof(e: KnowledgeExperiment) {
  if (
    !['tracking', 'measured', 'advanced', 'retired', 'winner'].includes(e.stage) ||
    !Number.isSafeInteger(e.experimentId) ||
    e.experimentId! <= 0
  )
    return;
  return e.experimentId;
}
export function records(f: KnowledgeFrame, p: Pick<Program, 'unit' | 'topic'>, prior?: KnowledgeFrame) {
  // A signed change belongs to a particular adjacent snapshot. Do not infer
  // a transfer from a hidden node, an elapsed clock or the currently open lens.
  const known = prior && prior.at <= f.at ? new Map(prior.targets.map((t) => [t.id, t])) : undefined;
  const list: KMap = new Map();
  const measurement = (n: number) => n + (p.unit === '%' ? '%' : ' ' + p.unit);
  list.set('root', {
    id: 'root',
    kind: 'root',
    parents: [],
    title: p.topic,
    tag: '方向',
    tone: 'blue',
    cost: f.budgetCents,
  });
  for (const paper of f.papers)
    list.set(paper.id, {
      id: paper.id,
      kind: 'paper',
      parents: ['root'],
      title: paper.title,
      tag: paper.year || '论文',
      tone: 'teal',
      badge: paper.journal,
    });
  for (const h of f.hypotheses) {
    const parents = [...new Set(h.paperIds)].filter((id) => list.get(id)?.kind === 'paper');
    list.set(h.id, {
      id: h.id,
      kind: 'hypothesis',
      parents,
      title: h.label ?? h.text,
      tag: parents.length + ' 条资料',
      tone: 'violet',
      badge: h.label ? h.text : h.basis,
    });
  }
  const status: Record<KnowledgeTarget['status'], string> = {
    shortlist: '候选',
    funded: '已分配',
    waiting: '等待中',
    held: '保留',
    retired: '已结束',
    attention: '待介入',
    winner: '达标',
  };
  for (const t of f.targets) {
    const tone =
      t.status === 'retired'
        ? 'quiet'
        : t.status === 'attention'
          ? 'rose'
          : t.status === 'winner'
            ? 'teal'
            : t.campaignId
              ? 'blue'
              : 'gold';
    const owner = list.get(t.hypothesisId);
    const previous = known?.get(t.id);
    const change = previous?.smiles === t.smiles ? t.allocatedCents - previous.allocatedCents : undefined;
    list.set(t.id, {
      id: t.id,
      kind: 'target',
      parents: owner?.kind === 'hypothesis' ? [owner.id] : [],
      title: t.name,
      tag: status[t.status],
      tone,
      change,
      smiles: t.smiles,
      cost: t.allocatedCents,
      retired: t.status === 'retired',
      badge: '筛选分 ' + t.score + ' · ' + t.basis,
    });
    for (const e of t.experiments) {
      const verified = proof(e);
      const reading = verified && e.actual !== undefined ? measurement(e.actual) : undefined;
      const stage =
        e.stage === 'retired'
          ? '已淘汰'
          : e.stage === 'blocked'
            ? '待核对'
            : e.stage === 'uncertain'
              ? '回执待核'
              : !verified
                ? '候选'
                : e.stage === 'winner'
                  ? '达标'
                  : reading
                    ? '实测'
                    : '跟踪';
      list.set(e.id, {
        id: e.id,
        parents: [t.id],
        kind: 'experiment',
        title: '第 ' + e.round + ' 代' + (verified ? ' · #' + verified : ''),
        tone:
          e.stage === 'retired'
            ? 'quiet'
            : e.stage === 'blocked' || e.stage === 'uncertain'
              ? 'rose'
              : reading
                ? 'teal'
                : verified
                  ? 'blue'
                  : 'gold',
        tag: stage,
        verified,
        reading,
        retired: e.stage === 'retired',
        badge: e.reason,
      });
    }
  }
  return list;
}
export function ancestors(map: KMap, id: string) {
  const seen = new Set<string>();
  const visit = (key: string) => {
    const n = map.get(key);
    if (!n || seen.has(key)) return;
    seen.add(key);
    n.parents.forEach(visit);
  };
  visit(id);
  return seen;
}
export function descendants(map: KMap, id: string) {
  const seen = new Set([id]);
  for (const key of seen) for (const n of map.values()) if (n.parents.includes(key)) seen.add(n.id);
  return seen;
}
export function navigation(map: KMap, id: string, preferred: string[] = []) {
  const path: string[] = [];
  let item = map.get(id);
  while (item && !path.includes(item.id)) {
    path.unshift(item.id);
    const parent: string | undefined = item.parents.find((key) => preferred.includes(key)) ?? item.parents[0];
    item = parent ? map.get(parent) : undefined;
  }
  if (path[0] !== 'root') path.unshift('root');
  return path;
}

export interface Layer {
  kind: KnowledgeKind;
  nodes: KNode[];
  weight: number;
}
export function layers(map: KMap, anchor: string, selected: string) {
  const base = map.get(anchor) ?? map.get('root')!;
  const reach = descendants(map, base.id);
  const depth = kinds.indexOf(base.kind);
  const row = (kind: KnowledgeKind) =>
    [...map.values()].filter((n) => n.kind === kind && (base.kind === 'root' || reach.has(n.id)));
  const root = map.get('root')!;
  const result: Layer[] = [];
  const push = (kind: KnowledgeKind, nodes: KNode[], weight: number) => {
    if (nodes.length) result.push({ kind, nodes, weight });
  };
  if (depth === 0) push('root', [root], 0.91);
  const hypotheses = row('hypothesis'),
    papers = row('paper');
  // A citation can support more than one idea. The order reduces edge
  // crossings; it does not invent a link for an uncited article.
  const centre = (paper: KNode) => {
    const indices = hypotheses.flatMap((h, i) => (h.parents.includes(paper.id) ? [i] : []));
    return indices.length ? indices.reduce((a, b) => a + b, 0) / indices.length : Infinity;
  };
  if (depth <= 1)
    push(
      'paper',
      papers.sort((a, b) => centre(a) - centre(b)),
      depth === 1 ? 1.26 : 1,
    );
  if (depth <= 2) push('hypothesis', hypotheses, 1.01);
  const targets = depth === 4 ? base.parents.flatMap((id) => map.get(id) ?? []) : row('target');
  const rank = (n: KNode) => hypotheses.findIndex((h) => n.parents.includes(h.id));
  targets.sort((a, b) => rank(a) - rank(b));
  push('target', targets, depth >= 3 ? 1.83 : 1.42);
  const leaves = row('experiment');
  if (depth >= 3) push('experiment', leaves, 1.05);
  else {
    // One project leaf per target in overview. Drilling into a molecule
    // exposes every generation, including incomplete and retired proposals.
    push(
      'experiment',
      targets.flatMap((t) => {
        const steps = leaves.filter((e) => e.parents.includes(t.id));
        const visible = steps.find((e) => e.id === selected) ?? steps.at(-1);
        return visible ? [visible] : [];
      }),
      0.84,
    );
  }
  return result;
}
export function nextDepth(map: KMap, anchor: string, selected: string) {
  if (selected !== anchor && map.has(selected)) return selected;
  return [...map.values()].find((n) => n.parents.includes(anchor))?.id;
}
export const tint = (n: KNode, lens: TreeLens): Hue => {
  if (n.retired) return 'quiet';
  if (lens === 'papers' && n.kind === 'hypothesis') return 'teal';
  if (lens === 'budget' && n.kind === 'target') return n.cost ? 'gold' : 'quiet';
  return n.tone;
};
export interface Position {
  x: number;
  y: number;
  z: number;
}
export interface Location extends Position {
  node: KNode;
  r: number;
  w: number;
  h: number;
  highlight: boolean;
  label: number;
  hot: boolean;
}
export interface Connection {
  key: string;
  from: string;
  to: string;
  active: boolean;
  points: Position[];
  path: string;
}
export type GraphLayout = { width: number; height: number; spots: Location[]; wires: Connection[] };
function connect(spots: Location[], angle: Angle) {
  const links: Connection[] = [];
  for (const target of spots)
    for (const id of target.node.parents) {
      const origin = spots.find((x) => x.node.id === id);
      if (!origin) continue;
      const phase = Math.sin(angle.yaw * 0.66 + origin.x * 0.014 + target.x * 0.003);
      // Dock at the optical cage, keeping the molecular bonds unobstructed.
      const horizontal = target.x - origin.x;
      const length = Math.max(1, Math.hypot(horizontal, target.y - origin.y));
      const radiusA = origin.node.kind === 'target' ? origin.r * 0.895 : 0;
      const radiusB = target.node.kind === 'target' ? target.r * 0.86 : 0;
      const ux = horizontal / length,
        uy = (target.y - origin.y) / length;
      const sx = origin.x + radiusA * ux,
        sy = origin.y + radiusA * uy;
      const dx = target.x - radiusB * ux - sx,
        dy = target.y - radiusB * uy - sy;
      const reach = clamp(Math.abs(dy) * 0.29, 6, 42);
      const active = origin.highlight && target.highlight;
      const points = Array.from({ length: 37 }, (_, i) => {
        const t = i / 36,
          s = 1 - t;
        const bend = Math.sin(t * Math.PI);
        return {
          x: sx + dx * t * t * (3 - 2 * t) + phase * bend * reach * 0.54,
          y: sy + dy * (t * t * (3 - 2 * t)) - 3 * s * s * t * reach + 3 * t * t * s * reach,
          z: origin.z * s + target.z * t - bend * (22 + phase * 76),
        };
      });
      links.push({
        key: id + '>' + target.node.id,
        from: id,
        to: target.node.id,
        active,
        points,
        path: 'M' + points.map((p) => p.x.toFixed(1) + ' ' + p.y.toFixed(1)).join('L'),
      });
    }
  return links;
}
export function placeTree(
  width: number,
  height: number,
  map: KMap,
  anchor: string,
  selected: string,
  angle: Angle,
): GraphLayout {
  const groups = layers(map, anchor, selected);
  const short = width < 550 || height < 375;
  const total = groups.reduce((v, l) => v + l.weight, 0);
  const margins = clamp(height * 0.025, 3, 16);
  const unit = (height - 2 * margins) / total;
  const highlight = new Set([...ancestors(map, selected), ...descendants(map, selected)]);
  let y = height - margins;
  const spots: Location[] = [];
  for (const [layer, g] of groups.entries()) {
    const n = g.nodes.length;
    const room = width * (n === 1 ? 0.87 : n === 2 ? 0.69 : n === 3 ? 0.847 : 0.966);
    const pitch = room / n;
    const band = g.weight * unit;
    const label = Math.min(short ? 18 : g.kind === 'target' ? 24 : 22, Math.max(13, band * 0.3));
    g.nodes.forEach((node, i) => {
      const side = (i + 0.5) / n - 0.5;
      const azimuth = (side * 2.84 + 0.21) * Math.PI + angle.yaw * 0.72 + layer * 1.07;
      const depth = Math.sin(azimuth);
      const air = clamp(band * 0.053, 1, 12);
      const baseX = width * 0.5 + side * room + Math.cos(azimuth) * Math.min(pitch * 0.046, 22);
      const attach =
        node.kind === 'experiment' && anchor === 'root'
          ? spots.find((v) => v.node.id === node.parents[0])
          : undefined;
      const midX = attach?.x ?? baseX;
      const midY = y - band * 0.5 + depth * air * 1.38 + angle.pitch * air * 0.47;
      const maxSize =
        node.kind === 'target'
          ? 148
          : node.kind === 'paper'
            ? 61
            : node.kind === 'hypothesis'
              ? 62
              : node.kind === 'root'
                ? 85
                : 50;
      const rr =
        Math.max(2, Math.min(maxSize, (band - label - 2 * air - 3) * 0.435, pitch * 0.348)) *
        (0.982 + 0.059 * depth);
      const w = Math.max(
        rr * 2.08,
        Math.min(
          pitch * 0.855,
          attach?.w ?? Infinity,
          node.kind === 'root' ? 234 : node.kind === 'experiment' ? 169 : 185,
        ),
      );
      const h = rr * 2.14 + label + 1;
      const x = clamp(midX, w / 2 + 2, width - w / 2 - 2);
      const top = clamp(midY - h / 2, y - band + 0.44, y - h - 0.44);
      spots.push({
        node,
        x,
        y: top + rr * 1.07,
        z: depth * clamp(Math.min(width * 0.119, height * 0.16), 18, 144),
        r: rr,
        w,
        h,
        highlight: highlight.has(node.id),
        label,
        hot: selected === node.id,
      });
    });
    y -= band;
  }
  return { width, height, spots, wires: connect(spots, angle) };
}

// Points are interpolated in model space before projecting the solids,
// their attachment points and the reachable hit boxes as one moving scene.
export function morphTree(from: GraphLayout, to: GraphLayout, u: number, angle: Angle) {
  if (u >= 1) return to;
  const t = clamp(u),
    v = t * t * (3 - 2 * t);
  const mix = (a: number, b: number) => a + (b - a) * v;
  const spots = to.spots.map((b) => {
    const prior = from.spots.find((a) => a.node.id === b.node.id);
    const a = prior ?? from.spots.find((o) => b.node.parents.includes(o.node.id));
    if (!a) return { ...b, r: b.r * v };
    return {
      ...b,
      x: mix(a.x, b.x),
      y: mix(a.y, b.y),
      z: mix(a.z, b.z),
      r: mix(prior?.r ?? 0, b.r),
      w: mix(prior?.w ?? 0, b.w),
      h: mix(prior?.h ?? 0, b.h),
    };
  });
  return { ...to, spots, wires: connect(spots, angle) };
}
