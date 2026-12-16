import { describe, expect, it } from 'vitest';
import { EXAMPLES } from '../../data/examples';
import { DEMO_ROUTES } from '../../data/routes';
import type { InferenceResult } from '../../types';
import { builtinTemplate } from '../../workflow/catalog';
import { analyze, audit } from './analysis';
import { answerEvidence, evidenceText, report, type Evidence } from './insights';
import type { Goal } from './intent';
import { proposal } from './proposal';
import { attachEvidence } from '../../evidence/record';
import type { EvidenceBundle, StepEvidence } from '../../evidence/types';

const target = EXAMPLES.find((t) => t.id === 'aspirin')!;
const original = DEMO_ROUTES.aspirin;
const goal: Goal = {
  target,
  text: '原始用户指令不应进入报告',
  preference: 'available',
  scope: 'full',
};
const result: InferenceResult = {
  id: 'this-result',
  source: 'demo',
  input: { smiles: target.smiles, mode: 'molecule', name: target.name },
  routes: original,
  createdAt: '2026-12-16T00:00:00Z',
};
const waiting: Evidence = { goal, revision: 4, progress: '正在执行 · 候选检索 · 2 / 6' };
const ranked: Evidence = {
  ...waiting,
  result,
  ranking: analyze(result, goal.preference),
  progress: '正在执行 · 实验编排 · 4 / 6',
};
function completed(): Evidence {
  const draft = builtinTemplate('reference');
  draft.description = '其他实验的私密记录';
  const op = draft.nodes.find((n) => n.data.operationCode === 'ACT-SLP-Filter')!;
  op.data.note = '操作备注不进入上下文';
  return {
    ...ranked,
    draft,
    audit: audit(draft),
    selectedOperation: op.id,
    measurement: 'C · 1 ↔ O · 3 · 1.23 Å',
    progress: '已完成 · 研究报告 · 6 / 6',
  };
}

describe('current mission evidence', () => {
  it('separates patent matches, local DOI records and weak model predictions in the current and restored reports', () => {
    const choice = { ...structuredClone(original[1]), id: 'evidence-test' };
    const api: InferenceResult = { ...result, id: 'model-revision', source: 'api', routes: [choice] };
    const records = choice.reactions.map(
      (rx, i): StepEvidence => ({
        reactionId: rx.id,
        model: 'Fixture predictor',
        retrievedAt: '2026-12-16T12:00:00.000Z',
        topic: 'Mock topic',
        neighbors: i ? 1 : 3,
        state: i ? 'weak' : 'ok',
        literature: i ? 'offline' : 'ok',
        patents: i
          ? [{ id: 'US7654321A1', row: 88, similarity: 0.28, match: 'analog', conditions: {} }]
          : [
              { id: 'US123456A1', row: 1, match: 'exact', similarity: 1, conditions: { solvent: '组分甲' } },
              { id: 'US2345678', row: 2, match: 'analog', similarity: 0.72, conditions: { solvent: '组分甲' } },
              { id: 'US3456789B2', row: 3, match: 'analog', similarity: 0.62, conditions: {} },
            ],
        predictions: i ? [] : [{ role: 'solvent', value: '组分甲', support: 2, sources: ['US123456A1', 'US2345678'] }],
        papers: i
          ? []
          : [
              {
                title: 'Mock topic paper',
                doi: '10.1234/local-article',
                url: 'https://doi.org/10.1234/local-article',
                year: '2024',
                journal: 'Mock journal',
                provider: 'OpenAlex 本地快照',
              },
            ],
      }),
    );
    const bundle: EvidenceBundle = { version: 1, resultId: api.id, routeId: choice.id, steps: [...records].reverse() };
    const initial = proposal(api, choice);
    const live: Evidence = { ...waiting, bundle, draft: initial, result: api, ranking: analyze(api, 'score') };
    const draft = attachEvidence(initial, bundle);
    const persisted: Evidence = {
      ...live,
      draft,
      bundle: undefined,
      selectedOperation: draft.nodes.find((n) => n.data.reactionId === records[1].reactionId)?.id,
    };
    const output = report(live);
    expect(report(persisted)).toBe(output);
    expect(output).toContain('## 实验评审方案');
    expect(output).toContain('[US123456A1](https://patents.google.com/patent/US123456A1/en)');
    expect(output).toContain('USPTO_Condition train.csv 第 1 行');
    expect(output).toContain('不含表头');
    expect(output).toContain('结构类似专利');
    expect(output).toContain('Mock topic paper');
    expect(output).toContain('10.1234/local-article');
    expect(output).not.toContain('https://doi.org/');
    expect(output).toContain('不能作为操作证据');
    expect(output).toContain('温度、用量、时间');
    expect(output).toContain('弱证据');
    expect(output).toContain('数据缺口');
    const first = answerEvidence(persisted, '第 1 步的实验依据是什么？')!;
    expect(first).toContain('精确匹配专利 US123456A1');
    expect(first).toContain('2 项专利支持');
    expect(first).not.toContain('US7654321A1');
    expect(answerEvidence(persisted, '当前步骤的实验依据是什么？')).toContain('US7654321A1');
    expect(answerEvidence(live, '预测条件来自哪里？')).toContain('支持来源 US123456A1、US2345678');
    expect(answerEvidence(live, '哪些步骤证据不足？')).toContain('第 2 步');
    expect(answerEvidence(live, '哪些步骤证据不足？')).not.toContain('第 1 步');
    expect(answerEvidence(live, '第 101 步的证据是什么？')).toContain('范围是 1 到 2');
    expect(answerEvidence(live, '第 1 条路线的证据是什么？')).toContain('按反应步骤编号');
    expect(evidenceText(persisted)).toContain('1 步存在证据缺口');
    const stale = { ...live, bundle: { ...bundle, routeId: 'other' } };
    expect(report(stale)).not.toContain('US123456A1');
    expect(answerEvidence(stale, '预测条件来自哪里？')).toContain('暂不能引用');
    expect(report({ ...live, result })).not.toContain('US123456A1');
    const unavailable: StepEvidence = {
      ...records[0],
      patents: [],
      predictions: [],
      neighbors: 0,
      state: 'unavailable',
    };
    const offline = { ...live, bundle: { ...bundle, steps: [unavailable, records[1]] } };
    const response = answerEvidence(offline, '第一步的实验依据是什么？')!;
    expect(response).toContain('模型不可用');
    expect(response).toContain('10.1234/local-article');
    expect(response).not.toContain('US123456A1');
  });
  it('presents API evidence, unmatched starting structures and review notes independently of sample data', () => {
    // Graph fixture only. The fake model does not provide experimental procedures or inventory.
    const molecule = { ...target, id: 'custom', name: '自定义结构', smiles: 'CCO', formula: 'C₂H₆O' };
    const api: InferenceResult = {
      id: 'model-1',
      source: 'api',
      createdAt: result.createdAt,
      input: { mode: 'molecule', name: molecule.name, smiles: molecule.smiles },
      model: { name: 'TestModel', version: 'v1', dataset: 'test-data', stock: 'PaRoutes test', elapsedMs: 34 },
      routes: [
        {
          id: 'api-1',
          name: '预测候选 01',
          steps: 1,
          score: 45,
          availability: 50,
          duration: '未知',
          description: '',
          model: { solved: false, matched: 1, total: 2 },
          nodes: [
            { id: 'a', kind: 'starting', name: '结构甲', smiles: 'O', referenceStock: true },
            { id: 'b', kind: 'starting', name: '结构乙', smiles: 'C', referenceStock: false },
            { id: 't', kind: 'target', name: '自定义结构', smiles: 'CCO' },
          ],
          edges: ['a', 'b'].map((source) => ({ id: source, source, target: 't', label: '测试' })),
          reactions: [
            {
              id: 'rx1',
              name: '测试关系',
              inputs: ['a', 'b'],
              output: 't',
              description: '',
              prediction: { template: 37, prior: 0.02, filter: 0.75 },
            },
          ],
        },
      ],
    };
    const prediction = analyze(api, 'available');
    const draft = proposal(api, prediction.chosen!);
    const check = audit(draft);
    const e: Evidence = {
      ...waiting,
      goal: { ...goal, target: molecule, real: true },
      result: api,
      ranking: prediction,
      draft,
      audit: check,
      selectedOperation: check.operations[0].id,
    };
    expect(check.operations[0].data.sourceData?.prediction).toEqual(api.routes[0].reactions[0].prediction);
    for (const text of [report(e), evidenceText(e), answerEvidence(e, '数据来源和命中率？')!]) {
      expect(text).toContain('TestModel');
      expect(text).toContain('PaRoutes test');
      expect(text).toContain('test-data');
      expect(text).toContain('未命中');
      expect(text).toContain('结构乙');
      expect(text).toContain('50%（1/2）');
      expect(text).toContain('未经实验验证');
      expect(text).toContain('实际库存未知');
      expect(text).not.toMatch(/演示|纯化|MI251|参考草稿|可得性/);
    }
    expect(answerEvidence(e, '为什么选这条？')).toContain('参考库命中率');
    expect(answerEvidence(e, '当前设备')).toContain('未分配设备');
    expect(answerEvidence(e, '当前设备')).toContain('rx1');
    expect(answerEvidence(e, '哪些物料待核对？')).toContain('SMILES O');
    expect(answerEvidence(e, '哪些物料待核对？')).toContain('需求未填写');
    const previous = completed();
    const stale = { ...e, draft: previous.draft, audit: previous.audit };
    for (const text of [report(stale), evidenceText(stale), answerEvidence(stale, '物料核对')!]) {
      expect(text).not.toMatch(/MI251|纯化|干燥剂|过滤/);
    }
    const oldApi = { ...api, model: undefined };
    const old = { ...e, result: oldApi, ranking: analyze(oldApi, 'available'), draft: undefined, audit: undefined };
    expect(report(old)).toContain('接口指标');
    expect(report(old)).not.toMatch(/PaRoutes|命中率/);
  });
  it('distinguishes a focused precursor from the target, including measurements and model input', () => {
    const focus = { name: '聚焦的前体', smiles: 'O=C=O' };
    const e = { ...ranked, focus, measurement: 'O · 1 ↔ O · 3 · 2.34 Å' };
    expect(answerEvidence(e, '当前分子是什么？')).toBe('聚焦的前体 · CO2 · O=C=O');
    expect(answerEvidence(e, '当前目标分子是什么？')).toContain(target.name);
    expect(answerEvidence(e, '这个分子的分子式是什么？')).not.toContain(target.name);
    expect(evidenceText(e)).toContain('当前分子 · 聚焦的前体');
    expect(evidenceText(e)).toContain('研究目标 · ' + target.name);
    expect(evidenceText(e)).toContain('2.34 Å');
    const markdown = report(e);
    expect(markdown).toContain('# ' + target.name + ' · 研究报告');
    expect(markdown).not.toContain(focus.name);
    expect(markdown).not.toContain('2.34 Å');
    expect(report({ ...e, focus: target })).toContain('2.34 Å');
  });

  it('labels the source of custom structures consistently without making up demo routes', () => {
    const custom = { ...target, id: 'custom', name: '自定义分子', smiles: 'CCO', formula: 'C₂H₆O' };
    const e: Evidence = { ...waiting, goal: { ...goal, target: custom, scope: 'structure' } };
    for (const output of [report(e), evidenceText(e), answerEvidence(e, '数据来源是什么？')!]) {
      expect(output).toContain('用户输入');
      expect(output).not.toContain('内置示例');
      expect(output).not.toContain('内置演示');
      expect(output).not.toContain(target.name);
    }
  });

  it('explains why a valid manual selection differs from the current default, in original numbering', () => {
    const e = { ...ranked, preferred: 1, ranking: analyze(result, goal.preference, undefined, original[0].id) };
    for (const output of [
      answerEvidence(e, '为什么选第一条？')!,
      answerEvidence(e, '默认首选是哪一条？')!,
      report(e),
      evidenceText(e),
    ]) {
      expect(output).toContain('指定');
      expect(output).toContain('第 3 条「' + original[2].name + '」排在首位');
      expect(output).toContain('可得性减少 7 个百分点');
    }
    expect(answerEvidence(e, '当前限制')).toContain('指定原始第 1 条');
    const match = { ...ranked, preferred: 3, ranking: analyze(result, goal.preference, undefined, original[2].id) };
    expect(answerEvidence(match, '为什么选这条？')).toContain('与默认排序首选一致');
  });

  it('explains per-route blockers and a rejected override even when ranking has not been published', () => {
    const e = {
      ...ranked,
      goal: { ...goal, limit: 1 },
      ranking: analyze(result, goal.preference, undefined, undefined, 1),
    };
    expect(answerEvidence(e, '哪里受阻了？')).toContain('2 条受阻，1 条符合条件');
    expect(answerEvidence(e, '哪里受阻了？')).toContain('超过 1 步');
    expect(answerEvidence(e, '哪里受阻了？')).not.toContain(original[0].name);
    const failed = { ...e, ranking: undefined, preferred: 3, error: '指定路线受当前限制阻挡。' };
    const why = answerEvidence(failed, '哪里受阻了？');
    expect(why).toContain(failed.error);
    expect(why).toContain('指定的第 3 条');
    expect(why).toContain('超过 1 步');
    expect(evidenceText(failed)).toContain(failed.error);
    expect(failed.ranking).toBeUndefined();
    expect(answerEvidence({ ...waiting, error: '推理未完成。' }, '哪里受阻了？')).toBe('推理未完成。');
  });

  it('reports only the completed stages when interrupted before routes or ranking', () => {
    expect(answerEvidence(waiting, '现在做到哪了？')).toContain(waiting.progress);
    for (const q of ['为什么选这条？', '比较第1条和第2条', '风险在哪里？', '如果乙酸酐不能外购呢？']) {
      expect(answerEvidence(waiting, q)).toContain('还没有候选结果');
    }
    expect(answerEvidence({ ...waiting, result }, '为什么选这条？')).toContain('尚未完成筛选');
    expect(answerEvidence(ranked, '哪些物料待核对？')).toContain('尚未生成实验草稿');
    expect(report(waiting)).not.toContain(original[0].name);
    const structure = { ...waiting, goal: { ...goal, scope: 'structure' as const } };
    expect(answerEvidence(structure, '为什么选这条？')).toContain('只观察');
    expect(report(structure)).not.toContain('## 路线比较');
  });

  it('preserves original ordinals when the ranking reverses them and compares real changes', () => {
    expect(ranked.ranking!.chosen).toBe(original[2]);
    expect(answerEvidence(ranked, '为什么选这条？')).toContain('第 3 条「' + original[2].name + '」');
    const comparison = answerEvidence(ranked, '比较第1条和第2条')!;
    expect(comparison).toContain('第 1 条「' + original[0].name + '」');
    expect(comparison).toContain('第 2 条「' + original[1].name + '」');
    expect(comparison).not.toContain(original[2].name);
    expect(comparison).toContain('增加 5 个百分点');
    expect(answerEvidence(ranked, '换另一条会怎样？')).toContain('步数减少 1 步');
    expect(answerEvidence(ranked, '比较第 1001 条和第三条')).toContain('原始候选编号');
    expect(answerEvidence(ranked, '风险在哪里？')).toContain('乙酸酐 · 减少 3 条');
  });

  it('keeps a manual selection, the active step limit and the live batch unchanged during what-if questions', () => {
    const snapshot = structuredClone(ranked);
    expect(answerEvidence(ranked, '如果乙酸酐不能外购呢？')).toContain('3 条变为 1 条');
    expect(answerEvidence(ranked, '如果全程排除乙酸酐呢？')).toContain('本批次无解');
    expect(answerEvidence(ranked, '如果乙酸甲酯不能外购呢？')).toContain('未找到前体');
    expect(ranked).toEqual(snapshot);
    const bounded = {
      ...ranked,
      goal: { ...goal, limit: 2 },
      ranking: analyze(result, 'available', undefined, original[0].id, 2),
    };
    expect(answerEvidence(bounded, '如果乙酸酐不能外购呢？')).toContain('2 条变为 0 条');
    expect(answerEvidence(bounded, '当前限制')).toContain('最多 2 步');
    expect(answerEvidence(bounded, '为什么选这条？')).toContain('已按你的选择指定');
    expect(bounded.ranking.chosen).toBe(original[0]);
  });

  it('identifies a blocked batch without inventing an alternate or a draft', () => {
    const constraint = { name: '乙酸酐', mode: 'exclude' as const };
    const blocked = { ...ranked, goal: { ...goal, constraint }, ranking: analyze(result, 'score', constraint) };
    expect(answerEvidence(blocked, '换另一条会怎样？')).toContain('没有符合');
    expect(answerEvidence(blocked, '当前设备')).toContain('未生成');
    expect(report(blocked)).toContain('乙酸酐是中间体');
    expect(report(blocked)).not.toContain('本轮选定');
  });

  it('describes model selection and unresolved materials without claiming real measurements or stock', () => {
    const e = completed();
    const device = answerEvidence(e, '当前设备')!;
    expect(device).toContain('过滤');
    expect(device).toContain('固液提纯平台');
    expect(device).toContain('未读取真实运行状态');
    expect(answerEvidence(e, '测距结果')).toContain(e.measurement);
    const items = answerEvidence(e, '哪些物料待核对？')!;
    expect(items).toContain('库存未知');
    expect(items).toContain('MI251106000003');
    expect(items).toContain('需求未填写');
    expect(items).not.toContain('需补料');
  });

  it.each(['暂停执行', '停止', '改用第一条', '请导出报告', '换成布洛芬', '改为最短路线', '什么是芳香性？'])(
    'leaves commands or unsupported questions to the controller for %s',
    (q) => {
      expect(answerEvidence(ranked, q)).toBeNull();
    },
  );

  it('exports a reproducible report and a bounded, allow-listed summary for the current task', () => {
    const e = completed();
    const markdown = report(e);
    expect(markdown).toBe(report(e));
    expect(markdown).toContain('内置演示候选');
    expect(markdown).toContain('| 1 | ' + original[0].name + ' |');
    expect(markdown).toContain('未连接设备');
    expect(markdown).toContain('MI251106000003');
    for (const text of [markdown, evidenceText(e)]) {
      expect(text).toContain(target.name);
      expect(text).toContain('第 4 版');
      expect(text).not.toContain('原始用户指令');
      expect(text).not.toContain('其他实验的私密记录');
      expect(text).not.toContain('操作备注');
    }
    const altered = {
      ...e,
      audit: {
        ...e.audit!,
        materials: [{ name: 'A | B\n# title <img>', code: 'id', demand: 'x'.repeat(2500), status: '待核对' }],
      },
    };
    expect(report(altered)).not.toContain('\n# title');
    expect(report(altered)).not.toContain('<img>');
    expect(evidenceText(altered).length).toBeLessThanOrEqual(1600);
  });
});

it('summarizes the actual selected route without promising experimental results', () => {
  const query = '用一句话向新同事介绍当前的研究，不能涉及实际工艺。';
  expect(answerEvidence(waiting, query)).toContain('还没有候选');
  const summary = answerEvidence(
    { ...ranked, preferred: 2, ranking: analyze(result, 'available', undefined, original[1].id) },
    query,
  );
  expect(summary).toContain('指定');
  expect(summary).toContain(original[1].name);
  expect(summary).toContain('演示');
  expect(summary).toContain('尚未验证');
});
