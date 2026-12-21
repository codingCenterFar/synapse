import { validateInput, validateResult, validateOptions } from '../services/inference';
import { moleculeIdentity } from '../lib/chemistry';
import { begin, decision } from '../assistant/mission/engine';
import { audit } from '../assistant/mission/analysis';
import { proposal } from '../assistant/mission/proposal';
import { attachEvidence, validateBundle } from '../evidence/record';
import { isKey, safe, validBranchEvidence } from './evolution-evidence';
import { makeEvidence, pathKey } from './loop-research';
import { acceptMonitor, bindWatch, stateLabel } from './loop-policy';
import { validateWatch, validateSnapshot } from './watch-binding';
import { directions, type LoopPlan, type LoopWatch, type LoopSeed } from './loop-types';

const key = 'synapse.accs.watches.v1';
function check(ok: unknown): asserts ok {
  if (!ok) throw Error('实验跟踪快照无效。');
}
export function seedSnapshot(seed: LoopSeed): LoopSeed {
  const { goal, target, path } = seed;
  const { id, name, formula, englishName, smiles, complexity } = goal.target;
  check(
    [name, id, formula, englishName, complexity, smiles].every(
      (s) => typeof s === 'string' && s.length <= 8192,
    ),
  );
  validateInput({ smiles, mode: 'molecule' });
  check(
    ['available', 'shortest', 'score'].includes(goal.preference) &&
      (goal.routeSource === 'intranet' || goal.routeSource === 'local') &&
      goal.scope === 'full',
  );
  check(
    !goal.constraint || (safe(goal.constraint.name) && ['buy', 'exclude'].includes(goal.constraint.mode)),
  );
  check(goal.limit === undefined || (Number.isInteger(goal.limit) && goal.limit >= 1 && goal.limit <= 12));
  check(path === undefined || /^[0-9a-f]{16}$/.test(path));
  check(validBranchEvidence(target, target.projectId));
  return {
    target,
    path,
    goal: {
      text: '实验反馈',
      target: { id, name, formula, englishName, smiles, complexity },
      scope: 'full',
      preference: goal.preference,
      real: true,
      routeSource: goal.routeSource,
      limit: goal.limit,
      constraint: goal.constraint && { mode: goal.constraint.mode, name: goal.constraint.name },
    },
  };
}
export function compact(plan: LoopPlan) {
  const { run, id, options, at, direction, retainedId } = plan;
  return {
    id,
    options,
    at,
    direction,
    retainedId,
    result: run.result,
    bundle: run.bundle,
    selected: plan.target.candidate,
  };
}
export function restorePlan(raw: ReturnType<typeof compact>, seed: LoopSeed): LoopPlan {
  const { id, direction, at, selected, retainedId, options } = raw;
  check(
    safe(id) &&
      Object.hasOwn(directions, direction) &&
      Number.isSafeInteger(at) &&
      Number.isSafeInteger(selected) &&
      selected > 0,
  );
  check(!retainedId || safe(retainedId));
  validateOptions(options);
  check(raw.result?.source === 'api');
  const input = validateInput(raw.result.input);
  check(moleculeIdentity(input.smiles) === moleculeIdentity(seed.goal.target.smiles));
  const result = validateResult(raw.result, input);
  const run = begin({
    ...seed.goal,
    preference: direction === 'Steps' ? 'shortest' : direction === 'Materials' ? 'available' : 'score',
  });
  run.result = result;
  run.agentPick = selected;
  run.ranking = decision(run);
  const route = run.ranking.chosen!;
  if (raw.bundle)
    run.bundle = validateBundle(
      raw.bundle,
      result.id,
      route.id,
      route.reactions.map((r) => r.id),
    );
  const doc = proposal(result, route);
  run.draft = run.bundle ? attachEvidence(doc, run.bundle) : doc;
  run.draft.name = ('复盘 · ' + directions[direction] + ' · ' + run.draft.name).slice(0, 80);
  run.audit = audit(run.draft);
  run.status = 'complete';
  run.stage = 'report';
  const target = makeEvidence(id, 'A', run);
  check(target && !target.errors);
  const actual = pathKey(route);
  return {
    id,
    at,
    run,
    target,
    options,
    direction,
    retainedId,
    same: seed.path && actual ? actual === seed.path : undefined,
  };
}
export function persistWatches(items: LoopWatch[], storage: Pick<Storage, 'setItem'> = sessionStorage) {
  storage.setItem(
    key,
    JSON.stringify(
      items.map(({ plan, seed, ...w }) => ({
        ...w,
        seed: seed && seedSnapshot(seed),
        draft: plan && compact(plan),
      })),
    ),
  );
}
export function readWatches(storage: Pick<Storage, 'getItem'> = sessionStorage): LoopWatch[] {
  const items = JSON.parse(storage.getItem(key) ?? '[]');
  check(Array.isArray(items) && items.length <= 30);
  return items.map((raw: LoopWatch & { draft?: ReturnType<typeof compact> }) => {
    const binding = validateWatch(raw.binding);
    const latest = validateSnapshot(raw.latest, binding.snapshot.experimentId);
    const seed = raw.seed && seedSnapshot(raw.seed);
    check(!seed || seed.target.id === binding.targetId);
    check(
      safe(raw.id) &&
        (!raw.parent || safe(raw.parent)) &&
        typeof raw.paused === 'boolean' &&
        typeof raw.auto === 'boolean',
    );
    check(
      raw.batch === latest.batchId &&
        Number.isSafeInteger(raw.checkedAt) &&
        (!raw.earliestObservedAt || Number.isSafeInteger(raw.earliestObservedAt)),
    );
    check(raw.mode === 'Auto' || Object.hasOwn(directions, raw.mode));
    check((raw.approvedProfiles ?? []).every(isKey));
    const fresh = acceptMonitor(
      { ...bindWatch(binding), earliestObservedAt: raw.earliestObservedAt },
      latest,
    );
    check(!raw.locked || raw.locked.metric === binding.metric);
    if (raw.locked && !fresh.locked) {
      const frozen = validateSnapshot({ ...latest, forecasts: [raw.locked] }, latest.experimentId)
        .forecasts[0];
      check(frozen.forecastAt < (fresh.earliestObservedAt ?? Infinity));
      fresh.locked = frozen;
    }
    check(!raw.outcomeId || safe(raw.outcomeId));
    check(
      !raw.draft ||
        (seed &&
          fresh.reading &&
          raw.reading?.recordId === fresh.reading.recordId &&
          raw.reading?.updateId === fresh.reading.updateId &&
          raw.reading?.value === fresh.reading.value),
    );
    const plan = raw.draft && seed && fresh.reading && restorePlan(raw.draft, seed);
    const team = raw.team.map(({ id, profile, role, skill, model, state, choice, text }) => {
      check(
        /^P[1-8]$/.test(id) &&
          isKey(profile) &&
          safe(role) &&
          safe(skill) &&
          safe(model) &&
          (!choice || Object.hasOwn(directions, choice)) &&
          (!text || safe(text, 300)),
      );
      return {
        id,
        profile,
        role,
        skill,
        model,
        state: state === 'active' ? ('waiting' as const) : state,
        choice,
        text,
      };
    });
    const events = raw.events
      .map(({ at, phase, message }) => {
        check(
          Number.isSafeInteger(at) &&
            Object.hasOwn(stateLabel, phase) &&
            typeof message === 'string' &&
            message.length <= 1000,
        );
        return { at, phase, message };
      })
      .slice(-60);
    const interrupted = ['reviewing', 'planning', 'blocked'].includes(raw.phase);
    return {
      ...fresh,
      id: raw.id,
      parent: raw.parent,
      seed,
      plan,
      team,
      events,
      mode: raw.mode,
      auto: raw.auto,
      phase: plan ? ('draft' as const) : interrupted ? ('blocked' as const) : fresh.phase,
      decision: raw.decision && Object.hasOwn(directions, raw.decision) ? raw.decision : undefined,
      summary: raw.summary && safe(raw.summary, 600) ? raw.summary : undefined,
      syncProblem: raw.syncProblem && safe(raw.syncProblem, 600) ? raw.syncProblem : undefined,
      approvedProfiles: raw.approvedProfiles ?? [],
      checkedAt: raw.checkedAt,
      outcomeId: raw.outcomeId,
      paused: raw.paused,
      reason: interrupted ? '上次复盘已中断，请确认后重新复盘。' : undefined,
      problem: raw.problem && safe(raw.problem, 400) ? raw.problem : undefined,
    };
  });
}
