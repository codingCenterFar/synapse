import type { WorkflowDocument, WorkflowNode } from '../workflow/types';

const PADDING = 40;
const PLATFORM_GAP = 72;
const BOUNDARY_WIDTH = 160;
const BOUNDARY_PITCH = 200;

export function arrangeWorkflow(
  { nodes, edges }: Pick<WorkflowDocument, 'nodes' | 'edges'>,
  canvasWidth: number,
): Record<string, { x: number; y: number }> | null {
  const execution = nodes.filter(({ data }) => data.kind !== 'platform');
  const outgoing = new Map(execution.map(({ id }) => [id, [] as string[]]));
  const degree = new Map(execution.map(({ id }) => [id, 0]));
  for (const { source, target } of edges) {
    if (!outgoing.has(source) || !degree.has(target)) continue;
    outgoing.get(source)!.push(target);
    degree.set(target, degree.get(target)! + 1);
  }
  const ordered = execution.filter(({ id }) => degree.get(id) === 0).map(({ id }) => id);
  for (let index = 0; index < ordered.length; index++) {
    for (const target of outgoing.get(ordered[index])!) {
      const remaining = degree.get(target)! - 1;
      degree.set(target, remaining);
      if (remaining === 0) ordered.push(target);
    }
  }
  if (ordered.length !== execution.length) return null;

  const rank = new Map(ordered.map((id, index) => [id, index]));
  const children = new Map<string, WorkflowNode[]>();
  for (const node of nodes) {
    if (!node.parentId) continue;
    const group = children.get(node.parentId) ?? [];
    group.push(node);
    children.set(node.parentId, group);
  }
  const position = (id: string) => rank.get(id) ?? Infinity;
  const groups = nodes.filter(({ data }) => data.kind === 'platform').map((node) => {
    const operations = (children.get(node.id) ?? []).sort((a, b) => position(a.id) - position(b.id));
    return { node, operations, earliest: position(operations[0]?.id ?? '') };
  }).sort((a, b) => a.earliest === b.earliest ? 0 : a.earliest - b.earliest);
  const widthOf = (node: WorkflowNode) => node.width ?? 320;
  const rows: typeof groups[] = [];
  for (let index = 0; index < groups.length;) {
    const left = groups[index++];
    const right = groups[index];
    // Pair adjacent groups on a wide canvas only when the resulting fit remains legible.
    if (canvasWidth >= 520 && right && widthOf(left.node) + widthOf(right.node) + PLATFORM_GAP <= canvasWidth * 1.45) {
      rows.push([left, right]);
      index++;
    } else rows.push([left]);
  }
  const rowWidths = rows.map((row) => row.reduce((width, { node }) => width + widthOf(node), 0) + (row.length - 1) * PLATFORM_GAP);
  const starts = execution.filter(({ data }) => data.kind === 'start');
  const ends = execution.filter(({ data }) => data.kind === 'end');
  const boundaryWidth = (count: number) => count ? (count - 1) * BOUNDARY_PITCH + BOUNDARY_WIDTH : 0;
  const layoutWidth = Math.max(...rowWidths, boundaryWidth(starts.length), boundaryWidth(ends.length));
  const positions: Record<string, { x: number; y: number }> = Object.create(null);
  let y = PADDING;

  function placeBoundaries(boundaries: WorkflowNode[]) {
    const startX = PADDING + (layoutWidth - boundaryWidth(boundaries.length)) / 2;
    boundaries.forEach(({ id }, index) => { positions[id] = { x: startX + index * BOUNDARY_PITCH, y }; });
    if (boundaries.length) y += 112;
  }

  placeBoundaries(starts);
  rows.forEach((row, index) => {
    let x = PADDING + (layoutWidth - rowWidths[index]) / 2;
    for (const { node, operations } of row) {
      positions[node.id] = { x, y };
      operations.forEach(({ id }, operationIndex) => { positions[id] = { x: 36, y: 70 + operationIndex * 160 }; });
      x += widthOf(node) + PLATFORM_GAP;
    }
    y += Math.max(...row.map(({ node }) => node.height ?? 260)) + PLATFORM_GAP;
  });
  placeBoundaries(ends);
  return positions;
}
