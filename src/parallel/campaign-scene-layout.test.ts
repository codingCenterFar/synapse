import { describe, it, expect } from 'vitest';
import {
  experimentId,
  focusBranch,
  owner,
  snapshotAt,
  home,
  readout,
  stageName,
  tone,
  treeLayout,
  viewOf,
} from './campaign-scene-layout';
import type { CampaignBranch as Branch, CampaignFrame, Campaign } from './campaign-types';

const branch: Branch = {
  id: 'A1',
  round: 1,
  title: '记录',
  member: 'S1',
  stage: 'tracking',
  direction: 'Steps',
  steps: 2,
  exact: 1,
  score: 80,
  reason: '核查',
  allocationCents: 10000,
  experimentId: 801,
};
function snapshot(generation = 8) {
  const list = Array.from({ length: generation * 3 }, (_, i) => {
    const round = Math.floor(i / 3) + 1;
    return {
      ...branch,
      id: 'ABC'[i % 3] + round,
      experimentId: 801 + i,
      round,
      parent: round === 1 ? undefined : 'A' + (round - 1),
    };
  });
  return {
    id: 'frame',
    at: 100,
    title: '测试',
    branches: list,
    round: generation,
    state: 'tracking',
    team: [],
    budgetCents: 240000,
    maxRounds: 8,
    committedCents: 10000,
    reservedCents: 0,
  } satisfies CampaignFrame;
}
describe('campaign lineage and physical layout', () => {
  it('keeps an unconfirmed candidate out of ACCS and the observed metric even with a numeric hint', () => {
    for (const stage of ['reserved', 'candidate', 'verifying', 'uncertain', 'sending'] as const) {
      const b = { ...branch, stage, actual: 0 };
      expect(experimentId(b)).toBeUndefined();
      expect(readout(b, '%')).toBeUndefined();
      expect(stageName(b)).toContain('候选');
    }
    expect(readout({ ...branch, actual: 0 }, '%')).toBe('0%');
    expect(tone({ ...branch, stage: 'retired' })).toBe('muted');
  });
  it('uses only branches in the selected frame, including when browsing a different timeline position', () => {
    const f = snapshot(1),
      latest = snapshot();
    expect(focusBranch(f, 'C8')?.round).toBe(1);
    expect(viewOf(f, f.branches[1]).rounds).toEqual([1]);
    const selection = viewOf(latest, focusBranch(latest, 'B4'));
    expect(selection.left.map((b) => b.id)).toEqual(['A3', 'B3', 'C3']);
    expect(selection.right.map((b) => b.id)).toEqual(['A4', 'B4', 'C4']);
    expect(viewOf(latest, latest.branches.at(-1)).end).toBe(8);
  });
  it('retains the member role at the generation where the branch was created', () => {
    const early = { ...snapshot(1), team: [{ id: 'S1', role: '研究规划', model: 'qa' }] };
    const late = { ...snapshot(2), team: [{ id: 'S1', role: '复核', model: 'qa' }] };
    const p = { ...late, budgetCents: 400000, frames: [early, late] } as unknown as Campaign;
    const replay = snapshotAt(p, 0),
      latest = snapshotAt(p, 1);
    expect(owner(latest, late.branches[0])?.role).toBe('研究规划');
    expect(owner(replay, late.branches[3])).toBeUndefined();
    expect(owner(latest, late.branches[3])?.role).toBe('复核');
    expect(replay.budgetCents).toBe(240000);
  });
  it('connects only exact parent identifiers in adjacent generations', () => {
    const f = snapshot(2);
    f.branches[4].parent = 'missing';
    f.branches[5].parent = 'B2';
    const layout = treeLayout(850, 522, viewOf(f, f.branches[3]), f.branches[3], home, 0);
    expect(layout.veins.map((v) => v.source ?? null)).toEqual([null, null, null, 'A1', null, null]);
    expect(layout.veins.every((v) => v.points.length <= 73)).toBe(true);
  });
  it.each([
    [285, 162],
    [300, 198],
    [390, 287],
    [601, 316],
    [900, 363],
    [1150, 582],
  ])('keeps all projected branches pickable without collisions at %i × %i', (width, height) => {
    for (const generation of [1, 2, 8])
      for (const count of [1, 2, 3]) {
        const f = snapshot(generation);
        f.branches = f.branches.filter((b) => 'ABC'.indexOf(b.id[0]) < count);
        const active = f.branches.at(-1);
        for (const pitch of [-0.83, 0, 0.82])
          for (let i = 0; i < 12; i++) {
            const l = treeLayout(width, height, viewOf(f, active), active, { pitch, yaw: i * 0.53 }, 0);
            const boxes = l.tips.map((t) => ({
              x: t.box.x,
              x2: t.box.x + t.box.w,
              y: t.y - t.r * 1.1,
              y2: t.box.y + t.box.h,
            }));
            for (const [j, b] of boxes.entries()) {
              if (
                b.x < 0 ||
                b.x2 > width ||
                b.y < 0 ||
                b.y2 > height ||
                boxes.slice(0, j).some((k) => b.x2 > k.x && k.x2 > b.x && k.y2 > b.y && b.y2 > k.y)
              )
                throw Error(JSON.stringify({ width, height, pitch, i, boxes }));
            }
            const detail = treeLayout(width, height, viewOf(f, active), active, { pitch, yaw: i * 0.53 }, 1);
            expect(detail.tips).toHaveLength(1);
            expect(detail.tips[0].y + detail.tips[0].r * 1.1).toBeLessThan(detail.cardTop);
          }
      }
  });
});
