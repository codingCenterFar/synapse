import { implicitPriority, interpretPreference } from './interpret';
import { assistantStatus } from '../client';
import { modelLabel, researchSource, routeLabel } from '../providers';
import { intranetRouteEnabled } from '../../services/network';
import { Molecule } from 'openchemlib';
import { inferRoutes } from '../../services/inference';
import type { InferenceOptions, InferenceResult, SynthesisRoute } from '../../types';
import { samePath } from '../../parallel/metrics';
import { retrieveEvidence, summary } from '../../evidence/client';
import { attachEvidence } from '../../evidence/record';
import type { EvidenceBundle } from '../../evidence/types';
import { proposal } from './proposal';
import { builtinTemplate } from '../../workflow/catalog';
import type { WorkflowDocument } from '../../workflow/types';
import { analyze, audit, availabilityLabel, hasReference, type Ranked, type Audit } from './analysis';
import type { Goal } from './intent';
import type { Retained } from './handoff';

export const settings: InferenceOptions = { strategy: 'balanced', maxSteps: 6, maxRoutes: 3 };
export const isPredictionGoal = (goal: Goal) => researchSource(goal) !== 'demo';
export const localSettings: InferenceOptions = { strategy: 'balanced', maxSteps: 8, maxRoutes: 5 };
export const inferenceSettings = (goal: Goal) => (isPredictionGoal(goal) ? localSettings : settings);
export function sameGoal(a: Goal, b: Goal) {
  return (
    researchSource(a) === researchSource(b) &&
    a.target.id === b.target.id &&
    a.target.smiles === b.target.smiles
  );
}
export const stages = {
  structure: ['结构识别', '核对分子结构与空间构象'],
  search: ['候选检索', '检索本地演示路线'],
  rank: ['路线推演', '比较路线并检查前体依赖'],
  evidence: ['实验依据', '正在检索本地专利、匹配论文题录并预测候选条件'],
  lab: ['实验编排', '关联所选路线与独立参考草稿'],
  check: ['物料核对', '校验连接、参数和物料需求'],
  report: ['研究报告', '汇总证据和待核对项'],
} as const;
export type Step = keyof typeof stages;
export const preferenceNames = { score: '综合评分', shortest: '步数最少', available: '原料可得性' };
export const scopeNames = { structure: '结构观察', routes: '路线比较', full: '完整流程' };
export type Status = 'running' | 'paused' | 'blocked' | 'complete' | 'stopped' | 'error';
export type Run = {
  revision: number;
  goal: Goal;
  plan: Step[];
  stage: Step;
  status: Status;
  logs: Partial<Record<Step, string>>;
  result?: InferenceResult;
  ranking?: Ranked;
  draft?: WorkflowDocument;
  bundle?: EvidenceBundle;
  audit?: Audit;
  preferred?: number;
  agentPick?: number;
  selectionNote?: string;
  /** Automatic tie-break, numbered in the original batch. Never a user override. */
  exploration?: number;
  retained?: Retained;
  error?: string;
  interpret?: boolean;
  delta?: string;
  prior?: {
    name: string;
    steps: number;
    availability: number;
    score: number;
    revision: number;
    /** Candidate IDs are local to one inference batch. Null means the batch changed. */
    inBatchId?: string | null;
  };
};
export function plan(g: Goal): Step[] {
  if (g.scope === 'structure') return ['structure', 'report'];
  return g.scope === 'routes'
    ? ['structure', 'search', 'rank', 'report']
    : isPredictionGoal(g)
      ? ['structure', 'search', 'rank', 'evidence', 'lab', 'check', 'report']
      : ['structure', 'search', 'rank', 'lab', 'check', 'report'];
}
export function begin(goal: Goal, old?: Run, preferred?: number): Run {
  const keep =
    old && sameGoal(old.goal, goal) && goal.scope !== 'structure' && old.result?.routes.length && old.result;
  const run: Run = {
    revision: (old?.revision ?? 0) + 1,
    goal,
    plan: plan(goal),
    stage: 'structure',
    status: 'running',
    preferred,
    logs: {},
  };
  if (keep && old) {
    // Ranking changes reuse the same evidence. Fork identity after a persisted handoff.
    run.result = old.retained
      ? {
          ...keep,
          id: (keep.source === 'api' ? 'retro-' : 'demo-') + crypto.randomUUID(),
          createdAt: new Date().toISOString(),
        }
      : keep;
    run.logs = {
      structure: old.logs.structure,
      search: '复用 ' + routeLabel(researchSource(goal)) + ' 的 ' + keep.routes.length + ' 条候选。',
    };
    run.stage = 'rank';
    const route = old.ranking?.chosen;
    if (route)
      run.prior = {
        name: route.name,
        steps: route.steps,
        availability: route.availability,
        score: route.score,
        revision: old.revision,
      };
  }
  run.interpret =
    !keep && goal.scope !== 'structure' && goal.preference === 'score' && implicitPriority(goal.text);
  return run;
}
export function progress(run: Run) {
  const status = {
    running: '正在执行',
    paused: '已暂停',
    blocked: '没有符合条件的路线',
    complete: '已完成',
    stopped: '已停止',
    error: '等待处理',
  }[run.status];
  return (
    status +
    ' · ' +
    stages[run.stage][0] +
    ' · ' +
    (run.plan.indexOf(run.stage) + 1) +
    ' / ' +
    run.plan.length
  );
}

export function decision(run: Run, explored: readonly SynthesisRoute[] = []): Ranked {
  const { goal, result } = run;
  if (!result) throw new Error('需要先取得候选批次。');
  const automatic = run.exploration;
  if (
    automatic !== undefined &&
    (run.preferred !== undefined ||
      goal.preference === 'score' ||
      !Number.isSafeInteger(automatic) ||
      !result.routes[automatic - 1])
  )
    throw new Error('自动探索编号无效，或与当前策略、手选候选冲突。');
  const forced = run.preferred ? result.routes[run.preferred - 1]?.id : undefined;
  if (run.preferred && !forced) throw new Error('指定的编号在本批次中不存在。');
  const ranking = analyze(result, goal.preference, goal.constraint, forced, goal.limit);
  if (run.agentPick !== undefined) {
    const target = result.routes[run.agentPick - 1];
    if (
      !Number.isSafeInteger(run.agentPick) ||
      !target ||
      run.exploration !== undefined ||
      run.preferred !== undefined ||
      !ranking.ranked.includes(target)
    )
      throw Error('智能体指定的候选不在可行范围内。');
    return {
      ...ranking,
      chosen: target,
      explanation:
        (run.selectionNote || '智能体根据复盘结果调整候选。') +
        '选定原始第 ' +
        run.agentPick +
        ' 条「' +
        target.name +
        '」。',
    };
  }
  const first = ranking.chosen;
  const seen = (route: SynthesisRoute) =>
    explored.some((r) => r.model?.solved === route.model?.solved && samePath(route, r));
  // A saved exploration must remain reproducible after another branch has
  // changed direction. Recheck the original tie, never rerun sibling selection.
  if (
    automatic === undefined &&
    (!first || run.preferred !== undefined || goal.preference === 'score' || !seen(first))
  )
    return ranking;
  const metric = goal.preference === 'shortest' ? 'steps' : 'availability';
  const tied = (route: SynthesisRoute) =>
    first &&
    route[metric] === first[metric] &&
    route.model?.solved === first.model?.solved &&
    !samePath(first, route);
  const chosen =
    automatic === undefined
      ? ranking.ranked.find((route) => tied(route) && !seen(route))
      : result.routes[automatic - 1];
  if (automatic !== undefined && (!chosen || !ranking.ranked.includes(chosen) || !tied(chosen)))
    throw new Error('自动探索路线不符合当前限制、主指标或参考库命中状态。');
  if (!chosen) return ranking;
  const criterion =
    metric === 'steps'
      ? '步数同为 ' + chosen.steps + ' 步'
      : availabilityLabel(result) + '同为 ' + chosen.availability + '%';
  return {
    ...ranking,
    chosen,
    explanation:
      ranking.explanation +
      '选路时，默认首选与其他分支重合。在' +
      criterion +
      '的候选中，优先探索不同结构，按评分自动选定原始第 ' +
      (result.routes.indexOf(chosen) + 1) +
      ' 条「' +
      chosen.name +
      '」。',
  };
}

// One stage per invocation. No navigation or persisted mutation happens in the executor.
export async function execute(
  run: Run,
  signal: AbortSignal,
  options: InferenceOptions = inferenceSettings(run.goal),
  explored: readonly SynthesisRoute[] = [],
): Promise<Run> {
  signal.throwIfAborted();
  const { stage, goal } = run;
  const { target } = goal;
  const next = { ...run, logs: { ...run.logs } };
  switch (stage) {
    case 'structure': {
      const mol = Molecule.fromSmiles(target.smiles);
      let interpretation = '';
      if (run.interpret) {
        const c = new AbortController();
        const cancel = () => c.abort();
        const timer = setTimeout(cancel, 12000);
        signal.addEventListener('abort', cancel, { once: true });
        try {
          const service = await assistantStatus(c.signal);
          const policy = service.available
            ? await interpretPreference(goal.text, c.signal, service.provider)
            : undefined;
          if (policy) {
            next.goal = { ...goal, preference: policy };
            interpretation =
              modelLabel(service) + ' 将偏好理解为「' + preferenceNames[policy] + '」，可在右侧调整。';
          }
        } catch {
          signal.throwIfAborted();
        } finally {
          signal.removeEventListener('abort', cancel);
          clearTimeout(timer);
        }
        signal.throwIfAborted();
        if (!interpretation) interpretation = '未能确认额外的排序偏好，暂按综合评分比较。';
      }
      if (/成本|收率|毒性|活性|产率|价格|真实库存/.test(goal.text))
        interpretation =
          '候选数据不含可靠的成本、收率、毒性或实测库存，本轮仅按' +
          preferenceNames[next.goal.preference] +
          '比较。';
      next.logs.structure =
        target.name +
        ' · ' +
        target.formula +
        '。二维结构包含 ' +
        mol.getAllAtoms() +
        ' 个显式原子和 ' +
        mol.getAllBonds() +
        ' 个键。' +
        interpretation;
      break;
    }
    case 'search': {
      const source = researchSource(goal);
      if (source === 'intranet' && !intranetRouteEnabled())
        throw new Error('内网路线服务未配置，请联系管理员。');
      const result = await inferRoutes(
        { name: target.name, smiles: target.smiles, mode: 'molecule' },
        options,
        {
          signal,
          source: source === 'intranet' ? 'remote' : source,
        },
      );
      signal.throwIfAborted();
      if (result.source !== (source === 'demo' ? 'demo' : 'api'))
        throw new Error('推理来源与任务不一致，未采用返回结果。');
      next.result = result;
      next.logs.search =
        source !== 'demo'
          ? routeLabel(source) +
            (result.model ? ' · ' + result.model.name + ' · ' + result.model.elapsedMs + ' ms' : '') +
            '，返回 ' +
            result.routes.length +
            ' 条预测候选。' +
            (hasReference(result) ? '参考库命中不等于实际库存。' : '')
          : '取得 ' +
            result.routes.length +
            ' 条演示候选。将按' +
            preferenceNames[goal.preference] +
            '比较。';
      if (!result.routes.length) {
        next.logs.search += ' ' + (result.notice ?? '模型未返回候选。可更换目标或重试。');
        next.status = 'blocked';
      }
      break;
    }
    case 'rank': {
      const ranking = decision(run, explored);
      next.ranking = ranking;
      if (
        run.agentPick === undefined &&
        run.preferred === undefined &&
        run.result &&
        ranking.chosen &&
        ranking.chosen !== ranking.ranked[0]
      )
        next.exploration = run.result.routes.indexOf(ranking.chosen) + 1;
      next.logs.rank = ranking.explanation;
      if (run.prior && ranking.chosen) {
        const before = run.prior,
          after = ranking.chosen;
        const unchanged =
          before.inBatchId === undefined ? before.name === after.name : before.inBatchId === after.id;
        const delta = (v: number) => (v > 0 ? '+' : '') + String(Number(v.toFixed(2)));
        next.delta =
          '与 R' +
          before.revision +
          ' 相比，' +
          (unchanged
            ? '选定路线保持不变。'
            : '步数 ' +
              delta(after.steps - before.steps) +
              '，评分 ' +
              delta(after.score - before.score) +
              (hasReference(run.result) ? '，参考库命中率 ' : '，可得性 ') +
              delta(after.availability - before.availability) +
              ' 个百分点。');
        next.logs.rank += '\n' + next.delta;
      }
      if (!ranking.chosen) next.status = 'blocked';
      break;
    }
    case 'evidence': {
      const route = run.ranking?.chosen;
      if (!route || !run.result) throw new Error('当前没有可核对的模型路线。');
      const bundle = await retrieveEvidence(run.result, route, signal);
      signal.throwIfAborted();
      next.bundle = bundle;
      next.logs.evidence = summary(bundle);
      break;
    }
    case 'lab': {
      const chosen = run.ranking?.chosen;
      if (!chosen) throw new Error('请先选择符合条件的路线。');
      if (run.result?.source === 'api') {
        const draft = proposal(run.result, chosen);
        next.draft = run.bundle ? attachEvidence(draft, run.bundle) : draft;
        next.logs.lab =
          '已从「' +
          chosen.name +
          '」生成 ' +
          chosen.reactions.length +
          ' 项结构评审，按反应依赖连接。实验依据与条件建议已逐步归档，设备、用量和实际工艺仍待核对。';
        break;
      }
      const draft = builtinTemplate('reference');
      draft.name = target.name + ' · ' + chosen.name + ' · 参考实验';
      draft.route = {
        routeId: chosen.id,
        routeName: chosen.name,
        target: { name: target.name, smiles: target.smiles },
        reactions: chosen.reactions.map(({ id, name }) => ({ id, name })),
      };
      next.draft = draft;
      next.logs.lab =
        '已关联「' +
        chosen.name +
        '」。载入参考流程的 ' +
        draft.nodes.filter((n) => n.data.kind === 'operation').length +
        ' 个示例操作。须人工核对反应映射。';
      break;
    }
    case 'check': {
      if (!run.draft) throw new Error('请先生成参考草稿。');
      const check = audit(run.draft);
      next.audit = check;
      next.logs.check =
        '流程校验发现 ' +
        check.errors +
        ' 个错误、' +
        check.warnings +
        ' 个提醒。' +
        check.materials.length +
        ' 项物料需求需核对，未接入库存。';
      break;
    }
    case 'report': {
      next.logs.report = run.ranking?.chosen
        ? '本轮选定「' +
          run.ranking.chosen.name +
          '」。' +
          (run.draft
            ? isPredictionGoal(goal)
              ? '已生成独立路线评审草稿。结构预测尚未经过实验验证。'
              : '已生成独立参考草稿，可保留到工作台。'
            : '可保留路线或继续实验编排。')
        : '已核对 ' + target.name + ' 的结构。可下载报告或扩展至路线推演。';
      next.status = 'complete';
    }
  }
  return next;
}

export function advance(run: Run): Run {
  if (run.status !== 'running' || !run.logs[run.stage]) return run;
  const next = run.plan[run.plan.indexOf(run.stage) + 1];
  return next ? { ...run, stage: next } : run;
}
