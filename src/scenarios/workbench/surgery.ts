import { moleculeIdentity } from '../../lib/chemistry';
import type { Target } from '../engine';
import {
  conditionDiffEntries,
  emptyCondition,
  fromSynthesisRoute,
  safeMoleculeIdentity,
} from './adapter';
import type {
  BlacklistItem,
  BranchRecord,
  BridgeFallbackPrecursor,
  BridgeStepProposal,
  BrokenLink,
  CritiqueCard,
  CritiqueDecision,
  MoleculeNode,
  ReactionCondition,
  ReactionNode,
  ScaleTier,
  WorkbenchGraph,
  WorkbenchTargetMeta,
  WorkbenchWorkspace,
} from './types';

const MAX_HISTORY = 50;

function uid(prefix: string): string {
  const raw =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${raw}`;
}

export function cloneGraph(graph: WorkbenchGraph): WorkbenchGraph {
  return structuredClone(graph);
}

/**
 * Recompute molecule roles (target / intermediate / starting) and remove nodes or
 * reactions that are no longer upstream of targetId through active reactions or brokenLinks.
 */
export function normalizeGraph(graph: WorkbenchGraph): WorkbenchGraph {
  const reachableMols = new Set<string>();
  const reachableRxns = new Set<string>();
  const reachableLinks = new Set<string>();

  if (graph.molecules[graph.targetId]) {
    const queue = [graph.targetId];
    reachableMols.add(graph.targetId);
    while (queue.length) {
      const cur = queue.shift()!;
      for (const r of Object.values(graph.reactions)) {
        if (r.outputId === cur && !reachableRxns.has(r.id)) {
          reachableRxns.add(r.id);
          for (const inp of r.inputIds) {
            if (graph.molecules[inp] && !reachableMols.has(inp)) {
              reachableMols.add(inp);
              queue.push(inp);
            }
          }
        }
      }
      for (const link of Object.values(graph.brokenLinks)) {
        if (link.downstreamId === cur && !reachableLinks.has(link.id)) {
          reachableLinks.add(link.id);
          for (const up of link.upstreamIds) {
            if (graph.molecules[up] && !reachableMols.has(up)) {
              reachableMols.add(up);
              queue.push(up);
            }
          }
        }
      }
    }
  }

  const molecules: Record<string, MoleculeNode> = {};
  const reactions: Record<string, ReactionNode> = {};
  const brokenLinks: Record<string, BrokenLink> = {};

  for (const id of reachableMols) molecules[id] = graph.molecules[id];
  for (const id of reachableRxns) {
    const r = graph.reactions[id];
    reactions[id] = {
      ...r,
      inputIds: r.inputIds.filter((inp) => Boolean(molecules[inp])),
    };
  }
  for (const id of reachableLinks) {
    const l = graph.brokenLinks[id];
    brokenLinks[id] = {
      ...l,
      upstreamIds: l.upstreamIds.filter((up) => Boolean(molecules[up])),
    };
  }

  const hasIncoming = new Set<string>();
  for (const r of Object.values(reactions)) hasIncoming.add(r.outputId);
  for (const l of Object.values(brokenLinks)) hasIncoming.add(l.downstreamId);

  for (const mol of Object.values(molecules)) {
    if (mol.id === graph.targetId) {
      mol.role = 'target';
      mol.purchasable = false;
    } else if (!hasIncoming.has(mol.id)) {
      mol.role = 'starting';
      mol.purchasable = true;
    } else {
      mol.role = 'intermediate';
      mol.purchasable = false;
    }
  }

  return {
    targetId: graph.targetId,
    molecules,
    reactions,
    brokenLinks,
  };
}

/** F2.1: Replace molecule structure (SMILES + optional display name). */
export function replaceMolecule(
  graph: WorkbenchGraph,
  moleculeId: string,
  nextSmiles: string,
  nextName?: string,
): { graph: WorkbenchGraph; summary: string } {
  const existing = graph.molecules[moleculeId];
  if (!existing) throw new Error('未找到要修改的分子节点。');
  const trimmed = nextSmiles.trim();
  if (!trimmed) throw new Error('SMILES 不能为空。');
  const identity = moleculeIdentity(trimmed); // throws if invalid SMILES

  const next = cloneGraph(graph);
  next.molecules[moleculeId] = {
    ...next.molecules[moleculeId],
    smiles: trimmed,
    identity,
    name: nextName?.trim() || next.molecules[moleculeId].name,
  };
  return {
    graph: next,
    summary: `替换分子「${existing.name}」结构`,
  };
}

/**
 * F2.2: Prune (delete) an intermediate or starting molecule and generate red dashed
 * BrokenLink(s) bridging its upstream inputs to downstream product(s) without destroying the DAG.
 */
export function pruneMolecule(
  graph: WorkbenchGraph,
  moleculeId: string,
): { graph: WorkbenchGraph; summary: string } {
  if (moleculeId === graph.targetId) {
    throw new Error('不能删除目标分子本身。');
  }
  const targetMol = graph.molecules[moleculeId];
  if (!targetMol) throw new Error('未找到要删除的分子节点。');

  const next = cloneGraph(graph);
  const incomingRxns = Object.values(next.reactions).filter((r) => r.outputId === moleculeId);
  const incomingLinks = Object.values(next.brokenLinks).filter((l) => l.downstreamId === moleculeId);
  const upstreamPool = new Set<string>();
  for (const r of incomingRxns) {
    for (const id of r.inputIds) if (id !== moleculeId) upstreamPool.add(id);
    delete next.reactions[r.id];
  }
  for (const l of incomingLinks) {
    for (const id of l.upstreamIds) if (id !== moleculeId) upstreamPool.add(id);
    delete next.brokenLinks[l.id];
  }

  const outgoingRxns = Object.values(next.reactions).filter((r) => r.inputIds.includes(moleculeId));
  const outgoingLinks = Object.values(next.brokenLinks).filter((l) => l.upstreamIds.includes(moleculeId));

  for (const r of outgoingRxns) {
    const combinedUp = new Set<string>(upstreamPool);
    for (const id of r.inputIds) {
      if (id !== moleculeId) combinedUp.add(id);
    }
    delete next.reactions[r.id];
    const linkId = uid('brk');
    next.brokenLinks[linkId] = {
      id: linkId,
      upstreamIds: [...combinedUp],
      downstreamId: r.outputId,
      reason: `已剪枝「${targetMol.name}」，原步骤「${r.name}」待桥接或改为人工步`,
      createdAt: new Date().toISOString(),
    };
  }

  for (const l of outgoingLinks) {
    const combinedUp = new Set<string>(l.upstreamIds.filter((id) => id !== moleculeId));
    for (const id of upstreamPool) combinedUp.add(id);
    next.brokenLinks[l.id] = {
      ...l,
      upstreamIds: [...combinedUp],
      reason: `已剪枝「${targetMol.name}」，${l.reason}`,
    };
  }

  delete next.molecules[moleculeId];
  return {
    graph: normalizeGraph(next),
    summary: `剪枝分子「${targetMol.name}」并生成断链`,
  };
}

/** F2.3: Mark any intermediate as directly purchasable starting material & fold its exclusive upstream subtree. */
export function markAsStarting(
  graph: WorkbenchGraph,
  moleculeId: string,
): { graph: WorkbenchGraph; summary: string } {
  if (moleculeId === graph.targetId) {
    throw new Error('不能将最终目标分子设为起始原料。');
  }
  const mol = graph.molecules[moleculeId];
  if (!mol) throw new Error('未找到指定的分子节点。');

  const next = cloneGraph(graph);
  for (const r of Object.values(next.reactions)) {
    if (r.outputId === moleculeId) delete next.reactions[r.id];
  }
  for (const l of Object.values(next.brokenLinks)) {
    if (l.downstreamId === moleculeId) delete next.brokenLinks[l.id];
  }
  next.molecules[moleculeId] = {
    ...next.molecules[moleculeId],
    role: 'starting',
    purchasable: true,
  };
  return {
    graph: normalizeGraph(next),
    summary: `将「${mol.name}」设为直接外购起点并折叠上游`,
  };
}

export interface InsertReactionOptions {
  position: 'before' | 'after';
  anchorMoleculeId: string;
  reactionName?: string;
  intermediateSmiles?: string;
  intermediateName?: string;
  leaveBroken?: boolean;
  conditions?: Partial<ReactionCondition>;
}

/** F2.4: Insert a new upstream ('before') or downstream ('after') transformation step or broken bridge. */
export function insertReaction(
  graph: WorkbenchGraph,
  options: InsertReactionOptions,
): { graph: WorkbenchGraph; summary: string } {
  const anchor = graph.molecules[options.anchorMoleculeId];
  if (!anchor) throw new Error('未找到插入锚点分子。');
  if (options.position === 'after' && anchor.id === graph.targetId) {
    throw new Error('目标分子之后不能继续插入后置步骤。');
  }

  const next = cloneGraph(graph);
  const rxnName = options.reactionName?.trim() || '自定义转化';

  if (options.leaveBroken) {
    if (options.position === 'before') {
      const prevIncoming = Object.values(next.reactions).filter((r) => r.outputId === anchor.id);
      const upstreamIds: string[] = [];
      for (const r of prevIncoming) {
        for (const inp of r.inputIds) if (!upstreamIds.includes(inp)) upstreamIds.push(inp);
        delete next.reactions[r.id];
      }
      const linkId = uid('brk');
      next.brokenLinks[linkId] = {
        id: linkId,
        upstreamIds,
        downstreamId: anchor.id,
        reason: `在「${anchor.name}」前置留空，等待 AI 桥接或人工经验步`,
        createdAt: new Date().toISOString(),
      };
      return {
        graph: normalizeGraph(next),
        summary: `在「${anchor.name}」前插入待桥接断链`,
      };
    }

    // position === 'after' with leaveBroken
    const outgoing = Object.values(next.reactions).filter((r) => r.inputIds.includes(anchor.id));
    if (!outgoing.length) throw new Error('该分子没有可断开的后置反应。');
    for (const r of outgoing) {
      const otherInputs = r.inputIds.filter((id) => id !== anchor.id);
      delete next.reactions[r.id];
      const linkId = uid('brk');
      next.brokenLinks[linkId] = {
        id: linkId,
        upstreamIds: [anchor.id, ...otherInputs],
        downstreamId: r.outputId,
        reason: `在「${anchor.name}」后置留空，等待 AI 桥接或人工经验步`,
        createdAt: new Date().toISOString(),
      };
    }
    return {
      graph: normalizeGraph(next),
      summary: `在「${anchor.name}」后插入待桥接断链`,
    };
  }

  const trimmedSmiles = options.intermediateSmiles?.trim() ?? '';
  if (!trimmedSmiles) throw new Error('请填写新前体/中间体的 SMILES，或勾选“留空待桥接”。');
  const identity = moleculeIdentity(trimmedSmiles);
  const newMolId = uid('mol');
  const newMolName = options.intermediateName?.trim() || '新增中间体';
  next.molecules[newMolId] = {
    id: newMolId,
    name: newMolName,
    smiles: trimmedSmiles,
    identity,
    role: 'intermediate',
  };

  if (options.position === 'before') {
    // Re-route any existing incoming reactions/links of anchor to feed newMolId instead
    for (const r of Object.values(next.reactions)) {
      if (r.outputId === anchor.id) r.outputId = newMolId;
    }
    for (const l of Object.values(next.brokenLinks)) {
      if (l.downstreamId === anchor.id) l.downstreamId = newMolId;
    }
    const rxnId = uid('rxn');
    next.reactions[rxnId] = {
      id: rxnId,
      name: rxnName,
      description: rxnName,
      inputIds: [newMolId],
      outputId: anchor.id,
      status: 'valid',
      estimatedSteps: 1,
      conditions: { ...emptyCondition(), ...options.conditions },
      conditionHistory: [],
    };
    return {
      graph: normalizeGraph(next),
      summary: `在「${anchor.name}」前插入步骤「${rxnName}」`,
    };
  }

  // position === 'after'
  const outgoing = Object.values(next.reactions).filter((r) => r.inputIds.includes(anchor.id));
  const outgoingLinks = Object.values(next.brokenLinks).filter((l) => l.upstreamIds.includes(anchor.id));
  if (!outgoing.length && !outgoingLinks.length) {
    throw new Error('该分子没有下游连接，无法插入后置步骤。');
  }
  for (const r of outgoing) {
    r.inputIds = r.inputIds.map((id) => (id === anchor.id ? newMolId : id));
  }
  for (const l of outgoingLinks) {
    l.upstreamIds = l.upstreamIds.map((id) => (id === anchor.id ? newMolId : id));
  }
  const rxnId = uid('rxn');
  next.reactions[rxnId] = {
    id: rxnId,
    name: rxnName,
    description: rxnName,
    inputIds: [anchor.id],
    outputId: newMolId,
    status: 'valid',
    estimatedSteps: 1,
    conditions: { ...emptyCondition(), ...options.conditions },
    conditionHistory: [],
  };
  return {
    graph: normalizeGraph(next),
    summary: `在「${anchor.name}」后插入步骤「${rxnName}」`,
  };
}

/** F2.5: Update reaction conditions with per-reaction revision history. */
export function updateReactionCondition(
  graph: WorkbenchGraph,
  reactionId: string,
  patch: { name?: string; conditions: Partial<ReactionCondition> },
): { graph: WorkbenchGraph; summary: string } {
  const rxn = graph.reactions[reactionId];
  if (!rxn) throw new Error('未找到指定的反应节点。');
  const next = cloneGraph(graph);
  const targetRxn = next.reactions[reactionId];
  const merged: ReactionCondition = { ...targetRxn.conditions, ...patch.conditions };
  const diffs = conditionDiffEntries(targetRxn.conditions, merged);
  const nameChanged = Boolean(patch.name?.trim() && patch.name.trim() !== targetRxn.name);

  if (diffs.length > 0) {
    targetRxn.conditionHistory = [
      ...targetRxn.conditionHistory.slice(-19),
      {
        at: new Date().toISOString(),
        summary: diffs.map((d) => `${d.label}: ${d.before} → ${d.after}`).join('；'),
        conditions: structuredClone(targetRxn.conditions),
      },
    ];
    targetRxn.conditions = merged;
  }
  if (nameChanged && patch.name) {
    targetRxn.name = patch.name.trim();
  }
  return {
    graph: next,
    summary: diffs.length
      ? `修改「${targetRxn.name}」条件（${diffs.map((d) => d.label).join('、')}）`
      : `更新反应「${targetRxn.name}」`,
  };
}

/** F2.6: Convert an unresolved red dashed BrokenLink into a blue dashed manual chemist step. */
export function convertBrokenToManual(
  graph: WorkbenchGraph,
  brokenLinkId: string,
  input: {
    name?: string;
    estimatedSteps?: number;
    notes: string;
    conditions?: Partial<ReactionCondition>;
  },
): { graph: WorkbenchGraph; summary: string } {
  const link = graph.brokenLinks[brokenLinkId];
  if (!link) throw new Error('未找到指定的断链。');
  const notes = input.notes.trim();
  if (!notes) throw new Error('人工经验步请至少填写简短备注说明。');

  const next = cloneGraph(graph);
  delete next.brokenLinks[brokenLinkId];

  const inputIds = [...link.upstreamIds];
  if (inputIds.length === 0) {
    const placeholderId = uid('mol');
    const downstream = next.molecules[link.downstreamId];
    next.molecules[placeholderId] = {
      id: placeholderId,
      name: '人工指定原料',
      smiles: downstream?.smiles || 'C',
      identity: safeMoleculeIdentity(downstream?.smiles || 'C'),
      role: 'starting',
      purchasable: true,
    };
    inputIds.push(placeholderId);
  }

  const steps = Math.max(1, Math.min(12, Math.round(input.estimatedSteps ?? 1)));
  const rxnId = uid('rxn');
  const rxnName = input.name?.trim() || '人工经验步';
  next.reactions[rxnId] = {
    id: rxnId,
    name: rxnName,
    description: notes,
    inputIds,
    outputId: link.downstreamId,
    status: 'manual',
    estimatedSteps: steps,
    conditions: { ...emptyCondition(), ...input.conditions, notes },
    conditionHistory: [],
    manualNotes: notes,
  };

  return {
    graph: normalizeGraph(next),
    summary: `以人工经验步「${rxnName}」（约 ${steps} 步）闭合断链`,
  };
}

/**
 * F3.1: Stitch an AI-generated 1–3 step exact bridge path directly into a BrokenLink,
 * reusing matching upstream/downstream molecules by canonical structure identity.
 */
export function stitchBridgePath(
  graph: WorkbenchGraph,
  brokenLinkId: string,
  steps: BridgeStepProposal[],
): { graph: WorkbenchGraph; summary: string } {
  const link = graph.brokenLinks[brokenLinkId];
  if (!link) throw new Error('未找到指定的断链。');
  if (!steps.length) throw new Error('桥接路径为空。');

  const next = cloneGraph(graph);
  delete next.brokenLinks[brokenLinkId];

  const byIdentity = new Map<string, string>();
  // Prefer existing downstream/upstream nodes when matching canonical identity
  const downstreamMol = next.molecules[link.downstreamId];
  if (downstreamMol) byIdentity.set(downstreamMol.identity, downstreamMol.id);
  for (const upId of link.upstreamIds) {
    const m = next.molecules[upId];
    if (m && !byIdentity.has(m.identity)) byIdentity.set(m.identity, m.id);
  }
  for (const m of Object.values(next.molecules)) {
    if (!byIdentity.has(m.identity)) byIdentity.set(m.identity, m.id);
  }

  let createdMols = 0;
  function resolveMol(smiles: string, roleHint: 'intermediate' | 'starting'): string {
    const identity = safeMoleculeIdentity(smiles);
    const existing = byIdentity.get(identity);
    if (existing && next.molecules[existing]) return existing;
    createdMols++;
    const id = uid('mol');
    next.molecules[id] = {
      id,
      name: `桥接前体 ${createdMols}`,
      smiles,
      identity,
      role: roleHint,
      purchasable: roleHint === 'starting',
    };
    byIdentity.set(identity, id);
    return id;
  }

  steps.forEach((step, idx) => {
    const outId =
      idx === steps.length - 1 ? link.downstreamId : resolveMol(step.output, 'intermediate');
    const inIds = step.inputs.map((s) => resolveMol(s, 'starting'));
    const rxnId = uid('rxn');
    const tplLabel =
      typeof step.template === 'number' ? `AI 桥接 · 模板 #${step.template}` : `AI 桥接步骤 ${idx + 1}`;
    next.reactions[rxnId] = {
      id: rxnId,
      name: tplLabel,
      description: '由定向逆合成局部桥接生成，反应条件待核实。',
      inputIds: inIds,
      outputId: outId,
      status: 'valid',
      estimatedSteps: 1,
      conditions: emptyCondition(),
      conditionHistory: [],
      ...(typeof step.template === 'number' &&
        typeof step.prior === 'number' &&
        typeof step.filtered === 'number' && {
          prediction: { template: step.template, prior: step.prior, filter: step.filtered },
        }),
    };
  });

  return {
    graph: normalizeGraph(next),
    summary: `AI 定向桥接缝合断链（${steps.length} 步）`,
  };
}

/**
 * F3.1 Fallback: Graft a Top-3 Tanimoto transition precursor (1–2 steps from downstream)
 * and leave a shorter BrokenLink from original upstream molecules to this precursor for manual tuning.
 */
export function graftFallbackPrecursor(
  graph: WorkbenchGraph,
  brokenLinkId: string,
  candidate: BridgeFallbackPrecursor,
): { graph: WorkbenchGraph; summary: string } {
  const link = graph.brokenLinks[brokenLinkId];
  if (!link) throw new Error('未找到指定的断链。');
  if (!candidate.stepsFromDownstream.length) throw new Error('降级候选缺少下游过渡步骤。');

  const next = cloneGraph(graph);
  delete next.brokenLinks[brokenLinkId];

  const byIdentity = new Map<string, string>();
  const downstreamMol = next.molecules[link.downstreamId];
  if (downstreamMol) byIdentity.set(downstreamMol.identity, downstreamMol.id);

  let idxCounter = 0;
  function ensureMol(smiles: string, preferredName?: string): string {
    const identity = safeMoleculeIdentity(smiles);
    const existing = byIdentity.get(identity);
    if (existing && next.molecules[existing]) return existing;
    idxCounter++;
    const id = uid('mol');
    next.molecules[id] = {
      id,
      name: preferredName || `过渡前体 ${idxCounter}`,
      smiles,
      identity,
      role: 'intermediate',
    };
    byIdentity.set(identity, id);
    return id;
  }

  const targetPrecursorId = ensureMol(
    candidate.smiles,
    `${candidate.formula}（相似度 ${Math.round(candidate.tanimoto * 100)}%）`,
  );

  candidate.stepsFromDownstream.forEach((step, idx) => {
    const outId =
      idx === candidate.stepsFromDownstream.length - 1
        ? link.downstreamId
        : ensureMol(step.output);
    const inIds = step.inputs.map((s) => ensureMol(s));
    const rxnId = uid('rxn');
    next.reactions[rxnId] = {
      id: rxnId,
      name:
        typeof step.template === 'number'
          ? `降级过渡 · 模板 #${step.template}`
          : `过渡步骤 ${idx + 1}`,
      description: '由 Tanimoto 降级搜索生成，请核对与上游前体的衔接。',
      inputIds: inIds,
      outputId: outId,
      status: 'valid',
      estimatedSteps: 1,
      conditions: emptyCondition(),
      conditionHistory: [],
    };
  });

  if (link.upstreamIds.length > 0) {
    const newBrokenId = uid('brk');
    next.brokenLinks[newBrokenId] = {
      id: newBrokenId,
      upstreamIds: link.upstreamIds.filter((id) => Boolean(next.molecules[id])),
      downstreamId: targetPrecursorId,
      reason: `已接入 Tanimoto ${Math.round(candidate.tanimoto * 100)}% 过渡前体，剩余断链可手动微调或转为人工步`,
      createdAt: new Date().toISOString(),
    };
  }

  return {
    graph: normalizeGraph(next),
    summary: `接入降级过渡前体 ${candidate.formula}（Tanimoto ${candidate.tanimoto}）`,
  };
}

/** F5.3: Store AI critique batch & record accept/dismiss decisions with rationale on the branch. */
export function setBranchCritiques(
  workspace: WorkbenchWorkspace,
  branchId: string,
  critiques: CritiqueCard[],
  meta: { engine: 'llm' | 'heuristic-fallback'; model?: string },
): WorkbenchWorkspace {
  const branch = workspace.branches[branchId];
  if (!branch) return workspace;
  const now = new Date().toISOString();
  return {
    ...workspace,
    updatedAt: now,
    branches: {
      ...workspace.branches,
      [branchId]: {
        ...branch,
        updatedAt: now,
        critiques,
        critiqueEngine: meta.engine,
        critiqueModel: meta.model,
      },
    },
  };
}

export function decideBranchCritique(
  workspace: WorkbenchWorkspace,
  branchId: string,
  critiqueId: string,
  decision: CritiqueDecision,
  dismissReason?: string,
): WorkbenchWorkspace {
  const branch = workspace.branches[branchId];
  if (!branch || !branch.critiques?.length) return workspace;
  const now = new Date().toISOString();
  const nextCritiques = branch.critiques.map((c) =>
    c.id === critiqueId
      ? {
          ...c,
          decision,
          dismissReason: decision === 'dismissed' ? (dismissReason ?? '').trim() : undefined,
          decidedAt: now,
        }
      : c,
  );
  return {
    ...workspace,
    updatedAt: now,
    branches: {
      ...workspace.branches,
      [branchId]: {
        ...branch,
        updatedAt: now,
        critiques: nextCritiques,
      },
    },
  };
}

/** Toggle manual experience step status on an existing reaction node. */
export function setReactionManual(
  graph: WorkbenchGraph,
  reactionId: string,
  options: { manual: boolean; estimatedSteps?: number; notes?: string },
): { graph: WorkbenchGraph; summary: string } {
  const rxn = graph.reactions[reactionId];
  if (!rxn) throw new Error('未找到指定的反应节点。');
  const next = cloneGraph(graph);
  const target = next.reactions[reactionId];
  target.status = options.manual ? 'manual' : 'valid';
  target.estimatedSteps = options.manual
    ? Math.max(1, Math.min(12, Math.round(options.estimatedSteps ?? target.estimatedSteps ?? 1)))
    : 1;
  if (options.notes !== undefined) {
    target.manualNotes = options.notes.trim();
  }
  return {
    graph: next,
    summary: options.manual
      ? `标记「${target.name}」为人工经验步（约 ${target.estimatedSteps} 步）`
      : `恢复「${target.name}」为标准步骤`,
  };
}

/* ==================== Workspace & Branch Management (F1.1–F1.4) ==================== */

export function createWorkspaceFromTargets(
  targets: Target[],
  preferredRoutes: Record<string, string> = {},
  name = '路线推演沙盘',
): WorkbenchWorkspace {
  if (!targets.length) throw new Error('至少需要 1 个研究目标。');
  const now = new Date().toISOString();
  const targetMetas: WorkbenchTargetMeta[] = [];
  const branches: Record<string, BranchRecord> = {};
  let firstBranchId = '';

  for (const t of targets.slice(0, 4)) {
    const preferred = preferredRoutes[t.id];
    const baseRoute =
      t.routes.find((r) => r.id === preferred) ??
      t.routes.find((r) => r.id === t.adopted) ??
      t.routes[0];
    if (!baseRoute) continue;

    targetMetas.push({
      id: t.id,
      name: t.name,
      smiles: t.smiles,
      origin: t.origin,
      resultId: t.resultId,
      baseRouteId: baseRoute.id,
      baseRouteName: baseRoute.name,
    });

    const baseId = `base-${t.id}`;
    const baseGraph = fromSynthesisRoute(baseRoute, t);
    branches[baseId] = {
      id: baseId,
      name: `Baseline · ${baseRoute.name}`,
      targetId: t.id,
      parentBranchId: null,
      isBaseline: true,
      createdAt: now,
      updatedAt: now,
      graph: baseGraph,
      past: [],
      future: [],
    };
    if (!firstBranchId) firstBranchId = baseId;
  }

  if (!targetMetas.length) throw new Error('所选目标缺少可用候选路线。');

  return {
    id: uid('wb'),
    name,
    createdAt: now,
    updatedAt: now,
    targets: targetMetas,
    activeTargetId: targetMetas[0].id,
    activeBranchId: firstBranchId,
    branches,
    blacklist: [],
    scale: 'g',
  };
}

/** F1.2: Fork an editable branch from Baseline or any existing branch. */
export function forkBranch(
  workspace: WorkbenchWorkspace,
  sourceBranchId: string,
  branchName?: string,
): { workspace: WorkbenchWorkspace; branch: BranchRecord } {
  const source = workspace.branches[sourceBranchId];
  if (!source) throw new Error('未找到源分支。');
  const siblings = Object.values(workspace.branches).filter(
    (b) => b.targetId === source.targetId && !b.isBaseline,
  );
  const now = new Date().toISOString();
  const id = uid('br');
  const branch: BranchRecord = {
    id,
    name: branchName?.trim() || `推演分支 ${siblings.length + 1}`,
    targetId: source.targetId,
    parentBranchId: source.id,
    isBaseline: false,
    createdAt: now,
    updatedAt: now,
    graph: cloneGraph(source.graph),
    past: [],
    future: [],
  };
  return {
    branch,
    workspace: {
      ...workspace,
      updatedAt: now,
      activeTargetId: source.targetId,
      activeBranchId: id,
      branches: {
        ...workspace.branches,
        [id]: branch,
      },
    },
  };
}

/** F4.4: Create a brand-new editable branch from a graph extracted out of the Lightweight CRN. */
export function createBranchFromGraph(
  workspace: WorkbenchWorkspace,
  targetId: string,
  graph: WorkbenchGraph,
  branchName?: string,
): { workspace: WorkbenchWorkspace; branch: BranchRecord } {
  const baseline = Object.values(workspace.branches).find(
    (b) => b.targetId === targetId && b.isBaseline,
  );
  const siblings = Object.values(workspace.branches).filter(
    (b) => b.targetId === targetId && !b.isBaseline,
  );
  const now = new Date().toISOString();
  const id = uid('br');
  const branch: BranchRecord = {
    id,
    name: branchName?.trim() || `CRN 提取分支 ${siblings.length + 1}`,
    targetId,
    parentBranchId: baseline?.id ?? null,
    isBaseline: false,
    createdAt: now,
    updatedAt: now,
    graph: cloneGraph(graph),
    past: [],
    future: [],
  };
  return {
    branch,
    workspace: {
      ...workspace,
      updatedAt: now,
      activeTargetId: targetId,
      activeBranchId: id,
      branches: {
        ...workspace.branches,
        [id]: branch,
      },
    },
  };
}

export function renameBranch(
  workspace: WorkbenchWorkspace,
  branchId: string,
  nextName: string,
): WorkbenchWorkspace {
  const branch = workspace.branches[branchId];
  if (!branch) throw new Error('未找到指定分支。');
  if (branch.isBaseline) throw new Error('Baseline 为只读基准，不可重命名。');
  const trimmed = nextName.trim();
  if (!trimmed) throw new Error('分支名称不能为空。');
  const now = new Date().toISOString();
  return {
    ...workspace,
    updatedAt: now,
    branches: {
      ...workspace.branches,
      [branchId]: { ...branch, name: trimmed, updatedAt: now },
    },
  };
}

export function deleteBranch(
  workspace: WorkbenchWorkspace,
  branchId: string,
): WorkbenchWorkspace {
  const branch = workspace.branches[branchId];
  if (!branch) return workspace;
  if (branch.isBaseline) throw new Error('Baseline 为只读基准，不可删除。');
  const nextBranches = { ...workspace.branches };
  delete nextBranches[branchId];
  const fallbackId =
    workspace.activeBranchId === branchId
      ? Object.values(nextBranches).find((b) => b.targetId === branch.targetId && b.isBaseline)?.id ??
        Object.keys(nextBranches)[0]
      : workspace.activeBranchId;
  return {
    ...workspace,
    updatedAt: new Date().toISOString(),
    activeBranchId: fallbackId,
    branches: nextBranches,
  };
}

/**
 * Commit an immutable graph edit to a non-Baseline branch, recording previous state
 * on that branch's independent undo stack and clearing its redo stack.
 */
export function commitBranchEdit(
  workspace: WorkbenchWorkspace,
  branchId: string,
  edit: { graph: WorkbenchGraph; summary: string },
): WorkbenchWorkspace {
  const branch = workspace.branches[branchId];
  if (!branch) throw new Error('未找到指定分支。');
  if (branch.isBaseline) {
    throw new Error('Baseline 永远只读，请先派生（Fork）分支后再编辑。');
  }
  const now = new Date().toISOString();
  const updated: BranchRecord = {
    ...branch,
    updatedAt: now,
    graph: edit.graph,
    past: [
      ...branch.past.slice(-(MAX_HISTORY - 1)),
      { at: now, summary: edit.summary, graph: branch.graph },
    ],
    future: [],
  };
  return {
    ...workspace,
    updatedAt: now,
    branches: {
      ...workspace.branches,
      [branchId]: updated,
    },
  };
}

/** F1.4: Independent per-branch Undo. */
export function undoBranch(workspace: WorkbenchWorkspace, branchId: string): WorkbenchWorkspace {
  const branch = workspace.branches[branchId];
  if (!branch || branch.isBaseline || !branch.past.length) return workspace;
  const previous = branch.past[branch.past.length - 1];
  const now = new Date().toISOString();
  const updated: BranchRecord = {
    ...branch,
    updatedAt: now,
    graph: previous.graph,
    past: branch.past.slice(0, -1),
    future: [{ at: now, summary: previous.summary, graph: branch.graph }, ...branch.future.slice(0, MAX_HISTORY - 1)],
  };
  return {
    ...workspace,
    updatedAt: now,
    branches: { ...workspace.branches, [branchId]: updated },
  };
}

/** F1.4: Independent per-branch Redo. */
export function redoBranch(workspace: WorkbenchWorkspace, branchId: string): WorkbenchWorkspace {
  const branch = workspace.branches[branchId];
  if (!branch || branch.isBaseline || !branch.future.length) return workspace;
  const nextEntry = branch.future[0];
  const now = new Date().toISOString();
  const updated: BranchRecord = {
    ...branch,
    updatedAt: now,
    graph: nextEntry.graph,
    past: [...branch.past.slice(-(MAX_HISTORY - 1)), { at: now, summary: nextEntry.summary, graph: branch.graph }],
    future: branch.future.slice(1),
  };
  return {
    ...workspace,
    updatedAt: now,
    branches: { ...workspace.branches, [branchId]: updated },
  };
}

export function addBlacklistItem(
  workspace: WorkbenchWorkspace,
  smiles: string,
  label?: string,
): WorkbenchWorkspace {
  const trimmed = smiles.trim();
  if (!trimmed) throw new Error('请输入要加入黑名单的 SMILES。');
  const identity = moleculeIdentity(trimmed);
  if (workspace.blacklist.some((item) => item.identity === identity)) return workspace;
  const item: BlacklistItem = {
    id: uid('blk'),
    label: label?.trim() || trimmed,
    smiles: trimmed,
    identity,
  };
  return {
    ...workspace,
    updatedAt: new Date().toISOString(),
    blacklist: [...workspace.blacklist, item],
  };
}

export function removeBlacklistItem(workspace: WorkbenchWorkspace, id: string): WorkbenchWorkspace {
  return {
    ...workspace,
    updatedAt: new Date().toISOString(),
    blacklist: workspace.blacklist.filter((item) => item.id !== id),
  };
}

export function setWorkspaceScale(workspace: WorkbenchWorkspace, scale: ScaleTier): WorkbenchWorkspace {
  if (workspace.scale === scale) return workspace;
  return {
    ...workspace,
    updatedAt: new Date().toISOString(),
    scale,
  };
}
