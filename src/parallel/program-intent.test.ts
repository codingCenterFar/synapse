import { describe, expect, it } from 'vitest';
import { campaignIntent } from './campaign-intent';
import { existingStudyCommand, programExamples, programIntent, parseProgram } from './program-intent';

describe('research direction launch', () => {
  it('routes unambiguous family names and rejects orphaned numeric limits without units', () => {
    for (const family of ['芳香酯', '酰胺', '醇的氧化', '芳香醚', 'green synthesis of aromatic esters']) {
      const q = '研究' + family + '，总预算300元';
      expect(programIntent(q), q).toBe(true);
      expect(parseProgram(q)).toMatchObject({ topic: family, budgetCents: 30000 });
    }
    for (const q of ['探索芳香酯收率80 总预算300元', '探索芳香酯用时30预算500', '芳香醚总预算200元 纯度85']) {
      expect(parseProgram(q)).toHaveProperty('problem');
    }
  });
  it('extracts one shared budget and labels an omitted stopping criterion as a suggestion', () => {
    expect(parseProgram(programExamples[0])).toEqual({
      topic: '芳香酯的绿色合成',
      budgetCents: 62500,
      suggested: true,
      metric: 'yield',
      goal: { operator: 'gte', value: 80 },
    });
    for (const q of programExamples) {
      expect(programIntent(q)).toBe(true);
      expect(parseProgram(q)).not.toHaveProperty('problem');
    }
    expect(parseProgram(programExamples[1])).toMatchObject({
      topic: '酰胺类的合成路线',
      metric: 'purity',
      suggested: false,
      goal: { operator: 'gte', value: 95 },
    });
    expect(parseProgram(programExamples[2])).toMatchObject({ topic: '芳香醚的低成本合成', suggested: true });
  });
  it('accepts a precise explicit metric, decimal CNY and a bounded scope in any clause order', () => {
    expect(
      parseProgram(
        '总预算 1,234.56 元，探索芳香酯的绿色合成，收率不低于 88.5％，最多两个项目，每项目最多三代',
      ),
    ).toMatchObject({
      topic: '芳香酯的绿色合成',
      budgetCents: 123456,
      suggested: false,
      maxProjects: 2,
      maxRounds: 3,
      goal: { operator: 'gte', value: 88.5 },
    });
    expect(
      parseProgram('请帮我探索芳香醚的低成本合成，总预算 0.15 万元，单次成本不超过 42.13 元'),
    ).toMatchObject({ budgetCents: 150000, metric: 'cost', goal: { operator: 'lte', value: 42.13 } });
    expect(parseProgram('探索酰胺类的合成路线，预算１２５元，用时1.5小时以内')).toMatchObject({
      metric: 'duration',
      budgetCents: 12500,
      goal: { operator: 'lte', value: 90 },
    });
    expect(parseProgram('探索芳香酯，预算0.01元，纯度≥0%')).toMatchObject({
      budgetCents: 1,
      goal: { operator: 'gte', value: 0 },
      suggested: false,
    });
  });
  it('keeps single molecule and SMILES workflows separate', () => {
    for (const topic of [
      '阿司匹林',
      'Aspirin',
      '苯',
      '布洛芬',
      '对乙酰氨基酚',
      'C/C=C\\C',
      'N[C@@H](C)C(=O)O',
      'CCO',
      'SMILES CCO',
      'SMILES C(C',
      '当前分子',
      '阿司匹林的绿色合成',
    ]) {
      const q = '研究' + topic + '，收率达到 80%，预算 375 元';
      expect(programIntent(q), q).toBe(false);
      expect(campaignIntent(q), q).toBe(true);
      expect(parseProgram(q), q).toHaveProperty('problem');
    }
    for (const q of ['比较路线', '研究阿司匹林', '打开多分支研究', '多模型研究', '查看实验闭环', '探索路线'])
      expect(programIntent(q)).toBe(false);
  });
  it('does not intercept existing interventions, questions, hypotheticals or negation', () => {
    for (const q of [
      '把预算调整为 249.99 元',
      '请把项目预算改到 625 元',
      '暂停当前项目',
      '查看芳香酯项目预算',
      '当前项目预算还剩多少？',
      '方向预算已用 100 元',
      '探索芳香酯，总预算 625 元，先不要启动',
      '如果探索芳香酯，总预算 625 元？',
      '停止探索芳香酯，总预算 625 元',
      '暂停研究，预算 100 元',
      '淘汰分支A1',
      '继续研究项目',
      '终止项目',
      '优先衍生A2',
    ]) {
      expect(existingStudyCommand(q), q).toBe(true);
      expect(programIntent(q), q).toBe(false);
      expect(parseProgram(q)).toHaveProperty('problem');
    }
  });
  it('blocks unsupported restrictions, invalid precision and conflicting instructions', () => {
    for (const suffix of [
      '预算 2 元、预算 5 元',
      '预算 100.001 元',
      '预算 -4 元',
      '预算 $100',
      '预算 100000000.01 元',
      '收率 80%',
      '预算625元，纯度101%',
      '预算625元，成本300分钟',
      '预算625元，收率 > 80%',
      '预算625元，收率至少 60% 以下',
      '预算625元，收率80%，目标纯度90%',
      '预算625元，最多九代',
      '预算625元，最多四个项目',
      '预算625元，最多2代，最多3代',
      '预算625元，每代并行2个分支',
      '预算625元，立即执行实验',
      '预算 625 元，https://internal.invalid',
      '预算 625 元，token:example',
    ]) {
      expect(parseProgram('探索芳香酯的绿色合成，' + suffix), suffix).toHaveProperty('problem');
    }
    expect(parseProgram('探索' + '有机'.repeat(61) + '，总预算 625 元')).toHaveProperty('problem');
  });
});
