import { validateInput } from '../lib/chemistry';
import { validateOptions, validateResult } from '../services/inference';
import type { InferenceOptions, InferenceResult, MoleculeInput } from '../types';
import { readCouncilReceipt, type CouncilReceipt } from '../parallel/council-checkpoint';
import { strategies, type Strategy } from '../parallel/types';

export const HISTORY_PREFIX = 'synapse.inference.batch.v1:';
const LAST_OPENED_KEY = 'synapse.inference.last-opened.v1';
export type HistoryStorage = Pick<Storage, 'getItem' | 'setItem' | 'key' | 'length'>;
const batchStatuses = ['running', 'succeeded', 'failed', 'cancelled', 'interrupted', 'unavailable'] as const;

export interface ResearchBranch {
  id: string;
  name: string;
  parentId: string;
  createdAt: string;
  routeId?: string;
  draftId?: string;
  /** Only the original parallel branch has this marker. Later forks are ordinary descendants. */
  study?: {
    startedAt: string;
    branchId: string;
    revision: number;
    preferred?: number;
    exploration?: number;
    agentPick?: number;
    strategy?: Strategy;
    council?: CouncilReceipt;
    /** Earliest ancestor first. Each reference is scoped to this study and a frozen revision. */
    ancestors?: {id:string;revision:number}[];
    /** Locally composed labels, never the raw research prompt or chat transcript. */
    decision?: string;
    recommended?: boolean;
    limit?: number;
    constraint?: { name: string; mode: 'buy' | 'exclude' | 'stock' };
  };
}
export interface RouteAdoption { routeId: string; at: string }

export interface InferenceBatch {
  id: string;
  input: MoleculeInput;
  options: InferenceOptions;
  source: InferenceResult['source'];
  startedAt: string;
  finishedAt: string | null;
  status: typeof batchStatuses[number];
  result: InferenceResult | null;
  adoptedRouteId: string | null;
  adoptedAt: string | null;
  error: string | null;
  lastOpenedAt: number | null;
  branch?: ResearchBranch;
  adoptions?: RouteAdoption[];
}

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const isDate = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));
const isStatus = (value: unknown): value is InferenceBatch['status'] => batchStatuses.some((status) => status === value);
const isStrategy = (value: unknown): value is InferenceOptions['strategy'] => value === 'balanced' || value === 'shortest' || value === 'available';
const isBranchId = (value: unknown): value is string => typeof value === 'string' && /^[A-H]$/.test(value);

function readAncestors(value: unknown, child: string) {
  if (!Array.isArray(value) || !value.length || value.length > 7) return;
  const ancestors: { id: string; revision: number }[] = [];
  for (const item of value) {
    if (
      !isRecord(item) ||
      !isBranchId(item.id) ||
      item.id >= child ||
      item.id <= (ancestors.at(-1)?.id ?? '') ||
      typeof item.revision !== 'number' ||
      !Number.isSafeInteger(item.revision) ||
      item.revision < 1
    )
      return;
    ancestors.push({ id: item.id, revision: item.revision });
  }
  return ancestors;
}

function readOrigin(
  raw: unknown,
  result: InferenceResult,
  options: InferenceOptions,
): ResearchBranch | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.id !== 'string' ||
    !/^branch:[a-f\d-]{36}$/i.test(raw.id) ||
    typeof raw.parentId !== 'string' ||
    !raw.parentId ||
    raw.parentId === raw.id ||
    !isDate(raw.createdAt) ||
    typeof raw.name !== 'string' ||
    !raw.name.trim() ||
    raw.name.length > 80 ||
    /\p{Cc}/u.test(raw.name) ||
    (raw.routeId !== undefined && !result.routes.some((r) => r.id === raw.routeId)) ||
    (raw.draftId !== undefined && (typeof raw.draftId !== 'string' || !raw.draftId))
  )
    return;
  const study = raw.study;
  let parallel: ResearchBranch['study'];
  if (
    isRecord(study) &&
    raw.parentId.startsWith('parallel:') &&
    isDate(study.startedAt) &&
    isBranchId(study.branchId) &&
    typeof study.revision === 'number' &&
    Number.isSafeInteger(study.revision) &&
    study.revision > 0
  ) {
    const { preferred, exploration, agentPick, constraint, limit, strategy, decision, recommended } = study;
    parallel = { startedAt: study.startedAt, branchId: study.branchId, revision: study.revision };
    const ancestors = readAncestors(study.ancestors, study.branchId);
    if (ancestors) parallel.ancestors = ancestors;
    if (
      typeof strategy === 'string' &&
      Object.hasOwn(strategies, strategy) &&
      options.strategy === (strategy === 'available' || strategy === 'shortest' ? strategy : 'balanced')
    )
      parallel.strategy = strategy as Strategy;
    const council = readCouncilReceipt(study.council, parallel.strategy);
    if (council && result.source === 'api') parallel.council = council;
    if (typeof decision === 'string' && decision.length <= 320 && !/\p{Cc}/u.test(decision))
      parallel.decision = decision;
    // A stale or malformed discussion summary cannot vouch for a recommendation.
    // Older receipts did not record the latest check separately.
    if (
      recommended === true &&
      (study.council === undefined ||
        (parallel.council &&
          parallel.council.latest !== 'conflict' &&
          (!parallel.council.conflicts || parallel.council.conflicts < parallel.council.checks)))
    )
      parallel.recommended = true;
    const isSelection = (index: unknown): index is number =>
      typeof index === 'number' &&
      Number.isSafeInteger(index) &&
      index > 0 &&
      !!raw.routeId &&
      result.routes[index - 1]?.id === raw.routeId;
    if (exploration === undefined && agentPick === undefined && isSelection(preferred))
      parallel.preferred = preferred;
    if (exploration === undefined && preferred === undefined && isSelection(agentPick))
      parallel.agentPick = agentPick;
    if (
      (study.branchId !== 'A' || parallel.strategy) &&
      preferred === undefined &&
      agentPick === undefined &&
      isSelection(exploration) &&
      options.strategy !== 'balanced'
    ) {
      const picked = result.routes[exploration - 1];
      const metric = options.strategy === 'shortest' ? 'steps' : 'availability';
      if (
        result.routes.some(
          (route) =>
            route !== picked &&
            route[metric] === picked[metric] &&
            route.model?.solved === picked.model?.solved,
        )
      )
        parallel.exploration = exploration;
    }
    if (typeof limit === 'number' && Number.isInteger(limit) && limit > 0 && limit <= 12)
      parallel.limit = limit;
    if (
      isRecord(constraint) &&
      typeof constraint.name === 'string' &&
      (constraint.mode === 'buy' || constraint.mode === 'exclude' || constraint.mode === 'stock')
    )
      parallel.constraint = { name: constraint.name, mode: constraint.mode };
  }
  return {
    id: raw.id,
    name: raw.name,
    createdAt: raw.createdAt,
    parentId: raw.parentId,
    ...(typeof raw.routeId === 'string' && { routeId: raw.routeId }),
    ...(typeof raw.draftId === 'string' && { draftId: raw.draftId }),
    ...(parallel && { study: parallel }),
  };
}

function readBatch(value: unknown, id: string): InferenceBatch {
  if (!isRecord(value)) throw new Error('批次内容无效。');
  const { input, options, source, startedAt, finishedAt, status, result, adoptedRouteId, adoptedAt, error, lastOpenedAt } = value;
  if (!id || id !== value.id || !isDate(startedAt) || (finishedAt !== null && !isDate(finishedAt)) ||
      !isStatus(status) || (source !== 'demo' && source !== 'api') || (adoptedRouteId !== null && typeof adoptedRouteId !== 'string') ||
      (adoptedAt !== null && !isDate(adoptedAt)) || (error !== null && typeof error !== 'string') ||
      (lastOpenedAt !== null && (typeof lastOpenedAt !== 'number' || !Number.isSafeInteger(lastOpenedAt) || lastOpenedAt >= Number.MAX_SAFE_INTEGER || lastOpenedAt < 0))) {
    throw new Error('批次记录无效。');
  }
  if (!isRecord(input) || typeof input.smiles !== 'string' || (input.mode !== 'molecule' && input.mode !== 'reaction') ||
      (input.targetSmiles !== undefined && typeof input.targetSmiles !== 'string') ||
      (input.name !== undefined && typeof input.name !== 'string') || (input.molfile !== undefined && typeof input.molfile !== 'string')) {
    throw new Error('批次目标无效。');
  }
  const batchInput: MoleculeInput = {
    mode: input.mode, smiles: input.smiles,
    ...(typeof input.targetSmiles === 'string' ? { targetSmiles: input.targetSmiles } : {}),
    ...(typeof input.name === 'string' ? { name: input.name } : {}),
    ...(typeof input.molfile === 'string' ? { molfile: input.molfile } : {}),
  };
  if (!isRecord(options) || typeof options.maxRoutes !== 'number' || typeof options.maxSteps !== 'number' || !isStrategy(options.strategy)) {
    throw new Error('批次设置无效。');
  }
  const batchOptions = { maxRoutes: options.maxRoutes, maxSteps: options.maxSteps, strategy: options.strategy };
  validateOptions(batchOptions);
  let batchResult: InferenceResult | null = null;
  if (status === 'succeeded') {
    if (!isRecord(result) || result.source !== source || finishedAt === null || lastOpenedAt === null) throw new Error('批次结果无效。');
    batchResult = { ...validateResult(result, validateInput(batchInput, { requireProductChoice: false })), source };
    if (adoptedRouteId !== null && !batchResult.routes.some((route) => route.id === adoptedRouteId)) {
      throw new Error('采用路线与批次结果不一致。');
    }
  } else if (result !== null || adoptedRouteId !== null || lastOpenedAt !== null) {
    throw new Error('批次状态与结果不一致。');
  }
  if ((adoptedRouteId === null) !== (adoptedAt === null)) throw new Error('采用记录无效。');
  // Legacy records have only a current choice. Ignore corrupt optional
  // history rather than losing an otherwise valid inference result.
  const branch = batchResult && readOrigin(value.branch, batchResult, batchOptions);
  const adoptions = batchResult && Array.isArray(value.adoptions)
    ? value.adoptions.flatMap(item => isRecord(item) && typeof item.routeId === 'string' &&
        batchResult?.routes.some(route => route.id === item.routeId) && isDate(item.at)
        ? [{ routeId: item.routeId, at: item.at }] : []) : [];
  return {
    id, input: batchInput, options: batchOptions, source, startedAt, finishedAt,
    status: status === 'running' ? 'interrupted' : status,
    result: batchResult, adoptedRouteId, adoptedAt, error, lastOpenedAt,
    ...(branch && { branch }), ...(adoptions.length && { adoptions }),
  };
}

export function loadHistory(storage?: HistoryStorage): { history: InferenceBatch[]; message: string | null } {
  const history: InferenceBatch[] = [];
  let message: string | null = null;
  if (!storage) return { history, message: '本地存储不可用，推理历史仅在当前页面保留。' };
  try {
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index);
      if (!key?.startsWith(HISTORY_PREFIX)) continue;
      try {
        const json = storage.getItem(key);
        if (json !== null) history.push(readBatch(JSON.parse(json), key.slice(HISTORY_PREFIX.length)));
      } catch {
        message = '部分推理记录无法读取，其他批次仍可打开。';
      }
    }
  } catch {
    message = '推理历史未能完整读取。';
  }
  try {
    const opened: unknown = JSON.parse(storage.getItem(LAST_OPENED_KEY) ?? 'null');
    if (isRecord(opened) && typeof opened.at === 'number' && Number.isSafeInteger(opened.at) && opened.at < Number.MAX_SAFE_INTEGER) {
      const batch = history.find((record) => record.id === opened.id && record.result);
      if (batch) batch.lastOpenedAt = Math.max(batch.lastOpenedAt ?? 0, opened.at);
    }
  } catch {
    message = '未能恢复上次打开的推理批次。';
  }
  history.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  return { history, message };
}

export function saveBatch(storage: HistoryStorage, batch: InferenceBatch): void {
  storage.setItem(HISTORY_PREFIX + batch.id, JSON.stringify(batch));
}

export function readStoredBatch(storage: HistoryStorage, id: string): InferenceBatch | null {
  try {
    const json = storage.getItem(HISTORY_PREFIX + id);
    return json === null ? null : readBatch(JSON.parse(json), id);
  } catch {
    return null;
  }
}

export function saveLastOpened(storage: HistoryStorage, id: string, at: number): void {
  storage.setItem(LAST_OPENED_KEY, JSON.stringify({ id, at }));
}
