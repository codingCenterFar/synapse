import { create } from 'zustand';
import { swapEditingContext } from '../assistant/continuity';
import { checkpoint } from '../research-lens/history-revisions';
import { attachEvidence } from '../evidence/record';
import type { EvidenceBundle } from '../evidence/types';
import { assertWorkflowCapacity, emptyWorkflow, importWorkflow, serializeWorkflow } from './adapter';
import { createBoundaryNode, createOperationNode, createPlatformNode } from './catalog';
import { assertExperimentBytes, createExperimentSerializer, DRAFTS_KEY, emptyExperiment, readDraftLibrary, restoreExperiment, writeDraftLibrary, type ExperimentMetadata, type ExperimentRecord } from './experiment';
import type { ManualStockEntry } from './materials';
import type { ReviewedEdit } from './experiment';
import { formatScenarioHandoffNotes, routeLinksMatch } from './route-link';
import { connectionError } from './validation';
import type { SavedWorkflowTemplate, WorkflowDocument, WorkflowNodeData, WorkflowRouteLink } from './types';

export const TEMPLATES_KEY = 'synapse.workflow.templates.v2';
type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;
type MetadataPatch = Partial<Pick<ExperimentMetadata, 'name' | 'owner' | 'project' | 'purpose' | 'notes'>>;
interface WorkflowState extends ExperimentRecord {
  drafts: ExperimentRecord[];
  past: WorkflowDocument[];
  future: WorkflowDocument[];
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  templates: SavedWorkflowTemplate[];
  storageMessage: string;
  lastSavedAt: string | null;
  hasUnsavedChanges: boolean;
  previewLayout?: {documentId: string; split: boolean; theme: 'light'|'dark'};
  previewExperiment: (document: WorkflowDocument, selected: string, split: boolean, theme: 'light'|'dark') => void;
  createDraft: (route?: WorkflowRouteLink) => string | null;
  openDraft: (id: string, discardUnsaved?: boolean) => string | null;
  importExperiment: (record: ExperimentRecord) => string | null;
  relinkDraft: (id: string, route: WorkflowRouteLink, expectedDocument?: WorkflowDocument) => string | null;
  applyTemplate: (document: WorkflowDocument) => string | null;
  newFromTemplate: (document: WorkflowDocument) => string | null;
  patchMetadata: (patch: MetadataPatch) => string | null;
  setManualStock: (id: string, entry: ManualStockEntry) => string | null;
  rename: (name: string) => void;
  add: (type: 'operation' | 'platform' | 'start' | 'end', code: string, position: { x: number; y: number }, values?: Record<string,unknown>) => void;
  reparent: (id: string, parentId: string) => string | null;
  resizePlatform: (id: string, size: { width: number; height: number; x?: number; y?: number }) => void;
  patchNode: (id: string, patch: Partial<WorkflowNodeData>) => void;
  setParameter: (id: string, key: string, value: unknown) => void;
  moveNode: (id: string, position: { x: number; y: number }) => void;
  setPositions: (positions: Record<string, { x: number; y: number }>) => void;
  select: (nodeId: string | null, edgeId?: string | null) => void;
  connect: (source: string, target: string) => string | null;
  remove: (nodeIds: string[], edgeIds?: string[]) => void;
  duplicate: (id: string) => void;
  undo: () => void;
  redo: () => void;
  saveDraft: () => string | null;
  submitReviewed: (expected: ExperimentRecord, edit: ReviewedEdit) => string | null;
  saveEvidence: (expected: WorkflowDocument, evidence: EvidenceBundle) => string | null;
  saveTemplate: (name: string) => string | null;
  deleteTemplate: (id: string) => void;
}

function workflowWithoutMappings(document: WorkflowDocument): WorkflowDocument {
  return { ...document, nodes: document.nodes.map((node) => {
    if (node.data.reactionId === undefined) return node;
    const { reactionId: _, ...data } = node.data;
    return { ...node, data };
  }) };
}

const errorMessage = (error: unknown) => error instanceof Error ? error.message : '无法保存草稿。';
const unsavedMessage = '当前实验有未保存的更改。请先保存或导出，通过「打开草稿」也可恢复已保存版本。';
const newerDraftMessage = '此实验已在另一页面更新。当前改动保留在此页，可先导出，再打开最新草稿。';

function readTemplates(storage: StorageLike): { templates: SavedWorkflowTemplate[]; warning: string } {
  const value = storage.getItem(TEMPLATES_KEY) ?? storage.getItem('synapse.workflow.templates.v1');
  if (value === null) return { templates: [], warning: '' };
  const raw = JSON.parse(value);
  if (!Array.isArray(raw)) throw new Error('模板列表格式无效。');
  const templates: SavedWorkflowTemplate[] = [];
  let warning = '';
  for (const item of raw) {
    try {
      if (!item || typeof item.id !== 'string' || typeof item.name !== 'string' || typeof item.savedAt !== 'string' ||
          templates.some((existing) => existing.id === item.id)) throw new Error('模板项格式无效。');
      templates.push({ id: item.id, name: item.name, savedAt: item.savedAt, document: importWorkflow(item.document) });
    } catch { warning = '部分本地模板无法恢复，已保留可用模板。'; }
  }
  return { templates, warning };
}

export function createWorkflowStore(storage?: StorageLike) {
  let initial = emptyExperiment(emptyWorkflow());
  let drafts: ExperimentRecord[] = [];
  let knownLibrary: string | null = null;
  let templates: SavedWorkflowTemplate[] = [];
  let storageMessage = '';
  let initialSaved: string | null = null;
  if (storage) {
    try {
      knownLibrary = storage.getItem(DRAFTS_KEY);
      const library = readDraftLibrary(storage, knownLibrary);
      drafts = library.drafts;
      // A background archive may have added drafts before the user opened any.
      const active = library.activeId ? drafts.find(({ document }) => document.id === library.activeId) ?? drafts[0] : undefined;
      if (active) { initial = active; initialSaved = active.document.updatedAt; }
      storageMessage = library.message;
    } catch { storageMessage = '本地草稿无法恢复。你仍可载入已有模板或导入 JSON。'; }
    try {
      const saved = readTemplates(storage);
      templates = saved.templates;
      storageMessage = saved.warning || storageMessage;
    } catch { storageMessage = '未能恢复部分本地记录，当前内容仍可编辑；请从导出的 JSON 恢复。'; }
  }
  return create<WorkflowState>((set, get) => {
    const serialize = createExperimentSerializer();
    let observedDrafts = drafts;
    let lastPersisted = initialSaved ? initial : undefined;
    let lastCheckpoint = 0;
    let normalizedLastPersisted: string | undefined;
    const rememberPersisted = (record: ExperimentRecord) => {
      lastPersisted = record;
      normalizedLastPersisted = undefined;
    };
    const activeRecord = (): ExperimentRecord => {
      const { document, metadata, stocks } = get();
      return { document, metadata, stocks };
    };
    const latestDrafts = (): ExperimentRecord[] => {
      if (storage) {
        const raw = storage.getItem(DRAFTS_KEY);
        if (raw !== knownLibrary) {
          observedDrafts = readDraftLibrary(storage, raw).drafts;
          knownLibrary = raw;
        }
      }
      return observedDrafts;
    };
    const write = (next: ExperimentRecord[], activeId: string): string | null => {
      if (!storage) return '本地存储不可用，请导出 JSON 保留实验。';
      try {
        knownLibrary = writeDraftLibrary(storage, next, activeId, serialize);
        observedDrafts = next;
        return null;
      }
      catch { return '本地存储空间不足或被禁用，请导出 JSON 保留实验。'; }
    };
    const upsert = (library: ExperimentRecord[], record: ExperimentRecord) => [record, ...library.filter(({ document }) => document.id !== record.document.id)];
    const report = (message: string): string => { set({ storageMessage: message }); return message; };
    const checkCapacity = (record: ExperimentRecord): void => {
      assertWorkflowCapacity(record.document.nodes, record.document.edges);
      assertExperimentBytes(serialize(record).bytes);
    };
    const editRecord = (record: ExperimentRecord, history?: Pick<WorkflowState, 'past' | 'future'>, atomic = false): string | null => {
      try { checkCapacity(record); }
      catch (error) { return atomic ? errorMessage(error) : report(errorMessage(error)); }
      let library = get().drafts;
      let error: string | null;
      try {
        library = latestDrafts();
        const saved = library.find(({ document }) => document.id === record.document.id);
        // Records read from another tab are normalized on load, even when that tab only edited a different draft.
        const unchanged = lastPersisted === saved || (lastPersisted && saved &&
          (normalizedLastPersisted ??= serialize(restoreExperiment(lastPersisted)).json) === serialize(saved).json);
        if (!unchanged) error = newerDraftMessage;
        else {
          const next = upsert(library, record);
          error = write(next, record.document.id);
          if (!error) {
            library = next;
            rememberPersisted(record);
            // Never write an experiment for each keystroke into the timeline.
            // Preserve the state before a group of edits or a confirmed action.
            if (saved && saved.document !== record.document && (atomic || Date.now() - lastCheckpoint > 30000)) {
              checkpoint(storage, saved);
              lastCheckpoint = Date.now();
            }
            if (atomic || saved?.document === record.document) checkpoint(storage, record);
          }
        }
      }
      catch { error = '本地草稿库暂不可读，请导出 JSON 保留实验。'; }
      // The assistant owns a separate, retryable preview. Do not replace a
      // manually edited record, its undo history or its status on failure.
      if (atomic && error) return error === newerDraftMessage
        ? '另一页面已更新此实验。请重新打开最新草稿后再核对。'
        : '本地存储不可用，请检查浏览器空间和权限后重试。';
      set({ ...record, ...history, drafts: library, lastSavedAt: error ? null : record.document.updatedAt, hasUnsavedChanges: !!error, storageMessage: error ?? '' });
      return error;
    };
    // Basic information is outside graph undo. Keep its title when
    // undoing graph changes, up to the preceding explicit graph rename.
    const metadataHistory = (name: string) => {
      const { document, past, future } = get();
      if (name === document.name) return;
      function retitle(stack: WorkflowDocument[]) {
        let active = true;
        return stack.map(item => {
          active = active && item.name === document.name;
          return active ? { ...item, name } : item;
        });
      }
      return { past: retitle([...past].reverse()).reverse(), future: retitle(future) };
    };
    const commit = (document: WorkflowDocument): string | null => {
      const record = activeRecord();
      const timestamp = new Date().toISOString();
      const metadata = record.metadata.name === document.name ? record.metadata : { ...record.metadata, name: document.name, updatedAt: timestamp };
      return editRecord({ ...record, document: { ...document, updatedAt: timestamp }, metadata }, { past: [...get().past, record.document].slice(-60), future: [] });
    };
    const activate = (record: ExperimentRecord, library: ExperimentRecord[], message = '') => {
      rememberPersisted(record);
      lastCheckpoint = 0;
      set({
        ...record, drafts: library, lastSavedAt: record.document.updatedAt, hasUnsavedChanges: false, storageMessage: message, previewLayout: undefined,
        past: [], future: [], selectedNodeId: null, selectedEdgeId: null,
      });
    };
    const saveNew = (record: ExperimentRecord, existing: ExperimentRecord[]): string | null => {
      checkCapacity(record);
      const next = upsert(existing, record);
      const error = write(next, record.document.id);
      if (error) return report(error);
      activate(record, next);
      return null;
    };
    const updateTemplates = (change: (saved: SavedWorkflowTemplate[]) => SavedWorkflowTemplate[]) => {
      if (!storage) return '本地存储不可用，无法保存模板；请导出 JSON。';
      try {
        const next = change(readTemplates(storage).templates);
        storage.setItem(TEMPLATES_KEY, JSON.stringify(next));
        set({ templates: next });
        return null;
      } catch { return '保存模板失败，本地模板暂不可读、存储空间不足或存储被禁用。'; }
    };
    return {
      ...initial, drafts, templates, storageMessage, lastSavedAt: initialSaved, hasUnsavedChanges: false, past: [], future: [], selectedNodeId: null, selectedEdgeId: null,
      previewExperiment: (document, selected, split, theme) => {
        if (get().hasUnsavedChanges) throw Error(unsavedMessage);
        if (!document.accs || !document.nodes.some(n=>n.id===selected && n.data.kind==='operation' && n.accsNode))
          throw Error('找不到要展示的企业实验操作。');
        // A preview is an independent in-memory document. Only an explicit
        // save or a subsequent edit creates its first persisted draft.
        const record = emptyExperiment({...document,id:emptyWorkflow().id});
        checkCapacity(record);
        lastPersisted=undefined;
        normalizedLastPersisted=undefined;
        set({...record, past:[],future:[],selectedEdgeId:null,selectedNodeId:selected,
          lastSavedAt:null,hasUnsavedChanges:false,
          previewLayout:{documentId:record.document.id,split,theme}});
      },
      createDraft: (route) => {
        if (get().hasUnsavedChanges) return report(unsavedMessage);
        try {
          const clonedRoute = structuredClone(route);
          const draftName = clonedRoute?.scenarioBranch
            ? `${clonedRoute.target.name} · ${clonedRoute.scenarioBranch.branchName}`.slice(0, 80)
            : clonedRoute?.target.name || undefined;
          const handoff = clonedRoute?.scenarioBranch
            ? formatScenarioHandoffNotes(clonedRoute.scenarioBranch)
            : null;
          const doc = {
            ...emptyWorkflow(draftName),
            ...(handoff ? { description: handoff.purpose, notices: handoff.notices } : {}),
            route: clonedRoute,
          };
          const record = emptyExperiment(doc);
          if (handoff) {
            record.metadata.purpose = handoff.purpose;
            record.metadata.notes = handoff.notes;
          }
          return saveNew(record, latestDrafts());
        }
        catch (error) { return report(errorMessage(error)); }
      },
      openDraft: (id, discardUnsaved = false) => {
        if (get().hasUnsavedChanges && !discardUnsaved) return report(unsavedMessage);
        try {
          const library = latestDrafts();
          const draft = library.find(({ document }) => document.id === id);
          if (!draft) return report('找不到这份草稿。');
          const error = write(library, id);
          activate(draft, library, error ? '已打开草稿。本地存储不可写，刷新可能返回先前实验。' : '');
          return null;
        } catch (error) { return report(errorMessage(error)); }
      },
      importExperiment: (raw) => {
        if (get().hasUnsavedChanges) return report(unsavedMessage);
        try {
          const record = restoreExperiment(raw);
          const library = latestDrafts();
          if (library.some(({ document }) => document.id === record.document.id)) {
            const id = emptyWorkflow().id;
            record.document.id = id;
            record.metadata.workflowId = id;
          }
          return saveNew(record, library);
        } catch (error) { return report(errorMessage(error)); }
      },
      relinkDraft: (id, route, expectedDocument) => {
        if (get().hasUnsavedChanges) return report(unsavedMessage);
        try {
          const library = latestDrafts();
          const draft = library.find(({ document }) => document.id === id);
          if (!draft) return report('找不到要关联的实验草稿。');
          if (expectedDocument && serializeWorkflow(draft.document) !== serializeWorkflow(expectedDocument)) {
            set({ drafts: library });
            return report('草稿已更新。请重新查看受影响的反应映射。');
          }
          if (routeLinksMatch(draft.document.route, route)) return get().openDraft(id);
          const document = { ...workflowWithoutMappings(draft.document), route: structuredClone(route), updatedAt: new Date().toISOString() };
          const error = saveNew({ ...draft, document }, library);
          if (!error) checkpoint(storage, draft);
          return error;
        } catch (error) { return report(errorMessage(error)); }
      },
      applyTemplate: (template) => {
        const current = get().document;
        const graph = workflowWithoutMappings(structuredClone(template));
        const error = commit({ ...graph, id: current.id, name: current.name, route: current.route });
        if (get().document.nodes === graph.nodes) set({ selectedNodeId: null, selectedEdgeId: null });
        return error;
      },
      newFromTemplate: (template) => {
        if (get().hasUnsavedChanges) return report(unsavedMessage);
        const document = { ...workflowWithoutMappings(structuredClone(template)), id: emptyWorkflow().id, route: undefined, updatedAt: new Date().toISOString() };
        try { return saveNew(emptyExperiment(importWorkflow(document)), latestDrafts()); }
        catch (error) { return report(errorMessage(error)); }
      },
      patchMetadata: (patch) => {
        const record = activeRecord();
        const timestamp = new Date().toISOString();
        const name = patch.name ?? record.document.name;
        return editRecord({ ...record, document: { ...record.document, name, updatedAt: timestamp }, metadata: { ...record.metadata, ...patch, name, updatedAt: timestamp } }, metadataHistory(name));
      },
      setManualStock: (id, entry) => {
        const record = activeRecord();
        return editRecord({ ...record, document: { ...record.document, updatedAt: new Date().toISOString() }, stocks: { ...record.stocks, [id]: entry } });
      },
      rename: (name) => commit({ ...get().document, name }),
      add: (type, code, position, values) => {
        const doc = get().document;
        if ((type === 'start' || type === 'end') && doc.nodes.some((node) => node.data.kind === type)) throw new Error(`流程中已经有${type === 'start' ? '开始' : '结束'}节点。`);
        const node = type === 'operation' ? createOperationNode(code, position) : type === 'platform' ? createPlatformNode(Number(code), position) : createBoundaryNode(type, position);
        let nodes = [...doc.nodes];
        if (type === 'operation') {
          if (values) {
            for (const {key} of node.data.fields) {
              if (Object.hasOwn(values,key)) node.data.parameters[key]=structuredClone(values[key]);
            }
          }
          const selected = nodes.find((item) => item.id === get().selectedNodeId);
          let parent = selected?.data.kind === 'platform' && selected.data.platformId === node.data.platformId ? selected : selected?.parentId ? nodes.find((item) => item.id === selected.parentId && item.data.platformId === node.data.platformId) : undefined;
          if (!parent) parent = nodes.find((item) => item.data.kind === 'platform' && item.data.platformId === node.data.platformId && position.x >= item.position.x && position.x <= item.position.x + (item.width ?? 320) && position.y >= item.position.y && position.y <= item.position.y + (item.height ?? 260));
          if (!parent) { parent = createPlatformNode(node.data.platformId, position); nodes = [parent, ...nodes]; }
          const siblings = nodes.filter((item) => item.parentId === parent!.id);
          node.parentId = parent.id; node.extent = 'parent'; node.position = { x: 36, y: 70 + siblings.length * 160 };
          const height = Math.max(parent.height ?? 260, node.position.y + 148);
          nodes = nodes.map((item) => item.id === parent!.id ? { ...item, height, style: { width: item.width ?? 320, height } } : item);
        }
        commit({ ...doc, nodes: [...nodes, node].sort((a, b) => Number(!!a.parentId) - Number(!!b.parentId)) });
        if (get().document.nodes.includes(node)) set({ selectedNodeId: node.id, selectedEdgeId: null });
      },
      reparent: (id, parentId) => {
        const doc = get().document;
        const node = doc.nodes.find((item) => item.id === id), parent = doc.nodes.find((item) => item.id === parentId);
        if (!node || node.data.kind !== 'operation' || !parent || parent.data.kind !== 'platform') return '请选择有效的平台容器。';
        if (node.data.platformId !== parent.data.platformId) return '该操作只能归属于同类型的平台容器。';
        if (node.parentId === parentId) return null;
        const y = 70 + doc.nodes.filter((item) => item.parentId === parentId).length * 160;
        const height = Math.max(parent.height ?? 260, y + 148);
        return commit({ ...doc, nodes: doc.nodes.map((item) => item.id === id ? { ...item, parentId, extent: 'parent', position: { x: 36, y } } : item.id === parentId ? { ...item, height, style: { width: item.width ?? 320, height } } : item) });
      },
      resizePlatform: (id, size) => {
        const doc = get().document, parent = doc.nodes.find((item) => item.id === id);
        if (!parent || parent.data.kind !== 'platform') return;
        if (!Number.isFinite(size.width) || !Number.isFinite(size.height)) return;
        const children = doc.nodes.filter((item) => item.parentId === id);
        const width = Math.max(280, Math.min(5000, size.width), ...children.map((item) => item.position.x + 248));
        const height = Math.max(220, Math.min(10000, size.height), ...children.map((item) => item.position.y + 148));
        const position = typeof size.x === 'number' && typeof size.y === 'number' && Number.isFinite(size.x) && Number.isFinite(size.y) ? { x: size.x, y: size.y } : parent.position;
        commit({ ...doc, nodes: doc.nodes.map((item) => item.id === id ? { ...item, position, width, height, style: { width, height } } : item) });
      },
      patchNode: (id, patch) => commit({ ...get().document, nodes: get().document.nodes.map((node) => node.id === id ? { ...node, data: { ...node.data, ...patch } } : node) }),
      setParameter: (id, key, value) => {
        const node = get().document.nodes.find((item) => item.id === id);
        if (!node || !node.data.fields.some((field) => field.key === key)) return;
        get().patchNode(id, { parameters: { ...node.data.parameters, [key]: value } });
      },
      moveNode: (id, position) => {
        const doc = get().document, node = doc.nodes.find((item) => item.id === id);
        if (!node || !Number.isFinite(position.x) || !Number.isFinite(position.y)) return;
        const parent = doc.nodes.find((item) => item.id === node.parentId);
        const next = parent ? { x: Math.max(16, Math.min(position.x, (parent.width ?? 320) - 248)), y: Math.max(58, Math.min(position.y, (parent.height ?? 260) - 148)) } : position;
        if (node.position.x === next.x && node.position.y === next.y) return;
        commit({ ...doc, nodes: doc.nodes.map((item) => item.id === id ? { ...item, position: next } : item) });
      },
      setPositions: (positions) => {
        const doc = get().document;
        const safePositions = Object.fromEntries(doc.nodes.map((node) => {
          let position = positions[node.id] ?? node.position;
          if (!Number.isFinite(position.x) || !Number.isFinite(position.y)) position = node.position;
          const parent = doc.nodes.find((item) => item.id === node.parentId);
          if (parent) position = { x: Math.max(16, Math.min(position.x, (parent.width ?? 320) - 248)), y: Math.max(58, Math.min(position.y, (parent.height ?? 260) - 148)) };
          return [node.id, position];
        }));
        if (!doc.nodes.some((node) => safePositions[node.id].x !== node.position.x || safePositions[node.id].y !== node.position.y)) return;
        commit({ ...doc, nodes: doc.nodes.map((node) => ({ ...node, position: safePositions[node.id] })) });
      },
      select: (nodeId, edgeId = null) => set({ selectedNodeId: nodeId, selectedEdgeId: edgeId }),
      connect: (source, target) => {
        const error = connectionError(get().document, source, target);
        if (error) return error;
        return commit({ ...get().document, edges: [...get().document.edges, { id: `edge-${crypto.randomUUID()}`, source, target }] });
      },
      remove: (nodeIds, edgeIds = []) => {
        const doc = get().document;
        const removed = new Set([...nodeIds, ...doc.nodes.filter((node) => node.parentId && nodeIds.includes(node.parentId)).map((node) => node.id)]);
        const nodes = doc.nodes.filter((node) => !removed.has(node.id));
        const edges = doc.edges.filter((edge) => !edgeIds.includes(edge.id) && !removed.has(edge.source) && !removed.has(edge.target));
        if (nodes.length === doc.nodes.length && edges.length === doc.edges.length) return;
        commit({ ...doc, nodes, edges });
        set({ selectedNodeId: null, selectedEdgeId: null });
      },
      duplicate: (id) => {
        const node = get().document.nodes.find((item) => item.id === id);
        if (!node) return;
        if (node.data.kind === 'start' || node.data.kind === 'end') return;
        const doc = get().document;
        const copy = structuredClone(node); copy.id = `node-${crypto.randomUUID()}`; copy.position = { x: node.position.x + 360, y: node.position.y };
        if (node.data.kind === 'platform') {
          const children = doc.nodes.filter((item) => item.parentId === id).map((item) => ({ ...structuredClone(item), id: `operation-${crypto.randomUUID()}`, parentId: copy.id }));
          const originals = doc.nodes.filter((item) => item.parentId === id);
          const ids = new Map(originals.map((item, index) => [item.id, children[index].id]));
          const internalEdges = doc.edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target)).map((edge) => ({ id: `edge-${crypto.randomUUID()}`, source: ids.get(edge.source)!, target: ids.get(edge.target)! }));
          commit({ ...doc, nodes: [...doc.nodes.filter((item) => !item.parentId), copy, ...doc.nodes.filter((item) => item.parentId), ...children], edges: [...doc.edges, ...internalEdges] });
        } else {
          copy.position = { x: 36, y: 70 + doc.nodes.filter((item) => item.parentId === node.parentId).length * 160 };
          const parent = doc.nodes.find((item) => item.id === node.parentId)!;
          const height = Math.max(parent.height ?? 260, copy.position.y + 148);
          commit({ ...doc, nodes: [...doc.nodes.map((item) => item.id === parent.id ? { ...item, height, style: { width: item.width ?? 320, height } } : item), copy] });
        }
        if (get().document.nodes.includes(copy)) set({ selectedNodeId: copy.id, selectedEdgeId: null });
      },
      undo: () => {
        const { past, document, future } = get(); if (!past.length) return;
        const updatedAt = new Date().toISOString();
        const previous = { ...past[past.length - 1], updatedAt };
        const record = activeRecord();
        const metadata = previous.name === document.name ? record.metadata : { ...record.metadata, name: previous.name, updatedAt };
        editRecord({ ...record, document: previous, metadata }, { past: past.slice(0, -1), future: [document, ...future] });
        if (get().document === previous) set({ selectedNodeId: null, selectedEdgeId: null });
      },
      redo: () => {
        const { past, document, future } = get(); if (!future.length) return;
        const updatedAt = new Date().toISOString();
        const next = { ...future[0], updatedAt };
        const record = activeRecord();
        const metadata = next.name === document.name ? record.metadata : { ...record.metadata, name: next.name, updatedAt };
        editRecord({ ...record, document: next, metadata }, { past: [...past, document], future: future.slice(1) });
        if (get().document === next) set({ selectedNodeId: null, selectedEdgeId: null });
      },
      saveDraft: () => editRecord(activeRecord()),
      submitReviewed: (expected, edit) => {
        const record = activeRecord();
        if (record.document !== expected.document || record.metadata !== expected.metadata || record.stocks !== expected.stocks)
          return '当前草稿已变化，请重新核对。';
        const updatedAt = new Date().toISOString();
        const document = { ...record.document, updatedAt };
        if (edit.kind === 'parameters') {
          const node = document.nodes.find(n => n.id === edit.nodeId && n.data.kind === 'operation');
          if (!node || get().selectedNodeId !== node.id) return '已切换操作，请重新核对。';
          if (edit.link?.reactionId && !document.route?.reactions.some(r => r.id === edit.link?.reactionId))
            return '原关联反应不存在，请重新核对。';
          const data = { ...node.data, parameters: edit.parameters };
          if (edit.link) data.reactionId = edit.link.reactionId;
          document.nodes = document.nodes.map(n => n === node ? { ...node, data } : n);
          return editRecord({ ...record, document }, { past: [...get().past, record.document].slice(-60), future: [] }, true);
        }
        if (edit.kind === 'basic') {
          const metadata = { ...record.metadata, ...edit.patch, updatedAt };
          return editRecord({ ...record, metadata, document: { ...document, name: metadata.name } }, metadataHistory(metadata.name), true);
        }
        if (edit.kind === 'stocks') {
          const stocks = { ...record.stocks };
          for (const [id, item] of Object.entries(edit.stocks)) {
            if (record.stocks[id] !== item) stocks[id] = { ...item, updatedAt };
          }
          return editRecord({ ...record, stocks, document }, undefined, true);
        }
        return editRecord(record, undefined, true);
      },
      saveEvidence: (expected, evidence) => {
        if (get().document !== expected) return '评审草稿已更改，请核对来源后重试。';
        try {
          const previous = activeRecord();
          const error = commit(attachEvidence(expected, evidence));
          if (!error) {
            checkpoint(storage, previous);
            checkpoint(storage, activeRecord());
          }
          return error;
        }
        catch (error) { return errorMessage(error); }
      },
      saveTemplate: (name) => {
        if (!name.trim()) return '请输入模板名称。';
        const document = { ...workflowWithoutMappings(structuredClone(get().document)), name: name.trim(), route: undefined };
        const template = { id: `template-${crypto.randomUUID()}`, name: document.name, savedAt: new Date().toISOString(), document };
        try { checkCapacity(emptyExperiment(document)); }
        catch (error) { return report(errorMessage(error)); }
        const error = updateTemplates((saved) => [...saved, template]);
        return error ? report(error) : null;
      },
      deleteTemplate: (id) => {
        const error = updateTemplates((saved) => saved.filter((item) => item.id !== id));
        if (error) report(error);
      },
    };
  });
}

function browserStorage(): StorageLike | undefined {
  try { return typeof window !== 'undefined' ? window.localStorage : undefined; } catch { return undefined; }
}
export const useWorkflow = createWorkflowStore(browserStorage());
useWorkflow.subscribe((next,previous)=>{
  if(next.document.id!==previous.document.id) swapEditingContext(previous.document,next.document);
});
