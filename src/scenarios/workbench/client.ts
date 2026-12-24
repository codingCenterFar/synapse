import type { StepEvidence } from '../../evidence/types';
import { runClientFallbackPrecheck } from './scale-rules';
import type { ProcessLedger } from './metrics';
import type {
  BatchCommandResult,
  BlacklistItem,
  BridgeResult,
  CritiqueCard,
  FavoriteReaction,
  PrecheckIssue,
  PrecheckResult,
  ScaleAlert,
  ScaleTier,
  WorkbenchGraph,
  WorkbenchWorkspace,
} from './types';

const LS_PREFIX = 'synapse.workbench.v1:';
const LS_LAST_KEY = 'synapse.workbench.v1:last';
const LS_FAVORITES_KEY = 'synapse.workbench.favorites.v1';

export interface WorkspaceSummary {
  id: string;
  name: string;
  updatedAt: string;
  targetCount: number;
  branchCount: number;
}

export async function runWorkbenchPrecheck(
  graph: WorkbenchGraph,
  blacklist: BlacklistItem[],
  signal?: AbortSignal,
): Promise<PrecheckResult> {
  const brokenIssues = Object.values(graph.brokenLinks).map((link) => ({
    id: `broken:${link.id}`,
    severity: 'error' as const,
    category: 'broken' as const,
    brokenLinkId: link.id,
    title: '未闭合断链',
    detail: link.reason,
  }));

  try {
    const res = await fetch('/__synapse/workbench/precheck', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        molecules: Object.values(graph.molecules).map((m) => ({
          id: m.id,
          name: m.name,
          smiles: m.smiles,
        })),
        reactions: Object.values(graph.reactions).map((r) => ({
          id: r.id,
          name: r.name,
          inputIds: r.inputIds,
          outputId: r.outputId,
          status: r.status,
          conditions: r.conditions,
        })),
        blacklist: blacklist.map((b) => b.smiles),
      }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as Partial<PrecheckResult> & { ok?: boolean };
    if (!data || !Array.isArray(data.issues)) throw new Error('invalid precheck response');
    return {
      engine: 'rdkit',
      elapsedMs: typeof data.elapsedMs === 'number' ? data.elapsedMs : 1,
      issues: [...brokenIssues, ...data.issues],
      pgReactionIds: Array.isArray(data.pgReactionIds) ? data.pgReactionIds : [],
      mechanismRisks: Array.isArray(data.mechanismRisks) ? data.mechanismRisks : [],
      stockMoleculeIds: Array.isArray(data.stockMoleculeIds) ? data.stockMoleculeIds : [],
      stockCatalogSize: typeof data.stockCatalogSize === 'number' ? data.stockCatalogSize : 0,
    };
  } catch (err) {
    if (signal?.aborted) throw err;
    return runClientFallbackPrecheck(graph, blacklist);
  }
}

const evidenceStepCache = new Map<string, StepEvidence>();

function reactionSignatureForEvidence(
  inputs: string[],
  output: string,
): string {
  return `${[...inputs].sort().join('.')}>>${output}`;
}

/**
 * Retrieve real USPTO 537,714-patent reaction condition precedents & OpenAlex/Crossref
 * literature DOIs from `/__synapse/evidence` for every valid reaction step in `graph`.
 * Caches by canonical reaction transformation signature so unchanged steps resolve in 0ms.
 */
export async function fetchWorkbenchEvidence(
  workspaceId: string,
  branchId: string,
  graph: WorkbenchGraph,
  signal?: AbortSignal,
): Promise<Record<string, StepEvidence>> {
  const out: Record<string, StepEvidence> = {};
  const toQuery: { reactionId: string; sig: string; inputs: string[]; output: string }[] = [];

  for (const rxn of Object.values(graph.reactions)) {
    if (rxn.status === 'manual') continue;
    const outMol = graph.molecules[rxn.outputId];
    if (!outMol?.smiles || /[\s>]/.test(outMol.smiles.trim())) continue;
    const inputs = rxn.inputIds
      .map((id) => graph.molecules[id]?.smiles?.trim() ?? '')
      .filter((s) => Boolean(s) && !/[\s>]/.test(s));
    if (!inputs.length || inputs.length !== rxn.inputIds.length) continue;

    const sig = reactionSignatureForEvidence(inputs, outMol.smiles.trim());
    const cached = evidenceStepCache.get(sig);
    if (cached) {
      out[rxn.id] = { ...cached, reactionId: rxn.id };
    } else {
      toQuery.push({ reactionId: rxn.id, sig, inputs, output: outMol.smiles.trim() });
    }
  }

  if (!toQuery.length) return out;

  // `/__synapse/evidence` accepts up to 12 steps per batch
  const safeWsId = (workspaceId || 'wb').replace(/[^a-zA-Z0-9_:-]/g, '').slice(0, 60) || 'wb';
  const safeBrId = (branchId || 'br').replace(/[^a-zA-Z0-9_:-]/g, '').slice(0, 60) || 'br';

  for (let offset = 0; offset < toQuery.length; offset += 12) {
    const chunk = toQuery.slice(offset, offset + 12);
    try {
      const res = await fetch('/__synapse/evidence', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({
          resultId: `wb-${safeWsId}`,
          routeId: `${safeBrId}-${offset}`,
          steps: chunk.map((c) => ({
            reactionId: c.reactionId,
            inputs: c.inputs,
            output: c.output,
          })),
        }),
      });
      if (!res.ok) continue;
      const payload = (await res.json()) as { steps?: StepEvidence[] };
      if (!Array.isArray(payload?.steps)) continue;
      const sigByRxnId = new Map(chunk.map((c) => [c.reactionId, c.sig]));
      for (const step of payload.steps) {
        if (!step?.reactionId) continue;
        const sig = sigByRxnId.get(step.reactionId);
        if (sig) evidenceStepCache.set(sig, step);
        out[step.reactionId] = step;
      }
    } catch (err) {
      if (signal?.aborted) throw err;
    }
  }

  return out;
}

export function saveLocalWorkspace(workspace: WorkbenchWorkspace): void {
  try {
    localStorage.setItem(LS_PREFIX + workspace.id, JSON.stringify(workspace));
    localStorage.setItem(LS_LAST_KEY, workspace.id);
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function loadLocalWorkspace(id?: string): WorkbenchWorkspace | null {
  try {
    const targetId = id || localStorage.getItem(LS_LAST_KEY);
    if (!targetId) return null;
    const raw = localStorage.getItem(LS_PREFIX + targetId);
    if (!raw) return null;
    return JSON.parse(raw) as WorkbenchWorkspace;
  } catch {
    return null;
  }
}

export function listLocalWorkspaces(): WorkspaceSummary[] {
  const list: WorkspaceSummary[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(LS_PREFIX) || k === LS_LAST_KEY) continue;
      const raw = localStorage.getItem(k);
      if (!raw) continue;
      const ws = JSON.parse(raw) as WorkbenchWorkspace;
      if (ws?.id && ws?.branches) {
        list.push({
          id: ws.id,
          name: ws.name,
          updatedAt: ws.updatedAt,
          targetCount: ws.targets?.length ?? 0,
          branchCount: Object.keys(ws.branches).length,
        });
      }
    }
  } catch {
    // ignore
  }
  return list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function persistWorkspace(
  workspace: WorkbenchWorkspace,
  summary = '更新沙盘',
): Promise<'sqlite' | 'local'> {
  saveLocalWorkspace(workspace);
  try {
    const res = await fetch(`/__synapse/workbench/workspaces/${encodeURIComponent(workspace.id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace, summary }),
    });
    if (res.ok) return 'sqlite';
  } catch {
    // Fallback to browser localStorage seamlessly
  }
  return 'local';
}

export async function listPersistedWorkspaces(): Promise<{
  storage: 'sqlite' | 'local';
  workspaces: WorkspaceSummary[];
}> {
  try {
    const res = await fetch('/__synapse/workbench/workspaces');
    if (res.ok) {
      const data = (await res.json()) as { storage?: string; workspaces?: WorkspaceSummary[] };
      if (data.storage === 'sqlite' && Array.isArray(data.workspaces)) {
        return { storage: 'sqlite', workspaces: data.workspaces };
      }
    }
  } catch {
    // fallback
  }
  return { storage: 'local', workspaces: listLocalWorkspaces() };
}

export async function fetchPersistedWorkspace(id: string): Promise<WorkbenchWorkspace | null> {
  try {
    const res = await fetch(`/__synapse/workbench/workspaces/${encodeURIComponent(id)}`);
    if (res.ok) {
      const data = (await res.json()) as { workspace?: WorkbenchWorkspace };
      if (data.workspace) return data.workspace;
    }
  } catch {
    // fallback
  }
  return loadLocalWorkspace(id);
}

/** F3.1: Call backend AiZynthFinder targeted local bridge with blacklist filtering & Tanimoto fallback. */
export async function requestLocalBridge(
  params: {
    downstream: string;
    upstreams: string[];
    exclude: string[];
    maxDepth?: number;
  },
  signal?: AbortSignal,
): Promise<BridgeResult> {
  const res = await fetch('/__synapse/workbench/bridge', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify(params),
  });
  const data = (await res.json().catch(() => ({}))) as Partial<BridgeResult> & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `局部桥接请求失败（HTTP ${res.status}）`);
  }
  return {
    ok: Boolean(data.ok),
    mode: data.mode ?? 'empty',
    paths: Array.isArray(data.paths) ? data.paths : [],
    fallbackPrecursors: Array.isArray(data.fallbackPrecursors) ? data.fallbackPrecursors : [],
    elapsedMs: typeof data.elapsedMs === 'number' ? data.elapsedMs : 0,
    limited: Boolean(data.limited),
  };
}

export interface CritiqueResponse {
  ok: boolean;
  engine: 'llm' | 'heuristic-fallback';
  model?: string;
  fallbackReason?: string;
  critiques: CritiqueCard[];
}

/** F5.2: Request 4-dimension pure-chemistry AI critique cards from backend LLM / fallback. */
export async function requestWorkbenchCritique(
  params: {
    targetName: string;
    scale: ScaleTier;
    ledger: ProcessLedger;
    graph: WorkbenchGraph;
    issues: PrecheckIssue[];
    scaleAlerts: ScaleAlert[];
    focusTopic?: string;
  },
  signal?: AbortSignal,
): Promise<CritiqueResponse> {
  const res = await fetch('/__synapse/workbench/critique', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({
      targetName: params.targetName,
      scale: params.scale,
      ledger: params.ledger,
      molecules: Object.values(params.graph.molecules).map((m) => ({
        id: m.id,
        name: m.name,
        smiles: m.smiles,
        role: m.role,
      })),
      reactions: Object.values(params.graph.reactions).map((r) => ({
        id: r.id,
        name: r.name,
        inputIds: r.inputIds,
        outputId: r.outputId,
        status: r.status,
        estimatedSteps: r.estimatedSteps,
        conditions: r.conditions,
      })),
      issues: params.issues,
      scaleAlerts: params.scaleAlerts,
      ...(params.focusTopic && { focusTopic: params.focusTopic }),
    }),
  });
  const data = (await res.json().catch(() => ({}))) as Partial<CritiqueResponse> & { error?: string };
  if (!res.ok || !Array.isArray(data.critiques)) {
    throw new Error(data.error || `AI 挑刺团请求失败（HTTP ${res.status}）`);
  }
  return {
    ok: true,
    engine: data.engine === 'llm' ? 'llm' : 'heuristic-fallback',
    model: data.model,
    fallbackReason: data.fallbackReason,
    critiques: data.critiques,
  };
}

/* ==================== F6.4 Favorite Reaction Library ==================== */

function readLocalFavorites(): FavoriteReaction[] {
  try {
    const raw = localStorage.getItem(LS_FAVORITES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as FavoriteReaction[]) : [];
  } catch {
    return [];
  }
}

function writeLocalFavorites(items: FavoriteReaction[]): void {
  try {
    localStorage.setItem(LS_FAVORITES_KEY, JSON.stringify(items.slice(0, 120)));
  } catch {
    // ignore storage quota errors
  }
}

export async function listFavoriteReactions(): Promise<FavoriteReaction[]> {
  try {
    const res = await fetch('/__synapse/workbench/favorites');
    if (res.ok) {
      const data = (await res.json()) as { storage?: string; favorites?: FavoriteReaction[] };
      if (data.storage === 'sqlite' && Array.isArray(data.favorites)) {
        writeLocalFavorites(data.favorites);
        return data.favorites;
      }
    }
  } catch {
    // fallback
  }
  return readLocalFavorites();
}

export async function saveFavoriteReaction(item: FavoriteReaction): Promise<FavoriteReaction[]> {
  const local = [item, ...readLocalFavorites().filter((f) => f.id !== item.id)];
  writeLocalFavorites(local);
  try {
    const res = await fetch('/__synapse/workbench/favorites', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(item),
    });
    if (res.ok) {
      return await listFavoriteReactions();
    }
  } catch {
    // fallback
  }
  return local;
}

export async function deleteFavoriteReaction(id: string): Promise<FavoriteReaction[]> {
  const local = readLocalFavorites().filter((f) => f.id !== id);
  writeLocalFavorites(local);
  try {
    await fetch(`/__synapse/workbench/favorites/${encodeURIComponent(id)}`, { method: 'DELETE' });
  } catch {
    // fallback
  }
  return local;
}

/* ==================== F3.3 Global Batch Natural-Language Command ==================== */

export async function runBatchCommand(
  params: {
    instruction: string;
    scale: ScaleTier;
    graph: WorkbenchGraph;
    issues: PrecheckIssue[];
    scaleAlerts: ScaleAlert[];
  },
  signal?: AbortSignal,
): Promise<BatchCommandResult> {
  const res = await fetch('/__synapse/workbench/batch-command', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({
      instruction: params.instruction,
      scale: params.scale,
      molecules: Object.values(params.graph.molecules).map((m) => ({
        id: m.id,
        name: m.name,
        smiles: m.smiles,
        role: m.role,
      })),
      reactions: Object.values(params.graph.reactions).map((r) => ({
        id: r.id,
        name: r.name,
        description: r.description,
        inputIds: r.inputIds,
        outputId: r.outputId,
        status: r.status,
        estimatedSteps: r.estimatedSteps,
        conditions: r.conditions,
        manualNotes: r.manualNotes,
      })),
      issues: params.issues,
      scaleAlerts: params.scaleAlerts,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as Partial<BatchCommandResult> & { error?: string };
  if (!res.ok || !Array.isArray(data.suggestions)) {
    throw new Error(data.error || `批量指令执行失败（HTTP ${res.status}）`);
  }
  return {
    ok: true,
    engine: data.engine === 'llm' ? 'llm' : 'rule-batch',
    model: data.model,
    summary: data.summary || '',
    matchedReactionIds: Array.isArray(data.matchedReactionIds) ? data.matchedReactionIds : [],
    matchedMoleculeIds: Array.isArray(data.matchedMoleculeIds) ? data.matchedMoleculeIds : [],
    suggestions: data.suggestions,
  };
}
