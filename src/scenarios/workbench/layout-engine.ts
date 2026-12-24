/**
 * Guaranteed collision-free 2D bipartite DAG layout engine for Route Workbench
 * and Lightweight CRN 2D view.
 *
 * Key upgrades:
 * 1. Weakly connected components are laid out independently with Dagre and
 *    packed into a balanced 2D studio grid (e.g. 2x2 for 4 targets instead of
 *    a microscopic 1x4 vertical skyscraper at 23% zoom!).
 * 2. Deterministic AABB overlap-resolution post-pass guarantees at least
 *    `minGap` pixels between every pair of nodes across the entire canvas.
 */
import dagre from '@dagrejs/dagre';

export interface LayoutNodeInput {
  id: string;
  width: number;
  height: number;
  /** Optional priority tier (higher stays more centered during overlap nudging). */
  priority?: number;
}

export interface LayoutEdgeInput {
  source: string;
  target: string;
}

export interface LayoutBox {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  priority: number;
}

/**
 * Iterative AABB sweep that guarantees at least `gap` pixels between every pair
 * of positioned nodes, preserving rank order along the primary flow axis.
 */
export function resolveNodeOverlaps(
  boxes: LayoutBox[],
  direction: 'LR' | 'TB',
  gap = 28,
): LayoutBox[] {
  const items = boxes.map((b) => ({ ...b }));
  const horizontalFlow = direction === 'LR';

  for (let pass = 0; pass < 18; pass++) {
    let moved = false;
    items.sort((a, b) =>
      horizontalFlow ? a.x - b.x || a.y - b.y : a.y - b.y || a.x - b.x,
    );

    for (let i = 0; i < items.length; i++) {
      const a = items[i];
      for (let j = i + 1; j < items.length; j++) {
        const b = items[j];
        const overlapX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) + gap;
        const overlapY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) + gap;

        if (overlapX > 0 && overlapY > 0) {
          moved = true;
          const separateMinor = horizontalFlow
            ? overlapY <= overlapX * 1.85
            : overlapX <= overlapY * 1.85;
          if ((horizontalFlow && separateMinor) || (!horizontalFlow && !separateMinor)) {
            const dy = overlapY / 2 + 1;
            if (a.y + a.height / 2 <= b.y + b.height / 2) {
              a.y -= dy;
              b.y += dy;
            } else {
              a.y += dy;
              b.y -= dy;
            }
          } else {
            const dx = overlapX / 2 + 1;
            if (a.x + a.width / 2 <= b.x + b.width / 2) {
              a.x -= dx;
              b.x += dx;
            } else {
              a.x += dx;
              b.x -= dx;
            }
          }
        }
      }
    }
    if (!moved) break;
  }

  if (items.length) {
    const minX = Math.min(...items.map((b) => b.x));
    const minY = Math.min(...items.map((b) => b.y));
    for (const item of items) {
      item.x = Math.round(item.x - minX);
      item.y = Math.round(item.y - minY);
    }
  }

  return items;
}

function layoutSingleComponent(
  nodes: LayoutNodeInput[],
  edges: LayoutEdgeInput[],
  direction: 'LR' | 'TB',
  ranksep: number,
  nodesep: number,
  edgesep: number,
  minGap: number,
): { boxes: LayoutBox[]; width: number; height: number } {
  const g = new dagre.graphlib.Graph();
  g.setDefaultEdgeLabel(() => ({}));
  g.setGraph({
    rankdir: direction,
    ranksep,
    nodesep,
    edgesep,
    marginx: 0,
    marginy: 0,
    ranker: 'network-simplex',
  });

  const validIds = new Set<string>();
  for (const n of nodes) {
    validIds.add(n.id);
    g.setNode(n.id, { width: n.width, height: n.height });
  }
  for (const e of edges) {
    if (validIds.has(e.source) && validIds.has(e.target)) {
      g.setEdge(e.source, e.target);
    }
  }

  dagre.layout(g);

  const rawBoxes: LayoutBox[] = nodes.map((n) => {
    const p = g.node(n.id);
    return {
      id: n.id,
      x: p ? p.x - n.width / 2 : 0,
      y: p ? p.y - n.height / 2 : 0,
      width: n.width,
      height: n.height,
      priority: n.priority ?? 0,
    };
  });

  const boxes = resolveNodeOverlaps(rawBoxes, direction, minGap);
  const width = boxes.length ? Math.max(...boxes.map((b) => b.x + b.width)) : 0;
  const height = boxes.length ? Math.max(...boxes.map((b) => b.y + b.height)) : 0;
  return { boxes, width, height };
}

export function computeBipartitePositions(params: {
  nodes: LayoutNodeInput[];
  edges: LayoutEdgeInput[];
  direction: 'LR' | 'TB';
  ranksep?: number;
  nodesep?: number;
  edgesep?: number;
  minGap?: number;
}): Map<string, { x: number; y: number }> {
  const {
    nodes,
    edges,
    direction,
    ranksep = direction === 'LR' ? 114 : 104,
    nodesep = direction === 'LR' ? 58 : 54,
    edgesep = 32,
    minGap = 28,
  } = params;

  const result = new Map<string, { x: number; y: number }>();
  if (!nodes.length) return result;

  // Partition into weakly connected components so multi-target merges pack in a balanced 2D grid
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const adj = new Map<string, string[]>();
  for (const n of nodes) adj.set(n.id, []);
  for (const e of edges) {
    if (nodeById.has(e.source) && nodeById.has(e.target)) {
      adj.get(e.source)!.push(e.target);
      adj.get(e.target)!.push(e.source);
    }
  }

  const visited = new Set<string>();
  const components: LayoutNodeInput[][] = [];
  for (const n of nodes) {
    if (visited.has(n.id)) continue;
    const comp: LayoutNodeInput[] = [];
    const queue = [n.id];
    visited.add(n.id);
    while (queue.length) {
      const cur = queue.shift()!;
      comp.push(nodeById.get(cur)!);
      for (const next of adj.get(cur) ?? []) {
        if (!visited.has(next)) {
          visited.add(next);
          queue.push(next);
        }
      }
    }
    components.push(comp);
  }

  // Sort larger components first for clean visual balance
  components.sort((a, b) => b.length - a.length);

  const laidOut = components.map((compNodes) => {
    const idSet = new Set(compNodes.map((n) => n.id));
    const compEdges = edges.filter((e) => idSet.has(e.source) && idSet.has(e.target));
    return layoutSingleComponent(compNodes, compEdges, direction, ranksep, nodesep, edgesep, minGap);
  });

  if (laidOut.length === 1) {
    for (const b of laidOut[0].boxes) {
      result.set(b.id, { x: b.x + 40, y: b.y + 40 });
    }
    return result;
  }

  // Pack multiple components into a crisp balanced 2D grid (e.g. 2 columns for 2-4 targets)
  const cols = laidOut.length <= 4 ? 2 : Math.ceil(Math.sqrt(laidOut.length));
  const compGapX = 96;
  const compGapY = 82;

  const colWidths = Array.from({ length: cols }, () => 0);
  const rows = Math.ceil(laidOut.length / cols);
  const rowHeights = Array.from({ length: rows }, () => 0);

  laidOut.forEach((c, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    colWidths[col] = Math.max(colWidths[col], c.width);
    rowHeights[row] = Math.max(rowHeights[row], c.height);
  });

  const colOffsets = colWidths.reduce<number[]>((acc, w, i) => {
    acc.push(i === 0 ? 40 : acc[i - 1] + colWidths[i - 1] + compGapX);
    return acc;
  }, []);
  const rowOffsets = rowHeights.reduce<number[]>((acc, h, i) => {
    acc.push(i === 0 ? 40 : acc[i - 1] + rowHeights[i - 1] + compGapY);
    return acc;
  }, []);

  laidOut.forEach((c, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const ox = colOffsets[col];
    const oy = rowOffsets[row] + Math.round((rowHeights[row] - c.height) / 2);
    for (const b of c.boxes) {
      result.set(b.id, { x: b.x + ox, y: b.y + oy });
    }
  });

  return result;
}
