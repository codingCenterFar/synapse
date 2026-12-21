import { poolSkills, type PoolSkill, type SkillScores, type ProfileEvent } from './pool-types';

export const axes = Object.keys(poolSkills) as PoolSkill[];
export const events = {
  challenge: '研究挑战',
  study: '研究反馈',
  ruling: '人工裁决',
  assessment: '能力测评',
} as const;
export const angle = (i: number) => Math.PI - (i * Math.PI) / 3;
export const resetOrbit = { yaw: 0, tilt: 0.87 };
export type Orbit = typeof resetOrbit;
export const tiltLimit = (value: number) => Math.max(0.59, Math.min(1.48, value));
export const vector = (scores?: SkillScores) => (scores ? axes.map((k) => scores[k]) : undefined);
export function changed(previous: SkillScores | undefined, current: SkillScores | undefined) {
  return current && previous ? axes.map((k) => Math.round((current[k] - previous[k]) * 100) / 100) : [];
}
export function strongest(event: ProfileEvent, prior?: ProfileEvent) {
  const delta = changed(prior?.scores, event.scores);
  const subset = event.skills.length ? event.skills : axes;
  const best = subset.reduce((a, b) =>
    Math.abs(delta[axes.indexOf(b)] ?? 0) > Math.abs(delta[axes.indexOf(a)] ?? 0) ? b : a,
  );
  return axes.indexOf(best);
}

export function abilityLayout(width: number, height: number, n: number, tilt: number, depth = 0) {
  const rails = width >= 710 && height >= 260;
  const slim = width < 465;
  const labelWidth = slim ? 64 : 84;
  const row = rails ? 0 : 44;
  const labelHeight = slim ? 39 : 44;
  const span = Math.min(148, Math.floor(width * 0.16));
  const margin = rails ? span + 19 : 6;
  const available = height - row;
  const cx = width * 0.5;
  const sine = Math.sin(tilt),
    drop = (depth + 0.17) * Math.cos(tilt);
  const radius = Math.max(
    15,
    Math.min(
      335,
      (width * 0.5 - margin - labelWidth - 5) / 1.13,
      (available * 0.5 - labelHeight - 8) / (1.14 * sine + 0.515 * drop + 0.04),
    ),
  );
  const mid = row + available * 0.5,
    rise = radius * drop,
    cy = mid - rise * 0.5;
  const half = Math.ceil(n / 2);
  const slots = Array.from({ length: n }, (_, i) => {
    if (rails) {
      const left = i < half;
      const count = left ? half : n - half;
      const dy = Math.min(94, (available - 16) / count);
      return {
        x: left ? 12 : width - 12 - span,
        y: mid + ((i % half) - (count - 1) / 2) * dy,
        w: span,
        h: Math.min(66, dy - 6),
        icon: 19,
      };
    }
    const step = Math.min(126, (width - 12) / n);
    return { x: cx + step * (i - n * 0.5) + 1.5, y: 21, w: step - 3, h: 32, icon: step >= 54 ? 12 : 0 };
  });
  return { width, height, cx, cy, radius, depth, rise, slots, rails, labelWidth, labelHeight, slim, sine };
}
export type AbilityLayout = ReturnType<typeof abilityLayout>;

// The projection matches the WebGL orthographic camera exactly. All values
// lie on one plane. Scene depth never changes the scale of a score axis.
export function projected(l: AbilityLayout, yaw: number, i: number, score: number, label = false) {
  const a = angle(i) + yaw,
    d = (l.radius * score) / 100;
  return {
    x: l.cx + Math.sin(a) * (d + (label ? l.labelWidth * 0.5 + 3 : 0)),
    y:
      l.cy +
      Math.cos(a) * (d * l.sine + (label ? l.labelHeight * 0.5 + 4 : 0)) +
      (label ? l.rise * (1 + Math.cos(a)) * 0.5 : 0),
  };
}
export function nearestAxis(l: AbilityLayout, yaw: number, x: number, y: number) {
  const dx = x - l.cx,
    dy = (y - l.cy) / l.sine;
  const d = Math.hypot(dx, dy);
  if (d < l.radius * 0.07 || d > l.radius * 1.12) return;
  const offset = Math.round((Math.PI - Math.atan2(dx, dy) + yaw) / (Math.PI / 3));
  return ((offset % 6) + 6) % 6;
}
