import type { Target } from '../engine';
import { emptyCondition, safeMoleculeIdentity } from './adapter';
import { normalizeGraph } from './surgery';
import type { MoleculeNode, ReactionNode, WorkbenchGraph } from './types';

export interface CrnRouteRef {
  targetId: string;
  targetName: string;
  routeId: string;
  routeName: string;
  isPrimary: boolean;
}

export interface CrnMolecule {
  id: string;
  identity: string;
  name: string;
  smiles: string;
  isTarget: boolean;
  targetIds: string[];
  routeCount: number;
  inDegree: number;
  outDegree: number;
  degree: number;
  isHub: boolean;
  referenceStock?: boolean;
}

export interface CrnReaction {
  id: string;
  signature: string;
  name: string;
  description: string;
  inputIds: string[];
  outputId: string;
  targetIds: string[];
  routeRefs: CrnRouteRef[];
}

export interface CrnGraph {
  molecules: Record<string, CrnMolecule>;
  reactions: Record<string, CrnReaction>;
  targetMolIds: Record<string, string>; // target.id -> CrnMolecule.id
  primaryReactionIds: Record<string, string[]>; // target.id -> reaction IDs of its 1st route
}

export interface CrnVisibleProjection {
  moleculeIds: Set<string>;
  reactionIds: Set<string>;
  hiddenNeighborCount: Record<string, number>;
}

export interface PlanBResult {
  targetId: string;
  failedReactionId: string;
  affectedRouteIds: string[];
  hasPlanB: boolean;
  escapeHubId: string | null;
  escapeReactionIds: string[];
  escapeMoleculeIds: string[];
  planBRouteName: string | null;
}

/**
 * F4.1 & F4.2: Merge all candidate routes of 1–4 targets into a deduplicated
 * bipartite Chemical Reaction Network (CRN) and identify high-degree Hub intermediates.
 */
export function buildCrn(targets: Target[]): CrnGraph {
  const molByIdentity = new Map<string, CrnMolecule>();
  const molRoutes = new Map<string, Set<string>>();
  const rxnBySig = new Map<string, CrnReaction>();
  const targetMolIds: Record<string, string> = {};
  const primaryReactionIds: Record<string, string[]> = {};
  let molCounter = 0;
  let rxnCounter = 0;

  for (const target of targets.slice(0, 4)) {
    const targetIdentity = safeMoleculeIdentity(target.smiles);
    primaryReactionIds[target.id] = [];

    target.routes.forEach((route, routeIndex) => {
      const isPrimary = routeIndex === 0;
      const routeKey = `${target.id}::${route.id}`;
      const localToCrn = new Map<string, string>();

      for (const node of route.nodes) {
        const identity = safeMoleculeIdentity(node.smiles);
        let mol = molByIdentity.get(identity);
        if (!mol) {
          molCounter++;
          const id = `crn-m${molCounter}`;
          mol = {
            id,
            identity,
            name: node.name || node.smiles,
            smiles: node.smiles,
            isTarget: node.kind === 'target' || identity === targetIdentity,
            targetIds: [],
            routeCount: 0,
            inDegree: 0,
            outDegree: 0,
            degree: 0,
            isHub: false,
            ...(typeof node.referenceStock === 'boolean' && { referenceStock: node.referenceStock }),
          };
          molByIdentity.set(identity, mol);
          molRoutes.set(id, new Set());
        } else {
          if (node.kind === 'target' || identity === targetIdentity) {
            mol.isTarget = true;
            if (node.name) mol.name = node.name;
          }
          if (node.referenceStock) mol.referenceStock = true;
        }
        if (!mol.targetIds.includes(target.id)) mol.targetIds.push(target.id);
        molRoutes.get(mol.id)!.add(routeKey);
        localToCrn.set(node.id, mol.id);
        if (node.kind === 'target' || identity === targetIdentity) {
          targetMolIds[target.id] = mol.id;
        }
      }

      const routeReactions =
        route.reactions.length > 0
          ? route.reactions.map((r) => ({
              name: r.name || '合成转化',
              description: r.description || '',
              inputs: r.inputs,
              output: r.output,
            }))
          : (() => {
              const grouped = new Map<string, { inputs: string[]; name: string }>();
              for (const edge of route.edges) {
                const cur = grouped.get(edge.target) ?? { inputs: [], name: edge.label || '合成转化' };
                if (!cur.inputs.includes(edge.source)) cur.inputs.push(edge.source);
                grouped.set(edge.target, cur);
              }
              return [...grouped.entries()].map(([output, entry]) => ({
                name: entry.name,
                description: entry.name,
                inputs: entry.inputs,
                output,
              }));
            })();

      for (const r of routeReactions) {
        const outputId = localToCrn.get(r.output);
        const inputIds = [...new Set(r.inputs.map((id) => localToCrn.get(id)).filter((x): x is string => Boolean(x)))];
        if (!outputId || !inputIds.length) continue;

        const outMol = [...molByIdentity.values()].find((m) => m.id === outputId)!;
        const inputIdentities = inputIds
          .map((id) => [...molByIdentity.values()].find((m) => m.id === id)!.identity)
          .sort();
        const signature = `${inputIdentities.join('+')}=>${outMol.identity}`;

        let crnRxn = rxnBySig.get(signature);
        if (!crnRxn) {
          rxnCounter++;
          crnRxn = {
            id: `crn-r${rxnCounter}`,
            signature,
            name: r.name,
            description: r.description,
            inputIds,
            outputId,
            targetIds: [],
            routeRefs: [],
          };
          rxnBySig.set(signature, crnRxn);
        }
        if (!crnRxn.targetIds.includes(target.id)) crnRxn.targetIds.push(target.id);
        if (!crnRxn.routeRefs.some((ref) => ref.targetId === target.id && ref.routeId === route.id)) {
          crnRxn.routeRefs.push({
            targetId: target.id,
            targetName: target.name,
            routeId: route.id,
            routeName: route.name,
            isPrimary,
          });
        }
        if (isPrimary && !primaryReactionIds[target.id].includes(crnRxn.id)) {
          primaryReactionIds[target.id].push(crnRxn.id);
        }
      }
    });
  }

  const molecules: Record<string, CrnMolecule> = {};
  const reactions: Record<string, CrnReaction> = {};
  for (const m of molByIdentity.values()) molecules[m.id] = m;
  for (const r of rxnBySig.values()) {
    reactions[r.id] = r;
    molecules[r.outputId].inDegree++;
    for (const inp of r.inputIds) {
      molecules[inp].outDegree++;
    }
  }

  for (const m of Object.values(molecules)) {
    m.routeCount = molRoutes.get(m.id)?.size ?? 0;
    m.degree = m.inDegree + m.outDegree;
    // Hub intermediate/precursor: must be an actual topological junction (bipartite degree >= 2)
    // shared across multiple targets, multiple distinct pathways, or >= 3 reaction incidences.
    m.isHub =
      !m.isTarget &&
      m.degree >= 2 &&
      (m.targetIds.length >= 2 || m.degree >= 3 || m.routeCount >= 2);
  }

  return { molecules, reactions, targetMolIds, primaryReactionIds };
}

/**
 * F4.4: Progressive expansion (anti-hairball). Shows primary backbone reactions by default
 * and reveals 1-hop alternate reactions around molecules in `expandedMoleculeIds`.
 */
export function projectCrnVisible(
  crn: CrnGraph,
  options: {
    scopeTargetId?: string | 'all';
    expandedMoleculeIds: Set<string>;
    showAll?: boolean;
    extraReactionIds?: Set<string>;
  },
): CrnVisibleProjection {
  const { scopeTargetId = 'all', expandedMoleculeIds, showAll = false, extraReactionIds } = options;
  const scopedReactions = Object.values(crn.reactions).filter(
    (r) => scopeTargetId === 'all' || r.targetIds.includes(scopeTargetId),
  );

  const visibleReactions = new Set<string>();
  if (showAll) {
    for (const r of scopedReactions) visibleReactions.add(r.id);
  } else {
    // 1. Backbone: primary route reactions for active target(s)
    const targetIds =
      scopeTargetId === 'all' ? Object.keys(crn.primaryReactionIds) : [scopeTargetId];
    for (const tid of targetIds) {
      for (const rid of crn.primaryReactionIds[tid] ?? []) {
        visibleReactions.add(rid);
      }
    }
    // 2. Always include Plan-B / highlighted reactions if active
    if (extraReactionIds) {
      for (const rid of extraReactionIds) visibleReactions.add(rid);
    }
    // 3. 1-hop progressive expansion around user-expanded molecule nodes
    for (const r of scopedReactions) {
      if (
        expandedMoleculeIds.has(r.outputId) ||
        r.inputIds.some((id) => expandedMoleculeIds.has(id))
      ) {
        visibleReactions.add(r.id);
      }
    }
  }

  const visibleMolecules = new Set<string>();
  for (const rid of visibleReactions) {
    const r = crn.reactions[rid];
    if (!r) continue;
    visibleMolecules.add(r.outputId);
    for (const inp of r.inputIds) visibleMolecules.add(inp);
  }
  if (scopeTargetId !== 'all' && crn.targetMolIds[scopeTargetId]) {
    visibleMolecules.add(crn.targetMolIds[scopeTargetId]);
  }

  // Count hidden incident reactions per visible molecule for "+N" expansion badge
  const hiddenNeighborCount: Record<string, number> = {};
  for (const mid of visibleMolecules) hiddenNeighborCount[mid] = 0;
  for (const r of scopedReactions) {
    if (visibleReactions.has(r.id)) continue;
    if (visibleMolecules.has(r.outputId)) hiddenNeighborCount[r.outputId]++;
    for (const inp of r.inputIds) {
      if (visibleMolecules.has(inp)) hiddenNeighborCount[inp]++;
    }
  }

  return {
    moleculeIds: visibleMolecules,
    reactionIds: visibleReactions,
    hiddenNeighborCount,
  };
}

/**
 * F4.3: Failure Simulation & Plan-B Escape.
 * Assumes `failedReactionId` fails, identifies impacted candidate routes for `targetId`,
 * and finds a surviving Plan-B route plus the nearest upstream Hub / shared divergence node.
 */
export function simulateFailurePlanB(
  crn: CrnGraph,
  targetId: string,
  failedReactionId: string,
): PlanBResult {
  const failed = crn.reactions[failedReactionId];
  if (!failed) {
    return {
      targetId,
      failedReactionId,
      affectedRouteIds: [],
      hasPlanB: false,
      escapeHubId: null,
      escapeReactionIds: [],
      escapeMoleculeIds: [],
      planBRouteName: null,
    };
  }

  const affectedRouteIds = failed.routeRefs
    .filter((ref) => ref.targetId === targetId)
    .map((ref) => ref.routeId);
  const affectedSet = new Set(affectedRouteIds);

  // Group all reactions belonging to each candidate route of `targetId`
  const routesMap = new Map<string, { routeName: string; reactionIds: string[] }>();
  for (const r of Object.values(crn.reactions)) {
    for (const ref of r.routeRefs) {
      if (ref.targetId !== targetId) continue;
      const cur = routesMap.get(ref.routeId) ?? { routeName: ref.routeName, reactionIds: [] };
      cur.reactionIds.push(r.id);
      routesMap.set(ref.routeId, cur);
    }
  }

  // Collect molecules belonging to affected routes to find the closest upstream shared Hub
  const failedMols = new Set<string>([failed.outputId, ...failed.inputIds]);
  for (const [routeId, entry] of routesMap) {
    if (!affectedSet.has(routeId)) continue;
    for (const rid of entry.reactionIds) {
      const rxn = crn.reactions[rid];
      if (!rxn) continue;
      failedMols.add(rxn.outputId);
      for (const inp of rxn.inputIds) failedMols.add(inp);
    }
  }

  // Find surviving routes that do NOT use failedReactionId
  const targetMolId = crn.targetMolIds[targetId];
  const surviving = [...routesMap.entries()]
    .filter(([routeId, entry]) => !affectedSet.has(routeId) && !entry.reactionIds.includes(failedReactionId))
    .map(([routeId, entry]) => {
      const molSet = new Set<string>();
      for (const rid of entry.reactionIds) {
        const rxn = crn.reactions[rid];
        if (!rxn) continue;
        molSet.add(rxn.outputId);
        for (const inp of rxn.inputIds) molSet.add(inp);
      }
      // Prefer a Plan-B that shares an intermediate/precursor hub with the failed route, then shorter step count
      const sharedNonTarget = [...molSet].filter(
        (mid) => mid !== targetMolId && failedMols.has(mid),
      );
      const hubCandidates = sharedNonTarget.sort((a, b) => {
        const ma = crn.molecules[a];
        const mb = crn.molecules[b];
        return (
          Number(Boolean(mb?.isHub)) - Number(Boolean(ma?.isHub)) ||
          (mb?.degree ?? 0) - (ma?.degree ?? 0)
        );
      });
      return {
        routeId,
        routeName: entry.routeName,
        reactionIds: entry.reactionIds,
        moleculeIds: [...molSet],
        escapeHubId: hubCandidates[0] ?? targetMolId ?? null,
        sharedHubCount: hubCandidates.length,
      };
    })
    .sort((a, b) => b.sharedHubCount - a.sharedHubCount || a.reactionIds.length - b.reactionIds.length);

  const best = surviving[0];
  if (!best) {
    return {
      targetId,
      failedReactionId,
      affectedRouteIds,
      hasPlanB: false,
      escapeHubId: null,
      escapeReactionIds: [],
      escapeMoleculeIds: [],
      planBRouteName: null,
    };
  }

  return {
    targetId,
    failedReactionId,
    affectedRouteIds,
    hasPlanB: true,
    escapeHubId: best.escapeHubId,
    escapeReactionIds: best.reactionIds,
    escapeMoleculeIds: best.moleculeIds,
    planBRouteName: best.routeName,
  };
}

/**
 * F4.4: Extract a chosen set of CRN reactions (e.g., Plan-B escape branch or user-picked
 * pathway) into a clean, standalone editable WorkbenchGraph for `targetId`.
 */
export function extractCrnPathToGraph(
  crn: CrnGraph,
  targetId: string,
  reactionIds: string[],
): WorkbenchGraph {
  const targetMolId = crn.targetMolIds[targetId];
  if (!targetMolId || !crn.molecules[targetMolId]) {
    throw new Error('未在反应网络中找到目标分子。');
  }
  const pickedSet = new Set(reactionIds.filter((id) => Boolean(crn.reactions[id])));
  if (!pickedSet.size) {
    throw new Error('请至少选择一条反应路径后再提取为独立分支。');
  }

  // Walk backwards from targetMolId using picked reactions (avoiding multiple conflicting producers per molecule)
  const chosenRxns = new Map<string, CrnReaction>();
  const chosenMols = new Set<string>([targetMolId]);
  const queue = [targetMolId];
  const visited = new Set<string>([targetMolId]);

  while (queue.length) {
    const cur = queue.shift()!;
    const producer = [...pickedSet]
      .map((id) => crn.reactions[id])
      .find((r) => r && r.outputId === cur);
    if (!producer) continue;
    chosenRxns.set(producer.id, producer);
    for (const inp of producer.inputIds) {
      chosenMols.add(inp);
      if (!visited.has(inp)) {
        visited.add(inp);
        queue.push(inp);
      }
    }
  }

  if (!chosenRxns.size) {
    throw new Error('所选反应未连接到当前目标分子，请包含通向目标分子的步骤。');
  }

  const molecules: Record<string, MoleculeNode> = {};
  for (const mid of chosenMols) {
    const m = crn.molecules[mid];
    if (!m) continue;
    molecules[mid] = {
      id: m.id,
      name: m.name,
      smiles: m.smiles,
      identity: m.identity,
      role: mid === targetMolId ? 'target' : 'intermediate',
      ...(typeof m.referenceStock === 'boolean' && { referenceStock: m.referenceStock }),
    };
  }

  const reactions: Record<string, ReactionNode> = {};
  for (const r of chosenRxns.values()) {
    reactions[r.id] = {
      id: r.id,
      name: r.name,
      description: r.description || '从轻量反应网络（CRN）提取的分支路径',
      inputIds: [...r.inputIds],
      outputId: r.outputId,
      status: 'valid',
      estimatedSteps: 1,
      conditions: emptyCondition(),
      conditionHistory: [],
    };
  }

  return normalizeGraph({
    targetId: targetMolId,
    molecules,
    reactions,
    brokenLinks: {},
  });
}
