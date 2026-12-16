import { describe, expect, it } from 'vitest';
import { createWorkspaceStore } from '../../store/useWorkspace';
import type { InferenceResult, SynthesisRoute } from '../../types';
import { importWorkflow, serializeWorkflow, REVIEW_OPERATION_CODE, REVIEW_PLATFORM_ID } from '../../workflow/adapter';
import { platformById, PLATFORMS } from '../../workflow/catalog';
import { emptyExperiment, restoreExperiment } from '../../workflow/experiment';
import { parseExperimentImport, serializeExperimentPackage } from '../../workflow/experiment-package';
import { assessMaterial, collectMaterialDemands } from '../../workflow/materials';
import { createWorkflowStore } from '../../workflow/store';
import { validateWorkflow } from '../../workflow/validation';
import { audit } from './analysis';
import { retain } from './handoff';
import { proposal } from './proposal';

// Synthetic graph-only fixture. A shared leaf feeds two branches. The join
// comes first in the input to catch accidental dependence on array order.
function fixture(): InferenceResult {
  const steps = [
    { id: 'merge', inputs: ['left', 'right'], output: 'goal' },
    { id: 'a', inputs: ['shared', 'u'], output: 'left' },
    { id: 'b', inputs: ['shared', 'v'], output: 'right' },
  ];
  const structure = (id: string, smiles: string, kind: 'starting' | 'intermediate' | 'target' = 'starting') => ({
    id,
    name: id,
    kind,
    smiles,
  });
  const route: SynthesisRoute = {
    id: 'prediction',
    name: '图谱测试',
    description: '',
    score: 42,
    steps: 3,
    availability: 66.7,
    duration: '未知',
    model: { solved: false, matched: 2, total: 3 },
    nodes: [
      structure('goal', 'CCO', 'target'),
      structure('left', 'CO', 'intermediate'),
      structure('right', 'CC', 'intermediate'),
      structure('shared', 'C'),
      structure('u', 'O'),
      structure('v', 'N'),
    ],
    edges: steps.flatMap((step) =>
      step.inputs.map((source) => ({ id: source + step.output, source, target: step.output, label: step.id })),
    ),
    reactions: steps.map((step) => ({ ...step, name: '测试记录 ' + step.id, description: '' })),
  };
  return {
    id: 'test-result',
    source: 'api',
    input: { smiles: 'OCC', name: '图谱目标', mode: 'molecule' },
    routes: [route],
    model: { name: 'graph-test', version: 'test', dataset: 'fixture', stock: 'PaRoutes test', elapsedMs: 24 },
    createdAt: '2026-12-16T00:00:00.000Z',
  };
}
function draft() {
  const result = fixture();
  return proposal(result, result.routes[0]);
}

describe('API prediction review proposal', () => {
  it('links one review per original reaction and respects dependency order without introducing equipment', () => {
    const result = fixture();
    const before = structuredClone(result);
    const doc = proposal(result, structuredClone(result.routes[0]));
    const { operations, errors, warnings } = audit(doc);
    expect(doc.route?.routeId).toBe('prediction');
    expect(doc.route?.provenance).toBeUndefined();
    expect(operations.map((n) => n.data.reactionId)).toEqual(['merge', 'a', 'b']);
    const group = doc.nodes.find((n) => n.data.kind === 'platform')!;
    expect(group.data.operationCode).toBe('REVIEW-ROUTE');
    expect(PLATFORMS.some((p) => p.id === group.data.platformId)).toBe(false);
    expect(platformById(REVIEW_PLATFORM_ID).name).toBe('路线评审');
    expect(operations.every((n) => n.parentId === group.id && n.data.operationCode === REVIEW_OPERATION_CODE)).toBe(
      true,
    );
    const [join, a, b] = operations;
    expect(a.position.y).toBe(b.position.y);
    expect(a.position.x).not.toBe(b.position.x);
    expect(join.position.y).toBeGreaterThan(a.position.y);
    expect(doc.edges).toHaveLength(5);
    expect(doc.edges.filter((x) => x.target === join.id).map((x) => x.source)).toEqual([a.id, b.id]);
    expect(join.data.sourceData).toMatchObject({
      source: 'api',
      resultId: result.id,
      routeId: 'prediction',
      reactionId: 'merge',
      inputs: [
        { id: 'left', smiles: 'CO' },
        { id: 'right', smiles: 'CC' },
      ],
      output: { id: 'goal', smiles: 'CCO' },
    });
    expect(errors).toBe(0);
    expect(warnings).toBe(3);
    expect(validateWorkflow(doc).every((issue) => issue.code === 'review-pending')).toBe(true);
    expect(result).toEqual(before);
    expect(proposal(result, result.routes[0]).id).not.toBe(doc.id);
  });

  it('collects only actual starting structures and leaves every amount, unit and condition unknown', () => {
    const doc = draft();
    const demands = collectMaterialDemands(doc);
    expect(demands.map((d) => d.code)).toEqual(['SMILES C', 'SMILES O', 'SMILES N']);
    expect(demands[0].references).toHaveLength(2);
    for (const item of demands) {
      expect(item.quantities).toEqual([]);
      expect(assessMaterial(item)).toMatchObject({ status: 'demand-missing', available: null, deficit: null });
    }
    const { operations, materials } = audit(doc);
    expect(materials.every((m) => m.status === '需求未填写' && m.demand === '用量待确认')).toBe(true);
    expect(operations[0].data.parameters).toEqual({ reviewStatus: 'pending', confirmation: '', conditionReview: '' });
    expect(operations[1].data.parameters).toMatchObject({ starting_1_qty: '', starting_1_unit: '' });
    expect(emptyExperiment(doc).stocks).toEqual({});
    expect(JSON.stringify(doc)).not.toMatch(/ACT-CPP|ACT-SLP|MI251/);
  });

  it('round-trips review links through the actual retain and fresh-workspace restore paths', () => {
    const data = new Map<string, string>();
    const storage = {
      get length() {
        return data.size;
      },
      key: (i: number) => [...data.keys()][i] ?? null,
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => {
        data.set(key, value);
      },
      removeItem: (key: string) => {
        data.delete(key);
      },
    };
    const stores = () => ({ workspace: createWorkspaceStore(storage), workflow: createWorkflowStore(storage) });
    const result = fixture();
    const selected = result.routes[0];
    const original = proposal(result, selected);
    const transfer = retain(result, selected, original, undefined, stores());
    const reopened = stores();
    const active = reopened.workflow.getState();
    expect(active.document.id).toBe(transfer.draftId);
    expect(active.document.id).not.toBe(original.id);
    expect(active.document.route?.provenance).toMatchObject({
      batchId: transfer.batchId,
      resultId: result.id,
      source: 'api',
    });
    expect(active.document.nodes).toEqual(original.nodes);
    expect(active.stocks).toEqual({});
    expect(validateWorkflow(active.document).every((issue) => issue.code === 'review-pending')).toBe(true);
    expect(reopened.workspace.getState().result?.model).toEqual(result.model);
    expect(retain(result, selected, original, undefined, reopened)).toEqual(transfer);
    expect(reopened.workflow.getState().drafts).toHaveLength(1);
  });

  it('persists manual review edits through reload, experiment package and child-parameter export', () => {
    const data = new Map<string, string>();
    const storage = {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => {
        data.set(k, v);
      },
    };
    const store = createWorkflowStore(storage);
    const doc = draft();
    expect(store.getState().importExperiment(emptyExperiment(doc))).toBeNull();
    const [, op] = audit(doc).operations;
    store.getState().setParameter(op.id, 'reviewStatus', 'checked');
    expect(validateWorkflow(store.getState().document).some((i) => i.code === 'review-evidence')).toBe(true);
    store.getState().setParameter(op.id, 'confirmation', '人工核对结构记录');
    expect(store.getState().saveDraft()).toBeNull();
    const fresh = createWorkflowStore(storage).getState();
    expect(fresh.document.id).toBe(doc.id);
    expect(audit(fresh.document)).toMatchObject({ errors: 0, warnings: 2 });
    expect(fresh.stocks).toEqual({});
    const bundle = parseExperimentImport(JSON.parse(serializeExperimentPackage(fresh))).record;
    expect(bundle.document).toEqual(fresh.document);
    const fromWorkflow = importWorkflow(JSON.parse(serializeWorkflow(bundle.document)));
    const restored = audit(fromWorkflow).operations[1];
    expect(restored.data.reactionId).toBe('a');
    expect(restored.data.parameters.confirmation).toBe('人工核对结构记录');
    const raw = importWorkflow([{ id: restored.id, data: restored.data.sourceData }]);
    const child = audit(raw).operations[0];
    expect(child.data.parameters.confirmation).toBe('人工核对结构记录');
    expect(child.data.sourceData?.reactionId).toBe('a');
    expect(child.data.reactionId).toBeUndefined();
    expect(raw.route).toBeUndefined();
    expect(raw.edges).toEqual([]);
    expect(raw.name).not.toContain('示例');
    expect(restoreExperiment(emptyExperiment(raw)).document.nodes).toHaveLength(2);
  });

  it('rejects wrong sources, stale choices, inconsistent roles and mixing physical and review platforms', () => {
    const result = fixture();
    const chosen = result.routes[0];
    expect(() => proposal({ ...result, source: 'demo' }, chosen)).toThrow(/模型/);
    expect(() => proposal(result, { ...chosen, score: 0 })).toThrow(/不一致/);
    const doc = draft();
    const item = audit(doc).operations[0];
    item.data.platformId = 2;
    expect(() => importWorkflow(doc)).toThrow(/平台/);
    item.data.platformId = 9;
    item.data.operationCode = 'ACT-SLP-Filter';
    expect(() => importWorkflow(doc)).toThrow(/平台/);
    chosen.nodes[1].kind = 'starting';
    expect(() => proposal(result, chosen)).toThrow();
  });
});
