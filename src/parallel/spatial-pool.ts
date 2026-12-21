import type { PoolState, PoolReview, PoolEntry } from './pool-types';
import type { ConferenceLayout } from './spatial-council';
import type { Layout } from './spatial-layout';
import type { DirectorPhase, ParallelBranch } from './types';

type Point = { x: number; y: number };
export type Path = [Point, Point, Point, Point];
type Subject = Pick<ParallelBranch, 'id' | 'disposition'> & {
  run: Pick<ParallelBranch['run'], 'revision' | 'status'>;
};
type Node = Point & {
  id: string;
  model: string;
  width: number;
  pinned: boolean;
  state:
    | 'checking'
    | 'waiting'
    | 'failed'
    | 'paused'
    | 'pinned'
    | 'ready'
    | 'excluded'
    | 'chair'
    | 'candidate';
  result?: PoolReview;
  title: string;
  iconX: number;
};
const resultLabels = { gap: '证据缺口', match: '来源一致', conflict: '记录冲突' };
const labels = {
  waiting: '等待复核',
  failed: '复核中断',
  checking: '独立复核中',
  paused: '复核暂停',
  pinned: '常驻复核',
  ready: '待命',
  excluded: '已退出本轮',
  chair: '组队负责人',
  candidate: '候选模型',
};

export function validReceipts(pool: PoolState, branches: Subject[], cycle: number) {
  return pool.reviews.filter(
    (review) =>
      review.cycle === cycle &&
      !pool.core.includes(review.id) &&
      pool.entries.some((e) => e.enabled && e.id === review.id && e.model === review.model) &&
      branches.some(
        (b) =>
          b.id === review.branch &&
          b.run.status === 'complete' &&
          !b.disposition &&
          b.run.revision === review.revision,
      ),
  );
}
export function poolLayout(
  l: Layout,
  pool: PoolState,
  branches: Subject[],
  cycle: number,
  phase?: DirectorPhase,
) {
  const { compact, width, height } = l;
  const reserved = compact ? 6 : 150;
  const entries = pool.entries.filter((e) => e.enabled && !pool.core.includes(e.id));
  const capacity = width - 2 * reserved;
  const n = entries.length;
  const lead = Math.max(60, Math.min(compact ? 85 : 117, capacity - n * 35));
  const step = n ? Math.min(120, (capacity - lead) / n) : 0;
  const x = (width - step * n - lead) / 2;
  const y = compact ? 57 : 26;
  const active = pool.phase === 'checking' && pool.pending?.cycle === cycle ? pool.pending : undefined;
  const paused = phase === 'paused' || phase === 'error' || phase === 'stopped';
  const forming = pool.phase === 'forming' || pool.phase === 'designing';
  function status(e: PoolEntry): Node['state'] {
    if (pool.excluded.includes(e.id)) return 'excluded';
    if (active?.id === e.id) return phase === 'error' ? 'failed' : paused ? 'paused' : 'checking';
    if (pool.waiting.includes(e.id)) return 'waiting';
    if (pool.failures.includes(e.id)) return 'failed';
    if (pool.pinned.includes(e.id)) return 'pinned';
    if (forming) return e.id === pool.chair ? 'chair' : 'candidate';
    return 'ready';
  }
  const reviews = validReceipts(pool, branches, cycle);
  const nodes: Node[] = entries.map((e, i) => {
    const state = status(e);
    const f = n < 2 ? 0 : (i / (n - 1)) * 2 - 1;
    const pos = x + lead + (i + 0.5) * step;
    const result = reviews.find((r) => r.id === e.id);
    const pinned = pool.pinned.includes(e.id);
    const title = [
      e.id,
      e.model,
      pinned && state !== 'pinned' && '常驻',
      labels[state],
      result && '复核 ' + result.branch + ' · ' + resultLabels[result.verification],
    ]
      .filter(Boolean)
      .join(' · ');
    return {
      id: e.id,
      pinned,
      model: e.model,
      x: pos,
      iconX: step >= 47 ? pos - step / 2 + 13 : pos,
      y: y + (f * f - 0.45) * (compact ? 4 : 11),
      width: step - 3,
      state,
      result,
      title,
    };
  });
  const reviewer = nodes.find((m) => m.id === active?.id);
  const available = nodes.filter((m) => m.state === 'ready').length;
  const formingLabel = paused ? '组队暂停' : pool.size ? '组队 ' + pool.size + ' 人' : '自主组队';
  const label = reviewer
    ? reviewer.id + (phase === 'error' ? ' 中断' : paused ? ' 暂停' : ' 复核')
    : forming
      ? formingLabel
      : available
        ? '待命 ' + available
        : '模型池';
  const summary = reviewer
    ? reviewer.title
    : forming
      ? '正在选择核心角色'
      : '核心 ' + pool.core.length + ' · 常驻 ' + pool.pinned.length + ' · 待命 ' + available;
  // Only the newest live review can animate. A stale or invalid receipt
  // cannot revive an earlier path, even if that earlier source is valid.
  const last = pool.reviews.at(-1);
  const returned =
    !active && !forming && last ? nodes.find((m) => m.result === last && m.state !== 'excluded') : undefined;
  const to = returned?.result ? branches.findIndex((b) => b.id === returned.result!.branch) : -1;
  const target = l.cards[to];
  const source = reviewer ?? returned;
  const side = source && source.iconX < l.center.x ? -1 : 1;
  const radius = l.diameter * 0.5;
  const origin = source ? { x: source.iconX, y: source.y } : { x: 0, y: 0 };
  const dock = { x: l.deck.x + side * radius * 1.1, y: l.deck.y - radius * 0.17 };
  const arrival: Path = [
    origin,
    { x: origin.x, y: origin.y + radius * 0.49 },
    { x: l.center.x + side * radius * 1.24, y: l.center.y - radius * 0.43 },
    dock,
  ];
  const end = target && {
    x: target.side < 0 ? target.x + target.w : target.x,
    y: target.y + target.h * 0.46,
  };
  const handoff: Path | undefined = end && [
    dock,
    { x: dock.x + side * radius * 0.38, y: dock.y + radius * 0.56 },
    compact ? { x: width / 2, y: end.y - 32 } : { x: end.x - target.side * radius * 0.37, y: end.y },
    end,
  ];
  const seats = 'table' in l ? (l as ConferenceLayout).table.seats : [];
  const assignments = seats.map(({ x, y }, i) => ({ id: pool.core[i], x, y }));
  return {
    nodes,
    width,
    height,
    reviews,
    assignments,
    dockSize: Math.min(12, Math.max(5, radius * 0.15)),
    head: { x, y, w: lead - 4, label, summary },
    reviewer,
    returned,
    arrival,
    handoff,
    forming,
  };
}
export type PoolProjection = ReturnType<typeof poolLayout>;

// Resolve paths from the previous candidate roster, never by array index.
// Restored studies show occupied seats immediately without replaying a draft.
export function assignmentPaths(before: PoolProjection | undefined, next: PoolProjection) {
  if (!before?.forming || next.forming) return [];
  return next.assignments.flatMap(({ x, y, id }, actor) => {
    const node = before.nodes.find((n) => n.id === id);
    if (!node) return [];
    const side = x < next.width * 0.5 ? -1 : 1;
    const dx = Math.min(80, next.width * 0.1) * side;
    const from = { x: (node.iconX * next.width) / before.width, y: node.y };
    const points: Path = [from, { x: from.x + dx, y: from.y + 40 }, { x: x + dx, y: y - 54 }, { x, y }];
    return [{ id, actor, points }];
  });
}
