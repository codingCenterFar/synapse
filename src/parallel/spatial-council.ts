import type { Council, Statement } from './council-types';
import type { DirectorPhase, ParallelBranch } from './types';
import type { Layout } from './spatial-layout';

export interface Seat {
  x: number;
  y: number;
  size: number;
  width: number;
}
export interface Table {
  seats: Seat[];
  join: { x: number; y: number };
  footer: number;
}
export interface ConferenceLayout extends Layout {
  table: Table;
}
const verbs = {
  propose: '提案',
  challenge: '质疑',
  verify: '复核',
  respond: '回应',
  decide: '建议',
  user: '参与讨论',
};
export const outcomes = { match: '来源一致', gap: '证据缺口', conflict: '记录冲突' };
const pending = {
  design: '正在组建研究团队',
  research: '正在对照分支数据',
  discussion: '等待发言',
  review: '正在复核建议',
  decision: '正在权衡依据',
  complete: '讨论结束',
};
export const actorColors = ['#9473ff', '#ff9848', '#18d5bd', '#4d9bff', '#ed6eae'];

// Connect only the data referenced by the live turn. Missing speakers, an old
// revision or an unrelated message must never be drawn as verified evidence.
type Subject = Pick<ParallelBranch, 'id' | 'author' | 'disposition'> & {
  run: Pick<ParallelBranch['run'], 'revision' | 'status'>;
};
export function conferenceActivity(
  council: Council,
  branches: Subject[],
  selected?: string,
  view: { reviewMode?: boolean; phase?: DirectorPhase } = {},
) {
  const { members, messages } = council;
  const byId = new Map(messages.map((m) => [m.id, m]));
  const latestByRole = new Map<string, Statement>();
  const checks = new Map<string, Statement>();
  let reviewReceipt: Statement | undefined;
  function liveBranch(m?: Statement) {
    return m?.branch
      ? branches.findIndex(
          (b) =>
            b.id === m.branch &&
            b.run.revision === m.revision &&
            b.run.status === 'complete' &&
            !b.disposition,
        )
      : -1;
  }
  for (const row of messages) {
    latestByRole.set(row.speaker, row);
    if (row.verification && liveBranch(row) >= 0) {
      if (row.cycle === council.cycle || row.reviewOf) checks.set(row.speaker, row);
      if (row.reviewOf) reviewReceipt = row;
    }
  }
  const selectedIndex = members.findIndex((m) => m.id === selected);
  const activeTurn = council.speaking
    ? council.agenda.find((t) => t.speaker === council.speaking)
    : undefined;
  const activeTicket = activeTurn?.replyTo ? byId.get(activeTurn.replyTo) : undefined;
  const pendingReviews = new Map<string, Statement>();
  for (const job of council.agenda) {
    const q = job.replyTo && byId.get(job.replyTo);
    if (
      view.phase !== 'stopped' &&
      job.phase === 'verify' &&
      q &&
      q.phase === 'user' &&
      q.reviewOf &&
      q.target === job.speaker &&
      liveBranch(q) >= 0 &&
      !pendingReviews.has(job.speaker)
    )
      pendingReviews.set(job.speaker, q);
  }
  // A completed review can launch a recommendation in the same frame.
  // When reading the review log, pin the receipt rather than that new vote.
  const reading = !!view.reviewMode && (pendingReviews.size > 0 || !!reviewReceipt);
  const pinned = reading && !(activeTurn?.phase === 'verify' && activeTicket?.reviewOf);
  const speaking = pinned ? undefined : council.speaking;
  const turn = pinned ? undefined : activeTurn;
  const incoming = turn ? activeTicket : undefined;
  const last = messages.at(-1);
  // While waiting for the scheduler an assignment belongs to the reviewer,
  // even if a different role was selected when the dialog was opened.
  const queued = !speaking ? pendingReviews.values().next().value : undefined;
  const latest = reading ? reviewReceipt : selectedIndex >= 0 ? latestByRole.get(selected!) : last;
  const message = speaking ? undefined : (queued ?? latest);
  const ticket =
    incoming?.phase === 'user' && incoming.reviewOf && turn?.phase === 'verify' ? incoming : queued;
  const received = message?.phase === 'verify' && message.reviewOf ? message : undefined;
  const ref = ticket ?? received;
  const original = ref?.reviewOf ? byId.get(ref.reviewOf) : undefined;
  const assigned = ticket?.target ?? received?.speaker;
  const validReview = !!(
    original?.branch &&
    original.fact &&
    ref?.branch === original.branch &&
    ref.revision === original.revision &&
    (!ticket || !speaking || ticket.target === speaking) &&
    original.speaker !== 'user' &&
    assigned !== original.speaker &&
    members.some((m) => m.id === assigned) &&
    members.some((m) => m.id === original.speaker) &&
    liveBranch(original) >= 0
  );
  const review = validReview
    ? ticket
      ? speaking
        ? 'running'
        : 'queued'
      : received?.verification
    : undefined;
  const actor = speaking ?? (review ? assigned : message?.speaker) ?? selected;
  const source = actor === 'user' ? 4 : members.findIndex((m) => m.id === actor);
  // Resolve pending replies the same way as turnsFor, before the generated
  // statement gives us its explicit replyTo and branch number.
  const previous =
    turn?.phase === 'verify'
      ? 'challenge'
      : turn?.phase === 'challenge'
        ? 'propose'
        : turn?.phase === 'decide'
          ? 'verify'
          : undefined;
  const addressed = turn?.replyTo ?? message?.replyTo;
  // Challenges rotate through the roster. The final proposal is not always
  // the specific one being challenged by the active member.
  const challenged =
    turn?.phase === 'challenge' && source >= 0
      ? members[(source + members.length - 1) % members.length]
      : undefined;
  const previousProposal = challenged
    ? messages.find((m) => m.phase === 'propose' && m.cycle === council.cycle && m.speaker === challenged.id)
    : undefined;
  const reply =
    (addressed ? byId.get(addressed) : previousProposal) ??
    (previous
      ? messages
          .slice()
          .reverse()
          .find((m) => m.phase === previous && m.cycle === council.cycle && m.speaker !== actor)
      : undefined);
  const target = review ? original?.speaker : (message?.target ?? reply?.speaker);
  const peer = target === 'user' ? 4 : members.findIndex((m) => m.id === target);
  const topic = review
    ? original
    : message?.branch
      ? message
      : reply?.branch
        ? reply
        : reply?.replyTo
          ? messages.find((m) => m.id === reply.replyTo)
          : undefined;
  const referenced =
    (ref || message?.reviewOf) && !review
      ? -1
      : topic?.branch
        ? branches.findIndex(
            (b) =>
              b.id === topic.branch && (topic.revision === undefined || topic.revision === b.run.revision),
          )
        : actor && (!message || message.phase === 'propose') && (!turn || turn.phase === 'propose')
          ? branches.findIndex((b) => b.author === actor && !b.disposition && b.run.status !== 'stopped')
          : -1;
  const phase = review ? 'verify' : (turn?.phase ?? message?.phase);
  const waitingLabel =
    view.phase === 'paused' ? '复核已暂停' : view.phase === 'error' ? '复核待重试' : '待复核';
  const verb =
    review === 'queued'
      ? waitingLabel
      : review === 'running'
        ? '复核中'
        : phase
          ? verbs[phase]
          : speaking
            ? '发言'
            : actor
              ? '负责研究'
              : pending[council.stage];
  const name = (role: string | undefined) =>
    role === 'user' ? '你' : members.find((m) => m.id === role)?.role;
  const speaker = name(actor);
  const listener = actor !== target ? name(target) : undefined;
  const desc =
    review && original
      ? original.branch + ' 第 ' + original.revision + ' 版 · ' + listener + ' → ' + speaker + ' ' + verb
      : speaker
        ? [
            speaker,
            verb,
            listener && phase !== 'user' ? '→ ' + listener : '',
            topic?.branch
              ? '· ' +
                topic.branch +
                (topic.revision ? ' R' + topic.revision : '') +
                (referenced < 0 ? '（原版本）' : '')
              : referenced >= 0
                ? '· ' + branches[referenced].id
                : '',
          ]
            .filter(Boolean)
            .join(' ')
        : pending[council.stage];

  const shortDesc = review
    ? [
        topic?.branch,
        review === 'queued' ? waitingLabel : review === 'running' ? '复核中' : undefined,
        target + ' → ' + actor,
      ]
        .filter(Boolean)
        .join(' · ')
    : undefined;
  const text =
    review && original
      ? (received?.fact?.replace(/^[A-H] · R\d+ · /, '') ??
        '原发言 · ' + (original.withheld ? original.fact : original.text))
      : speaking && reply
        ? '回应「' + (reply.withheld ? reply.fact : reply.text) + '」'
        : message?.withheld
          ? message.fact
          : message?.text;
  return {
    actor,
    review,
    original: review ? original : undefined,
    pendingReviews,
    shortDesc,
    // During a live turn only its published reference can be checked. The
    // unfinished turn itself is never sent as a claim.
    statement: speaking
      ? !ticket && reply?.phase !== 'user'
        ? reply
        : undefined
      : message?.phase !== 'user'
        ? message
        : undefined,
    source,
    peer: source !== peer ? peer : -1,
    selectedIndex,
    branch: referenced,
    phase,
    verb,
    desc,
    checks,
    text,
    verification: liveBranch(message) >= 0 && referenced >= 0 ? message?.verification : undefined,
    speaking: !!speaking,
    cycle: council.cycle,
    stamp: [message?.id, speaking, phase, turn?.replyTo, review].join(':'),
  } as const;
}
export type ConferenceActivity = ReturnType<typeof conferenceActivity>;

type Point = { x: number; y: number };
export interface Signal {
  slot: 0 | 1 | 2;
  points: [Point, Point, Point, Point];
}
// Keep the communication arcs identical when the browser switches to 2D.
// The slot differentiates peer replies, references and general statements.
export function signalPaths(layout: ConferenceLayout, activity: ConferenceActivity): Signal[] {
  const { table, wires, deck, compact } = layout;
  const { source, peer, branch } = activity;
  const origin = source === 4 ? table.join : table.seats[source];
  if (!origin) return [];
  const paths: Signal[] = [];
  function link(slot: Signal['slot'], dest: Point) {
    const dx = dest.x - origin.x,
      dy = dest.y - origin.y;
    const bend = slot === 2 ? 26 : Math.min(compact ? 49 : 145, Math.abs(dx) * 0.28 + 32);
    const first = { x: origin.x + dx * 0.26, y: origin.y + dy * 0.26 - bend };
    const second = { x: origin.x + dx * 0.74, y: origin.y + dy * 0.74 - bend };
    if (slot === 1 && dy < 0) {
      first.x += dx * 0.4;
      first.y = origin.y - 22;
      second.x = dest.x;
      second.y = origin.y + dy * 0.5;
    }
    if (compact && dy > 0 && slot !== 2) {
      first.y = origin.y - 16;
      second.y = origin.y + 10;
      first.x = origin.x + dx * 0.75;
      second.x = dest.x;
    }
    paths.push({ slot, points: [origin, first, second, dest] });
  }
  const target = peer === 4 ? table.join : table.seats[peer];
  if (target) link(0, target);
  // The third filament follows the researcher's request. Send it towards
  // the reviewer until the receipt is ready, then return it to the user.
  if (activity.review && target) {
    link(2, table.join);
    if (activity.review === 'running' || activity.review === 'queued')
      paths[paths.length - 1].points.reverse();
  }
  if (wires[branch]) link(1, wires[branch].points[3]);
  else if (!target) link(2, deck);
  return paths;
}
