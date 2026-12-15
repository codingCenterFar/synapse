import type { LayoutInput, LayoutOutput } from './layout';

export type LayoutEngine = 'Web Worker / Dagre' | '主线程 / Dagre';

export function layoutKey(input: LayoutInput) {
  return JSON.stringify([
    input.direction,
    input.density,
    input.nodes.map(({ id }) => id),
    input.edges.map(({ source, target }) => [source, target]),
  ]);
}

interface CachedLayout {
  layout: LayoutOutput;
  engine: LayoutEngine;
}

export function createLayoutCache(capacity: number) {
  const entries = new Map<string, CachedLayout>();
  return {
    get(key: string) {
      const cached = entries.get(key);
      if (cached) {
        entries.delete(key);
        entries.set(key, cached);
      }
      return cached;
    },
    set(key: string, value: CachedLayout) {
      entries.delete(key);
      entries.set(key, value);
      if (entries.size > capacity) {
        const oldest = entries.keys().next().value;
        if (oldest !== undefined) entries.delete(oldest);
      }
    },
  };
}
