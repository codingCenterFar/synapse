import { Molecule } from 'openchemlib';
import type { ReactionNode, WorkbenchGraph } from './types';

export interface ProcessLedger {
  totalSteps: number;
  lls: number;
  convergenceIndex: number;
  startingCount: number;
  intermediateCount: number;
  pgSteps: number;
  pgRatio: number;
  estimatedAtomEconomy: number | null;
  atomEconomyNote: string;
  brokenCount: number;
  manualCount: number;
  canAdopt: boolean;
}

export interface LedgerDelta {
  totalSteps: number;
  lls: number;
  convergenceIndex: number;
  startingCount: number;
  pgSteps: number;
  pgRatio: number;
  estimatedAtomEconomy: number | null;
}

const mwCache = new Map<string, number | null>();
const formulaTextCache = new Map<string, string | null>();
const formulaCache = new Map<string, Record<string, number> | null>();

export function molecularFormula(smiles: string): string | null {
  const key = smiles.trim();
  if (!key) return null;
  if (formulaTextCache.has(key)) return formulaTextCache.get(key)!;
  try {
    const mol = Molecule.fromSmiles(key);
    if (!mol.getAllAtoms()) {
      formulaTextCache.set(key, null);
      return null;
    }
    const text = mol.getMolecularFormula().formula || null;
    formulaTextCache.set(key, text);
    return text;
  } catch {
    formulaTextCache.set(key, null);
    return null;
  }
}

export function molecularWeight(smiles: string): number | null {
  const key = smiles.trim();
  if (!key) return null;
  if (mwCache.has(key)) return mwCache.get(key)!;
  try {
    const mol = Molecule.fromSmiles(key);
    if (!mol.getAllAtoms()) {
      mwCache.set(key, null);
      return null;
    }
    const weight = mol.getMolecularFormula().relativeWeight;
    const result = Number.isFinite(weight) && weight > 0 ? weight : null;
    mwCache.set(key, result);
    return result;
  } catch {
    mwCache.set(key, null);
    return null;
  }
}

export function elementCounts(smiles: string): Record<string, number> | null {
  const key = smiles.trim();
  if (!key) return null;
  if (formulaCache.has(key)) return formulaCache.get(key)!;
  try {
    const mol = Molecule.fromSmiles(key);
    if (!mol.getAllAtoms()) {
      formulaCache.set(key, null);
      return null;
    }
    const formula = mol.getMolecularFormula().formula;
    const counts: Record<string, number> = {};
    const regex = /([A-Z][a-z]?)(\d*)/g;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(formula)) !== null) {
      const elem = match[1];
      const n = match[2] ? Number(match[2]) : 1;
      counts[elem] = (counts[elem] ?? 0) + n;
    }
    formulaCache.set(key, counts);
    return counts;
  } catch {
    formulaCache.set(key, null);
    return null;
  }
}

const PG_PATTERN =
  /保护|脱保护|上保护|去保护|\b(?:protect|deprotect|boc|cbz|fmoc|tbs|tbdms|tips|thp|mom|pmb|trityl|phthalimide)\b/i;

export function isProtectingGroupReaction(rxn: ReactionNode, rdkitPgIds?: Set<string>): boolean {
  if (rxn.conditions.isProtectingGroup !== null) {
    return rxn.conditions.isProtectingGroup;
  }
  if (rdkitPgIds?.has(rxn.id)) return true;
  const text = [rxn.name, rxn.description, rxn.conditions.reagents, rxn.conditions.notes].join(' ');
  return PG_PATTERN.test(text);
}

/**
 * Compute real-time pure-chemistry process ledger for a WorkbenchGraph.
 * Enforces conservation-of-mass & heavy-element stoichiometry checks so pruned
 * or unbalanced manual steps never report impossible >100% atom economy.
 */
export function computeLedger(graph: WorkbenchGraph, rdkitPgIds?: Set<string>): ProcessLedger {
  const reactions = Object.values(graph.reactions);
  const molecules = Object.values(graph.molecules);

  let totalSteps = 0;
  let pgSteps = 0;
  let manualCount = 0;

  const incomingByMol = new Map<string, ReactionNode[]>();
  for (const r of reactions) {
    const steps = Math.max(1, r.estimatedSteps);
    totalSteps += steps;
    if (r.status === 'manual') manualCount++;
    if (isProtectingGroupReaction(r, rdkitPgIds)) pgSteps += steps;
    const list = incomingByMol.get(r.outputId) ?? [];
    list.push(r);
    incomingByMol.set(r.outputId, list);
  }

  // Longest Linear Sequence (LLS) via cycle-safe memoized DAG DP
  const memo = new Map<string, number>();
  const visiting = new Set<string>();
  function depthOf(molId: string): number {
    if (memo.has(molId)) return memo.get(molId)!;
    if (visiting.has(molId)) return 0;
    visiting.add(molId);
    const incoming = incomingByMol.get(molId) ?? [];
    let best = 0;
    for (const r of incoming) {
      let maxInput = 0;
      for (const inp of r.inputIds) {
        const d = depthOf(inp);
        if (d > maxInput) maxInput = d;
      }
      const candidate = maxInput + Math.max(1, r.estimatedSteps);
      if (candidate > best) best = candidate;
    }
    visiting.delete(molId);
    memo.set(molId, best);
    return best;
  }

  const lls = graph.molecules[graph.targetId] ? depthOf(graph.targetId) : 0;
  const convergenceIndex = lls > 0 ? Number((totalSteps / lls).toFixed(2)) : 0;

  const startingMols = molecules.filter((m) => m.role === 'starting');
  const startingCount = new Set(startingMols.map((m) => m.identity)).size;
  const intermediateCount = molecules.filter((m) => m.role === 'intermediate').length;
  const pgRatio = totalSteps > 0 ? Math.round((pgSteps / totalSteps) * 100) : 0;
  const brokenCount = Object.keys(graph.brokenLinks).length;
  const canAdopt = brokenCount === 0 && reactions.length > 0;

  // Collect starting precursors actually connected upstream of the target
  const reachableMols = new Set<string>();
  const queue = [graph.targetId];
  while (queue.length) {
    const cur = queue.shift()!;
    if (reachableMols.has(cur)) continue;
    reachableMols.add(cur);
    for (const r of incomingByMol.get(cur) ?? []) {
      for (const inp of r.inputIds) {
        if (graph.molecules[inp] && !reachableMols.has(inp)) queue.push(inp);
      }
    }
  }
  const activeStartingMols = startingMols.filter((m) => reachableMols.has(m.id));

  let estimatedAtomEconomy: number | null = null;
  let atomEconomyNote = '主底物估算原子经济性（不含当量过量比、催化剂、试剂与溶剂）';
  const targetMol = graph.molecules[graph.targetId];

  if (brokenCount > 0) {
    atomEconomyNote = '存在未闭合化学断链，闭合路线后自动计算估算原子经济性';
  } else if (targetMol && activeStartingMols.length > 0) {
    const targetMw = molecularWeight(targetMol.smiles);
    const targetElems = elementCounts(targetMol.smiles);
    let inputSum = 0;
    const sumElems: Record<string, number> = {};
    let valid = targetMw !== null && targetElems !== null;

    for (const s of activeStartingMols) {
      const mw = molecularWeight(s.smiles);
      const ec = elementCounts(s.smiles);
      if (mw === null || ec === null) {
        valid = false;
        break;
      }
      inputSum += mw;
      for (const [el, cnt] of Object.entries(ec)) {
        sumElems[el] = (sumElems[el] ?? 0) + cnt;
      }
    }

    if (valid && targetMw !== null && targetElems !== null && inputSum > 0) {
      // Heavy-element conservation check (ignore H to tolerate implicit protonations/water)
      const missingHeavyAtoms = Object.entries(targetElems).some(
        ([el, cnt]) => el !== 'H' && (sumElems[el] ?? 0) < cnt,
      );
      if (missingHeavyAtoms || targetMw > inputSum * 1.005) {
        estimatedAtomEconomy = null;
        atomEconomyNote =
          manualCount > 0
            ? '含未配平人工经验步（部分共反应物未列入起点），原子经济性记为待配平'
            : '反应起点未覆盖目标全部重原子（缺失共反应物），原子经济性记为待配平';
      } else {
        estimatedAtomEconomy = Math.min(100, Math.round((targetMw / inputSum) * 1000) / 10);
      }
    }
  }

  return {
    totalSteps,
    lls,
    convergenceIndex,
    startingCount,
    intermediateCount,
    pgSteps,
    pgRatio,
    estimatedAtomEconomy,
    atomEconomyNote,
    brokenCount,
    manualCount,
    canAdopt,
  };
}

export function diffLedgers(baseline: ProcessLedger, current: ProcessLedger): LedgerDelta {
  return {
    totalSteps: current.totalSteps - baseline.totalSteps,
    lls: current.lls - baseline.lls,
    convergenceIndex: Number((current.convergenceIndex - baseline.convergenceIndex).toFixed(2)),
    startingCount: current.startingCount - baseline.startingCount,
    pgSteps: current.pgSteps - baseline.pgSteps,
    pgRatio: current.pgRatio - baseline.pgRatio,
    estimatedAtomEconomy:
      baseline.estimatedAtomEconomy !== null && current.estimatedAtomEconomy !== null
        ? Math.round((current.estimatedAtomEconomy - baseline.estimatedAtomEconomy) * 10) / 10
        : null,
  };
}
