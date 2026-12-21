import type {
  BranchStage,
  Campaign,
  CampaignBranch as Branch,
  CampaignFrame,
  CampaignMember,
} from './campaign-types';
import { directions } from './loop-types';

export type Lens = 'tree' | 'people' | 'budget';
export const stages: Record<BranchStage, string> = {
  candidate: '候选',
  reserved: '已预留',
  sending: '提交中',
  uncertain: '回执待核',
  verifying: '核对中',
  tracking: '跟踪中',
  measured: '已实测',
  retired: '已淘汰',
  advanced: '已衍生',
  winner: '已达标',
  blocked: '待介入',
};
export const inks = {
  mint: 0x2ef4d5,
  sky: 0x4cabff,
  violet: 0xb199ff,
  amber: 0xffb956,
  muted: 0x7b879c,
  rose: 0xff8093,
};
export const home = { yaw: 0, pitch: 0 };
export type Angle = typeof home;
export const clamp = (x: number, min = 0, max = 1) => Math.min(max, Math.max(min, x));
const confirmed = new Set<BranchStage>(['tracking', 'measured', 'advanced', 'winner', 'retired']);
export function experimentId(b: Branch) {
  return confirmed.has(b.stage) && Number.isSafeInteger(b.experimentId) && b.experimentId! > 0
    ? b.experimentId
    : undefined;
}
export function stageName(b: Branch) {
  if (b.stage === 'retired' || b.stage === 'blocked') return stages[b.stage];
  if (b.stage === 'uncertain' || b.stage === 'verifying') return '候选 · ' + stages[b.stage];
  if (!experimentId(b))
    return b.stage === 'reserved' || b.stage === 'sending' ? '候选 · ' + stages[b.stage] : '候选';
  return stages[b.stage];
}
export const amount = (cents: number) =>
  '¥' + (cents / 100).toLocaleString('zh-CN', { maximumFractionDigits: 2 });
export const labelDirection = (b: Branch) => directions[b.direction]?.replace(/优先|不同/g, '') ?? b.title;
export const readout = (b: Branch, unit: Campaign['unit']) =>
  experimentId(b) && b.actual !== undefined ? b.actual + (unit === '%' ? '%' : ' ' + unit) : undefined;
export const tone = (b: Branch): keyof typeof inks => {
  if (b.stage === 'retired') return 'muted';
  if (b.stage === 'blocked' || b.stage === 'uncertain') return 'rose';
  if (b.stage === 'winner') return 'mint';
  if (b.stage === 'reserved' || b.stage === 'verifying') return 'amber';
  if (b.stage === 'advanced') return 'sky';
  return (
    ({ Evidence: 'mint', Steps: 'violet', Materials: 'sky', Alternate: 'amber' } as const)[b.direction] ??
    'sky'
  );
};
// Roles are assigned per generation. Never relabel a past branch with
// a role currently held by a returning model, or pull a later role into replay.
type PresentedFrame = CampaignFrame & { rosters?: Map<number, CampaignMember[]> };
export function snapshotAt(p: Campaign, index: number): PresentedFrame {
  const frame = p.frames[index] ?? p;
  const rosters = new Map<number, CampaignMember[]>();
  for (let i = index; i >= 0; i--) {
    const f = p.frames[i];
    if (f && !rosters.has(f.round)) rosters.set(f.round, f.team);
  }
  return { ...frame, rosters };
}
export const owner = (f: PresentedFrame, b: Branch) =>
  (f.rosters?.get(b.round) ?? (b.round === f.round ? f.team : [])).find((m) => m.id === b.member);
export function displayBranch(f: CampaignFrame, b: Branch, unit: Campaign['unit']) {
  const id = experimentId(b),
    m = owner(f, b);
  return [
    b.id,
    b.title,
    stageName(b),
    id ? 'ACCS #' + id : '',
    readout(b, unit),
    m?.role,
    b.member,
    b.steps + ' 步',
    amount(b.allocationCents),
  ]
    .filter(Boolean)
    .join(' · ');
}
export function focusBranch(frame: CampaignFrame, selected?: string) {
  const all = frame.branches;
  return (
    all.find((b) => b.id === selected) ??
    all.find((b) => b.stage === 'winner') ??
    all.find((b) => b.round === frame.round && b.stage !== 'retired') ??
    all.at(-1)
  );
}
export function viewOf(f: CampaignFrame, selected: Branch | undefined, at?: number) {
  const rounds = [...new Set(f.branches.map((b) => b.round))].sort((a, b) => a - b);
  const target = at && rounds.includes(at) ? at : rounds.at(-1);
  let end = target;
  if (selected && target !== undefined && selected.round !== target && selected.round !== target - 1)
    end = selected.round;
  const left: Branch[] = [],
    right: Branch[] = [];
  if (end !== undefined) {
    for (const b of f.branches) {
      if (b.round === end - 1) left.push(b);
      if (b.round === end) right.push(b);
    }
  }
  if (end === 1) {
    if (right.length >= 2) left.push(...right.splice(0, 1));
    if (right.length === 2) left.push(...right.splice(-1));
  }
  return { left, right, end, rounds };
}
export interface Point {
  x: number;
  y: number;
  z: number;
}
export interface Tip extends Point {
  id: string;
  branch: Branch;
  sign: number;
  r: number;
  box: { x: number; y: number; w: number; h: number };
}
export type Vein = {
  id: string;
  source?: string;
  points: Point[];
  faint: boolean;
  selected: boolean;
  line: string;
};

function curve(
  id: string,
  knots: Point[],
  source: string | undefined,
  faint: boolean,
  selected: boolean,
): Vein {
  // Sample a Catmull–Rom spline once for the WebGL tubing, moving signal
  // and the exact same projected trajectory on canvases without WebGL.
  const points: Point[] = [];
  for (let segment = 0; segment < knots.length - 1; segment++) {
    const a = knots[Math.max(segment - 1, 0)],
      b = knots[segment],
      c = knots[segment + 1],
      d = knots[Math.min(knots.length - 1, segment + 2)];
    for (let i = 0; i < 12; i++) {
      const t = i / 12;
      const value = (k: keyof Point) =>
        b[k] +
        0.5 *
          t *
          (c[k] - a[k] + t * (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k] + t * (3 * (b[k] - c[k]) + d[k] - a[k])));
      points.push({ x: value('x'), y: value('y'), z: value('z') });
    }
  }
  points.push(knots.at(-1)!);
  return {
    id,
    source,
    points,
    selected,
    faint,
    line: 'M' + points.map((p) => p.x.toFixed(1) + ' ' + p.y.toFixed(1)).join(' L'),
  };
}
export function treeLayout(
  width: number,
  height: number,
  view: ReturnType<typeof viewOf>,
  selected: Branch | undefined,
  angle: Angle,
  zoom: number,
) {
  const compact = width < 600,
    short = height < 320;
  const cx = width * (view.left.length || !view.right.length ? 0.5 : 0.377),
    cy = height * 0.496;
  const focus = !!selected && zoom > 0.001;
  const mx = cx + (width * (compact ? 0.208 : 0.26) - cx) * zoom;
  const my = cy + (height * 0.448 - cy) * zoom;
  const limit = clamp((width - 335) / 600);
  const body = Math.min(height * (short ? 0.274 : 0.289), width * (view.left.length ? 0.174 : 0.196), 152);
  const radius = body + (Math.min(width * (compact ? 0.157 : 0.198), height * 0.312, 173) - body) * zoom;
  const cardTop = Math.min(height * 0.666, Math.max(12, height - (height < 310 ? 87 : 102)));
  const center = { x: mx, y: my, z: 0 };
  const tips: Tip[] = [];
  function group(rows: Branch[], sign: number) {
    const spread = height / rows.length;
    const tiny = spread < 112 || width < 415;
    const labelHeight = tiny ? 23 : compact ? 34 : 42;
    const labelWidth = Math.min(width * 0.291, limit * 34 + 135);
    const orbit = angle.yaw;
    rows.forEach((branch, i) => {
      const hot = branch.id === selected?.id;
      if (focus && !hot) return;
      const t = rows.length === 1 ? 0 : (2 * i) / (rows.length - 1) - 1;
      const depth = Math.sin(t * 1.19 + orbit + (sign < 0 ? 0.55 : -0.28));
      const range = rows.length === 1 ? 0.43 : rows.length === 2 ? 0.537 : 0.656;
      const slotCenter = height * (0.5 + t * range * 0.5);
      const floor = slotCenter + angle.pitch * Math.min(7, 0.033 * spread);
      const x = clamp(
        cx + sign * width * (0.341 - 0.027 * Math.abs(t) + 0.021 * depth),
        labelWidth * 0.5 + 5,
        width - labelWidth * 0.5 - 5,
      );
      const room = spread * (rows.length === 1 ? 0.66 : 1);
      const rr = Math.max(
        5,
        Math.min((room - labelHeight - (tiny && compact ? 7 : 14)) * 0.406, width * 0.088, 58) *
          (1 + 0.046 * depth),
      );
      const y = clamp(
        floor - labelHeight * 0.5 - 2,
        i * spread + rr * 1.1 + 1,
        (i + 1) * spread - rr * 1.1 - labelHeight - (compact ? 4 : 8),
      );
      const focused = hot ? zoom : 0;
      const halfWidth = labelWidth * 0.5;
      const nodeX = x + (width * 0.722 - x) * focused;
      const nodeY = y + (cardTop * 0.548 - y) * focused;
      const r = rr + (Math.min(cardTop * 0.359, width * 0.144, 112) - rr) * focused;
      const gap = compact ? 2 : 6;
      const left = clamp(nodeX - halfWidth, 2, width - labelWidth - 2);
      const top = clamp(nodeY + r * 1.084 + gap, 1, height - labelHeight - 4);
      tips.push({
        id: branch.id,
        branch,
        sign,
        r,
        x: nodeX,
        y: nodeY,
        z: (0.25 + depth) * 77 + focused * 134,
        box: { x: left, y: top, w: labelWidth, h: labelHeight },
      });
    });
  }
  group(view.left, -1);
  group(view.right, 1);
  const veins = tips.map((v) => {
    const src = tips.find((b) => b.id === v.branch.parent && b.branch.round + 1 === v.branch.round);
    const from = src ?? { x: mx, y: my + radius * 0.89, z: -68 };
    const relX = v.x - from.x;
    const along = (u: number) => from.x + relX * u;
    const above = v.y < my;
    const diversion = above ? -1 : 1;
    const distance = Math.abs(v.y - my);
    const junction = above
      ? height * (distance > height * 0.245 ? 0.052 : 0.144)
      : height * (distance > height * 0.245 ? 0.938 : 0.854);
    const arch = clamp(junction, 12, height - 12);
    const heads = src
      ? [
          from,
          { x: along(0.16), y: from.y + (arch - from.y) * 0.72, z: -96 },
          { x: along(0.305), y: arch - diversion * 0.009 * height, z: -150 },
          { x: along(0.5), y: arch, z: -180 },
          { x: along(0.72), y: arch - diversion * 0.01 * height, z: -125 },
          { x: along(0.84), y: arch + (v.y - arch) * 0.29, z: -81 },
          v,
        ]
      : [
          from,
          { x: along(0.29), y: Math.min(height - 15, from.y + radius * 0.125), z: -124 },
          { x: along(0.566), y: from.y + (v.y - from.y) * 0.364, z: -96 },
          { x: along(0.76), y: from.y + (v.y - from.y) * 0.78, z: v.z - 90 },
          v,
        ];
    return curve(
      v.id,
      heads,
      src?.id,
      v.branch.stage === 'retired',
      selected?.id === v.id || selected?.id === src?.id,
    );
  });
  return { width, height, center, radius, tips, veins, compact, short, focus, cardTop };
}
export type TreeLayout = ReturnType<typeof treeLayout>;
