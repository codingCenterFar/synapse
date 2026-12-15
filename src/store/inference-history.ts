import { validateInput } from '../lib/chemistry';
import { validateOptions, validateResult } from '../services/inference';
import type { InferenceOptions, InferenceResult, MoleculeInput } from '../types';

export const HISTORY_PREFIX = 'synapse.inference.batch.v1:';
const LAST_OPENED_KEY = 'synapse.inference.last-opened.v1';
export type HistoryStorage = Pick<Storage, 'getItem' | 'setItem' | 'key' | 'length'>;
const batchStatuses = ['running', 'succeeded', 'failed', 'cancelled', 'interrupted', 'unavailable'] as const;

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
}

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const isDate = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));
const isStatus = (value: unknown): value is InferenceBatch['status'] => batchStatuses.some((status) => status === value);
const isStrategy = (value: unknown): value is InferenceOptions['strategy'] => value === 'balanced' || value === 'shortest' || value === 'available';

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
  return {
    id, input: batchInput, options: batchOptions, source, startedAt, finishedAt,
    status: status === 'running' ? 'interrupted' : status,
    result: batchResult, adoptedRouteId, adoptedAt, error, lastOpenedAt,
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
