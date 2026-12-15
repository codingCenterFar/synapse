import { describe, expect, it } from 'vitest';
import { createLayoutCache, layoutKey } from './layout-cache';
import { layoutGraph, type LayoutInput } from './layout';

const input: LayoutInput = {
  direction: 'LR',
  density: 'compact',
  nodes: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
  edges: [{ source: 'a', target: 'c' }, { source: 'b', target: 'c' }],
};

describe('geometry layout reuse', () => {
  it('uses structural rather than object identity and distinguishes geometry changes', () => {
    const key = layoutKey(input);
    expect(layoutKey(structuredClone(input))).toBe(key);
    expect(layoutKey({ ...input, direction: 'TB' })).not.toBe(key);
    expect(layoutKey({ ...input, density: 'structure' })).not.toBe(key);
    expect(layoutKey({ ...input, nodes: [...input.nodes].reverse() })).not.toBe(key);
    expect(layoutKey({ ...input, edges: [{ source: 'b', target: 'a' }] })).not.toBe(key);
  });

  it('refreshes recently read entries and bounds retained geometries', () => {
    const cache = createLayoutCache(2);
    const entry = { layout: layoutGraph(input), engine: 'Web Worker / Dagre' } as const;
    cache.set('first', entry);
    cache.set('second', entry);
    expect(cache.get('first')).toBe(entry);
    cache.set('third', entry);
    expect(cache.get('first')).toBe(entry);
    expect(cache.get('second')).toBeUndefined();
    expect(cache.get('third')).toBe(entry);
  });
});
