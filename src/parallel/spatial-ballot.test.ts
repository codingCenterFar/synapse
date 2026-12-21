import { describe, expect, it } from 'vitest';
import { ballotView, ballotPaths } from './spatial-ballot';
import { conferenceLayout } from './spatial-layout';
import type { Council, Vote } from './council-types';

const members = ['R1', 'R2', 'R3'].map(
  (id) =>
    ({
      id,
      role: '策略分析',
      brief: '',
      strategy: '',
      primary: 'score',
      secondary: 'steps',
      weight: 67,
    }) as const,
);
const seats = members.map((m, i) => ({
  slot: m.id,
  model: 'test-' + i,
  provider: 'compatible' as const,
  binding: String(i).repeat(32),
}));
const rows = ['A', 'B', 'C'].map((id, i) => ({
  id,
  author: members[i].id,
  sample: true,
  run: { status: 'complete' as const, stage: 'report' as const, revision: 1 },
}));
const votes: Vote[] = seats
  .map(({ slot, model }, i) => ({
    speaker: slot,
    model,
    branch: i === 1 ? 'A' : 'B',
    revision: 1,
    text: '',
    fact: '',
    withheld: i === 1,
  }))
  .reverse();
const team: Council = {
  members,
  seats: [...seats].reverse(),
  ballot: { phase: 'split', votes },
  cycle: 1,
  agenda: [],
  stage: 'complete',
  messages: [],
};

describe('multi-model vote projection', () => {
  it('keeps ordinary conversations unchanged and marks only active independent assessments', () => {
    expect(ballotView({ ...team, seats: undefined }, rows)).toBeUndefined();
    const reviewing = rows.map((b) => ({
      ...b,
      run: { ...b.run, stage: 'rank' as const, status: 'running' as const },
    }));
    const evaluating = { ...team, ballot: undefined, assessing: ['R2'] };
    expect(ballotView(evaluating, reviewing, 'paused')!.paths).toEqual([]);
    expect(
      ballotView(
        evaluating,
        reviewing.map((b) => ({ ...b, queued: true })),
      )!.paths,
    ).toEqual([]);
    const state = ballotView(evaluating, reviewing)!;
    expect(state.paths).toEqual([{ actor: 1, to: 1 }]);
    expect(state.seats[1]).toMatchObject({ model: 'test-1', assessing: true });
  });
  it('never exposes choices in a live round, even if a malformed payload contains votes', () => {
    const view = ballotView({ ...team, ballot: { phase: 'voting', votes } }, rows)!;
    expect(view.counts.size).toBe(0);
    expect(ballotView({ ...team, ballot: { phase: 'voting', votes } }, rows, 'error')!.paths).toEqual([]);
    expect(view.paths.map((p) => p.to)).toEqual([-1, -1, -1]);
    expect(view.seats.every((s) => !s.branch)).toBe(true);
  });
  it('suppresses partial, stale or misattributed results', () => {
    const incomplete = ballotView({ ...team, ballot: { phase: 'split', votes: votes.slice(1) } }, rows)!;
    expect(incomplete.paths).toEqual([]);
    for (const patch of [{ model: 'swapped' }, { revision: 2 }, { speaker: 'R2' }, { branch: 'missing' }]) {
      const changed = [{ ...votes[0], ...patch }, ...votes.slice(1)];
      expect(ballotView({ ...team, ballot: { phase: 'split', votes: changed } }, rows)!.counts.size).toBe(0);
    }
    expect(
      ballotView(team, [{ ...rows[0], disposition: 'retired' }, ...rows.slice(1)])!.phase,
    ).toBeUndefined();
  });
  it.each([
    [300, 430],
    [920, 550],
  ])('routes split votes to their own branch then converges on a ruling at %i px', (w, h) => {
    const layout = conferenceLayout(w, h, rows, members.length, 0, true);
    const split = ballotView(team, rows)!;
    const ruled = ballotView({ ...team, ballot: { phase: 'ruled', votes, winner: 'A' } }, rows)!;
    expect(split.counts.get('A')).toEqual(['R2']);
    expect(split.counts.get('B')).toEqual(['R1', 'R3']);
    expect(ruled.counts).toEqual(split.counts);
    expect(ruled.seats).toEqual(split.seats);
    const links = ballotPaths(layout, split),
      settled = ballotPaths(layout, ruled);
    expect(links.map((p) => p.points[0].x)).toEqual(layout.table.seats.map((p) => p.x));
    expect(links.map((p) => p.points[3].x)).toEqual([
      layout.cards[1].x,
      layout.cards[0].x + layout.cards[0].w,
      layout.cards[1].x,
    ]);
    expect(settled.every((p) => p.points[3].x === layout.cards[0].x + layout.cards[0].w)).toBe(true);
    expect(new Set(settled.map((p) => p.points[3].y)).size).toBe(3);
    expect(Math.max(...layout.table.seats.map((s) => s.y + s.size / 2 + 42))).toBeLessThan(
      layout.compact ? layout.cards[0].y : h - layout.table.footer,
    );
  });
});
