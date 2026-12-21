import type { ParallelProject, ParallelBranch, Strategy, Revision } from './types';
import type { Council, Turn } from './council-types';
import type { Run } from '../assistant/mission/engine';
import type { Consult, SelectAction, ModelIdentity } from './study-model';
import { discuss, councilReview, setupCouncil, designQuery, crossCheck, turnsFor, speech } from './council';
import { rated, active, MAX_ROUNDS, contested } from './decisions';
import { currentClaim, reviewSubject } from './objections';
import { applyChoice, record } from './governance';

import { chairSeat, decideTeam, matchTeam, skillSummary } from './pool-plan';
import { afterBallots, independentReview, resetGuests } from './pool-review';
import { seatFor, collectBallots } from './multi';
interface Tools {
  select: SelectAction;
  consult: Consult;
  make: (p: ParallelProject, strategy: Strategy, parent?: ParallelBranch) => ParallelBranch;
  revise: (b: ParallelBranch, patch: Revision) => Run;
}
export const pendingTurn = (p: ParallelProject) => p.council?.agenda[0]?.phase === 'respond';
export function invalidateTurns(p: ParallelProject) {
  const c = p.council;
  if (!c) return p;
  return {
    ...p,
    council: {
      ...c,
      speaking: undefined,
      ballot: undefined,
      ...(c.pool ? { pool: resetGuests(c.pool) } : {}),
      stage: !c.members.length ? ('design' as const) : ('research' as const),
      agenda: c.agenda.filter((t) => {
        const request = reviewSubject(p, t);
        return t.phase === 'respond' || (!!request && currentClaim(p, request));
      }),
    },
  };
}
// Decide on the next turn only at a stable checkpoint. A question can jump
// the queue while a route or index request is still working.
export function nextCouncil(p: ParallelProject): ParallelProject | undefined {
  const d = p.director!,
    c = p.council!;
  if (!c.members.length)
    return { ...p, director: { ...d, phase: 'planning' }, council: { ...c, stage: 'design' } };
  if (pendingTurn(p)) return { ...p, council: { ...c, speaking: c.agenda[0].speaker } };
  if (c.pool?.pending)
    return { ...p, director: { ...d, phase: 'reviewing' }, council: { ...c, speaking: undefined } };
  if (
    d.phase === 'complete' ||
    p.branches.some((b) => active(b) && ['paused', 'running'].includes(b.run.status))
  )
    return;
  const failed =
    c.seats &&
    p.branches.find((b) => active(b) && b.author && b.run.status === 'error' && b.run.stage === 'rank');
  if (failed)
    return {
      ...p,
      director: {
        ...d,
        phase: 'error',
        resumePhase: 'running',
        recommendation: undefined,
        message: failed.id + ' · ' + failed.run.error + ' 请重试本次决策，或重新配置成员模型。',
      },
      council: { ...c, ballot: undefined, speaking: undefined },
    };
  // A requested recheck may be the only way to resolve an outstanding
  // conflict. Run it before eligibility checks or a scheduled final vote.
  const review = reviewSubject(p, c.agenda[0]);
  if (review && c.messages.length < 160) {
    return {
      ...p,
      director: { ...d, phase: 'reviewing', recommendation: undefined },
      council: {
        ...c,
        stage: d.phase === 'recommending' ? 'decision' : c.stage,
        speaking: c.agenda[0].speaker,
      },
    };
  }
  if (!p.branches.some((b) => rated(b) && !contested(p, b)))
    return {
      ...p,
      director: {
        ...d,
        phase: 'complete',
        message: '当前没有可推荐的分支。请检查推理、实验草稿与交叉核对结果。',
      },
      council: { ...c, speaking: undefined, stage: 'complete', agenda: [] },
    };
  if (c.cycle >= 160 || c.messages.length >= 160)
    return {
      ...p,
      director: { ...d, phase: 'complete', message: '本轮讨论已到达容量上限，请导出报告。' },
      council: { ...c, stage: 'complete', agenda: [], speaking: undefined },
    };
  let current = c.stage === 'research' && d.phase !== 'recommending' ? discuss(c, p) : c;
  const end =
    d.phase === 'recommending' ||
    current.stage === 'decision' ||
    (!current.agenda.length && d.round >= MAX_ROUNDS);
  if (end)
    current = {
      ...current,
      stage: 'decision',
      ...(c.seats ? { ballot: { phase: 'voting' as const, votes: [] } } : {}),
      agenda: [
        { phase: 'decide', speaker: current.members[(current.cycle + 1) % current.members.length].id },
      ],
    };
  else if (!current.agenda.length) current = { ...current, stage: 'review' };
  return {
    ...p,
    director: { ...d, phase: end ? 'recommending' : 'reviewing' },
    council: { ...current, speaking: end && c.seats ? undefined : current.agenda[0]?.speaker },
  };
}
function verifyIdentity(expected: ModelIdentity | undefined, actual: ModelIdentity) {
  if (expected && (expected.provider !== actual.provider || expected.model !== actual.model))
    throw Error('模型来源已改变，请恢复原模型后继续。');
}
export type Transition = (live: ParallelProject) => ParallelProject;
export async function performCouncil(
  p: ParallelProject,
  signal: AbortSignal,
  tools: Tools,
): Promise<Transition> {
  const c = p.council!,
    d = p.director!;
  const expected =
    seatFor(p, 'R1') ?? (d.model && d.provider ? { provider: d.provider, model: d.model } : undefined);
  if (!c.members.length) {
    if (c.pool?.phase === 'forming') return decideTeam(p, tools.select, signal);
    const lead = c.pool ? chairSeat(c.pool) : expected;
    const query = designQuery(p);
    if (c.pool) {
      query.seatCount = c.pool.size;
      query.summary +=
        '\n主研名额 ' +
        c.pool.size +
        '，请优先匹配以下可用专长。首位角色由主持模型承担。\n' +
        skillSummary(c.pool);
    }
    const model = await tools.consult(query, signal, lead);
    verifyIdentity(lead, model);
    const pool = c.pool;
    const updated = setupCouncil(
      p,
      model.payload,
      model,
      tools.make,
      pool ? (members) => matchTeam(pool, members, d.instruction || p.goal.text) : undefined,
    );
    return (live) => ({
      ...updated,
      council: { ...updated.council!, messages: live.council!.messages, agenda: live.council!.agenda },
    });
  }
  const turn: Turn | undefined = c.agenda[0];
  if (c.pool?.pending && turn?.phase !== 'respond') {
    return independentReview(p, tools.consult, signal);
  }
  if (!turn) {
    const { query, options, children } = councilReview(p);
    const model = await tools.select(query, signal, expected);
    verifyIdentity(expected, model);
    const option = options.find((o) => o.id === model.choice);
    if (!option) throw Error('本轮模型选择已过期，请重试复盘。');
    const updated = applyChoice(p, option, model, tools.make, tools.revise);
    const member = children.get(option.id);
    if (member) {
      const child = updated.branches.at(-1)!;
      child.author = member.id;
      child.name = member.strategy;
      const record = updated.director!.history.at(-1)!;
      record.title = child.parentId + ' 衍生 ' + child.id + ' · ' + member.strategy;
    }
    return () => ({
      ...updated,
      council: {
        ...c,
        speaking: undefined,
        stage:
          option.action.kind === 'finish'
            ? 'decision'
            : ['merge', 'retire'].includes(option.action.kind)
              ? 'review'
              : 'research',
      },
    });
  }
  if (turn.phase === 'decide' && c.seats) {
    const completed = await collectBallots(p, tools.consult, signal);
    return (live) => afterBallots(live, completed);
  }
  const requested = reviewSubject(p, turn);
  if (requested && (!currentClaim(p, requested) || requested.target !== turn.speaker))
    throw Error('复核对象已失效。');
  const challenge =
    requested ??
    (turn.phase === 'verify'
      ? c.messages
          .slice()
          .reverse()
          .find((m) => m.phase === 'challenge' && m.cycle === c.cycle)
      : undefined);
  const branch =
    challenge && p.branches.find((b) => b.id === challenge.branch && challenge.revision === b.run.revision);
  let check = branch
    ? await crossCheck(branch, signal, undefined, challenge?.metric, requested?.text)
    : undefined;
  if (
    check &&
    branch &&
    contested(p, branch) &&
    check.verification === 'gap' &&
    !check.fact.includes('步来源一致')
  ) {
    check = { verification: 'conflict', fact: check.fact + '此前的来源冲突仍未解除。' };
  }
  signal.throwIfAborted();
  const context = turnsFor(p, turn, check);
  if (!context.menu.length) throw Error('未能找到可供本轮引用的有效结果。');
  const reviewer = seatFor(p, turn.speaker) ?? expected;
  const model = await tools.consult(context.query, signal, reviewer);
  verifyIdentity(reviewer, model);
  const message = speech(p, turn, model.payload, context, check);
  if (turn.phase === 'decide') {
    const winner = p.branches.find((b) => b.id === message.branch)!;
    if (
      !c.messages.some(
        (m) => m.phase === 'verify' && m.branch === winner.id && m.revision === winner.run.revision,
      )
    ) {
      const verified = await crossCheck(winner, signal);
      signal.throwIfAborted();
      if (verified.verification === 'conflict') throw Error(verified.fact);
      message.fact += '。' + verified.fact;
    }
  }
  // In-flight branch updates are not overwritten by a response about an
  // earlier stage. The message retains the exact edition it cited.
  return (live) => {
    const council: Council = {
      ...c,
      speaking: undefined,
      agenda: c.agenda.slice(1),
      messages: [...c.messages, message],
    };
    if (turn.phase === 'decide') {
      const id = message.branch!;
      const updated = applyChoice(
        p,
        { id: 'Pick' + id, label: message.fact!, action: { kind: 'recommend', from: id } },
        model,
        tools.make,
        tools.revise,
      );
      return { ...updated, council: { ...council, stage: 'complete' } };
    }
    if (requested && check && branch) {
      const status = { conflict: '记录冲突', gap: '证据缺口', match: '来源一致' }[check.verification];
      const director = record(live.director!, {
        actor: 'system',
        kind: 'control',
        ids: [branch.id],
        title: branch.id + ' · R' + branch.run.revision + ' 复核完成 · ' + status,
        reason: check.fact,
      });
      return { ...live, council, director };
    }
    return { ...live, council };
  };
}
