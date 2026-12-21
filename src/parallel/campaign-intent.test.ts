import { describe, it, expect } from 'vitest';
import { campaignExamples, campaignIntent, parseCampaign, privateCampaignText } from './campaign-intent';
import { EXAMPLES } from '../data/examples';

describe('one-sentence campaign preview', () => {
  it('uses local parsing and routes all preview examples', () => {
    for (const q of campaignExamples) {
      expect(campaignIntent(q)).toBe(true);
      expect(parseCampaign(q)).not.toHaveProperty('problem');
    }
    expect(parseCampaign(campaignExamples[0])).toMatchObject({
      target: { name: '阿司匹林', smiles: EXAMPLES[0].smiles },
      metric: 'yield',
      goal: { operator: 'gte', value: 80 },
      budgetCents: 62500,
    });
  });
  it('matches only whole molecule names and supports non-sample single structures', () => {
    for (const m of EXAMPLES) {
      for (const s of [m.name, m.englishName, m.smiles])
        expect(parseCampaign('研究' + s + '，收率 ≥ 80%，预算 400 元')).toMatchObject({
          target: { name: m.name },
        });
    }
    for (const smiles of [
      'Clc1ccccc1',
      'N[C@@H](C)C(=O)O',
      'C/C=C\\C',
      '[CH3:2]O',
      '[Na+]',
      'c1ccccc1C(=O)O',
    ]) {
      expect(parseCampaign('SMILES: ' + smiles + ' 目标纯度≥95.5% 总预算1,234.05元')).toMatchObject({
        target: { smiles },
        metric: 'purity',
        budgetCents: 123405,
        goal: { operator: 'gte', value: 95.5 },
      });
    }
  });
  it('separates target costs and budgets, normalizes units, keeps zeroes', () => {
    expect(parseCampaign('研究 Aspirin，费用 ≤ 7.05 元，预算 1.5万元')).toMatchObject({
      metric: 'cost',
      goal: { operator: 'lte', value: 7.05 },
      budgetCents: 1500000,
    });
    expect(
      parseCampaign('总预算 ６２５ 元，研究 CCO 用时控制在 1.5 小时以内，最多三代，每代并行两条路线'),
    ).toMatchObject({
      metric: 'duration',
      goal: { operator: 'lte', value: 90 },
      maxRounds: 3,
      width: 2,
      budgetCents: 62500,
    });
    expect(parseCampaign('研究布洛芬，时长不超过0分钟，预算0.01元')).toMatchObject({
      goal: { operator: 'lte', value: 0 },
      budgetCents: 1,
    });
    expect(parseCampaign('研究布洛芬，产率９４％以上，预算上限为￥700')).toMatchObject({
      goal: { operator: 'gte', value: 94 },
      budgetCents: 70000,
    });
  });
  it('keeps incomplete, negated or hypothetical instructions out of the chat provider and refuses to authorize', () => {
    for (const text of [
      '研究阿司匹林，收率 87%',
      '预算100元',
      '研究阿司匹林收率80%，预算500元，不要提交',
      '如果研究阿司匹林，收率达到80%，预算625元？',
      '取消研究阿司匹林，收率80%，预算625元',
    ]) {
      expect(campaignIntent(text)).toBe(true);
      expect(parseCampaign(text)).toHaveProperty('problem');
    }
  });
  it('does not replace an existing local workflow or a station progress query', () => {
    for (const q of [
      '研究阿司匹林',
      'CCO',
      '研究 SMILES C%10CCCCC%10',
      '自主研究还剩多少预算？',
      '阿司匹林研究项目预算还剩多少？',
      '查看 #7301 已用预算',
      '当前项目预算还剩多少？',
      '下一轮进度',
      '设置自主授权',
      '有没有待裁决的实验？',
      '打开多分支研究',
    ])
      expect(campaignIntent(q)).toBe(false);
  });
  it('rejects unknown identifiers, multiple goals, unsupported limits, fragmented or malformed structures', () => {
    for (const t of [
      '苯甲酸',
      '苯酚',
      '阿司匹林和苯',
      'Aspirin + ibuprofen',
      'CCO C',
      'C(C',
      'C((C))',
      'C.O',
      'CC>>CO',
      'C00',
      'CCO.',
      'C6H6',
      'C1CC',
      'SMILES:阿司匹林',
      'C(C)(C)(C)(C)C',
      'C6H6',
      '当前分子',
      'CCO 的其他结构',
    ]) {
      expect(parseCampaign('研究' + t + '，收率达到80%，预算 625 元'), t).toHaveProperty('problem');
    }
    for (const part of [
      '最多三轮，最多四轮',
      '并行4条路线',
      '最多0轮',
      '纯度 88%',
      '收率 70%',
      '预算800元',
      '预算待确认',
      '使用试剂A',
      '最多 9 代',
      '用时1分钟',
      '仅选择最短路线',
      '暂不提交',
      '只做实验规划',
    ]) {
      expect(parseCampaign('研究阿司匹林，收率80%，预算625元，' + part), part).toHaveProperty('problem');
    }
  });
  it('refuses guessed units, conditions or unsupported precision', () => {
    for (const value of [
      '收率>80%',
      '收率 80',
      '纯度不低于90%以下',
      '收率达到-1%',
      '收率至少101%',
      '成本10%',
      '实验成本 8.235 元',
      '收率80分钟',
      '用时5元',
      '时长 1e2 min',
      '收率80%或90%',
      '用时1.5天',
    ]) {
      expect(parseCampaign('研究阿司匹林，' + value + '，预算 625 元'), value).toHaveProperty('problem');
    }
    for (const budget of [
      '625.005',
      '0',
      '0.00',
      '-50',
      '1,2',
      '200–500',
      '1e2',
      '250美元',
      '10.000万万',
      '100000000.01',
    ]) {
      expect(parseCampaign('研究阿司匹林，纯度 ≥ 80%，预算 ' + budget + ' 元'), budget).toHaveProperty(
        'problem',
      );
    }
  });
  it('blocks credentials, endpoint material and pathological whitespace while preserving stereochemistry', () => {
    for (const p of [
      'https://internal.invalid',
      'api_key=fake',
      '密钥：example',
      'Bearer synthetic-secret',
      'cookie=not-used',
    ]) {
      const q = '研究阿司匹林，纯度 ≥ 80%，预算625元，' + p;
      expect(privateCampaignText(q)).toBe(true);
      expect(parseCampaign(q)).toHaveProperty('problem');
    }
    expect(parseCampaign('预算' + ' '.repeat(3500) + '。')).toHaveProperty('problem');
  });
});

import { campaignIntervention } from './campaign-intent';
it('opens changes only for explicit current-project commands', () => {
  expect(campaignIntervention('把预算调整为 375 元')).toEqual({ action: 'budget', amount: '375' });
  expect(campaignIntervention('优先衍生 B1')).toEqual({ action: 'prioritize', branchId: 'B1' });
  expect(campaignIntervention('请暂停项目')).toEqual({ action: 'pause' });
  for (const q of [
    '别终止项目',
    '为什么淘汰 A1',
    '预算改为300元可以吗？',
    '如果淘汰 B1',
    '预算还剩多少？',
    '淘汰A9',
    '同时淘汰A1和B1',
  ])
    expect(campaignIntervention(q)).toBeUndefined();
});
