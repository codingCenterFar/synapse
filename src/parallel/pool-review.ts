import { fit, focusFit, skillReason, profileLabel, measured } from './ability-routing';
import type { Ballot } from './council-types';
import type { PoolState, PoolEntry, PoolInvite, PoolReview } from './pool-types';
import { poolSkills } from './pool-types';
import type { ParallelProject } from './types';
import type { Consult, CouncilQuery } from './study-model';
import { events, interests, poolLabel, seatForId } from './pool-registry';
import { crossCheck, redact, transcript } from './council';
import { choicesFor, actorChoice, finalize } from './multi';
import { facts } from './decisions';
import { coverage } from './metrics';
import { record } from './governance';

export type PoolControl =
  | { kind: 'auto'; value: boolean }
  | { kind: 'invite' | 'pin' | 'release' | 'exclude' | 'allow'; id: string };
export function resetGuests(pool: PoolState): PoolState {
  return {
    ...pool,
    phase: pool.core.length ? 'active' : pool.phase,
    pending: undefined,
    reviews: [],
    failures: [],
  };
}
export function availableGuests(pool: PoolState) {
  return pool.entries.filter((e) => e.enabled && !pool.core.includes(e.id) && !pool.excluded.includes(e.id));
}
export function activeCount(pool: PoolState) {
  return new Set([...pool.core, ...pool.pinned, ...(pool.pending ? [pool.pending.id] : [])]).size;
}
function withPool(p: ParallelProject, pool: PoolState): ParallelProject {
  return { ...p, council: { ...p.council!, pool } };
}
function nextInvite(p: ParallelProject, automatic: boolean): PoolInvite | undefined {
  const { pool: state, ballot, cycle, messages } = p.council!,
    pool = state!;
  const ready = availableGuests(pool).filter(
    (e) => !pool.reviews.some((r) => r.id === e.id) && !pool.failures.includes(e.id),
  );
  const requested = [...pool.waiting, ...pool.pinned].find((id) => ready.some((e) => e.id === id));
  if (requested)
    return {
      id: requested,
      cycle,
      cause: 'user',
      reason: pool.pinned.includes(requested) ? '常驻成员按本轮记录复核' : '研究者指定独立复核',
    };
  if (!automatic || !pool.auto || !ready.length || pool.reviews.length || pool.failures.length || !ballot)
    return;
  const gap = choicesFor(p).some((b) => {
    const c = coverage(b.run);
    return (
      c.offline ||
      c.exact < c.total ||
      messages.some((m) => m.branch === b.id && m.revision === b.run.revision && m.verification === 'gap')
    );
  });
  const split = ballot.phase === 'split';
  if (!gap && !split) return;
  const goals = interests(p.director?.instruction || p.goal.text);
  const useScores = ready.some(measured);
  function rank(e: PoolEntry) {
    if (useScores)
      return fit(e, 'review') * 8 + (gap ? fit(e, 'literature') * 5 : 0) + focusFit(e, goals) * 2;
    return (
      (e.skills.includes('review') ? 8 : 0) +
      (gap && e.skills.includes('literature') ? 5 : 0) +
      goals.filter((k) => e.skills.includes(k)).length * 2 -
      e.skills.length * 0.1
    );
  }
  const best = ready.sort((a, b) => rank(b) - rank(a))[0];
  const specialty = best.skills.filter(
    (k) => k === 'review' || (gap && k === 'literature') || goals.includes(k),
  );
  return {
    id: best.id,
    cycle,
    cause: split ? 'split' : 'gap',
    reason:
      (split ? '主研选择不同' : '发现证据缺口') +
      ' · ' +
      (useScores
        ? skillReason(best, 'review')
        : specialty.length
          ? '匹配' + specialty.map((k) => poolSkills[k]).join('、')
          : '邀请未参与主研的模型'),
  };
}
function schedule(p: ParallelProject, automatic: boolean): ParallelProject {
  const c = p.council!,
    pool = c.pool!,
    ballot = c.ballot!;
  const disputed =
    new Set([...ballot.votes.map((v) => v.branch), ...pool.reviews.map((v) => v.branch)]).size > 1;
  const resolved: Ballot = disputed
    ? { phase: 'split', votes: ballot.votes }
    : { phase: 'unanimous', votes: ballot.votes, winner: ballot.votes[0].branch };
  const invite = nextInvite(p, automatic);
  if (invite) {
    const next: PoolState = {
      ...pool,
      pending: invite,
      phase: 'checking',
      waiting: pool.waiting.filter((k) => k !== invite.id),
      events: events(pool, invite.id + ' 加入复核 · ' + invite.reason),
    };
    return {
      ...p,
      director: record(
        {
          ...p.director!,
          phase: 'reviewing',
          message: undefined,
          resumePhase: undefined,
          recommendation: undefined,
        },
        {
          actor: invite.cause === 'user' ? 'user' : 'system',
          kind: 'control',
          title: '邀请 ' + invite.id + ' 独立复核',
          reason: invite.reason,
          ids: [],
        },
      ),
      council: { ...c, stage: 'complete', ballot: resolved, speaking: undefined, pool: next },
    };
  }
  const noGuest = automatic && pool.auto && disputed && !pool.reviews.length && !availableGuests(pool).length;
  const done = withPool(p, {
    ...pool,
    phase: 'complete',
    pending: undefined,
    waiting: [],
    events: noGuest ? events(pool, '没有可用的独立复核模型 · 请人工裁决') : pool.events,
  });
  return finalize(done, resolved);
}
export function afterBallots(input: ParallelProject, ballot: Ballot) {
  const c = input.council!;
  if (!c.pool) return finalize(input, ballot);
  return schedule(
    { ...input, council: { ...c, pool: resetGuests(c.pool), agenda: [], speaking: undefined, ballot } },
    true,
  );
}
// A reviewer sees the same record as the core, without the tally or other
// votes. Its evidence is checked against the original branch before publication.
export async function independentReview(p: ParallelProject, consult: Consult, signal: AbortSignal) {
  const c = p.council!,
    pool = c.pool!,
    invite = pool.pending!,
    seat = seatForId(pool, invite.id);
  const entry = pool.entries.find((e) => e.id === invite.id)!;
  const eligible = choicesFor(p);
  const query: CouncilQuery = {
    phase: 'ballot',
    question: redact(p.director?.instruction || p.goal.text, p).slice(0, 1800),
    summary: [
      '独立复核 · ' + profileLabel(entry),
      '未参与主研，请先核对各项证据，独立提出值得优先核查的方向和局限。',
      ...eligible.map(facts),
      '本轮公开论据',
      transcript(
        { ...p, council: { ...c, messages: c.messages.filter((m) => m.cycle === c.cycle) } },
        8,
        true,
      ),
    ]
      .join('\n')
      .slice(0, 2800),
    choices: eligible.map((b) => ({ id: 'Pick' + b.id, label: facts(b).slice(0, 160) })),
  };
  try {
    const result = await consult(query, signal, { ...seat, seat });
    signal.throwIfAborted();
    if (result.provider !== seat.provider || result.model !== seat.model) throw Error('绑定已改变。');
    const { choice, text, withheld } = actorChoice(result.payload, query);
    const branch = eligible.find((b) => 'Pick' + b.id === choice)!;
    const check = await crossCheck(branch, signal);
    signal.throwIfAborted();
    const receipt: PoolReview = {
      ...invite,
      ...check,
      ...(withheld ? { withheld: true } : {}),
      branch: branch.id,
      revision: branch.run.revision,
      model: entry.model,
      text,
    };
    return (p: ParallelProject): ParallelProject => {
      const c = p.council!,
        pool = c.pool!;
      const retained = pool.pinned.includes(invite.id);
      const note =
        invite.id +
        ' 复核 ' +
        branch.id +
        ' · ' +
        (check.verification === 'conflict'
          ? '记录冲突'
          : check.verification === 'gap'
            ? '存在缺口'
            : '来源一致') +
        ' · ' +
        (retained ? '继续留组' : '返回待命');
      const changed: PoolState = {
        ...pool,
        pending: undefined,
        phase: 'active',
        events: events(pool, note),
        reviews: [...pool.reviews, receipt],
      };
      const director = record(p.director!, {
        actor: 'system',
        kind: 'control',
        title: note,
        reason: check.fact,
        ids: [branch.id],
      });
      if (check.verification === 'conflict')
        return {
          ...p,
          council: {
            ...c,
            pool: { ...changed, phase: 'complete' as const },
            ballot: undefined,
            stage: 'complete' as const,
          },
          director: {
            ...director,
            phase: 'complete' as const,
            recommendation: undefined,
            message: check.fact + ' 已撤回表决，请复查该分支。',
          },
        };
      return schedule(withPool({ ...p, director }, changed), false);
    };
  } catch (e) {
    signal.throwIfAborted();
    throw Error(
      invite.id +
        ' 复核中断。' +
        (e instanceof Error ? e.message : '请检查连接。') +
        ' 可重试或在「研究团队」中撤回邀请。',
    );
  }
}
export function managePool(p: ParallelProject, cmd: PoolControl): ParallelProject {
  const c = p.council,
    d = p.director;
  if (!c?.pool || !d || d.phase === 'stopped' || !c.members.length) throw Error('请等待主研分工完成。');
  let pool = { ...c.pool };
  if (cmd.kind === 'auto') {
    pool = { ...pool, auto: cmd.value, events: events(pool, cmd.value ? '开启自动邀请' : '暂停自动邀请') };
  } else {
    const id = cmd.id,
      entry = pool.entries.find((e) => e.id === id && e.enabled);
    if (!entry || pool.core.includes(id)) throw Error('请选择待命模型。');
    const remove = (a: string[]) => a.filter((k) => k !== id);
    if (cmd.kind === 'exclude' || cmd.kind === 'release' || cmd.kind === 'allow') {
      const cancelled = pool.pending?.id === id && cmd.kind !== 'allow';
      pool = {
        ...pool,
        pinned: remove(pool.pinned),
        excluded: cmd.kind === 'exclude' ? [...remove(pool.excluded), id] : remove(pool.excluded),
        waiting: remove(pool.waiting),
        pending: cancelled ? undefined : pool.pending,
        events: events(
          pool,
          id +
            (cmd.kind === 'exclude'
              ? ' 本轮停用'
              : cmd.kind === 'allow'
                ? ' 恢复待命'
                : ' 已撤回邀请并返回待命'),
        ),
      };
      if (cancelled) {
        const next = schedule(withPool(p, pool), false);
        return d.phase === 'paused' && next.council?.pool?.pending
          ? { ...next, director: { ...next.director!, phase: 'paused', resumePhase: 'reviewing' } }
          : next;
      }
    } else {
      if (pool.excluded.includes(id)) throw Error('该模型已暂停，请先恢复待命。');
      if (cmd.kind === 'pin') pool.pinned = [...remove(pool.pinned), id];
      if (pool.pending?.id !== id && !pool.reviews.some((r) => r.id === id) && c.ballot?.phase !== 'ruled')
        pool.waiting = [...remove(pool.waiting), id];
      pool.events = events(pool, id + (cmd.kind === 'pin' ? ' 成为常驻复核成员' : ' 已列入独立复核队列'));
    }
  }
  const updated = withPool(p, pool);
  if (
    d.phase === 'complete' &&
    !pool.pending &&
    c.ballot &&
    ['split', 'unanimous'].includes(c.ballot.phase) &&
    pool.waiting.length
  ) {
    if (c.agenda.length) throw Error('正在处理追问，收到回应后可邀请。');
    return schedule(updated, false);
  }
  return updated;
}
