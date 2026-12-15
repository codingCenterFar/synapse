import { useEffect, useMemo, useState } from 'react';
import type { LayoutInput, LayoutOutput } from './layout';
import { createLayoutCache, layoutKey, type LayoutEngine } from './layout-cache';

export interface LayoutMeasurement {
  nodes: number;
  edges: number;
  algorithmMs: number;
  totalMs: number;
  engine: LayoutEngine;
  cached: boolean;
}

interface LayoutState {
  key: string;
  layout: LayoutOutput | null;
  busy: boolean;
  error: string | null;
  measurement: LayoutMeasurement | null;
}

const cache = createLayoutCache(24);
let idleWorker: Worker | null = null;
let nextRequest = 0;

function takeWorker() {
  if (!idleWorker) return new Worker(new URL('./layout.worker.ts', import.meta.url), { type: 'module' });
  const worker = idleWorker;
  idleWorker = null;
  return worker;
}

function releaseWorker(worker: Worker) {
  worker.onmessage = null;
  worker.onerror = null;
  if (idleWorker) worker.terminate();
  else idleWorker = worker;
}

export function useGraphLayout(input: LayoutInput, attempt = 0) {
  const key = useMemo(() => layoutKey(input), [input]);
  const requestKey = `${key}:${attempt}`;
  const [state, setState] = useState<LayoutState>({ key: '', layout: null, busy: true, error: null, measurement: null });
  useEffect(() => {
    const id = ++nextRequest;
    let worker: Worker | null = null;
    let disposed = false;
    const started = performance.now();
    const success = (layout: LayoutOutput, engine: LayoutEngine, cached: boolean) => {
      if (disposed) return;
      if (!cached) cache.set(key, { layout, engine });
      setState({ key: requestKey, layout, busy: false, error: null, measurement: {
        nodes: input.nodes.length, edges: input.edges.length, algorithmMs: layout.durationMs,
        totalMs: performance.now() - started, engine, cached,
      } });
    };
    const failure = (message: string) => {
      if (!disposed) setState({ key: requestKey, layout: null, busy: false, error: message, measurement: null });
    };

    // React Strict Mode may mount and immediately clean up an effect.
    queueMicrotask(() => {
      if (disposed) return;
      const cached = cache.get(key);
      if (cached) {
        success(cached.layout, cached.engine, true);
        return;
      }
      if (typeof Worker === 'undefined') {
        void import('./layout').then(({ layoutGraph }) => {
          if (!disposed) success(layoutGraph(input), '主线程 / Dagre', false);
        }).catch((error) => failure(String(error)));
        return;
      }
      try {
        worker = takeWorker();
        worker.onmessage = (event: MessageEvent<{ id: number; layout?: LayoutOutput; error?: string }>) => {
          if (disposed || event.data.id !== id) return;
          if (worker) releaseWorker(worker);
          worker = null;
          if (event.data.layout) success(event.data.layout, 'Web Worker / Dagre', false);
          else failure(event.data.error ?? '路线布局失败。');
        };
        worker.onerror = () => {
          worker?.terminate();
          worker = null;
          failure('布局工作线程启动失败，请重试。');
        };
        worker.postMessage({ id, input });
      } catch (error) {
        worker?.terminate();
        worker = null;
        failure(error instanceof Error ? error.message : '布局工作线程不可用。');
      }
    });
    return () => { disposed = true; worker?.terminate(); };
  }, [input, key, requestKey]);

  // A new geometry never sees positions from the previous projection.
  return state.key === requestKey ? state : { key: requestKey, layout: null, busy: true, error: null, measurement: null };
}
