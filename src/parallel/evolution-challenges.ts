import type {
  BranchEvidence,
  EvolutionTask,
  LabOutcome,
  StudyEvidence,
  TaskTrigger,
} from './evolution-types';
import type { PoolSkill } from './pool-types';

type Row = BranchEvidence & { alias: string };
type Answer = Pick<EvolutionTask, 'options' | 'expected'>;
type Prompt = Answer & Pick<EvolutionTask, 'skill' | 'title' | 'question' | 'summary' | 'explanation'>;
type Add = (trigger: TaskTrigger, prompt: Prompt, refs?: LabOutcome[]) => void;
const aliases = '甲乙丙丁戊己庚辛';
const count = (n: number) => Number.isSafeInteger(n) && n >= 0;
const positive = (n: number) => count(n) && n > 0;
const percent = (n: number) => Number.isFinite(n) && n >= 0 && n <= 100;
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

// Local content IDs only. No reference to an individual model, vote author,
// researcher, target name, source text or experimental identifier in a prompt.
function fingerprint(data: unknown) {
  const text = JSON.stringify(data);
  let hash = 14695981039346656037n;
  for (let i = 0; i < text.length; i++)
    hash = BigInt.asUintN(64, (hash ^ BigInt(text.charCodeAt(i))) * 1099511628211n);
  return hash.toString(16).padStart(16, '0');
}
export function semanticKey(task: Pick<EvolutionTask, 'question' | 'summary' | 'options'>) {
  const normalize = (s: string) => s.normalize('NFKC').replace(/\s+/g, ' ').trim();
  return (
    'q1_' +
    fingerprint([normalize(task.question), normalize(task.summary), task.options.map(normalize).sort()])
  );
}

function branches(study: StudyEvidence): Row[] {
  // Fail closed on an ambiguous branch or target. A ballot and an outcome
  // must each resolve to exactly one immutable revision in this snapshot.
  const candidates = study.branches.filter(
    (b) =>
      b.projectId === study.projectId &&
      positive(b.revision) &&
      typeof b.branch === 'string' &&
      !!b.branch &&
      typeof b.id === 'string' &&
      !!b.id,
  );
  return candidates
    .filter((b) => candidates.filter((x) => x.branch === b.branch || x.id === b.id).length === 1)
    .sort((a, b) => compare(a.branch, b.branch))
    .slice(0, aliases.length)
    .map((b, i) => ({ ...b, alias: aliases[i] }));
}

// Each answer names a complete set, including the empty subset. Alternative
// masks invert actual decisions rather than inventing data.
function subsets(labels: string[], accepted: boolean[]): Answer {
  const mask = accepted.reduce((bits, ok, i) => (ok ? bits | (1 << i) : bits), 0);
  const all = (1 << labels.length) - 1;
  const alternatives = new Set([0, all, mask, all ^ mask]);
  for (let i = 0; alternatives.size < 4 && i < labels.length; i++) alternatives.add(mask ^ (1 << i));
  const masks = [...alternatives].sort((a, b) => a - b);
  return {
    options: masks.map((bits) =>
      !bits ? '没有符合项' : (bits === all ? '' : '仅') + labels.filter((_, i) => bits & (1 << i)).join('、'),
    ),
    expected: masks.indexOf(mask),
  };
}
const gateKnown = (b: Row) => count(b.errors) && typeof b.conflict === 'boolean';
const passesGate = (b: Row) => !b.errors && !b.conflict;
const gate = (b: Row) => '校验错误 ' + b.errors + ' 项，' + (b.conflict ? '有' : '无') + '记录冲突';
const indexed = (b: Row) =>
  positive(b.total) &&
  count(b.covered) &&
  count(b.exact) &&
  b.exact <= b.covered &&
  b.covered <= b.total &&
  typeof b.offline === 'boolean';
const sum = (parts: string[]) => parts.join('。') + '。';

function difficulty(rows: Row[], add: Add) {
  const audited = rows.filter(
    (b) =>
      gateKnown(b) && count(b.warnings) && positive(b.steps) && (b.limit === undefined || positive(b.limit)),
  );
  if (audited.length >= 2) {
    const list = audited;
    const ok = list.map((b) => passesGate(b) && (b.limit === undefined || b.steps <= b.limit));
    add('difficulty', {
      title: '分支准入条件',
      skill: 'planning',
      question: '按所列条件，哪些分支可以进入下一轮资料评审？',
      summary:
        '本题要求校验错误为零、无记录冲突，标有步数上限的分支还须满足该上限。警告只需登记。' +
        sum(
          list.map(
            (b) =>
              b.alias +
              '共 ' +
              b.steps +
              ' 步，' +
              (b.limit === undefined ? '不考核步数' : '上限 ' + b.limit + ' 步') +
              '，' +
              gate(b) +
              '，警告 ' +
              b.warnings +
              ' 项',
          ),
        ),
      ...subsets(
        list.map((b) => b.alias),
        ok,
      ),
      explanation: sum(
        list.map(
          (b, i) =>
            b.alias +
            (ok[i]
              ? '满足全部条件'
              : b.errors
                ? '存在校验错误'
                : b.conflict
                  ? '存在记录冲突'
                  : '超过步数上限'),
        ),
      ),
    });
  }
  const issue = audited.find((b) => b.errors || b.conflict || b.warnings);
  if (issue) {
    const expected = issue.errors ? 0 : issue.conflict ? 1 : 2;
    add('difficulty', {
      title: '校验优先级',
      skill: 'process',
      question: '只处理优先级最高的一项，应先将这份记录交给哪一环节？',
      summary:
        issue.alias +
        '第 ' +
        issue.revision +
        ' 版，' +
        gate(issue) +
        '，警告 ' +
        issue.warnings +
        ' 项。优先级从高到低为修正校验错误、复查记录冲突、核对警告，均无待办才归档。',
      options: ['修正校验错误', '复查记录冲突', '核对警告', '直接归档'],
      expected,
      explanation: [
        '存在阻断性校验错误，先修正。',
        '没有校验错误，还需复查记录冲突。',
        '没有错误和冲突，警告仍待核对。',
      ][expected],
    });
  }
  const reports = rows
    .filter(indexed)
    .sort((a, b) => Number(b.offline) - Number(a.offline) || b.total - b.exact - (a.total - a.exact));
  const focus = reports[0];
  if (focus) {
    const uncovered = focus.total - focus.covered,
      indirect = focus.covered - focus.exact;
    const expected = focus.offline ? 0 : uncovered ? 1 : indirect ? 2 : 3;
    add('difficulty', {
      title: '出处核查边界',
      skill: 'literature',
      question: '先看检索完整性，再看出处覆盖，最后看结构匹配。应记录哪一项？',
      summary:
        focus.alias +
        '涉及 ' +
        focus.total +
        ' 个反应步骤，有出处 ' +
        focus.covered +
        ' 步，其中结构精确匹配专利覆盖 ' +
        focus.exact +
        ' 步。检索状态为' +
        (focus.offline ? '部分索引不可用' : '已完成') +
        '。检索不完整时先补查，禁止推断缺失数据。',
      options: [
        '待补查索引',
        '已完成检索，仍有步骤未检出出处',
        '每步均有出处，至少一步未检出精确匹配',
        '每步均检出结构精确匹配',
      ],
      expected,
      explanation: focus.offline
        ? '索引不完整，现有计数只能描述已检出的记录。'
        : '未检出出处 ' +
          uncovered +
          ' 步，有出处但缺精确匹配 ' +
          indirect +
          ' 步。精确匹配步数已计入有出处的步数。',
    });
  }
  const missing = rows.find((b) => b.total === 0 && b.covered === 0 && b.exact === 0);
  if (missing) {
    add('difficulty', {
      skill: 'literature',
      title: '缺少可核查步骤',
      question: '仅按记录中的反应步骤数计算出处覆盖率，应该怎样报告？',
      summary:
        missing.alias +
        '第 ' +
        missing.revision +
        ' 版可核查的反应步骤共 0 步，检出出处 0 步。计算规则为有出处的步骤数除以可核查的总步骤数。',
      options: ['覆盖率为 0%', '覆盖率为 100%', '缺少有效分母，无法计算', '将分母补为 1 后计算'],
      expected: 2,
      explanation: '总步骤数为零，不能以零作为分母，也没有依据填入其他步骤数。',
    });
  }
  const complete = reports.filter((b) => !b.offline);
  if (complete.length >= 2) {
    const [a, b] = complete;
    const x = BigInt(a.exact) * BigInt(b.total),
      y = BigInt(b.exact) * BigInt(a.total);
    const winner = x === y ? 2 : x > y ? 0 : 1;
    add('difficulty', {
      skill: 'reasoning',
      title: '精确匹配覆盖率',
      question: '只按结构精确匹配的步骤占比比较，哪一份记录更高？',
      summary: sum(
        [a, b].map(
          (r) =>
            r.alias +
            '共有 ' +
            r.total +
            ' 步，其中有出处 ' +
            r.covered +
            ' 步，结构精确匹配 ' +
            r.exact +
            ' 步',
        ),
      ),
      options: [a.alias + '更高', b.alias + '更高', '两份占比相同', '没有足够信息计算'],
      expected: winner,
      explanation:
        '分母是各自总步数。交叉相乘得到 ' +
        a.exact +
        ' × ' +
        b.total +
        ' = ' +
        x +
        ' 和 ' +
        b.exact +
        ' × ' +
        a.total +
        ' = ' +
        y +
        '。',
    });
  }
  const stock = rows.filter((b) => typeof b.stock === 'boolean' && percent(b.availability));
  if (stock.length >= 2) {
    const pass = stock.map((b) => b.stock && b.availability >= 90);
    add('difficulty', {
      skill: 'materials',
      title: '参考库命中率筛选',
      question: '达到本题资料初筛线的分支有哪些？',
      summary:
        '本题只接受标为参考库命中率且达到 90% 的记录。一般可得性指标不能替代命中率。' +
        sum(
          stock.map(
            (b) =>
              b.alias + '的' + (b.stock ? '参考库命中率' : '一般可得性指标') + '为 ' + b.availability + '%',
          ),
        ),
      ...subsets(
        stock.map((b) => b.alias),
        pass,
      ),
      explanation:
        sum(stock.map((b, i) => b.alias + (pass[i] ? '符合' : b.stock ? '低于初筛线' : '没有命中率字段'))) +
        '命中参考库不能证明实际库存充足。',
    });
  }
  const ranking = audited.filter((b) => percent(b.score) && indexed(b) && !b.offline);
  if (ranking.length >= 2) {
    const scores = ranking.map((b) => b.score);
    const best = Math.max(...scores);
    const matches = ranking.map((b) => b.score === best && b.exact < b.total);
    add('difficulty', {
      skill: 'reasoning',
      title: '高分记录中的证据缺口',
      question: '只看表中评分数值，哪些分支同时处于最高分且缺少至少一步精确匹配？',
      summary:
        '并列最高分全部计入。' +
        sum(
          ranking.map(
            (b) => b.alias + '评分 ' + b.score + ' 分，结构精确匹配 ' + b.exact + '/' + b.total + ' 步',
          ),
        ),
      ...subsets(
        ranking.map((b) => b.alias),
        matches,
      ),
      explanation:
        '最高显示分为 ' +
        best +
        '。' +
        sum(
          ranking
            .filter((b) => b.score === best)
            .map((b) => b.alias + '有 ' + (b.total - b.exact) + ' 步无精确匹配'),
        ) +
        '评分没有验证实验结果。',
    });
  }
}

function dispute(study: StudyEvidence, rows: Row[], add: Add) {
  const signed = study.votes
    .flatMap((v) => {
      const b = rows.find((x) => x.branch === v.branch);
      return b && positive(v.revision) && typeof v.guest === 'boolean'
        ? [{ row: b, revision: v.revision, guest: v.guest, current: v.revision === b.revision }]
        : [];
    })
    .sort(
      (a, b) =>
        Number(a.guest) - Number(b.guest) || compare(a.row.alias, b.row.alias) || a.revision - b.revision,
    );
  const live = signed.filter((v) => v.current);
  const core = live.filter((v) => !v.guest);
  const guests = live.filter((v) => v.guest);
  const directions = new Set(live.map((v) => v.row.id));
  const outdated = signed.length !== live.length;
  if (signed.length && (directions.size > 1 || outdated || study.ruled !== undefined)) {
    const summary =
      '当前版本为' +
      rows.map((b) => b.alias + '第 ' + b.revision + ' 版').join('、') +
      '。' +
      sum(
        signed.map(
          (v) => (v.guest ? '独立复核' : '主研票') + '引用' + v.row.alias + '第 ' + v.revision + ' 版',
        ),
      );
    const expected = !core.length
      ? 3
      : new Set(core.map((v) => v.row.id)).size > 1
        ? 0
        : directions.size > 1
          ? 1
          : 2;
    add('dispute', {
      skill: 'review',
      title: '分歧来自哪里',
      question: '只统计引用版本与当前版本一致的记录，如何描述方向分歧？',
      summary: summary + '独立复核单列，不计入主研票。',
      options: [
        '主研票已出现不同方向',
        '主研方向一致，独立复核提出其他方向',
        '有主研票，所有有效记录指向同一方向',
        '没有可对齐的主研票',
      ],
      expected,
      explanation:
        '对齐当前版本的主研票 ' +
        core.length +
        ' 条，独立复核 ' +
        guests.length +
        ' 条，共指向 ' +
        directions.size +
        ' 个分支。意见分布不能证明方案优劣。',
    });
    const names = rows.map((b) => b.alias);
    if (rows.length >= 2 && live.length) {
      const supported = rows.map((b) => core.some((v) => v.row === b) && !guests.some((v) => v.row === b));
      add('dispute', {
        skill: 'planning',
        title: '独立复核的覆盖范围',
        question: '哪些分支有当前版主研票指向，却没有当前版独立复核记录指向？',
        summary,
        ...subsets(names, supported),
        explanation:
          '仅比较当前版本。主研票指向' +
          (Array.from(new Set(core.map((v) => v.row.alias))).join('、') || '空集') +
          '，独立复核指向' +
          (Array.from(new Set(guests.map((v) => v.row.alias))).join('、') || '空集') +
          '。没有复核记录不能视为反对票。',
      });
    }
  }
  if (
    count(study.conflicts) &&
    count(study.gaps) &&
    count(study.challenges) &&
    (study.conflicts || study.gaps || study.challenges)
  ) {
    const flags = [study.conflicts > 0, study.gaps > 0];
    add('dispute', {
      title: '复核状态与证据边界',
      skill: 'review',
      question: '按给定复核日志，本轮明确记录过哪些需要核查的证据问题？',
      summary:
        '质疑发言 ' +
        study.challenges +
        ' 次，标记证据缺口 ' +
        study.gaps +
        ' 次，标记记录冲突 ' +
        study.conflicts +
        ' 次。质疑本身不等同于发现问题。' +
        (study.ruled !== undefined ? '本轮另有人工裁决。' : ''),
      ...subsets(['记录冲突', '证据缺口'], flags),
      explanation: '只统计明确标记且次数大于零的类别。质疑次数与人工裁决都不能用作实验成败的判断依据。',
    });
  }
}

const metrics = {
  yield: { label: '收率', unit: '%', suffix: '%', skill: 'process' },
  purity: { label: '纯度', unit: '%', suffix: '%', skill: 'process' },
  duration: { label: '用时', unit: 'min', suffix: ' 分钟', skill: 'planning' },
  cost: { label: '费用', unit: 'CNY', suffix: ' 元', skill: 'materials' },
} as const;
type Sample = { row: Row; record: LabOutcome; met: boolean };
function activeSamples(rows: Row[], outcomes: LabOutcome[]): Sample[] {
  const results: Sample[] = [];
  for (const row of rows) {
    for (const metric of Object.keys(metrics) as LabOutcome['metric'][]) {
      // Corrections are local to one immutable target AND metric. A changed
      // collection time does not supersede a subsequent data correction.
      const history = outcomes.filter(
        (r) => r.targetId === row.id && r.metric === metric && count(r.at) && r.id,
      );
      const retired = new Set(history.map((r) => r.replaces));
      const record = history
        .filter((r) => !retired.has(r.id))
        .sort((a, b) => b.at - a.at || compare(a.id, b.id))[0];
      if (
        !record ||
        record.unit !== metrics[metric].unit ||
        !['gte', 'lte'].includes(record.operator) ||
        !['manual', 'json', 'accs'].includes(record.origin) ||
        !count(record.observedAt) ||
        ![record.value, record.threshold].every(
          (n) => Number.isFinite(n) && n >= 0 && (record.unit !== '%' || n <= 100),
        )
      )
        continue;
      results.push({
        row,
        record,
        met: record.operator === 'gte' ? record.value >= record.threshold : record.value <= record.threshold,
      });
    }
  }
  return results;
}
function observation({ record: r }: Sample) {
  const { label, suffix } = metrics[r.metric];
  return (
    label +
    '实测 ' +
    r.value +
    suffix +
    '，要求' +
    (r.operator === 'gte' ? '不低于 ' : '不高于 ') +
    r.threshold +
    suffix
  );
}
function conclusion({ record: r, met }: Sample) {
  const { label } = metrics[r.metric];
  return (
    label +
    (r.value === r.threshold ? '等于阈值，按含等号的规则符合' : met ? '符合所列阈值' : '不符合所列阈值')
  );
}
function outcomeTasks(rows: Row[], outcomes: LabOutcome[], add: Add) {
  const samples = activeSamples(rows, outcomes);
  for (const item of samples) {
    const { row, record, met } = item;
    const measure = metrics[record.metric];
    const status = gateKnown(row);
    const second = status ? passesGate(row) : record.value === record.threshold;
    const gateLabel = status ? '记录通过复查门槛' : '实测恰好等于阈值';
    const rule = status
      ? '本题复查门槛只要求校验错误为零且无记录冲突。' + gate(row) + '。'
      : '同时核对数值是否恰好落在阈值上。';
    add(
      'outcome',
      {
        title: measure.label + '回填与版本核对',
        skill: measure.skill,
        question: '只按这条观测和本题规则，哪些判断成立？',
        summary: row.alias + '第 ' + row.revision + ' 版。' + observation(item) + '。' + rule,
        ...subsets([measure.label + '符合阈值', gateLabel], [met, second]),
        explanation:
          conclusion(item) +
          '。' +
          (status ? '该版本' + (second ? '通过' : '未通过') + '复查门槛。' : '等值单独判断。') +
          '本次观测不能用来预测下一次实验。',
      },
      [record],
    );
  }
  for (const row of rows) {
    const related = samples.filter((s) => s.row === row);
    if (related.length < 2) continue;
    add(
      'outcome',
      {
        title: '同版多指标核对',
        skill: 'review',
        question: '逐项对照各自的要求，哪些已回填指标符合阈值？',
        summary: row.alias + '第 ' + row.revision + ' 版的观测记录。' + sum(related.map(observation)),
        ...subsets(
          related.map((x) => metrics[x.record.metric].label),
          related.map((x) => x.met),
        ),
        explanation: sum(related.map(conclusion)) + '按各自单位判断，未回填的指标不参与。',
      },
      related.map((s) => s.record),
    );
  }
  for (const metric of Object.keys(metrics) as LabOutcome['metric'][]) {
    const same = samples.filter((s) => s.record.metric === metric && gateKnown(s.row));
    if (same.length < 2) continue;
    const measure = metrics[metric];
    const decisions = same.map((x) => x.met && passesGate(x.row));
    add(
      'outcome',
      {
        title: '跨分支' + measure.label + '核对',
        skill: measure.skill,
        question: '本题要求观测值符合各自阈值、校验错误为零且没有记录冲突。哪些分支满足全部条件？',
        summary: sum(
          same.map(
            (s) => s.row.alias + '第 ' + s.row.revision + ' 版，' + observation(s) + '，' + gate(s.row),
          ),
        ),
        ...subsets(
          same.map((s) => s.row.alias),
          decisions,
        ),
        explanation:
          sum(
            same.map(
              (s, i) =>
                s.row.alias + (decisions[i] ? '满足全部条件' : s.met ? '未通过记录复查' : '未达到自身阈值'),
            ),
          ) + '只比较所列记录的符合情况，不推断其他批次的表现。',
      },
      same.map((s) => s.record),
    );
  }
}

/** Pure, deterministic closed-book compilation. Only plain, finite fields and
 * controlled labels enter the question. Opaque record IDs stay in local metadata. */
export function generateChallenges(study: StudyEvidence, outcomes: LabOutcome[]): EvolutionTask[] {
  const rows = branches(study);
  if (!rows.length) return [];
  const seen = new Set<string>();
  const tasks: EvolutionTask[] = [];
  const scope = fingerprint([study.id, rows.map((b) => [b.id, b.resultId, b.revision])]);
  const add: Add = (trigger, prompt, refs = []) => {
    const { question, summary, options, expected } = prompt;
    if (
      question.length > 180 ||
      summary.length > 1500 ||
      options.length !== 4 ||
      new Set(options).size !== 4 ||
      options.some((x) => !x || x.length > 140) ||
      !options[expected]
    )
      return;
    const key = semanticKey(prompt);
    if (seen.has(key)) return;
    seen.add(key);
    const id =
      'ev1_' + fingerprint([scope, key, options[expected], refs.map((r) => [r.id, r.origin, r.observedAt])]);
    tasks.push({ ...prompt, id, trigger, studyId: study.id, outcomeIds: refs.map((r) => r.id) });
  };
  difficulty(rows, add);
  dispute(study, rows, add);
  outcomeTasks(rows, outcomes, add);
  return tasks;
}
