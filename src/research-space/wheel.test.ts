import { describe, expect, it } from 'vitest';
import { LensGate, pixels, confirmWindowMs, quietMs } from './wheel';

function harness(start = 1, edge = 1.85, distance = 35) {
  const gate = new LensGate<string>();
  let zoom = start,
    time = 0;
  const wheel = (delta = -120, ms = 15, x = 10, target: string | undefined = 'A') => {
    time += ms;
    const result = gate.sample(
      { time, x, y: 30, pixels: delta, zoom, distance, edge },
      () => target || undefined,
    );
    if (result.zoom !== undefined) zoom = result.zoom;
    return result;
  };
  const fling = (delta = -120) => {
    for (let i = 0; i < 14; i++) expect(wheel(delta).commit).toBeUndefined();
  };
  return {
    wheel,
    gate,
    fling,
    read: (delay = 0) => gate.read(time + delay),
    zoom: () => zoom,
  };
}
describe('wheel approach and quiet interval', () => {
  it('converts line and page signals to a consistent distance', () => {
    expect(pixels(3, 1, 500)).toBe(48);
    expect(pixels(-2, 2, 600)).toBe(-1200);
  });
  it('slows before the edge and never advances on one prolonged continuous gesture', () => {
    const h = harness();
    const samples = Array.from({ length: 60 }, () => h.wheel(-125, 90).zoom!);
    expect(samples[4] - samples[3]).toBeLessThan(samples[1] - samples[0]);
    expect(h.zoom()).toBeLessThan(1.93);
    expect(h.read()?.state).toBe('braking');
    expect(h.read(quietMs - 1)?.state).toBe('braking');
    expect(h.read(quietMs)?.state).toBe('ready');
    expect(h.wheel(-120, quietMs + 10).commit).toBe('A');
    for (let i = 0; i < 30; i++) expect(h.wheel().zoom).toBeUndefined();
  });
  it('anchors the first hit through the whole stroke and rejects late isolated noise', () => {
    const h = harness();
    h.fling();
    for (const d of [-4, -2, -1, -1]) expect(h.wheel(d, 210).commit).toBeUndefined();
    expect(h.wheel(-1, 430).commit).toBeUndefined();
    for (let i = 0; i < 4; i++) expect(h.wheel(-5, 30, 11, 'B').commit).toBeUndefined();
    expect(h.wheel(-6, 20, 11, 'B').commit).toBe('A');
  });
  it('disarms after idle, movement, cancellation and reversal', () => {
    for (const action of ['idle', 'move', 'clear', 'reverse']) {
      const h = harness();
      h.fling();
      if (action === 'idle') expect(h.read(quietMs + confirmWindowMs + 1)).toBeUndefined();
      if (action === 'move') h.gate.move(40, 30);
      if (action === 'clear') h.gate.clear();
      if (action === 'reverse') h.wheel(50, 500);
      expect(h.wheel(-120, 520).commit).toBeUndefined();
    }
  });
  it('allows zoom out with the same brake, including at the dynamic near limit', () => {
    const h = harness(1, 0.72);
    h.fling(120);
    expect(h.zoom()).toBeGreaterThan(0.68);
    expect(h.read(430)?.direction).toBe('out');
    expect(h.wheel(90, 440).commit).toBe('A');
    const m = harness(1, 2, 5.4);
    m.fling();
    expect(m.zoom()).toBeCloseTo(5.4 / 4.7);
    expect(m.wheel(-90, 460).commit).toBe('A');
  });
  it('does not create a latch for empty scenery even with pauses', () => {
    const h = harness();
    for (let i = 0; i < 12; i++) expect(h.wheel(-140, 450, 0, '').commit).toBeUndefined();
    expect(h.read(900)).toBeUndefined();
  });
  it('never acquires a moving model half way through a background stroke', () => {
    const h = harness();
    h.wheel(-80, 20, 10, '');
    for (let i = 0; i < 16; i++) expect(h.wheel(-80, 15, 11, 'visible now').commit).toBeUndefined();
    expect(h.read(500)).toBeUndefined();
  });
  it('does not let a fling on the first layer repeat into the next', () => {
    const h = harness();
    h.fling();
    expect(h.wheel(-120, quietMs + 10).commit).toBe('A');
    for (let i = 0; i < 30; i++) expect(h.wheel(-120, 85, 11, 'B')).toEqual({});
    expect(h.read(420)).toBeUndefined();
    h.wheel(-120, 420, 11, 'B');
    expect(h.wheel(-120, 420, 11, 'B').commit).toBe('B');
  });
});
