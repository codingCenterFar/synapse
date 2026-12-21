import { validateResult } from '../src/services/inference';
import type { AutonomySettings } from '../src/parallel/station-types';
import { services } from './station-access';
import { acceptMonitor, bindWatch, comparisonOf, readingKey } from '../src/parallel/loop-policy';
import { seedSnapshot, compact, restorePlan } from '../src/parallel/loop-archive';
import { validateSnapshot, validateWatch } from '../src/parallel/watch-binding';
import { prepareLoopPlan, reviewQuestion, policy, pathKey } from '../src/parallel/loop-research';
import { directions } from '../src/parallel/loop-types';
import type { LoopWatch, LoopSeed, ReviewMember, Direction } from '../src/parallel/loop-types';
import { actorChoice } from '../src/parallel/multi';
import { validBranchEvidence, safe } from '../src/parallel/evolution-evidence';

export {
  acceptMonitor,
  bindWatch,
  comparisonOf,
  readingKey,
  validateSnapshot,
  validateWatch,
  directions,
  compact,
  restorePlan,
};
export function normalizeSeed(seed: LoopSeed) {
  const s = seedSnapshot(seed);
  const molecule = s.goal.target;
  if (
    ![molecule.id, molecule.formula, molecule.complexity, molecule.englishName].every(
      (v) => v === '' || safe(v, 512),
    )
  )
    throw Error('分子元数据无效');
  const {
    id,
    projectId,
    branch,
    revision,
    resultId,
    routeId,
    candidate,
    at,
    steps,
    score,
    availability,
    stock,
    total,
    covered,
    exact,
    papers,
    patents,
    offline,
    warnings,
    errors,
    limit,
    conflict,
  } = s.target;
  if (
    !validBranchEvidence(s.target, projectId) ||
    conflict ||
    errors ||
    s.goal.limit !== limit ||
    !safe(s.goal.target.name, 100) ||
    s.goal.target.smiles.length > 4096 ||
    candidate > 12 ||
    steps > 12 ||
    exact > covered ||
    covered > total
  )
    throw Error('路线候选与限制不符');
  return {
    ...s,
    target: {
      id,
      projectId,
      branch,
      revision,
      resultId,
      routeId,
      candidate,
      at,
      steps,
      score,
      availability,
      stock,
      total,
      covered,
      exact,
      papers,
      patents,
      offline,
      warnings,
      errors,
      limit,
      conflict,
    },
    goal: {
      ...s.goal,
      constraint: s.goal.constraint
        ? { name: s.goal.constraint.name, mode: s.goal.constraint.mode }
        : undefined,
    },
  };
}
// Recompute the structural key from the branch the user bound. Legacy
// snapshots with only a client hash cannot establish non-repetition.
export function checkInitialRoute(seed: LoopSeed, route: unknown) {
  try {
    const { target: t } = seed;
    if (!route || !seed.path) return false;
    const canonical = validateResult(
      { id: t.resultId, source: 'api', createdAt: new Date(t.at).toISOString(), routes: [route] },
      { smiles: seed.goal.target.smiles, mode: 'molecule' },
    ).routes[0];
    return canonical.id === t.routeId && canonical.steps === t.steps && pathKey(canonical) === seed.path;
  } catch {
    return false;
  }
}
export function forNext(plan: ReturnType<typeof compact>, seed: LoopSeed) {
  const restored = restorePlan(plan, seed);
  return normalizeSeed({
    target: restored.target,
    goal: restored.run.goal,
    path: pathKey(restored.run.ranking!.chosen!),
  });
}
export async function generate(
  w: LoopWatch,
  dir: Direction,
  signal: AbortSignal,
  progress: (s: string) => void,
  bound: any,
  scope?: AutonomySettings,
) {
  const plan = await services.run(bound, () =>
    prepareLoopPlan(w.seed!, dir, signal, progress, undefined, scope),
  );
  return {
    data: compact(plan),
    summary: {
      direction: dir,
      steps: plan.target.steps,
      candidate: plan.target.candidate,
      same: plan.same,
      exact: plan.target.exact,
      total: plan.target.total,
      warnings: plan.target.warnings,
      offline: plan.target.offline,
      description: policy[dir],
    },
  };
}
export async function reflect(
  w: LoopWatch,
  member: ReviewMember,
  models: any,
  signal: AbortSignal,
  peers: string[] = [],
  allowed?: Direction[],
) {
  const query = reviewQuestion(w, w.seed!, member, peers);
  if (allowed) {
    query.choices = query.choices.filter((c) => allowed.includes(c.id as Direction));
    if (!query.choices.length) throw Error('授权范围内没有可用的复盘方向。');
  }
  const answer = await models.review(member.id, query, signal);
  signal.throwIfAborted();
  return actorChoice(answer, query);
}
export { outcomeMetrics } from '../src/parallel/outcome-data';

// Projection for the draft-only ACCS gateway. Rebuild from the retained,
// validated model result, never from editable graph nodes sent by a browser.
// Freshly generated UI IDs and layout are deliberately not part of the request.
export function submission(plan: ReturnType<typeof compact>, seed: LoopSeed) {
  const { run, id } = restorePlan(plan, seed);
  const chosen = run.ranking!.chosen!;
  const structures = new Map(chosen.nodes.map((n) => [n.id, n.smiles]));
  const steps = chosen.reactions.map((r) => {
    const evidence = run.bundle?.steps.find((step) => step.reactionId === r.id);
    const sources = [
      ...new Set([
        ...(evidence?.patents.map((x) => x.id) ?? []),
        ...(evidence?.papers.map((x) => x.doi).filter(Boolean) ?? []),
      ]),
    ];
    const inputs = r.inputs.map((i) => structures.get(i)!);
    const output = structures.get(r.output)!;
    if (
      !safe(r.name, 512) ||
      !safe(r.id) ||
      !inputs.length ||
      !output ||
      inputs.some((x) => !x) ||
      sources.some((x) => !safe(x, 512))
    )
      throw Error('评审资料不完整。');
    return { id: r.id, name: r.name, inputs, output, sources };
  });
  if (!steps.length || !safe(run.draft!.name, 160) || !safe(run.result!.id) || !safe(chosen.id))
    throw Error('评审草稿无效。');
  const { name, smiles } = seed.goal.target;
  return {
    name: run.draft!.name,
    description: '模型路线评审草稿。仅记录结构关系与来源，未分配设备，不用于执行。',
    plan_id: id,
    result_id: run.result!.id,
    route_id: chosen.id,
    target: { name, smiles },
    steps,
  };
}

export { campaignTarget, exploreCampaign } from './station-candidates';

export { moleculeIdentity } from '../src/lib/chemistry';

export { verifyFrontier } from '../src/frontier/verify';

export {
  seminarText,
  seminarSources,
  seminarGraph,
  seminarGraphAllowed,
  seminarScreen,
} from './seminar-kernel';
