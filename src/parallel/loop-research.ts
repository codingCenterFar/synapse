import type { AutonomySettings } from './station-types';
import { retrieveEvidence, summary as describeBundle } from '../evidence/client';
import type { Goal } from '../assistant/mission/intent';
import {
  advance,
  begin,
  decision,
  execute,
  inferenceSettings,
  stages,
  type Run,
} from '../assistant/mission/engine';
import type { PoolEntry, PoolSkill } from './pool-types';
import type { Member } from './council-types';
import type { ParallelProject } from './types';
import { comparisonOf } from './loop-policy';
import { fit } from './ability-routing';
import { poolSeat } from './pool-registry';
import { actorChoice } from './multi';
import { consult, type Consult, type CouncilQuery } from './study-model';
import { outcomeMetrics } from './outcome-data';
import {
  directions,
  type Direction,
  type LoopWatch,
  type ReviewMember,
  type LoopPlan,
  type LoopSeed,
} from './loop-types';
import { coverage, fingerprint, contested } from './metrics';
import { identity, shortId } from './evolution-evidence';
import { rankRecipe } from './council-policy';
import type { InferenceOptions, SynthesisRoute } from '../types';
import type { BranchEvidence } from './evolution-types';

export function makeEvidence(projectId: string, branch: string, run: Run): BranchEvidence | undefined {
  const result = run.result,
    chosen = run.ranking?.chosen;
  if (!chosen || result?.source !== 'api' || run.status !== 'complete' || !run.draft || !run.audit) return;
  const revision = run.revision,
    candidate = result.routes.findIndex((x) => x.id === chosen.id) + 1;
  if (candidate < 1) return;
  return {
    id: 'ref-' + shortId(JSON.stringify([projectId, branch, revision, result.id, chosen.id, candidate])),
    projectId,
    branch,
    revision,
    resultId: result.id,
    routeId: chosen.id,
    candidate,
    at: Date.parse(result.createdAt),
    ...coverage(run),
    steps: chosen.steps,
    score: chosen.score,
    availability: chosen.availability,
    stock: !!result.model?.stock,
    warnings: run.audit.warnings,
    errors: run.audit.errors,
    limit: run.goal.limit,
    conflict: false,
  };
}
export function pathKey(r: SynthesisRoute) {
  const key = fingerprint(r);
  return key ? shortId(key) : undefined;
}
export function seedsFor(p?: ParallelProject): LoopSeed[] {
  if (!p || p.goal.routeSource === 'demo') return [];
  return p.branches.flatMap((b) => {
    const target = makeEvidence(p.id, b.id, b.run);
    if (!target || b.disposition || contested(p, b)) return [];
    const goal = { ...b.run.goal, text: '既有路线的实验复盘' };
    return [{ target, goal, path: pathKey(b.run.ranking!.chosen!) }];
  });
}

export const policy: Record<Direction, string> = {
  Evidence: '重新检索结构匹配与文献覆盖，优先补齐逐步出处。',
  Materials: '保留原硬约束，优先检查原料可得性和种类。命中率不能证明现货或价格。',
  Steps: '保留原硬约束，按更少反应步骤重新评审。步数不能替代工时。',
  Alternate: '仅比较与原方案反应结构不同的可行候选。没有替代时停止并说明。',
};
export function assemble(w: LoopWatch, entries: PoolEntry[], previous: string[]) {
  const enabled = entries.filter((e) => e.enabled);
  if (enabled.length < 2) throw Error('复盘至少需要两个已启用的独立部署。请在模型池检查连接。');
  const domain: PoolSkill =
    w.binding.metric === 'cost' ? 'materials' : w.binding.metric === 'duration' ? 'reasoning' : 'process';
  const specs: [PoolSkill, string][] = [
    ['review', '偏差复核'],
    [domain, domain === 'materials' ? '原料评审' : domain === 'reasoning' ? '路线评审' : '实验评审'],
    ['literature', '来源核查'],
  ];
  const result: ReviewMember[] = [];
  for (const [skill, role] of specs.slice(0, Math.min(enabled.length, 3))) {
    const score = (e: PoolEntry) =>
      fit(e, skill) * 0.8 + fit(e, 'planning') * 0.12 + (!previous.includes(identity(e)) ? 0.08 : 0);
    const chosen = enabled
      .filter((e) => !result.some((m) => m.profile === identity(e)))
      .sort((a, b) => score(b) - score(a))[0];
    if (!chosen) throw Error('独立模型数量不足。');
    result.push({
      id: chosen.id,
      model: chosen.model,
      profile: identity(chosen),
      role,
      skill,
      state: 'waiting',
    });
  }
  return result;
}
export function reviewQuestion(
  w: LoopWatch,
  seed: LoopSeed,
  member: ReviewMember,
  peerOpinions: string[] = [],
): CouncilQuery {
  const t = seed.target,
    r = w.reading!,
    f = w.locked,
    c = comparisonOf(w),
    g = w.binding.goal;
  return {
    phase: 'retrospect',
    question: peerOpinions.length
      ? '结合独立意见，选择下一轮最值得核对的方向并说明保留意见。'
      : '独立评审本次偏差。选择下一轮方向，说明还要核对什么记录。',
    summary: [
      '职责 ' + member.role + '。仅使用给定数据，不推断未经验证的原因或操作条件。',
      '实测 ' + outcomeMetrics[r.metric].label + ' ' + r.value + ' ' + r.unit,
      f ? '事前预测 ' + f.value + ' ± ' + f.tolerance + ' ' + f.unit : '没有事前预测',
      g ? '评审目标 ' + (g.operator === 'gte' ? '≥' : '≤') + g.value + ' ' + r.unit : '',
      c.description,
      '原路线 ' +
        t.steps +
        ' 步。结构精确匹配 ' +
        t.exact +
        '/' +
        t.total +
        ' 步，题录 ' +
        t.papers +
        ' 篇，' +
        (t.offline ? '检索不完整' : '已检索') +
        '。校验提醒 ' +
        t.warnings +
        ' 项。',
      peerOpinions.length ? '其他评审意见仅供比对：' + peerOpinions.join('；') : '',
    ]
      .filter(Boolean)
      .join('\n'),
    choices: (Object.keys(directions) as Direction[])
      .filter((k) => k !== 'Alternate' || !!seed.path)
      .map((id) => ({ id, label: policy[id] })),
  };
}
export async function reviewDeviation(
  w: LoopWatch,
  seed: LoopSeed,
  entries: PoolEntry[],
  previous: string[],
  signal: AbortSignal,
  progress: (team: ReviewMember[], message: string) => void,
  ask: Consult = consult,
) {
  const team = assemble(w, entries, previous);
  const publish = (text: string) =>
    progress(
      team.map((m) => ({ ...m })),
      text,
    );
  const request = async (member: ReviewMember, peers?: string[]) => {
    signal.throwIfAborted();
    const slot = team.indexOf(member);
    const e = entries.find((x) => x.enabled && x.id === member.id && identity(x) === member.profile)!;
    const seat = poolSeat(e, slot),
      query = reviewQuestion(w, seed, member, peers);
    const response = await ask(query, signal, { ...seat, seat });
    signal.throwIfAborted();
    if (response.provider !== e.provider || response.model !== e.model) throw Error('复盘模型身份已变化。');
    const vote = actorChoice(response.payload, query);
    return { choice: vote.choice as Direction, text: vote.text };
  };
  for (const m of team) {
    m.state = 'active';
    publish(m.id + ' 正在独立复盘');
    try {
      Object.assign(m, await request(m), { state: 'done' });
    } catch (e) {
      m.state = 'error';
      if (!signal.aborted) publish(m.id + ' 请求中断');
      throw e;
    }
    publish(m.id + ' 已提交方向');
  }
  const views = team.map((m) => m.role + ' · ' + directions[m.choice!] + '。' + m.text);
  const options = new Set(team.map((m) => m.choice));
  const majority = team.find((m) => team.filter((x) => x.choice === m.choice).length > team.length / 2);
  if (majority)
    return {
      direction: majority.choice!,
      team,
      summary:
        options.size === 1
          ? '复盘成员方向一致，下一轮将按该方向核对。'
          : '多数意见选择' + directions[majority.choice!] + '，其余意见已保留。',
    };
  team[0].state = 'active';
  publish('方向不同，复核成员正在交叉核对');
  const result = await request(team[0], views.slice(1)).catch((e) => {
    team[0].state = 'error';
    if (!signal.aborted) publish('交叉核查中断');
    throw e;
  });
  team[0].state = 'done';
  return {
    direction: result.choice,
    team,
    summary: '独立意见有分歧。' + team[0].id + ' 复核后建议' + directions[result.choice] + '。' + result.text,
  };
}

export async function prepareLoopPlan(
  seed: LoopSeed,
  dir: Direction,
  signal: AbortSignal,
  progress: (s: string) => void,
  perform = execute,
  scope?: Pick<AutonomySettings, 'maxSteps' | 'minExact' | 'allowSame'>,
): Promise<LoopPlan> {
  const goal: Goal = {
    ...seed.goal,
    text: '实验偏差复盘，' + directions[dir],
    scope: 'full',
    preference: dir === 'Materials' ? 'available' : dir === 'Steps' ? 'shortest' : 'score',
  };
  if (!goal.routeSource || goal.routeSource === 'demo') throw Error('原研究缺少真实推理来源。');
  const options: InferenceOptions = {
    ...inferenceSettings(goal),
    strategy: dir === 'Steps' ? 'shortest' : dir === 'Materials' ? 'available' : 'balanced',
  };
  let run = begin(goal);
  while (run.status === 'running') {
    signal.throwIfAborted();
    progress(run.stage === 'search' ? '重新请求原推理服务' : stages[run.stage][0]);
    if (run.stage === 'rank' && dir === 'Alternate') {
      if (!seed.path) throw Error('不能核对旧版反应结构，请选择其他方向。');
      const distinct = decision(run).ranked.find((route) => {
        const key = pathKey(route);
        return key && seed.path !== key;
      });
      if (!distinct) throw Error('当前模型没有返回结构不同且满足限制的候选。可调整复盘方向。');
      run.agentPick = run.result!.routes.indexOf(distinct) + 1;
      run.selectionNote = '已按反应结构排除旧方案。';
    }
    let selectedEvidence: Run['bundle'];
    // Prefer a candidate that satisfies the mandate when one exists. If
    // none qualifies, preserve the ranked draft for human inspection;
    // the station independently blocks it before reserving any budget.
    const structural = (r: SynthesisRoute) =>
      !scope ||
      (r.steps <= scope.maxSteps &&
        ((scope.allowSame && dir !== 'Alternate') ||
          !!(seed.path && pathKey(r) && pathKey(r) !== seed.path)));
    const eligible = (r: SynthesisRoute, bundle?: Run['bundle']) =>
      structural(r) &&
      (!scope?.minExact ||
        (!!bundle &&
          bundle.steps.length === r.steps &&
          100 * bundle.steps.filter((s) => s.patents.some((p) => p.match === 'exact')).length >=
            scope.minExact * r.steps));
    if (run.stage === 'rank' && scope && dir !== 'Evidence') {
      const pool = decision(run).ranked.filter(structural);
      for (const route of pool) {
        signal.throwIfAborted();
        const bundle = scope.minExact ? await retrieveEvidence(run.result!, route, signal) : undefined;
        if (!eligible(route, bundle)) continue;
        run.agentPick = run.result!.routes.indexOf(route) + 1;
        run.selectionNote = '已按授权范围筛选候选。';
        selectedEvidence = bundle;
        break;
      }
    }
    if (run.stage === 'rank' && dir === 'Evidence') {
      const reviewer: Member = {
        id: 'R1',
        role: '来源核查',
        strategy: '优先核查来源',
        brief: '核对结构匹配和文献覆盖',
        primary: 'exact',
        secondary: 'coverage',
        weight: 70,
      };
      const ranked = await rankRecipe(
        { run, id: 'A', name: '复盘', options, startedAt: '', updatedAt: '' },
        reviewer,
        [],
        signal,
        undefined,
        undefined,
        scope ? eligible : undefined,
      );
      run = ranked.run;
      selectedEvidence = ranked.bundle;
    }
    run = advance(await perform(run, signal, options));
    if (run.stage === 'evidence' && selectedEvidence) {
      run = advance({
        ...run,
        bundle: selectedEvidence,
        logs: { ...run.logs, evidence: describeBundle(selectedEvidence) },
      });
    }
  }
  signal.throwIfAborted();
  if (run.status !== 'complete' || !run.draft || !run.audit || run.audit.errors)
    throw Error(run.error || '无满足原始限制且通过结构校验的方案。');
  const id = crypto.randomUUID(),
    target = makeEvidence(id, 'A', run);
  if (!target) throw Error('草稿与候选未能关联。');
  run.draft.name = ('复盘 · ' + directions[dir] + ' · ' + run.draft.name).slice(0, 80);
  const key = pathKey(run.ranking!.chosen!);
  return {
    id,
    target,
    run,
    options,
    at: Date.now(),
    direction: dir,
    same: seed.path && key ? key === seed.path : undefined,
  };
}
