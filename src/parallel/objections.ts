import { containsCredential } from './seat-ref';
import { eligible } from './decisions';
import { record } from './governance';
import type { Statement, Turn } from './council-types';
import type { ParallelProject } from './types';

/** Requests hold the original statement, not a position in a moving feed. */
export function reviewSubject(p: ParallelProject, turn?: Turn) {
  if (turn?.phase !== 'verify' || !turn.replyTo) return;
  return p.council?.messages.find((m) => m.id === turn.replyTo && m.phase === 'user' && m.reviewOf);
}
export function currentClaim(p: ParallelProject, statement: Statement) {
  return (
    !!statement.branch &&
    p.branches.some((b) => b.id === statement.branch && eligible(b) && b.run.revision === statement.revision)
  );
}
export function reviewable(p: ParallelProject, statement: Statement) {
  const c = p.council;
  return !!(
    c &&
    p.director &&
    !['stopped', 'error'].includes(p.director.phase) &&
    statement.phase !== 'user' &&
    statement.fact &&
    currentClaim(p, statement) &&
    c.members.some((m) => m.id !== statement.speaker) &&
    !c.agenda.some((t) => reviewSubject(p, t)?.reviewOf === statement.id)
  );
}

export function requestReview(
  p: ParallelProject,
  id: string,
  reviewer: string,
  reason: string,
): ParallelProject {
  const c = p.council,
    d = p.director;
  const original = c?.messages.find((m) => m.id === id);
  if (!d || !c || !original || !reviewable(p, original))
    throw Error('这条发言已有待办，或原分支已变化。请重新选择当前版本。');
  const member = c.members.find((m) => m.id === reviewer);
  if (!member || reviewer === original.speaker) throw Error('请选择原发言人以外的成员复核。');
  if (c.agenda.length >= 20 || c.messages.length + c.agenda.length >= 148)
    throw Error('本轮讨论接近容量上限，请先导出报告。');
  const text = reason.replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim();
  if (containsCredential(text)) throw Error('请从复核说明中移除密钥。');
  if (!text || text.length > 240) throw Error('请用 1 至 240 字说明需要核对的问题。');
  const ticket: Statement = {
    id: crypto.randomUUID(),
    at: new Date().toISOString(),
    speaker: 'user',
    phase: 'user',
    cycle: c.cycle,
    text,
    replyTo: original.id,
    reviewOf: original.id,
    target: reviewer,
    branch: original.branch,
    revision: original.revision,
    metric: original.metric,
  };
  const agenda = c.agenda.slice();
  const index = agenda.findIndex((t) => t.phase !== 'respond' && !reviewSubject(p, t));
  agenda.splice(index < 0 ? agenda.length : index, 0, {
    phase: 'verify',
    speaker: reviewer,
    replyTo: ticket.id,
  });
  const finished = d.phase === 'complete';
  const director = record(
    { ...d, recommendation: undefined, phase: finished ? 'reviewing' : d.phase, message: undefined },
    {
      actor: 'user',
      kind: 'control',
      ids: [original.branch!],
      title: '指定复核 ' + original.branch + ' · R' + original.revision,
      reason:
        '由' +
        member.role +
        '重新检索并比对草稿。' +
        (finished ? '暂时撤下上一条建议，完成后重新评审。' : ''),
    },
  );
  return {
    ...p,
    director,
    council: {
      ...c,
      speaking: undefined,
      stage: finished ? 'decision' : c.stage,
      agenda,
      ballot: undefined,
      ...(c.pool
        ? { pool: { ...c.pool, pending: undefined, phase: 'active' as const, reviews: [], failures: [] } }
        : {}),
      messages: [...c.messages, ticket],
    },
  };
}

export function reviewThreads(p: ParallelProject) {
  const c = p.council;
  if (!c) return [];
  const byId = new Map(c.messages.map((x) => [x.id, x]));
  const receipts = new Map(
    c.messages.filter((x) => x.phase === 'verify' && x.reviewOf).map((x) => [x.replyTo, x]),
  );
  const decisions = c.messages.filter((m) => m.phase === 'decide' && m.branch);
  const position = new Map(c.messages.map((line, i) => [line.id, i]));
  return c.messages
    .filter((m) => m.phase === 'user' && m.reviewOf)
    .map((request) => {
      const receipt = receipts.get(request.id);
      const waiting = c.agenda.find((t) => t.phase === 'verify' && t.replyTo === request.id);
      const running = !!waiting && waiting === c.agenda[0] && c.speaking === waiting.speaker;
      const current = currentClaim(p, request);
      const status:
        | NonNullable<Statement['verification']>
        | 'queued'
        | 'paused'
        | 'running'
        | 'error'
        | 'cancelled' =
        receipt?.verification ??
        (!current || !waiting || p.director?.phase === 'stopped'
          ? 'cancelled'
          : running
            ? 'running'
            : p.director?.phase === 'error'
              ? 'error'
              : p.director?.phase === 'paused'
                ? 'paused'
                : 'queued');
      const before = decisions.filter((m) => position.get(m.id)! < position.get(request.id)!).at(-1);
      const after = receipt && decisions.find((m) => position.get(m.id)! > position.get(receipt.id)!);
      return {
        request,
        original: byId.get(request.reviewOf!),
        receipt,
        current,
        status,
        before,
        after,
      } as const;
    })
    .reverse();
}
