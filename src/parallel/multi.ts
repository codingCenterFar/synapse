import { containsCredential } from './seat-ref';
import type { Ballot, SeatRef, Vote, Member } from './council-types';
import type { ParallelBranch, ParallelProject } from './types';
import { facts, justify, rated, contested } from './decisions';
import { record } from './governance';
import type { Consult, CouncilQuery } from './study-model';
import { formula } from './council-policy';
import { withheldOpinion } from './council-checkpoint';
import { crossCheck, redact, transcript } from './council';

export function seatFor(p: ParallelProject, id: string) {
  const seats = p.council?.seats;
  if (!seats) return;
  const seat = seats.find((s) => s.slot === id);
  if (!seat) throw Error('缺少 ' + id + ' 对应的模型连接，请核对成员模型。');
  return { ...seat, seat };
}

export function actorChoice(payload: unknown, query: CouncilQuery) {
  const { choice, text, withheld } =
    (payload as { choice?: unknown; text?: unknown; withheld?: unknown }) ?? {};
  if (
    typeof choice !== 'string' ||
    !query.choices.some((c) => c.id === choice) ||
    typeof text !== 'string' ||
    !text.trim() ||
    text.length > 160 ||
    /[\p{Cc}\p{Cf}]/u.test(text) ||
    (withheld !== undefined && typeof withheld !== 'boolean')
  )
    throw Error('成员未提交可核对的候选，已暂停。');
  return { choice, text: withheld ? withheldOpinion : text.trim(), ...(withheld ? { withheld: true } : {}) };
}
export async function memberRequest(
  p: ParallelProject,
  member: Member,
  query: CouncilQuery,
  consult: Consult,
  signal: AbortSignal,
) {
  const expected = seatFor(p, member.id)!;
  try {
    const result = await consult(query, signal, expected);
    signal.throwIfAborted();
    if (result.provider !== expected.provider || result.model !== expected.model)
      throw Error('响应模型与绑定不符。');
    return { ...actorChoice(result.payload, query), model: expected.model };
  } catch (e) {
    signal.throwIfAborted();
    throw Error(
      member.id +
        ' · ' +
        member.role +
        '：' +
        (e instanceof Error ? e.message : '连接异常，请核查成员设置。'),
    );
  }
}
export const choicesFor = (p: ParallelProject) => p.branches.filter((b) => rated(b) && !contested(p, b));
export function ballotQuery(p: ParallelProject, m: Member): CouncilQuery {
  const c = p.council!;
  // No other votes or prior adjudications are included. These facts and the
  // public discussion snapshot are fixed before the first ballot is opened.
  const publicTurns = transcript(
    {
      ...p,
      council: { ...c, messages: c.messages.filter((s) => s.cycle === c.cycle && s.phase !== 'decide') },
    },
    6,
    true,
  );
  const summary = [
    '身份 ' + m.role + '，职责 ' + m.brief + '。策略 ' + m.strategy + '，' + formula(m),
    '目标 ' + p.goal.target.name + '。独立评审本轮可用候选，按用户目标权衡证据与限制。仅供评审。',
    ...choicesFor(p).map(
      (b) =>
        facts(b) +
        (b.locked ? '，人工锁定' : '') +
        (c.messages.some(
          (s) => s.branch === b.id && s.revision === b.run.revision && s.verification === 'gap',
        )
          ? '，存在证据缺口'
          : ''),
    ),
    '已公开的讨论',
    publicTurns,
  ]
    .join('\n')
    .slice(0, 2800);
  return {
    phase: 'ballot',
    question: redact(p.director?.instruction ?? p.goal.text, p).slice(0, 1800),
    summary,
    choices: choicesFor(p).map((b) => ({ id: 'Pick' + b.id, label: facts(b).slice(0, 160) })),
  };
}

export function finalize(p: ParallelProject, ballot: Ballot): ParallelProject {
  const c = p.council!,
    d = p.director!;
  const resolved = ballot.phase === 'ruled' || ballot.phase === 'unanimous';
  const winner = choicesFor(p).find((b) => b.id === ballot.winner);
  if (resolved && !winner) throw Error('待裁决分支已过期或存在证据冲突。');
  const ruled = ballot.phase === 'ruled';
  const title = !resolved
    ? '分歧待裁决'
    : (ruled ? '研究者裁决 ' : '全员建议 ') + winner!.id + ' · R' + winner!.run.revision;
  const tally = ballot.votes.map((v) => v.speaker + ' → ' + v.branch + ' R' + v.revision).join('，');
  const reason = ruled
    ? tally + '。' + ballot.reason
    : tally + (resolved ? '。成员选择一致，仍需核对来源。' : '。成员选择不同，暂不推荐。');
  const director = record(
    {
      ...d,
      phase: 'complete',
      recommendation: winner ? justify(p, winner) : undefined,
      resumePhase: undefined,
      message: undefined,
    },
    {
      kind: resolved ? 'recommend' : 'control',
      actor: ruled ? 'user' : resolved ? 'model' : 'system',
      title,
      reason,
      choice: resolved ? 'Pick' + winner!.id : 'Split',
      ids: winner ? [winner.id] : [...new Set(ballot.votes.map((v) => v.branch))],
    },
  );
  return {
    ...p,
    director,
    council: {
      ...c,
      ...(c.pool ? { pool: { ...c.pool, phase: 'complete' as const } } : {}),
      agenda: [],
      stage: 'complete',
      speaking: undefined,
      ballot,
    },
  };
}
export function rule(p: ParallelProject, expected: Ballot, id: string, reason: string) {
  const c = p.council;
  if (
    !c ||
    p.director?.phase !== 'complete' ||
    c.pool?.pending ||
    !c.ballot ||
    c.ballot !== expected ||
    expected.phase !== 'split' ||
    c.agenda.length
  )
    throw Error('讨论仍在进行或票面已变化，请查看最新结果。');
  if (
    !c.seats ||
    expected.votes.length !== c.members.length ||
    !expected.votes.every((v) =>
      choicesFor(p).some((b) => b.id === v.branch && b.run.revision === v.revision),
    )
  )
    throw Error('投票与当前版本不一致，请重新评审。');
  const text = reason.trim().replace(/[\p{Cc}\p{Cf}]/gu, ' ');
  if (containsCredential(text)) throw Error('请从裁决理由中移除密钥。');
  if (!text || text.length > 240) throw Error('请填写 1 到 240 字的裁决理由。');
  return finalize(p, { ...expected, phase: 'ruled', winner: id, reason: text });
}

// Atomic publication: failed or interrupted rounds reveal no partial tally.
// Only local Qwen calls serialize. Different intranet seats vote concurrently.
export async function collectBallots(
  p: ParallelProject,
  consult: Consult,
  signal: AbortSignal,
): Promise<Ballot> {
  const members = p.council!.members,
    eligible = choicesFor(p);
  if (!eligible.length) throw Error('暂无可供表决的分支。');
  const group = new AbortController();
  const cancel = () => group.abort();
  signal.throwIfAborted();
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const vote = async (m: Member): Promise<Vote> => {
      const { choice, model, text, withheld } = await memberRequest(
        p,
        m,
        ballotQuery(p, m),
        consult,
        group.signal,
      );
      const b = eligible.find((b) => 'Pick' + b.id === choice)!;
      return { speaker: m.id, branch: b.id, revision: b.run.revision, model, text, withheld, fact: facts(b) };
    };
    let local = Promise.resolve();
    const votes = await Promise.all(
      members.map((m) => {
        if (seatFor(p, m.id)!.provider !== 'local') return vote(m);
        const reply = local.then(() => vote(m));
        local = reply.then(
          () => {},
          () => {},
        );
        return reply;
      }),
    );
    signal.throwIfAborted();
    const winners = [...new Set(votes.map((v) => v.branch))];
    for (const id of winners) {
      const b = eligible.find((b) => b.id === id)!;
      if (
        !p.council!.messages.some(
          (m) => m.phase === 'verify' && m.branch === id && m.revision === b.run.revision,
        )
      ) {
        const result = await crossCheck(b, signal);
        signal.throwIfAborted();
        if (result.verification === 'conflict') throw Error(result.fact);
      }
    }
    const unanimous = winners.length === 1;
    return {
      votes,
      phase: unanimous ? 'unanimous' : 'split',
      winner: unanimous ? winners[0] : undefined,
    };
  } finally {
    cancel();
    signal.removeEventListener('abort', cancel);
  }
}
