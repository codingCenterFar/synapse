import dagre from '@dagrejs/dagre';

export type LayoutDirection = 'LR' | 'TB';
export type GraphDensity = 'structure' | 'compact';
export interface LayoutInput {
  nodes: { id: string }[];
  edges: { source: string; target: string }[];
  direction: LayoutDirection;
  density: GraphDensity;
}
export interface LayoutOutput {
  positions: Record<string, { x: number; y: number }>;
  width: number;
  height: number;
  nodeWidth: number;
  nodeHeight: number;
  durationMs: number;
}
export function layoutGraph(input: LayoutInput): LayoutOutput {
  const started = performance.now();
  const nodeWidth = input.density === 'compact' ? 174 : 196;
  const nodeHeight = input.density === 'compact' ? 62 : 174;
  if (!input.nodes.length) return { positions: {}, width: 0, height: 0, nodeWidth, nodeHeight, durationMs: performance.now() - started };
  const graph = new dagre.graphlib.Graph();
  graph.setDefaultEdgeLabel(() => ({}));
  graph.setGraph({ rankdir: input.direction, ranksep: input.density === 'compact' ? 78 : 112, nodesep: input.density === 'compact' ? 25 : 34, marginx: 30, marginy: 30 });
  const ids = new Set(input.nodes.map((node) => node.id));
  if (ids.size !== input.nodes.length) throw new Error('路线包含重复节点标识。');
  input.nodes.forEach((node) => graph.setNode(node.id, { width: nodeWidth, height: nodeHeight }));
  input.edges.forEach((edge) => {
    if (!ids.has(edge.source) || !ids.has(edge.target)) throw new Error('路线包含无效的分子连接。');
    graph.setEdge(edge.source, edge.target);
  });
  if (!dagre.graphlib.alg.isAcyclic(graph)) throw new Error('路线包含循环，无法按合成先后关系布局。');
  dagre.layout(graph);
  const positions = Object.fromEntries(input.nodes.map((node) => {
    const p = graph.node(node.id);
    return [node.id, { x: p.x - nodeWidth / 2, y: p.y - nodeHeight / 2 }];
  }));
  const dimensions = graph.graph();
  return { positions, width: dimensions.width ?? 0, height: dimensions.height ?? 0, nodeWidth, nodeHeight, durationMs: performance.now() - started };
}
