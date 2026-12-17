import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EXAMPLES } from '../../data/examples';
import { DEMO_DELAY_MS, inferRoutes } from '../../services/inference';
import { HISTORY_PREFIX } from '../../store/inference-history';
import { createWorkspaceStore } from '../../store/useWorkspace';
import type { InferenceOptions } from '../../types';
import { builtinTemplate } from '../../workflow/catalog';
import { DRAFTS_KEY } from '../../workflow/experiment';
import { routeLinkFor } from '../../workflow/route-link';
import { createWorkflowStore } from '../../workflow/store';
import { retain, retainedTarget } from './handoff';

const options: InferenceOptions = { maxRoutes: 2, maxSteps: 4, strategy: 'available' };
function setup() {
  const values = new Map<string, string>();
  const storage = {
    get length() {
      return values.size;
    },
    key: (index: number) => [...values.keys()][index] ?? null,
    getItem: (key: string) => values.get(key) ?? null,
    removeItem: (key: string) => {
      values.delete(key);
    },
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
  const open = () => ({ workspace: createWorkspaceStore(storage), workflow: createWorkflowStore(storage) });
  return { values, storage, open, ...open() };
}

async function run(example = EXAMPLES[0]) {
  const pending = inferRoutes({ mode: 'molecule', smiles: example.smiles }, options, { demoOnly: true });
  await vi.advanceTimersByTimeAsync(DEMO_DELAY_MS);
  return pending;
}

// A graph-only API fixture. The two SMILES describe the same molecule in a different
// traversal order. No model, network call, reaction procedure or stock lookup is involved.
function apiResult(id = 'local-test') {
  return {
    id,
    source: 'api' as const,
    createdAt: '2026-12-16T10:10:10.000Z',
    input: { mode: 'molecule' as const, smiles: 'CCO', name: '自定义目标' },
    model: { name: 'Test', version: 'v1', dataset: 'mock', stock: 'mock', elapsedMs: 42 },
    routes: [
      {
        id: 'candidate-1',
        name: '测试图谱',
        description: '',
        duration: '未估算',
        score: 40,
        steps: 1,
        availability: 100,
        model: { solved: true, matched: 1, total: 1 },
        nodes: [
          { id: 'in', kind: 'starting' as const, name: '记录 A', smiles: 'CCO' },
          { id: 'out', kind: 'target' as const, name: '自定义目标', smiles: 'OCC' },
        ],
        edges: [{ id: 'edge', source: 'in', target: 'out', label: '记录关联' }],
        reactions: [{ id: 'r1', inputs: ['in'], output: 'out', name: '测试关联', description: '' }],
      },
    ],
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv('VITE_RETRO_API_URL', '');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('retaining a completed demo mission', () => {
  it('opens the exact retained draft in research space without reactivating or replacing other work', async () => {
    const stores = setup();
    const result = await run();
    const chosen = result.routes[0];
    const receipt = retain(result, chosen, builtinTemplate('reference'), options, stores);
    expect(stores.workflow.getState().createDraft()).toBeNull();
    const other = stores.workflow.getState().document;
    const before = [...stores.values.entries()];
    expect(retainedTarget(receipt, result, chosen.id, stores)).toEqual({
      ...receipt,
      resultId: result.id,
      routeId: chosen.id,
    });
    expect(stores.workflow.getState().document).toBe(other);
    expect([...stores.values.entries()]).toEqual(before);
    expect(() => retainedTarget({ ...receipt, draftId: other.id }, result, chosen.id, stores)).toThrow(
      /草稿来源/,
    );
    stores.workspace.getState().selectRoute(result.routes[1].id);
    expect(() => retainedTarget(receipt, result, chosen.id, stores)).toThrow(/采用路线/);
  });
  it.each(EXAMPLES)(
    'retains the original $id result, ordering, adoption and settings without touching the canvas',
    async (example) => {
      const stores = setup();
      const before = stores.workspace.getState();
      const result = await run(example);
      const chosen = result.routes.at(-1)!;
      const receipt = retain(result, chosen, undefined, options, stores);
      expect(receipt.draftId).toBeUndefined();
      expect(stores.workflow.getState().drafts).toHaveLength(0);
      expect(stores.workspace.getState().input).toBe(before.input);
      expect(stores.workspace.getState().options).toBe(before.options);
      const restored = stores.open().workspace.getState();
      expect(restored.activeBatchId).toBe(receipt.batchId);
      expect(restored.selectedRouteId).toBe(chosen.id);
      expect(restored.history).toHaveLength(1);
      expect(restored.history[0]).toMatchObject({
        source: 'demo',
        result,
        options,
        adoptedRouteId: chosen.id,
        status: 'succeeded',
      });
      expect(restored.history[0].adoptedAt).toBeTruthy();
    },
  );

  it('saves an independent linked draft in one write and avoids duplicates after reload or edits', async () => {
    const stores = setup();
    stores.workspace.getState().openExample('benzene');
    const old = stores.workspace.getState().history[0];
    const oldJSON = stores.storage.getItem(HISTORY_PREFIX + old.id);
    const template = builtinTemplate('reference');
    expect(
      stores.workflow.getState().importExperiment({
        document: template,
        metadata: {
          workflowId: template.id,
          name: template.name,
          owner: '旧负责人',
          project: '',
          purpose: '',
          notes: '',
          updatedAt: '',
        },
        stocks: {},
      }),
    ).toBeNull();
    const result = await run();
    const chosen = result.routes[0];
    template.route = {
      routeId: chosen.id,
      routeName: chosen.name,
      target: { name: result.input.name!, smiles: result.input.smiles },
      reactions: chosen.reactions.map(({ id, name }) => ({ id, name })),
    };
    const source = structuredClone(template);
    const receipt = retain(result, chosen, template, options, stores);
    expect(template).toEqual(source);
    expect(stores.storage.getItem(HISTORY_PREFIX + old.id)).toBe(oldJSON);
    expect(receipt.draftId).not.toBe(template.id);
    const restored = stores.open();
    const batch = restored.workspace.getState().history.find((item) => item.id === receipt.batchId)!;
    const flow = restored.workflow.getState();
    expect(flow.document.id).toBe(receipt.draftId);
    expect(flow.document.route).toEqual(routeLinkFor(chosen, batch));
    expect(flow.document.route?.provenance).toMatchObject({
      batchId: receipt.batchId,
      resultId: result.id,
      source: 'demo',
      options,
    });
    expect(flow.document.nodes).toHaveLength(7);
    expect(flow.document.edges).toHaveLength(4);
    expect(flow.metadata.owner).toBe('');
    expect(flow.drafts.find((d) => d.document.id === template.id)?.metadata.owner).toBe('旧负责人');
    flow.rename('已经继续编辑');
    expect(retain(result, chosen, template, options, restored)).toEqual(receipt);
    expect(restored.workflow.getState().document.name).toBe('已经继续编辑');
    expect(restored.workflow.getState().drafts).toHaveLength(2);
    expect(restored.workspace.getState().history).toHaveLength(2);
    expect(() => retain(result, result.routes[1], template, options, restored)).toThrow(/变化/);
  });

  it('rejects foreign or altered results, stale reaction mappings and unsaved work before changing storage', async () => {
    const stores = setup();
    const result = await run();
    const chosen = result.routes[0];
    expect(() => retain({ ...result, source: 'api' }, chosen, undefined, options, stores)).toThrow(/演示/);
    expect(() => retain({ ...result, model: apiResult().model }, chosen, undefined, options, stores)).toThrow(
      /演示/,
    );
    expect(() => retain(result, { ...chosen, id: 'foreign' }, undefined, options, stores)).toThrow(
      /本次任务/,
    );
    const altered = structuredClone(result);
    altered.routes[0].name = '伪造路线';
    expect(() => retain(altered, altered.routes[0], undefined, options, stores)).toThrow(/内置演示/);
    const draft = builtinTemplate('reference');
    draft.nodes.find((n) => n.data.kind === 'operation')!.data.reactionId = 'foreign';
    expect(() => retain(result, chosen, draft, options, stores)).toThrow(/其他路线/);
    stores.workflow.setState({ hasUnsavedChanges: true });
    expect(() => retain(result, chosen, builtinTemplate('blank'), options, stores)).toThrow(/未保存/);
    expect(stores.values.size).toBe(0);
  });

  it('leaves an ongoing workspace inference running when handoff is requested', async () => {
    const stores = setup();
    const result = await run();
    const input = { mode: 'molecule' as const, smiles: EXAMPLES[1].smiles };
    const job = stores.workspace.getState().runInference(input);
    expect(() => retain(result, result.routes[0], undefined, options, stores)).toThrow(/推理尚未结束/);
    const api = apiResult();
    expect(() => retain(api, api.routes[0], undefined, options, stores)).toThrow(/推理尚未结束/);
    expect(stores.workspace.getState().step).toBe('loading');
    await vi.advanceTimersByTimeAsync(DEMO_DELAY_MS);
    await job;
    expect(stores.workspace.getState().history).toHaveLength(1);
    expect(stores.workspace.getState().history[0]).toMatchObject({
      status: 'succeeded',
      input,
      adoptedRouteId: null,
    });
  });
});

describe('committing a mission to both stores', () => {
  it.each([
    ['demo', HISTORY_PREFIX],
    ['demo', DRAFTS_KEY],
    ['api', HISTORY_PREFIX],
    ['api', DRAFTS_KEY],
  ])('preserves both existing records for %s if saving %s fails and allows retry', async (source, prefix) => {
    const stores = setup();
    stores.workspace.getState().openExample('ibuprofen');
    stores.workflow.getState().createDraft();
    const original = new Map(stores.values);
    const previousBatch = stores.workspace.getState().activeBatchId;
    const previousDocument = stores.workflow.getState().document;
    const result = source === 'api' ? apiResult() : await run();
    const template = builtinTemplate('blank');
    const save = stores.storage.setItem;
    stores.storage.setItem = (key, value) => {
      if (key.startsWith(prefix)) throw new Error('QuotaExceededError');
      save(key, value);
    };
    expect(() => retain(result, result.routes[0], template, options, stores)).toThrow(/存储/);
    expect(stores.values).toEqual(original);
    expect(stores.workspace.getState().activeBatchId).toBe(previousBatch);
    expect(stores.workflow.getState().document).toBe(previousDocument);
    stores.storage.setItem = save;
    expect(retain(result, result.routes[0], template, options, stores).draftId).toBeTruthy();
    expect(stores.open().workflow.getState().drafts).toHaveLength(2);
  });
});

describe('retaining a custom API mission', () => {
  it('keeps the model, route evidence and original input on reload and links a fresh editable draft once', () => {
    const stores = setup();
    stores.workflow.getState().createDraft();
    const oldDraft = stores.workflow.getState().document;
    const editor = stores.workspace.getState();
    const result = apiResult();
    const chosen = result.routes[0];
    const draft = builtinTemplate('blank');
    draft.name = '自定义任务草稿';
    draft.route = {
      routeId: chosen.id,
      routeName: chosen.name,
      target: { name: result.input.name, smiles: result.input.smiles },
      reactions: chosen.reactions.map(({ id, name }) => ({ id, name })),
    };
    const receipt = retain(result, chosen, draft, options, stores);
    expect(receipt.draftId).not.toBe(draft.id);
    expect(receipt.draftId).not.toBe(oldDraft.id);
    expect(stores.workspace.getState().input).toBe(editor.input);
    expect(stores.workspace.getState().options).toBe(editor.options);
    expect(stores.workspace.getState().result).toMatchObject(result);
    const reopened = stores.open();
    const [batch] = reopened.workspace.getState().history;
    expect(batch).toMatchObject({
      id: receipt.batchId,
      result,
      input: result.input,
      source: 'api',
      adoptedRouteId: chosen.id,
      options,
    });
    const saved = reopened.workflow.getState();
    expect(saved.document.route).toEqual(routeLinkFor(chosen, batch));
    expect(saved.document.route?.provenance).toMatchObject({
      source: 'api',
      resultId: result.id,
      batchId: receipt.batchId,
      input: result.input,
      options,
    });
    expect(saved.drafts).toHaveLength(2);
    expect(saved.drafts.find((d) => d.document.id === oldDraft.id)).toBeDefined();
    saved.rename('已经人工编辑');
    const original = new Map(stores.values);
    expect(retain(result, chosen, draft, options, reopened)).toEqual(receipt);
    expect(stores.values).toEqual(original);
    chosen.model.matched = 0;
    expect(stores.workspace.getState().result?.routes[0]).toMatchObject({ model: { matched: 1 } });
  });

  it('keeps a route-only API response independent from a demo even when the result ID is shared', async () => {
    const stores = setup();
    const demo = await run();
    const first = retain(demo, demo.routes[0], undefined, options, stores);
    const { model: _model, ...api } = apiResult(demo.id);
    const second = retain(api, api.routes[0], undefined, options, stores);
    expect(first.batchId).not.toBe(second.batchId);
    const { history } = stores.open().workspace.getState();
    expect(history).toHaveLength(2);
    expect(history.find((b) => b.id === first.batchId)?.result?.source).toBe('demo');
    expect(history.find((b) => b.id === second.batchId)?.result?.source).toBe('api');
    expect(stores.workflow.getState().drafts).toHaveLength(0);
  });

  it('rejects relabelled data, invalid API graphs, stale choices and unsaved drafts without writing', () => {
    const stores = setup();
    const result = apiResult();
    const route = result.routes[0];
    expect(() => retain({ ...result, source: 'demo' }, route, undefined, options, stores)).toThrow(
      /内置演示/,
    );
    const invalid = apiResult();
    invalid.routes[0].edges[0].source = 'missing';
    expect(() => retain(invalid, invalid.routes[0], undefined, options, stores)).toThrow();
    const conflicting = apiResult();
    conflicting.routes[0].model.matched = 0;
    expect(() => retain(conflicting, conflicting.routes[0], undefined, options, stores)).toThrow();
    const corrupted = apiResult();
    corrupted.model.elapsedMs = -1;
    expect(() => retain(corrupted, corrupted.routes[0], undefined, options, stores)).toThrow();
    expect(() =>
      retain({ ...result, input: { ...result.input, smiles: 'O' } }, route, undefined, options, stores),
    ).toThrow();
    expect(() => retain(result, { ...route, score: 96 }, undefined, options, stores)).toThrow(/本次任务/);
    const draft = builtinTemplate('blank');
    draft.route = {
      routeId: route.id,
      routeName: route.name,
      target: { name: result.input.name, smiles: result.input.smiles },
      reactions: route.reactions.map(({ id, name }) => ({ id, name })),
      provenance: {
        source: 'demo',
        resultId: result.id,
        batchId: 'foreign',
        createdAt: result.createdAt,
        adoptedAt: result.createdAt,
        input: result.input,
        options,
      },
    };
    expect(() => retain(result, route, draft, options, stores)).toThrow(/路线不一致/);
    stores.workflow.setState({ hasUnsavedChanges: true });
    expect(() => retain(result, route, builtinTemplate('blank'), options, stores)).toThrow(/未保存/);
    expect(stores.values.size).toBe(0);
  });

  it('does not replay a saved receipt against altered evidence', () => {
    const stores = setup();
    const api = apiResult();
    retain(api, api.routes[0], undefined, options, stores);
    const saved = new Map(stores.values);
    const other = apiResult();
    other.model.version = 'v2';
    expect(() => retain(other, other.routes[0], undefined, options, stores)).toThrow(/变化/);
    api.routes[0].score += 1;
    expect(() => retain(api, api.routes[0], undefined, options, stores)).toThrow(/变化/);
    expect(stores.values).toEqual(saved);
  });
});
