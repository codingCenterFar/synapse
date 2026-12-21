import { describe, expect, it } from 'vitest';
import { conferenceActivity, signalPaths } from './spatial-council';
import { conferenceLayout } from './spatial-layout';
import type { Council, Statement } from './council-types';

const seats = ['R1', 'R2', 'R3', 'R4'];
const members = seats.map(
  (id, i) =>
    ({
      id,
      role: ['路线研究员', '流程分析', '来源核对', '对照分析'][i],
      brief: '',
      strategy: '',
      weight: 67,
      primary: 'score',
      secondary: 'steps',
    }) as const,
);
const row = (
  id: string,
  speaker: string,
  phase: Statement['phase'],
  extra: Partial<Statement> = {},
): Statement => ({ id, speaker, phase, cycle: 1, text: '讨论', at: '', ...extra });
const council: Council = {
  stage: 'discussion',
  members,
  cycle: 1,
  agenda: [],
  messages: [
    row('m0', 'R1', 'propose', { branch: 'A', revision: 1 }),
    row('m1', 'R2', 'propose', { branch: 'B', revision: 1 }),
    row('m2', 'R3', 'challenge', { branch: 'B', revision: 1, target: 'R2', replyTo: 'm1' }),
  ],
};
const rows = Array.from('ABCDEFGH', (id, i) => ({ id, author: seats[i % 4], sample: true }));
const branches = rows.map((b) => ({ ...b, run: { revision: 1, status: 'complete' as const } }));

describe('conversation projection', () => {
  it('assigns a live turn to the pending target, then the verified result, never a new revision', () => {
    const talking = conferenceActivity(
      { ...council, speaking: 'R4', agenda: [{ speaker: 'R4', phase: 'verify' }] },
      branches,
    );
    expect(talking).toMatchObject({ source: 3, peer: 2, branch: 1, speaking: true, verification: undefined });
    const done = {
      ...council,
      messages: council.messages.concat(
        row('m3', 'R4', 'verify', {
          target: 'R3',
          replyTo: 'm2',
          branch: 'B',
          revision: 1,
          verification: 'match',
        }),
      ),
    };
    expect(conferenceActivity(done, branches)).toMatchObject({
      source: 3,
      peer: 2,
      branch: 1,
      speaking: false,
      verification: 'match',
    });
    const changed = structuredClone(branches);
    changed[1].run.revision = 2;
    expect(conferenceActivity(done, changed).branch).toBe(-1);
    expect(conferenceActivity(done, branches, 'R3')).toMatchObject({ source: 2, peer: 1, selectedIndex: 2 });
  });
  it('shows the participant when asking or receiving a reply and the previous real check on the assigned member', () => {
    const qs = {
      ...council,
      messages: council.messages.concat(row('q', 'user', 'user', { target: 'R1', replyTo: 'm0' })),
    };
    expect(conferenceActivity(qs, branches)).toMatchObject({ source: 4, peer: 0, branch: 0 });
    const answer = conferenceActivity(
      { ...qs, speaking: 'R1', agenda: [{ speaker: 'R1', replyTo: 'q', phase: 'respond' }] },
      branches,
    );
    expect(answer).toMatchObject({ source: 0, peer: 4, speaking: true });
  });
  it('places the conformer, direct precursors, agent glyphs, cards and controls in distinct regions', () => {
    for (const width of [296, 300, 360, 520, 569, 570, 586, 680, 795, 869, 870, 896, 965, 1100, 1500]) {
      for (const height of [430, 440, 475, 490, 500, 575, 650, 811]) {
        for (const team of [2, 3, 4]) {
          for (let count = 0; count <= 8; count++) {
            const g = conferenceLayout(width, height, rows.slice(0, count), team, Math.max(0, count - 1));
            const r = g.diameter * 0.54;
            const name = [width, height, team, count].join(' · ');
            const items = [
              ...g.cards.map((b) => ({ ...b, part: 'card' })),
              ...g.samples.map((s) => ({
                x: s.x - s.size * 0.5,
                y: s.y - s.size * 0.5,
                w: s.size,
                h: s.size + 19,
                part: 'sample',
              })),
              ...g.table.seats.map((s) => ({
                x: s.x - s.width / 2,
                y: s.y - s.size * 0.55,
                w: s.width,
                h: s.size * 1.13 + 22,
                part: 'member',
              })),
              { x: g.center.x - r, y: g.center.y - r, w: r * 2, h: r * 2, part: 'model' },
              { x: 0, y: height - g.table.footer + 3, w: width, h: g.table.footer - 3, part: 'footer' },
            ];
            for (const [i, a] of items.entries()) {
              if (a.x < 0 || a.y < 0 || a.x + a.w > width || a.y + a.h > height || a.h <= 0)
                throw Error('outside ' + name + JSON.stringify(a));
              for (const b of items.slice(i + 1)) {
                if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h)
                  throw Error('overlap ' + name + JSON.stringify([a, b]));
              }
            }
          }
        }
      }
    }
  });
});

describe('指定复核的空间指向', () => {
  const source = row('claim', 'R1', 'propose', { branch: 'B', revision: 1, fact: 'B 的参考库命中率为 80%' });
  const request = row('request', 'user', 'user', {
    reviewOf: source.id,
    replyTo: source.id,
    branch: 'B',
    revision: 1,
    target: 'R3',
  });
  const queue: Council = {
    ...council,
    messages: [source, request],
    agenda: [{ phase: 'verify', speaker: 'R3', replyTo: request.id }],
  };
  const receipt = row('receipt', 'R3', 'verify', {
    reviewOf: source.id,
    replyTo: request.id,
    target: 'user',
    branch: 'B',
    revision: 1,
    fact: '回查发现证据缺口。',
    verification: 'gap',
  });
  const delivered: Council = { ...queue, agenda: [], messages: [...queue.messages, receipt] };
  it('retains the author and exact branch for a queued and running review even after switching selection', () => {
    const next = conferenceActivity(queue, branches, 'R4');
    expect(next).toMatchObject({
      source: 2,
      peer: 0,
      branch: 1,
      review: 'queued',
      speaking: false,
      original: source,
    });
    expect(next.statement).toBeUndefined();
    const current = conferenceActivity({ ...queue, speaking: 'R3' }, branches, 'R1');
    expect(current).toMatchObject({ source: 2, peer: 0, branch: 1, review: 'running', speaking: true });
    expect(current.statement).toBeUndefined();
    expect(current.pendingReviews.get('R3')).toBe(request);
    expect(current.desc).toContain('来源核对');
    expect(current.desc).toContain('路线研究员');
    expect(current.desc).toContain('B 第 1 版');
    expect(current.stamp).not.toBe(next.stamp);
  });
  it('follows a request from the user to a reviewer, the original speaker and the branch, returning the receipt to the user', () => {
    for (const width of [300, 650, 1320]) {
      const layout = conferenceLayout(width, 510, rows, 4, 0);
      const lines = signalPaths(layout, conferenceActivity({ ...queue, speaking: 'R3' }, branches));
      expect(lines).toHaveLength(3);
      const { seats, join } = layout.table;
      const ends = (slot: number) => lines.find((line) => line.slot === slot)!.points;
      expect(ends(0)[0]).toBe(seats[2]);
      expect(ends(0)[3]).toBe(seats[0]);
      expect(ends(1)[0]).toBe(seats[2]);
      expect(ends(1)[3]).toBe(layout.wires[1].points[3]);
      expect(ends(2)[0]).toBe(join);
      expect(ends(2)[3]).toBe(seats[2]);
      const result = conferenceActivity(delivered, branches);
      expect(result).toMatchObject({
        statement: receipt,
        original: source,
        source: 2,
        peer: 0,
        branch: 1,
        review: 'gap',
        verification: 'gap',
      });
      const reply = signalPaths(layout, result).find((line) => line.slot === 2)!.points;
      expect(reply[0]).toBe(seats[2]);
      expect(reply[3]).toBe(join);
    }
  });
  it('does not illuminate a revised, merged, retired or stopped branch as verified', () => {
    for (const branch of [
      { ...branches[1], run: { ...branches[1].run, revision: 2 } },
      { ...branches[1], disposition: 'merged' as const },
      { ...branches[1], disposition: 'retired' as const },
      { ...branches[1], run: { ...branches[1].run, status: 'stopped' as const } },
    ]) {
      const rows = [branches[0], branch];
      for (const c of [queue, delivered]) {
        const hint = conferenceActivity(c, rows);
        expect(hint).toMatchObject({ review: undefined, branch: -1, verification: undefined });
        expect(hint.checks.has('R3')).toBe(false);
      }
    }
  });
  it('does not project a withheld opinion as spoken text or retain a verification when its original is missing', () => {
    const hidden = { ...source, withheld: true, text: '未通过的内容' };
    const note = conferenceActivity({ ...council, messages: [hidden] }, branches);
    expect(note.text).toBe(hidden.fact);
    const dangling = conferenceActivity({ ...delivered, messages: [request, receipt] }, branches);
    expect(dangling.review).toBeUndefined();
    expect(dangling.verification).toBeUndefined();
  });

  it('keeps the newest assigned check on the stage while reading its log and allows direct follow-up', () => {
    const voting: Council = { ...delivered, speaking: 'R4', agenda: [{ phase: 'decide', speaker: 'R4' }] };
    expect(conferenceActivity(voting, branches).phase).toBe('decide');
    const checked = conferenceActivity(voting, branches, undefined, { reviewMode: true });
    expect(checked).toMatchObject({ review: 'gap', source: 2, peer: 0, statement: receipt, speaking: false });
    expect(conferenceActivity(queue, branches, undefined, { phase: 'paused' }).verb).toContain('暂停');
    expect(conferenceActivity(queue, branches, undefined, { phase: 'stopped' }).review).toBeUndefined();
  });
  it('projects the original proposal that the rotating speaker is challenging', () => {
    const state: Council = {
      ...council,
      speaking: 'R2',
      agenda: [{ speaker: 'R2', phase: 'challenge' }],
      messages: [...council.messages, row('latest', 'R4', 'propose', { branch: 'D', revision: 1 })],
    };
    expect(conferenceActivity(state, branches)).toMatchObject({
      source: 1,
      peer: 0,
      branch: 0,
      statement: council.messages[0],
    });
  });
});
