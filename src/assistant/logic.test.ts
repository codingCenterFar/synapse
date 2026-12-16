import { afterEach, describe, expect, it, vi } from 'vitest';
import { blankRules, buildAtlas, solve } from '../scenarios/engine';
import { examples } from '../scenarios/sources';
import { builtinTemplate } from '../workflow/catalog';
import { collectMaterialDemands } from '../workflow/materials';
import { dispatchAction } from './actions';
import { scopeFor, useAssistant, type Scene, type ToolPage } from './bridge';
import { respond, sourceLabel } from './client';
import { contextText, localAnswer, suggestions } from './logic';
import { quickTools } from './QuickTools';
import { proposal } from './mission/proposal';
import { emptyThread, readThreads, storeThreads } from './threads';

type Page<V extends ToolPage['view']> = Extract<ToolPage, { view: V }>;
function scope(page: ToolPage) {
  return scopeFor(page.view, false, { ...useAssistant.getState(), pages: { [page.view]: page } });
}

const target = examples.find((example) => example.id === 'preset:aspirin')!;
const [short, medium, long] = [...target.routes].sort((a, b) => a.steps - b.steps);
function routes(): Page<'routes'> {
  return {
    view: 'routes',
    name: target.name,
    batch: 'first',
    result: {
      id: target.resultId,
      input: { smiles: target.smiles, mode: 'molecule' },
      source: 'demo',
      routes: target.routes,
      createdAt: '2026-12-01',
    },
    ordered: [long, short, medium],
    comparison: [],
    preview: long,
    stress: false,
    previewRoute: vi.fn(),
    compare: vi.fn(),
    adopt: vi.fn(),
    create: vi.fn(async () => null),
  };
}

function workflow(template = 'reference'): Page<'workflow'> {
  const document = builtinTemplate(template);
  return {
    view: 'workflow',
    document,
    name: document.name,
    stocks: {},
    step: 2,
    apply: vi.fn(() => null),
    gotoStep: vi.fn(),
    locate: vi.fn(),
    back: vi.fn(),
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('live research context', () => {
  function predicted(): Page<'routes'> {
    const page = routes();
    const ordered = [1, 2].map((matched, index) => ({
      id: 'mock-' + index,
      name: '接口候选 ' + index,
      description: '',
      score: 80 - index,
      steps: 1,
      availability: matched * 50,
      duration: '未知',
      model: { matched, total: 2, solved: matched === 2 },
      nodes: [
        { id: 'a', kind: 'starting' as const, name: '结构甲', smiles: 'O', referenceStock: true },
        { id: 'b', kind: 'starting' as const, name: '结构乙', smiles: 'C', referenceStock: matched === 2 },
        { id: 'goal', kind: 'target' as const, name: '目标结构', smiles: 'CO' },
      ],
      edges: ['a', 'b'].map((source) => ({ id: source, source, target: 'goal', label: '测试关系' })),
      reactions: [{ id: 'test-rx-' + index, name: '测试关系', inputs: ['a', 'b'], output: 'goal', description: '' }],
    }));
    return {
      ...page,
      ordered,
      preview: ordered[0],
      name: '目标结构',
      result: {
        ...page.result,
        source: 'api',
        input: { smiles: 'CO', mode: 'molecule' },
        routes: ordered,
        model: { name: 'MockModel', version: 'v1', dataset: 'test', stock: 'PaRoutes test', elapsedMs: 32 },
      },
    };
  }

  it('resolves editor model selection independently of the local language model', () => {
    const page: Page<'editor'> = {
      view: 'editor',
      name: target.name,
      smiles: target.smiles,
      raw: target.smiles,
      mode: 'draw',
      products: 1,
      options: { strategy: 'available', maxRoutes: 3, maxSteps: 6 },
      ready: true,
      demo: false,
      localModel: true,
      start: vi.fn(async () => {}),
    };
    const here = scope(page);
    expect(sourceLabel(here)).toContain('本机逆合成模型');
    expect(localAnswer(here, '当前推理来源是什么？')?.actions).toBeUndefined();
    expect(localAnswer(here, '开始逆合成推理')?.rows).toContainEqual(['当前策略', '优先参考库命中率']);
    expect(contextText(here)).toContain('实际库存未知');
    expect(sourceLabel(scope({ ...page, localModel: false }))).toContain('已配置的逆合成接口');
    expect(sourceLabel(scope({ ...page, demo: true, localModel: false }))).toContain('演示');
  });

  it('separates model coverage from real stock for a full response or route-only metadata', () => {
    const page = predicted();
    for (const model of [page.result.model, undefined]) {
      const here = scope({ ...page, result: { ...page.result, model } });
      const comparison = localAnswer(here, '比较第一条和第二条路线')!;
      expect(comparison.text).toContain('评分仅用于排序');
      expect(comparison.rows?.[0][1]).toContain('参考库命中率 50%（1/2）');
      expect(localAnswer(here, '哪条路线可得性最高？')?.topic?.route).toBe('mock-1');
      const info = localAnswer(here, '当前预览路线的参考库命中率是多少？')!;
      expect(info.rows).toContainEqual(['待展开或核查来源', '结构乙']);
      expect(info.text).toContain('实际库存未知');
      expect(info.actions).toBeUndefined();
      expect(contextText(here)).toContain('未经实验验证');
      expect(contextText(here)).not.toContain('可得性');
      expect(quickTools(here).map((t) => t[0])).toContain('参考库命中率');
    }
    const ordinary = scope(routes());
    expect(contextText(ordinary)).toContain('可得性');
    expect(contextText(ordinary)).not.toContain('参考库命中率');
    const legacy = scope({ ...routes(), result: { ...routes().result, source: 'api' } });
    expect(localAnswer(legacy, '解读当前预览路线')?.text).toContain('接口提供的指标');
    expect(contextText(legacy)).not.toContain('参考库命中率');
  });

  it('acknowledges real review data when drafting and selecting a review in 3D', async () => {
    const page = predicted();
    const selected = page.ordered[0];
    const draft = localAnswer(scope({ ...page, selected: selected.id }), '根据已采用路线创建实验')!;
    expect(draft.actions).toMatchObject([{ kind: 'draft', label: '新建评审草稿', confirm: true }]);
    expect(draft.text).not.toContain('空白');
    const summaryOnly = {
      ...page,
      selected: selected.id,
      ordered: page.ordered.map((r) => ({ ...r, model: undefined })),
    };
    expect(localAnswer(scope(summaryOnly), '新建评审草稿')?.actions?.[0].label).toBe('新建评审草稿');
    expect(localAnswer(scope(summaryOnly), '先别建评审')?.actions).toBeUndefined();
    const document = proposal(page.result, selected);
    const op = document.nodes.find((n) => n.data.kind === 'operation')!;
    const showLab = vi.fn();
    const here = scope({ ...workflow('blank'), document, scene: true, selected: op.id, showLab });
    expect(here.hint).toContain('三维评审');
    expect(sourceLabel(here)).toContain('模型评审草稿');
    expect(suggestions(here)).toContain('说明所选评审节点');
    expect(quickTools(here).map((t) => t[0])).toContain('三维评审');
    expect(localAnswer(here, '当前设备是什么？')?.text).toContain('未分配设备');
    expect(localAnswer(here, '说明所选评审节点')?.rows).toContainEqual(['核对状态', '待核对']);
    const lab = localAnswer(here, '在三维评审中选择节点')!;
    const outcome = await dispatchAction(lab.actions![0], here.key, here, vi.fn(), vi.fn());
    expect(showLab).toHaveBeenCalledWith(op.id);
    expect(outcome.ask).toBe('说明所选评审节点');
    expect(contextText(here)).not.toContain('三维实验台');
  });

  it('keeps portfolio wording tied to its own candidate source', () => {
    const page = predicted();
    const atlas = buildAtlas([
      { id: 'api', origin: 'api', name: page.name, resultId: page.result.id, smiles: 'CO', routes: page.ordered },
    ]);
    const rules = { ...blankRules(), objective: 'supply' as const };
    const here = scope({
      view: 'strategy',
      name: page.name,
      atlas,
      rules,
      result: solve(atlas, rules),
      target: 'api',
      apply: vi.fn(),
      scan: vi.fn(),
    });
    expect(localAnswer(here, '解释当前推演')?.text).toContain('参考库命中率高');
    expect(contextText(here)).toContain('实际库存未知');
    expect(contextText(here)).not.toContain('演示');
  });
});

describe('editor scope', () => {
  function editor(): Page<'editor'> {
    return {
      view: 'editor',
      name: target.name,
      smiles: target.smiles,
      raw: target.smiles,
      mode: 'draw',
      demo: true,
      ready: true,
      products: 1,
      start: vi.fn(async () => {}),
      options: { strategy: 'balanced', maxRoutes: 3, maxSteps: 6 },
    };
  }

  it('keeps the target name distinct from the workspace label and answers the direct query locally', () => {
    const here = scope(editor());
    expect(localAnswer(here, '请只写出画布目标的中文名称。')?.text).toBe('阿司匹林');
    expect(contextText(here)).toContain('当前画布目标分子的中文名称 = 阿司匹林');
    expect(contextText(here)).toContain('页面栏目 = 分子设计');
    expect(localAnswer(scope({ ...editor(), name: '自定义目标' }), '当前目标叫什么？')?.title).toBe('未识别目标名称');
    expect(localAnswer(scope(routes()), '现在有几种合成路径，评分分别是多少？')?.rows).toHaveLength(3);
  });

  it('carries a shortest-route request into the next page only via the confirmation action', () => {
    const page = editor();
    const answer = localAnswer(scope(page), '找出最短路线，带我建实验草稿');
    const command = answer?.actions?.find((a) => a.kind === 'infer');
    expect(command?.kind).toBe('infer');
    expect(command?.confirm).toBe(true);
    expect(page.start).not.toHaveBeenCalled();
    if (command?.kind !== 'infer' || !command.then) throw new Error('missing follow-up');
    expect(localAnswer(scope(routes()), command.then)?.topic?.route).toBe(short.id);
  });

  it('rejects stale measurements after the user selects a new atom', async () => {
    // Two unconnected test coordinates give an unambiguous 3-4-5 distance.
    const page = { ...editor(), name: '测试坐标', smiles: '[He].[He]', raw: '[He].[He]' };
    const scene: Scene = {
      smiles: page.smiles,
      highlight: null,
      fill: false,
      measurement: '',
      apply: vi.fn(),
      model: {
        ambiguous: false,
        formula: 'He2',
        bonds: [],
        atoms: [
          { element: 'He', isotope: 0, charge: 0, source: 0, xyz: [0, 0, 0] },
          { element: 'He', isotope: 0, charge: 0, source: 1, xyz: [3, 0, 4] },
        ],
      },
    };
    const bridge = { ...useAssistant.getState(), pages: { editor: page } };
    const before = scopeFor('editor', false, { ...bridge, scene });
    const answer = localAnswer(before, '测量 1 和 2 号原子的距离')!;
    expect(answer.title).toContain('5.00 Å');
    const command = answer.actions!.find((a) => a.kind === 'scene')!;
    expect(command).toMatchObject({ change: { type: 'measure', indices: [0, 1] } });
    const after = scopeFor('editor', false, { ...bridge, scene: { ...scene, measurement: 'He · 2' } });
    await expect(dispatchAction(command, before.key, after, vi.fn(), vi.fn())).rejects.toThrow(/变化/);
    expect(scene.apply).not.toHaveBeenCalled();
    expect(scopeFor('editor', false, { ...bridge, scene: { ...scene, smiles: 'different' } }).scene).toBeUndefined();
  });
});

describe('route conversation', () => {
  it('numbers candidates in displayed order and evaluates the shortest route without rearranging it', () => {
    const page = routes();
    const here = scope(page);
    const comparison = localAnswer(here, '比较第 1 条和第三条路线');
    expect(comparison?.actions).toMatchObject([{ kind: 'compare', routes: [long.id, medium.id] }]);
    expect(localAnswer(here, '哪条路线最短？')?.topic?.route).toBe(short.id);
    expect(page.ordered.map((r) => r.id)).toEqual([long.id, short.id, medium.id]);
    expect(page.compare).not.toHaveBeenCalled();
  });

  it('uses the last referenced candidate only in the same batch and honors an explicit preview', () => {
    const page = routes();
    const here = scope(page);
    const topic = localAnswer(here, '那第三条呢？')?.topic;
    expect(topic).toMatchObject({ batch: 'first', route: medium.id });
    const adoption = localAnswer(here, '就用它', topic)?.actions?.find((a) => a.kind === 'adopt');
    expect(adoption).toMatchObject({ route: medium.id, confirm: true });
    expect(localAnswer(here, '采用当前预览路线', topic)?.topic?.route).toBe(long.id);
    const next = scope({ ...page, batch: 'second' });
    expect(localAnswer(next, '就用它', topic)?.actions?.some((a) => a.kind === 'adopt')).not.toBe(true);
    expect(page.adopt).not.toHaveBeenCalled();
  });

  it('resolves visible page numbers separately from an explicit batch-wide reference', () => {
    const page = routes();
    const ordered = Array.from({ length: 11 }, (_, index) => ({
      ...page.ordered[index % 3],
      id: 'r' + (index + 1),
      name: '展示候选 ' + (index + 1),
    }));
    const here = scope({
      ...page,
      ordered,
      result: { ...page.result, routes: ordered },
      preview: ordered[9],
      listing: { items: ordered.slice(8), page: 2, pages: 2, total: 11, query: '', filter: 'all', sort: 'score' },
    });
    const topic = localAnswer(here, '本页第一条路线')?.topic;
    expect(topic?.route).toBe('r9');
    expect(localAnswer(here, '全批次第一条路线')?.topic?.route).toBe('r1');
    expect(localAnswer(here, '就用这条', topic)?.topic?.route).toBe('r10');
    expect(localAnswer(here, '比较第一条和第三条路线')?.actions).toMatchObject([
      { kind: 'compare', routes: ['r9', 'r11'] },
    ]);
  });

  it.each(['先别采用第三条', '不要新建实验草稿', '采用第 4 条路线', '采用第 0 条路线', '采用第十一条', '采用第1001条'])(
    'does not propose a write for "%s"',
    (q) => {
      const answer = localAnswer(scope({ ...routes(), selected: long.id }), q);
      expect(answer).toBeTruthy();
      expect((answer?.actions ?? []).filter((a) => a.kind === 'adopt' || a.kind === 'draft')).toEqual([]);
    },
  );

  it('links a new draft to the adopted route, even while another route is previewed', () => {
    const page = { ...routes(), selected: medium.id };
    const result = localAnswer(scope(page), '根据已采用路线创建实验');
    expect(result?.topic?.route).toBe(medium.id);
    expect(result?.actions).toMatchObject([{ kind: 'draft', confirm: true }]);
    expect(page.create).not.toHaveBeenCalled();
  });

  it('rejects an earlier adoption after the order changes before calling workspace handlers', async () => {
    const page = routes();
    const initial = scope(page);
    const action = localAnswer(initial, '采用第 2 条路线')!.actions!.find((a) => a.kind === 'adopt')!;
    const updated = scope({ ...page, ordered: [medium, long, short] });
    await expect(dispatchAction(action, initial.key, updated, vi.fn(), vi.fn())).rejects.toThrow(/变化/);
    expect(page.previewRoute).not.toHaveBeenCalled();
    expect(page.adopt).not.toHaveBeenCalled();
  });
});

describe('workflow tools', () => {
  function repeated() {
    const page = workflow('blank');
    page.showLab = vi.fn();
    page.document.nodes = ['MAT-1', 'MAT-10', 'MAT-3', 'MAT-4'].map((code, i) => ({
      id: 'node-' + (i + 1),
      type: 'workflow',
      position: { x: 0, y: i * 120 },
      data: {
        kind: 'operation',
        platformId: 3,
        operationName: '重复操作',
        operationCode: 'OP',
        note: '',
        fields: [
          {
            key: 'material',
            name: '同一标签',
            category: 'OBJECT',
            meta_data: { model: 'material.MaterialInfo' },
          },
          { key: 'amount', category: 'FLOAT', meta_data: { quantity_for: 'material', unit: 'g' } },
        ],
        parameters: {
          material: { name: i === 0 || i === 3 ? '同名项' : '样本' + (i + 1), code },
          amount: i + 1,
        },
      },
    }));
    return page;
  }

  it('resolves whole material codes before shared labels, duplicate names and stale selection', async () => {
    const page = repeated();
    page.selected = 'node-1';
    const here = scope(page);
    const answer = localAnswer(here, '核对物料同一标签 MAT-4 的库存')!;
    expect(answer.topic?.material).toBe('material:MAT-4');
    const action = answer.actions!.find((a) => a.kind === 'locate')!;
    await dispatchAction(action, here.key, here, vi.fn(), vi.fn());
    expect(page.locate).toHaveBeenCalledWith('node-4', 'amount');
    expect(localAnswer(here, '同名项物料 MAT-10 的库存', answer.topic)?.topic?.material).toBe(
      'material:MAT-10',
    );
    expect(localAnswer(here, '核对物料同一标签 MAT-100 的库存')?.title).toContain('未找到');
    expect(localAnswer(here, '核对物料 MAT-10 与 MAT-1 的库存')?.topic).toBeUndefined();
  });

  it('follows the selected duplicate by ID in the inspector and the 3D view', () => {
    const page = repeated();
    page.selected = 'node-4';
    const here = scope(page);
    expect(localAnswer(here, '说明所选重复操作有哪些参数')?.actions?.[0]).toMatchObject({
      kind: 'locate',
      node: 'node-4',
    });
    expect(localAnswer(here, '在三维实验台查看当前操作')?.actions).toMatchObject([
      { kind: 'lab', node: 'node-4' },
    ]);
    expect(localAnswer(here, '在三维实验台查看重复操作，物料 MAT-10')?.actions).toMatchObject([
      { kind: 'lab', node: 'node-2' },
    ]);
    expect(localAnswer(here, '核对当前操作的物料库存')?.topic?.material).toBe('material:MAT-4');
    expect(localAnswer(here, '核对同一标签的物料库存')?.topic?.material).toBe('material:MAT-4');
  });

  it('disambiguates duplicate names by displayed position and refuses conflicting hints', () => {
    const here = scope(repeated());
    expect(localAnswer(here, '重复操作有哪些参数')?.actions?.map((a) => a.label)).toEqual([
      '1 · 重复操作',
      '2 · 重复操作',
      '3 · 重复操作',
      '4 · 重复操作',
    ]);
    expect(localAnswer(here, '在三维实验台查看重复操作')?.actions).toHaveLength(4);
    expect(localAnswer(here, '在三维实验台查看第四个操作')?.actions).toMatchObject([
      { kind: 'lab', node: 'node-4' },
    ]);
    expect(localAnswer(here, '定位第 3 个操作参数')?.actions?.[0]).toMatchObject({
      kind: 'locate',
      node: 'node-3',
    });
    expect(localAnswer(here, '定位第 33 个操作参数')?.actions).toBeUndefined();
    expect(localAnswer(here, '第 2 步物料 MAT-4 的库存')?.actions).toMatchObject([{ kind: 'step', step: 3 }]);
    for (const q of ['同名项还有多少库存', '核对同一标签的物料库存']) {
      const answer = localAnswer(here, q)!;
      expect(answer.title).toContain('指定物料编码');
      expect(answer.actions?.some((a) => a.kind === 'locate')).toBe(false);
      expect(answer.topic).toBeUndefined();
    }
  });

  it('keeps aggregate stock for repeated references but locates the selected occurrence', () => {
    const page = repeated();
    page.document.nodes[3].data.parameters.material = page.document.nodes[0].data.parameters.material;
    let here = scope(page);
    expect(
      localAnswer(here, '核对物料 MAT-1 的库存')?.actions?.filter((a) => a.kind === 'locate'),
    ).toHaveLength(2);
    page.selected = 'node-4';
    here = scope(page);
    const answer = localAnswer(here, '核对物料 MAT-1 的库存')!;
    expect(answer.rows?.[0][1]).toContain('5 g');
    expect(answer.actions?.filter((a) => a.kind === 'locate')).toMatchObject([
      { node: 'node-4', field: 'amount' },
    ]);
  });

  it('counts an incomplete draft name as one extra error and links to the basic information step', () => {
    const page = workflow('blank');
    const unnamed = localAnswer(scope(page), '检查流程和缺失参数')!;
    const name = '测试实验';
    const named = localAnswer(scope({ ...page, name, document: { ...page.document, name } }), '检查流程和缺失参数')!;
    const errors = Number(named.facts?.find(([label]) => label === '错误')?.[1]);
    expect(unnamed.facts).toContainEqual(['错误', String(errors + 1)]);
    expect(unnamed.actions).toContainEqual(expect.objectContaining({ kind: 'step', step: 1 }));
  });

  it('allows the reference flow only on an unchanged empty draft', async () => {
    const empty = workflow('blank');
    const original = scope(empty);
    const command = localAnswer(original, '载入纯化参考流程')!.actions![0];
    expect(command).toMatchObject({ kind: 'template', confirm: true });
    expect(empty.apply).not.toHaveBeenCalled();
    const newer = scope({ ...empty, document: { ...empty.document, updatedAt: 'another revision' } });
    await expect(dispatchAction(command, original.key, newer, vi.fn(), vi.fn())).rejects.toThrow(/变化/);
    expect(empty.apply).not.toHaveBeenCalled();
    const full = scope(workflow());
    expect(localAnswer(full, '载入纯化参考流程')?.actions?.some((a) => a.kind === 'template')).toBe(false);
    expect(localAnswer(full, '检查流程和缺失参数')?.facts).toContainEqual(['操作', '3']);
  });

  it('locates the exact field for a missing material amount and respects draft boundaries', async () => {
    const page = workflow();
    const here = scope(page);
    const item = localAnswer(here, '核对物料 MI251106000003 的需求和库存')!;
    expect(item.title).toContain('需求未填写');
    const command = item.actions!.find((a) => a.kind === 'locate')!;
    const filter = page.document.nodes.find((n) => n.data.operationCode === 'ACT-SLP-Filter')!;
    await dispatchAction(command, here.key, here, vi.fn(), vi.fn());
    expect(page.locate).toHaveBeenCalledWith(filter.id, 'filter_material_qty');
    expect(localAnswer(here, '那它的库存呢？', item.topic)?.rows).toHaveLength(1);
    const other = scope({ ...page, document: { ...page.document, id: 'other' } });
    expect(localAnswer(other, '那它的库存呢？', item.topic)?.rows).toHaveLength(3);
  });

  it('distinguishes unknown, mismatched and insufficient stock without disclosing private notes', () => {
    const page = workflow();
    const item = collectMaterialDemands(page.document).find((d) => d.code === 'MI251000000004')!;
    const q = '核对物料 ' + item.code + ' 的库存';
    const before = scope(page);
    expect(localAnswer(before, q)?.text).toContain('库存状态未知');
    page.stocks[item.id] = {
      source: 'manual',
      available: '2',
      unit: 'mg',
      sourceNote: 'private note',
      updatedAt: '2026-12-01',
    };
    const incompatible = scope(page);
    expect(localAnswer(incompatible, q)?.title).toContain('单位不匹配');
    page.stocks[item.id].unit = 'g';
    const matching = scope(page);
    expect(matching.key).not.toBe(incompatible.key);
    expect(localAnswer(matching, q)?.text).toContain('补齐 3 g');
    expect(localAnswer(matching, '核对物料')?.facts).toContainEqual(['需补料', '1']);
    expect(contextText(matching)).not.toContain('private note');
  });
});

describe('scenario previews', () => {
  const atlas = buildAtlas(examples);
  const substance = atlas.substances.find((s) => s.name === '乙酸酐')!;
  function scenario(): Page<'strategy'> {
    const rules = blankRules();
    return {
      view: 'strategy',
      name: substance.name,
      atlas,
      rules,
      result: solve(atlas, rules),
      target: target.id,
      focus: substance.key,
      apply: vi.fn(),
      scan: vi.fn(),
    };
  }

  it('previews different outcomes from the same base and defers application of the chosen condition', async () => {
    const page = scenario();
    const current = scope(page);
    const purchase = localAnswer(current, '如果乙酸酐不能外购呢？')!;
    const excluded = localAnswer(current, '那全程排除它呢？', purchase.topic)!;
    expect(purchase.facts).toContainEqual(['组合', '6']);
    expect(excluded.facts).toContainEqual(['组合', '0']);
    expect(page.result.combinations).toBe(81);
    expect(page.rules.conditions).toHaveLength(0);
    expect(page.apply).not.toHaveBeenCalled();
    const command = excluded.actions![0];
    expect(command).toMatchObject({ kind: 'scenario', confirm: true, focus: substance.key });
    await dispatchAction(command, current.key, current, vi.fn(), vi.fn());
    expect(page.apply).toHaveBeenCalledWith(
      { ...blankRules(), conditions: [{ key: substance.key, mode: 'exclude' }] },
      substance.key,
    );
  });

  it('does not apply a named but unknown substance to the current focus', () => {
    const answer = localAnswer(scope(scenario()), '如果未收录物质不能外购呢？');
    expect(answer?.title).toContain('确认前体');
    expect(answer?.actions).toBeUndefined();
  });
});

describe('assistant transport', () => {
  const request = () => ({
    scope: scope(routes()),
    question: '请帮我改写一段标题',
    history: '',
    mode: 'auto' as const,
    available: true,
    signal: new AbortController().signal,
    status: vi.fn(),
    chunk: vi.fn(),
  });
  function stream(events: [string, string][]) {
    const content = events.map(([type, text]) => JSON.stringify({ type, text }) + '\n').join('');
    const bytes = new TextEncoder().encode(content);
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        // Split inside UTF-8 characters and NDJSON records to exercise incremental decoding.
        for (let i = 0; i < bytes.length; i += 2) controller.enqueue(bytes.slice(i, i + 2));
        controller.close();
      },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(body, {
            headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8' },
          }),
      ),
    );
  }

  it('keeps direct tools usable offline and does not send unsupported questions', async () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    const offline = { ...request(), available: false };
    expect(await respond({ ...offline, question: '哪条路线最短？' })).toMatchObject({
      kind: 'tool',
      answer: { topic: { route: short.id } },
    });
    expect((await respond(offline)).kind).toBe('help');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('streams valid text and ignores untrusted commands from the model', async () => {
    stream([
      ['status', '生成中'],
      ['tool', 'adopt'],
      ['delta', '第一'],
      ['delta', '句。'],
      ['done', ''],
    ]);
    const req = request();
    const result = await respond(req);
    expect(result.kind).toBe('model');
    expect(result.answer.text).toBe('第一句。');
    expect(result.answer.actions).toBeUndefined();
    expect(req.status).toHaveBeenCalledWith('生成中');
    expect(req.chunk.mock.calls).toEqual([['第一'], ['第一句。']]);
  });

  it('resolves a permitted read tool against the supplied page state', async () => {
    stream([
      ['tool', 'candidates'],
      ['done', ''],
    ]);
    const result = await respond({ ...request(), question: '一共有几个选项？' });
    expect(result.kind).toBe('routed');
    expect(result.answer.rows?.map(([key]) => key)).toEqual([
      '1. ' + long.name,
      '2. ' + short.name,
      '3. ' + medium.name,
    ]);
  });

  it('rejects an in-band error even when a partial answer has rendered', async () => {
    stream([
      ['delta', '未完成'],
      ['error', '服务中断'],
    ]);
    const req = request();
    await expect(respond(req)).rejects.toThrow('服务中断');
    expect(req.chunk).toHaveBeenCalledWith('未完成');
  });

  it('rejects an interrupted stream without a completion event', async () => {
    stream([['delta', '未完成']]);
    await expect(respond(request())).rejects.toThrow(/完整回答/);
  });
});

describe('tab transcript', () => {
  it('restores display text only, including when stored JSON includes forged action fields', () => {
    let raw = '';
    vi.stubGlobal('sessionStorage', {
      getItem: () => raw,
      setItem: (_key: string, value: string) => {
        raw = value;
      },
    });
    const thread = emptyThread();
    const here = scope(routes());
    const answer = localAnswer(here, '采用第二条路线')!;
    thread.turns.push({ id: 'initial', question: '采用第二条路线', source: 'source', key: here.key, answer });
    expect(storeThreads([thread])).toBe(true);
    const data = JSON.parse(raw);
    expect(data[0][0].text).toContain(short.name);
    expect(data[0][0]).not.toHaveProperty('actions');
    expect(data[0][0]).not.toHaveProperty('key');
    Object.assign(data[0][0], { key: here.key, actions: answer.actions, answer });
    raw = JSON.stringify(data);
    const restored = readThreads()[0].turns[0];
    expect(restored.answer?.text).toContain(short.name);
    expect(restored.answer?.actions).toBeUndefined();
    expect(restored.answer?.topic).toBeUndefined();
    expect(restored.key).toBeUndefined();
  });

  it('handles corrupted or unavailable storage without throwing', () => {
    vi.stubGlobal('sessionStorage', {
      getItem: () => 'not json',
      setItem: () => {
        throw new Error('quota');
      },
    });
    expect(readThreads()[0].turns).toEqual([]);
    expect(storeThreads([emptyThread()])).toBe(false);
  });
});
