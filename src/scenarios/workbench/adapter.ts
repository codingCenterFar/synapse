import { moleculeIdentity } from '../../lib/chemistry';
import type { ReactionStep, SynthesisEdge, SynthesisNode, SynthesisRoute } from '../../types';
import type { Target } from '../engine';
import type {
  MoleculeNode,
  ReactionCondition,
  ReactionNode,
  WorkbenchGraph,
} from './types';

export function emptyCondition(): ReactionCondition {
  return {
    catalyst: '',
    ligand: '',
    solvent: '',
    reagents: '',
    temperatureC: null,
    concentrationM: null,
    purification: '',
    isProtectingGroup: null,
    notes: '',
  };
}

export function safeMoleculeIdentity(smiles: string): string {
  try {
    return moleculeIdentity(smiles);
  } catch {
    return 'raw:' + smiles.trim();
  }
}

export function formatConditionSummary(c: ReactionCondition): string {
  const parts: string[] = [];
  if (c.catalyst.trim()) parts.push(`催化:${c.catalyst.trim()}`);
  if (c.ligand.trim()) parts.push(`配体:${c.ligand.trim()}`);
  if (c.solvent.trim()) parts.push(`溶剂:${c.solvent.trim()}`);
  if (c.reagents.trim()) parts.push(`试剂:${c.reagents.trim()}`);
  if (c.temperatureC !== null && Number.isFinite(c.temperatureC)) parts.push(`${c.temperatureC}℃`);
  if (c.concentrationM !== null && Number.isFinite(c.concentrationM)) parts.push(`${c.concentrationM}M`);
  if (c.purification.trim()) parts.push(`纯化:${c.purification.trim()}`);
  return parts.join(' · ') || '未指定条件';
}

export function conditionDiffEntries(
  before: ReactionCondition,
  after: ReactionCondition,
): { field: keyof ReactionCondition; label: string; before: string; after: string }[] {
  const fields: { field: keyof ReactionCondition; label: string; format?: (v: unknown) => string }[] = [
    { field: 'catalyst', label: '催化剂' },
    { field: 'ligand', label: '配体' },
    { field: 'solvent', label: '溶剂' },
    { field: 'reagents', label: '试剂' },
    {
      field: 'temperatureC',
      label: '温度',
      format: (v) => (typeof v === 'number' && Number.isFinite(v) ? `${v}℃` : '未指定'),
    },
    {
      field: 'concentrationM',
      label: '浓度',
      format: (v) => (typeof v === 'number' && Number.isFinite(v) ? `${v}M` : '未指定'),
    },
    { field: 'purification', label: '纯化' },
    {
      field: 'isProtectingGroup',
      label: '保护基步',
      format: (v) => (v === true ? '是' : v === false ? '否' : '自动'),
    },
    { field: 'notes', label: '备注' },
  ];

  const diffs: { field: keyof ReactionCondition; label: string; before: string; after: string }[] = [];
  for (const item of fields) {
    const rawA = before[item.field];
    const rawB = after[item.field];
    const strA = item.format ? item.format(rawA) : String(rawA ?? '').trim() || '未指定';
    const strB = item.format ? item.format(rawB) : String(rawB ?? '').trim() || '未指定';
    if (strA !== strB) {
      diffs.push({ field: item.field, label: item.label, before: strA, after: strB });
    }
  }
  return diffs;
}

function inferInitialCondition(step: ReactionStep): ReactionCondition {
  const base = emptyCondition();
  const desc = (step.description || '').trim();
  const tempMatch = desc.match(/(-?\d+(?:\.\d+)?)\s*(?:℃|°C)/i);
  if (tempMatch) {
    const parsed = Number(tempMatch[1]);
    if (Number.isFinite(parsed)) base.temperatureC = parsed;
  }
  if (/柱层析|硅胶柱|chromatograph/i.test(desc)) base.purification = '柱层析';
  else if (/重结晶|recrystalliz/i.test(desc)) base.purification = '重结晶';
  else if (/蒸馏|精馏|distill/i.test(desc)) base.purification = '蒸馏';
  base.notes = desc;
  return base;
}

/**
 * Convert an existing read-only SynthesisRoute into a strict bipartite WorkbenchGraph
 * separating Molecule nodes from Reaction nodes.
 */
export function fromSynthesisRoute(route: SynthesisRoute, target?: Pick<Target, 'name' | 'smiles'>): WorkbenchGraph {
  const molecules: Record<string, MoleculeNode> = {};
  let targetId = '';

  for (const n of route.nodes) {
    const role = n.kind;
    if (role === 'target' && !targetId) targetId = n.id;
    molecules[n.id] = {
      id: n.id,
      name: n.name || n.smiles,
      smiles: n.smiles,
      identity: safeMoleculeIdentity(n.smiles),
      role,
      purchasable: role === 'starting',
      ...(typeof n.referenceStock === 'boolean' && { referenceStock: n.referenceStock }),
    };
  }

  if (!targetId) {
    const first = route.nodes[0];
    if (first) {
      targetId = first.id;
      molecules[first.id].role = 'target';
    } else if (target) {
      targetId = 'mol-target';
      molecules[targetId] = {
        id: targetId,
        name: target.name,
        smiles: target.smiles,
        identity: safeMoleculeIdentity(target.smiles),
        role: 'target',
      };
    }
  }

  const reactions: Record<string, ReactionNode> = {};

  if (route.reactions.length > 0) {
    for (const r of route.reactions) {
      const validInputs = r.inputs.filter((id) => Boolean(molecules[id]));
      if (!molecules[r.output]) continue;
      reactions[r.id] = {
        id: r.id,
        name: r.name || '合成转化',
        description: r.description || '',
        inputIds: validInputs,
        outputId: r.output,
        status: 'valid',
        estimatedSteps: 1,
        conditions: inferInitialCondition(r),
        conditionHistory: [],
        ...(r.prediction && { prediction: r.prediction }),
      };
    }
  } else if (route.edges.length > 0) {
    // Fallback when a synthetic route only provides molecule->molecule edges
    const grouped = new Map<string, { inputs: string[]; label: string }>();
    for (const edge of route.edges) {
      if (!molecules[edge.source] || !molecules[edge.target]) continue;
      const cur = grouped.get(edge.target) ?? { inputs: [], label: edge.label || '合成转化' };
      if (!cur.inputs.includes(edge.source)) cur.inputs.push(edge.source);
      grouped.set(edge.target, cur);
    }
    let idx = 1;
    for (const [outputId, entry] of grouped) {
      const rid = `rxn-${idx++}`;
      reactions[rid] = {
        id: rid,
        name: entry.label,
        description: entry.label,
        inputIds: entry.inputs,
        outputId,
        status: 'valid',
        estimatedSteps: 1,
        conditions: emptyCondition(),
        conditionHistory: [],
      };
    }
  }

  // Ensure molecules without incoming reactions (except target) are marked as starting
  const produced = new Set(Object.values(reactions).map((r) => r.outputId));
  for (const mol of Object.values(molecules)) {
    if (mol.id === targetId) {
      mol.role = 'target';
      mol.purchasable = false;
    } else if (!produced.has(mol.id)) {
      mol.role = 'starting';
      mol.purchasable = true;
    } else {
      mol.role = 'intermediate';
      mol.purchasable = false;
    }
  }

  return {
    targetId,
    molecules,
    reactions,
    brokenLinks: {},
  };
}

/**
 * Convert a closed WorkbenchGraph back into a SynthesisRoute for RouteGraph preview
 * or downstream NL2Workflow handoff.
 */
export function toSynthesisRoute(
  graph: WorkbenchGraph,
  options: { id?: string; name?: string; requireClosed?: boolean } = {},
): SynthesisRoute {
  const brokenCount = Object.keys(graph.brokenLinks).length;
  if (options.requireClosed && brokenCount > 0) {
    throw new Error(`当前分支仍有 ${brokenCount} 处未闭合断链，请先桥接或转为人工经验步后再导出/采纳。`);
  }

  const nodes: SynthesisNode[] = Object.values(graph.molecules).map((m) => ({
    id: m.id,
    name: m.name,
    smiles: m.smiles,
    kind: m.role,
    ...(typeof m.referenceStock === 'boolean' && { referenceStock: m.referenceStock }),
  }));

  const edges: SynthesisEdge[] = [];
  const reactions: ReactionStep[] = [];
  let totalSteps = 0;

  for (const r of Object.values(graph.reactions)) {
    totalSteps += Math.max(1, r.estimatedSteps);
    const condText = formatConditionSummary(r.conditions);
    const desc =
      r.status === 'manual'
        ? `[人工经验步 · 约 ${r.estimatedSteps} 步] ${r.manualNotes || r.description || condText}`
        : condText !== '未指定条件'
          ? `${r.description ? r.description + ' · ' : ''}${condText}`
          : r.description || r.name;
    reactions.push({
      id: r.id,
      name: r.name,
      inputs: [...r.inputIds],
      output: r.outputId,
      description: desc,
      ...(r.prediction && { prediction: r.prediction }),
    });
    for (const inputId of r.inputIds) {
      edges.push({
        id: `${inputId}->${r.outputId}:${r.id}`,
        source: inputId,
        target: r.outputId,
        label: r.status === 'manual' ? `${r.name} (人工)` : r.name,
      });
    }
  }

  return {
    id: options.id ?? `branch-route-${Date.now()}`,
    name: options.name ?? '沙盘推演路线',
    description: `由路线沙盘生成（${totalSteps} 步）`,
    score: 0,
    steps: totalSteps,
    availability: 0,
    duration: '待评估',
    nodes,
    edges,
    reactions,
  };
}
