import { audit } from '../assistant/mission/analysis';
import { decision, inferenceSettings, plan, preferenceNames, type Run } from '../assistant/mission/engine';
import type { Goal } from '../assistant/mission/intent';
import { EXAMPLES } from '../data/examples';
import { DEMO_ROUTES } from '../data/routes';
import { readEvidence, validateBundle } from '../evidence/record';
import { moleculeIdentity, validateInput } from '../lib/chemistry';
import { validateOptions, validateResult } from '../services/inference';
import { REVIEW_OPERATION_CODE } from '../workflow/adapter';
import { emptyExperiment, restoreExperiment } from '../workflow/experiment';
import {
  strategies,
  type ActivePhase,
  type Director,
  type ParallelBranch,
  type ParallelProject,
} from './types';
import { councilSnapshot, restoreCouncil, withheldOpinion } from './council-checkpoint';
import { canMerge, contested, justify, MAX_BRANCHES, MAX_ROUNDS, rated } from './decisions';

const SESSION = 'synapse.parallel.session.v1';
type Store = Pick<Storage, 'getItem' | 'setItem'>;

function tabStorage() {
  try {
    return typeof window === 'undefined' ? undefined : window.sessionStorage;
  } catch {
    return undefined;
  }
}

function goalSnapshot({
  text,
  target,
  scope,
  preference,
  constraint,
  limit,
  routeSource,
  real,
  element,
}: Goal): Goal {
  const { id, name, englishName, formula, smiles, complexity } = target;
  return {
    text,
    scope,
    preference,
    limit,
    routeSource,
    real,
    element,
    target: { id, name, englishName, formula, smiles, complexity },
    constraint: constraint && { name: constraint.name, mode: constraint.mode },
  };
}

// The request, model session headers, credentials and transport settings are
// never part of the checkpoint. Only keep the researcher-facing decision log.
function directorSnapshot(value: Director): Director {
  const { phase, resumePhase, provider, model, message, round, budget, instruction, recommendation } = value;
  return {
    phase,
    resumePhase,
    provider,
    model,
    message,
    round,
    budget,
    instruction,
    recommendation: recommendation && {
      id: recommendation.id,
      revision: recommendation.revision,
      reason: recommendation.reason,
      caveat: recommendation.caveat,
    },
    history: value.history.map(({ at, kind, actor, title, reason, ids, choice }) => ({
      at,
      kind,
      actor,
      title,
      reason,
      ids,
      choice,
    })),
  };
}

// A checkpoint is only for the current tab. It deliberately omits rankings,
// audit node copies, UI state and service settings. Rebuild derived fields
// against the exact candidates and document that survived serialization.
function checkpoint({ id, startedAt, updatedAt, goal, branches, director, council }: ParallelProject) {
  return {
    version: 1,
    id,
    startedAt,
    updatedAt,
    goal: goalSnapshot(goal),
    director: director && directorSnapshot(director),
    council: council === undefined ? undefined : councilSnapshot(council),
    branches: branches.map(
      ({
        id,
        startedAt,
        updatedAt,
        options,
        run,
        strategy,
        author,
        independent,
        parentId,
        parentRevision,
        disposition,
        mergedInto,
        locked,
      }) => ({
        id,
        strategy,
        author,
        ...(independent
          ? {
              independent: {
                index: independent.index,
                model: independent.model,
                text: independent.withheld ? withheldOpinion : independent.text,
                withheld: independent.withheld,
              },
            }
          : {}),
        parentId,
        parentRevision,
        disposition,
        mergedInto,
        locked,
        startedAt,
        updatedAt,
        options: { strategy: options.strategy, maxRoutes: options.maxRoutes, maxSteps: options.maxSteps },
        run: {
          revision: run.revision,
          goal: goalSnapshot(run.goal),
          stage: run.stage,
          status: run.status,
          logs: run.logs,
          preferred: run.preferred,
          exploration: run.exploration,
          agentPick: run.agentPick,
          selectionNote: run.selectionNote,
          error: run.error,
          prior: run.prior,
          delta: run.delta,
          result: run.result,
          bundle: run.bundle,
          draft: run.draft,
          selected: run.ranking ? (run.ranking.chosen?.id ?? null) : undefined,
        },
      }),
    ),
  };
}
type Snapshot = ReturnType<typeof checkpoint>;

function check(value: unknown): asserts value {
  if (!value) throw Error('研究记录与目标、推理结果或实验依据不匹配，请重新运行该分支。');
}
const date = (value: unknown) => typeof value === 'string' && Number.isFinite(Date.parse(value));
const short = (value: unknown, max: number) => typeof value === 'string' && value.length <= max;
const phases: ActivePhase[] = ['planning', 'running', 'reviewing', 'recommending'];

function readDirector(value: Director, project: ParallelProject): Director {
  const { branches } = project;
  const {
    phase,
    resumePhase,
    provider,
    model,
    message,
    round,
    budget,
    instruction,
    history,
    recommendation,
  } = value;
  const active = phases.find((p) => p === phase);
  const pendingReview = project.council?.agenda.some((t) => t.phase === 'verify' && t.replyTo);
  check(
    (active || ['paused', 'stopped', 'complete', 'error'].includes(phase)) &&
      (!pendingReview || phase !== 'complete') &&
      (resumePhase === undefined || phases.includes(resumePhase)) &&
      (provider === undefined || ['local', 'deepseek', 'compatible'].includes(provider)) &&
      (model === undefined || short(model, 200)) &&
      (message === undefined || short(message, 1200)) &&
      (instruction === undefined || short(instruction, 500)) &&
      Number.isSafeInteger(round) &&
      round >= 0 &&
      round <= MAX_ROUNDS &&
      budget === MAX_BRANCHES &&
      Array.isArray(history) &&
      history.length <= 80 &&
      (branches.length ||
        phase === 'planning' ||
        phase === 'error' ||
        phase === 'stopped' ||
        (phase === 'paused' && resumePhase === 'planning')),
  );
  const lookup = new Map(branches.map((b) => [b.id, b]));
  for (const step of history) {
    check(
      date(step.at) &&
        [
          'plan',
          'fork',
          'merge',
          'retire',
          'adjust',
          'finish',
          'recommend',
          'control',
          'revive',
          'lock',
        ].includes(step.kind) &&
        ['user', 'model', 'system'].includes(step.actor) &&
        short(step.title, 160) &&
        short(step.reason, 600) &&
        Array.isArray(step.ids) &&
        step.ids.length <= budget &&
        step.ids.every((id) => lookup.has(id)) &&
        (step.choice === undefined || short(step.choice, 160)),
    );
  }
  for (const b of branches) {
    const parent = b.parentId && lookup.get(b.parentId);
    check(
      (b.parentId === undefined && b.parentRevision === undefined) ||
        (parent &&
          parent.id < b.id &&
          b.parentRevision !== undefined &&
          Number.isSafeInteger(b.parentRevision) &&
          b.parentRevision >= 1 &&
          b.parentRevision <= parent.run.revision),
    );
    check(
      (b.disposition === undefined || b.disposition === 'merged' || b.disposition === 'retired') &&
        (b.locked === undefined || typeof b.locked === 'boolean') &&
        (b.disposition === 'merged' ? b.mergedInto && lookup.has(b.mergedInto) : b.mergedInto === undefined),
    );
    const target = b.mergedInto && lookup.get(b.mergedInto);
    if (b.disposition === 'merged')
      check(target && target.id !== b.id && canMerge({ ...b, disposition: undefined }, target));
  }
  const saved = directorSnapshot(value);
  const ballot = project.council?.ballot;
  if (project.council?.seats) {
    const chair = project.council.seats[0];
    check(!project.council.members.length || (provider === chair.provider && model === chair.model));
    const reviewing = !!project.council.pool?.pending;
    if (reviewing) check(!recommendation && ['reviewing', 'paused', 'error'].includes(phase));
    else check(ballot?.winner === recommendation?.id);
    if (ballot) check(ballot.phase === 'voting' || reviewing ? phase !== 'complete' : phase === 'complete');
  }
  if (recommendation !== undefined) {
    const winner = lookup.get(recommendation.id);
    // An older discussion cannot disqualify a newer revision. A current,
    // unrebutted conflict cannot be restored as a recommendation.
    const lastChoice = history.filter((step) => step.kind === 'recommend').at(-1);
    check(
      phase === 'complete' &&
        winner &&
        rated(winner) &&
        !contested(project, winner) &&
        winner.run.revision === recommendation.revision &&
        (!lastChoice ||
          (((lastChoice.actor === 'model' && project.council?.ballot?.phase !== 'ruled') ||
            (lastChoice.actor === 'user' && project.council?.ballot?.phase === 'ruled')) &&
            lastChoice.ids.includes(winner.id) &&
            (lastChoice.choice === undefined || lastChoice.choice === 'Pick' + winner.id))) &&
        short(recommendation.reason, 1600) &&
        short(recommendation.caveat, 1600),
    );
    saved.recommendation = justify(project, winner);
  }
  // No constructor, subscription or tab reload can itself invoke the model.
  return active ? { ...saved, phase: 'paused', resumePhase: active } : saved;
}

function checkGoal(goal: Goal) {
  const { target, constraint, preference, routeSource, limit } = goal;
  check(
    goal.scope === 'full' &&
      typeof goal.text === 'string' &&
      [target.id, target.name, target.formula, target.englishName, target.complexity, target.smiles].every(
        (s) => typeof s === 'string',
      ) &&
      target.id &&
      target.name &&
      !target.smiles.includes('.') &&
      (goal.element === undefined || typeof goal.element === 'string') &&
      !(routeSource === 'demo' && target.id === 'custom') &&
      Object.hasOwn(preferenceNames, preference) &&
      (routeSource === 'demo' || routeSource === 'local' || routeSource === 'intranet') &&
      (limit === undefined || (Number.isInteger(limit) && limit >= 1 && limit <= 12)) &&
      (constraint === undefined ||
        (typeof constraint.name === 'string' &&
          constraint.name.trim() &&
          (constraint.mode === 'buy' || constraint.mode === 'exclude'))),
  );
}

function readBranch(
  raw: Snapshot['branches'][number],
  root: Goal,
  identity: string,
  adaptive: boolean,
  example?: Goal['target'],
): ParallelBranch {
  const {
    id,
    startedAt,
    updatedAt,
    options,
    strategy: policy,
    author,
    parentId,
    parentRevision,
    disposition,
    mergedInto,
    locked,
  } = raw;
  const {
    goal,
    revision,
    status,
    stage,
    logs,
    result,
    selected,
    preferred,
    exploration,
    agentPick,
    selectionNote,
    draft,
    bundle,
    prior,
    error,
    delta,
  } = raw.run;
  checkGoal(goal);
  if (!adaptive)
    check(
      [parentId, parentRevision, disposition, mergedInto, locked, agentPick, selectionNote].every(
        (v) => v === undefined,
      ),
    );
  if (policy !== undefined)
    check(
      Object.hasOwn(strategies, policy) &&
        goal.preference === (policy === 'diverse' || policy === 'evidence' ? 'score' : policy),
    );
  const defaults = inferenceSettings(goal);
  const strategy = goal.preference === 'score' ? 'balanced' : goal.preference;
  validateOptions(options);
  const steps = plan(goal);
  const after = (step: Run['stage']) => steps.includes(step) && steps.indexOf(stage) > steps.indexOf(step);
  check(
    date(startedAt) &&
      date(updatedAt) &&
      Number.isSafeInteger(revision) &&
      revision > 0 &&
      goal.target.smiles === root.target.smiles &&
      goal.target.id === root.target.id &&
      goal.target.name === root.target.name &&
      goal.routeSource === root.routeSource &&
      options.strategy === strategy &&
      options.maxSteps === (goal.limit ?? defaults.maxSteps) &&
      options.maxRoutes === defaults.maxRoutes &&
      steps.includes(stage) &&
      ['running', 'paused', 'blocked', 'complete', 'error', 'stopped'].includes(status) &&
      Object.entries(logs).every(([k, v]) => steps.some((s) => s === k) && typeof v === 'string') &&
      steps.slice(0, steps.indexOf(stage)).every((s) => logs[s]) &&
      (status !== 'complete' || (stage === 'report' && logs.report)) &&
      (error === undefined || typeof error === 'string') &&
      (delta === undefined || typeof delta === 'string') &&
      (preferred === undefined ||
        (Number.isSafeInteger(preferred) && preferred > 0 && result?.routes[preferred - 1])) &&
      (exploration === undefined ||
        ((adaptive || id !== 'A') &&
          preferred === undefined &&
          Number.isSafeInteger(exploration) &&
          exploration > 0 &&
          result?.routes[exploration - 1] &&
          result.routes[exploration - 1].id === selected)) &&
      (agentPick === undefined ||
        (preferred === undefined &&
          exploration === undefined &&
          Number.isSafeInteger(agentPick) &&
          agentPick > 0 &&
          result?.routes[agentPick - 1] &&
          (selected === undefined || result.routes[agentPick - 1].id === selected))) &&
      (selectionNote === undefined || short(selectionNote, 1200)) &&
      (!prior ||
        (typeof prior.name === 'string' &&
          (prior.inBatchId == null || result?.routes.some((r) => r.id === prior.inBatchId)) &&
          [prior.steps, prior.availability, prior.score, prior.revision].every(Number.isFinite))),
  );
  const run: Run = {
    goal: goalSnapshot(goal),
    revision,
    stage,
    logs,
    preferred,
    exploration,
    agentPick,
    selectionNote,
    prior,
    delta,
    error,
    status: status === 'running' ? 'paused' : status,
    plan: steps,
    interpret: false,
  };
  const demo = goal.routeSource === 'demo';
  const blocked = status === 'blocked';
  check(
    !blocked || (stage === 'search' && !result?.routes.length) || (stage === 'rank' && selected === null),
  );
  check(Boolean(result) === (after('search') || (blocked && stage === 'search')));
  if (result) {
    const input = validateInput(result.input);
    check(
      input.mode === 'molecule' &&
        moleculeIdentity(input.smiles) === identity &&
        (demo
          ? result.source === 'demo'
          : result.source === 'api' && result.routeProvider === goal.routeSource),
    );
    run.result = { ...validateResult(result, input), source: result.source };
    const fixtures = example ? DEMO_ROUTES[example.id] : [];
    check(!demo || (example && !result.model && input.name === example.name));
    check(
      run.result.routes.length <= options.maxRoutes &&
        run.result.routes.every(
          (route) =>
            route.steps <= options.maxSteps &&
            demo === fixtures.some((item) => JSON.stringify(route) === JSON.stringify(item)),
        ),
    );
  }
  check((selected !== undefined) === (after('rank') || (blocked && stage === 'rank')));
  if (selected !== undefined) {
    run.ranking = decision(run);
    check((run.ranking.chosen?.id ?? null) === selected);
  }
  const route = run.ranking?.chosen;
  check(!after('rank') || route);
  check(Boolean(bundle) === after('evidence') && Boolean(draft) === after('lab'));
  if (bundle) {
    check(result && route);
    run.bundle = validateBundle(
      bundle,
      result.id,
      route.id,
      route.reactions.map((r) => r.id),
    );
  }
  if (draft) {
    const doc = restoreExperiment(emptyExperiment(draft)).document;
    const link = doc.route;
    check(
      route &&
        link &&
        !doc.accs &&
        !link.provenance &&
        link.routeId === route.id &&
        moleculeIdentity(link.target.smiles) === identity &&
        link.reactions.length === route.reactions.length &&
        link.reactions.every((r, i) => r.id === route.reactions[i].id && r.name === route.reactions[i].name),
    );
    if (!demo) {
      check(
        doc.nodes.every(
          ({ data }) => data.kind !== 'operation' || data.operationCode === REVIEW_OPERATION_CODE,
        ),
      );
      check(JSON.stringify(readEvidence(doc)) === JSON.stringify(run.bundle));
    }
    run.draft = doc;
    if (after('check')) run.audit = audit(doc);
  }
  return {
    id,
    name: policy ? strategies[policy] : preferenceNames[goal.preference],
    startedAt,
    updatedAt,
    options,
    run,
    strategy: policy,
    author,
    independent: raw.independent,
    parentId,
    parentRevision,
    disposition,
    mergedInto,
    locked,
  };
}

function restore(snapshot: Snapshot): ParallelProject {
  const { id, startedAt, updatedAt, goal, branches, director, council } = snapshot;
  check(
    snapshot.version === 1 &&
      typeof id === 'string' &&
      /^[\w-]{1,100}$/.test(id) &&
      date(startedAt) &&
      date(updatedAt) &&
      Array.isArray(branches) &&
      (director === undefined ? branches.length === 3 : !!director && branches.length <= MAX_BRANCHES) &&
      branches.every((b, i) => b.id === 'ABCDEFGH'[i]),
  );
  checkGoal(goal);
  if (director) check(goal.routeSource !== 'demo');
  validateInput({ mode: 'molecule', smiles: goal.target.smiles });
  const identity = moleculeIdentity(goal.target.smiles);
  const example = EXAMPLES.find((m) => moleculeIdentity(m.smiles) === identity);
  const project: ParallelProject = {
    id,
    startedAt,
    updatedAt,
    goal: goalSnapshot(goal),
    branches: branches.map((b) => readBranch(b, goal, identity, !!director, example)),
  };
  if (council !== undefined) {
    check(director && council);
    project.council = restoreCouncil(council, project.branches);
  } else check(project.branches.every((b) => b.author === undefined && !b.independent));
  if (director) project.director = readDirector(director, project);
  return project;
}

export function validatedStudy(project: ParallelProject) {
  return restore(structuredClone(checkpoint(project)));
}

export function loadStudy(storage: Store | undefined = tabStorage()): ParallelProject | undefined {
  try {
    const raw = storage?.getItem(SESSION);
    return raw ? restore(JSON.parse(raw)) : undefined;
  } catch {
    // Never resume jobs or trigger requests from an unreadable checkpoint.
    return undefined;
  }
}

export function saveStudy(
  project: ParallelProject,
  storage: Store | undefined = tabStorage(),
): string | null {
  try {
    if (!storage) throw Error();
    storage.setItem(SESSION, JSON.stringify(checkpoint(project)));
    return null;
  } catch {
    return '当前标签页无法保存最新研究进度，刷新可能丢失进度。请检查浏览器空间和权限。';
  }
}
