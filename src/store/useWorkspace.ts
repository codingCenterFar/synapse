import { create } from 'zustand';
import { EXAMPLES } from '../data/examples';
import { DEMO_ROUTES } from '../data/routes';
import { inferRoutes, isDemoMode } from '../services/inference';
import type { InferenceOptions, InferenceResult, MoleculeInput } from '../types';
import { HISTORY_PREFIX, loadHistory, readStoredBatch, saveBatch, saveLastOpened, type HistoryStorage, type InferenceBatch, type ResearchBranch } from './inference-history';

export interface WorkspaceState {
  step: 'editor' | 'loading' | 'results';
  inferenceSource?:'local'|'demo'|'remote';
  input: MoleculeInput;
  options: InferenceOptions;
  result: InferenceResult | null;
  selectedRouteId: string | null;
  error: string | null;
  history: InferenceBatch[];
  activeBatchId: string | null;
  historyMessage: string | null;
  setInput: (input: MoleculeInput) => void;
  setOptions: (options: Partial<InferenceOptions>) => void;
  runInference: (input: MoleculeInput, source?:'local'|'demo'|'remote') => Promise<void>;
  cancelInference: () => void;
  backToEditor: () => void;
  selectRoute: (id: string) => void;
  openBatch: (id: string) => void;
  openExample: (exampleId:string) => void;
  retainMission: (result: InferenceResult, routeId: string, options: InferenceOptions, saveDraft?: (batch: InferenceBatch) => void) => string;
  retainBranch: (origin: InferenceBatch, branch: ResearchBranch, saveRelated: (batch: InferenceBatch) => void) => InferenceBatch;
  clearError: () => void;
}

const defaultInput: MoleculeInput = { smiles: EXAMPLES[0].smiles, name: EXAMPLES[0].name, mode: 'molecule' };
const defaultOptions: InferenceOptions = { maxRoutes: 3, maxSteps: 6, strategy: 'balanced' };
const unavailableMessage = '本次候选结果超过可用存储容量或未能写入浏览器。';

// Preserve the old demo keys and keep the API namespace distinct even for identical result IDs.
export const missionBatchId = (resultId: string, source: InferenceResult['source'] = 'demo') =>
  source === 'api' ? resultId + '-mission-api' : resultId.replace(/^demo-/, '') + '-mission';

export function createWorkspaceStore(storage?: HistoryStorage & Partial<Pick<Storage, 'removeItem'>>) {
  const { history, message } = loadHistory(storage);
  const initialBatch = history.reduce<InferenceBatch | null>((latest, batch) =>
    batch.result && !(batch.branch?.study && batch.lastOpenedAt === 0) &&
    (!latest || (batch.lastOpenedAt ?? 0) > (latest.lastOpenedAt ?? 0)) ? batch : latest, null);
  const unsavedIds = new Set<string>();
  let activeRequest: { batch: InferenceBatch; controller: AbortController } | null = null;
  let lastOpenedAt = initialBatch?.lastOpenedAt ?? 0;
  const timestamp = () => new Date().toISOString();
  const markOpened = () => {
    lastOpenedAt = Math.max(Date.now(), lastOpenedAt + 1);
    return lastOpenedAt;
  };

  return create<WorkspaceState>((set, get) => {
    function updateBatch(batch: InferenceBatch, state: Partial<WorkspaceState> = {}, compactOnFailure = false) {
      if (storage) {
        try {
          saveBatch(storage, batch);
          unsavedIds.delete(batch.id);
        } catch {
          unsavedIds.add(batch.id);
          if (compactOnFailure) {
            try {
              saveBatch(storage, { ...batch, status: 'unavailable', result: null, lastOpenedAt: null, error: unavailableMessage });
            } catch { /* Preserve previous durable data when even the compact record cannot be saved. */ }
          }
        }
      }
      set((current) => ({
        ...state,
        history: current.history.some((item) => item.id === batch.id)
          ? current.history.map((item) => item.id === batch.id ? batch : item)
          : [batch, ...current.history],
        historyMessage: unsavedIds.size ? '部分推理变更仅在当前页面保留。此前保存的结果仍可恢复。' : message,
      }));
    }

    function cancelActiveRequest() {
      const request = activeRequest;
      if (!request) return;
      activeRequest = null;
      request.controller.abort();
      updateBatch({ ...request.batch, status: 'cancelled', finishedAt: timestamp() });
    }

    return {
      step: initialBatch ? 'results' : 'editor',
      input: initialBatch?.input ?? defaultInput,
      options: initialBatch?.options ?? defaultOptions,
      result: initialBatch?.result ?? null,
      selectedRouteId: initialBatch?.adoptedRouteId ?? null,
      error: null,
      history,
      activeBatchId: initialBatch?.id ?? null,
      historyMessage: message,
      setInput: (input) => {
        cancelActiveRequest();
        set({ input, step: 'editor', error: null });
      },
      setOptions: (options) => set((state) => ({ options: { ...state.options, ...options } })),
      runInference: async (input,source) => {
        cancelActiveRequest();
        const controller = new AbortController();
        const batch: InferenceBatch = {
          id: crypto.randomUUID(), input: { ...input }, options: { ...get().options }, source: source==='demo'||(!source&&isDemoMode()) ? 'demo' : 'api',
          startedAt: timestamp(), finishedAt: null, status: 'running', result: null, adoptedRouteId: null, adoptedAt: null,
          error: null, lastOpenedAt: null,
        };
        const request = { batch, controller };
        activeRequest = request;
        updateBatch(batch, { input, step: 'loading', inferenceSource:source??(isDemoMode()?'demo':'remote'), error: null });
        try {
          const result = await inferRoutes(input, batch.options, { signal: controller.signal, source });
          if (activeRequest !== request) return;
          activeRequest = null;
          updateBatch({
            ...batch, input: result.input, source: result.source, result, status: 'succeeded',
            finishedAt: timestamp(), lastOpenedAt: markOpened(),
          }, {
            result, activeBatchId: batch.id, selectedRouteId: null, input: result.input, step: 'results', error: null,
          }, true);
        } catch (error) {
          if (activeRequest !== request) return;
          activeRequest = null;
          const message = error instanceof Error ? error.message : '推理失败，请稍后重试。';
          updateBatch({ ...batch, status: 'failed', finishedAt: timestamp(), error: message }, { step: 'editor', error: message });
        }
      },
      cancelInference: () => {
        cancelActiveRequest();
        set({ step: 'editor', error: null });
      },
      backToEditor: () => {
        cancelActiveRequest();
        set({ step: 'editor', error: null });
      },
      selectRoute: (id) => {
        const { activeBatchId, history, step } = get();
        const batch = history.find((record) => record.id === activeBatchId);
        if (step === 'loading' || !batch?.result?.routes.some((route) => route.id === id) || batch.adoptedRouteId === id) return;
        // The current choice remains the sole working selection, while
        // earlier decisions are immutable points on the research timeline.
        const latest = storage && !unsavedIds.has(batch.id) ? readStoredBatch(storage, batch.id) : null;
        const previous = latest && latest.result?.id === batch.result.id &&
          latest.result.createdAt === batch.result.createdAt ? latest : batch;
        const adoptions = [...(previous.adoptions ?? [])];
        if (previous.adoptedRouteId === id) {
          // A second tab already made this exact decision. Adopt its history
          // in memory, without issuing a duplicate decision or storage write.
          set(current => ({
            selectedRouteId: id,
            history: current.history.map(item => item.id === batch.id
              ? { ...item, adoptedRouteId: id, adoptedAt: previous.adoptedAt, adoptions } : item),
          }));
          return;
        }
        if (previous.adoptedRouteId && previous.adoptedAt) {
          adoptions.push({ routeId: previous.adoptedRouteId, at: previous.adoptedAt });
        }
        const priorTime = previous.adoptedAt ? Date.parse(previous.adoptedAt) : 0;
        const adoptedAt = new Date(Math.max(Date.now(), priorTime + 1)).toISOString();
        updateBatch({ ...batch, adoptedRouteId: id, adoptedAt, adoptions }, { selectedRouteId: id });
      },
      retainBranch: (origin, branch, saveRelated) => {
        if (activeRequest || get().step === 'loading') throw Error('请等待本次推理结束后再创建研究分支。');
        if (!storage?.removeItem) throw Error('本地存储暂不可用，无法安全地创建研究分支。');
        if (!origin.result || origin.status !== 'succeeded' ||
            (branch.routeId && !origin.result.routes.some(route => route.id === branch.routeId)))
          throw Error('没有可复用的推理结果，请先运行推理。');
        const id = crypto.randomUUID();
        const key = HISTORY_PREFIX + id;
        // New batch, same immutable model provenance. In particular do not
        // issue a synthetic model result ID or rerun inference.
        const result = structuredClone(origin.result);
        const batch: InferenceBatch = {
          id, result, input: result.input, options: { ...origin.options }, source: result.source,
          startedAt: branch.createdAt, finishedAt: branch.createdAt, status: 'succeeded',
          adoptedRouteId: branch.routeId ?? null, adoptedAt: branch.routeId ? branch.createdAt : null,
          lastOpenedAt: markOpened(), branch, error: null,
        };
        if (storage.getItem(key) !== null || get().history.some(existing => existing.id === id))
          throw Error('新批次编号冲突，请重新创建。');
        try { saveBatch(storage, batch); }
        catch { throw Error('本地存储空间不足或不可用，未创建研究分支。'); }
        try {
          if (!readStoredBatch(storage, id)?.branch) throw Error('分支记录无法恢复，未创建研究分支。');
          saveRelated(batch);
        } catch (error) {
          if (storage.getItem(key) !== JSON.stringify(batch)) throw Error('其他页面已更新新批次，请重新核对推理历史。');
          storage.removeItem(key);
          throw error;
        }
        set(state => ({
          activeBatchId: id, result, selectedRouteId: batch.adoptedRouteId, step: 'results', error: null,
          history: [batch, ...state.history],
        }));
        return batch;
      },
      // Only an explicit handoff from the built-in atlas may add an example.
      // It must never call a connected model, replace the editor, or adopt a route.
      openExample: (exampleId) => {
        const example=EXAMPLES.find(item=>item.id===exampleId);
        if (!example) return;
        cancelActiveRequest();
        const at=timestamp();
        const input:MoleculeInput={smiles:example.smiles,name:example.name,mode:'molecule'};
        const result:InferenceResult={id:'atlas-'+crypto.randomUUID(),input,routes:structuredClone(DEMO_ROUTES[example.id]),
          createdAt:at,source:'demo',notice:'从研究推演导入的内置演示批次，未调用模型。'};
        const id=crypto.randomUUID();
        const batch:InferenceBatch={id,input,options:{...defaultOptions},result,source:'demo',status:'succeeded',
          startedAt:at,finishedAt:at,adoptedRouteId:null,adoptedAt:null,lastOpenedAt:markOpened(),error:null};
        updateBatch(batch,{activeBatchId:id,selectedRouteId:null,result,step:'results',error:null},true);
      },
      // A completed assistant run already has an inference ID, settings and a confirmed
      // choice. Preserve those instead of reopening an atlas preset or touching the editor.
      retainMission: (evidence, routeId, options, saveDraft) => {
        if (activeRequest || get().step === 'loading') throw new Error('当前推理尚未结束，请稍后保留。');
        if (!storage) throw new Error('本地存储不可用，无法保留任务。');
        if (!['demo', 'api'].includes(evidence.source) || !evidence.routes.some(route => route.id === routeId)) {
          throw new Error('研究任务的结果来源或选定路线无效。');
        }
        const result = structuredClone(evidence);
        const id = missionBatchId(result.id, result.source);
        const key = HISTORY_PREFIX + id;
        const batch: InferenceBatch = {
          id, result, input: result.input, options: { ...options }, source: result.source, status: 'succeeded',
          startedAt: result.createdAt, finishedAt: result.createdAt, adoptedRouteId: routeId,
          adoptedAt: timestamp(), lastOpenedAt: markOpened(), error: null,
        };
        let occupied: boolean;
        try { occupied = storage.getItem(key) !== null; }
        catch { throw new Error('本地推理历史暂不可读，请稍后重试。'); }
        if (occupied || get().history.some(item => item.id === id)) throw new Error('此任务已保留，请从推理历史打开。');
        try { saveBatch(storage, batch); }
        catch { throw new Error('本地存储空间不足或不可用，未保留任务。'); }
        try { saveDraft?.(batch); }
        catch (error) {
          // Revert only this new key, never an adoption that another tab has updated.
          try {
            if (!storage.removeItem || storage.getItem(key) !== JSON.stringify(batch)) throw new Error();
            storage.removeItem(key);
          } catch { throw new Error('新批次已写入但草稿未保存，请从推理历史检查该批次。'); }
          throw error;
        }
        set(state => ({
          activeBatchId: id, result, selectedRouteId: routeId, step: 'results', error: null, history: [batch, ...state.history],
        }));
        return id;
      },
      openBatch: (id) => {
        const current = get().history.find((record) => record.id === id);
        const stored = storage && readStoredBatch(storage, id);
        const batch = stored && stored.result && !unsavedIds.has(id) ? stored : current;
        if (!batch?.result) return;
        cancelActiveRequest();
        const lastOpenedAt = markOpened();
        let historyMessage = get().historyMessage;
        if (storage && stored && stored.result) {
          // Navigation updates a separate key, so an older tab cannot revert the batch's adoption.
          try { saveLastOpened(storage, id, lastOpenedAt); }
          catch { historyMessage = '未能保存当前打开的位置。此前保存的推理结果仍可恢复。'; }
        }
        set((state) => ({
          activeBatchId: batch.id, result: batch.result, selectedRouteId: batch.adoptedRouteId, step: 'results', error: null,
          history: state.history.map((record) => record.id === batch.id ? { ...batch, lastOpenedAt } : record),
          historyMessage,
        }));
      },
      clearError: () => set({ error: null }),
    };
  });
}

function browserStorage(): HistoryStorage | undefined {
  try { return typeof window === 'undefined' ? undefined : window.localStorage; } catch { return undefined; }
}
export const useWorkspace = createWorkspaceStore(browserStorage());
