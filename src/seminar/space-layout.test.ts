import { describe, it, expect } from 'vitest';
import { seminarSnapshot, projectSnapshot, layoutTree, neutral, transition } from './space-layout';
import type { Seminar, Round, Proposal } from './types';

function createRound(number: number, size = 3): Round {
  const team = Array.from({ length: size }, (_, i) => ({
    id: 'S' + (i + 1),
    model: 'Test ' + i,
    skills: ['review'],
  }));
  const passages = Array.from({ length: 8 }, (_, i) => ({
    id: 'P' + i,
    sourceId: 'sample',
    text: 'Sample material ' + i,
    offset: i,
  }));
  const proposals = team.map(
    ({ id }, i): Proposal => ({
      id: 'R' + number + '-' + id,
      agent: id,
      title: '光学材料',
      hypothesis: '验证光学性能',
      test: '需要观测',
      smiles: 'CCO',
      parent: 'CO',
      rationale: '示例',
      citations: [{ passageId: 'P' + i, quote: 'Sample material' }],
      observationIds: [],
    }),
  );
  return {
    number,
    team,
    passages,
    proposals,
    at: 1000 * number,
    observations: [],
    revisions: proposals.map((p) => ({ ...p, smiles: 'CCCO', title: '修订' })),
    challenges: [
      {
        agent: team[1].id,
        proposalId: proposals[0].id,
        verdict: 'revise',
        text: '核对原文',
        citations: [{ passageId: 'P4', quote: 'Sample material' }],
      },
    ],
    votes: team.map((m) => ({ agent: m.id, proposalId: proposals[0].id, reason: '依据', citations: [] })),
    chosen: proposals[0].id,
  };
}
function make(count = 3): Seminar {
  return {
    id: 'study',
    rev: 1,
    goal: '核查材料',
    phase: 'waiting',
    title: 'test',
    limit: 12,
    intervalMinutes: 10,
    at: 10,
    createdAt: 1,
    sources: [{ id: 'sample', title: '材料', kind: 'paper', reference: 'record', keywords: [], smiles: [] }],
    programIds: [],
    rounds: Array.from({ length: 9 }, (_, i) => createRound(i + 1, count)),
    log: [],
  };
}
describe('seminar projection boundaries', () => {
  it('never reads later arguments, prior selections, or votes during replay', () => {
    const s = make();
    s.rounds[0].revisions = [];
    s.rounds[0].votes = [];
    s.rounds[0].chosen = undefined;
    const early = seminarSnapshot(s, 0);
    expect(early.log).toEqual([]);
    expect(early.map.get('R1-S1')).toMatchObject({ smiles: 'CCO', votes: 0, chosen: false });
    expect(early.map.has('R2-S1')).toBe(false);
    const late = seminarSnapshot(s, 8);
    expect(late.log.map((n) => n.at)).toEqual([4, 5, 6, 7]);
    expect(late.log[3].shortcut).toBe('R8-S1');
  });
  it('uses the latest revision without duplicating a proposal and keeps the initial structure for comparison', () => {
    const s = make();
    const r = s.rounds[1];
    r.revisions.push({ ...r.revisions[0], smiles: 'CCCCO' });
    const revised = seminarSnapshot(s, 1),
      original = seminarSnapshot(s, 1, true);
    expect(revised.map.get('R2-S1')).toMatchObject({ revised: true, smiles: 'CCCCO', votes: 3 });
    expect(original.map.get('R2-S1')).toMatchObject({ revised: false, smiles: 'CCO', votes: 0 });
    expect(projectSnapshot(revised, undefined, undefined, 'links', false).proposals).toHaveLength(3);
  });
  it('draws only exact quotation matches, reports the challenger, separates authors and voters', () => {
    const s = make();
    s.rounds[1].proposals[0].citations.push({ passageId: 'P6', quote: 'No such quote' });
    const frame = seminarSnapshot(s, 1);
    expect(frame.edges.some((e) => e.a === 'P6')).toBe(false);
    const debate = projectSnapshot(frame, undefined, undefined, 'debate', false);
    expect(debate.lines.filter((l) => l.kind === 'revise')).toEqual([
      { kind: 'revise', a: 'S2', b: 'R2-S1', hue: 'amber' },
    ]);
    const votes = projectSnapshot(frame, undefined, undefined, 'votes', false);
    expect(votes.lines.filter((l) => l.kind === 'vote')).toHaveLength(3);
    expect(votes.lines.some((l) => l.kind === 'writes')).toBe(false);
  });
  it('shows a cross-round molecular link only on exact correspondence with an earlier chosen structure', () => {
    const s = make();
    s.rounds[1].revisions[0].parent = 'CCCO';
    const frame = seminarSnapshot(s, 1);
    expect(frame.edges.filter((e) => e.kind === 'history')).toEqual([
      { a: 'previous:1', b: 'R2-S1', kind: 'history', hue: 'mint' },
    ]);
  });
  it('selects a late passage on narrow screens without revealing unrelated future keys', () => {
    const frame = seminarSnapshot(make(), 2);
    const view = projectSnapshot(frame, 'P7', undefined, 'links', true);
    expect(view.passages).toHaveLength(5);
    expect(view.passages.some((p) => p.key === 'P7')).toBe(true);
    const l = layoutTree(390, 360, view, neutral),
      z = layoutTree(390, 360, projectSnapshot(frame, 'P7', 'P7', 'links', true), neutral);
    expect(transition(l, z, 0.5).slots.map((x) => x.v.key)).toEqual(['P7']);
  });
  it.each([
    [280, 230],
    [320, 316],
    [390, 358],
    [520, 315],
    [621, 330],
    [813, 421],
    [1000, 530],
  ])('keeps nodes separate across camera motion at %i × %i', (w, h) => {
    for (let n = 2; n <= 5; n++)
      for (const i of [0, 6]) {
        const frame = seminarSnapshot(make(n), i);
        for (const key of [undefined, 'S2', 'R' + (i + 1) + '-S1', 'P1']) {
          const projection = projectSnapshot(frame, key, key, 'debate', w < 565);
          for (const tilt of [-1, 1])
            for (let k = 0; k < 5; k++) {
              const l = layoutTree(w, h, projection, { yaw: k * 0.74, tilt });
              const bounds = l.slots.map((s) => ({
                key: s.v.key,
                x: s.x - s.w / 2,
                end: s.x + s.w / 2,
                y: s.y - 1.102 * s.r,
                bottom: s.y + 1.102 * s.r + s.label,
              }));
              bounds.forEach((o, j) => {
                if (
                  o.x < 0 ||
                  o.y < 0 ||
                  o.end > w ||
                  o.bottom > h ||
                  bounds
                    .slice(0, j)
                    .some((z) => z.x < o.end && z.end > o.x && z.y < o.bottom && z.bottom > o.y)
                )
                  throw Error(JSON.stringify({ w, h, n, i, key, k, tilt, o }));
              });
            }
        }
      }
  });
});
