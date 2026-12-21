import { moleculeIdentity } from '../lib/chemistry';
import type { SynthesisNode, SynthesisRoute } from '../types';

export type Side = 'base' | 'candidate';
export type Lane = Side | 'shared';
export type Status = 'linked' | 'review' | 'missing';
export interface OverlayProps {
  labels?: Record<Side, string>;
  base: SynthesisRoute;
  candidate: SynthesisRoute;
  routes?: readonly SynthesisRoute[];
  mode: 'overlay' | 'evidence' | 'lab';
  selected?: { side: Side; id: string };
  onSelect: (side: Side, id: string) => void;
  mix: number;
  marks: Record<string, Status>;
}
export type Spot = {
  uid: string;
  base?: SynthesisNode;
  candidate?: SynthesisNode;
  lane: Lane;
  rank: number;
  row: number;
  count: number;
  ambiguous: boolean;
};
export type Link = { from: Spot; to: Spot; lane: Lane; fork: boolean };
export type Superposition = {
  nodes: Spot[];
  links: Link[];
  columns: number;
  single: boolean;
  dense: boolean;
};

const indexByRoute = new WeakMap<SynthesisRoute, ReturnType<typeof routeIndex>>();
function routeIndex(route: SynthesisRoute) {
  const exact = new Map<string, string>();
  const identities = new Map<string, string>();
  const groups = new Map<string, SynthesisNode[]>();
  const ranks = new Map<string, number>();
  const left = new Map<string, number>(),
    incoming = new Map<string, string[]>();
  for (const n of route.nodes) {
    try {
      const id = exact.get(n.smiles) ?? moleculeIdentity(n.smiles);
      exact.set(n.smiles, id);
      identities.set(n.id, id);
      const members = groups.get(id) ?? [];
      members.push(n);
      groups.set(id, members);
    } catch {
      /* A malformed SMILES can only have a route-local identity. */
    }
    ranks.set(n.id, 0);
    left.set(n.id, 0);
    incoming.set(n.id, []);
  }
  for (const edge of route.edges) {
    incoming.get(edge.target)?.push(edge.source);
    left.set(edge.source, (left.get(edge.source) ?? 0) + 1);
  }
  // Longest path to a sink, without relying on API node order or recursion.
  const queue = [...left].filter(([, count]) => !count).map(([id]) => id);
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i];
    for (const source of incoming.get(id) ?? []) {
      ranks.set(source, Math.max(ranks.get(source) ?? 0, (ranks.get(id) ?? 0) + 1));
      const remaining = (left.get(source) ?? 0) - 1;
      left.set(source, remaining);
      if (!remaining) queue.push(source);
    }
  }
  return { identities, groups, ranks, depth: Math.max(0, ...ranks.values()) };
}
function index(route: SynthesisRoute) {
  const found = indexByRoute.get(route);
  if (found) return found;
  const data = routeIndex(route);
  indexByRoute.set(route, data);
  return data;
}

const maxNodes = 22;
const maxColumns = 6;
const maxRows = 5;

/** A's layout is locked against all small candidate slots in its batch. A
 * structure may move roles without moving positions. Repeated structures do
 * not coalesce, including when two routes happen to reuse local IDs. */
export function superpose(
  base: SynthesisRoute,
  candidate: SynthesisRoute,
  routes: readonly SynthesisRoute[] = [],
): Superposition {
  const a = index(base),
    b = index(candidate);
  const single = base === candidate;
  const nodes: Spot[] = [];
  const byBase = new Map<string, Spot>(),
    byCandidate = new Map<string, Spot>();
  const rows = new Map<number, Spot[]>();
  function insert(spot: Spot) {
    const group = rows.get(spot.rank) ?? [];
    group.push(spot);
    rows.set(spot.rank, group);
    nodes.push(spot);
    if (spot.base) byBase.set(spot.base.id, spot);
    if (spot.candidate) byCandidate.set(spot.candidate.id, spot);
  }
  for (const n of base.nodes) {
    const key = a.identities.get(n.id);
    const other = key && b.groups.get(key);
    const ambiguous = !!key && !!other && (a.groups.get(key)!.length !== 1 || other.length !== 1);
    const match = single ? n : other && !ambiguous ? other[0] : undefined;
    insert({
      uid: 'A:' + n.id,
      base: n,
      candidate: match,
      ambiguous: !single && ambiguous,
      lane: match ? 'shared' : 'base',
      rank: a.ranks.get(n.id)!,
      row: 0,
      count: 1,
    });
  }
  for (const n of candidate.nodes) {
    if (byCandidate.has(n.id)) continue;
    const key = b.identities.get(n.id);
    insert({
      uid: 'B:' + n.id,
      candidate: n,
      ambiguous: !!key && a.groups.has(key),
      lane: 'candidate',
      rank: b.ranks.get(n.id)!,
      row: 0,
      count: 1,
    });
  }

  const widths = new Map<number, number>();
  for (const n of base.nodes) {
    const rank = a.ranks.get(n.id)!;
    widths.set(rank, (widths.get(rank) ?? 0) + 1);
  }
  const reserve = new Map(widths);
  let depth = Math.max(a.depth, b.depth);
  if (nodes.length <= maxNodes) {
    for (const r of routes) {
      if (r === base || r.nodes.length > maxNodes) continue;
      const view = index(r);
      if (view.depth >= maxColumns) continue;
      const space = new Map(widths);
      for (const n of r.nodes) {
        const key = view.identities.get(n.id);
        if (key && a.groups.get(key)?.length === 1 && view.groups.get(key)?.length === 1) continue;
        const rank = view.ranks.get(n.id)!;
        space.set(rank, (space.get(rank) ?? 0) + 1);
      }
      if (Math.max(...space.values()) > maxRows) continue;
      depth = Math.max(depth, view.depth);
      for (const [rank, count] of space) reserve.set(rank, Math.max(reserve.get(rank) ?? 0, count));
    }
  }
  // Reserve room when no reference node is present at a depth only if it
  // has something to lock. New upstream branches can use the whole lane.
  for (const [rank, group] of rows) {
    const count = widths.has(rank) ? Math.max(reserve.get(rank) ?? 0, group.length) : group.length;
    group.forEach((spot, i) => {
      spot.row = i;
      spot.count = count;
    });
  }
  const dense =
    nodes.length > maxNodes ||
    depth >= maxColumns ||
    nodes.some((n) => n.count > maxRows) ||
    base.edges.length + candidate.edges.length > 65;
  const links: Link[] = [];
  if (!dense) {
    // An A→B connection is only common when the complete reactant multiset
    // and output match. Two distinct routes can share just one precursor.
    const edges = new Map<string, Link>();
    const pairs = new Map<string, Link>();
    for (const [side, route, lookup] of [
      ['base', base, byBase],
      ['candidate', candidate, byCandidate],
    ] as const) {
      const groups = new Map<string, string[]>();
      for (const reaction of route.reactions) {
        const group = JSON.stringify([
          reaction.inputs.map((id) => lookup.get(id)?.uid).sort(),
          reaction.prediction?.template ?? null,
        ]);
        for (const id of reaction.inputs) {
          const pair = JSON.stringify([id, reaction.output]);
          groups.set(pair, [...(groups.get(pair) ?? []), group]);
        }
      }
      for (const edge of route.edges) {
        const from = lookup.get(edge.source),
          to = lookup.get(edge.target);
        if (!from || !to) continue;
        const pair = JSON.stringify([from.uid, to.uid]);
        const steps = groups.get(JSON.stringify([edge.source, edge.target]));
        const key = JSON.stringify([pair, steps?.sort()]);
        const existing = edges.get(key);
        if (existing) {
          if (existing.lane !== side) existing.lane = 'shared';
          continue;
        }
        const other = pairs.get(pair);
        if (other) other.fork = true;
        const link = { from, to, lane: side, fork: !!other };
        links.push(link);
        edges.set(key, link);
        pairs.set(pair, link);
      }
    }
  }
  return { nodes, links, columns: depth + 1, single, dense };
}
export function laneAlpha(lane: Lane, mix: number) {
  return Math.max(0, Math.min(1, lane === 'base' ? 2 - 2 * mix : lane === 'candidate' ? 2 * mix : 1));
}
export function sourceFor(spot: Spot, mix: number, selected?: OverlayProps['selected']): Side {
  if (!spot.base) return 'candidate';
  if (!spot.candidate) return 'base';
  if (mix <= 0) return 'base';
  if (mix >= 1) return 'candidate';
  return selected && spot[selected.side]?.id === selected.id
    ? selected.side
    : mix < 0.5
      ? 'base'
      : 'candidate';
}

export function belongs(spot: Spot, selected: OverlayProps['selected']) {
  return !!selected && spot[selected.side]?.id === selected.id;
}

export function position(spot: Spot, columns: number, width: number, height: number) {
  const portrait = columns > 3 && width < 505;
  const along = portrait ? height : width,
    cross = portrait ? width : height;
  const longitudinal = ((spot.rank - (columns - 1) * 0.5) * along) / Math.max(2, columns);
  const spacing = cross / (spot.count + (portrait ? 0 : 0.12));
  const transverse = (spot.row - (spot.count - 1) * 0.5) * spacing;
  const scale = Math.min(along / columns, cross / spot.count);
  const size = Math.max(34, Math.min(170, scale * 0.62, cross / spot.count - (portrait ? 0 : 50)));
  // Z only depends on the reference coordinates, never the current color.
  const z = spot.rank === 0 ? 24 : Math.sin(spot.rank * 1.17 + spot.row * 2.4) * Math.min(57, size * 0.52);
  return {
    x: portrait ? transverse - Math.min(46, (cross / spot.count) * 0.31) : -longitudinal,
    y: portrait ? longitudinal : -transverse,
    z,
    size,
  };
}
