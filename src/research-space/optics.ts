import { MathUtils } from 'three';

export type ViewPose = {
  yaw: number;
  pitch: number;
  x: number;
  y: number;
  z: number;
  distance: number;
  zoom: number;
  panX: number;
  panY: number;
  panZ: number;
  split: number;
  detail: number;
  envelope: number;
  grid: number;
};
export const poseKeys = Object.keys({
  yaw: 0,
  pitch: 0,
  x: 0,
  y: 0,
  z: 0,
  distance: 0,
  zoom: 0,
  panX: 0,
  panY: 0,
  panZ: 0,
  split: 0,
  detail: 0,
  envelope: 0,
  grid: 0,
} satisfies ViewPose) as (keyof ViewPose)[];
export const homePan = { panX: 0, panY: 0, panZ: 0, zoom: 1 };
export const ease = (u: number) => MathUtils.smootherstep(u, 0, 1);
export function angleTo(start: number, end: number) {
  return start + Math.atan2(Math.sin(end - start), Math.cos(end - start));
}
export type Pivot = { x: number; y: number; z: number };
export type Passage = {
  from: ViewPose;
  pivot: Pivot;
  reverse: boolean;
  // The same molecule can appear at the centre of a much wider reaction map.
  // Let the user approach it first, then reveal the surrounding branch.
  reveal: boolean;
};
const mix = MathUtils.lerp;

// Camera distance is logarithmic so travelling through an order of magnitude
// doesn't spend most of the time on the distant end of the trajectory.
export function fly(out: ViewPose, to: ViewPose, path: Passage, phase: number) {
  const { from, pivot, reverse, reveal } = path;
  if (phase <= 0 || phase >= 1) {
    Object.assign(out, phase <= 0 ? from : to);
    return;
  }
  const u = reverse ? 1 - phase : phase;
  const p = ease(u);
  const a = reverse ? to : from,
    b = reverse ? from : to;
  const focus = MathUtils.smoothstep(u, 0.02, 0.59);
  const drift = MathUtils.smoothstep(u, 0.29, 1);
  const arc = Math.sin(Math.PI * p);
  for (const key of poseKeys) out[key] = mix(a[key], b[key], p);
  for (const [axis, pan] of [
    ['x', 'panX'],
    ['y', 'panY'],
    ['z', 'panZ'],
  ] as const) {
    out[axis] = mix(mix(a[axis] + a[pan], pivot[axis], focus), b[axis] + b[pan], drift) - out[pan];
  }
  out.yaw = mix(a.yaw, angleTo(a.yaw, b.yaw), p) + 0.125 * arc;
  out.pitch = mix(a.pitch, b.pitch, p) + arc * (reveal ? 0.103 : 0.044);
  const departure = a.distance / a.zoom,
    destination = b.distance / b.zoom;
  const r = reveal ? MathUtils.smoothstep(u, 0.28, 1) : p;
  const approach = reveal ? Math.sin(Math.PI * MathUtils.smoothstep(u, 0, 0.81)) : arc;
  const d = Math.exp(mix(Math.log(departure), Math.log(destination), r));
  out.distance = out.zoom * d * (1 - (reveal ? 0.22 : 0.055) * approach);
  out.split = mix(a.split, b.split, MathUtils.smoothstep(u, 0.39, 0.98));
  out.envelope = mix(a.envelope, b.envelope, MathUtils.smoothstep(u, 0.35, 0.97));
}

// Mouse wheels report lines/pages on some systems. Cap individual impulses,
// including inertial trackpad bursts. Magnification has no navigation effects.
export function wheelFactor(delta: number, mode: number, height: number, trackpadPinch: boolean) {
  const pixels = delta * (mode === 1 ? 16 : mode === 2 ? height : 1);
  return Math.exp(MathUtils.clamp(-pixels * (trackpadPinch ? 0.008 : 0.00125), -0.195, 0.195));
}

export function boundedZoom(value: number, distance: number) {
  return MathUtils.clamp(value, 0.52, Math.max(1, Math.min(3.2, distance / 4.7)));
}
