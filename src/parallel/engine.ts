import { create } from 'zustand';
import {
  advance,
  begin,
  decision,
  execute,
  inferenceSettings,
  preferenceNames,
  type Run,
  type Step,
} from '../assistant/mission/engine';
import type { Goal } from '../assistant/mission/intent';
import type { Preference } from '../assistant/mission/analysis';
import { researchSource } from '../assistant/providers';
import { validateInput } from '../lib/chemistry';
import { intranetRouteEnabled } from '../services/network';
import type { InferenceOptions } from '../types';
import { validatedStudy } from './archive-session';
import {
  strategies as labels,
  type Strategy,
  type ParallelBranch,
  type ParallelProject,
  type Revision,
  type Director,
  type ActivePhase,
} from './types';
import { summary } from '../evidence/client';
import { consult, type Consult, selectAction, type SelectAction } from './study-model';
import { active, askFor, validatePlan, MAX_BRANCHES, MAX_ROUNDS, rated } from './decisions';
import {
  intervene,
  applyChoice,
  rankingFor,
  record,
  unlink,
  updateForWork,
  type Intervention,
} from './governance';
import { extendedPolicy, resolvePolicy } from './strategies';

import { requestReview } from './objections';
import { newCouncil, addQuestion, roles } from './council';
import { invalidateTurns, nextCouncil, performCouncil, pendingTurn } from './council-loop';
import { basis, rankRecipe, useRecipe, needsIndex } from './council-policy';
import { containsCredential, seatList } from './seat-ref';
import { rule } from './multi';
import type { PoolState, PoolEntry } from './pool-types';
import { createPool } from './pool-plan';
import { coreSeats, events, cleanEntries } from './pool-registry';
import { managePool, resetGuests, type PoolControl } from './pool-review';
import type { Ballot, SeatRef } from './council-types';
export interface ParallelState {
  bindSeats: (seats: SeatRef[], replacement?: PoolState) => void;
  managePool: (cmd: PoolControl) => void;
  updatePool: (entries: PoolEntry[], swap?: { position: number; id: string }) => void;
  arbitrate: (ballot: Ballot, branch: string, reason: string) => void;
  review: (statement: string, reviewer: string, reason: string) => void;
  post: (text: string, member?: string, replyTo?: string) => void;
  forkWith: (id: string, member: string) => void;
  project?: ParallelProject;
  start: (goal: Goal, mode?: 'fixed' | 'agent' | 'council', seats?: SeatRef[], pool?: PoolEntry[]) => void;
  intervene: (cmd: Intervention) => void;
  retryDecision: () => void;
  pause: (id?: string) => void;
  resume: (id?: string) => void;
  stop: (id?: string) => void;
  retry: (id: string) => void;
  revise: (id: string, patch: Revision) => void;
  restore: (project: ParallelProject) => void;
}

const strategies: Record<Preference, InferenceOptions['strategy']> = {
  score: 'balanced',
  shortest: 'shortest',
  available: 'available',
};
const initial = [
  ['A', 'score'],
  ['B', 'shortest'],
  ['C', 'available'],
] as const;
const stamp = () => new Date().toISOString();

// Keep short local stages readable. Model and index requests run for their
// actual duration and do not occupy their service while a timer is pending.
const dwell: Partial<Record<Step, number>> = {
  structure: 440,
  lab: 480,
  check: 360,
  report: 180,
};

function checkGoal(goal: Goal) {
  if (goal.scope !== 'full') throw Error('多分支研究需要完整流程，请核对目标范围。');
  if (goal.routeSource !== undefined && !['intranet', 'local', 'demo'].includes(goal.routeSource))
    throw Error('请选择已配置的推理来源。');
  if (!Object.hasOwn(strategies, goal.preference)) throw Error('请选择有效的分支策略。');
  if (goal.limit !== undefined && (!Number.isInteger(goal.limit) || goal.limit < 1 || goal.limit > 12))
    throw Error('步数上限请填 1 到 12 的整数。');
  if (goal.constraint && (!goal.constraint.name.trim() || !['buy', 'exclude'].includes(goal.constraint.mode)))
    throw Error('请指定有效的前体名称和限制方式。');
}

function optionsFor(goal: Goal) {
  const defaults = inferenceSettings(goal);
  return { ...defaults, maxSteps: goal.limit ?? defaults.maxSteps, strategy: strategies[goal.preference] };
}

function freshRun(goal: Goal, previous?: Run, preferred?: number, reuse = false): Run {
  // A second intent classification must not replace an explicit strategy.
  const seed = reuse && previous ? { ...previous, retained: undefined } : undefined;
  const run = begin(goal, seed, preferred);
  run.interpret = false;
  run.revision = (previous?.revision ?? 0) + 1;
  const old = previous?.ranking?.chosen;
  if (previous && old) {
    run.prior = {
      name: old.name,
      steps: old.steps,
      score: old.score,
      availability: old.availability,
      revision: previous.revision,
      inBatchId: reuse ? old.id : null,
    };
  } else if (previous?.prior) {
    // A second adjustment before ranking still compares with the last choice.
    run.prior = { ...previous.prior, inBatchId: reuse ? (previous.prior.inBatchId ?? null) : null };
  }
  return run;
}

function reviseBranch(branch: ParallelBranch, patch: Revision): Run {
  const old = branch.run;
  const goal = { ...old.goal };
  if (patch.preference !== undefined) goal.preference = patch.preference;
  if (patch.limit === null) delete goal.limit;
  else if (patch.limit !== undefined) goal.limit = patch.limit;
  if (patch.constraint === null) delete goal.constraint;
  else if (patch.constraint !== undefined)
    goal.constraint = { ...patch.constraint, name: patch.constraint.name.trim() };
  checkGoal(goal);
  const reuse =
    (!patch.strategy || patch.strategy === (branch.strategy ?? old.goal.preference)) &&
    !!old.result?.routes.length &&
    goal.preference === old.goal.preference &&
    goal.limit === old.goal.limit;
  const preferred = patch.preferred ?? undefined;
  if (preferred !== undefined) {
    if (!reuse) throw Error('候选编号只适用于当前推理结果，请先完成新策略的推理。');
    if (!Number.isSafeInteger(preferred) || preferred < 1 || preferred > old.result!.routes.length)
      throw Error('请使用该分支本次推理的候选编号。');
  }
  const run = freshRun(goal, old, preferred, reuse);
  // Validate an explicit override before interrupting an in-flight branch.
  if (reuse && (preferred !== undefined || goal.constraint)) decision(run);
  if (old.status === 'paused') run.status = 'paused';
  return run;
}

interface Task {
  controller: AbortController;
  timer?: ReturnType<typeof setTimeout>;
  resources: ('search' | 'evidence' | 'rank')[];
}

interface Dependencies {
  execute?: typeof execute;
  select?: SelectAction;
  consult?: Consult;
  dwell?: Partial<Record<Step, number>>;
}

function exploredRoutes(branch: ParallelBranch, peers: ParallelBranch[]) {
  const { run, id } = branch;
  if ((!branch.strategy && id === 'A') || run.stage !== 'rank' || run.preferred !== undefined || !run.result)
    return [];
  const batch = run.result;
  return peers.flatMap((peer) => {
    const { result, ranking } = peer.run;
    if (
      peer.id === id ||
      peer.disposition ||
      peer.run.status === 'stopped' ||
      !ranking?.chosen ||
      !result ||
      result.source !== batch.source ||
      result.routeProvider !== batch.routeProvider ||
      result.model?.stock !== batch.model?.stock
    )
      return [];
    return [ranking.chosen];
  });
}

/** One scheduler per workspace. It owns all jobs independently of React and
 * never opens a draft, adopts a result or commands an instrument. */
export function createParallelEngine(deps: Dependencies = {}) {
  const perform = deps.execute ?? execute;
  const delays = deps.dwell ?? dwell;
  return create<ParallelState>((set, get) => {
    const tasks = new Map<string, Task>();
    let planner: AbortController | undefined;
    const select = deps.select ?? selectAction;
    function interrupt() {
      const pending = planner;
      planner = undefined;
      pending?.abort();
    }
    function make(p: ParallelProject, strategy: Strategy, parent?: ParallelBranch): ParallelBranch {
      const goal = { ...structuredClone(parent?.run.goal ?? p.goal), preference: rankingFor(strategy) };
      const time = stamp();
      return {
        id: 'ABCDEFGH'[p.branches.length],
        name: labels[strategy],
        strategy,
        parentId: parent?.id,
        parentRevision: parent?.run.revision,
        options: optionsFor(goal),
        run: freshRun(goal),
        startedAt: time,
        updatedAt: time,
      };
    }
    function saveState(p: ParallelProject, d: Director) {
      set({ project: { ...p, updatedAt: stamp(), director: d } });
    }
    async function decide(p: ParallelProject, phase: 'planning' | 'reviewing' | 'recommending') {
      const pending = new AbortController();
      planner = pending;
      const d = { ...p.director!, phase, message: undefined, resumePhase: undefined };
      const subject = { ...p, director: d, updatedAt: stamp() };
      set({ project: subject });
      const current = () => planner === pending && !pending.signal.aborted && get().project === subject;
      try {
        const { options, query } = askFor(
          subject,
          phase === 'planning' ? 'plan' : phase === 'reviewing' ? 'review' : 'recommend',
        );
        if (!options.length) throw Error('当前没有可以执行的决策。');
        const expected = d.model && d.provider ? { model: d.model, provider: d.provider } : undefined;
        const selected = await select(query, pending.signal, expected);
        if (!current()) return;
        if (expected && (expected.model !== selected.model || expected.provider !== selected.provider))
          throw Error('决策来源不一致。');
        const option = options.find((o) => o.id === selected.choice);
        if (!option) throw Error('未识别的模型决策，研究已暂停。');
        const updated = applyChoice(subject, option, selected, make, reviseBranch);
        planner = undefined;
        apply({ ...updated, updatedAt: stamp() });
      } catch (e) {
        if (!current()) return;
        planner = undefined;
        saveState(subject, {
          ...d,
          phase: 'error',
          resumePhase: phase,
          message: e instanceof Error ? e.message : '模型暂时不可用。',
        });
      }
    }
    async function runCouncil(p: ParallelProject) {
      const subject = nextCouncil(p);
      if (!subject) return;
      const d = subject.director!;
      if (d.phase === 'error' || (d.phase === 'complete' && !pendingTurn(subject))) {
        set({ project: subject });
        return;
      }
      const task = new AbortController();
      planner = task;
      const current = () => planner === task && !task.signal.aborted && get().project?.id === subject.id;
      set({ project: subject });
      try {
        const transition = await performCouncil(subject, task.signal, {
          make,
          revise: reviseBranch,
          select,
          consult: deps.consult ?? consult,
        });
        if (!current()) return;
        const live = get().project!;
        const updated = transition(live);
        // Preferences may change while a role is speaking. Preserve the live
        // roster if this turn did not itself perform a team transition.
        if (live.council?.pool && updated.council && updated.council.pool === subject.council?.pool)
          updated.council = { ...updated.council, pool: live.council.pool };
        planner = undefined;
        apply({ ...updated, updatedAt: stamp() });
      } catch (error) {
        if (!current()) return;
        planner = undefined;
        const message = error instanceof Error ? error.message : '讨论暂时中断，请重试。';
        const live = get().project!;
        const council = { ...live.council!, speaking: undefined };
        if (d.phase === 'complete') {
          saveState(
            { ...live, council: { ...council, agenda: [] } },
            { ...d, message: message + ' 请重新提问。' },
          );
        } else {
          saveState(
            { ...live, council },
            { ...d, phase: 'error', resumePhase: d.phase as ActivePhase, message },
          );
        }
      }
    }
    function drive(p: ParallelProject) {
      const d = p.director;
      if (
        !d ||
        planner ||
        get().project !== p ||
        ['paused', 'error', 'stopped'].includes(d.phase) ||
        (d.phase === 'complete' && !pendingTurn(p))
      )
        return;
      if (p.council) {
        void runCouncil(p);
        return;
      }
      if (!p.branches.length) {
        void decide(p, 'planning');
        return;
      }
      const live = p.branches.filter(active);
      if (live.some((b) => b.run.status === 'paused' || b.run.status === 'running')) return;
      if (!live.some(rated)) {
        saveState(p, {
          ...d,
          phase: 'complete',
          message: '暂无可推荐的分支。请重试失败任务或核对限制和草稿校验结果。',
        });
        return;
      }
      void decide(p, d.phase === 'recommending' || d.round >= MAX_ROUNDS ? 'recommending' : 'reviewing');
    }

    function cancel(id: string, task: Task) {
      tasks.delete(id);
      clearTimeout(task.timer);
      task.controller.abort();
    }

    function apply(project: ParallelProject) {
      // Reserve a single slot for each service. A's evidence lookup can
      // overlap B's inference, while C waits for the inference slot.
      const occupied = new Set([...tasks.values()].flatMap((t) => t.resources));
      const starts: (() => void)[] = [];
      const branches = project.branches.map((branch) => {
        if (
          branch.disposition ||
          project.director?.phase === 'paused' ||
          branch.run.status !== 'running' ||
          tasks.has(branch.id)
        )
          return branch;
        const { stage } = branch.run;
        // An index-backed local selection needs both slots. Independent
        // intranet requests may overlap without competing for the local worker.
        const member = roles(project, branch.author);
        const resources: Task['resources'] = [];
        if (stage === 'search' || stage === 'evidence') resources.push(stage);
        else if (stage === 'rank') {
          const recipe = member && useRecipe(branch, member);
          const seat = recipe && project.council?.seats?.find((s) => s.slot === member.id);
          if ((recipe && needsIndex(member)) || (extendedPolicy(branch) && branch.strategy === 'evidence'))
            resources.push('evidence');
          if (!seat || seat.provider === 'local') resources.push('rank');
        }
        if (resources.some((r) => occupied.has(r)))
          return branch.queued ? branch : { ...branch, queued: true };
        const task: Task = { controller: new AbortController(), resources };
        resources.forEach((r) => occupied.add(r));
        tasks.set(branch.id, task);
        starts.push(() => {
          void work(branch, task);
        });
        return branch.queued ? { ...branch, queued: false } : branch;
      });
      const assessing = project.council?.seats
        ? branches.flatMap((b) =>
            b.author && !b.queued && b.run.status === 'running' && useRecipe(b, roles(project, b.author))
              ? [b.author]
              : [],
          )
        : undefined;
      const published = {
        ...project,
        branches,
        ...(assessing ? { council: { ...project.council!, assessing } } : {}),
      };
      set({ project: published });
      for (const start of starts) start();
      drive(published);
    }

    async function work(branch: ParallelBranch, task: Task) {
      const { id, run, options } = branch;
      function finish(next: Run, independent = branch.independent) {
        const project = get().project;
        if (!project || tasks.get(id) !== task || task.controller.signal.aborted) return;
        tasks.delete(id);
        const updatedAt = stamp();
        apply({
          ...project,
          updatedAt,
          branches: project.branches.map((b) =>
            b.id === id ? { ...b, run: next, independent, updatedAt, queued: false } : b,
          ),
        });
      }
      try {
        const { signal } = task.controller;
        signal.throwIfAborted();
        const started = Date.now();
        const current = get().project!;
        const member = roles(current, branch.author);
        const prepared: { run: Run; bundle?: Run['bundle']; independent?: ParallelBranch['independent'] } =
          member && useRecipe(branch, member)
            ? await rankRecipe(
                branch,
                member,
                current.branches,
                signal,
                undefined,
                current.council?.seats ? { project: current, consult: deps.consult ?? consult } : undefined,
              )
            : extendedPolicy(branch)
              ? await resolvePolicy(branch, get().project!.branches, signal)
              : { run };
        signal.throwIfAborted();
        const result = await perform(
          prepared.run,
          signal,
          options,
          exploredRoutes(branch, get().project!.branches),
        );
        signal.throwIfAborted();
        let next = advance(result);
        if (prepared.bundle && next.stage === 'evidence') {
          next = advance({
            ...next,
            bundle: prepared.bundle,
            logs: { ...next.logs, evidence: summary(prepared.bundle) },
          });
        }
        const wait = (delays[run.stage] ?? 0) - (Date.now() - started);
        if (wait > 0) task.timer = setTimeout(() => finish(next, prepared.independent), wait);
        else finish(next, prepared.independent);
      } catch (error) {
        if (task.controller.signal.aborted) return;
        const message = error instanceof Error ? error.message : '当前分支执行失败，请重试。';
        finish({ ...run, status: 'error', error: message, logs: { ...run.logs, [run.stage]: message } });
      }
    }

    function commit(next: ParallelProject, reset = false) {
      interrupt();
      if (next.council?.speaking) next = { ...next, council: { ...next.council, speaking: undefined } };
      const previous = get().project;
      for (const [id, task] of tasks) {
        const before = previous?.branches.find((b) => b.id === id);
        const after = next.branches.find((b) => b.id === id);
        if (reset || !after || after.disposition || after.run !== before?.run) cancel(id, task);
      }
      apply({ ...next, updatedAt: stamp() });
    }
    function currentProject() {
      const p = get().project;
      if (!p) throw Error('请先开始多分支研究。');
      return p;
    }
    function control(op: 'pause' | 'resume' | 'stop', id?: string) {
      const p = currentProject();
      const d = p.director;
      if (id && !p.branches.some((b) => b.id === id)) throw Error('没有找到指定分支。');

      const time = stamp();
      const ids: string[] = [];
      const branches = p.branches.map((b) => {
        if ((id && b.id !== id) || !active(b)) return b;
        const status = b.run.status;
        if (
          (op === 'pause' && status !== 'running') ||
          (op === 'resume' && status !== 'paused') ||
          (op === 'stop' && !['paused', 'running'].includes(status))
        )
          return b;
        ids.push(b.id);
        const run: Run = {
          ...b.run,
          status: op === 'pause' ? 'paused' : op === 'resume' ? 'running' : 'stopped',
        };
        return { ...b, run, updatedAt: time, queued: false };
      });
      if (!d) {
        if (ids.length) commit({ ...p, branches });
        return;
      }
      let director = d;
      if (id && op === 'resume' && ids.length && d.phase === 'paused')
        director = { ...d, phase: 'running', resumePhase: undefined };
      if (!id) {
        if (op === 'pause' && !['complete', 'stopped', 'paused', 'error'].includes(d.phase)) {
          director = { ...d, phase: 'paused', resumePhase: d.phase as ActivePhase };
        } else if (op === 'resume' && d.phase === 'paused') {
          director = { ...d, phase: d.resumePhase ?? 'running', resumePhase: undefined };
        } else if (op === 'stop' && !['complete', 'stopped'].includes(d.phase)) {
          director = {
            ...d,
            phase: 'stopped',
            resumePhase: undefined,
            message: '已停止自动决策，保留已有结果。',
          };
        }
      }
      if (!ids.length && director === d) return;
      const title = { pause: '暂停', resume: '继续', stop: '停止' }[op] + (id ? ' ' + id : '全部');
      director = record(director, {
        actor: 'user',
        kind: 'control',
        ids,
        title,
        reason: op === 'pause' ? '已保留完成阶段，继续后从中断阶段执行。' : '按用户指令更新任务状态。',
      });
      const updated = { ...p, branches, director };
      commit(
        op === 'stop' && (id || p.council?.pool?.pending || p.council?.ballot?.phase === 'voting')
          ? invalidateTurns(updated)
          : updated,
      );
    }
    function modify(id: string, patch?: Revision) {
      const p = currentProject();
      const branch = p.branches.find((b) => b.id === id);
      if (!branch) throw Error('没有找到指定分支。');
      if (branch.disposition) throw Error('请先恢复已退出比较的分支。');
      const strategy = patch?.strategy ?? patch?.preference ?? branch.strategy ?? branch.run.goal.preference;
      if (!Object.hasOwn(labels, strategy) || (!p.director && ['diverse', 'evidence'].includes(strategy)))
        throw Error('请选择有效的分支策略。');
      const run = patch
        ? reviseBranch(branch, { ...patch, preference: rankingFor(strategy) })
        : freshRun(branch.run.goal, branch.run);
      if (p.director?.phase === 'paused') run.status = 'paused';
      const owner = branch.author && strategy === branch.strategy ? roles(p, branch.author) : undefined;
      const name = owner?.strategy ?? labels[strategy];
      const time = stamp();
      const branches = unlink(p.branches, id).map((b) =>
        b.id !== id
          ? b
          : {
              ...b,
              run,
              name,
              author: owner?.id,
              independent: undefined,
              strategy: p.director ? strategy : undefined,
              locked: p.director ? true : undefined,
              options: optionsFor(run.goal),
              queued: false,
              updatedAt: time,
              startedAt: time,
            },
      );
      const director = p.director
        ? record(updateForWork(p), {
            kind: 'adjust',
            actor: 'user',
            ids: [id],
            title: (patch ? '调整 ' : '重跑 ') + id + ' · R' + run.revision,
            reason: [
              name,
              run.preferred ? '指定原始第 ' + run.preferred + ' 条' : '',
              run.goal.limit ? '最多 ' + run.goal.limit + ' 步' : '',
              '已锁定，模型不会覆盖本次调整',
            ]
              .filter(Boolean)
              .join(' · '),
          })
        : undefined;
      commit(invalidateTurns({ ...p, branches, director }));
    }
    return {
      start(goal, mode = 'agent', seats = [], pool = []) {
        checkGoal(goal);
        if (containsCredential(goal.text)) throw Error('请从研究目标中移除密钥，改在成员模型中填写。');
        validateInput({ smiles: goal.target.smiles, mode: 'molecule' });
        if (goal.target.smiles.includes('.')) throw Error('多分支研究一次只支持一个目标结构。');
        const source = goal.routeSource ?? researchSource({ ...goal, real: true });
        if (source === 'intranet' && !intranetRouteEnabled()) throw Error('未配置内网路线服务。');
        if (source === 'demo' && goal.target.id === 'custom') throw Error('自定义分子需要本机或内网模型。');
        const root = { ...structuredClone(goal), routeSource: source, real: source !== 'demo' };
        const time = stamp();
        const adaptive = mode !== 'fixed' && source !== 'demo';
        const project: ParallelProject = {
          id: crypto.randomUUID(),
          goal: root,
          branches: [],
          startedAt: time,
          updatedAt: time,
        };
        if (seats.some((s) => s.poolId) || (seats.length && pool.length))
          throw Error('请单独选择模型池或手动配置。');
        if ((seats.length || pool.length) && (!adaptive || mode !== 'council'))
          throw Error('独立连接仅适用于多角色研讨。');
        if (adaptive && mode === 'council')
          project.council = {
            ...newCouncil(),
            ...(pool.length ? { pool: createPool(pool, goal.text) } : {}),
            ...(seats.length ? { seats: seatList(seats) } : {}),
          };
        else if (adaptive) validatePlan(goal.text);
        if (adaptive) project.director = { phase: 'planning', history: [], round: 0, budget: MAX_BRANCHES };
        else
          project.branches = initial.map(([id, preference]) => {
            const target = { ...structuredClone(root), preference };
            return {
              id,
              name: preferenceNames[preference],
              run: freshRun(target),
              options: optionsFor(target),
              startedAt: time,
              updatedAt: time,
            };
          });
        commit(project, true);
      },
      arbitrate(ballot, id, reason) {
        commit(rule(currentProject(), ballot, id, reason));
      },
      managePool(cmd) {
        const p = currentProject();
        const changed = managePool(p, cmd);
        if (planner && p.council?.pool?.pending === changed.council?.pool?.pending) {
          set({ project: { ...changed, updatedAt: stamp() } });
          return;
        }
        commit(changed);
      },
      updatePool(input, swap) {
        const p = currentProject(),
          c = p.council,
          pool = c?.pool,
          d = p.director;
        if (!pool || !c || !d || d.phase === 'stopped') throw Error('当前没有可调整的模型池。');
        const entries = cleanEntries(input);
        if (!c.members.length) {
          commit(
            {
              ...p,
              council: { ...c, pool: createPool(entries, p.goal.text) },
              director: {
                ...d,
                phase: 'paused',
                resumePhase: 'planning',
                provider: undefined,
                model: undefined,
                message: undefined,
              },
            },
            true,
          );
          return;
        }
        const available = entries.filter((e) => e.enabled).map((e) => e.id);
        const core = pool.core.slice(),
          reasons = pool.reasons.slice();
        if (swap) {
          if (!core[swap.position] || core.includes(swap.id) || !available.includes(swap.id))
            throw Error('请选择一个待命模型。');
          core[swap.position] = swap.id;
          reasons[swap.position] = '研究者指定接替 · ' + c.members[swap.position].role;
        }
        if (available.length < core.length)
          throw Error('请保留至少 ' + core.length + ' 个启用的模型，或另开新目标。');
        for (let i = 0; i < core.length; i++) {
          if (!available.includes(core[i])) {
            core[i] = available.find((id) => !core.includes(id))!;
            reasons[i] = '原模型已停用 · 由可用模型接替';
          }
        }
        const spare = (id: string) => available.includes(id) && !core.includes(id);
        const replacement: PoolState = {
          ...resetGuests(pool),
          entries,
          core,
          reasons,
          chair: core[0],
          pinned: pool.pinned.filter(spare),
          excluded: pool.excluded.filter(spare),
          waiting: [],
          events: events(
            pool,
            swap ? swap.id + ' 接替 R' + (swap.position + 1) + ' · 保留原分工' : '重新核对模型池连接',
          ),
        };
        if (['running', 'planning', 'reviewing', 'recommending'].includes(d.phase)) control('pause');
        get().bindSeats(coreSeats(replacement), replacement);
      },
      bindSeats(input, replacement) {
        const p = currentProject(),
          d = p.director,
          c = p.council;
        if (
          !d ||
          !c ||
          !['paused', 'complete', 'error', 'stopped'].includes(d.phase) ||
          planner ||
          tasks.size
        )
          throw Error('请先暂停讨论再编辑连接。');
        const seats = seatList(input);
        if (!!c.pool !== !!replacement || (!replacement && seats.some((s) => s.poolId)))
          throw Error('请通过模型池管理当前连接。');
        if (c.members.length && seats.length !== c.members.length)
          throw Error('席位数量必须与团队人数相同。');
        const changed = seats
          .filter((s) => {
            const previous = c.seats?.find((old) => old.slot === s.slot);
            return (
              !previous ||
              previous.binding !== s.binding ||
              previous.provider !== s.provider ||
              previous.model !== s.model
            );
          })
          .map((s) => s.slot);
        if (!changed.length) {
          if (replacement) {
            const sameReview = c.pool!.reviews.every((r) =>
              replacement.entries.some(
                (e) =>
                  e.id === r.id &&
                  e.enabled &&
                  e.binding === c.pool!.entries.find((x) => x.id === r.id)?.binding,
              ),
            );
            if (!c.pool!.pending && sameReview) {
              commit({
                ...p,
                council: {
                  ...c,
                  pool: {
                    ...replacement,
                    phase: c.pool!.phase,
                    reviews: c.pool!.reviews,
                    waiting: c.pool!.waiting.filter((k) =>
                      replacement.entries.some((e) => e.id === k && e.enabled),
                    ),
                  },
                },
              });
              return;
            }
          } else return;
        }
        const now = stamp();
        const rerun = new Set(
          p.branches
            .filter((b) => active(b) && !b.locked && b.author && changed.includes(b.author))
            .map((b) => b.id),
        );
        const branches = p.branches.map((b) => {
          if (b.mergedInto && rerun.has(b.mergedInto))
            return { ...b, disposition: undefined, mergedInto: undefined };
          if (!rerun.has(b.id)) return b;
          const run = freshRun(b.run.goal, b.run);
          run.status = 'paused';
          return { ...b, run, queued: false, independent: undefined, startedAt: now, updatedAt: now };
        });
        const chair = seats[0];
        const director = record(
          {
            ...d,
            provider: chair.provider,
            model: chair.model,
            phase: 'paused',
            resumePhase: c.members.length ? 'running' : 'planning',
            round: 0,
            message: undefined,
            recommendation: undefined,
          },
          {
            actor: 'user',
            kind: 'control',
            ids: [...rerun],
            title: changed.length ? '重新绑定 ' + changed.join('、') : '复核模型已变化',
            reason: '原票面已失效。继续后将重新评估变更席位的未锁定分支。',
          },
        );
        // Old pending private questions must not reach a newly assigned endpoint.
        commit(
          {
            ...p,
            branches,
            director,
            council: {
              ...c,
              seats,
              ...(replacement ? { pool: replacement } : {}),
              agenda: [],
              speaking: undefined,
              ballot: undefined,
              stage: c.members.length ? 'research' : 'design',
            },
          },
          true,
        );
      },
      pause: (id) => control('pause', id),
      resume: (id) => control('resume', id),
      stop: (id) => control('stop', id),
      retry: (id) => modify(id),
      revise: (id, patch) => modify(id, patch),
      intervene(cmd) {
        const p = currentProject();
        if (!p.director) throw Error('请在模型决策模式下使用分支管理。');
        if (p.director.phase === 'stopped') throw Error('已停止本轮，请重新开始研究。');
        if (cmd.kind === 'focus' && containsCredential(cmd.text)) throw Error('请从研究方向中移除密钥。');
        const next = intervene(p, cmd, make);
        commit(cmd.kind === 'lock' ? next : invalidateTurns(next));
      },
      review(statement, reviewer, reason) {
        commit(requestReview(currentProject(), statement, reviewer, reason));
      },
      post(text, member, replyTo) {
        const p = currentProject();
        const updated = addQuestion(p, text, member, replyTo);
        if (!p.council!.members.length && planner) {
          // Let planning finish before delivering a queued user question.
          set({ project: { ...updated, updatedAt: stamp() } });
          return;
        }
        if (updated.director?.phase === 'complete')
          updated.director = { ...updated.director, message: undefined };
        commit(updated);
      },
      forkWith(id, memberId) {
        const p = currentProject();
        const member = roles(p, memberId);
        if (!member || !p.director || p.director.phase === 'stopped') throw Error('未找到可继续研究的成员。');
        const next = intervene(p, { kind: 'fork', id, strategy: basis(member) }, make);
        const child = next.branches.at(-1)!;
        child.author = memberId;
        child.name = member.strategy;
        next.director!.history.at(-1)!.reason =
          '由' + member.role + '使用「' + member.strategy + '」独立复核新路径，已锁定。';
        commit(invalidateTurns(next));
      },
      retryDecision() {
        const p = currentProject(),
          d = p.director;
        if (d?.phase !== 'error') throw Error('没有待重试的模型决策。');
        // The candidate set is valid. Retry only interrupted member selections.
        const branches = p.council?.seats
          ? p.branches.map((b) => {
              if (!active(b) || !b.author || b.run.status !== 'error' || b.run.stage !== 'rank') return b;
              const logs = { ...b.run.logs };
              delete logs.rank;
              return {
                ...b,
                queued: false,
                updatedAt: stamp(),
                run: { ...b.run, logs, status: 'running' as const, error: undefined },
              };
            })
          : p.branches;
        commit({
          ...p,
          branches,
          director: { ...d, phase: d.resumePhase ?? 'running', resumePhase: undefined, message: undefined },
        });
      },
      restore(snapshot) {
        const restored = validatedStudy(snapshot);
        if (restored.council && restored.director?.phase === 'complete' && pendingTurn(restored)) {
          restored.council.agenda = [];
          restored.director.message = '刷新中断了上次追问，如需继续请重新提问。';
        }
        commit(restored, true);
      },
    };
  });
}
export const useParallel = createParallelEngine();
