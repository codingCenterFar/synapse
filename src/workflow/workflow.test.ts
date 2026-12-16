import { describe, expect, it } from 'vitest';
import userWorkflow from '../data/user-workflow.json';
import { importWorkflow, serializeWorkflow } from './adapter';
import { builtinTemplate, OPERATIONS, PLATFORMS } from './catalog';
import { connectionError, validateWorkflow } from './validation';
import { createWorkflowStore, TEMPLATES_KEY } from './store';
import { createExperimentSerializer, DRAFTS_KEY, LEGACY_DRAFT_KEY, emptyExperiment, MAX_EXPERIMENT_BYTES } from './experiment';
import type { WorkflowDocument } from './types';
const operations = (doc: WorkflowDocument) => doc.nodes.filter((node) => node.data.kind === 'operation');

function memoryStorage() {
  const data = new Map<string, string>();
  return { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); } };
}

describe('workflow import boundary', () => {
  it('imports the actual three child operations, preserves objects and invents no edges', () => {
    const doc = importWorkflow(userWorkflow);
    expect(doc.nodes).toHaveLength(5);
    expect(operations(doc)).toHaveLength(3);
    expect(doc.nodes.filter((node) => node.data.kind === 'platform')).toHaveLength(2);
    expect(doc.edges).toEqual([]);
    expect(operations(doc).map((node) => node.data.platformId)).toEqual([2, 3, 3]);
    expect(operations(doc)[1].data.parameters.filter_material).toEqual({ code: 'MI251106000003', name: '6*6滤膜' });
    expect(operations(doc)[1].data.fields.find((field) => field.key === 'filter_material')?.meta_data?.schema).toHaveLength(2);
    expect(operations(doc)[2].data.fields.find((field) => field.key === 'speed')?.meta_data?.unit).toBe('rpm');
    expect(doc.notices[0]).toContain('没有提供连线');
  });

  it('roundtrips edited parameters and synchronizes original nested preset properties', () => {
    const doc = importWorkflow(userWorkflow);
    operations(doc)[0].data.parameters.speed = 18.5;
    operations(doc)[1].data.parameters.filter_material = { code: 'EDIT-001', name: '测试物料', extra: 'retained' };
    const serialized = serializeWorkflow(doc);
    const restored = importWorkflow(JSON.parse(serialized));
    expect(operations(restored)[0].data.parameters.speed).toBe(18.5);
    expect(operations(restored)[1].data.parameters.filter_material).toEqual({ code: 'EDIT-001', name: '测试物料', extra: 'retained' });
    const source = operations(restored)[0].data.sourceData as typeof userWorkflow.data[0]['data'];
    expect(source.preset.properties[0].properties[0].value).toBe(18.5);
    expect(userWorkflow.data[0].data.preset.properties[0].properties[0].value).toBe(12);
  });

  it('rejects unknown versions, platform mismatches, duplicate IDs and missing endpoints', () => {
    expect(() => importWorkflow({ schemaVersion: 9, nodes: [], edges: [] })).toThrow('schemaVersion');
    const doc = importWorkflow(userWorkflow);
    const mismatch = structuredClone(doc); operations(mismatch)[0].data.platformId = 3;
    expect(() => importWorkflow(mismatch)).toThrow('平台不匹配');
    const duplicate = structuredClone(doc); operations(duplicate)[1].id = operations(duplicate)[0].id;
    expect(() => importWorkflow(duplicate)).toThrow('id 重复');
    const dangling = structuredClone(doc); dangling.edges.push({ id: 'bad', source: 'missing', target: operations(doc)[0].id });
    expect(() => importWorkflow(dangling)).toThrow('不存在');
    const original = structuredClone(userWorkflow); original.data[0].data.module_node_id = 7;
    expect(() => importWorkflow(original)).toThrow('互相冲突');
  });

  it('does not silently discard undefined legacy edge formats', () => {
    expect(() => importWorkflow({ ...userWorkflow, edges: [{ source: 'a', target: 'b' }] })).toThrow('连线协议尚未定义');
    expect(() => importWorkflow({ ...userWorkflow, edges: { from: 'a', to: 'b' } })).toThrow('连线协议尚未定义');
  });
});

describe('workflow validation', () => {
  it('checks required nested objects, numeric values and enum membership', () => {
    const doc = importWorkflow(userWorkflow);
    operations(doc)[0].data.parameters.method = 'not-an-option';
    operations(doc)[1].data.parameters.timespan = 'invalid';
    operations(doc)[1].data.parameters.filter_material = { name: '', code: '' };
    const issues = validateWorkflow(doc);
    expect(issues.some((issue) => issue.field === 'method' && issue.message.includes('选项'))).toBe(true);
    expect(issues.some((issue) => issue.field === 'timespan' && issue.message.includes('数值'))).toBe(true);
    expect(issues.some((issue) => issue.field === 'filter_material.name')).toBe(true);
    expect(issues.some((issue) => issue.field === 'filter_material.code')).toBe(true);
    expect(issues.some((issue) => issue.code === 'disconnected')).toBe(true);
  });

  it('permits optional blank fields and validates the source fixture parameters', () => {
    const doc = importWorkflow(userWorkflow);
    operations(doc)[0].data.parameters.speed = '';
    expect(validateWorkflow(doc).filter((issue) => issue.code === 'parameter')).toHaveLength(0);
  });

  it('prevents self, duplicate and circular connections and detects imported cycles', () => {
    const doc = importWorkflow(userWorkflow);
    const [a, b, c] = operations(doc).map((node) => node.id);
    expect(connectionError(doc, a, a)).toContain('自身');
    doc.edges = [{ id: 'e1', source: a, target: b }, { id: 'e2', source: b, target: c }];
    expect(connectionError(doc, a, b)).toContain('已经连接');
    expect(connectionError(doc, c, a)).toContain('循环');
    doc.edges.push({ id: 'e3', source: c, target: a });
    expect(validateWorkflow(doc).some((issue) => issue.code === 'cycle')).toBe(true);
  });

  it('marks platform-only frameworks and blank documents as unfinished drafts', () => {
    expect(PLATFORMS).toHaveLength(7);
    expect(OPERATIONS.map((item) => item.platformId)).toEqual([2, 3, 3, 5, 5, 5, 3, 3, 4]);
    expect(validateWorkflow(builtinTemplate('basic')).filter((issue) => issue.code === 'placeholder')).toHaveLength(4);
    expect(validateWorkflow(builtinTemplate('blank'))[0].code).toBe('empty');
  });
});

describe('workflow store isolation and persistence', () => {
  it('preserves JSON contents and counts UTF-8 bytes across shared snapshots and changed nodes', () => {
    const original = emptyExperiment(builtinTemplate('reference'));
    const stock = { available: '2', unit: 'μL', source: 'manual' as const, sourceNote: '签收 😀\n附录 “A”', updatedAt: '' };
    const shared = { ...original, metadata: { ...original.metadata, owner: '复核人 🧪' }, stocks: { 'material:"物料"': stock } };
    const changed = { ...shared, document: { ...shared.document, nodes: shared.document.nodes.map((node, index) => index === 2 ? { ...node, data: { ...node.data, note: '变更 \u0000 \uD800' } } : node) } };
    const serialize = createExperimentSerializer();
    for (const record of [original, shared, changed, original]) {
      const snapshot = serialize(record);
      expect(JSON.parse(snapshot.json)).toEqual(JSON.parse(JSON.stringify(record)));
      expect(snapshot.bytes).toBe(new TextEncoder().encode(snapshot.json).byteLength);
    }
  });

  it('undoes and redoes edits, while duplicate nodes keep independent parameter objects', () => {
    const store = createWorkflowStore(memoryStorage());
    store.getState().importExperiment(emptyExperiment(importWorkflow(userWorkflow)));
    const id = operations(store.getState().document)[1].id;
    store.getState().duplicate(id);
    const copy = operations(store.getState().document)[3];
    store.getState().setParameter(copy.id, 'filter_material', { code: 'COPY', name: '复制物料' });
    expect(operations(store.getState().document)[1].data.parameters.filter_material).not.toEqual(copy.data.parameters);
    expect(operations(store.getState().document)[1].data.parameters.filter_material).toEqual({ code: 'MI251106000003', name: '6*6滤膜' });
    store.getState().undo();
    expect(operations(store.getState().document)[3].data.parameters.filter_material).toEqual({ code: 'MI251106000003', name: '6*6滤膜' });
    store.getState().redo();
    expect(operations(store.getState().document)[3].data.parameters.filter_material).toEqual({ code: 'COPY', name: '复制物料' });
  });

  it('removes incident edges with a node and restores them together on undo', () => {
    const store = createWorkflowStore(memoryStorage()); store.getState().importExperiment(emptyExperiment(importWorkflow(userWorkflow)));
    const [a, b] = operations(store.getState().document).map((node) => node.id);
    expect(store.getState().connect(a, b)).toBeNull();
    store.getState().remove([a]);
    expect(store.getState().document.edges).toHaveLength(0);
    store.getState().undo();
    expect(store.getState().document.nodes).toHaveLength(5);
    expect(store.getState().document.edges).toHaveLength(1);
  });

  it('restores a local draft and independently stored named templates after reload', () => {
    const storage = memoryStorage(); const store = createWorkflowStore(storage);
    store.getState().importExperiment(emptyExperiment(importWorkflow(userWorkflow)));
    expect(store.getState().saveTemplate('我的流程')).toBeNull();
    expect(storage.getItem(DRAFTS_KEY)).not.toBeNull();
    expect(storage.getItem(TEMPLATES_KEY)).not.toBeNull();
    const restored = createWorkflowStore(storage);
    expect(restored.getState().document.nodes).toHaveLength(5);
    expect(restored.getState().templates[0].name).toBe('我的流程');
  });

  it('preserves templates saved in another tab when adding or deleting a template', () => {
    const storage = memoryStorage();
    const firstTab = createWorkflowStore(storage);
    const secondTab = createWorkflowStore(storage);
    expect(firstTab.getState().saveTemplate('甲')).toBeNull();
    const firstTemplate = firstTab.getState().templates[0];
    expect(secondTab.getState().saveTemplate('乙')).toBeNull();
    expect(createWorkflowStore(storage).getState().templates.map((item) => item.name)).toEqual(['甲', '乙']);
    firstTab.getState().deleteTemplate(firstTemplate.id);
    expect(createWorkflowStore(storage).getState().templates.map((item) => item.name)).toEqual(['乙']);
  });

  it('keeps edits in memory and recovers the prior saved records after a quota failure', () => {
    const storage = memoryStorage();
    let full = false;
    const store = createWorkflowStore({ ...storage, setItem: (key, value) => {
      if (full) throw new DOMException('Storage quota', 'QuotaExceededError');
      storage.setItem(key, value);
    } });
    expect(store.getState().createDraft()).toBeNull();
    const first = store.getState().document.id;
    store.getState().rename('A');
    expect(store.getState().createDraft()).toBeNull();
    const second = store.getState().document.id;
    store.getState().rename('B');
    const before = storage.getItem(DRAFTS_KEY);

    full = true;
    store.getState().rename('尚未保存的编辑');
    expect(store.getState().document.name).toBe('尚未保存的编辑');
    expect(store.getState().lastSavedAt).toBeNull();
    expect(store.getState().storageMessage).toContain('导出 JSON');
    expect(store.getState().createDraft()).toContain('未保存的更改');
    expect(store.getState().openDraft(first)).toContain('未保存的更改');
    expect(store.getState().openDraft(first, true)).toBeNull();
    expect(store.getState().document.name).toBe('A');
    expect(store.getState().openDraft(second)).toBeNull();
    expect(store.getState().document.name).toBe('B');
    expect(storage.getItem(DRAFTS_KEY)).toBe(before);
    expect(store.getState().saveTemplate('失败')).toContain('保存模板失败');
    expect(store.getState().templates).toHaveLength(0);
  });

  it('rejects oversized edits and imported graphs at the same boundary', () => {
    const storage = memoryStorage();
    const store = createWorkflowStore(storage);
    const template = importWorkflow(userWorkflow);
    const platform = template.nodes[0];
    template.nodes = Array.from({ length: 500 }, (_, i) => ({ ...platform, id: 'platform-' + i }));
    expect(store.getState().importExperiment(emptyExperiment(template))).toBeNull();
    const before = storage.getItem(DRAFTS_KEY);
    const document = store.getState().document;
    store.getState().add('platform', '4', { x: 0, y: 0 });
    expect(store.getState().document).toBe(document);
    expect(store.getState().storageMessage).toContain('500 节点');
    const tooMany = { ...template, nodes: [...template.nodes, { ...platform, id: 'extra' }] };
    expect(store.getState().importExperiment(emptyExperiment(tooMany))).toContain('500 节点');
    expect(store.getState().patchMetadata({ notes: '字'.repeat(MAX_EXPERIMENT_BYTES / 2) })).toContain('2 MB');
    expect(storage.getItem(DRAFTS_KEY)).toBe(before);
    expect(createWorkflowStore(storage).getState().document.nodes).toHaveLength(500);
  });

  it('migrates metadata and stock attached to the existing draft and keeps new drafts independent', () => {
    const storage = memoryStorage();
    const document = importWorkflow(userWorkflow);
    storage.setItem(LEGACY_DRAFT_KEY, serializeWorkflow(document));
    storage.setItem(`synapse.experiment.metadata.v1:${document.id}`, JSON.stringify({ owner: '负责人 A', name: document.name }));
    storage.setItem(`synapse.experiment.material-checks.v1:${document.id}`, JSON.stringify({ 'material:code': { available: '2', unit: 'g' } }));
    const store = createWorkflowStore(storage);
    expect(store.getState().metadata.owner).toBe('负责人 A');
    expect(store.getState().stocks['material:code'].available).toBe('2');
    expect(store.getState().applyTemplate(builtinTemplate('user'))).toBeNull();
    expect(store.getState().document.id).toBe(document.id);
    expect(store.getState().metadata.owner).toBe('负责人 A');
    expect(store.getState().stocks['material:code'].available).toBe('2');
    expect(store.getState().newFromTemplate(builtinTemplate('user'))).toBeNull();
    expect(store.getState().document.id).not.toBe(document.id);
    expect(store.getState().metadata.owner).toBe('');
    expect(store.getState().stocks).toEqual({});
    expect(store.getState().openDraft(document.id)).toBeNull();
    expect(createWorkflowStore(storage).getState().metadata.owner).toBe('负责人 A');
  });

  it('preserves other drafts updated by another tab when editing the active draft', () => {
    const storage = memoryStorage();
    const firstTab = createWorkflowStore(storage);
    expect(firstTab.getState().createDraft()).toBeNull();
    const firstId = firstTab.getState().document.id;
    const secondTab = createWorkflowStore(storage);
    expect(secondTab.getState().createDraft()).toBeNull();
    const secondId = secondTab.getState().document.id;
    secondTab.getState().rename('实验 B');
    firstTab.getState().rename('实验 A');
    const reloaded = createWorkflowStore(storage);
    expect(reloaded.getState().document.name).toBe('实验 A');
    expect(reloaded.getState().document.id).toBe(firstId);
    expect(reloaded.getState().openDraft(secondId)).toBeNull();
    expect(reloaded.getState().document.name).toBe('实验 B');
  });

  it('preserves a newer saved route when a stale tab edits the same experiment', () => {
    const storage = memoryStorage();
    const firstTab = createWorkflowStore(storage);
    expect(firstTab.getState().createDraft()).toBeNull();
    const id = firstTab.getState().document.id;
    const secondTab = createWorkflowStore(storage);
    const route = { routeId: 'A', routeName: '路线 A', target: { name: '阿司匹林', smiles: 'CC(=O)Oc1ccccc1C(=O)O' }, reactions: [] };
    expect(secondTab.getState().relinkDraft(id, route)).toBeNull();
    const before = storage.getItem(DRAFTS_KEY);

    expect(firstTab.getState().patchMetadata({ owner: '当前页负责人' })).toContain('另一页面更新');
    expect(firstTab.getState().metadata.owner).toBe('当前页负责人');
    expect(firstTab.getState().saveDraft()).toContain('另一页面更新');
    expect(storage.getItem(DRAFTS_KEY)).toBe(before);
    expect(firstTab.getState().openDraft(id, true)).toBeNull();
    expect(firstTab.getState().document.route).toEqual(route);
    expect(firstTab.getState().hasUnsavedChanges).toBe(false);
  });

  it('recovers valid templates even when the draft and another template are corrupted', () => {
    const storage = memoryStorage();
    storage.setItem(LEGACY_DRAFT_KEY, '{broken');
    storage.setItem(TEMPLATES_KEY, JSON.stringify([
      { id: 'bad', name: '损坏模板', savedAt: '2026-12-09', document: { schemaVersion: 9 } },
      { id: 'good', name: '有效模板', savedAt: '2026-12-09', document: importWorkflow(userWorkflow) },
    ]));
    const store = createWorkflowStore(storage);
    expect(store.getState().document.nodes).toHaveLength(0);
    expect(store.getState().templates.map((template) => template.id)).toEqual(['good']);
    expect(store.getState().storageMessage).toContain('保留可用模板');
  });

  it('records a group move as one undo step and clears redo on a new branch', () => {
    const store = createWorkflowStore(memoryStorage()); store.getState().importExperiment(emptyExperiment(importWorkflow(userWorkflow)));
    const original = structuredClone(store.getState().document.nodes);
    const positions = Object.fromEntries(original.map((node) => [node.id, { x: node.position.x + 80, y: node.position.y + 30 }]));
    store.getState().setPositions(positions);
    store.getState().undo();
    expect(store.getState().document.nodes.map((node) => node.position)).toEqual(original.map((node) => node.position));
    expect(store.getState().future).toHaveLength(1);
    store.getState().rename('新分支');
    expect(store.getState().future).toHaveLength(0);
  });
});

describe('hierarchical platform workspaces', () => {
  it('reconstructs exact original parent ids and relative children without inventing edges or boundaries', () => {
    const doc = importWorkflow(userWorkflow);
    expect(doc.schemaVersion).toBe(2);
    expect(operations(doc).map((node) => node.parentId)).toEqual(userWorkflow.data.map((node) => node.parentNode));
    expect(operations(doc).every((node) => node.extent === 'parent')).toBe(true);
    expect(doc.edges).toEqual([]);
    expect(doc.nodes.some((node) => ['start', 'end'].includes(node.data.kind))).toBe(false);
    expect(validateWorkflow(doc).map((issue) => issue.code)).toEqual(expect.arrayContaining(['start-count', 'end-count']));
  });

  it('migrates flat v1 drafts from the old storage key while retaining edited values', () => {
    const modern = importWorkflow(userWorkflow);
    const flat = { ...modern, schemaVersion: 1, nodes: operations(modern).map(({ parentId: _parent, extent: _extent, ...node }) => node) };
    flat.nodes[0].data.parameters.speed = 23.5;
    const storage = memoryStorage(); storage.setItem('synapse.workflow.draft.v1', JSON.stringify(flat));
    const store = createWorkflowStore(storage);
    expect(store.getState().document.schemaVersion).toBe(2);
    expect(store.getState().document.nodes.filter((node) => node.data.kind === 'platform')).toHaveLength(2);
    expect(operations(store.getState().document)[0].data.parameters.speed).toBe(23.5);
    expect(store.getState().document.edges).toHaveLength(0);
    store.getState().saveDraft();
    expect(JSON.parse(storage.getItem(DRAFTS_KEY)!).drafts[0].document.schemaVersion).toBe(2);
  });

  it('accepts a complete start to operations to end path and forbids container execution', () => {
    const store = createWorkflowStore(memoryStorage()); store.getState().importExperiment(emptyExperiment(importWorkflow(userWorkflow)));
    store.getState().add('start', 'start', { x: 0, y: 0 }); store.getState().add('end', 'end', { x: 0, y: 900 });
    const doc = store.getState().document;
    const start = doc.nodes.find((node) => node.data.kind === 'start')!, end = doc.nodes.find((node) => node.data.kind === 'end')!;
    const chain = [start, ...operations(doc), end];
    chain.slice(0, -1).forEach((node, index) => expect(store.getState().connect(node.id, chain[index + 1].id)).toBeNull());
    expect(validateWorkflow(store.getState().document)).toHaveLength(0);
    const group = doc.nodes.find((node) => node.data.kind === 'platform')!;
    expect(store.getState().connect(start.id, group.id)).toContain('容器');
    expect(store.getState().connect(end.id, start.id)).toContain('结束');
    expect(store.getState().connect(operations(doc)[0].id, start.id)).toContain('开始');
    expect(() => store.getState().add('start', 'start', { x: 1, y: 1 })).toThrow('已经有');
  });

  it('adds operations only to matching parents and rejects wrong explicit reparenting', () => {
    const store = createWorkflowStore(memoryStorage()); store.getState().importExperiment(emptyExperiment(importWorkflow(userWorkflow)));
    const doc = store.getState().document;
    const cpp = doc.nodes.find((node) => node.data.kind === 'platform' && node.data.platformId === 2)!;
    const slp = doc.nodes.find((node) => node.data.kind === 'platform' && node.data.platformId === 3)!;
    store.getState().select(cpp.id); store.getState().add('operation', 'ACT-CPP-Parameters', { x: 50, y: 50 });
    expect(store.getState().document.nodes.at(-1)?.parentId).toBe(cpp.id);
    const added = store.getState().document.nodes.at(-1)!;
    expect(store.getState().reparent(added.id, slp.id)).toContain('同类型');
    const bad = structuredClone(store.getState().document); operations(bad)[0].parentId = slp.id;
    expect(() => importWorkflow(bad)).toThrow('匹配平台');
  });

  it('deletes a platform with all children and incident edges as one undo action', () => {
    const store = createWorkflowStore(memoryStorage()); store.getState().importExperiment(emptyExperiment(importWorkflow(userWorkflow)));
    const original = structuredClone(store.getState().document);
    const [cpp, filter] = operations(original);
    store.getState().connect(cpp.id, filter.id);
    store.getState().remove([cpp.parentId!]);
    expect(store.getState().document.nodes.some((node) => node.id === cpp.id)).toBe(false);
    expect(store.getState().document.edges).toHaveLength(0);
    store.getState().undo();
    expect(store.getState().document.nodes).toHaveLength(5);
    expect(store.getState().document.edges).toHaveLength(1);
  });

  it('keeps children inside resized containers and copies platform hierarchies independently', () => {
    const store = createWorkflowStore(memoryStorage()); store.getState().importExperiment(emptyExperiment(importWorkflow(userWorkflow)));
    const group = store.getState().document.nodes.find((node) => node.data.kind === 'platform' && node.data.platformId === 3)!;
    const children = store.getState().document.nodes.filter((node) => node.parentId === group.id);
    store.getState().resizePlatform(group.id, { width: 10, height: 10 });
    const resized = store.getState().document.nodes.find((node) => node.id === group.id)!;
    expect(resized.height).toBeGreaterThan(children.at(-1)!.position.y + 126);
    store.getState().duplicate(group.id);
    const newParent = store.getState().selectedNodeId;
    expect(store.getState().document.nodes.filter((node) => node.parentId === newParent)).toHaveLength(2);
    expect(store.getState().document.nodes.filter((node) => node.data.kind === 'platform')).toHaveLength(3);
    expect(importWorkflow(JSON.parse(serializeWorkflow(store.getState().document))).nodes).toHaveLength(8);
  });
});

it('provides the reference-image template as a complete explicit preset without changing raw import semantics', () => {
  const reference = builtinTemplate('reference');
  expect(reference.nodes).toHaveLength(7);
  expect(reference.edges).toHaveLength(4);
  expect(reference.nodes.filter((node) => node.data.kind === 'platform')).toHaveLength(2);
  expect(validateWorkflow(reference)).toEqual([]);
  expect(reference.notices.join('')).toContain('参考流程预设');
  expect(importWorkflow(JSON.parse(serializeWorkflow(reference))).edges).toEqual(reference.edges);
  expect(importWorkflow(userWorkflow).edges).toHaveLength(0);
});
