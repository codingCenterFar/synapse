import type { AutonomyView, StationNode } from './station-types';

export const autonomyStates = {
  active: { title: '自主运行', tone: 'blue' },
  attention: { title: '需要介入', tone: 'amber' },
  paused: { title: '自主暂停', tone: 'muted' },
  revoked: { title: '授权终止', tone: 'muted' },
  achieved: { title: '目标达成', tone: 'teal' },
} as const;

const clamp = (n: number) => Math.min(1, Math.max(0, n));
function load(value: number, reserved: number, max: number) {
  if (!(max > 0)) return { used: 0, held: 0 };
  const used = clamp(value / max);
  return { used, held: Math.min(1 - used, clamp(reserved / max)) };
}

export function autonomyGauges(a: AutonomyView) {
  const { baseline, latest, goal } = a;
  const signed = goal.operator === 'gte' ? 1 : -1;
  // Progress means a reduction of the *original measured gap*, not the
  // ratio of two absolute observations. Time and cost can target zero.
  const gap = latest === undefined ? undefined : Math.max(0, (goal.value - latest) * signed);
  const original = baseline === undefined ? undefined : (goal.value - baseline) * signed;
  const progress =
    gap === 0
      ? 1
      : original !== undefined && original > 0 && gap !== undefined
        ? clamp(1 - gap / original)
        : undefined;
  return {
    gap,
    progress,
    rounds: load(a.usedRounds, a.reservedRounds, a.maxRounds),
    budget: load(a.committedCents, a.reservedCents, a.budgetCents),
  };
}

export function autonomyFocus(a: AutonomyView, nodes: StationNode[]) {
  return nodes.find((n) => n.id === a.currentId && n.autonomy?.id === a.id);
}

// Only follow parent references present in this one frame. A branch may
// have unrelated measurements, subsequent corrections or its own grant.
export function autonomySeries(a: AutonomyView, nodes: StationNode[]) {
  const tip = autonomyFocus(a, nodes);
  const rounds: StationNode[] = [];
  let node = tip;
  while (
    node &&
    node.autonomy?.id === a.id &&
    node.metric === tip?.metric &&
    node.unit === tip.unit &&
    !rounds.includes(node)
  ) {
    rounds.unshift(node);
    if (node.id === a.anchorId) break;
    const parent: string | undefined = node.parent;
    node = nodes.find((n) => n.id === parent);
  }
  const values = rounds.flatMap((r) => (r.actual === undefined ? [] : [r.actual]));
  const min = Math.min(a.goal.value, ...values),
    max = Math.max(a.goal.value, ...values);
  const y = (n: number) => (min === max ? 16 : 27 - (22 * (n - min)) / (max - min));
  const points = rounds.flatMap((n, i) =>
    n.actual === undefined
      ? []
      : [
          {
            node: n,
            index: i,
            x: rounds.length === 1 ? 50 : 5 + (90 * i) / (rounds.length - 1),
            y: y(n.actual),
          },
        ],
  );
  const path = points
    .map((p, i) => (points[i - 1]?.index === p.index - 1 ? 'L' : 'M') + p.x + ' ' + p.y)
    .join(' ');
  return { points, path, threshold: y(a.goal.value) };
}

const cny = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });
export const money = (cents: number) => '¥' + cny.format(cents / 100);
export const signalOf = (n: StationNode) => {
  const a = n.autonomy;
  if (!a || a.currentId !== n.id || n.paused || n.phase === 'archived') return;
  return autonomyStates[a.state];
};
