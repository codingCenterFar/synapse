import { importWorkflow } from './adapter';
import type { ManualStockEntry } from './materials';
import type { WorkflowDocument, WorkflowNode } from './types';

export const MAX_EXPERIMENT_BYTES = 2 * 1024 * 1024;
export const DRAFTS_KEY = 'synapse.experiment.drafts.v1';
export const LEGACY_DRAFT_KEY = 'synapse.workflow.draft.v2';
const LEGACY_METADATA_KEY = 'synapse.experiment.metadata.v1';
const LEGACY_STOCK_KEY = 'synapse.experiment.material-checks.v1';

export interface ExperimentMetadata {
  workflowId: string;
  name: string;
  owner: string;
  project: string;
  purpose: string;
  notes: string;
  updatedAt: string;
}

export const metadataLimits = { name: 80, owner: 60, project: 120, purpose: 2000, notes: 4000 };
export type ReviewedEdit =
  | { kind: 'basic'; patch: Partial<Pick<ExperimentMetadata, keyof typeof metadataLimits>> }
  | { kind: 'parameters'; nodeId: string; parameters: Record<string, unknown>; link?: { reactionId?: string } }
  | { kind: 'stocks'; stocks: Record<string, ManualStockEntry> }
  | { kind: 'save' };

export interface ExperimentRecord {
  document: WorkflowDocument;
  metadata: ExperimentMetadata;
  stocks: Record<string, ManualStockEntry>;
}

export function emptyExperiment(document: WorkflowDocument): ExperimentRecord {
  return {
    document,
    metadata: { workflowId: document.id, name: document.name, owner: '', project: '', purpose: '', notes: '', updatedAt: '' },
    stocks: {},
  };
}

export function hasExperimentName(name: string): boolean {
  return !!name.trim() && !['未命名实验流程', '未命名实验', '未命名实验草稿'].includes(name.trim());
}

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown) => typeof value === 'string' ? value : '';
const ownsSafeKey = (key: string) => !!key && !['__proto__', 'constructor', 'prototype'].includes(key);

function readMetadata(raw: unknown, document: WorkflowDocument): ExperimentMetadata {
  const base = emptyExperiment(document).metadata;
  if (!isRecord(raw)) return base;
  return { ...base, owner: text(raw.owner), project: text(raw.project), purpose: text(raw.purpose), notes: text(raw.notes), updatedAt: text(raw.updatedAt) };
}

function readStocks(raw: unknown): ExperimentRecord['stocks'] {
  if (!isRecord(raw)) return {};
  const entries: [string, ManualStockEntry][] = [];
  for (const [key, value] of Object.entries(raw)) {
    if (!ownsSafeKey(key) || !isRecord(value) || typeof value.available !== 'string' || typeof value.unit !== 'string') continue;
    entries.push([key, { available: value.available, unit: value.unit, source: 'manual', sourceNote: text(value.sourceNote), updatedAt: text(value.updatedAt) }]);
  }
  return Object.fromEntries(entries);
}

const utf8 = new TextEncoder();
const byteLength = (value: string) => utf8.encode(value).byteLength;

export function assertExperimentBytes(bytes: number): void {
  if (bytes > MAX_EXPERIMENT_BYTES) {
    throw new Error('单份实验草稿最多支持 2 MB。请缩小内容后重试。');
  }
}

export function assertExperimentCapacity(record: ExperimentRecord): void {
  const json = JSON.stringify(record);
  assertExperimentBytes(json.length); // UTF-8 is never shorter than the UTF-16 code unit count.
  if (json.length > MAX_EXPERIMENT_BYTES / 3) assertExperimentBytes(byteLength(json));
}

interface SerializedExperiment { json: string; bytes: number; }

/** Cache immutable store snapshots while keeping the persisted library a single JSON value. */
export function createExperimentSerializer() {
  const records = new WeakMap<ExperimentRecord, SerializedExperiment>();
  const nodes = new WeakMap<WorkflowNode, SerializedExperiment>();
  let lastGraph: { nodes: WorkflowNode[]; serialized: SerializedExperiment } | undefined;
  let lastEdges: { edges: WorkflowDocument['edges']; json: string } | undefined;

  function serializeNodes(graph: WorkflowNode[]): SerializedExperiment {
    if (lastGraph?.nodes === graph) return lastGraph.serialized;
    let bytes = 2 + Math.max(0, graph.length - 1);
    const parts = graph.map((node) => {
      let serialized = nodes.get(node);
      if (!serialized) {
        const json = JSON.stringify(node);
        serialized = { json, bytes: byteLength(json) };
        nodes.set(node, serialized);
      }
      bytes += serialized.bytes;
      return serialized.json;
    });
    const serialized = { json: `[${parts.join(',')}]`, bytes };
    // Only one joined node list is cached. Undo retains old node arrays.
    lastGraph = { nodes: graph, serialized };
    return serialized;
  }

  return (record: ExperimentRecord): SerializedExperiment => {
    const cached = records.get(record);
    if (cached) return cached;
    const { nodes, edges, ...header } = record.document;
    if (lastEdges?.edges !== edges) lastEdges = { edges, json: JSON.stringify(edges) };
    const graph = serializeNodes(nodes);
    const documentHead = JSON.stringify(header);
    const prefix = `{"document":${documentHead.slice(0, -1)},"edges":${lastEdges.json},"nodes":`;
    const suffix = `},"metadata":${JSON.stringify(record.metadata)},"stocks":${JSON.stringify(record.stocks)}}`;
    const serialized = { json: prefix + graph.json + suffix, bytes: byteLength(prefix) + graph.bytes + byteLength(suffix) };
    records.set(record, serialized);
    return serialized;
  };
}

export function restoreExperiment(value: unknown): ExperimentRecord {
  if (!isRecord(value) || !isRecord(value.document) || !isRecord(value.metadata) || !isRecord(value.stocks)) throw new Error('实验草稿格式不完整。');
  if (typeof value.document.id !== 'string' || !value.document.id) throw new Error('实验草稿缺少编号。');
  const document = importWorkflow(value.document);
  if (!document.id || value.metadata.workflowId !== document.id || value.metadata.name !== document.name) throw new Error('实验草稿身份不一致。');
  const metadata = value.metadata;
  if (['owner', 'project', 'purpose', 'notes', 'updatedAt'].some((key) => typeof metadata[key] !== 'string')) throw new Error('实验基本信息格式无效。');
  for (const [key, entry] of Object.entries(value.stocks)) {
    if (!ownsSafeKey(key) || !isRecord(entry) || entry.source !== 'manual' ||
        ['available', 'unit', 'sourceNote', 'updatedAt'].some((field) => typeof entry[field] !== 'string')) throw new Error('手动物料核对记录格式无效。');
  }
  const record = { document, metadata: readMetadata(value.metadata, document), stocks: readStocks(value.stocks) };
  assertExperimentCapacity(record);
  return record;
}

export function readDraftLibrary(storage: Pick<Storage, 'getItem'>, raw = storage.getItem(DRAFTS_KEY)): { drafts: ExperimentRecord[]; activeId: string; message: string } {
  if (raw !== null) {
    const library: unknown = JSON.parse(raw);
    if (!isRecord(library) || library.version !== 1 || typeof library.activeId !== 'string' || !Array.isArray(library.drafts)) throw new Error('草稿库格式无效。');
    const drafts: ExperimentRecord[] = [];
    let message = '';
    for (const value of library.drafts) {
      try {
        const draft = restoreExperiment(value);
        if (drafts.some(({ document }) => document.id === draft.document.id)) throw new Error('草稿编号重复。');
        drafts.push(draft);
      } catch { message = '部分本地草稿无法恢复，已保留可用草稿。'; }
    }
    return { drafts, activeId: library.activeId, message };
  }
  const legacy = storage.getItem(LEGACY_DRAFT_KEY) ?? storage.getItem('synapse.workflow.draft.v1');
  if (!legacy) return { drafts: [], activeId: '', message: '' };
  const document = importWorkflow(JSON.parse(legacy));
  const readLegacy = (key: string): unknown => {
    try { return JSON.parse(storage.getItem(`${key}:${document.id}`) ?? 'null'); }
    catch { return null; }
  };
  const draft = { document, metadata: readMetadata(readLegacy(LEGACY_METADATA_KEY), document), stocks: readStocks(readLegacy(LEGACY_STOCK_KEY)) };
  return { drafts: [draft], activeId: document.id, message: '' };
}

export function writeDraftLibrary(
  storage: Pick<Storage, 'setItem'>,
  drafts: ExperimentRecord[],
  activeId: string,
  serialize: ReturnType<typeof createExperimentSerializer>,
): string {
  const records = drafts.map((draft) => serialize(draft).json);
  const raw = `{"version":1,"activeId":${JSON.stringify(activeId)},"drafts":[${records.join(',')}]}`;
  storage.setItem(DRAFTS_KEY, raw);
  return raw;
}
