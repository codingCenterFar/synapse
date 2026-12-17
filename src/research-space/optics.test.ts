import { describe, it, expect } from 'vitest';
import { angleTo, boundedZoom, fly, homePan, poseKeys, wheelFactor, type ViewPose } from './optics';

const from: ViewPose = {
  yaw: 0.21,
  pitch: 0.81,
  distance: 46,
  ...homePan,
  x: 0,
  y: 2.6,
  z: 0,
  panX: 1.2,
  panY: -0.27,
  panZ: 1,
  zoom: 1.62,
  split: 0,
  detail: 0,
  envelope: 0,
  grid: 0,
};
const to: ViewPose = {
  ...from,
  ...homePan,
  x: 2,
  y: 1.6,
  z: 0,
  pitch: 0.19,
  yaw: 0.35,
  distance: 14,
  split: 1,
  detail: 1,
  envelope: 1,
  grid: 2,
};
const pivot = { x: 6.4, y: 2, z: 6 };
describe('continuous microscope trajectory', () => {
  it.each([false, true])(
    'can traverse a segment in either direction, including pans and split (reveal %s)',
    (reveal) => {
      const a = { ...from },
        b = { ...to };
      for (let i = 0; i <= 100; i++) {
        const phase = i / 100;
        fly(a, to, { from, pivot, reverse: false, reveal }, phase);
        fly(b, from, { from: to, pivot, reverse: true, reveal }, 1 - phase);
        for (const key of poseKeys) expect(a[key]).toBeCloseTo(b[key], 9);
        if (i === 0) expect(a).toEqual(from);
        if (i === 100) expect(a).toEqual(to);
        expect(a.distance).toBeGreaterThan(0);
      }
    },
  );
  it('takes the short turn after multiple revolutions', () => {
    const start = 12 * Math.PI - 0.1;
    expect(angleTo(start, 0.1) - start).toBeCloseTo(0.2);
  });
  it('keeps the optical distance monotone when approaching a specimen', () => {
    let previous = Infinity;
    const a = { ...from };
    for (let i = 0; i <= 100; i++) {
      fly(a, to, { from, pivot, reverse: false, reveal: false }, i / 100);
      expect(a.distance / a.zoom).toBeLessThanOrEqual(previous);
      previous = a.distance / a.zoom;
    }
  });
  it('limits trackpad spikes, line and page events, and zoom near parts', () => {
    expect(wheelFactor(-2, 1, 640, false)).toEqual(wheelFactor(-32, 0, 640, false));
    for (const mode of [0, 1, 2])
      for (const pinch of [false, true]) {
        expect(wheelFactor(10000, mode, 640, pinch)).toBeGreaterThan(0.8);
        expect(wheelFactor(-10000, mode, 640, pinch)).toBeLessThan(1.25);
      }
    expect(boundedZoom(90, 40)).toBe(3.2);
    expect(boundedZoom(100, 5.4)).toBeCloseTo(5.4 / 4.7);
    expect(boundedZoom(0.01, 18)).toBe(0.52);
  });
});
