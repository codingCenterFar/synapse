import { signalOf } from './spatial-station-autonomy';
import { confirms, dispatchInfo } from './spatial-station-dispatch';
import type { StationFrame, StationNode, StationPhase } from './station-types';

export const pageSize = 6;
const statuses: Record<StationPhase, string> = {
  watching: '跟踪',
  received: '实测已到',
  deviation: '出现偏差',
  reviewing: '复盘中',
  planning: '推演中',
  draft: '待审草稿',
  aligned: '已核对',
  blocked: '受阻',
  decision: '待裁决',
  queued: '已排队',
  archived: '已归档',
};
export const stateText = (n: StationNode) =>
  n.paused && n.phase !== 'archived' ? '已暂停' : (statuses[n.phase] ?? n.status);
export const metrics = { yield: '收率', purity: '纯度', cost: '成本', duration: '时长' };
export function tone(n: StationNode) {
  const signal = signalOf(n);
  if (signal && n.autonomy?.state !== 'active') return signal.tone;
  if (n.dispatch) return dispatchInfo[n.dispatch].tone;
  if (n.phase === 'archived' || n.paused) return 'muted';
  if (n.phase === 'decision') return 'amber';
  if (n.phase === 'blocked' || n.phase === 'deviation') return 'alert';
  if (n.phase === 'reviewing' || n.phase === 'planning' || n.phase === 'draft') return 'purple';
  if (n.phase === 'received' || n.phase === 'aligned') return 'teal';
  return 'blue';
}
export const palette = {
  blue: 0x52b6ff,
  purple: 0xb28aff,
  teal: 0x3fe1c1,
  amber: 0xffb449,
  alert: 0xff826e,
  muted: 0x8499b6,
};
export const timestamp = (at: number) =>
  new Date(at).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
export function observation(n: StationNode) {
  const amount = (v: number) => String(v) + (n.unit === '%' ? '%' : ' ' + n.unit);
  if (n.actual !== undefined) return metrics[n.metric] + ' ' + amount(n.actual);
  if (n.steps !== null) return n.steps + ' 条步骤记录';
  return n.status || stateText(n);
}
export const describe = (n: StationNode) =>
  [
    '#' + n.experimentId,
    n.code,
    n.name,
    '第 ' + n.round + ' 轮',
    stateText(n),
    signalOf(n)?.title,
    n.dispatch && dispatchInfo[n.dispatch].title,
    observation(n),
    n.unread ? n.unread + ' 条未读' : '',
  ]
    .filter(Boolean)
    .join(' · ');

// Link by opaque identity only. A reused ACCS experiment number or a gap
// in retained history must never silently join unrelated watches.
export function ancestry(nodes: StationNode[], item?: StationNode) {
  const path: StationNode[] = [];
  const seen = new Set<string>();
  while (item && !seen.has(item.id)) {
    seen.add(item.id);
    path.unshift(item);
    const parent: string | undefined = item.parent;
    item = parent ? nodes.find((n) => n.id === parent) : undefined;
  }
  return path;
}
export function stationPage(frame: StationFrame | undefined, selected?: string, perPage = pageSize) {
  const all = frame?.nodes ?? [];
  const current = all.find((n) => n.id === selected) ?? all.find((n) => n.id === frame?.watchId) ?? all[0];
  const page = current ? Math.floor(all.indexOf(current) / perPage) : 0;
  const items = all.slice(page * perPage, (page + 1) * perPage);
  return {
    all,
    current: current as StationNode | undefined,
    page,
    items,
    pages: Math.ceil(all.length / perPage),
    decisions: all.filter((n) => n.phase === 'decision'),
    unread: all.reduce((a, n) => a + n.unread, 0),
    lineage: ancestry(all, current),
  };
}

export function eventIndexes(frames: StationFrame[], anchor?: string) {
  if (!anchor) return frames.map((_, i) => i);
  const ids = new Set([anchor]);
  const known = new Set<string>(),
    adjacent = new Map<string, Set<string>>();
  function add(a: string, b: string) {
    if (!adjacent.has(a)) adjacent.set(a, new Set());
    adjacent.get(a)!.add(b);
  }
  for (const f of frames)
    for (const n of f.nodes) {
      known.add(n.id);
      if (n.parent) {
        add(n.id, n.parent);
        add(n.parent, n.id);
      }
    }
  // Walk the retained lineage in both directions without connecting
  // watches through the name or a missing parent's experiment ID.
  for (const id of ids) for (const other of adjacent.get(id) ?? []) if (known.has(other)) ids.add(other);
  return frames.flatMap((frame, i) => (ids.has(frame.watchId) ? [i] : []));
}
export interface ViewAngle {
  yaw: number;
  tilt: number;
}
export const neutral: ViewAngle = { yaw: 0, tilt: 0.59 };
export const tilt = (v: number) => Math.max(0.33, Math.min(1.12, v));
export interface Dock {
  x: number;
  y: number;
  z: number;
  r: number;
  station: StationNode;
}
export function stationLayout(width: number, height: number, items: StationNode[], angle: ViewAngle) {
  const compact = width < 530;
  const n = items.length;
  const label = compact ? 21 : 25;
  const cx = n === 1 ? width * 0.635 : width * 0.5;
  const cy = height * 0.525;
  const room = Math.min(height, width * 0.93);
  const maxW = compact ? Math.min(94, width * 0.228) : Math.min(153, width * 0.24);
  const wanted = n === 1 ? Math.min(room * 0.222, width * 0.117) : Math.min(width * 0.089, room * 0.14, 56);
  const slant = 0.86 + 0.14 * Math.sin(angle.tilt);
  const chord = n <= 1 ? Infinity : 2 * Math.sin(Math.PI / n);
  const desiredCore =
    n > 1
      ? Math.min(room * 0.27, width * 0.19, 140)
      : Math.min(room * 0.315, width * (n ? 0.189 : 0.211), 141);
  let r = wanted,
    chip = n === 1 ? Math.max(maxW, wanted * 2 + 17) : maxW,
    rx = 0,
    ry = 0;
  if (n > 1) {
    // Every projected pair on the unit circle is at least one chord apart.
    // Bound each badge + instrument in that metric, including unread halos.
    let best = -Infinity;
    for (let d = wanted; d >= 7; d -= 0.5) {
      const h = 2.82 * d + label;
      const b = (height - h - 13) * slant * 0.5;
      if (b <= h * 0.5 + Math.min(44, room * 0.142)) continue;
      const min = Math.max(2 * d + 14, Math.min(maxW, compact ? 46 : 74));
      for (let w = maxW; w >= min - 0.01; w -= 2) {
        const a = Math.max(1, Math.min((width - w) * 0.5 - 9, height * 1.38));
        if (Math.hypot((w + 4) / a, (h + 4) / b) > chord) continue;
        const quality = d + w * 0.11;
        if (quality > best) {
          r = d;
          chip = w;
          rx = a;
          ry = b;
          best = quality;
        }
        break;
      }
    }
    if (!rx) {
      chip = 46;
      r = 9;
      rx = Math.max(30, width / 2 - 30);
      ry = Math.max(24, height / 2 - 31);
    }
  }
  const yc = height * 0.5 + 0.71 * r - label * 0.5;
  const slots = items.map((station, i) => {
    const start =
      n === 2 && confirms(items[0], items[1])
        ? -Math.PI / 2
        : n === 6
          ? Math.PI / 6
          : n === 4
            ? Math.PI / 4
            : Math.PI / 2;
    const theta = angle.yaw + (Math.PI * 2 * i) / n + start;
    const rear = n === 1 ? 0 : Math.cos(theta);
    const local = r * (0.956 - 0.044 * rear);
    const x = n === 1 ? width * 0.216 : cx + rx * Math.sin(theta);
    const y = height * 0.5 - ry * rear + 0.71 * local - label * 0.5;
    return { station, x, y, r: local, z: -rear * ry * Math.cos(angle.tilt) };
  });
  let core = desiredCore;
  for (const v of slots) {
    const dx = Math.max(0, Math.abs(v.x - cx) - chip * 0.5);
    const dy = Math.max(0, Math.abs(v.y - v.r * 0.71 + label * 0.5 - cy) - v.r * 1.41 - label * 0.5);
    core = Math.min(core, Math.max(12, Math.max(dx, dy) - 4));
  }
  return { width, height, compact, slots, label, chip, core, cx, cy, rx, ry, yc };
}

export function inspectLayout(layout: StationLayout, t: number) {
  if (!t) return layout;
  const { width, height } = layout;
  const x = width * (layout.compact ? 0.192 : 0.26);
  const y = height * 0.555;
  const radius = Math.max(
    9,
    Math.min(height * 0.374, (y - 32) / 0.9, width * (layout.compact ? 0.133 : 0.18), 168),
  );
  return {
    ...layout,
    slots: [],
    cx: layout.cx + (x - layout.cx) * t,
    cy: layout.cy + (y - layout.cy) * t,
    core: layout.core + (radius - layout.core) * t,
  };
}

export function chainPath(dock: Dock, layout: StationLayout) {
  const source = layout.slots.find(
    (s) => s.station.id === dock.station.parent && s.station.id !== dock.station.id,
  );
  if (!source) return;
  const a = source,
    b = dock,
    dx = b.x - a.x,
    dy = b.y - a.y;
  const length = Math.max(1, Math.hypot(dx, dy));
  const distance = (dx * ((a.y + b.y) * 0.5 - layout.cy) - dy * ((a.x + b.x) * 0.5 - layout.cx)) / length;
  const gap = layout.core + 8 - Math.abs(distance);
  const bend = gap > 0 ? gap * 1.4 : -Math.min(22, length * 0.17);
  const k = (bend / length) * (distance >= 0 ? 1 : -1);
  const d =
    'M' +
    a.x +
    ' ' +
    a.y +
    ' C' +
    (a.x + 0.34 * dx - dy * k) +
    ' ' +
    (a.y + 0.34 * dy + dx * k) +
    ' ' +
    (a.x + 0.66 * dx - dy * k) +
    ' ' +
    (a.y + 0.66 * dy + dx * k) +
    ' ' +
    b.x +
    ' ' +
    b.y;
  return { source, d };
}

export type StationLayout = ReturnType<typeof stationLayout>;

// Reserve the full spherical envelope so dragging the model never puts an
// atom behind an experiment's hit area or its label.
export function specimenRadius(layout: StationLayout) {
  const { cx, cy, core, chip, label } = layout;
  let max = Math.min(core * 0.82, (cy - 9) * 0.47);
  for (const { x, y, r } of layout.slots) {
    if (y - r * 2.12 >= cy + 4) continue;
    const gapX = Math.abs(x - cx) - chip / 2 - 4;
    const gapY = cy - y - 0.7 * r - label - 4;
    max = Math.min(max, Math.max(gapX, gapY / 1.98));
  }
  return Math.max(1, max);
}
