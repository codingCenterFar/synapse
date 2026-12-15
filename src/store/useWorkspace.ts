import { create } from 'zustand';
import { EXAMPLES } from '../data/examples';
import { DEMO_ROUTES } from '../data/routes';
import { inferRoutes, isDemoMode } from '../services/inference';
import type { InferenceOptions, InferenceResult, MoleculeInput } from '../types';
import { loadHistory, readStoredBatch, saveBatch, saveLastOpened, type HistoryStorage, type InferenceBatch } from './inference-history';

export interface WorkspaceState {
  step: 'editor' | 'loading' | 'results';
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
  runInference: (input: MoleculeInput) => Promise<void>;
  cancelInference: () => void;
  backToEditor: () => void;
  selectRoute: (id: string) => void;
  openBatch: (id: string) => void;
  openExample: (exampleId:string) => void;
  clearError: () => void;
}

const defaultInput: MoleculeInput = { smiles: EXAMPLES[0].smiles, name: EXAMPLES[0].name, mode: 'molecule' };
const defaultOptions: InferenceOptions = { maxRoutes: 3, maxSteps: 6, strategy: 'balanced' };
const unavailableMessage = '本次候选结果超过可用存储容量或未能写入浏览器。';

export function createWorkspaceStore(storage?: HistoryStorage) {
  const { history, message } = loadHistory(storage);
  const initialBatch = history.reduce<InferenceBatch | null>((latest, batch) =>
    batch.result && (!latest || (batch.lastOpenedAt ?? 0) > (latest.lastOpenedAt ?? 0)) ? batch : latest, null);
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
      runInference: async (input) => {
        cancelActiveRequest();
        const controller = new AbortController();
        const batch: InferenceBatch = {
          id: crypto.randomUUID(), input: { ...input }, options: { ...get().options }, source: isDemoMode() ? 'demo' : 'api',
          startedAt: timestamp(), finishedAt: null, status: 'running', result: null, adoptedRouteId: null, adoptedAt: null,
          error: null, lastOpenedAt: null,
        };
        const request = { batch, controller };
        activeRequest = request;
        updateBatch(batch, { input, step: 'loading', error: null });
        try {
          const result = await inferRoutes(input, batch.options, { signal: controller.signal });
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
        updateBatch({ ...batch, adoptedRouteId: id, adoptedAt: timestamp() }, { selectedRouteId: id });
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
