import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { emptyWorkflow } from '../../src/workflow/adapter';
import { createOperationNode, createPlatformNode } from '../../src/workflow/catalog';
import { DRAFTS_KEY, emptyExperiment } from '../../src/workflow/experiment';
import { createWorkflowStore } from '../../src/workflow/store';

const warmup = 30;
const samples = 100;
const sizeOf = (value: string) => Buffer.byteLength(value);
const summarize = (samples: number[]) => {
  const sorted = [...samples].sort((a, b) => a - b);
  const at = (p: number) => Number(sorted[Math.ceil(p * sorted.length) - 1].toFixed(3));
  return { median: at(0.5), p95: at(0.95) };
};

function draft(index: number, operationCount: number) {
  const workflow = emptyWorkflow(`基准草稿 ${index}`);
  const group = createPlatformNode(3, { x: 10, y: 10 });
  group.height = Math.max(260, 150 + 165 * operationCount);
  group.style = { width: group.width!, height: group.height };
  const operations = Array.from({ length: operationCount }, (_, index) => ({
    ...createOperationNode('ACT-SLP-Filter', { x: 36, y: 70 + 165 * index }),
    parentId: group.id,
    extent: 'parent' as const,
  }));
  return emptyExperiment({ ...workflow, nodes: [group, ...operations] });
}

function run(draftCount: number, operationCount: number, edit: 'metadata' | 'parameter', flatCopy = false) {
  const drafts = Array.from({ length: draftCount }, (_, index) => draft(index, operationCount));
  const active = drafts[0];
  const nodeId = active.document.nodes[1].id;
  const raw = JSON.stringify({ version: 1, activeId: active.document.id, drafts });
  let atomicWrites = 0;
  let stored = raw;
  const store = createWorkflowStore({
    getItem: (key) => key === DRAFTS_KEY ? stored : null,
    setItem: (key, value) => {
      assert.equal(key, DRAFTS_KEY);
      stored = flatCopy ? Buffer.from(value).toString('utf8') : value;
      atomicWrites += 1;
    },
  });
  const latencies: number[] = [];
  const stringifyTimes: number[] = [];
  const encodeTimes: number[] = [];
  let stringifyTime = 0;
  let encodeTime = 0;
  const originalStringify = JSON.stringify;
  const originalEncode = TextEncoder.prototype.encode;
  JSON.stringify = function (...args: Parameters<typeof JSON.stringify>) {
    const start = performance.now();
    try { return originalStringify(...args); }
    finally { stringifyTime += performance.now() - start; }
  };
  TextEncoder.prototype.encode = function (...args: Parameters<TextEncoder['encode']>) {
    const start = performance.now();
    try { return originalEncode.apply(this, args); }
    finally { encodeTime += performance.now() - start; }
  };
  try {
    for (let index = 0; index < warmup + samples; index += 1) {
      const started = performance.now();
      stringifyTime = 0;
      encodeTime = 0;
      if (edit === 'metadata') store.getState().patchMetadata({ owner: `负责人-${index}` });
      else store.getState().setParameter(nodeId, 'timespan', 5 + index);
      const elapsed = performance.now() - started;
      assert.equal(store.getState().storageMessage, '');
      if (index >= warmup) {
        latencies.push(elapsed);
        stringifyTimes.push(stringifyTime);
        encodeTimes.push(encodeTime);
      }
    }
  } finally {
    JSON.stringify = originalStringify;
    TextEncoder.prototype.encode = originalEncode;
  }
  assert.equal(atomicWrites, warmup + samples);
  const persisted = JSON.parse(stored);
  assert.equal(persisted.drafts.length, draftCount);
  assert.deepEqual(persisted.drafts[0].document.edges, active.document.edges);
  if (edit === 'metadata') assert.equal(persisted.drafts[0].metadata.owner, `负责人-${warmup + samples - 1}`);
  else assert.equal(persisted.drafts[0].document.nodes[1].data.parameters.timespan, 4 + warmup + samples);
  return {
    draftCount, operationCount, edit, flatCopy, storedBytes: sizeOf(stored), activeDraftBytes: sizeOf(JSON.stringify(persisted.drafts[0])),
    samples, writesPerEdit: atomicWrites / (warmup + samples),
    latencyMs: summarize(latencies), stringifyMs: summarize(stringifyTimes), encodeMs: summarize(encodeTimes),
  };
}

console.log(JSON.stringify({
  node: process.version, platform: process.platform, arch: process.arch,
  storage: 'Synchronous in-memory Storage. The flat-copy scenario also flattens and copies the saved string at the storage boundary. No browser disk latency.',
  results: [
    run(1, 12, 'metadata'),
    run(8, 75, 'metadata'),
    run(8, 75, 'parameter'),
    run(1, 225, 'metadata'),
    run(1, 225, 'parameter'),
    run(8, 75, 'parameter', true),
  ],
}, null, 2));
