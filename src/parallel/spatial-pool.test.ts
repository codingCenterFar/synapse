import { describe, it, expect } from 'vitest';
import { poolLayout, assignmentPaths } from './spatial-pool';
import { ballotView } from './spatial-ballot';
import { conferenceLayout } from './spatial-layout';
import type { PoolState, PoolReview } from './pool-types';
import type { Council } from './council-types';

const branches = Array.from('ABCDEFGH', (id) => ({
  id,
  sample: true,
  run: { revision: 2, status: 'complete' as const, stage: 'report' as const },
}));
const entries = Array.from({ length: 8 }, (_, i) => ({
  id: 'P' + (i + 1),
  model: 'model-' + (i + 1),
  provider: 'compatible' as const,
  enabled: true,
  binding: 'opaque-' + i,
  deployment: 'service-' + i,
  skills: [],
}));
const invite = { id: 'P5', cycle: 3, cause: 'gap' as const, reason: '独立复核' };
const checked: PoolReview = {
  ...invite,
  branch: 'B',
  revision: 2,
  fact: '文献',
  text: '依据',
  model: 'model-5',
  verification: 'gap',
};
const pool: PoolState = {
  entries,
  core: ['P1', 'P4'],
  chair: 'P1',
  pinned: ['P6'],
  excluded: ['P7'],
  waiting: ['P8'],
  failures: [],
  auto: true,
  reviews: [],
  phase: 'checking',
  pending: invite,
  reasons: [],
  events: [],
};
const layout = conferenceLayout(900, 520, branches, 2, 0, true, true);
const complete: PoolState = {
  ...pool,
  pending: undefined,
  waiting: [],
  phase: 'complete',
  reviews: [checked],
};

describe('model pool projection', () => {
  it('moves only actual assignments from the matching model into its role', () => {
    const before = poolLayout(
      layout,
      { ...pool, core: [], phase: 'designing', pending: undefined },
      branches,
      3,
    );
    const next = poolLayout(layout, { ...pool, core: ['P4', 'P1'] }, branches, 3);
    const links = assignmentPaths(before, next);
    expect(links.map((l) => l.id)).toEqual(['P4', 'P1']);
    expect(links[0].points[0].x).toEqual(before.nodes[3].iconX);
    expect(links[0].points[3].x).toEqual(layout.table.seats[0].x);
    expect(assignmentPaths(next, next)).toEqual([]);
    expect(assignmentPaths(undefined, next)).toEqual([]);
  });
  it('keeps model identifiers stable and flags waiting, retained, excluded and current guests', () => {
    const slots = poolLayout(
      layout,
      { ...pool, entries: entries.map((e) => ({ ...e, enabled: e.id !== 'P3' })) },
      branches,
      3,
    );
    expect(slots.nodes.map((m) => [m.id, m.state])).toEqual([
      ['P2', 'ready'],
      ['P5', 'checking'],
      ['P6', 'pinned'],
      ['P7', 'excluded'],
      ['P8', 'waiting'],
    ]);
    expect(slots.reviewer?.id).toBe('P5');
    expect(slots.handoff).toBeUndefined();
    expect(poolLayout(layout, pool, branches, 3, 'paused').reviewer?.state).toBe('paused');
    expect(poolLayout(layout, pool, branches, 3, 'error').reviewer?.state).toBe('failed');
    expect(poolLayout(layout, pool, branches, 2).reviewer).toBeUndefined();
  });
  it('only connects an actual published receipt to its live destination', () => {
    const stage = poolLayout(layout, complete, branches, 3);
    expect(stage.returned).toMatchObject({ id: 'P5', state: 'ready' });
    expect(stage.handoff?.[0]).toEqual(stage.arrival[3]);
    expect(stage.handoff?.[3].x).toEqual(layout.cards[1].x);
    expect(poolLayout(layout, { ...complete, pinned: ['P5'] }, branches, 3).returned?.state).toBe('pinned');
    for (const patch of [{ cycle: 1 }, { revision: 1 }, { model: 'old' }, { id: 'P1' }, { branch: 'X' }]) {
      const invalid = poolLayout(layout, { ...complete, reviews: [{ ...checked, ...patch }] }, branches, 3);
      expect(invalid.handoff).toBeUndefined();
      expect(invalid.reviews).toHaveLength(0);
    }
  });
  it('never promotes a preliminary winner and treats independent dissent as a split without fabricating a core vote', () => {
    const seats = pool.core.map((id, i) => ({ ...entries.find((e) => e.id === id)!, slot: 'R' + (i + 1) }));
    const members = seats.map(
      ({ slot: id }) =>
        ({
          id,
          role: id,
          brief: '',
          strategy: '',
          primary: 'score',
          secondary: 'steps',
          weight: 57,
        }) as const,
    );
    const votes = seats.map(({ slot: speaker, model }) => ({
      speaker,
      model,
      branch: 'A',
      revision: 2,
      text: '建议',
      fact: '记录',
    }));
    const council: Council = {
      seats,
      pool,
      members,
      stage: 'complete',
      agenda: [],
      messages: [],
      cycle: 3,
      ballot: { phase: 'unanimous', votes, winner: 'A' },
    };
    expect(ballotView(council, branches)?.winner).toBeUndefined();
    const dissent = ballotView({ ...council, pool: complete, ballot: { phase: 'split', votes } }, branches)!;
    expect(dissent.phase).toEqual('split');
    expect(dissent.counts.get('B')).toBeUndefined();
    expect(dissent.detail).toContain('P5 → B');
    expect(
      ballotView({ ...council, pool: complete, cycle: 4, ballot: { phase: 'split', votes } }, branches)
        ?.phase,
    ).toBeUndefined();
  });
  it.each([
    [300, 430],
    [390, 475],
    [570, 470],
    [890, 515],
    [1270, 650],
  ])('leaves room for the title, molecule, cards and orbit at %i px', (w, h) => {
    const l = conferenceLayout(w, h, branches, 2, 0, true, true);
    const { head, nodes } = poolLayout(l, pool, branches, 3);
    const right = nodes.at(-1)!;
    expect(head.x).toBeGreaterThanOrEqual(l.compact ? 5 : 149);
    expect(right.x + right.width * 0.5).toBeLessThan(w - (l.compact ? 5 : 149));
    expect(Math.max(...nodes.map((m) => m.y + 14.5))).toBeLessThan(
      Math.min(l.cards[0].y, l.center.y - l.diameter * 0.54),
    );
    expect(l.diameter).toBeGreaterThan(32);
  });
});
