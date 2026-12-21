import type { FormInput } from '../assistant/form-types';
import { pathsForPart } from './device-parts';

export type Anchor = { part: string; at: [number, number, number]; cap?: boolean; side: 'left' | 'right' };
export type Pin = Anchor & { field: FormInput; before: string; after?: string };
export type Projection = { x: number; y: number; visible: boolean };
export type Project = (points: Projection[], width: number, height: number, settled: boolean) => void;
type Change = { id: string; before: string; after: string; path?: string };

// Positions in stations.ts local space. The cap moves separately when a
// station is exploded. Coordinates aren't interchangeable with research CAD.
const stationParts = new Map<string, Anchor[]>([
  [
    'ACT-CPP-Parameters',
    [
      { part: '玻璃柱', at: [-0.46, 1.33, 0.28], side: 'left' },
      { part: '上部接头', at: [0.18, 2.26, 0.24], side: 'right', cap: true },
    ],
  ],
  [
    'ACT-SLP-Filter',
    [
      { part: '滤杯', at: [-0.32, 1.68, 0.66], side: 'left' },
      { part: '上盖', at: [0.22, 2.18, 0.55], side: 'right', cap: true },
    ],
  ],
  [
    'ACT-SLP-Drying',
    [
      { part: '样品托架', at: [-0.49, 0.74, 0.91], side: 'left' },
      { part: '观察窗', at: [0.36, 1.55, 0.93], side: 'right' },
    ],
  ],
  [
    'ACT-FRP-LiquidInput',
    [
      { part: '计量腔', at: [-0.58, 1.11, 0.31], side: 'left' },
      { part: '分配头', at: [0, 2.13, 0.15], side: 'right', cap: true },
    ],
  ],
  [
    'ACT-FRP-SolidInput',
    [
      { part: '料仓', at: [-0.3, 1.99, 0.74], side: 'left' },
      { part: '接收座', at: [0.33, 0.44, 0.37], side: 'right' },
    ],
  ],
  [
    'ACT-FRP-GeneralReact',
    [
      { part: '玻璃腔体', at: [-0.35, 1.43, 0.61], side: 'left' },
      { part: '驱动单元', at: [0.09, 2.36, 0.23], side: 'right', cap: true },
      { part: '控制面板', at: [0.23, 0.44, 0.36], side: 'right' },
    ],
  ],
  [
    'ACT-SLP-Quenching',
    [
      { part: '外层夹套', at: [-0.4, 1.16, 0.57], side: 'left' },
      { part: '上盖', at: [0.17, 2.13, 0.51], side: 'right', cap: true },
    ],
  ],
  [
    'ACT-SLP-Extract',
    [
      { part: '分液腔', at: [-0.23, 1.69, 0.53], side: 'left' },
      { part: '旋塞', at: [0.24, 0.72, 0.09], side: 'right' },
    ],
  ],
  [
    'ACT-REP-TASK',
    [
      { part: '旋转瓶', at: [-0.65, 1.09, 0.45], side: 'left' },
      { part: '冷凝管', at: [0.67, 1.94, 0.32], side: 'right' },
      { part: '承托座', at: [-0.52, 0.47, 0.59], side: 'left' },
    ],
  ],
]);

const summary: Anchor = { part: '操作参数', at: [0, 1.2, 0], side: 'left' };
/** Match projected Y where possible, solving both members of a lane together. */
export function labelCenters(pins: Anchor[], points: Projection[], height: number, h: number) {
  const top = Math.min(26, Math.max(1, height - 2 * h - 12)) + h / 2;
  const bottom = height - h / 2 - 5;
  const gap = h + 6;
  const centers = points.map((point) => Math.max(top, Math.min(bottom, point.y)));
  for (const side of ['left', 'right'] as const) {
    const [a, b] = pins.flatMap((pin, i) => (pin.side === side ? [i] : []));
    if (b === undefined || centers[b] - centers[a] >= gap) continue;
    const mid = Math.min(bottom - gap / 2, Math.max(top + gap / 2, (centers[a] + centers[b]) / 2));
    centers[a] = mid - gap / 2;
    centers[b] = mid + gap / 2;
  }
  return centers;
}
export function pinsFor(code: string, fields: FormInput[], active?: string, changes: Change[] = []) {
  const inputs = new Map(fields.map((f) => [f.id, f]));
  const proposed = new Map(changes.map((c) => [c.path ?? c.id, c]));
  const pins: Pin[] = [];
  const covered = new Set<string>();
  const insert = (anchor: Anchor, keys: string[]) => {
    const key = keys.find((k) => k === active) ?? keys.find((k) => proposed.has(k)) ?? keys[0];
    const field = inputs.get(key);
    if (!field) return;
    const proposal = proposed.get(field.id);
    const before = field.value ? [field.value, field.unit].filter(Boolean).join(' ') : '';
    pins.push({ ...anchor, field, before: proposal?.before ?? before, after: proposal?.after });
  };
  for (const anchor of stationParts.get(code) ?? []) {
    const keys = pathsForPart(code, anchor.part).filter((k) => inputs.has(k));
    keys.forEach((k) => covered.add(k));
    if (keys.length) insert(anchor, keys);
  }
  // Imported extension fields have no known physical location. Use a single
  // operation-level annotation rather than attaching them to arbitrary parts.
  const other = fields.filter((f) => !covered.has(f.id)).map((f) => f.id);
  if (
    other.length &&
    (!pins.length || (active && other.includes(active)) || other.some((k) => proposed.has(k)))
  ) {
    if (pins.length === 3) {
      const spare = pins.findIndex((pin) => pin.after === undefined && pin.field.id !== active);
      pins.splice(spare === -1 ? pins.findIndex((pin) => pin.field.id !== active) : spare, 1);
    }
    const left = pins.filter((pin) => pin.side === 'left').length;
    insert({ ...summary, side: left > pins.length / 2 ? 'right' : 'left' }, other);
  }
  return pins;
}
