import { describe, expect, it } from 'vitest';
import { EXAMPLES } from '../../data/examples';
import type { InferenceResult } from '../../types';
import { planGoal, steerGoal, type Goal } from './intent';

const aspirin = EXAMPLES.find((example) => example.id === 'aspirin')!;
const base: Goal = { text: '研究阿司匹林', target: aspirin, preference: 'score', scope: 'full' };

describe('planning a research goal', () => {
  it('keeps requests to describe the research in the current conversation', () => {
    for (const q of [
      '用一句话向新同事介绍当前的研究，不能涉及实际工艺。',
      '请总结这轮研究的评分结果',
      '概括第三条路线的得分',
    ]) {
      expect(steerGoal(q, base)).toBeNull();
      expect(planGoal(q)).toBeNull();
    }
  });
  it('accepts polite requests without treating a question about the task as permission', () => {
    const text = '能帮我研究一下阿司匹林，尽量少走几步吗？';
    expect(planGoal(text)).toMatchObject({ text, target: aspirin, preference: 'shortest', scope: 'full' });
    expect(planGoal('我希望为布洛芬挑一条原料容易买到的路线')).toMatchObject({
      target: { id: 'ibuprofen' },
      preference: 'available',
    });
    expect(planGoal('可以帮我研究布洛芬吗？')).toMatchObject({ target: { id: 'ibuprofen' } });
    for (const prompt of [
      '能否帮我研究布洛芬？',
      '如果可以帮我研究布洛芬，按采购便利程度重新选',
      '能帮我解释一下阿司匹林路线为什么这么选吗？',
      '能帮我看看研究阿司匹林需要几步吗？',
      '能帮我看一下布洛芬的评分吗？',
      '查看布洛芬的最短路线',
      '为什么要把步数降到最低',
      '尽量少几步',
      '按采购便利程度重新选',
      '把步数降到最低',
    ])
      expect(planGoal(prompt, aspirin.smiles), prompt).toBeNull();
  });
  it('requires a clear instruction in normal chat and accepts a standalone target in goal mode', () => {
    expect(planGoal('阿司匹林')).toBeNull();
    for (const target of EXAMPLES) {
      expect(planGoal(target.name, undefined, true)).toMatchObject({ target });
      expect(planGoal('研究目标：' + target.englishName.toUpperCase())).toMatchObject({ target });
      expect(planGoal(target.smiles, undefined, true)).toMatchObject({ target });
    }
  });
  it('matches equivalent structures and honors an explicitly named target over the canvas', () => {
    expect(planGoal('研究目标：C1=CC=CC=C1')).toMatchObject({ target: { id: 'benzene' } });
    expect(planGoal('帮我自主研究当前分子', 'O=C(O)c1ccccc1OC(C)=O')).toMatchObject({ target: aspirin });
    expect(planGoal('我想研究布洛芬', aspirin.smiles)).toMatchObject({ target: { id: 'ibuprofen' } });
    expect(planGoal('研究阿司匹林，优先原料可得，跑完整个流程')).toMatchObject({
      target: aspirin,
      preference: 'available',
      scope: 'full',
    });
    expect(planGoal('帮我研究阿司匹林，优先原料可得性，完成实验规划')).toMatchObject({
      target: aspirin,
      preference: 'available',
      scope: 'full',
    });
  });
  it('only uses an implicit current target for setting-only requests in explicit goal mode', () => {
    const request = '帮我挑一个最短路径';
    expect(planGoal(request, aspirin.smiles)).toBeNull();
    expect(planGoal(request, aspirin.smiles, true)).toMatchObject({
      target: aspirin,
      preference: 'shortest',
    });
    expect(planGoal(request, 'CCO', true)).toMatchObject({
      target: { id: 'custom', smiles: 'CCO' },
      real: true,
      scope: 'full',
      preference: 'shortest',
    });
    expect(planGoal('帮我自主研究当前分子')).toHaveProperty('error');
  });
  it('extracts the scope, element, precursor restrictions and step limit', () => {
    expect(planGoal('研究对乙酰氨基酚，只看三维结构，高亮氮原子')).toMatchObject({
      target: { id: 'paracetamol' },
      scope: 'structure',
      element: 'N',
    });
    expect(planGoal('研究阿司匹林，乙酸酐不能外购，最多三步，只比较路线')).toMatchObject({
      scope: 'routes',
      limit: 3,
      constraint: { name: '乙酸酐', mode: 'buy' },
    });
    expect(planGoal('以苯为研究目标，全程排除苯甲酸')).toMatchObject({
      target: { id: 'benzene' },
      constraint: { name: '苯甲酸', mode: 'exclude' },
    });
  });
  it('rejects unknown, ambiguous or unsupported targets instead of using a substring or the canvas', () => {
    for (const text of [
      '咖啡因',
      '研究咖啡因',
      '研究甲苯',
      '研究苯酚',
      '研究苯甲酸',
      '研究乙苯',
      '研究氯苯',
      '研究 ethylbenzene',
      '研究苯和阿司匹林',
      '研究布洛芬、对乙酰氨基酚',
      'CCO.c1ccccc1',
    ])
      expect(planGoal(text, aspirin.smiles, true), text).toHaveProperty('error');
  });
  it('leaves regular prompts and the existing guided workflow to the conversation tools', () => {
    for (const q of [
      '找出最短路线，带我建实验草稿',
      '帮我开始逆合成推理',
      '解读当前分子',
      '高亮氧原子',
      '测量 1 号和 5 号原子的距离',
      '什么是构象？',
      '比较第一条和第三条路线',
      '那第三条呢？',
      '就用它',
      '采用第一条路线',
      '列出全批次候选路线',
      '新建实验草稿',
      '载入纯化参考流程',
      '在三维实验台查看过滤',
      '在三维实验台选择操作',
      '哪些物料还要核对？',
      '打开研究推演',
      '研究推演',
      '如果乙酸酐不能外购呢？',
      '那全程排除它呢？',
      '能帮我想一个研究报告的标题吗？',
      '布洛芬的最短路线是哪条',
      '为什么选这条',
      '如果我想研究苯',
      '查看阿司匹林的分子式',
    ])
      expect(planGoal(q, aspirin.smiles), q).toBeNull();
  });
});

describe('steering an active goal', () => {
  it('distinguishes conversational revisions from a what-if question', () => {
    for (const request of ['把步数降到最低', '尽量少几步', '麻烦帮我把步数压到最少好吗？']) {
      expect(steerGoal(request, base), request).toMatchObject({ goal: { preference: 'shortest' } });
    }
    expect(steerGoal('按采购便利程度重新选', base)).toMatchObject({ goal: { preference: 'available' } });
    expect(steerGoal('我希望为布洛芬挑一条原料容易买到的路线', base)).toMatchObject({
      goal: { target: { id: 'ibuprofen' }, preference: 'available' },
    });
    for (const prompt of [
      '能否把步数降到最低',
      '为什么按采购便利程度重新选',
      '如果尽量少几步会怎样',
      '如果最多 2 步',
      '采购便利程度是怎么计算的？',
      '查看评分',
      '比较第二条和第三条的评分',
      '能帮我解释一下原料可得性吗？',
    ])
      expect(steerGoal(prompt, base), prompt).toBeNull();
  });
  it('reserves mission controls and distinguishes changing a target from changing a precursor condition', () => {
    for (const command of ['暂停研究', '继续研究', '恢复研究', '终止研究任务', '停止研究', '取消当前任务']) {
      expect(planGoal(command, aspirin.smiles), command).toBeNull();
      expect(steerGoal(command, base), command).toBeNull();
    }
    expect(steerGoal('换成苯', base)).toMatchObject({ goal: { target: { id: 'benzene' } } });
    expect(steerGoal('把乙酸酐改成不能外购', base)).toMatchObject({
      goal: { target: aspirin, constraint: { name: '乙酸酐', mode: 'buy' } },
    });
    expect(steerGoal('把苯酚改成不能外购', base)).toMatchObject({
      goal: { target: aspirin, constraint: { name: '苯酚', mode: 'buy' } },
    });
    expect(steerGoal('换成苯酚', base)).toHaveProperty('error');
    expect(steerGoal('把乙酸钠改成不能外购', base)).toHaveProperty('error');
    expect(steerGoal('换成咖啡因，优先原料可得性', base)).toHaveProperty('error');
  });
  it('applies directions without mutating the previous goal or carrying a constraint to another target', () => {
    const previous: Goal = {
      ...base,
      preference: 'available',
      scope: 'routes',
      limit: 2,
      element: 'O',
      constraint: { name: '水杨酸', mode: 'buy' },
    };
    const next = steerGoal('换成布洛芬', previous);
    expect(next).toMatchObject({
      goal: { target: { id: 'ibuprofen' }, preference: 'available', scope: 'routes' },
    });
    expect(next).not.toHaveProperty('goal.limit');
    expect(steerGoal('换成布洛芬，最多一步', previous)).toMatchObject({ goal: { limit: 1 } });
    expect(next).not.toHaveProperty('goal.constraint');
    expect(next).not.toHaveProperty('goal.element');
    expect(previous.target).toBe(aspirin);
    expect(previous.constraint?.name).toBe('水杨酸');
    expect(steerGoal('换成咖啡因', previous)).toHaveProperty('error');
  });
  it('keeps explicit route numbers one-based and separate from ranking', () => {
    expect(steerGoal('改用第 2 条', base)).toMatchObject({ number: 2, goal: { preference: 'score' } });
    expect(steerGoal('就用原始列表第三条路线', base)).toMatchObject({ number: 3 });
    expect(steerGoal('改成最短路线', base)).toMatchObject({ goal: { preference: 'shortest' } });
    expect(steerGoal('改为步数最少', base)).toMatchObject({ goal: { preference: 'shortest' } });
    expect(steerGoal('改为原料可得性优先', base)).toMatchObject({ goal: { preference: 'available' } });
    expect(steerGoal('优先综合评分', { ...base, preference: 'shortest' })).toMatchObject({
      goal: { preference: 'score' },
    });
  });
  it('supports separate or combined restrictions and scope changes', () => {
    const restricted: Goal = { ...base, limit: 2, constraint: { name: '乙酸酐', mode: 'buy' } };
    expect(steerGoal('最多 1 步', base)).toMatchObject({ goal: { limit: 1 } });
    expect(steerGoal('步数不超过两步，乙酸酐不能外购', base)).toMatchObject({ goal: restricted });
    expect(steerGoal('全程排除它', restricted)).toMatchObject({
      goal: { constraint: { name: '乙酸酐', mode: 'exclude' } },
    });
    expect(steerGoal('取消步数限制', restricted)).toMatchObject({
      goal: { constraint: restricted.constraint },
    });
    expect(steerGoal('取消步数限制', restricted)).not.toHaveProperty('goal.limit');
    expect(steerGoal('撤销前体限制', restricted)).not.toHaveProperty('goal.constraint');
    expect(steerGoal('取消所有限制', restricted)).toEqual(expect.objectContaining({ goal: base }));
    expect(steerGoal('只比较路线', base)).toMatchObject({ goal: { scope: 'routes' } });
    expect(steerGoal('扩展到完整流程', { ...base, scope: 'routes' })).toMatchObject({
      goal: { scope: 'full' },
    });
  });
  it('does not steer on questions, pause commands or unclear requests', () => {
    for (const q of [
      '为什么选这条',
      '为什么不是第 2 条',
      '如果乙酸酐不能外购',
      '最多 1 步会怎样？',
      '那第三条呢？',
      '比较第一条和第三条路线',
      '哪条路线最短',
      '帮我解释一下评分依据？',
      '暂停',
      '继续',
      '停止',
      '取消',
      '不要改成最短路线',
    ])
      expect(steerGoal(q, base), q).toBeNull();
  });
  it('avoids truncating invalid counts or guessing an unknown precursor', () => {
    for (const q of [
      '改用第 0 条',
      '改用第十一条',
      '改用第 1001 条',
      '最多0步',
      '最多1.5步',
      '最多负一步',
      '排除未知物质',
    ]) {
      expect(steerGoal(q, base), q).toHaveProperty('error');
    }
  });
});

describe('structure input and live inference', () => {
  const target = {
    id: 'custom',
    name: '自定义分子',
    englishName: 'Custom',
    formula: 'C2H6O',
    smiles: 'CCO',
    complexity: '',
  };
  const custom: Goal = { ...base, target, real: true, scope: 'full' };
  // The artificial catalog has more candidates than the demo and deliberately
  // uses non-chemical labels so a fallback to the sample fixtures cannot pass.
  function result(smiles = 'CCO'): InferenceResult {
    return {
      id: 'local-batch',
      source: 'api',
      createdAt: '2026-12-16',
      input: { smiles, mode: 'molecule' },
      routes: Array.from({ length: 5 }, (_, i) => ({
        id: 'choice-' + i,
        name: '候选 ' + (i + 1),
        description: '',
        duration: '',
        score: i + 1,
        availability: 0,
        steps: 1,
        nodes: [
          { id: 'main', name: '当前目标', smiles, kind: 'target' },
          { id: 'start', name: '样本 ' + (i + 1), smiles: 'O', kind: 'starting' },
        ],
        edges: [],
        reactions: [],
      })),
    };
  }
  it('accepts raw and labeled structures in chat without substituting the canvas', () => {
    for (const [request, smiles] of [
      ['CCO', 'CCO'],
      ['SMILES：CCOC(=O)C', 'CCOC(=O)C'],
      ['研究目标：SMILES：CC(=O)OCC', 'CC(=O)OCC'],
      ['帮我研究 CC(=O)OCC，优先步数最少', 'CC(=O)OCC'],
      ['使用 CCOC(=O)C 做真实逆合成', 'CCOC(=O)C'],
      ['CCO，自动跑完整个流程', 'CCO'],
      ['N[C@@H](C)C(=O)O', 'N[C@@H](C)C(=O)O'],
      ['F/C=C/F', 'F/C=C/F'],
    ]) {
      expect(planGoal(request, aspirin.smiles), request).toMatchObject({
        target: { id: 'custom', smiles },
        scope: 'full',
        real: true,
      });
    }
  });
  it('chooses the source from the submitted target and keeps the demo opt-in by example name', () => {
    for (const example of EXAMPLES) {
      expect(planGoal('研究' + example.name)).not.toHaveProperty('real');
      expect(planGoal('研究目标：' + example.englishName)).toMatchObject({ target: example });
      expect(planGoal(example.smiles)).toMatchObject({ target: example, real: true });
    }
    for (const q of [
      '研究阿司匹林，真实推理',
      '使用模型研究阿司匹林',
      '阿司匹林，使用本机推理',
      '研究目标：O=C(O)c1ccccc1OC(C)=O',
    ]) {
      expect(planGoal(q), q).toMatchObject({ target: aspirin, real: true });
    }
    expect(planGoal('自动研究我画的分子', aspirin.smiles)).toMatchObject({ target: aspirin, real: true });
    expect(planGoal('自动研究我画的分子', 'CCO')).toMatchObject({ target, real: true });
    expect(planGoal('自动研究我画的分子')).toHaveProperty('error');
    expect(planGoal('自动研究我画的分子', 'CCO.CCO')).toHaveProperty('error');
  });
  it('uses the pasted graph and formula instead of the current example', () => {
    expect(planGoal('研究 CCO，只看三维结构，高亮氧原子', aspirin.smiles, true)).toMatchObject({
      target,
      scope: 'structure',
      element: 'O',
    });
    expect(planGoal('查看 SMILES: CCO 的结构', undefined, true)).toMatchObject({
      target,
      scope: 'structure',
    });
    expect(planGoal('只看三维结构，SMILES：OC1CCCCC1', undefined, true)).toMatchObject({
      scope: 'structure',
      target: { id: 'custom', formula: 'C6H12O', smiles: 'OC1CCCCC1' },
    });
    expect(planGoal('研究 C1=CC=CC=C1，只看三维结构', undefined, true)).toMatchObject({
      scope: 'structure',
      target: { id: 'benzene' },
    });
  });
  it('allows the active custom canvas for inspection but never guesses an unrelated target', () => {
    for (const q of ['只看当前分子的三维结构', '研究自定义分子，只看结构', '结构观察']) {
      expect(planGoal(q, 'CCO', true), q).toMatchObject({ target, scope: 'structure' });
    }
    expect(planGoal('研究咖啡因', 'CCO', true)).toHaveProperty('error');
    expect(planGoal('研究阿司匹林', 'CCO', true)).toMatchObject({ target: aspirin, scope: 'full' });
    expect(planGoal('研究当前分子', 'CCO')).toMatchObject({ scope: 'full', real: true, target });
    expect(planGoal('研究 CCO，只看结构')).toMatchObject({ scope: 'structure', real: true, target });
  });
  it('rejects malformed, disconnected, multiple and reaction inputs without silently using a valid prefix', () => {
    for (const smiles of [
      'CCO$',
      'C1CC',
      'CC(()',
      'CCO.N',
      'CCO>>CC',
      'CCO CCN',
      'CCO 和苯',
      'CC-',
      'C==O',
      '=CC',
      'cCO',
      'water',
      'ethanol',
      'Acetone',
      'benzene',
      '阿司匹林',
      'CC#C#C',
    ]) {
      expect(planGoal('只看结构，SMILES：' + smiles, aspirin.smiles, true), smiles).toHaveProperty('error');
    }
    expect(planGoal('研究 Cl，只看三维结构，高亮碳原子', undefined, true)).toHaveProperty('error');
  });
  it('supports ranking and workflow plans before inference, but waits for candidate-specific constraints', () => {
    for (const q of [
      '研究 CCO，跑完整个流程',
      '研究当前分子，优先原料可得性',
      '帮我挑一个最短路径',
      '研究 CCO，按采购便利程度重新选',
    ]) {
      expect(planGoal(q, 'CCO', true), q).toMatchObject({ real: true, scope: 'full', target });
    }
    expect(planGoal('只比较路线', 'CCO', true)).toMatchObject({ scope: 'routes', real: true, target });
    expect(planGoal('研究 CCO，全程排除样本 1')).toMatchObject({ error: expect.stringContaining('等待') });
    for (const q of ['改用第 1 条', '选第2个', '让乙酸酐不能外购', '全程排除水杨酸']) {
      expect(steerGoal(q, custom), q).toMatchObject({ error: expect.stringContaining('等待') });
    }
    expect(steerGoal('高亮氧原子', custom)).toMatchObject({ goal: { scope: 'full', element: 'O' } });
    expect(steerGoal('扩展到完整流程', { ...custom, scope: 'structure' })).toMatchObject({
      goal: { scope: 'full', real: true },
    });
    expect(steerGoal('换成布洛芬，扩展到完整流程', custom)).toMatchObject({
      goal: { scope: 'full', target: { id: 'ibuprofen' } },
    });
    expect(steerGoal('如果改成最短路线呢？', custom)).toBeNull();
  });
  it('matches live precursor names and one-based numbers against the correct batch', () => {
    const loaded = result('OCC');
    expect(steerGoal('采用第 5 条', custom, loaded)).toMatchObject({ number: 5 });
    expect(steerGoal('改用第 6 条', custom, loaded)).toHaveProperty('error');
    expect(steerGoal('样本 3 不能外购', custom, loaded)).toMatchObject({
      goal: { constraint: { name: '样本 3', mode: 'buy' } },
    });
    expect(steerGoal('全程排除样本 4', custom, loaded)).toMatchObject({
      goal: { constraint: { name: '样本 4', mode: 'exclude' } },
    });
    expect(steerGoal('全程排除样本 41', custom, loaded)).toHaveProperty('error');
    expect(steerGoal('样本 3 不能外购', custom, result('CCN'))).toHaveProperty('error');
    expect(steerGoal('采用第 1 条', custom, { ...loaded, source: 'demo' })).toHaveProperty('error');
    const realAspirin = { ...base, real: true };
    expect(steerGoal('乙酸酐不能外购', realAspirin, result(aspirin.smiles))).toHaveProperty('error');
    expect(steerGoal('全程排除样本 4', realAspirin, result(aspirin.smiles))).toMatchObject({
      goal: { constraint: { name: '样本 4' } },
    });
  });
  it('switches between different custom targets and resets the former visualization and precursor', () => {
    const prev: Goal = { ...custom, element: 'O', limit: 2, constraint: { name: '样本 2', mode: 'buy' } };
    for (const q of ['目标换成 SMILES CCN', '目标换成 SMILES：CCN', '换成 CCN', 'CCN']) {
      const next = steerGoal(q, prev, result());
      expect(next, q).toMatchObject({ goal: { real: true, target: { smiles: 'CCN' } } });
      expect(next).not.toHaveProperty('goal.element');
      expect(next).not.toHaveProperty('goal.constraint');
      expect(next).not.toHaveProperty('goal.limit');
    }
    expect(steerGoal('目标换成 SMILES CCN，样本 2 不能外购', prev, result())).toHaveProperty('error');
    expect(steerGoal('换成 SMILES CCN.N', prev)).toHaveProperty('error');
    expect(steerGoal('换成 SMILES ethanol', prev)).toHaveProperty('error');
    expect(steerGoal('换成 SMILES c1ccccc1', prev)).toMatchObject({
      goal: { target: { id: 'benzene' }, real: true },
    });
    expect(steerGoal('改用真实模型', base)).toMatchObject({ goal: { target: aspirin, real: true } });
    expect(steerGoal('换成阿司匹林', prev)).toHaveProperty('goal.real',true);
  });
});
