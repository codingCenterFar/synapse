import type { TreeProps, Focus, Kind, Marks } from './types';
export const origin = { yaw: 0, elevation: 0 };
export type Angle = typeof origin;
export const clamp = (x: number, min = 0, max = 1) => Math.min(max, Math.max(min, x));
export type IconKind = Kind | 'finding' | 'design';
export const labels = { paper: '论文', experiment: '实验', patent: '专利', finding: '假设', design: '候选' };
export const pigments = {
  paper: 0x53b5ff,
  patent: 0xf8bb67,
  experiment: 0x35daba,
  finding: 0xb79bff,
  design: 0x5ceee1,
};
export interface Item extends Focus {
  icon: IconKind;
  title: string;
  description: string;
  marker: string;
  parents: string[];
  smiles?: string;
  score?: number;
  direction?: string;
  generation?: number;
  evidence?: string[];
}
export function collection({ sources, findings, marks }: Pick<TreeProps, 'sources' | 'findings' | 'marks'>) {
  const items = new Map<string, Item>();
  for (const s of sources) {
    if (marks[s.id] === 'exclude') continue;
    const tag = labels[s.kind];
    items.set(s.id, {
      id: s.id,
      kind: 'source',
      icon: s.kind,
      title: s.title,
      marker: tag,
      parents: [],
      description: [tag, s.title, s.reference, s.reading && s.reading.value + s.reading.unit]
        .filter(Boolean)
        .join(' · '),
    });
  }
  for (const f of findings) {
    if (marks[f.id] === 'exclude') continue;
    const parents = [...new Set(f.sourceIds)].filter((id) => items.get(id)?.kind === 'source');
    items.set(f.id, {
      id: f.id,
      kind: 'finding',
      icon: 'finding',
      title: f.title,
      parents,
      marker: '假设',
      description: [f.title, parents.length + ' 条来源', f.hypothesis].join(' · '),
    });
    for (const d of f.designs) {
      if (marks[d.id] === 'exclude') continue;
      const generation = d.generation ?? 1;
      if (
        d.derivedFrom &&
        !f.designs.some((other) => other.id === d.derivedFrom && marks[other.id] !== 'exclude')
      )
        continue;
      items.set(d.id, {
        id: d.id,
        kind: 'design',
        icon: 'design',
        title: d.name,
        parents: [d.derivedFrom ?? f.id],
        marker: generation > 1 ? '第' + generation + '代' : '候选',
        description: [d.name, '第 ' + generation + ' 代', d.change, '评分 ' + d.score].join(' · '),
        smiles: d.smiles,
        score: d.score,
        direction: f.id,
        generation,
        evidence: d.sourceIds.filter((id) => parents.includes(id)),
      });
    }
  }
  return items;
}
export function family(items: Map<string, Item>, selected?: string) {
  const links = new Set<string>();
  if (!selected || !items.has(selected)) return links;
  const up = new Set([selected]),
    down = new Set([selected]);
  for (const id of up) for (const parent of items.get(id)?.parents ?? []) up.add(parent);
  for (const id of down) for (const b of items.values()) if (b.parents.includes(id)) down.add(b.id);
  const pick = items.get(selected)!;
  for (const id of [...up, ...down]) {
    const node = items.get(id);
    if (pick.kind === 'design' && node?.kind === 'source' && !pick.evidence?.includes(id)) continue;
    if (pick.kind === 'source' && node?.kind === 'design' && !node.evidence?.includes(selected)) continue;
    links.add(id);
  }
  return links;
}
export function partition(
  items: Map<string, Item>,
  marks: Marks,
  selected?: string,
  scope?: string,
  fresh: string[] = [],
) {
  const list = Array.from(items.values());
  const near = family(items, selected);
  const region = family(items, scope);
  const visible = region.size ? list.filter((b) => region.has(b.id)) : list;
  const sources = visible.filter((n) => n.kind === 'source'),
    findings = visible.filter((n) => n.kind === 'finding'),
    designs = visible.filter((n) => n.kind === 'design');
  const focused = scope ? items.get(scope) : undefined;
  return { visible, sources, findings, designs, near, focused, selected, marks, fresh: new Set(fresh) };
}
export type Partition = ReturnType<typeof partition>;
// Keep a bounded number of candidates from each visible branch. Preserve
// server order whenever the requested focus already fits on the stage.
function sample(group: Item[], n: number, data: Partition, prefer = new Set<string>()) {
  if (group.length <= n) return group;
  const { selected, marks, near } = data;
  const score = (b: Item) =>
    Number(selected === b.id) * 16 +
    Number(near.has(b.id)) * 8 +
    Number(prefer.has(b.id)) * 4 +
    Number(marks[b.id] === 'pin') * 2;
  const used = new Set(
    group
      .slice()
      .sort((a, b) => score(b) - score(a))
      .slice(0, n),
  );
  return group.filter((b) => used.has(b));
}
export function viewport(data: Partition, narrow: boolean) {
  const expanded = data.designs.find((n) => (n.generation ?? 1) > 1 && data.fresh.has(n.id));
  const findings = sample(
    data.findings,
    narrow ? 3 : 4,
    data,
    new Set(expanded?.direction ? [expanded.direction] : []),
  );
  const ids = new Set(findings.map((n) => n.id)),
    parents = new Set(findings.flatMap((b) => b.parents));
  const pool = data.designs.filter((b) => b.direction && ids.has(b.direction));
  const pick = pool.find((d) => d.id === data.selected);
  const recent = pool.find((n) => (n.generation ?? 1) > 1 && data.fresh.has(n.id));
  const tip = pick ?? recent;
  let candidates = pool.filter((d) => d.generation === 1);
  // A computed child points to the exact earlier design, never directly to
  // the literature. Keep its entire ancestry visible even at the six-node limit.
  if (tip) {
    const walk = new Set([tip.id]);
    for (const id of walk) {
      const d = pool.find((a) => a.id === id);
      if (d && (d.generation ?? 1) > 1) walk.add(d.parents[0]);
    }
    const children = pool.filter((x) => x.parents[0] === tip.id);
    if (walk.size > 1 || children.length) {
      const group = children.length ? children : pool.filter((x) => x.parents[0] === tip.parents[0]);
      candidates = pool
        .filter((x) => walk.has(x.id) || group.includes(x))
        .sort((a, b) => a.generation! - b.generation!);
    }
  }
  const reps = new Set<string>();
  for (const f of findings) {
    const first = candidates.find((b) => b.parents[0] === f.id);
    if (first) reps.add(first.id);
  }
  const designs = sample(candidates, 6, data, reps);
  const sourceIds = new Set<string>();
  for (const f of findings) {
    const id = f.parents.find((k) => data.near.has(k)) ?? f.parents[0];
    if (id) sourceIds.add(id);
  }
  const limit = narrow ? 5 : 6;
  const relevant =
    data.sources.length <= limit
      ? data.sources
      : data.sources.filter(
          (b) =>
            parents.has(b.id) ||
            b.id === data.selected ||
            b.id === data.focused?.id ||
            data.marks[b.id] === 'pin',
        );
  const sources = sample(!findings.length ? data.sources : relevant, narrow ? 5 : 6, data, sourceIds);
  // Keep sources close to their first visible topic instead of routing
  // unrelated bundles through each other on a newly imported corpus.
  const rank = (s: Item) => findings.findIndex((f) => f.parents.includes(s.id));
  sources.sort((a, b) => rank(a) - rank(b));
  return { sources, findings, designs };
}
export interface Point {
  x: number;
  y: number;
  z: number;
}
export interface Spot extends Point {
  n: Item;
  r: number;
  w: number;
  h: number;
  label: number;
  glow: boolean;
  selected: boolean;
}
export interface Link {
  key: string;
  from: string;
  to: string;
  lit: boolean;
  points: Point[];
  path: string;
}
export interface Layout {
  width: number;
  height: number;
  portrait: boolean;
  spots: Spot[];
  links: Link[];
}
function connect(spots: Spot[], portrait: boolean) {
  const links: Link[] = [];
  for (const t of spots)
    for (const id of t.n.parents) {
      const s = spots.find((p) => p.n.id === id);
      if (!s) continue;
      const dx = t.x - s.x,
        dy = t.y - s.y;
      const norm = Math.max(1, Math.hypot(dx, dy));
      const offset = t.n.kind === 'design' ? t.r * 0.94 : t.r * 0.32;
      const outgoing = s.n.kind === 'design' ? s.r * 0.9 : 0;
      const sx = s.x + (outgoing * dx) / norm,
        sy = s.y + (outgoing * dy) / norm;
      const ex = t.x - (offset * dx) / norm,
        ey = t.y - (offset * dy) / norm;
      const curl = Math.sin(t.z * 0.025 + s.z * 0.016);
      const path = Array.from({ length: 45 }, (_, i) => {
        const a = i / 44,
          v = a * a * (3 - 2 * a),
          b = 0.65 * a + 0.35 * v,
          k = Math.sin(a * Math.PI);
        return {
          x: sx + (ex - sx) * (portrait ? v : b) + (portrait ? curl * k * 7 : 0),
          y: sy + (ey - sy) * (portrait ? b : v) + (portrait ? 0 : curl * k * 14),
          z: s.z * (1 - a) + t.z * a - (0.28 + 0.66 * curl) * 97 * k,
        };
      });
      // Place long links to the rear tier around the near molecular envelopes.
      // This avoids reading a passing cable as a chemical bond in another design.
      for (const o of spots) {
        if (o === s || o === t || o.n.kind !== 'design') continue;
        const axial = portrait ? 'y' : 'x',
          lateral = portrait ? 'x' : 'y';
        if ((s[axial] - o[axial]) * (t[axial] - o[axial]) >= 0) continue;
        const middle = path.reduce((a, b) =>
          Math.abs(b[axial] - o[axial]) < Math.abs(a[axial] - o[axial]) ? b : a,
        );
        const clearance = o.r * 1.065 + 3;
        const gap = middle[lateral] - o[lateral];
        if (Math.abs(gap) >= clearance) continue;
        const sign = gap > o.r * 0.47 ? 1 : -1;
        const shift = sign * clearance - gap;
        for (const point of path) {
          const d = Math.abs(point[axial] - o[axial]) / Math.max(1, o.r * 1.9);
          if (d < 1) point[lateral] += shift * (0.5 + 0.5 * Math.cos(Math.PI * d));
        }
      }
      links.push({
        key: JSON.stringify([id, t.n.id]),
        from: id,
        to: t.n.id,
        points: path,
        path: 'M' + path.map((q) => q.x.toFixed(1) + ' ' + q.y.toFixed(1)).join(' L'),
        lit: s.glow && t.glow,
      });
    }
  return links;
}
export function treeLayout(width: number, height: number, data: Partition, angle: Angle): Layout {
  const portrait = width < 554 || height > width * 1.09;
  const { sources, findings, designs } = viewport(data, portrait);
  const spots: Spot[] = [];
  const main = portrait ? height : width;
  const span = portrait ? width : height;
  const generations = [...new Set(designs.map((d) => d.generation))];
  const lineage = generations.length > 1;
  const rows = lineage ? generations.length : designs.length > 3 ? 2 : 1;
  const slots = [sources, findings, designs];
  const count = slots.filter((s) => s.length).length;
  const gap = main < 520 ? 5 : 13;
  const weights = (lineage ? [0.177, 0.203, 0.62] : [0.23, 0.285, 0.485]).map((x, i) =>
    slots[i].length ? x : 0,
  );
  if (!designs.length && sources.length && sources.length > 3 && count === 1) weights[0] = 1;
  const total = weights.reduce((v, k) => k + v, 0) || 1;
  let start = 0;
  for (const [index, group] of slots.entries()) {
    if (!group.length) continue;
    const portion = (weights[index] / total) * main;
    const cols = index === 2 ? rows : count === 1 && group.length > 3 ? 2 : 1;
    const band = portion / cols;
    const max = Math.ceil(group.length / cols);
    for (const [i, n] of group.entries()) {
      const peers = index === 2 && lineage ? group.filter((x) => x.generation === n.generation) : undefined;
      const col = peers ? generations.indexOf(n.generation) : cols === 1 ? 0 : i % cols,
        ix = peers ? peers.indexOf(n) : cols === 1 ? i : Math.floor(i / cols);
      const nRow = peers ? peers.length : cols === 1 ? group.length : col === 0 ? max : group.length - max;
      const unit = span / nRow;
      const t = nRow === 1 ? 0 : (ix / (nRow - 1) - 0.5) * 2;
      const phase = i * 2.399 + angle.yaw * 0.81 + index * 0.83;
      const depth = Math.cos(phase);
      const bend = Math.sin(phase);
      const z = depth * clamp(width * 0.137, 25, 145) + index * 13;
      const label = clamp(
        Math.min(portrait ? band : unit, portrait ? unit : band) * 0.29,
        16,
        portrait ? 21 : 29,
      );
      const short = portrait ? band : unit,
        long = portrait ? unit : band;
      const limit = index === 0 ? 55 : index === 1 ? 86 : 172;
      const r = clamp(
        Math.min((short - label - gap) * 0.412, (long - gap) * 0.389, limit) * (0.97 + 0.049 * depth),
        4,
        limit,
      );
      const h = 2.18 * r + label + 1;
      const w = Math.max(2.15 * r, Math.min(long * 0.845, index === 0 ? 175 : index === 1 ? 200 : 211));
      const a = start + (col + 0.5) * band;
      const extent = (ix + 0.5) * unit;
      const middleShift =
        (0.5 - Math.abs(t)) * (index === 0 ? 0.071 : index === 1 ? -0.062 : 0.086) + bend * 0.042;
      const da = clamp(middleShift * band, -19, 19);
      const ds = clamp((angle.elevation * 0.057 + depth * 0.029 + (col ? -0.028 : 0.014)) * unit, -19, 19);
      const x0 = portrait ? ix * unit : start + col * band,
        y0 = portrait ? height - start - (col + 1) * band : ix * unit;
      const x = clamp(portrait ? extent + ds : a + da, x0 + w / 2 + 1, x0 + long - w / 2 - 1);
      const mid = clamp(portrait ? height - a - da : extent + ds, y0 + h / 2 + 1, y0 + short - h / 2 - 1);
      spots.push({
        n,
        x,
        y: mid - label / 2 - 0.5,
        z,
        w,
        h,
        r,
        label,
        selected: n.id === data.selected,
        glow: !data.near.size || data.near.has(n.id),
      });
    }
    start += portion;
  }
  return { width, height, portrait, spots, links: connect(spots, portrait) };
}
export function interpolate(from: Layout, to: Layout, t: number) {
  if (t >= 1) return to;
  const ease = clamp(t) ** 2 * (3 - 2 * clamp(t)),
    mix = (a: number, b: number) => a + (b - a) * ease;
  const spots = to.spots.map((b) => {
    const old = from.spots.find((a) => a.n.id === b.n.id);
    const p = old ?? from.spots.find((a) => b.n.parents.includes(a.n.id));
    if (!p) return { ...b, r: b.r * ease };
    return {
      ...b,
      x: mix(p.x, b.x),
      y: mix(p.y, b.y),
      z: mix(p.z, b.z),
      r: mix(old?.r ?? 0, b.r),
      h: mix(old?.h ?? 0, b.h),
      w: mix(old?.w ?? 0, b.w),
    };
  });
  return { ...to, spots, links: connect(spots, to.portrait) };
}
