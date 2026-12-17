import { boundedZoom, wheelFactor } from './optics';

export type Direction = 'in' | 'out';
export interface Aim {
  id: string;
  atom?: number;
  anchor?: { index: number; name: string };
}
export interface Destination {
  label: string;
  go: () => void;
}
export interface Gate {
  state: 'braking' | 'ready';
  direction: Direction;
  label: string;
  progress: number;
  x: number;
  y: number;
}
export interface WheelSample {
  time: number;
  x: number;
  y: number;
  pixels: number;
  zoom: number;
  distance: number;
  edge: number;
}
interface Approach<T> {
  target: T;
  direction: Direction;
  x: number;
  y: number;
  edge: number;
  start: number;
  input: number;
  recoil: number;
  last: number;
  reached: boolean;
  second: number;
  confirmAt?: number;
}
export const quietMs = 340,
  confirmWindowMs = 2600;
const drift = 24,
  newStrokeMs = 300,
  impulse = 24;
export function pixels(delta: number, mode: number, height: number) {
  return delta * (mode === 1 ? 16 : mode === 2 ? height : 1);
}

// A brake can only be released by a fresh stroke. Time opens the latch,
// never navigates. Don't infer intent from momentum speed or wheel hardware.
export class LensGate<T> {
  private approach?: Approach<T>;
  private blockedUntil = -Infinity;
  private blank?: { x: number; y: number; time: number; direction: Direction };
  clear() {
    this.approach = undefined;
    this.blank = undefined;
  }
  block(time: number) {
    this.clear();
    this.blockedUntil = time + newStrokeMs;
  }
  move(x: number, y: number) {
    const a = this.approach;
    const start = a ?? this.blank;
    if (start && Math.hypot(x - start.x, y - start.y) > drift) this.clear();
  }
  read(time: number) {
    const a = this.approach;
    if (!a) return;
    const elapsed = time - a.last;
    if (elapsed > quietMs + confirmWindowMs) {
      this.clear();
      return;
    }
    if (!a.reached) return;
    const progress = Math.max(0, Math.min(1, elapsed / quietMs));
    return {
      edge: a.edge,
      recoil: a.recoil,
      remaining: quietMs + confirmWindowMs - elapsed,
      target: a.target,
      x: a.x,
      y: a.y,
      progress,
      direction: a.direction,
      state: progress === 1 ? ('ready' as const) : ('braking' as const),
    };
  }
  sample(
    input: WheelSample,
    resolve: (direction: Direction) => T | undefined,
  ): { zoom?: number; commit?: T } {
    const { time, x, y, pixels: delta, zoom, distance, edge } = input;
    if (time < this.blockedUntil) {
      this.block(time);
      return {};
    }
    this.move(x, y);
    this.read(time);
    const direction = delta < 0 ? 'in' : 'out';
    const sign = direction === 'in' ? 1 : -1;
    if (this.approach && this.approach.direction !== direction) this.clear();
    if (!this.approach) {
      const empty = this.blank && this.blank.direction === direction && time - this.blank.time < newStrokeMs;
      const target = empty ? undefined : resolve(direction);
      if (!target) {
        this.blank = { direction, time, x, y };
        return { zoom: zoom * wheelFactor(delta, 0, 0, false) };
      }
      this.blank = undefined;
      const limit = sign > 0 ? Math.max(zoom, edge) : Math.min(zoom, edge);
      this.approach = {
        target,
        direction,
        x,
        y,
        edge: boundedZoom(limit, distance),
        start: zoom,
        input: 0,
        recoil: 0,
        last: time,
        reached: false,
        second: 0,
      };
    }
    const a = this.approach;
    if (a.reached && time - a.last >= quietMs) {
      // Sparse late packets are not a second gesture. Allow high-resolution
      // wheels to build up a deliberate impulse from many small samples.
      if (a.confirmAt === undefined || time - a.confirmAt > 190) {
        a.second = 0;
        a.confirmAt = time;
      }
      a.second += Math.abs(delta);
      if (a.second < impulse) return {};
      this.block(time);
      return { commit: a.target };
    }
    a.last = time;
    const step = Math.abs(Math.log(wheelFactor(delta, 0, 0, false)));
    a.input += step;
    const range = Math.abs(Math.log(a.edge / a.start));
    const zone = Math.min(0.21, range * 0.48);
    const free = range - zone;
    const damped =
      zone && a.input > free
        ? free + zone * (1 - Math.exp(-(a.input - free) / zone))
        : Math.min(a.input, range);
    // Extra travel is bounded to a few percent even under a wheel fling.
    // Remember intention in input space, not the asymptotic camera position.
    const stretch = 0.032 * (1 - Math.exp(-Math.max(0, a.input - range) * 5));
    a.reached = a.input >= Math.max(0.062, range);
    const next = boundedZoom(a.start * Math.exp(sign * (damped + stretch)), distance);
    a.recoil = sign * (next - a.edge) > 0 ? next - a.edge : 0;
    return { zoom: next };
  }
}
