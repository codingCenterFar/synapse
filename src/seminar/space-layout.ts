import type { Seminar, Citation } from './types';

export type Lens = 'links' | 'debate' | 'votes' | 'original';
export type NodeKind = 'passage' | 'agent' | 'proposal' | 'history';
export const hues = {
  sky: 0x62c9ff,
  mint: 0x46efcf,
  amethyst: 0xb397ff,
  amber: 0xffb562,
  rose: 0xff7195,
  steel: 0x86a5c2,
};
export type Hue = keyof typeof hues;
export type Vertex = {
  key: string;
  kind: NodeKind;
  hue: Hue;
  title: string;
  sub: string;
  detail: string;
  version: string;
  smiles?: string;
  shortcut?: string;
  at?: number;
  chosen?: boolean;
  revised?: boolean;
  votes?: number;
  checks?: number;
  rank: number;
};
export type Relation = {
  a: string;
  b: string;
  kind: 'cites' | 'writes' | 'support' | 'revise' | 'reject' | 'vote' | 'history';
  hue: Hue;
};
export const clamp = (x: number, min = 0, max = 1) => Math.min(max, Math.max(min, x));
export const neutral = { yaw: 0, tilt: 0 };
export type Angle = typeof neutral;

export function seminarSnapshot(s: Seminar, index: number, original = false) {
  const i = clamp(index, 0, s.rounds.length - 1);
  const round = s.rounds[i];
  const map = new Map<string, Vertex>(),
    edges: Relation[] = [],
    log: Vertex[] = [];
  if (!round) return { map, edges, log, round };
  const excerpts = new Map(round.passages.map((p) => [p.id, p.text]));
  const proposals = [...new Map(round.proposals.map((p) => [p.id, p])).values()];
  const revisions = new Map((original ? [] : round.revisions).map((p) => [p.id, p]));
  function cite(agent: string, rows: Citation[]) {
    for (const row of rows)
      if (
        row.quote.trim() &&
        excerpts.get(row.passageId)?.includes(row.quote) &&
        !edges.some((e) => e.a === row.passageId && e.b === agent)
      )
        edges.push({ a: row.passageId, b: agent, kind: 'cites', hue: 'sky' });
  }
  for (const [rank, p] of round.passages.entries()) {
    const source = s.sources.find((r) => r.id === p.sourceId);
    const tag = source
      ? ({ experiment: '实验', paper: '文献', patent: '专利' } as const)[source.kind]
      : '片段';
    map.set(p.id, {
      key: p.id,
      kind: 'passage',
      rank,
      hue: 'sky',
      version: p.id,
      title: tag + ' ' + (rank + 1),
      sub: source?.title ?? p.text,
      detail: [source?.title, p.text].filter(Boolean).join(' · '),
    });
  }
  for (const [rank, m] of round.team.entries()) {
    const proposal = round.proposals.find((p) => p.agent === m.id);
    const revised = round.revisions.find((p) => p.agent === m.id);
    const challenged = round.challenges.filter((c) => c.agent === m.id);
    const vote = round.votes.find((v) => v.agent === m.id);
    const state = original
      ? proposal
        ? '已提案'
        : '研读中'
      : vote
        ? '已表决'
        : revised
          ? '已修订'
          : challenged.length
            ? '已质询'
            : proposal
              ? '已提案'
              : '研读中';
    map.set(m.id, {
      key: m.id,
      kind: 'agent',
      rank,
      hue: 'amethyst',
      version: m.id + state,
      title: m.id,
      sub: m.model,
      detail: [m.id, m.model, state].join(' · '),
    });
  }
  for (const [rank, p] of proposals.entries()) {
    const revised = revisions.get(p.id);
    const current = revised ?? p;
    const votes = original ? 0 : round.votes.filter((v) => v.proposalId === p.id).length;
    const checks = original ? 0 : round.challenges.filter((c) => c.proposalId === p.id).length;
    const chosen = !original && round.chosen === p.id;
    const status = chosen ? (round.byUser ? '人工选定' : '已选定') : revised ? '修订案' : '初案';
    map.set(p.id, {
      key: p.id,
      kind: 'proposal',
      rank,
      hue: chosen ? 'mint' : revised ? 'sky' : 'amethyst',
      title: p.agent + ' · ' + status,
      sub: current.title,
      version: p.id + status,
      smiles: current.smiles,
      revised: !!revised,
      chosen,
      votes,
      checks,
      detail: [current.title, status, checks + ' 条质询', votes + ' 票', current.hypothesis].join(' · '),
    });
    if (map.has(p.agent))
      edges.push({ a: p.agent, b: p.id, hue: chosen ? 'mint' : 'amethyst', kind: 'writes' });
    cite(p.agent, p.citations);
    if (revised) cite(revised.agent, revised.citations);
  }
  for (const c of original ? [] : round.challenges) {
    cite(c.agent, c.citations);
    if (map.has(c.agent) && map.has(c.proposalId))
      edges.push({
        a: c.agent,
        b: c.proposalId,
        kind: c.verdict,
        hue: c.verdict === 'support' ? 'mint' : c.verdict === 'revise' ? 'amber' : 'rose',
      });
  }
  for (const v of original ? [] : round.votes) {
    cite(v.agent, v.citations);
    if (map.has(v.agent) && map.has(v.proposalId))
      edges.push({ a: v.agent, b: v.proposalId, kind: 'vote', hue: 'mint' });
  }
  for (let r = Math.max(0, i - 4); r < i; r++) {
    const prior = s.rounds[r];
    const key = prior.chosen;
    const old =
      [...prior.revisions].reverse().find((p) => p.id === key) ??
      [...prior.proposals].reverse().find((p) => p.id === key);
    const id = 'previous:' + prior.number;
    // A history marker is only a chronological neighbour. Draw a separate
    // inheritance link solely where this round cites that exact parent graph.
    if (old) {
      for (const p of proposals) {
        const plan = revisions.get(p.id) ?? p;
        if (plan.parent && plan.parent === old.smiles)
          edges.push({ a: id, b: p.id, kind: 'history', hue: 'mint' });
      }
    }
    log.push({
      key: id,
      kind: 'history',
      rank: r,
      smiles: old?.smiles,
      hue: old ? 'mint' : 'steel',
      title: 'R' + prior.number,
      version: id,
      at: r,
      shortcut: old?.id ?? prior.proposals[0]?.id ?? prior.team[0]?.id,
      sub: old?.agent ?? '',
      detail: '回看第 ' + prior.number + ' 轮' + (old ? ' · ' + old.title : ''),
    });
  }
  return {
    map,
    round,
    edges: edges.filter((e) => (map.has(e.a) || log.some((l) => l.key === e.a)) && map.has(e.b)),
    log,
  };
}
type Snapshot = ReturnType<typeof seminarSnapshot>;
function sample(items: Vertex[], limit: number, selected: string | undefined, near: Set<string>) {
  if (items.length <= limit) return items;
  const priority = (v: Vertex) =>
    Number(v.key === selected) * 8 + Number(near.has(v.key)) * 4 + Number(!!v.chosen);
  const keep = new Set([...items].sort((a, b) => priority(b) - priority(a)).slice(0, limit));
  return items.filter((x) => keep.has(x));
}
export function projectSnapshot(
  frame: Snapshot,
  selected: string | undefined,
  anchor: string | undefined,
  lens: Lens,
  narrow: boolean,
) {
  const { map, edges, log } = frame;
  const lines = edges.filter(
    (e) =>
      e.kind === 'cites' ||
      e.kind === 'history' ||
      (lens === 'votes'
        ? e.kind === 'vote'
        : e.kind === 'writes' || (lens === 'debate' && e.kind !== 'vote')),
  );
  function nearby(key?: string) {
    const group = new Set<string>();
    if (!key || !map.has(key)) return group;
    group.add(key);
    const kind = map.get(key)!.kind;
    for (const e of lines) {
      if (e.a === key) group.add(e.b);
      if (e.b === key) group.add(e.a);
    }
    const direct = new Set(group);
    for (const e of lines) {
      if (kind === 'passage' && (e.kind === 'writes' || e.kind === 'vote') && direct.has(e.a)) group.add(e.b);
      if (kind === 'proposal' && e.kind === 'cites' && direct.has(e.b)) group.add(e.a);
    }
    return group;
  }
  const family = nearby(anchor),
    near = nearby(selected ?? anchor);
  const all = [...map.values()].filter((v) => !family.size || family.has(v.key));
  const type = (k: NodeKind) => all.filter((x) => x.kind === k);
  const passages = sample(type('passage'), narrow ? 5 : 8, selected, near);
  const agents = type('agent');
  const proposals = type('proposal');

  return { passages, agents, proposals, lines, near, selected, anchor, log: anchor ? [] : log };
}

export type Position = { x: number; y: number; z: number };
export interface Slot extends Position {
  v: Vertex;
  r: number;
  w: number;
  label: number;
  active: boolean;
  chosen: boolean;
}
export interface Fiber extends Relation {
  key: string;
  points: Position[];
  path: string;
  lit: boolean;
}
function beams(slots: Slot[], edges: Relation[], selection?: string) {
  const cords: Fiber[] = [];
  const byId = new Map(slots.map((item) => [item.v.key, item]));
  edges.forEach((e, i) => {
    const a = byId.get(e.a),
      b = byId.get(e.b);
    if (!a || !b) return;
    const dx = b.x - a.x,
      dy = b.y - a.y,
      norm = Math.max(1, Math.hypot(dx, dy));
    const start = a.v.kind === 'agent' ? 0.64 : 0.5;
    const end = b.v.kind === 'proposal' ? 0.948 : 0.63;
    const fromX = a.x + (dx * a.r * start) / norm,
      fromY = a.y + (dy * a.r * start) / norm;
    const toX = b.x - (dx * b.r * end) / norm,
      toY = b.y - (dy * b.r * end) / norm;
    const lift = e.kind === 'vote' ? 0.9 : e.kind === 'writes' ? -0.4 : e.kind === 'cites' ? 0.3 : 0.58;
    const bend = Math.sin(0.51 * i) * Math.min(16, norm * 0.107);
    const points = Array.from({ length: 41 }, (_, step) => {
      const t = step / 40,
        r = t * t * (3 - 2 * t),
        arc = Math.sin(Math.PI * t);
      return {
        x: fromX + (toX - fromX) * r + bend * arc,
        y:
          fromY +
          (toY - fromY) * (0.744 * t + 0.256 * r) +
          (toY - fromY) * lift * 0.118 * Math.sin(t * Math.PI * 2),
        z: a.z + (b.z - a.z) * t + arc * lift * 140,
      };
    });
    const lit = selection ? a.chosen || b.chosen || (a.active && b.active) : true;
    cords.push({
      ...e,
      key: JSON.stringify([e.a, e.b, e.kind, i]),
      lit,
      points,
      path: 'M' + points.map((p) => p.x.toFixed(1) + ' ' + p.y.toFixed(1)).join(' L'),
    });
  });
  return cords;
}
export function layoutTree(w: number, h: number, view: ReturnType<typeof projectSnapshot>, angle: Angle) {
  const slots: Slot[] = [];
  const narrow = w < 572;
  const { log, passages, agents, proposals, near, selected, anchor } = view;
  const lines = [...view.lines];
  const rail = log.length ? (narrow ? 43 : 66) : 0;
  const width = w - rail;
  const gap = narrow ? 3 : 7;
  const rows = [passages, agents, proposals];
  const heights = anchor ? [0.187, 0.263, 0.55] : [0.206, 0.325, 0.469];
  const total = rows.reduce((a, v, i) => a + (v.length ? heights[i] : 0), 0) || 1;
  let floor = h;
  rows.forEach((row, index) => {
    if (!row.length) return;
    const band = (h * heights[index]) / total;
    const compact = narrow || band < 86;
    const label = compact ? 21 : index === 0 ? 25 : 29;
    const spread =
      width * (row.length === 1 ? 0.88 : row.length === 2 ? 0.785 : row.length === 3 ? 0.89 : 0.98);
    const step = spread / row.length;
    row.forEach((v, i) => {
      const t = (i + 0.5) / row.length - 0.5;
      const phase = angle.yaw * 0.82 + index * 1.37 + i * 2.7;
      const depth = Math.sin(phase);
      const maxR = index === 0 ? 54 : index === 1 ? 87 : anchor ? 178 : 144;
      const r = Math.max(
        4,
        Math.min((band - label - gap) * 0.402, (step - gap) * 0.38, maxR) * (0.93 + 0.096 * depth),
      );
      const half = r * 1.102;
      const extent = Math.max(2 * half, Math.min(index === 0 ? 153 : index === 1 ? 170 : 185, step * 0.913));
      const side = clamp(Math.cos(phase) * step * 0.045, -24, 24);
      const x = clamp(
        rail + width / 2 + t * spread + side,
        rail + step * i + (width - spread) / 2 + extent / 2 + 1,
        rail + step * (i + 1) + (width - spread) / 2 - extent / 2 - 1,
      );
      const center =
        floor - band * 0.5 + depth * band * 0.11 + (t * t - 0.08) * band * 0.318 + angle.tilt * band * 0.075;
      const y = clamp(center - label * 0.5, floor - band + half + 1, floor - half - label - 2);
      slots.push({
        v,
        x,
        y,
        z: depth * clamp(width * 0.145, 24, 149) + index * 22,
        r,
        w: extent,
        label,
        active: !near.size || near.has(v.key),
        chosen: selected === v.key,
      });
    });
    floor -= band;
  });
  log.forEach((v, i) => {
    const step = Math.min(122, (h - 6) / log.length),
      r = clamp(step * 0.242, 6, narrow ? 13 : 21);
    slots.push({
      v,
      x: rail * 0.495 + Math.sin(angle.yaw + i * 2) * rail * 0.059,
      y: h * 0.5 + step * ((log.length - 1) * 0.5 - i) - 9,
      z: Math.cos(angle.yaw + i) * 35,
      r,
      w: rail * 0.864,
      label: 18,
      chosen: false,
      active: false,
    });
    if (i) lines.push({ a: log[i - 1].key, b: v.key, kind: 'history', hue: 'steel' });
  });
  return { w, h, rail, slots, edges: beams(slots, lines, selected) };
}
export type Layout = ReturnType<typeof layoutTree>;
export function transition(from: Layout, to: Layout, u: number) {
  const t = clamp(u),
    k = t * t * (3 - 2 * t);
  const mix = (a: number, b: number) => a + (b - a) * k;
  const slots = to.slots.map((b) => {
    const a = from.slots.find((v) => v.v.key === b.v.key);
    if (!a) return { ...b, r: b.r * k };
    return { ...b, x: mix(a.x, b.x), y: mix(a.y, b.y), z: mix(a.z, b.z), r: mix(a.r, b.r), w: mix(a.w, b.w) };
  });
  return { ...to, slots, edges: beams(slots, to.edges, to.slots.find((x) => x.chosen)?.v.key) };
}
