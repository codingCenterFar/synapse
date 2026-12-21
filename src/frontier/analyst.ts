import type { Discovery, Marks, Source } from './types';
export function analyze(
  sources: Source[],
  marks: Marks,
  signal: AbortSignal,
  expansions: import('./types').Expansion[],
): Promise<Discovery> {
  return new Promise((ok, bad) => {
    signal.throwIfAborted();
    const task = new Worker(new URL('./analyst.worker.ts', import.meta.url), { type: 'module' });
    const stop = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      task.terminate();
    };
    const abort = () => {
      stop();
      bad(Error('分析已取消'));
    };
    const timer = setTimeout(() => {
      stop();
      bad(Error('分析用时过长，请缩小导入批次。'));
    }, 75000);
    signal.addEventListener('abort', abort, { once: true });
    task.onmessage = ({ data }) => {
      stop();
      if (data.error) bad(Error(data.error));
      else ok(data.data);
    };
    task.onerror = () => {
      stop();
      bad(Error('离线分析引擎不可用，请刷新后再试。'));
    };
    task.postMessage({ sources, marks, expansions });
  });
}
