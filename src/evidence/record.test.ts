import { describe, expect, it } from 'vitest';
import { proposal } from '../assistant/mission/proposal';
import { DEMO_ROUTES } from '../data/routes';
import { EXAMPLES } from '../data/examples';
import type { InferenceResult } from '../types';
import { emptyExperiment } from '../workflow/experiment';
import { parseExperimentImport, serializeExperimentPackage } from '../workflow/experiment-package';
import { createWorkflowStore } from '../workflow/store';
import { REVIEW_OPERATION_CODE, importWorkflow, serializeWorkflow } from '../workflow/adapter';
import type { WorkflowDocument } from '../workflow/types';
import { attachEvidence, readEvidence, validateBundle } from './record';
import type { EvidenceBundle, StepEvidence } from './types';

// Simulated graph, patent labels and local bibliography. No lookup or external data is needed.
function review() {
  const target = EXAMPLES.find((x) => x.id === 'aspirin')!;
  const route = { ...structuredClone(DEMO_ROUTES.aspirin[1]), id: 'graph-test', name: '结构评审' };
  const result: InferenceResult = {
    source: 'api',
    id: 'result-test',
    routes: [route],
    input: { smiles: target.smiles, mode: 'molecule' },
    createdAt: '2026-01-02T00:00:00Z',
  };
  const doc = proposal(result, route);
  const steps = route.reactions.map(
    (r, i): StepEvidence => ({
      reactionId: r.id,
      topic: 'fixture topic',
      model: '测试条件模型',
      retrievedAt: '2026-01-02T00:00:00+00:00',
      patents: [
        { id: 'US1234567A1', row: 1, match: 'exact', similarity: 1, conditions: { solvent: '甲 + 乙' } },
        { id: 'US12345678', row: 34, match: 'analog', similarity: 0.74, conditions: { solvent: '甲 + 乙' } },
        { id: 'US7654321B2', row: 58, match: 'analog', similarity: 0.54, conditions: {} },
      ],
      neighbors: 3,
      state: i ? 'weak' : 'ok',
      predictions: i ? [] : [{ role: 'solvent', value: '甲 + 乙', support: 2, sources: ['US1234567A1', 'US12345678'] }],
      literature: 'ok',
      papers: [
        {
          doi: '10.1234/local-paper',
          url: 'https://doi.org/10.1234/local-paper',
          title: 'Fixture topic',
          provider: 'OpenAlex 快照',
          year: '2024',
          journal: '测试期刊',
        },
      ],
    }),
  );
  const bundle: EvidenceBundle = { version: 1, resultId: result.id, routeId: route.id, steps };
  return { doc, bundle, ids: route.reactions.map((r) => r.id) };
}
const operations = (doc: WorkflowDocument) => doc.nodes.filter((n) => n.data.operationCode === REVIEW_OPERATION_CODE);
function first(doc: WorkflowDocument) {
  return operations(doc)[0].data.sourceData!.evidence as StepEvidence & { resultId: string; routeId: string };
}

describe('evidence is bound to one model result, route and set of reaction ids', () => {
  it('matches steps by id without mutating the incoming payload, original nodes or manual edits', () => {
    const { doc, bundle, ids } = review();
    const op = operations(doc)[0];
    op.data.note = '人工备注';
    op.data.parameters.confirmation = '保留依据';
    const before = structuredClone(doc);
    const reordered = { ...bundle, steps: [...bundle.steps].reverse() };
    const output = attachEvidence(doc, reordered);
    expect(doc).toEqual(before);
    expect(readEvidence(doc)).toBeUndefined();
    expect(first(output).reactionId).toBe(ids[0]);
    expect(readEvidence(output)).toEqual(bundle);
    expect(operations(output)[0].data.parameters).toBe(op.data.parameters);
    expect(operations(output)[0].data.note).toBe('人工备注');
    expect(reordered.steps[0].reactionId).toBe(ids[1]);
    bundle.steps[0].patents[0].row = 400;
    expect(first(output).patents[0].row).toBe(1);
    readEvidence(output)!.steps[0].papers[0].title = '外部修改';
    expect(first(output).papers[0].title).toBe('Fixture topic');
  });

  it('survives workflow JSON, a complete handoff package and restoration into a new local store', () => {
    const { doc, bundle } = review();
    const attached = attachEvidence(doc, bundle);
    expect(readEvidence(importWorkflow(JSON.parse(serializeWorkflow(attached))))).toEqual(bundle);
    const pack = parseExperimentImport(JSON.parse(serializeExperimentPackage(emptyExperiment(attached))));
    const db = new Map<string, string>();
    const storage = { getItem: (k: string) => db.get(k) ?? null, setItem: (k: string, v: string) => db.set(k, v) };
    const store = createWorkflowStore(storage);
    expect(store.getState().importExperiment(pack.record)).toBeNull();
    store.getState().setParameter(operations(attached)[0].id, 'confirmation', '后续编辑');
    const restored = createWorkflowStore(storage).getState().document;
    expect(readEvidence(restored)).toEqual(bundle);
    expect(operations(restored)[0].data.parameters.confirmation).toBe('后续编辑');
    expect(readEvidence(attachEvidence(restored, bundle))).toEqual(bundle);
  });

  it('accepts service degradation with or without local paper metadata', () => {
    const { bundle, ids } = review();
    bundle.steps = bundle.steps.map((s, i) => ({
      ...s,
      neighbors: 0,
      patents: [],
      predictions: [],
      state: i ? 'empty' : 'unavailable',
      literature: i ? 'offline' : 'ok',
      papers: i ? [] : s.papers,
    }));
    expect(validateBundle(bundle, bundle.resultId, bundle.routeId, ids)).toEqual(bundle);
    bundle.steps[0].papers = [];
    bundle.steps[0].literature = 'empty';
    expect(validateBundle(bundle, bundle.resultId, bundle.routeId, ids)).toEqual(bundle);
  });

  const invalid: [string, (s: StepEvidence) => void][] = [
    [
      '专利号',
      (s) => {
        s.patents[0].id = 'US123456A1/../../other';
      },
    ],
    [
      '专利数据行号',
      (s) => {
        s.patents[0].row = 0;
      },
    ],
    [
      '相似度越界',
      (s) => {
        s.patents[1].similarity = 1.2;
      },
    ],
    [
      '重复专利',
      (s) => {
        s.patents[1].id = s.patents[0].id;
      },
    ],
    [
      '重复专利行',
      (s) => {
        s.patents[1].row = 1;
      },
    ],
    [
      '非法条件字段',
      (s) => {
        Object.assign(s.patents[0].conditions, { unexpected: 'x' });
      },
    ],
    [
      '邻域计数',
      (s) => {
        s.neighbors = 100;
      },
    ],
    [
      '来源数量',
      (s) => {
        s.predictions[0].support = 3;
      },
    ],
    [
      '来源重复',
      (s) => {
        s.predictions[0].sources[1] = s.predictions[0].sources[0];
      },
    ],
    [
      '来源错配',
      (s) => {
        s.predictions[0].sources[1] = 'US7654321B2';
      },
    ],
    [
      '值错配',
      (s) => {
        s.predictions[0].value = '其他记录';
      },
    ],
    [
      '预测状态',
      (s) => {
        s.state = 'unavailable';
      },
    ],
    [
      '时间',
      (s) => {
        s.retrievedAt = '2026-02-31T09:00:00Z';
      },
    ],
    [
      'DOI 目标路径',
      (s) => {
        s.papers[0].doi = '10.1234/../other';
        s.papers[0].url = 'https://doi.org/' + s.papers[0].doi;
      },
    ],
    [
      'DOI 编码',
      (s) => {
        s.papers[0].doi = '10.1234/test%0A';
        s.papers[0].url = 'https://doi.org/' + s.papers[0].doi;
      },
    ],
    [
      '相似域名',
      (s) => {
        s.papers[0].url = 'https://doi.org.example.org/' + s.papers[0].doi;
      },
    ],
    [
      '异地跳转',
      (s) => {
        s.papers[0].url = 'javascript:void(0)';
      },
    ],
    [
      '论文错配',
      (s) => {
        s.papers[0].url = 'https://doi.org/10.1234/other';
      },
    ],
    [
      '论文条目重复',
      (s) => {
        s.papers.push({ ...s.papers[0] });
      },
    ],
    [
      '论文题录含链接',
      (s) => {
        s.papers[0].title = '[test](https://example.org)';
      },
    ],
    [
      '状态与论文不一致',
      (s) => {
        s.literature = 'offline';
      },
    ],
  ];
  it.each(invalid)('rejects invalid %s during live validation and when restoring persisted JSON', (_, mutate) => {
    const { doc, bundle, ids } = review();
    const attached = attachEvidence(doc, bundle);
    mutate(bundle.steps[0]);
    mutate(first(attached));
    expect(() => validateBundle(bundle, bundle.resultId, bundle.routeId, ids)).toThrow(/实验依据无效/);
    expect(readEvidence(attached)).toBeUndefined();
  });

  it('rejects stale ids, missing/duplicate steps, mismatched source and changed or removed node links', () => {
    const { doc, bundle, ids } = review();
    for (const payload of [
      { ...bundle, version: 2 },
      { ...bundle, resultId: 'other' },
      { ...bundle, routeId: 'other' },
      { ...bundle, steps: bundle.steps.slice(0, 1) },
      { ...bundle, steps: [bundle.steps[0], bundle.steps[0]] },
    ])
      expect(() => validateBundle(payload, bundle.resultId, bundle.routeId, ids)).toThrow(/实验依据无效/);
    const stale = attachEvidence(doc, bundle);
    first(stale).resultId = 'old';
    expect(readEvidence(stale)).toBeUndefined();
    const changed = attachEvidence(doc, bundle);
    operations(changed)[0].data.reactionId = ids[1];
    expect(readEvidence(changed)).toBeUndefined();
    expect(() => attachEvidence(changed, bundle)).toThrow(/评审节点|节点已改绑/);
    const removed = attachEvidence(doc, bundle);
    removed.nodes = removed.nodes.filter((n) => n.id !== operations(removed)[0].id);
    expect(readEvidence(removed)).toBeUndefined();
    const wrong = attachEvidence(doc, bundle);
    operations(wrong)[0].data.sourceData!.source = 'demo';
    expect(readEvidence(wrong)).toBeUndefined();
    const migrated = attachEvidence(doc, bundle);
    migrated.route!.routeId = 'different-choice';
    expect(readEvidence(migrated)).toBeUndefined();
  });
});
