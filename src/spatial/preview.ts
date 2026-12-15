import { useEffect, useState } from 'react';
import type { PreviewResult, SpatialModel } from './model';

// Exact input order is significant for picking, even for chemically equivalent SMILES.
const cache = new Map<string, SpatialModel>();
interface Job {
  key: string;
  background: boolean;
  listeners: Set<(data: PreviewResult) => void>;
}
const pending: Job[] = [];
let current: Job | undefined;
let worker: Worker | undefined;
let timer: number | undefined;
const unavailable = '三维计算暂不可用，仍可使用二维结构和推理。';

function resetWorker() {
  window.clearTimeout(timer);
  worker?.terminate();
  worker = undefined;
  current = undefined;
}

function next() {
  if (current) return;
  window.clearTimeout(timer);
  const job = pending.shift();
  if (!job) {
    timer = window.setTimeout(resetWorker, 15000);
    return;
  }
  current = job;
  function finish(data: PreviewResult, discard = false) {
    if (!job || current !== job) return;
    window.clearTimeout(timer);
    if (discard) resetWorker();
    else current = undefined;
    if ('model' in data) {
      cache.set(job.key, data.model);
      if (cache.size > 32) cache.delete(cache.keys().next().value!);
    }
    job.listeners.forEach((callback) => callback(data));
    next();
  }
  try {
    worker ??= new Worker(new URL('./conformer.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<PreviewResult>) => finish(event.data);
    worker.onerror = (event) => {
      event.preventDefault();
      finish({ error: unavailable }, true);
    };
    timer = window.setTimeout(() => finish({ error: '生成构象超时，可重试或继续使用二维编辑。' }, true), 15000);
    worker.postMessage(job.key);
  } catch {
    finish({ error: unavailable }, true);
  }
}

function subscribe(key: string, background: boolean, callback: (data: PreviewResult) => void) {
  const cached = cache.get(key);
  if (cached) {
    callback({ model: cached });
    return;
  }
  let job = current?.key === key ? current : pending.find((it) => it.key === key);
  if (!job) {
    job = { key, background, listeners: new Set() };
    if (background) pending.push(job);
    else pending.unshift(job);
  } else if (!background && job.background && job !== current) {
    pending.splice(pending.indexOf(job), 1);
    pending.unshift(job);
    job.background = false;
  }
  job.listeners.add(callback);
  next();
  return () => {
    job.listeners.delete(callback);
    if (job.listeners.size) return;
    if (job === current) {
      // A running conformer search is synchronous inside its worker.
      resetWorker();
      next();
    }
    const i = pending.indexOf(job);
    if (i >= 0) pending.splice(i, 1);
  };
}

export function useConformer(smiles: string, background = false) {
  const [result, setResult] = useState<{ key: string; data: PreviewResult }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!smiles) return;
    let unsubscribe: (() => void) | undefined;
    const delay = window.setTimeout(
      () => {
        unsubscribe = subscribe(smiles, background, (data) => setResult({ key: smiles, data }));
      },
      background ? 290 : 160,
    );
    return () => {
      window.clearTimeout(delay);
      unsubscribe?.();
    };
  }, [smiles, attempt, background]);
  const current = result?.key === smiles ? result.data : null;
  return {
    model: current && 'model' in current ? current.model : cache.get(smiles),
    error: current && 'error' in current ? current.error : null,
    retry: () => {
      setResult(undefined);
      setAttempt((a) => a + 1);
    },
  };
}
