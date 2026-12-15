import { beforeEach, describe, expect, it, vi } from 'vitest';
import { inferRoutes } from '../services/inference';
import { EXAMPLES } from '../data/examples';
import { DEMO_ROUTES } from '../data/routes';
import { createWorkspaceStore } from './useWorkspace';
import { HISTORY_PREFIX, type HistoryStorage } from './inference-history';
import type { InferenceResult, MoleculeInput } from '../types';

vi.mock('../services/inference', async (importOriginal) => {
  const services = await importOriginal<typeof import('../services/inference')>();
  return { ...services, inferRoutes: vi.fn(), isDemoMode: () => true };
});
const mockedInfer = vi.mocked(inferRoutes);
const input: MoleculeInput = { smiles: EXAMPLES[0].smiles, mode: 'molecule' };
const other: MoleculeInput = { smiles: EXAMPLES[2].smiles, mode: 'molecule' };
const result = (id: string): InferenceResult => ({
  id, input, source: 'demo', routes: DEMO_ROUTES.aspirin, createdAt: '2026-12-09T12:00:00.000Z',
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
}
function createStorage() {
  const data = new Map<string, string>();
  const storage: HistoryStorage = {
    get length() { return data.size; },
    key: (index) => [...data.keys()][index] ?? null,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value); },
  };
  return storage;
}

let storage: HistoryStorage;
let useWorkspace: ReturnType<typeof createWorkspaceStore>;
beforeEach(() => {
  storage = createStorage();
  useWorkspace = createWorkspaceStore(storage);
  mockedInfer.mockReset();
});

describe('inference lifecycle', () => {
  it('keeps a newer run when a cancelled older backend finishes late', async () => {
    const first = deferred<InferenceResult>();
    const second = deferred<InferenceResult>();
    mockedInfer.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const a = useWorkspace.getState().runInference(input);
    const firstSignal = mockedInfer.mock.calls[0][2]!.signal!;
    const b = useWorkspace.getState().runInference(input);
    expect(firstSignal.aborted).toBe(true);
    second.resolve(result('new'));
    await b;
    first.resolve(result('old'));
    await a;
    expect(useWorkspace.getState().result?.id).toBe('new');
    expect(useWorkspace.getState().step).toBe('results');
    expect(createWorkspaceStore(storage).getState().history.map(({ status }) => status).sort()).toEqual(['cancelled', 'succeeded']);
  });

  it('cancellation returns to editing and ignores a late success', async () => {
    const pending = deferred<InferenceResult>();
    mockedInfer.mockReturnValue(pending.promise);
    const task = useWorkspace.getState().runInference(input);
    expect(useWorkspace.getState().step).toBe('loading');
    useWorkspace.getState().cancelInference();
    pending.resolve(result('late'));
    await task;
    expect(useWorkspace.getState().step).toBe('editor');
    expect(useWorkspace.getState().result).toBeNull();
  });

  it('preserves the input and displays recoverable model errors', async () => {
    mockedInfer.mockRejectedValue(new Error('模型暂不可用'));
    await useWorkspace.getState().runInference(input);
    expect(useWorkspace.getState()).toMatchObject({ step: 'editor', error: '模型暂不可用', input });
    useWorkspace.getState().clearError();
    expect(useWorkspace.getState().error).toBeNull();
  });

  it('requires selecting an existing route and retains its batch when editing another target', async () => {
    mockedInfer.mockResolvedValue(result('ok'));
    await useWorkspace.getState().runInference(input);
    expect(useWorkspace.getState().selectedRouteId).toBeNull();
    useWorkspace.getState().selectRoute('missing');
    expect(useWorkspace.getState().selectedRouteId).toBeNull();
    useWorkspace.getState().selectRoute(DEMO_ROUTES.aspirin[0].id);
    expect(useWorkspace.getState().selectedRouteId).toBe(DEMO_ROUTES.aspirin[0].id);
    useWorkspace.getState().setInput(other);
    expect(useWorkspace.getState()).toMatchObject({ step: 'editor', input: other, result: { id: 'ok' }, selectedRouteId: DEMO_ROUTES.aspirin[0].id });
  });
});

describe('batch history and recovery', () => {
  it('opening from a stale tab keeps another tab’s saved adoption', async () => {
    mockedInfer.mockResolvedValue(result('a'));
    await useWorkspace.getState().runInference(input);
    const second = createWorkspaceStore(storage);
    const batchId = useWorkspace.getState().activeBatchId!;
    const routeId = DEMO_ROUTES.aspirin[0].id;
    useWorkspace.getState().selectRoute(routeId);
    second.getState().openBatch(batchId);
    expect(second.getState().selectedRouteId).toBe(routeId);
    expect(createWorkspaceStore(storage).getState().selectedRouteId).toBe(routeId);
  });

  it('restores the adopted A while B is running, after cancellation, and after B fails', async () => {
    const adoptedRouteId = DEMO_ROUTES.aspirin[1].id;
    const pending = deferred<InferenceResult>();
    mockedInfer.mockResolvedValueOnce(result('a')).mockReturnValueOnce(pending.promise).mockRejectedValueOnce(new Error('模型暂不可用'));
    useWorkspace.getState().setOptions({ strategy: 'available' });
    await useWorkspace.getState().runInference(input);
    const a = useWorkspace.getState().activeBatchId;
    useWorkspace.getState().selectRoute(adoptedRouteId);
    useWorkspace.getState().setOptions({ strategy: 'shortest' });

    const b = useWorkspace.getState().runInference(other);
    expect(useWorkspace.getState()).toMatchObject({ step: 'loading', activeBatchId: a, selectedRouteId: adoptedRouteId });
    let reopened = createWorkspaceStore(storage).getState();
    expect(reopened).toMatchObject({ step: 'results', activeBatchId: a, selectedRouteId: adoptedRouteId });
    expect(reopened.history.find(({ status }) => status === 'interrupted')).toMatchObject({ input: other, options: { strategy: 'shortest' } });

    useWorkspace.getState().cancelInference();
    pending.reject(new Error('late failure'));
    await b;
    reopened = createWorkspaceStore(storage).getState();
    expect(reopened.selectedRouteId).toBe(adoptedRouteId);
    expect(reopened.history.some(({ status }) => status === 'cancelled')).toBe(true);

    await useWorkspace.getState().runInference(other);
    reopened = createWorkspaceStore(storage).getState();
    expect(reopened).toMatchObject({ result: { id: 'a' }, activeBatchId: a, selectedRouteId: adoptedRouteId });
    expect(reopened.history.find(({ id }) => id === a)).toMatchObject({
      input, options: { strategy: 'available' }, adoptedRouteId, adoptedAt: expect.any(String),
    });
    expect(reopened.history.find(({ status }) => status === 'failed')).toMatchObject({ input: other, error: '模型暂不可用' });
  });

  it('can open either local batch when provider and candidate IDs are reused', async () => {
    mockedInfer.mockResolvedValue(result('provider-reused'));
    const routeId = DEMO_ROUTES.aspirin[0].id;
    await useWorkspace.getState().runInference(input);
    const a = useWorkspace.getState().activeBatchId!;
    useWorkspace.getState().selectRoute(routeId);
    useWorkspace.getState().setOptions({ maxSteps: 4 });
    await useWorkspace.getState().runInference(input);
    const b = useWorkspace.getState().activeBatchId!;
    expect(a).not.toBe(b);
    const restored = createWorkspaceStore(storage);
    expect(restored.getState()).toMatchObject({ activeBatchId: b, selectedRouteId: null });
    restored.getState().openBatch(a);
    expect(restored.getState()).toMatchObject({ activeBatchId: a, selectedRouteId: routeId });
    expect(createWorkspaceStore(storage).getState().activeBatchId).toBe(a);
    restored.getState().openBatch(b);
    expect(restored.getState()).toMatchObject({ activeBatchId: b, selectedRouteId: null });
    expect(restored.getState().history.find(({ id }) => id === b)?.options.maxSteps).toBe(4);
  });

  it('keeps the last successful record when another result exceeds available storage', async () => {
    const write = storage.setItem;
    storage.setItem = (key, value) => {
      if (value.length > 30_000) throw new DOMException('quota', 'QuotaExceededError');
      write(key, value);
    };
    mockedInfer.mockResolvedValueOnce(result('a')).mockResolvedValueOnce({ ...result('large'), notice: 'x'.repeat(30_000) }).mockResolvedValueOnce(result('c'));
    await useWorkspace.getState().runInference(input);
    const selectedRouteId = DEMO_ROUTES.aspirin[0].id;
    useWorkspace.getState().selectRoute(selectedRouteId);
    const previous = storage.getItem(HISTORY_PREFIX + useWorkspace.getState().activeBatchId);
    await useWorkspace.getState().runInference(input);
    expect(useWorkspace.getState()).toMatchObject({ result: { id: 'large' }, historyMessage: expect.stringContaining('当前页面') });
    const reopened = createWorkspaceStore(storage).getState();
    expect(reopened).toMatchObject({ result: { id: 'a' }, selectedRouteId });
    expect(reopened.history.find(({ status }) => status === 'unavailable')?.result).toBeNull();
    expect(storage.getItem(HISTORY_PREFIX + reopened.activeBatchId)).toBe(previous);
    await useWorkspace.getState().runInference(input);
    expect(createWorkspaceStore(storage).getState().result?.id).toBe('c');
  });

  it('keeps valid records when a sibling storage key is damaged', async () => {
    mockedInfer.mockResolvedValue(result('a'));
    await useWorkspace.getState().runInference(input);
    storage.setItem(`${HISTORY_PREFIX}bad`, '[corrupt');
    const reopened = createWorkspaceStore(storage).getState();
    expect(reopened).toMatchObject({ result: { id: 'a' }, historyMessage: expect.stringContaining('部分') });
    expect(reopened.history).toHaveLength(1);
  });
});
