import {
  strategies,
  type ParallelProject,
  type ParallelBranch,
  type DecisionRecord,
  type Director,
  type Strategy,
  type Revision,
} from './types';
import { active, canMerge, contested, eligible, MAX_ROUNDS, mutable, justify } from './decisions';
import type { Option } from './decisions';
import { decision, type Run } from '../assistant/mission/engine';
import type { Preference } from '../assistant/mission/analysis';
import type { ModelIdentity } from './study-model';

export const rankingFor = (s: Strategy): Preference => (s === 'evidence' || s === 'diverse' ? 'score' : s);
export type Intervention =
  | { kind: 'lock'; id: string; locked: boolean }
  | { kind: 'fork'; id: string; strategy: Strategy }
  | { kind: 'merge'; id: string; into: string }
  | { kind: 'retire' | 'revive'; id: string }
  | { kind: 'focus'; text: string }
  | { kind: 'conclude' };
type Factory = (p: ParallelProject, strategy: Strategy, parent?: ParallelBranch) => ParallelBranch;
export function record(d: Director, entry: Omit<DecisionRecord, 'at'>) {
  return { ...d, history: [...d.history, { ...entry, at: new Date().toISOString() }].slice(-80) };
}
export function unlink(branches: ParallelBranch[], id: string) {
  return branches.map((b) =>
    b.mergedInto === id ? { ...b, mergedInto: undefined, disposition: undefined } : b,
  );
}
export function updateForWork(p: ParallelProject): Director {
  const d = p.director!;
  const paused = d.phase === 'paused';
  return {
    ...d,
    phase: paused ? ('paused' as const) : ('running' as const),
    resumePhase: paused ? ('running' as const) : undefined,
    message: undefined,
    recommendation: undefined,
  };
}
export function newChild(p: ParallelProject, id: string, strategy: Strategy, make: Factory, user: boolean) {
  const parent = p.branches.find((b) => b.id === id);
  if (!parent || !active(parent)) throw Error('请选择仍在研究中的来源分支。');
  if (!Object.hasOwn(strategies, strategy)) throw Error('未知策略。');
  if (p.branches.length >= p.director!.budget) throw Error('本轮已用完分支名额，可修改现有分支。');
  const child = make(p, strategy, parent);
  if (user) child.locked = true;
  if (p.director?.phase === 'paused') child.run.status = 'paused';
  return child;
}

function disposition(p: ParallelProject, id: string, into?: string) {
  const branch = p.branches.find((b) => b.id === id);
  if (!branch || !active(branch) || branch.locked || branch.run.status === 'paused')
    throw Error('请先解除锁定或继续该分支。');
  if (p.branches.filter(active).length < 2) throw Error('至少保留一个研究方向。');
  if (into) {
    const to = p.branches.find((b) => b.id === into);
    if (to && contested(p, to)) throw Error('该分支复核存在冲突，不能作为合并目标。');
    if (!to || !canMerge(branch, to)) throw Error('仅可合并已完成且反应结构一致的两条分支。');
  }
  return unlink(p.branches, id).map((b) =>
    b.id !== id
      ? b
      : {
          ...b,
          queued: false,
          mergedInto: into,
          disposition: into ? ('merged' as const) : ('retired' as const),
          run: b.run.status === 'running' ? { ...b.run, status: 'stopped' as const } : b.run,
        },
  );
}

export function intervene(p: ParallelProject, cmd: Intervention, make: Factory): ParallelProject {
  const d = p.director!;
  let director = updateForWork(p);
  let branches = p.branches;
  let title = '',
    reason = '',
    ids: string[] = [];
  let kind: DecisionRecord['kind'] = 'control';
  if (cmd.kind === 'focus') {
    if (!cmd.text.trim() || cmd.text.length > 500) throw Error('请提交 1 到 500 字的研究偏好。');
    director.instruction = cmd.text.trim();
    director.round = 0;
    title = '更新研究方向';
    reason = '后续模型决策优先考虑新的目标偏好，原分子和已有硬性限制保持不变。';
    if (!branches.length) {
      if (d.phase === 'paused') director.resumePhase = 'planning';
      else director.phase = 'planning';
    }
  } else if (cmd.kind === 'conclude') {
    if (
      !branches.some(eligible) ||
      branches.some((b) => active(b) && ['running', 'paused'].includes(b.run.status))
    )
      throw Error('请先完成分支，或停止不再需要的任务。');
    director = { ...director, phase: 'recommending', resumePhase: undefined };
    title = '请求立即推荐';
    reason = '停止自动扩展，以当前完成的证据为准。';
  } else {
    const b = p.branches.find((b) => b.id === cmd.id);
    if (!b) throw Error('未找到分支。');
    ids = [b.id];
    kind = cmd.kind;
    if (cmd.kind === 'lock') {
      if (!active(b)) throw Error('当前分支已退出比较。');
      branches = branches.map((x) => (x === b ? { ...x, locked: cmd.locked } : x));
      title = (cmd.locked ? '锁定 ' : '解除锁定 ') + b.id;
      reason = '锁定后模型不能改选、合并或淘汰这个分支。';
      if (d.phase === 'complete' || d.phase === 'stopped') director = d;
    } else if (cmd.kind === 'revive') {
      if (!b.disposition) throw Error('当前分支没有合并或淘汰记录。');
      const run = b.run.status === 'stopped' ? { ...b.run, status: 'paused' as const } : b.run;
      branches = branches.map((x) =>
        x === b ? { ...x, run, disposition: undefined, mergedInto: undefined, locked: true } : x,
      );
      title = '恢复 ' + b.id;
      reason = '恢复原版本并锁定，保留已有证据。';
    } else if (cmd.kind === 'fork') {
      const child = newChild(p, b.id, cmd.strategy, make, true);
      branches = [...branches, child];
      ids.push(child.id);
      title = b.id + ' 衍生 ' + child.id;
      reason = '继承 R' + b.run.revision + ' 的限制，改按' + child.name + '独立推理。新分支已锁定。';
    } else {
      const into = cmd.kind === 'merge' ? cmd.into : undefined;
      branches = disposition(p, b.id, into);
      if (into) ids.push(into);
      title = into ? b.id + ' 合并至 ' + into : '淘汰 ' + b.id;
      reason = '原始路线和依据保留，可随时恢复。';
    }
  }
  return { ...p, branches, director: record(director, { title, reason, ids, actor: 'user', kind }) };
}

export function applyChoice(
  p: ParallelProject,
  option: Option,
  model: ModelIdentity,
  make: Factory,
  rerank: (b: ParallelBranch, patch: Revision) => Run,
): ParallelProject {
  const { action: a, label } = option;
  let branches = p.branches;
  const d = p.director!;
  let director: Director = {
    ...d,
    model: model.model,
    provider: model.provider,
    phase: 'running',
    message: undefined,
    resumePhase: undefined,
    recommendation: undefined,
  };
  let ids: string[] = [],
    title = '',
    reason = label;
  if (a.kind === 'plan') {
    branches = [];
    for (const strategy of a.strategies) branches.push(make({ ...p, branches }, strategy));
    ids = branches.map((b) => b.id);
    title = '规划 ' + ids.length + ' 个研究方向';
  } else if (a.kind === 'recommend') {
    const b = branches.find((b) => b.id === a.from && eligible(b));
    if (!b) throw Error('候选版本已过期。');
    ids = [b.id];
    director.phase = 'complete';
    director.recommendation = justify(p, b);
    title = '建议优先评审 ' + b.id + ' · R' + b.run.revision;
    reason = director.recommendation.reason;
  } else if (a.kind === 'finish') {
    director.phase = 'recommending';
    title = '结束探索';
    reason = '模型选择汇总现有研究结果，不再增加推理请求。';
  } else {
    if (d.round >= MAX_ROUNDS) throw Error('已达到自动调整上限。');
    director.round++;
    const branch = branches.find((b) => b.id === a.from);
    if (!branch) throw Error('分支已失效。');
    ids = [a.from];
    if (a.kind === 'fork') {
      const child = newChild(p, a.from, a.strategy, make, false);
      branches = [...branches, child];
      ids.push(child.id);
      title = a.from + ' 衍生 ' + child.id + ' · ' + child.name;
    } else {
      if (!mutable(branch)) throw Error('用户已接管该分支。');
      if (a.kind === 'adjust') {
        const next = rerank(branch, { preferred: a.index });
        next.preferred = undefined;
        next.agentPick = a.index;
        next.selectionNote = label + '。';
        decision(next);
        title = '调整 ' + a.from + ' · R' + next.revision;
        branches = unlink(branches, branch.id).map((b) =>
          b.id === branch.id
            ? { ...b, run: next, startedAt: new Date().toISOString(), updatedAt: new Date().toISOString() }
            : b,
        );
      } else {
        const into = a.kind === 'merge' ? a.into : undefined;
        if (into) ids.push(into);
        branches = disposition(p, a.from, into);
        title = into ? a.from + ' 合并至 ' + into : '淘汰 ' + a.from;
      }
    }
  }
  return {
    ...p,
    branches,
    director: record(director, { choice: option.id, title, reason, kind: a.kind, ids, actor: 'model' }),
  };
}
