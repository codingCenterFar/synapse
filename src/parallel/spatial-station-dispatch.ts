import type { DispatchStage, StationFrame, StationNode } from './station-types';
import type { Dock, StationLayout } from './spatial-station';

// These are discrete server facts. In particular a request, even an
// approved request, is not an experiment or an acknowledgement.
export const dispatchInfo = {
  pending: { title: '待审核', step: 0, tone: 'amber' },
  approved: { title: '审核通过', step: 0, tone: 'teal' },
  sending: { title: '提交中', step: 1, tone: 'blue' },
  uncertain: { title: '回执待确认', step: 2, tone: 'alert' },
  verifying: { title: '核对回执', step: 2, tone: 'purple' },
  linked: { title: '已接续', step: 3, tone: 'teal' },
  rejected: { title: '创建被拒绝', step: 1, tone: 'muted' },
  withdrawn: { title: '已退回', step: 0, tone: 'muted' },
  invalidated: { title: '审核失效', step: 0, tone: 'muted' },
} as const satisfies Record<DispatchStage, { title: string; step: number; tone: string }>;
export const dispatchSteps = ['审核', '提交', '核对', '接续'];

export function reviewable(n: StationNode, historical: boolean) {
  return !historical && !n.paused && n.phase !== 'archived' && n.dispatch === 'pending';
}
export function reviewActivation(n: StationNode, selected: string | undefined, historical: boolean) {
  return selected === n.id && reviewable(n, historical);
}
export function confirms(parent: StationNode, child: StationNode) {
  return (
    parent.dispatch === 'linked' &&
    parent.linkedId === child.experimentId &&
    child.parent === parent.id &&
    child.id !== parent.id &&
    child.experimentId !== parent.experimentId
  );
}
export function verifiedChild(parent: StationNode, nodes: StationNode[]) {
  if (parent.dispatch !== 'linked') return;
  return nodes.find((child) => confirms(parent, child));
}

// Use the explicit parent relationship in this snapshot. No
// placeholder node is ever created from a proposed or returned numeric ID.
export function newBranches(previous?: StationFrame, frame?: StationFrame): string[] {
  if (!previous || !frame || frame.id === previous.id || frame.at < previous.at) return [];
  const before = new Map(previous.nodes.map((n) => [n.id, n]));
  // The joined and linked commits can arrive in separate snapshots.
  // Grow on first confirmation of the edge, not just first sight of a node.
  return frame.nodes
    .filter((child) => {
      if (!child.parent || !before.has(child.parent)) return false;
      const prior = before.get(child.id);
      if (
        prior &&
        (prior.parent !== child.parent ||
          prior.experimentId !== child.experimentId ||
          confirms(before.get(child.parent)!, prior))
      )
        return false;
      return frame.nodes.some((source) => confirms(source, child));
    })
    .map((n) => n.id);
}

export interface TracePoint {
  x: number;
  y: number;
}
export type BranchTrace = { id: string; points: TracePoint[]; path: string };
const tau = Math.PI * 2;

// A verified branch follows an outer rail so that the molecule and all
// station controls stay clear. Off-page parents have no invented location.
export function branchTrace(dock: Dock, l: StationLayout): BranchTrace | undefined {
  const source = l.slots.find((s) => confirms(s.station, dock.station));
  if (!source) return;
  const cx = l.width / 2,
    cy = l.height / 2;
  const rx = Math.max(1, l.width * 0.5 - 8),
    ry = Math.max(1, l.height * 0.5 - 8);
  const angle = (v: Dock) => Math.atan2((v.y - cy) / ry, (v.x - cx) / rx);
  const start = angle(source);
  const diff = angle(dock) - start;
  const span = Math.atan2(Math.sin(diff), Math.cos(diff));
  const sweep =
    Math.abs(span) > Math.PI * 0.84
      ? Math.sin(start + span * 0.5) >= 0
        ? span
        : span - Math.sign(span) * tau
      : span;
  const points: TracePoint[] = [];
  const radius = (v: Dock) => Math.hypot((v.x - cx) / rx, (v.y - cy) / ry);
  const r0 = radius(source),
    r1 = radius(dock);
  for (let k = 0; k <= 72; k++) {
    const t = k / 72,
      a = start + sweep * t;
    const reach = 0.87 + 0.11 * Math.max(0, -Math.sin(a));
    const f = reach + (r0 - reach) * Math.pow(1 - t, 5) + (r1 - reach) * Math.pow(t, 5);
    points.push({ x: cx + rx * Math.cos(a) * f, y: cy + ry * Math.sin(a) * f });
  }
  return { id: dock.station.id, points, path: 'M' + points.map((p) => p.x + ' ' + p.y).join(' L') };
}

export function emergence(elapsed: number) {
  const ratio = (delay: number, ms: number) => {
    const t = Math.min(1, Math.max(0, (elapsed - delay) / ms));
    return t * t * (3 - 2 * t);
  };
  return {
    reach: ratio(0, 705),
    platform: ratio(495, 430),
    station: ratio(666, 540),
    pulse: ratio(790, 690),
  };
}

export function travel(trace: BranchTrace, progress: number) {
  const { points } = trace;
  const length = (i: number) => Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  let total = 0;
  for (let i = 1; i < points.length; i++) total += length(i);
  let remaining = Math.min(1, Math.max(0, progress)) * total;
  for (let i = 1; i < points.length; i++) {
    const distance = length(i);
    if (remaining <= distance && distance) {
      const a = points[i - 1],
        b = points[i],
        f = remaining / distance;
      return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
    }
    remaining -= distance;
  }
  return points[points.length - 1];
}
