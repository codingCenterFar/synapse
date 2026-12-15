import { moleculeIdentity } from '../lib/chemistry';
import type { SynthesisNode, SynthesisRoute } from '../types';

export interface RouteAlignment {
  // Only positions come from the reference graph. Never copy a node or a reaction.
  reference: SynthesisRoute;
  positions: Map<string, string>;
  shared: number;
}

/** Hold shared molecules in place when a candidate extends another upstream.
 * Reject ambiguous structures, alternative edges and large graphs.
 */
export function alignCandidates(route: SynthesisRoute, other: SynthesisRoute): RouteAlignment | undefined {
  const [base, extension] = route.nodes.length < other.nodes.length ? [route, other] : [other, route];
  if (extension.nodes.length > 12 || base.nodes.length === extension.nodes.length) return;
  const byStructure = new Map(extension.nodes.map((n) => [moleculeIdentity(n.smiles), n.id]));
  if (byStructure.size !== extension.nodes.length) return;
  const mapping = new Map<string, string>();
  for (const node of base.nodes) {
    const match = byStructure.get(moleculeIdentity(node.smiles));
    if (!match) return;
    mapping.set(node.id, match);
  }
  if (new Set(mapping.values()).size !== mapping.size) return;
  if (
    !base.edges.every((e) =>
      extension.edges.some((t) => t.source === mapping.get(e.source) && t.target === mapping.get(e.target)),
    )
  )
    return;
  return {
    reference: extension,
    positions: route === base ? mapping : new Map(extension.nodes.map((n) => [n.id, n.id])),
    shared: mapping.size,
  };
}

// Repeated structures can play several roles. Only claim a role change with a
// unique match on each side. Neither display names nor route-local IDs match atoms.
export function compareStructures(a: SynthesisRoute, b: SynthesisRoute) {
  const cache = new Map<string, string>();
  function index(route: SynthesisRoute) {
    const map = new Map<string, SynthesisNode[]>();
    for (const node of route.nodes) {
      const id = cache.get(node.smiles) ?? moleculeIdentity(node.smiles);
      cache.set(node.smiles, id);
      const group = map.get(id) ?? [];
      group.push(node);
      map.set(id, group);
    }
    return map;
  }
  const left = index(a),
    right = index(b);
  const shared = [...left.keys()].filter((id) => right.has(id));
  const changes: { before: SynthesisNode; after: SynthesisNode }[] = [];
  let ambiguous = 0;
  for (const id of shared) {
    const first = left.get(id)!,
      second = right.get(id)!;
    if (first.length !== 1 || second.length !== 1) {
      ambiguous++;
      continue;
    }
    if (first[0].kind !== second[0].kind) changes.push({ before: first[0], after: second[0] });
  }
  return {
    shared: shared.length,
    leftOnly: left.size - shared.length,
    rightOnly: right.size - shared.length,
    changes,
    ambiguous,
  };
}
