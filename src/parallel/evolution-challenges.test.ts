import { describe, it, expect } from 'vitest';
import { generateChallenges, semanticKey } from './evolution-challenges';
import type { BranchEvidence, EvolutionTask, LabOutcome, StudyEvidence } from './evolution-types';

const secret = 'PRIVATE-EX-2407';
function branch(key: string, values: Partial<BranchEvidence> = {}): BranchEvidence {
  return {
    id: 'target-' + key,
    projectId: 'private-study',
    branch: key,
    revision: 2,
    resultId: 'sensitive-batch-' + key,
    routeId: 'secret-route-' + key,
    candidate: 1,
    at: 1724255000000,
    steps: 3,
    score: 93,
    availability: 90,
    stock: true,
    total: 4,
    covered: 3,
    exact: 2,
    papers: 4,
    patents: 2,
    offline: false,
    warnings: 2,
    errors: 0,
    limit: 3,
    conflict: false,
    ...values,
  };
}
function study(changes: Partial<StudyEvidence> = {}): StudyEvidence {
  return {
    id: 'private-cycle',
    projectId: 'private-study',
    cycle: 5,
    at: 1724255000010,
    branches: [
      branch('alpha'),
      branch('beta', { stock: false, availability: 99, steps: 4, total: 2, covered: 2, exact: 2 }),
    ],
    votes: [],
    gaps: 0,
    conflicts: 0,
    challenges: 0,
    ...changes,
  };
}
function record(id: string, changes: Partial<LabOutcome> = {}): LabOutcome {
  return {
    id,
    targetId: 'target-alpha',
    at: 1724255001000,
    origin: 'json',
    source: secret,
    metric: 'purity',
    unit: '%',
    operator: 'gte',
    value: 92.1,
    threshold: 92.1,
    observedAt: 1724255000000,
    ...changes,
  };
}
function byTitle(tasks: EvolutionTask[], title: string) {
  const task = tasks.find((t) => t.title === title);
  if (!task) throw Error('未生成题目 ' + title);
  return task;
}
function answer(tasks: EvolutionTask[], title: string) {
  const t = byTitle(tasks, title);
  return t.options[t.expected];
}
function validate(tasks: EvolutionTask[]) {
  expect(new Set(tasks.map((t) => t.id)).size).toBe(tasks.length);
  expect(new Set(tasks.map(semanticKey)).size).toBe(tasks.length);
  for (const task of tasks) {
    expect(task.id).toMatch(/^[A-Za-z0-9_.-]{1,60}$/);
    expect(task.question.length).toBeLessThanOrEqual(180);
    expect(task.summary.length).toBeLessThanOrEqual(1500);
    expect(task.options).toHaveLength(4);
    expect(new Set(task.options).size).toBe(4);
    expect(task.options.every((s) => s.length > 0 && s.length <= 140)).toBe(true);
    expect(task.options[task.expected]).toBeTruthy();
    expect(task.explanation).not.toBe('');
  }
}

describe('dynamic questions from retained research evidence', () => {
  it('uses exact step and ratio arithmetic, does not treat warnings or a general availability index as a gate', () => {
    const tasks = generateChallenges(study(), []);
    validate(tasks);
    expect(tasks.every((t) => t.trigger === 'difficulty' && !t.outcomeIds.length)).toBe(true);
    expect(answer(tasks, '分支准入条件')).toBe('仅甲');
    expect(answer(tasks, '校验优先级')).toBe('核对警告');
    expect(answer(tasks, '参考库命中率筛选')).toBe('仅甲');
    expect(answer(tasks, '精确匹配覆盖率')).toBe('乙更高');
    expect(answer(tasks, '高分记录中的证据缺口')).toBe('仅甲');
    expect(answer(tasks, '出处核查边界')).toContain('仍有步骤未检出出处');
  });
  it('honors ties and excludes unauditable rows instead of coercing missing metrics to zero', () => {
    const rows = [branch('alpha'), branch('beta', { total: 2, covered: 1, exact: 1, conflict: true })];
    const tasks = generateChallenges(study({ branches: rows }), []);
    expect(answer(tasks, '精确匹配覆盖率')).toBe('两份占比相同');
    expect(answer(tasks, '分支准入条件')).toBe('仅甲');
    expect(answer(tasks, '高分记录中的证据缺口')).toBe('甲、乙');
    const unknown = branch('beta', { total: 0, covered: 0, exact: 0, errors: NaN, availability: NaN });
    const incomplete = generateChallenges(study({ branches: [rows[0], unknown] }), []);
    expect(answer(incomplete, '缺少可核查步骤')).toContain('无法计算');
    expect(incomplete.map((t) => t.title)).not.toContain('精确匹配覆盖率');
    expect(incomplete.map((t) => t.title)).not.toContain('分支准入条件');
    expect(incomplete.map((t) => t.title)).not.toContain('参考库命中率筛选');
    expect(JSON.stringify(incomplete)).not.toMatch(/NaN|undefined|Infinity/);
    const disconnected = generateChallenges(
      study({ branches: [rows[0], branch('beta', { offline: true })] }),
      [],
    );
    expect(answer(disconnected, '出处核查边界')).toBe('待补查索引');
    expect(disconnected.map((t) => t.title)).not.toContain('精确匹配覆盖率');
  });
  it('aligns revisions and isolates guest disagreement from votes and human rulings', () => {
    const votes = [
      { branch: 'alpha', revision: 2, guest: false },
      { branch: 'alpha', revision: 2, guest: false },
      { branch: 'beta', revision: 1, guest: false },
      { branch: 'beta', revision: 2, guest: true },
    ];
    const facts = study({ votes, gaps: 1, challenges: 3, ruled: 'beta' });
    const tasks = generateChallenges(facts, []);
    expect(answer(tasks, '分歧来自哪里')).toBe('主研方向一致，独立复核提出其他方向');
    expect(answer(tasks, '独立复核的覆盖范围')).toBe('仅甲');
    expect(answer(tasks, '复核状态与证据边界')).toBe('仅证据缺口');
    expect(generateChallenges({ ...facts, ruled: 'alpha', votes: votes.slice().reverse() }, [])).toEqual(
      tasks,
    );
    expect(answer(generateChallenges(study({ votes: votes.slice(2) }), []), '分歧来自哪里')).toBe(
      '没有可对齐的主研票',
    );
    expect(
      answer(
        generateChallenges(study({ votes: [votes[0], { ...votes[3], guest: false }] }), []),
        '分歧来自哪里',
      ),
    ).toBe('主研票已出现不同方向');
    const questioned = generateChallenges(study({ challenges: 10, gaps: 0, conflicts: 0 }), []);
    expect(answer(questioned, '复核状态与证据边界')).toBe('没有符合项');
  });
  it('exposes only pseudonyms and bounded counts, retaining source IDs only in local reference fields', () => {
    const attacked = {
      ...study({ ruled: secret, conflicts: 1, challenges: 1 }),
      goal: 'private-title CCOC(=O)C',
      model: 'hidden-agent',
      experimentCode: secret,
      description: 'Bearer fake-token-123456',
    };
    const tasks = generateChallenges(attacked, [
      record('hidden-lab-id', { source: 'https://internal.invalid/' + secret }),
    ]);
    expect(tasks.some((t) => t.outcomeIds.includes('hidden-lab-id'))).toBe(true);
    for (const { studyId, outcomeIds, ...prompt } of tasks) {
      expect(studyId).toBe(attacked.id);
      expect(JSON.stringify(prompt)).not.toMatch(
        /private-|sensitive-|hidden-|alpha|beta|secret-|CCOC|Bearer|fake-token|https|PRIVATE-EX|1724255/,
      );
    }
    expect(generateChallenges(study({ branches: [] }), [record('unused')])).toEqual([]);
  });
  it('separates stable instance IDs from cross-study content and ignores answer-order permutations', () => {
    const s = study(),
      obs = record('ref');
    const tasks = generateChallenges(s, [obs, obs]);
    expect(tasks).toEqual(generateChallenges({ ...s, branches: s.branches.slice().reverse() }, [obs]));
    const other = generateChallenges({ ...s, id: 'other-cycle' }, [obs]);
    expect(tasks.map((t) => t.id)).not.toEqual(other.map((t) => t.id));
    expect(tasks.map(semanticKey)).toEqual(other.map(semanticKey));
    const t = tasks[0];
    expect(semanticKey({ ...t, options: t.options.slice().reverse() })).toBe(semanticKey(t));
    expect(semanticKey({ ...t, summary: t.summary + '附加条件' })).not.toBe(semanticKey(t));
    const changed = generateChallenges(
      { ...s, branches: s.branches.map((b) => ({ ...b, resultId: 'different-batch' })) },
      [obs],
    );
    expect(changed.map((t) => t.id)).not.toEqual(tasks.map((t) => t.id));
    expect(changed.map(semanticKey)).toEqual(tasks.map(semanticKey));
  });
});

describe('observations and corrections', () => {
  it('judges each operator inclusively and combines different metrics only within the same immutable target', () => {
    const rows = [
      record('purity'),
      record('time', { metric: 'duration', unit: 'min', operator: 'lte', value: 60, threshold: 60 }),
      record('cost', { metric: 'cost', unit: 'CNY', operator: 'lte', value: 12.01, threshold: 12 }),
      record('other', { targetId: 'target-beta', value: 80, threshold: 80.1 }),
    ];
    const tasks = generateChallenges(study(), rows);
    validate(tasks);
    expect(answer(tasks, '同版多指标核对')).toBe('仅纯度、用时');
    expect(byTitle(tasks, '同版多指标核对').outcomeIds).toEqual(['purity', 'time', 'cost']);
    expect(answer(tasks, '跨分支纯度核对')).toBe('仅甲');
    expect(byTitle(tasks, '跨分支纯度核对').outcomeIds).toEqual(['purity', 'other']);
    expect(answer(tasks, '费用回填与版本核对')).toBe('仅记录通过复查门槛');
    expect(byTitle(tasks, '用时回填与版本核对').explanation).toContain('等于阈值');
    expect(generateChallenges(study(), rows.slice().reverse())).toEqual(tasks);
  });
  it('keeps qualification of an observation separate from conflicts or errors in the underlying version', () => {
    const measured = [
      record('a', { value: 0, threshold: 0 }),
      record('b', { targetId: 'target-beta', value: 100 }),
    ];
    const s = study({ branches: [branch('alpha', { conflict: true }), branch('beta', { errors: 2 })] });
    const tasks = generateChallenges(s, measured);
    expect(answer(tasks, '纯度回填与版本核对')).toBe('仅纯度符合阈值');
    expect(answer(tasks, '跨分支纯度核对')).toBe('没有符合项');
    expect(byTitle(tasks, '纯度回填与版本核对').explanation).toContain('不能用来预测');
  });
  it('uses correction links and entry time, never observation order, to retire superseded measurements', () => {
    const initial = record('base', { at: 10, value: 11 });
    const fixed = record('fixed', { at: 20, value: 50, replaces: 'base' });
    const latest = record('latest', {
      at: 30,
      value: 98,
      replaces: 'fixed',
      observedAt: 1,
      origin: 'manual',
    });
    const own = record('stay', { at: 5, metric: 'yield', value: 75 });
    const older = record('older', { at: 15, metric: 'purity', value: 17 });
    const tasks = generateChallenges(study(), [latest, own, older, fixed, initial]);
    expect(tasks).toEqual(generateChallenges(study(), [latest, own]));
    expect(byTitle(tasks, '纯度回填与版本核对').outcomeIds).toEqual(['latest']);
    expect(answer(tasks, '同版多指标核对')).toBe('仅纯度');
    const reissued = generateChallenges(study(), [{ ...latest, origin: 'json', observedAt: 42 }, own]);
    expect(tasks.map(semanticKey)).toEqual(reissued.map(semanticKey));
    expect(byTitle(tasks, '纯度回填与版本核对').id).not.toBe(byTitle(reissued, '纯度回填与版本核对').id);
  });
  it('skips unlinked, invalid, cross-project or unit-inconsistent results without guessing values', () => {
    for (const bad of [
      { targetId: 'previous-revision' },
      { value: NaN },
      { value: Infinity },
      { value: -1 },
      { value: 101 },
      { threshold: 101 },
      { unit: 'min' as const },
      { metric: 'cost' as const },
      { metric: 'duration' as const },
      { observedAt: NaN },
    ]) {
      expect(
        generateChallenges(study(), [record('invalid', bad)]).filter((t) => t.trigger === 'outcome'),
      ).toEqual([]);
    }
    const stale = study({ branches: [branch('alpha', { projectId: 'another-project' })] });
    expect(generateChallenges(stale, [record('old')])).toEqual([]);
  });
  it('builds four distinct complete-set alternatives even at the eight-branch limit', () => {
    const names = '甲乙丙丁戊己庚辛';
    for (const mask of [0, 1, 3, 42, 85, 137, 254, 255]) {
      const branches = Array.from(names, (_, i) =>
        branch('target' + i, { errors: mask & (1 << i) ? 0 : 1, limit: 3 }),
      );
      const records = branches.map((b, i) => record('item' + i, { targetId: b.id }));
      const tasks = generateChallenges(study({ branches }), records);
      validate(tasks);
      const expected = Array.from(names)
        .filter((_, i) => mask & (1 << i))
        .join('、');
      expect(answer(tasks, '跨分支纯度核对')).toBe(
        !mask ? '没有符合项' : (mask === 255 ? '' : '仅') + expected,
      );
      expect(answer(tasks, '分支准入条件')).toBe(answer(tasks, '跨分支纯度核对'));
    }
  });
});
