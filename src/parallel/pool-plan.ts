import { poolSkills, type PoolEntry, type PoolSkill, type PoolState } from './pool-types';
import { specialty } from './pool-learning';
import { fit, focusFit, skillReason, profileLabel, measured } from './ability-routing';
import type { Member } from './council-types';
import { cleanEntries, coreSeats, events, interests, poolLabel, seatForId } from './pool-registry';
import type { ParallelProject } from './types';
import type { SelectAction } from './study-model';
import { record } from './governance';
import { redact } from './council';

const matches = (e: PoolEntry, wanted: PoolSkill[]) => wanted.filter((s) => e.skills.includes(s));
export function createPool(input: PoolEntry[], goal: string): PoolState {
  const entries = cleanEntries(input);
  const focus = interests(goal);
  const useScores = entries.some((e) => e.enabled && measured(e));
  const weight = (e: PoolEntry) =>
    useScores
      ? fit(e, 'planning') * 0.68 + focusFit(e, focus) * 0.32
      : (e.skills.includes('planning') ? 30 : 0) + matches(e, focus).length * 4 - e.skills.length / 10;
  const leader = entries.filter((e) => e.enabled).sort((a, b) => weight(b) - weight(a))[0];
  const why = useScores
    ? skillReason(leader, 'planning')
    : matches(leader, ['planning', ...focus.filter((k) => k !== 'planning')])
        .map((s) => poolSkills[s])
        .join('、') || '可用模型顺序';
  return {
    entries,
    chair: leader.id,
    phase: 'forming',
    auto: true,
    core: [],
    pinned: [],
    excluded: [],
    waiting: [],
    failures: [],
    reviews: [],
    reasons: [],
    events: [
      ...(useScores
        ? [
            '主持匹配 · 规划占 68%，目标专长占 32% · ' +
              entries
                .filter((e) => e.enabled)
                .map((e) => e.id + ' ' + (weight(e) * 100).toFixed(1))
                .join('，'),
          ]
        : []),
      leader.id + ' 主持组队 · ' + why,
    ],
  };
}
export const chairSeat = (pool: PoolState) => {
  const seat = seatForId(pool, pool.chair);
  return { ...seat, seat };
};
export function skillSummary(pool: PoolState) {
  return pool.entries
    .filter((e) => e.enabled)
    .map(
      (e) =>
        e.id +
        (e.id === pool.chair ? ' 主持' : '') +
        ' · ' +
        (measured(e) ? '评测专长 ' + profileLabel(e) : '手动专长 ' + poolLabel(e)),
    )
    .join('\n');
}
export async function decideTeam(p: ParallelProject, select: SelectAction, signal: AbortSignal) {
  const pool = p.council!.pool!,
    lead = chairSeat(pool);
  const total = pool.entries.filter((e) => e.enabled).length;
  const choices = [2, 3, 4]
    .filter((n) => n <= total)
    .map((n) => ({ id: 'Squad' + n, label: n + ' 位主研 · ' + (total - n) + ' 位可独立复核' }));
  const goal = p.director!.instruction || p.goal.text;
  const result = await select(
    {
      phase: 'team',
      choices,
      question: redact(goal, p).slice(0, 1800),
      summary:
        '目标 ' +
        p.goal.target.name +
        '。模型池按评测与手动专长匹配，优先让不同关注点由不同成员负责。\n' +
        skillSummary(pool),
    },
    signal,
    lead,
  );
  signal.throwIfAborted();
  if (
    result.provider !== lead.provider ||
    result.model !== lead.model ||
    !choices.some((o) => o.id === result.choice)
  )
    throw Error('主持模型未返回有效的组队方案。');
  const size = Number(result.choice.slice(5));
  const line = pool.chair + ' 决定组建 ' + size + ' 人主研组 · ' + (total - size) + ' 位待命';
  return (live: ParallelProject): ParallelProject => ({
    ...live,
    council: { ...live.council!, pool: { ...pool, size, phase: 'designing', events: events(pool, line) } },
    director: record(
      { ...live.director!, model: lead.model, provider: lead.provider },
      {
        actor: 'model',
        kind: 'plan',
        ids: [],
        title: line,
        choice: result.choice,
        reason:
          '按目标和可用专长组队，重点关注' +
          interests(goal)
            .map((s) => poolSkills[s])
            .join('、') +
          '。',
      },
    ),
  });
}
// Optimize all assignments together. Greedy matching can waste the only
// literature specialist on a general role when there are several options.
export function matchTeam(pool: PoolState, members: Member[], goal: string) {
  if (pool.size !== members.length) throw Error('分工人数与已选方案不符。');
  const candidates = pool.entries.filter((e) => e.enabled && e.id !== pool.chair);
  const focus = interests(goal);
  const useScores = pool.entries.some((e) => e.enabled && measured(e));
  const required = members.map((m) => [
    specialty[m.primary],
    specialty[m.secondary],
    ...interests(m.brief + m.role + m.strategy),
  ]);
  const lead = pool.entries.find((e) => e.id === pool.chair && e.enabled)!;
  const merit = required.map(
    ([main, secondary, ...extra]) =>
      new Map(
        [lead, ...candidates].map((e) => [
          e,
          useScores
            ? fit(e, main) * 12 + fit(e, secondary) * 5 + focusFit(e, extra) * 2 + focusFit(e, focus)
            : (e.skills.includes(main) ? 12 : 0) +
              (e.skills.includes(secondary) ? 5 : 0) +
              matches(e, extra).length * 2 +
              matches(e, focus).length -
              e.skills.length * 0.25,
        ]),
      ),
  );
  let best: PoolEntry[] = [],
    order: number[] = [],
    value = -Infinity;
  function visit(team: PoolEntry[], score: number, slots: number[]) {
    if (team.length === members.length) {
      if (score > value) {
        value = score;
        best = team;
        order = slots;
      }
      return;
    }
    for (const e of candidates) {
      if (!team.includes(e)) visit([...team, e], score + merit[slots[team.length]].get(e)!, slots);
    }
  }
  // Keep the chair in R1 but let it cover whichever proposed duty best
  // complements the team. A manual roster keeps its original role order.
  const indexes = members.map((_, i) => i);
  for (const i of useScores ? indexes : [0]) {
    visit([lead], merit[i].get(lead)!, [i, ...indexes.filter((n) => n !== i)]);
  }
  if (!best.length) throw Error('可用模型数量不足。');
  const ordered = order.map((original, i) => ({ ...members[original], id: 'R' + (i + 1) }));
  const reasons = best.map((e, i) => {
    if (measured(e)) return (i ? '' : '主持与复盘 · ') + skillReason(e, specialty[ordered[i].primary]);
    const matched = [...new Set(matches(e, required[order[i]]))].map((k) => poolSkills[k]).join('、');
    return (i ? '' : '主持与复盘 · ') + (matched ? '匹配' + matched : '专长未完全匹配，按可用名额补位');
  });
  const updated: PoolState = {
    ...pool,
    core: best.map((e) => e.id),
    reasons,
    phase: 'active',
    events: events(pool, ...best.map((e, i) => e.id + ' → ' + ordered[i].role + ' · ' + reasons[i])),
  };
  return { pool: updated, seats: coreSeats(updated), members: ordered };
}
