// Keep parsing and chemical graph expansion off the station scheduler.
// This worker runs only for explicitly confirmed, authenticated submissions.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';

if (!isMainThread && workerData?.frontier === true) {
  const { verifyFrontier } = await import('./station-kernel.mjs');
  try {
    parentPort.postMessage(verifyFrontier(workerData.seed));
  } catch {
    parentPort.postMessage(null);
  }
}
let busy = false;
export async function reproduce(seed) {
  if (busy) throw Error('busy');
  busy = true;
  try {
    return await new Promise((ok, bad) => {
      const worker = new Worker(new URL(import.meta.url), {
        workerData: { frontier: true, seed },
        resourceLimits: { maxOldGenerationSizeMb: 320 },
      });
      const timer = setTimeout(() => settle(null), 55000);
      function settle(value) {
        clearTimeout(timer);
        void worker.terminate();
        if (value) ok(value);
        else bad(Error('invalid'));
      }
      worker.once('message', settle);
      worker.once('error', () => settle(null));
      worker.once('exit', () => {
        clearTimeout(timer);
        bad(Error('stopped'));
      });
    });
  } finally {
    busy = false;
  }
}
