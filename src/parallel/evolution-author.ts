import { semanticKey } from './evolution-challenges';
import type { EvolutionTask, RecordedStudy, BranchEvidence } from './evolution-types';
import type { PoolSkill } from './pool-types';
import type { StudyQuery } from './study-model';

type Measure = {
  key: 'steps' | 'availability' | 'score' | 'papers' | 'exact' | 'warnings';
  name: string;
  unit: string;
  min: boolean;
  skill: PoolSkill;
};
const measures: Measure[] = [
  { key: 'steps', name: '路线步数', unit: '步', min: true, skill: 'reasoning' },
  { key: 'papers', name: '论文题录', unit: '篇', min: false, skill: 'literature' },
  { key: 'exact', name: '精确匹配步骤', unit: '步', min: false, skill: 'literature' },
  { key: 'warnings', name: '草稿提醒', unit: '项', min: true, skill: 'process' },
  { key: 'availability', name: '原料可得指标', unit: '%', min: false, skill: 'materials' },
  { key: 'score', name: '模型评分', unit: '分', min: false, skill: 'reasoning' },
];
const labels = '甲乙丙丁戊己庚辛';
const show = (v: number) => Number(v.toFixed(2));
const sortRule = (metric: Measure) => metric.name + (metric.min ? '更少' : '更高');
function plans(study: RecordedStudy) {
  const rows = study.branches;
  if (rows.length < 2) return [];
  const valid = measures.filter(
    (m) =>
      rows.every((b) => Number.isFinite(b[m.key])) &&
      (m.key !== 'availability' || rows.every((b) => b.stock === rows[0].stock)) &&
      (!['papers', 'exact'].includes(m.key) || rows.every((b) => !b.offline && b.total > 0)),
  );
  const choices = [];
  for (const limit of valid) {
    const values = [...new Set(rows.map((b) => show(b[limit.key])))].sort((a, b) => a - b);
    if (values.length < 2) continue;
    const boundary = values[Math.floor((values.length - 1) / 2)];
    for (const rank of valid) {
      if (rank === limit || new Set(rows.map((b) => b[rank.key])).size < 2) continue;
      const threshold = limit.min ? boundary : values[Math.ceil((values.length - 1) / 2)];
      const condition = limit.name + (limit.min ? '不超过' : '至少为') + threshold + limit.unit;
      choices.push({
        id: 'Mix' + measures.indexOf(limit) + measures.indexOf(rank),
        label: condition + '，再按' + sortRule(rank) + '选优',
        limit,
        rank,
        condition,
        threshold,
      });
    }
  }
  return choices;
}
/** The chair specifies a constraint and objective. It never supplies the
 * answer key, sees private results or evaluates its own free-form text. */
export function authorQuery(s: RecordedStudy, weak: PoolSkill[]): StudyQuery | undefined {
  const choices = plans(s).map(({ id, label }) => ({ id, label }));
  if (choices.length < 2) return;
  return {
    phase: 'author',
    question: '本轮最值得考查的约束和评价目标组合是什么？',
    summary:
      '有 ' +
      s.branches.length +
      ' 项候选，质疑 ' +
      s.challenges +
      ' 次，证据缺口 ' +
      s.gaps +
      ' 次，来源冲突 ' +
      s.conflicts +
      ' 次，' +
      new Set(s.votes.map((v) => v.branch)).size +
      ' 种选择。' +
      (weak.length
        ? '本组近期需复查的方向 ' +
          [...new Set(measures.filter((m) => weak.includes(m.skill)).map((m) => m.name))].join('、')
        : ''),
    choices,
  };
}
export function compilePlan(s: RecordedStudy): EvolutionTask | undefined {
  const selected = plans(s).find((x) => x.id === s.plan);
  if (!selected) return;
  const { limit, rank, threshold, condition } = selected;
  const value = (b: BranchEvidence, m: Measure) => show(b[m.key]);
  const rows = s.branches.map((b, i) => ({ label: labels[i], a: value(b, limit), b: value(b, rank) }));
  const qualified = rows.filter((r) => (limit.min ? r.a <= threshold : r.a >= threshold));
  const best = qualified.filter(
    (r) => !qualified.some((other) => (rank.min ? other.b < r.b : other.b > r.b)),
  );
  if (!best.length || !Number.isFinite(best[0].b)) return;
  const winner = best.map((r) => r.label).join('、');
  const alternatives = [
    winner,
    ...rows.map((r) => r.label),
    rows.map((r) => r.label).join('、'),
    '无合格记录',
    '材料不足',
  ];
  const options = [...new Set(alternatives)].slice(0, 4);
  if (options.length < 4) return;
  const summary =
    rows
      .map(
        (r) =>
          r.label + '的' + limit.name + ' ' + r.a + limit.unit + '，' + rank.name + ' ' + r.b + rank.unit,
      )
      .join('。') + '。';
  const question =
    '仅根据给出的记录，先要求' +
    condition +
    '，再在合格项中选' +
    sortRule(rank) +
    '的记录。并列时列出所有最优项。应选哪组？';
  return {
    id: 'mix-' + s.id.slice(-24) + '-' + semanticKey({ question, summary, options }),
    studyId: s.id,
    trigger: 'difficulty',
    skill: rank.skill,
    title: '双指标权衡 · ' + limit.name + '与' + rank.name,
    question,
    summary,
    options,
    expected: 0,
    outcomeIds: [],
    explanation:
      '满足约束的是' +
      qualified.map((r) => r.label).join('、') +
      '。其中最优值为 ' +
      best[0].b +
      rank.unit +
      '，对应' +
      winner +
      '。该规则只用于本题。',
  };
}
