import type { SynthesisEdge, SynthesisNode, SynthesisRoute } from '../types';

export type FocusMode = 'all' | 'upstream' | 'downstream';
export type RouteSort = 'score' | 'steps' | 'availability' | 'complexity';
export type RouteFilter = 'all' | 'short' | 'branched';

// Result geometry is immutable, including the arrays shared by stress candidates.
const cachedAdjacency = new WeakMap<SynthesisEdge[], {
  upstream: Map<string, string[]>;
  downstream: Map<string, string[]>;
}>();
interface NodeIndex {
  byId: Map<string, SynthesisNode>;
  terms?: string[];
}
const cachedNodes = new WeakMap<SynthesisNode[], NodeIndex>();
const cachedRoutes = new WeakMap<SynthesisRoute[], {
  terms: Map<string, string>;
  sorted: Partial<Record<RouteSort, SynthesisRoute[]>>;
}>();

function addNeighbor(graph: Map<string, string[]>, id: string, next: string) {
  const neighbors = graph.get(id);
  if (neighbors) neighbors.push(next);
  else graph.set(id, [next]);
}

function topology(edges: SynthesisEdge[]) {
  const cached = cachedAdjacency.get(edges);
  if (cached) return cached;
  const upstream = new Map<string, string[]>();
  const downstream = new Map<string, string[]>();
  for (const { source, target } of edges) {
    addNeighbor(upstream, target, source);
    addNeighbor(downstream, source, target);
  }
  const index = { upstream, downstream };
  cachedAdjacency.set(edges, index);
  return index;
}

function nodeIndex(nodes: SynthesisNode[]): NodeIndex {
  const cached = cachedNodes.get(nodes);
  if (cached) return cached;
  const index = { byId: new Map(nodes.map((node) => [node.id, node])) };
  cachedNodes.set(nodes, index);
  return index;
}

function walk(graph: Map<string, string[]>, seeds: string[], stops = new Set<string>()) {
  const visited = new Set<string>();
  const queue = [...seeds];
  while (queue.length) {
    const id = queue.pop()!;
    if (visited.has(id)) continue;
    visited.add(id);
    if (!stops.has(id)) {
      for (const next of graph.get(id) ?? []) queue.push(next);
    }
  }
  return visited;
}

export function getRouteNode(route: SynthesisRoute, nodeId: string | null) {
  return nodeId === null ? undefined : nodeIndex(route.nodes).byId.get(nodeId);
}

export function hasUpstreamNodes(route: SynthesisRoute, nodeId: string) {
  return topology(route.edges).upstream.has(nodeId);
}

export function getRelatedNodeIds(route: SynthesisRoute, nodeId: string, direction: 'upstream' | 'downstream') {
  return getRouteNode(route, nodeId) ? walk(topology(route.edges)[direction], [nodeId]) : new Set<string>();
}

export function projectRouteGraph(route: SynthesisRoute, options: {
  focusId?: string | null;
  focus: FocusMode;
  collapsed: Set<string>;
}) {
  const focused = options.focus !== 'all' && options.focusId
    ? getRelatedNodeIds(route, options.focusId, options.focus) : null;
  const nodes = focused ? route.nodes.filter((node) => focused.has(node.id)) : route.nodes;
  const edges = focused ? route.edges.filter((edge) => focused.has(edge.source) && focused.has(edge.target)) : route.edges;
  const collapsedCounts: Record<string, number> = Object.create(null);
  if (!options.collapsed.size) return { nodes, edges, collapsedCounts, hiddenNodeCount: route.nodes.length - nodes.length };

  const { upstream, downstream } = topology(edges);
  const sinks = nodes.filter(({ id }) => !downstream.has(id)).map(({ id }) => id);
  // A shared ancestor stays visible if any uncollapsed branch still reaches it.
  const visible = walk(upstream, sinks, options.collapsed);
  for (const id of options.collapsed) {
    if (!visible.has(id)) continue;
    let hidden = 0;
    for (const ancestor of walk(upstream, [id])) {
      if (!visible.has(ancestor)) hidden++;
    }
    collapsedCounts[id] = hidden;
  }
  return {
    nodes: nodes.filter((node) => visible.has(node.id)),
    edges: edges.filter((edge) => visible.has(edge.source) && visible.has(edge.target) && !options.collapsed.has(edge.target)),
    hiddenNodeCount: route.nodes.length - visible.size,
    collapsedCounts,
  };
}

export function searchNodes(nodes: SynthesisNode[], query: string, limit = 20) {
  const needle = query.trim().toLocaleLowerCase();
  const max = Math.max(0, Math.floor(limit) || 0);
  if (!needle || !max) return [];
  const index = nodeIndex(nodes);
  const terms = index.terms ??= nodes.map((node) => `${node.name} ${node.id} ${node.smiles}`.toLocaleLowerCase());
  const results: SynthesisNode[] = [];
  for (let i = 0; i < terms.length && results.length < max; i++) {
    if (terms[i].includes(needle)) results.push(nodes[i]);
  }
  return results;
}

const branchedByEdges = new WeakMap<SynthesisEdge[], boolean>();
export function isBranchedRoute(route: SynthesisRoute) {
  const cached = branchedByEdges.get(route.edges);
  if (cached !== undefined) return cached;
  const seen = new Set<string>();
  const branched = route.edges.some(({ target }) => {
    if (seen.has(target)) return true;
    seen.add(target);
    return false;
  });
  branchedByEdges.set(route.edges, branched);
  return branched;
}

const compareBy: Record<RouteSort, (a: SynthesisRoute, b: SynthesisRoute) => number> = {
  steps: (a, b) => a.steps - b.steps || b.score - a.score,
  availability: (a, b) => b.availability - a.availability || b.score - a.score,
  complexity: (a, b) => b.nodes.length - a.nodes.length,
  score: (a, b) => b.score - a.score,
};

export function queryRoutes(routes: SynthesisRoute[], options: {
  query: string;
  sort: RouteSort;
  filter: RouteFilter;
  page: number;
  pageSize: number;
}) {
  let index = cachedRoutes.get(routes);
  if (!index) {
    index = {
      terms: new Map(routes.map((route) => [route.id, `${route.name} ${route.description} ${route.id}`.toLocaleLowerCase()])),
      sorted: {},
    };
    cachedRoutes.set(routes, index);
  }
  const sorted = index.sorted[options.sort] ??= [...routes].sort(compareBy[options.sort]);
  const query = options.query.trim().toLocaleLowerCase();
  const filtered = query || options.filter !== 'all' ? sorted.filter((route) => {
    if (query && !index.terms.get(route.id)?.includes(query)) return false;
    if (options.filter === 'short') return route.steps <= 3;
    return options.filter !== 'branched' || isBranchedRoute(route);
  }) : sorted;
  const pageSize = Math.max(1, Math.floor(options.pageSize) || 1);
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const page = Math.min(pages, Math.max(1, Math.floor(options.page) || 1));
  return { items: filtered.slice((page - 1) * pageSize, page * pageSize), total: filtered.length, pages, page };
}

export function previewOnPage(items: SynthesisRoute[], id: string | null) {
  return items.find((route) => route.id === id) ?? items[0] ?? null;
}
