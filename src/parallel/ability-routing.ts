import { poolSkills, type PoolEntry, type PoolSkill } from './pool-types';
import { profileFor, topSkills } from './pool-learning';

// A manually configured specialty can participate in a mixed roster as a
// prior, but can't claim the maximum measured score simply by opting in.
export function fit(entry: PoolEntry, skill: PoolSkill) {
  const p = profileFor(entry);
  return p
    ? p.scores[skill] / 100
    : entry.skills.includes(skill)
      ? entry.skills.length === 6
        ? 0.38
        : 0.48
      : 0.18;
}
export function focusFit(entry: PoolEntry, skills: PoolSkill[]) {
  return skills.reduce((n, k) => n + fit(entry, k), 0) / Math.max(1, skills.length);
}
export function skillReason(entry: PoolEntry, skill: PoolSkill) {
  const p = profileFor(entry);
  if (!p) return '未测评 · ' + (entry.skills.includes(skill) ? '手动专长' : '补位');
  const prior = (Math.round((p.base[skill] * 3) / 100) + 1) * 20;
  const sign = (n: number) => (n > 0 ? '+' + n : String(n));
  const adjustment =
    p.studies || p.rulings || p.dynamicCount
      ? '（基线 ' +
        prior +
        '，表现 ' +
        sign(p.performance[skill]) +
        '，偏好 ' +
        sign(p.preference[skill]) +
        (p.dynamicCount ? '，挑战 ' + sign(p.adaptive?.[skill] ?? 0) : '') +
        '）'
      : '（测评基线）';
  return poolSkills[skill] + '调度分 ' + p.scores[skill] + adjustment;
}
export function profileLabel(entry: PoolEntry) {
  const p = profileFor(entry);
  return p
    ? topSkills(p)
        .slice(0, 3)
        .map((k) => poolSkills[k] + ' ' + p.scores[k])
        .join(' · ')
    : entry.skills.map((k) => poolSkills[k]).join('、');
}
export const measured = (e: PoolEntry) => !!profileFor(e);
