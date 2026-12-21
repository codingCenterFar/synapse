import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { EXAMPLES } from '../data/examples';
import { instruction, reply } from './conversation';
import { createParallelEngine } from './engine';
import type { ParallelProject } from './types';

let project: ParallelProject;
const command = (text: string) => instruction(project, 'C', text);
const answer = (text: string) => reply(project, 'C', text);

beforeAll(async () => {
  vi.useFakeTimers();
  const engine = createParallelEngine({ dwell: {} });
  engine.getState().start({
    target: EXAMPLES[0],
    text: '研究阿司匹林',
    preference: 'score',
    routeSource: 'demo',
    scope: 'full',
  });
  await vi.advanceTimersByTimeAsync(5000);
  project = engine.getState().project!;
});
afterAll(() => vi.useRealTimers());

describe('parallel research conversation', () => {
  it('resolves selected, named and global controls separately', () => {
    expect(command('暂停 B')).toEqual({ type: 'study', op: 'pause', id: 'B' });
    expect(command('请先暂停分支 ｂ！')).toEqual({ type: 'study', op: 'pause', id: 'B' });
    expect(command('暂停 B 的研究任务')).toEqual({ type: 'study', op: 'pause', id: 'B' });
    expect(command('把 A 分支暂停一下')).toEqual({ type: 'study', op: 'pause', id: 'A' });
    expect(command('继续全部')).toEqual({ type: 'study', op: 'resume', id: undefined });
    expect(command('暂停所有研究分支')).toEqual({ type: 'study', op: 'pause', id: undefined });
    expect(command('全部停止')).toEqual({ type: 'stop', id: undefined });
    expect(command('三个分支都继续')).toEqual({ type: 'study', op: 'resume', id: undefined });
    expect(command('终止')).toEqual({ type: 'stop', id: 'C' });
    expect(command('重跑 A')).toEqual({ type: 'retry', id: 'A' });
    expect(command('重新推理')).toEqual({ type: 'retry', id: 'C' });
    expect(command('查看 C 文献')).toEqual({ type: 'study', op: 'evidence', id: 'C' });
    expect(command('打开 A 的调整方向')).toEqual({ type: 'study', op: 'tune', id: 'A' });
    expect(command('查看三维全景')).toEqual({ type: 'study', op: 'branches' });
  });

  it('only archives an explicit scope', () => {
    expect(command('保留 A 的路线和草稿')).toEqual({ type: 'study', op: 'archive', id: 'A' });
    expect(command('保存到工作台')).toEqual({ type: 'study', op: 'archive', id: 'C' });
    expect(command('归档全部')).toEqual({ type: 'study', op: 'archive', id: undefined });
  });

  it('steers one branch with candidate ordinals relative to that batch only', () => {
    const before = JSON.stringify(project);
    expect(command('C 最多两步')).toMatchObject({ type: 'revise', id: 'C', patch: { limit: 2 } });
    expect(command('C 改用第 2 条候选')).toMatchObject({ type: 'revise', id: 'C', patch: { preferred: 2 } });
    expect(command('B 改为优先原料可得性')).toMatchObject({
      type: 'revise',
      id: 'B',
      patch: { preference: 'available' },
    });
    expect(command('A 最短路线，最多三步')).toMatchObject({
      type: 'revise',
      id: 'A',
      patch: { preference: 'shortest', limit: 3 },
    });
    expect(command('B 取消全部限制')).toMatchObject({
      type: 'revise',
      id: 'B',
      patch: { limit: null, constraint: null },
    });
    expect(command('A 排除乙酸酐')).toMatchObject({
      type: 'revise',
      id: 'A',
      patch: { constraint: { name: '乙酸酐', mode: 'exclude' } },
    });
    expect(command('A 水杨酸不能外购')).toMatchObject({
      type: 'revise',
      id: 'A',
      patch: { constraint: { name: '水杨酸', mode: 'buy' } },
    });
    expect(command('C 最多13步')?.type).toBe('problem');
    expect(command('A 采用第9条路线')?.type).toBe('problem');
    expect(command('C 排除乙酸酐和不在本批次的另一种原料')?.type).toBe('problem');
    expect(command('C 取消步数上限')).toMatchObject({ type: 'revise', id: 'C', patch: { limit: null } });
    const waiting = structuredClone(project);
    delete waiting.branches[2].run.result;
    expect(instruction(waiting, 'A', 'C 改用第 2 条候选')?.type).toBe('problem');
    expect(JSON.stringify(project)).toBe(before);
  });

  it('does not turn questions, explanations, numeric references or conflicting requests into edits', () => {
    for (const q of [
      '如果暂停 B 会怎样？',
      '暂停 A 可以吗',
      '怎么继续全部',
      '能否改用第2条候选',
      '如果 A 最多两步呢',
      'B 优先原料可得性有什么好处',
      '建议把 C 改为步数最少',
      'A 最多两篇文献',
      'A 第2条候选',
      '第2条',
      'A 优先评分最高还是步数最少',
      'C 最多两步或三步',
      'C 选第1条和第2条',
      'B 改用第2条候选以后会发生变化',
      '请不要暂停 B',
      '请 不 要 暂停 B',
      'C 先别重跑',
      '不要保存全部',
      '请勿停止全部',
      '暂停 B 然后继续 B',
      'SMILES C',
      'C=C',
      '暂停 ABC',
    ])
      expect(command(q), q).toBeNull();
    expect(answer('如果暂停 B 会怎样？')?.text).toContain('本次未更改任务');
    expect(answer('如果 A 最多两步呢')?.text).toContain('仅试算');
    expect(answer('C 第2条候选')?.text).toContain('第 2 条');
  });

  it('refuses ambiguous edits for multiple, invalid or mixed branch references', () => {
    for (const q of [
      '暂停 A 和 B',
      '暂停 A，继续 B',
      'B 和 C 优先原料可得性',
      '暂停 A 全部',
      '重跑全部',
      '停止 D',
      '归档 A 和 B',
      'A 最多2步，B 最多3步',
    ])
      expect(command(q)?.type, q).toBe('problem');
    expect(answer('A 和 D 有什么区别？')?.text).toContain('有效编号');
  });

  it('compares requested branches, while keeping candidate and progress questions scoped', () => {
    expect(command('对比 C 和 A')).toEqual({ type: 'study', op: 'compare', id: 'C', other: 'A' });
    expect(command('比较各分支的优劣')).toMatchObject({ type: 'study', op: 'compare' });
    expect(command('比较分支 A、B、C')).toEqual({
      type: 'study',
      op: 'compare',
      id: undefined,
      other: undefined,
    });
    const pair = answer('C 和 A 的差异？');
    expect(pair?.text).toContain('C · 原料可得性');
    expect(pair?.text).toContain('A · 综合评分');
    expect(pair?.text).not.toContain('B · 步数最少');
    expect(pair?.actions?.[0]).toMatchObject({
      change: { type: 'study', op: 'compare', id: 'C', other: 'A' },
    });
    const all = answer('三条分支哪个更好？');
    expect(all?.text).toContain('A、B 选中同一路线');
    expect(all?.actions?.[0]).toMatchObject({ change: { op: 'compare', other: undefined } });
    expect(answer('A 和 B 的进度？')?.text).not.toContain('C · 原料可得性');
    expect(answer('B 为什么推荐第1条候选')?.title).toContain('B · 步数最少');
    expect(answer('对比 A 的第1条和第2条候选')?.text).toContain('仅作比较');
    expect(answer('C 的文献依据？')?.text).toContain('演示');
  });
});
