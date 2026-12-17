import { OPERATIONS } from '../workflow/catalog';
import { REVIEW_PLATFORM_ID } from '../workflow/adapter';
import type { WorkflowNode } from '../workflow/types';

// Vacant platform containers are selectable models in the studio, never
// operations in the saved graph, the stock ledger, or the validation request.
export function labProjection(nodes: WorkflowNode[]) {
  const occupied = new Set(nodes.map((n) => n.parentId));
  const empty = nodes.filter(
    (n) => n.data.kind === 'platform' && n.data.platformId !== REVIEW_PLATFORM_ID && !occupied.has(n.id),
  );
  const stations = nodes.filter((n) => n.data.kind === 'operation');
  for (const platform of empty) {
    stations.push({
      ...platform,
      data: { ...platform.data, kind: 'operation', operationName: platform.data.operationName + ' · 空平台' },
    });
  }
  return { stations, emptyCount: empty.length };
}

export interface LabViewState {
  scene: boolean;
  split: boolean;
  node: string | null;
}
export function readLabView(id: string): LabViewState {
  const defaults = { scene: true, split: true, node: null };
  try {
    const saved = JSON.parse(localStorage.getItem('synapse.lab.view.' + id) ?? 'null');
    return {
      scene: saved?.scene !== false,
      split: saved?.split !== false,
      node: typeof saved?.node === 'string' ? saved.node : null,
    };
  } catch {
    return defaults;
  }
}

export function rememberLabView(id: string, state: LabViewState) {
  try {
    localStorage.setItem('synapse.lab.view.' + id, JSON.stringify(state));
  } catch {
    /* Optional UI preferences. */
  }
}

// Additions made in 3D have no screen coordinates on the graph. Reuse a
// matching group where possible, and place new groups clear of existing ones.
export function positionFromLab(nodes: WorkflowNode[], code: string) {
  const platformId = OPERATIONS.find((op) => op.code === code)?.platformId;
  const group = nodes.find((n) => n.data.kind === 'platform' && n.data.platformId === platformId);
  if (group) return { x: group.position.x + 20, y: group.position.y + 32 };
  const roots = nodes.filter((n) => !n.parentId);
  return { x: Math.max(80, ...roots.map((n) => n.position.x + (n.width ?? 165) + 84)), y: 140 };
}
