import { validReceipts } from './spatial-pool';
import type { Ballot, Council } from './council-types';
import type { ConferenceLayout } from './spatial-council';
import type { DirectorPhase, ParallelBranch } from './types';

type Subject = Pick<ParallelBranch, 'id' | 'author' | 'disposition' | 'queued'> & {
  run: Pick<ParallelBranch['run'], 'revision' | 'status' | 'stage'>;
};
type PublicSeat = {
  id: string;
  model: string;
  assessing: boolean;
  branch?: string;
};
type Point = { x: number; y: number };

export interface BallotView {
  seats: PublicSeat[];
  phase?: Ballot['phase'] | 'assessing';
  winner?: string;
  counts: Map<string, string[]>;
  paths: { actor: number; to: number }[];
  label: string;
  detail: string;
}

/** A ballot is one atomic publication. Never display a partial result,
 * borrow a member's old model, or draw votes pointing at a newer version. */
export function ballotView(c: Council, branches: Subject[], phase?: DirectorPhase): BallotView | undefined {
  if (!c.seats?.length || !c.members.length) return;
  const seats = c.members.map(({ id }) => {
    const slot = c.seats!.find((s) => s.slot === id);
    return { id, model: slot?.model || '', assessing: false };
  });
  const empty: BallotView = { seats, paths: [], counts: new Map(), label: '', detail: '' };
  const ballot = c.ballot;
  const paused = phase === 'paused' || phase === 'stopped' || phase === 'error';
  if (paused && (!ballot || ballot.phase === 'voting')) return empty;
  if (!ballot) {
    const paths = seats.flatMap((m, actor) => {
      if (!c.assessing?.includes(m.id)) return [];
      const to = branches.findIndex(
        (b) =>
          !b.queued &&
          !b.disposition &&
          b.author === m.id &&
          b.run.status === 'running' &&
          b.run.stage === 'rank',
      );
      m.assessing = to >= 0;
      return m.assessing ? [{ actor, to }] : [];
    });
    if (!paths.length) return empty;
    return { ...empty, phase: 'assessing', paths, label: '独立推理中', detail: '各成员分别评估自己的候选' };
  }
  if (ballot.phase === 'voting') {
    return {
      ...empty,
      phase: 'voting',
      label: '独立投票中',
      detail: '所有成员提交后再公开选择',
      paths: seats.map((_, actor) => ({ actor, to: -1 })),
    };
  }
  if (ballot.votes.length !== seats.length) return empty;
  const counts = new Map<string, string[]>();
  const published: PublicSeat[] = [];
  const paths: BallotView['paths'] = [];
  for (const [actor, seat] of seats.entries()) {
    const vote = ballot.votes.find((v) => v.speaker === seat.id);
    if (!vote || !seat.model || vote.model !== seat.model) return empty;
    const index = branches.findIndex(
      (b) =>
        b.id === vote.branch &&
        !b.disposition &&
        b.run.status === 'complete' &&
        b.run.revision === vote.revision,
    );
    if (index < 0) return empty;
    counts.set(vote.branch, [...(counts.get(vote.branch) ?? []), seat.id]);
    published.push({ ...seat, branch: vote.branch });
    paths.push({ actor, to: index });
  }
  const split = ballot.phase === 'split';
  const ruled = ballot.phase === 'ruled';
  const receipts = c.pool ? validReceipts(c.pool, branches, c.cycle) : [];
  const disputed = new Set([...counts.keys(), ...receipts.map((r) => r.branch)]).size > 1;
  if (split && (!disputed || ballot.winner)) return empty;
  if (ballot.phase === 'unanimous' && (counts.size !== 1 || !ballot.winner || !counts.has(ballot.winner)))
    return empty;
  if (ruled && !branches.some((b) => b.id === ballot.winner && !b.disposition && b.run.status === 'complete'))
    return empty;
  const tally = branches
    .flatMap((b) => (counts.has(b.id) ? [b.id + ' ' + counts.get(b.id)!.length + ' 票'] : []))
    .join(' · ');
  return {
    seats: published,
    counts,
    paths,
    phase: ballot.phase,
    winner: c.pool?.phase === 'checking' ? undefined : ballot.winner,
    label:
      c.pool?.phase === 'checking'
        ? '独立复核中'
        : split
          ? '意见分歧'
          : (ruled ? '人工裁决 ' : '一致推荐 ') + ballot.winner,
    detail:
      (ruled ? '原投票 · ' : '') +
      tally +
      (receipts.length ? ' · 复核 ' + receipts.map((r) => r.id + ' → ' + r.branch).join('，') : ''),
  };
}

export interface BallotPath {
  actor: number;
  points: [Point, Point, Point, Point];
}

/** Coordinates share the molecule's orthographic projection. Split votes
 * end on different cards. After a ruling just the light paths converge,
 * while the original voter markers and tally remain unchanged. */
export function ballotPaths(l: ConferenceLayout, view: BallotView): BallotPath[] {
  const winner = view.phase === 'ruled' ? l.wires.findIndex((w) => w.id === view.winner) : -1;
  const paths = view.paths.map((p) => ({ ...p, to: winner >= 0 ? winner : p.to }));
  return paths.flatMap(({ actor, to }) => {
    const seat = l.table.seats[actor];
    if (!seat) return [];
    const card = l.cards[to];
    const direction = seat.x < l.deck.x ? -1 : 1;
    const start = { x: seat.x, y: seat.y - seat.size * 0.21 };
    if (!card) {
      const end = {
        x: l.deck.x + ((actor + 0.5) / l.table.seats.length - 0.5) * l.diameter * 0.87,
        y: l.deck.y + l.diameter * 0.035,
      };
      return [
        {
          actor,
          points: [
            start,
            { x: seat.x + direction * seat.size * 0.27, y: start.y - 42 },
            { x: end.x, y: end.y + 42 },
            end,
          ],
        },
      ];
    }
    const ranked = paths.filter((p) => p.to === to);
    const f = (ranked.findIndex((p) => p.actor === actor) + 0.5) / ranked.length - 0.5;
    const side = card.side;
    // Narrow screens use paired columns below the members. Keep links in
    // the central channel, behind the DOM, then turn into the actual card.
    const end = { x: side < 0 ? card.x + card.w : card.x, y: card.y + card.h * (0.5 + f * 0.72) };
    const dx = end.x - start.x;
    if (l.compact) {
      const channel = l.width * 0.5 + (actor - (view.seats.length - 1) * 0.5) * 3;
      return [
        {
          actor,
          points: [
            start,
            { x: channel, y: start.y - 29 - actor * 3 },
            { x: channel + (channel - end.x) * 0.36, y: end.y - 28 },
            end,
          ],
        },
      ];
    }
    const bend = Math.max(24, Math.min(155, Math.abs(dx) * 0.39));
    const spread = (actor - (view.seats.length - 1) * 0.5) * 9;
    const a = { x: start.x + dx * 0.14, y: start.y - bend + spread };
    const b = { x: end.x - side * Math.min(l.diameter * 0.6, 90), y: end.y + spread };
    return [{ actor, points: [start, a, b, end] }];
  });
}
