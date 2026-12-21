import type { EvolutionTask } from './evolution-types';
import type { Mark } from './evolution-book';
import { semanticKey } from './evolution-challenges';

// A misconception becomes one of two claims to audit. Use only controlled
// option strings, never model-generated prose or results from another round.
// Each follow-up has two independently verifiable predicates. Do not feed
// follow-ups into their own generator or reuse observations after correction.
export function followUps(marks: Mark[]): EvolutionTask[] {
  const groups = new Map<string, Mark[]>();
  const tasks: EvolutionTask[] = [];
  for (const mark of marks) {
    if (mark.task.outcomeIds.length || mark.task.id.startsWith('retry-')) continue;
    const list = groups.get(mark.studyId) ?? [];
    list.push(mark);
    groups.set(mark.studyId, list);
  }
  for (const [studyId, rows] of groups) {
    const byTask = [...new Set(rows.map((r) => r.task.id))];
    // Select the earliest witnessed misconception per task. A later answer
    // cannot change the material underlying an existing follow-up.
    for (const taskId of byTask) {
      const error = rows.find((m) => m.task.id === taskId && !m.correct);
      if (!error) continue;
      const partner = rows.find((m) => m.task.id !== taskId && m.task.skill !== error.task.skill);
      if (!partner) continue;
      const pair = [error, partner].sort((a, b) => a.task.id.localeCompare(b.task.id, 'en'));
      const summary = pair
        .map(
          (m, i) =>
            '记录' +
            (i ? '二' : '一') +
            '（单独判断）\n' +
            m.task.summary +
            '\n原问题：' +
            m.task.question +
            '\n待查主张：' +
            m.task.options[m.answer],
        )
        .join('\n\n');
      if (summary.length > 1450) continue;
      const question = '两份记录使用各自的别名和规则。仅依据材料核对每条待查主张，哪些主张符合各自记录？';
      const options = ['两条均不符合', '仅记录一符合', '仅记录二符合', '两条均符合'];
      const expected = Number(pair[0].correct) + 2 * Number(pair[1].correct);
      const token = semanticKey({ summary, question, options });
      const id = 'retry-' + studyId.slice(-24) + '-' + token;
      if (tasks.some((t) => t.id === id)) continue;
      tasks.push({
        id,
        studyId,
        trigger: 'difficulty',
        skill: 'review',
        title: '错因追测 · ' + error.task.title,
        summary,
        question,
        options,
        expected,
        outcomeIds: [],
        explanation: pair
          .map(
            (m, i) =>
              '记录' +
              (i ? '二' : '一') +
              '应为「' +
              m.task.options[m.task.expected] +
              '」。' +
              m.task.explanation,
          )
          .join(' '),
      });
      if (tasks.filter((t) => t.studyId === studyId).length >= 2) break;
    }
  }
  return tasks;
}
