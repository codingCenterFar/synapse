import { describe, it, expect } from 'vitest';
import { abilityLayout, axes, changed, nearestAxis, projected, strongest, vector } from './spatial-ability';
import type { ProfileEvent, SkillScores } from './pool-types';

const scores = (v: number) => Object.fromEntries(axes.map((k) => [k, v])) as SkillScores;
const prior: ProfileEvent = { at: 1, kind: 'assessment', scores: scores(61), skills: [...axes], value: 12 };
const next: ProfileEvent = {
  at: 2,
  kind: 'study',
  scores: { ...prior.scores, reasoning: 62, review: 59 },
  skills: ['reasoning', 'review'],
  value: 74,
};

describe('ability coordinate projection', () => {
  it('preserves the difference between a known zero and no measurement', () => {
    expect(vector(undefined)).toBeUndefined();
    expect(vector(scores(0))).toEqual([0, 0, 0, 0, 0, 0]);
    expect(changed(undefined, prior.scores)).toEqual([]);
    expect(changed(prior.scores, next.scores)).toEqual([0, 1, 0, 0, 0, -2]);
    expect(axes[strongest(next, prior)]).toBe('review');
  });
  it('maps a score exactly to the same axis for flat and stacked views', () => {
    for (const depth of [0, 0.88]) {
      for (const tilt of [0.59, 0.87, 1.48]) {
        const layout = abilityLayout(910, 385, 4, tilt, depth);
        for (const yaw of [-11, 0.89, 130.37]) {
          axes.forEach((_, i) => {
            const p = projected(layout, yaw, i, 57);
            expect(Math.hypot(p.x - layout.cx, (p.y - layout.cy) / layout.sine) / layout.radius).toBeCloseTo(
              0.57,
              9,
            );
            expect(nearestAxis(layout, yaw, p.x, p.y)).toBe(i);
          });
          expect(nearestAxis(layout, yaw, layout.cx, layout.cy)).toBeUndefined();
        }
      }
    }
  });
  it.each([
    [300, 280],
    [390, 328],
    [465, 304],
    [710, 308],
    [840, 354],
    [1420, 688],
  ])('keeps model cards and six labels apart throughout rotation at %i px', (w, h) => {
    for (const depth of [0, 0.88]) {
      for (const tilt of [0.59, 0.87, 1.48]) {
        const l = abilityLayout(w, h, 8, tilt, depth);
        for (let k = 0; k < 60; k++) {
          const labels = axes.map((_, i) => ({
            ...projected(l, (k * Math.PI) / 180, i, 113, true),
            w: l.labelWidth,
            h: l.labelHeight,
          }));
          const cards = l.slots.map((s) => ({ ...s, x: s.x + s.w * 0.5 }));
          for (const [j, a] of labels.entries()) {
            const collisions = [...labels.slice(j + 1), ...cards].some(
              (b) => Math.abs(a.x - b.x) < (a.w + b.w) / 2 && Math.abs(a.y - b.y) < (a.h + b.h) / 2,
            );
            if (
              collisions ||
              a.y < a.h * 0.5 ||
              a.y > h - a.h * 0.5 ||
              a.x < a.w * 0.5 ||
              a.x > w - a.w * 0.5
            )
              throw new Error(JSON.stringify({ w, h, depth, tilt, k, j, a, collisions }));
          }
        }
      }
    }
  });
});
