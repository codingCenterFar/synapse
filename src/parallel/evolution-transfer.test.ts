import { describe, it, expect } from 'vitest';
import { followUps } from './evolution-transfer';
import type { Mark } from './evolution-book';
const example = (i: number, correct: boolean): Mark => ({
  profile: '1'.repeat(32),
  studyId: 's-round',
  taskId: 'q' + i,
  answer: correct ? 1 : 0,
  at: i,
  correct,
  task: {
    id: 'q' + i,
    studyId: 's-round',
    question: '匿名第' + i + '题',
    summary: '第' + i + '份材料',
    title: '规则核对',
    options: ['错误选项', '符合条件', '另一个选项', '信息不足'],
    expected: 1,
    explanation: '规则验算',
    outcomeIds: [],
    trigger: 'difficulty',
    skill: i === 1 ? 'materials' : 'planning',
  },
});
describe('evidence-bounded follow-up generation', () => {
  it('constructs a new pair from witnessed errors, and independently evaluates each claim', () => {
    const first = example(1, false),
      second = example(2, true);
    const next = followUps([first, second]);
    expect(next).toHaveLength(1);
    expect(next[0].options[next[0].expected]).toEqual('仅记录二符合');
    expect(next[0].summary).toContain('错误选项');
    expect(next[0].summary).not.toContain(first.profile);
    expect(followUps([first, second, example(3, false)])[0]).toEqual(next[0]);
  });
  it('skips unrelated studies, monitoring data, repeated skill and already derived tasks', () => {
    const a = example(1, false),
      b = example(2, true);
    expect(followUps([a, { ...b, studyId: 'other' }])).toEqual([]);
    expect(followUps([a, { ...b, task: { ...b.task, outcomeIds: ['ref'] } }])).toEqual([]);
    expect(followUps([a, { ...b, task: { ...b.task, id: 'retry-test' } }])).toEqual([]);
    expect(followUps([a, { ...b, task: { ...b.task, skill: a.task.skill } }])).toEqual([]);
    expect(followUps([example(1, true), b])).toEqual([]);
  });
});
