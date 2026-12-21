import { coverage, samePath, finished, contested } from './metrics';
import type { StudyQuery } from './study-model';
import {
  strategies,
  type Strategy,
  type ParallelProject,
  type ParallelBranch,
  type Recommendation,
} from './types';

export const MAX_ROUNDS = 4;
export const MAX_BRANCHES = 8;
const keys = Object.keys(strategies) as Strategy[];
export type Action =
  | { kind: 'plan'; strategies: Strategy[] }
  | { kind: 'merge'; from: string; into: string }
  | { kind: 'retire'; from: string }
  | { kind: 'fork'; from: string; strategy: Strategy }
  | { kind: 'adjust'; from: string; index: number }
  | { kind: 'finish' }
  | { kind: 'recommend'; from: string };
export type Option = { id: string; label: string; action: Action };
export const active = (b: ParallelBranch) => !b.disposition && b.run.status !== 'stopped';
export const eligible = (b: ParallelBranch) => active(b) && finished(b);
export const mutable = (b: ParallelBranch) =>
  active(b) && !b.locked && !b.run.preferred && b.run.status !== 'paused';
export { contested } from './metrics';
export const rated = (b: ParallelBranch) => eligible(b) && !b.run.audit?.errors;

// Hard constraints bound the menu; a preference alone need not force a plan.
function requirements(text: string) {
  const q = text.replace(/\s+/g, '');
  const n = q.match(/([零一二两三四五六七八九十0-9]+)(?:条|个|种)(?:独立|研究)?(?:分支|方向|策略)/)?.[1];
  const count = n ? (/^\d+$/.test(n) ? Number(n) : '零一二三四五'.indexOf(n.replace('两', '二'))) : undefined;
  const exclusive =
    /(?:只开|只要|只做|只考虑|只比较|仅看|仅比较|仅考虑|仅做|不再扩展|不要衍生|不要增加)/.test(q);
  const goals: Strategy[] = [];
  if (/最高分|评分|综合分/.test(q)) goals.push('score');
  if (/步数|最短|最少步骤|少走/.test(q)) goals.push('shortest');
  if (/原料|可得性|采购/.test(q)) goals.push('available');
  if (/论文|文献|依据|专利|出处/.test(q)) goals.push('evidence');
  if (/多样|结构差异|不同结构/.test(q)) goals.push('diverse');
  return { count, exclusive, goals };
}
export function validatePlan(text: string) {
  const { count } = requirements(text);
  if (count !== undefined && (count < 1 || count > keys.length))
    throw Error('首轮可组合 1 至 5 个研究方向，后续可衍生至 8 个分支。');
}
function plans(project: ParallelProject) {
  const options: Option[] = [];
  const { count, exclusive, goals } = requirements(project.goal.text);
  for (let mask = 1; mask < 1 << keys.length; mask++) {
    const selected = keys.filter((_, i) => mask & (1 << i));
    if (count && selected.length !== count) continue;
    if (
      goals.length &&
      ((exclusive && count === undefined) || count === goals.length) &&
      (selected.length !== goals.length || !goals.every((k) => selected.includes(k)))
    )
      continue;
    const id = 'P' + selected.map((k) => keys.indexOf(k) + 1).join('');
    options.push({
      id,
      label: selected.length + ' 个分支 · ' + selected.map((k) => strategies[k]).join('、'),
      action: { kind: 'plan', strategies: selected },
    });
  }
  return options.sort((a, b) => a.id.length - b.id.length || a.id.localeCompare(b.id));
}

export function facts(b: ParallelBranch) {
  const { run, id, name } = b,
    r = run.ranking?.chosen,
    c = coverage(run);
  const head = id + ' · ' + name + ' R' + run.revision;
  if (!r)
    return (
      head +
      (run.status === 'blocked'
        ? ' 没有通过限制的候选'
        : run.status === 'error'
          ? ' 请求失败'
          : run.status === 'paused'
            ? ' 已暂停'
            : run.status === 'stopped'
              ? ' 已停止'
              : ' 尚无候选')
    );
  return (
    head +
    ' · ' +
    r.steps +
    ' 步，评分 ' +
    r.score +
    '，' +
    (run.result?.model?.stock ? '参考库命中率' : '可得性') +
    r.availability +
    '%，' +
    (run.bundle
      ? '有出处 ' +
        c.covered +
        '/' +
        c.total +
        ' 步，结构匹配专利覆盖 ' +
        c.exact +
        ' 步，论文题录 ' +
        c.papers +
        ' 篇，专利 ' +
        c.patents +
        ' 件' +
        (c.offline ? '，检索不完整' : '')
      : '无检索结果') +
    (run.audit ? '，校验错误 ' + run.audit.errors + ' 项、提醒 ' + run.audit.warnings + ' 项' : '')
  );
}
function ratio(a: ParallelBranch, k: 'covered' | 'exact') {
  const c = coverage(a.run);
  return c[k] / Math.max(1, c.total);
}
export function canMerge(a: ParallelBranch, b: ParallelBranch) {
  return (
    a.id !== b.id && eligible(a) && eligible(b) && samePath(a.run.ranking!.chosen!, b.run.ranking!.chosen!)
  );
}
function dominates(a: ParallelBranch, b: ParallelBranch) {
  const x = a.run.ranking!.chosen!,
    y = b.run.ranking!.chosen!;
  if (
    a.run.result?.model?.stock !== b.run.result?.model?.stock ||
    a.run.result?.model?.name !== b.run.result?.model?.name
  )
    return false;
  const left = [
    -x.steps,
    x.score,
    x.availability,
    ratio(a, 'exact'),
    ratio(a, 'covered'),
    -(a.run.audit?.errors ?? 0),
    coverage(a.run).papers,
  ];
  const right = [
    -y.steps,
    y.score,
    y.availability,
    ratio(b, 'exact'),
    ratio(b, 'covered'),
    -(b.run.audit?.errors ?? 0),
    coverage(b.run).papers,
  ];
  return left.every((v, i) => v >= right[i]) && left.some((v, i) => v > right[i]);
}
export function reviewOptions(p: ParallelProject) {
  const options: Option[] = [];
  const d = p.director!;
  const live = p.branches.filter((b) => active(b) && !contested(p, b)),
    done = live.filter(eligible);
  const prior = new Set(d.history.filter((h) => h.actor === 'model').map((h) => h.choice));
  const opened = new Set(p.branches.map((b) => b.strategy));
  const chosen = p.branches.flatMap((b) => (b.run.ranking?.chosen ? [b.run.ranking.chosen] : []));
  for (const b of live) {
    if (!mutable(b)) continue;
    const from = b.id;
    if (!eligible(b)) {
      if (done.length && ['blocked', 'error'].includes(b.run.status))
        options.push({
          id: 'Prune' + from,
          label:
            '淘汰 ' +
            from +
            ' · ' +
            (b.run.status === 'error' ? '本轮请求失败，保留重试记录' : '无候选通过限制'),
          action: { kind: 'retire', from },
        });
      continue;
    }
    const twin = done.find(
      (a) =>
        canMerge(b, a) &&
        ratio(a, 'exact') >= ratio(b, 'exact') &&
        ratio(a, 'covered') >= ratio(b, 'covered') &&
        (a.locked || a.run.preferred || a.id < b.id || ratio(a, 'exact') > ratio(b, 'exact')),
    );
    if (twin) {
      options.push({
        id: 'Merge' + from + twin.id,
        label: from + ' 合并至 ' + twin.id + ' · 反应路径相同，保留两份原始依据',
        action: { kind: 'merge', from, into: twin.id },
      });
      continue;
    }
    const leader = done.find((other) => !canMerge(b, other) && dominates(other, b));
    if (leader)
      options.push({
        id: 'Prune' + from,
        label: '淘汰 ' + from + ' · ' + leader.id + ' 的步数、评分、原料与出处覆盖均不逊于它',
        action: { kind: 'retire', from },
      });
    const alternatives = b.run.ranking!.ranked.filter((r) => !chosen.some((prev) => samePath(prev, r)));
    if (!alternatives.length) continue;
    const index = b.run.result!.routes.indexOf(alternatives[0]) + 1;
    const c = coverage(b.run);
    if (
      !requirements(p.goal.text).exclusive &&
      c.exact < c.total &&
      !d.history.some((h) => h.kind === 'adjust' && h.ids.includes(from))
    )
      options.push({
        id: 'Shift' + from + index,
        label:
          '调整 ' +
          from +
          ' · ' +
          (c.total - c.exact) +
          ' 步缺少结构匹配专利，改查第 ' +
          index +
          ' 条候选（' +
          alternatives[0].steps +
          ' 步，' +
          alternatives[0].score +
          ' 分）',
        action: { kind: 'adjust', from, index },
      });
  }
  if (p.branches.length < d.budget && !requirements(p.goal.text).exclusive) {
    for (const strategy of keys) {
      if (opened.has(strategy)) continue;
      const parent =
        done
          .filter((b) => b.run.ranking?.ranked.some((r) => !chosen.some((prev) => samePath(r, prev))))
          .sort((a, b) => ratio(a, 'exact') - ratio(b, 'exact'))[0] ?? done[0];
      if (!parent) continue;
      const from = parent.id;
      const c = coverage(parent.run);
      if (
        !parent.run.ranking?.ranked.some((r) => !chosen.some((prev) => samePath(r, prev))) &&
        ['evidence', 'diverse'].includes(strategy)
      )
        continue;
      const purpose = {
        evidence: '比较候选的逐步出处与结构匹配专利',
        diverse: '探索未覆盖的直接前体',
        score: '重评模型综合分',
        shortest: '优先检验较短路径',
        available: '复核原料可得性',
      }[strategy];
      options.push({
        id: 'Fork' + from + (keys.indexOf(strategy) + 1),
        label:
          '从 ' +
          from +
          ' 衍生' +
          strategies[strategy] +
          '分支 · 原路径 ' +
          c.exact +
          '/' +
          c.total +
          ' 步有结构匹配专利，' +
          purpose,
        action: { kind: 'fork', from, strategy },
      });
    }
  }
  options.push({ id: 'Keep', label: '结束探索，根据现有结果推荐', action: { kind: 'finish' } });
  return options.filter((o) => !prior.has(o.id) || o.id === 'Keep');
}

export function recommendChoices(p: ParallelProject): Option[] {
  return p.branches.filter(rated).map((b) => ({
    id: 'Pick' + b.id,
    label: '推荐 ' + facts(b),
    action: { kind: 'recommend', from: b.id },
  }));
}
export function askFor(p: ParallelProject, phase: StudyQuery['phase']) {
  const director = p.director!;
  const options = phase === 'plan' ? plans(p) : phase === 'review' ? reviewOptions(p) : recommendChoices(p);
  const normalize = (text: string) =>
    text
      .replaceAll(p.goal.target.smiles, '[目标结构]')
      .replace(/(?:SMILES\s*[:：=]?\s*)?[a-zA-Z0-9#@()\[\]\/+%:=\\.-]{2,}/gi, (token) => {
        const name = token.toLowerCase();
        return name === p.goal.target.englishName.toLowerCase() ||
          /^\d+$/.test(name) ||
          (/^[a-zA-Z]+$/.test(token) && !/^(Br|Cl|[BCNOPSFIconspb])+$/.test(token))
          ? token
          : '[输入]';
      });
  const context = [
    '目标 ' +
      p.goal.target.name +
      ' ' +
      p.goal.target.formula +
      (p.goal.limit ? '，硬上限 ' + p.goal.limit + ' 步' : ''),
    director.instruction ? '用户最新方向（优先） ' + normalize(director.instruction) : '',
    phase === 'plan'
      ? '各策略独立研究，按目标选择互补方向。'
      : '已调整 ' +
        director.round +
        ' 次，最多 ' +
        MAX_ROUNDS +
        ' 次。保留合并或淘汰的原始证据。参考库不代表库存，题录不代表验证。',
    ...p.branches.map(
      (b) =>
        facts(b) +
        (contested(p, b) ? '，复核冲突，退出自动比较' : '') +
        (b.locked ? '，用户锁定' : '') +
        (b.disposition ? '，已退出比较' : ''),
    ),
    ...director.history.slice(-4).map((h) => h.title),
  ]
    .filter(Boolean)
    .join('\n')
    .slice(0, 2900);
  // A decision never requires paper text, structure strings, URLs, draft fields or credentials.
  const question = normalize(director.instruction || p.goal.text).slice(0, 1800);
  const query: StudyQuery = {
    phase,
    question: question || '研究目标分子',
    summary: context,
    choices: options.map(({ id, label }) => ({ id, label })),
  };
  return { query, options };
}

export function justify(p: ParallelProject, b: ParallelBranch): Recommendation {
  const c = coverage(b.run),
    r = b.run.ranking!.chosen!;
  const rivals = p.branches.filter((a) => a !== b && rated(a) && !contested(p, a));
  const witness = rivals.sort(
    (a, b) =>
      Number(samePath(a.run.ranking!.chosen!, r)) - Number(samePath(b.run.ranking!.chosen!, r)) ||
      b.run.ranking!.chosen!.score - a.run.ranking!.chosen!.score,
  )[0];
  const good: string[] = [],
    trade: string[] = [];
  if (witness) {
    const other = witness.run.ranking!.chosen!;
    const delta = (v: number) => Math.round(Math.abs(v) * 100) / 100;
    const note = (n: number, better: string, worse: string, unit: string) => {
      if (n) (n > 0 ? good : trade).push((n > 0 ? better : worse) + delta(n) + unit);
    };
    note(other.steps - r.steps, '少', '多', ' 步');
    if (b.run.result?.model?.name === witness.run.result?.model?.name)
      note(r.score - other.score, '评分高 ', '评分低 ', ' 分');
    if (b.run.result?.model?.stock === witness.run.result?.model?.stock)
      note(r.availability - other.availability, '可得性高 ', '可得性低 ', ' 个百分点');
    note(
      (ratio(b, 'exact') - ratio(witness, 'exact')) * 100,
      '结构匹配覆盖高 ',
      '结构匹配覆盖低 ',
      ' 个百分点',
    );
    note(c.papers - coverage(witness.run).papers, '多检索到 ', '少检索到 ', ' 篇题录');
  }
  const comparison = witness
    ? '相对 ' + witness.id + '，' + ([...good, ...trade].join('，') || '主要指标持平') + '。'
    : '仅此分支通过当前筛选，缺少其他对照。';
  const refs =
    b.run.bundle?.steps.flatMap((step) =>
      step.patents.filter((p) => p.match === 'exact').map((p) => '结构匹配专利 ' + p.id),
    ) ?? [];
  const doi = b.run.bundle?.steps.flatMap((step) => step.papers.map((p) => 'DOI ' + p.doi)) ?? [];
  const citation = [refs[0], doi[0]].filter(Boolean).join(' · ').slice(0, 150);
  const review = p.council?.messages
    .slice()
    .reverse()
    .find((m) => m.phase === 'verify' && m.reviewOf && m.branch === b.id && m.revision === b.run.revision);
  const notice = review?.verification === 'gap' ? '该版本的指定复核仍有证据缺口，请查看复核记录。' : '';
  const gap = c.offline
    ? '部分检索不可用。'
    : !c.covered
      ? '尚无可引用的来源，优先补查。'
      : c.exact < c.total
        ? c.total - c.exact + ' 步缺少结构匹配专利。'
        : '结构记录仍需核对适用性。';
  return {
    id: b.id,
    revision: b.run.revision,
    reason: facts(b) + '。' + comparison + (citation ? '出处示例为 ' + citation + '。' : ''),
    caveat: notice + gap + '仅供评审，未验证实验可行性。',
  };
}
