import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Goal } from '../assistant/mission/intent';
import { decision, progress } from '../assistant/mission/engine';
import { answerEvidence, report } from '../assistant/mission/insights';
import { EXAMPLES } from '../data/examples';
import { DEMO_ROUTES } from '../data/routes';
import { readEvidence } from '../evidence/record';
import type { EvidenceBundle } from '../evidence/types';
import { intranetRouteEndpoint } from '../services/network';
import type { InferenceOptions, InferenceResult } from '../types';
import { REVIEW_OPERATION_CODE } from '../workflow/adapter';
import { createParallelEngine } from './engine';

const goal: Goal = { target: EXAMPLES[0], text: '研究阿司匹林', scope: 'full', preference: 'score' };
const local = '/__synapse/retro';
const evidence = '/__synapse/evidence';
const tick = () => vi.advanceTimersByTimeAsync(0);

// Only the transports are stubbed. Exercise the production validators,
// candidate selection, evidence attachment and workflow audit end to end.
function response(url: string, init: RequestInit) {
  const body = JSON.parse(String(init.body));
  if (url === evidence) {
    const { steps } = body as EvidenceBundle;
    return Response.json({
      ...body,
      steps: steps.map(({ reactionId }) => ({
        reactionId,
        topic: '测试题录',
        retrievedAt: '2025-12-01T12:00:00Z',
        literature: 'ok',
        model: 'test',
        neighbors: 0,
        predictions: [],
        patents: [],
        state: 'empty',
        papers: [
          {
            title: '测试',
            journal: '示例',
            year: '2025',
            doi: '10.1234/test',
            url: 'https://doi.org/10.1234/test',
            provider: 'fixture',
          },
        ],
      })),
    });
  }
  if (url !== local && url !== intranetRouteEndpoint) throw Error('Unexpected endpoint');
  const { maxSteps, strategy } = body.options as InferenceOptions;
  const routes = structuredClone(DEMO_ROUTES.aspirin).filter((r) => r.steps <= maxSteps);
  for (const route of routes) {
    const leaves = route.nodes.filter((n) => n.kind === 'starting');
    for (const leaf of leaves) leaf.referenceStock = true;
    route.model = { solved: true, matched: leaves.length, total: leaves.length };
    for (const step of route.reactions) step.prediction = { template: 1, prior: 0.2, filter: 0.8 };
  }
  return Response.json({
    id: 'test-' + strategy,
    createdAt: new Date().toISOString(),
    source: 'api',
    routes,
    model: { name: 'test', version: '1', dataset: 'test', stock: 'fixture', elapsedMs: 1 },
  });
}

function setup() {
  const store = createParallelEngine({ dwell: {} });
  const project = () => store.getState().project!;
  const branch = (id: string) => project().branches.find((b) => b.id === id)!;
  return {
    ...store.getState(),
    project,
    branch,
    start: (value: Goal) => store.getState().start(value, 'fixed'),
  };
}

// Synthetic one-step graphs with a duplicate shape under different IDs.
// The original order deliberately disagrees with the tie-break by score.
async function tiedResponse(url: string, init: RequestInit, otherLibrary = false) {
  const raw = response(url, init);
  if (url === evidence) return raw;
  const batch: InferenceResult = await raw.json();
  if (otherLibrary && batch.id === 'test-available') batch.model!.stock = 'second';
  batch.routes = ['C', 'C', 'CC', 'CCC'].map((smiles, i) => {
    const route = structuredClone(batch.routes[0]);
    route.id = 'fixture-' + i;
    route.name = '测试路线 ' + (i + 1);
    const input = route.nodes.find((n) => n.kind === 'starting')!;
    input.smiles = smiles;
    input.name = '测试结构 ' + (i + 1);
    route.availability = 100;
    route.score = [98, 97, 79, 90][i];
    return route;
  });
  return Response.json(batch);
}

function deferRequests() {
  const requests: { url: string; signal: AbortSignal; resolve: () => void }[] = [];
  vi.stubGlobal(
    'fetch',
    (url: string, init: RequestInit) =>
      new Promise<Response>((resolve) => {
        // Let even an aborted transport deliver a late reply.
        requests.push({ url, signal: init.signal!, resolve: () => resolve(response(url, init)) });
      }),
  );
  return requests;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('location', { hostname: '127.0.0.1' });
  vi.stubEnv('VITE_RETRO_API_URL', 'https://example.invalid/never-contact');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('parallel research', () => {
  it('explores distinct tied paths in score order, records their original ordinals and respects overrides', async () => {
    vi.stubGlobal('fetch', tiedResponse);
    const { start, branch, project, revise, restore } = setup();
    start(goal);
    await tick();
    expect(project().branches.map((b) => b.run.exploration)).toEqual([undefined, 4, 3]);
    const a = branch('A'),
      c = branch('C');
    for (const { run } of [branch('B'), c]) {
      expect(run.status).toBe('complete');
      expect(run.preferred).toBeUndefined();
      expect(run.ranking!.ranked[0]).toBe(run.result!.routes[0]);
      const choice = run.result!.routes[run.exploration! - 1];
      expect(decision(run).chosen).toBe(choice);
      expect(run.bundle?.routeId).toBe(choice.id);
      expect(readEvidence(run.draft!)?.routeId).toBe(choice.id);
      const context = { ...run, progress: progress(run) };
      expect(answerEvidence(context, '为什么选中这条路线？')).toContain('优先探索不同结构');
      expect(report(context)).toContain('自动探索原始第 ' + run.exploration + ' 条');
      expect(report(context)).not.toContain('指定路线');
    }
    revise('B', { preferred: 1 });
    await tick();
    expect(branch('B').run.preferred).toBe(1);
    expect(branch('B').run.exploration).toBeUndefined();
    expect(branch('B').run.ranking!.chosen!.id).toBe(a.run.ranking!.chosen!.id);
    expect(branch('A')).toBe(a);
    expect(branch('C')).toBe(c);
    restore(project());
    expect(branch('C').run.exploration).toBe(3);
    expect(branch('C').run.ranking!.chosen!.id).toBe(c.run.ranking!.chosen!.id);
  });

  it('keeps the leader when no comparable peer is ready or its reference stock differs', async () => {
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => tiedResponse(url, init, true));
    const { start, branch, pause } = setup();
    start(goal);
    pause('A');
    await tick();
    for (const { run } of [branch('B'), branch('C')]) {
      expect(run.status).toBe('complete');
      expect(run.exploration).toBeUndefined();
      expect(run.ranking!.chosen).toBe(run.result!.routes[0]);
    }
  });

  it('excludes paused rank jobs and shares only committed choices with queued rankings', async () => {
    vi.stubGlobal('fetch', tiedResponse);
    const store = createParallelEngine({ dwell: { rank: 500 } });
    const { start, pause } = store.getState();
    start(goal, 'fixed');
    await tick();
    expect(
      store
        .getState()
        .project!.branches.slice(1)
        .every((b) => b.queued),
    ).toBe(true);
    pause('A');
    await vi.advanceTimersByTimeAsync(1200);
    const [a, b, c] = store.getState().project!.branches;
    expect(a.run.status).toBe('paused');
    expect(a.run.ranking).toBeUndefined();
    expect(b.run.ranking!.chosen).toBe(b.run.result!.routes[0]);
    expect(c.run.exploration).toBe(4);
  });

  it('rejects incompatible or ineligible exploration records and never relaxes the primary metric', async () => {
    vi.stubGlobal('fetch', tiedResponse);
    const { start, branch } = setup();
    start(goal);
    await tick();
    const run = branch('B').run;
    for (const exploration of [0, 1, 2, 4.5, 5]) expect(() => decision({ ...run, exploration })).toThrow();
    expect(() => decision({ ...run, preferred: 1 })).toThrow();
    expect(() => decision({ ...run, goal: { ...run.goal, preference: 'score' } })).toThrow();
    expect(() =>
      decision({ ...run, goal: { ...run.goal, constraint: { name: '测试结构 4', mode: 'exclude' } } }),
    ).toThrow();
    const partial = structuredClone(run);
    for (const route of partial.result!.routes.slice(2))
      route.model = { solved: false, matched: 1, total: 2 };
    expect(() => decision(partial)).toThrow();
    const first = partial.result!.routes[0];
    expect(decision({ ...partial, exploration: undefined }, [first]).chosen).toBe(first);
    const lower = structuredClone(branch('C').run);
    lower.result!.routes[2].availability = 99;
    expect(() => decision(lower)).toThrow();
    const longer = structuredClone(run);
    longer.result!.routes[3].steps = 2;
    expect(() => decision(longer)).toThrow();
  });

  it.each([local, intranetRouteEndpoint])(
    'runs independent strategies through %s and attaches only the selected steps',
    async (endpoint) => {
      if (endpoint === intranetRouteEndpoint)
        vi.stubGlobal('document', { documentElement: { dataset: { synapseRouteProvider: 'configured' } } });
      const request = vi.fn(async (url: string, init: RequestInit) => response(url, init));
      vi.stubGlobal('fetch', request);
      const { start, project } = setup();
      start(goal);
      await tick();
      const calls = request.mock.calls;
      expect(calls).toHaveLength(6);
      expect(
        calls
          .filter(([url]) => url === endpoint)
          .map(([, init]) => JSON.parse(String(init.body)).options.strategy),
      ).toEqual(['balanced', 'shortest', 'available']);
      const { branches } = project();
      expect(branches.map(({ run }) => run.ranking?.chosen?.id)).toEqual([
        'aspirin-direct',
        'aspirin-direct',
        'aspirin-convergent',
      ]);
      expect(new Set(branches.map(({ run }) => run.draft?.id)).size).toBe(3);
      for (const { run, options } of branches) {
        expect(run.status).toBe('complete');
        expect(run.result?.routeProvider).toBe(endpoint === local ? 'local' : 'intranet');
        expect(run.result?.id).toBe('test-' + options.strategy);
        expect(run.bundle?.resultId).toBe(run.result?.id);
        expect(run.bundle?.routeId).toBe(run.ranking!.chosen!.id);
        expect(run.bundle?.steps.map((s) => s.reactionId)).toEqual(
          run.ranking!.chosen!.reactions.map((r) => r.id),
        );
        expect(run.bundle?.steps.every((s) => s.papers[0]?.doi === '10.1234/test')).toBe(true);
        expect(readEvidence(run.draft!)).toEqual(run.bundle);
        expect(run.audit!.operations).toHaveLength(run.ranking!.chosen!.steps);
        expect(run.audit!.operations.every((n) => n.data.operationCode === REVIEW_OPERATION_CODE)).toBe(true);
        expect(run.retained).toBeUndefined();
      }
    },
  );

  it('isolates provider failures and unsupported evidence without silently using demo results', async () => {
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      if (url === evidence) return new Response(null, { status: 503 });
      if (JSON.parse(String(init.body)).options.strategy === 'shortest')
        return Response.json({ error: '本机服务繁忙' }, { status: 503 });
      return response(url, init);
    });
    const { start, branch } = setup();
    expect(() => start({ ...goal, routeSource: 'intranet' })).toThrow('未配置');
    start(goal);
    await tick();
    expect(branch('B').run).toMatchObject({ status: 'error', error: '本机服务繁忙' });
    expect(branch('B').run.result).toBeUndefined();
    for (const id of ['A', 'C']) {
      const run = branch(id).run;
      expect(run.status).toBe('complete');
      expect(run.bundle?.steps.every((s) => s.state === 'unavailable' && !s.papers.length)).toBe(true);
      expect(run.logs.evidence).toContain('不可用');
    }
  });

  it('limits service concurrency but overlaps evidence with search and ignores superseded evidence', async () => {
    const pending = deferRequests();
    const { start, branch, revise, stop } = setup();
    start(goal);
    await tick();
    expect(pending).toHaveLength(1);
    expect(branch('B').queued && branch('C').queued).toBe(true);
    pending[0].resolve();
    await tick();
    expect(pending.map((r) => r.url)).toEqual([local, local, evidence]);
    expect(() => revise('A', { preferred: 8 })).toThrow();
    expect(pending[2].signal.aborted).toBe(false);
    revise('A', { preferred: 2 });
    await tick();
    expect(pending[2].signal.aborted).toBe(true);
    expect(pending[3].url).toBe(evidence);
    pending[1].resolve();
    await tick();
    expect(branch('B').queued).toBe(true);
    expect(branch('C').queued).toBe(false);
    pending[3].resolve();
    await tick();
    const run = branch('A').run;
    expect(run.status).toBe('complete');
    expect(run.bundle?.routeId).toBe(run.result!.routes[1].id);
    expect(branch('B').queued).toBe(false);
    pending[2].resolve();
    await tick();
    expect(branch('A').run).toBe(run);
    stop();
  });

  it('suspends and restores running and queued requests without replaying completed stages', async () => {
    const pending = deferRequests();
    const { start, branch, project, pause, resume, restore, stop } = setup();
    start(goal);
    await tick();
    pause('C');
    pending[0].resolve();
    await tick();
    const checkpoint = JSON.parse(JSON.stringify(project()));
    expect(() => restore({ ...checkpoint, branches: [] })).toThrow();
    expect(pending[2].signal.aborted).toBe(false);
    restore(checkpoint);
    expect(project().branches.every((b) => !b.queued && b.run.status === 'paused')).toBe(true);
    expect(pending.slice(1).every((r) => r.signal.aborted)).toBe(true);
    expect(pending).toHaveLength(3);
    resume('A');
    await tick();
    expect(pending[3].url).toBe(evidence);
    stop('A');
    pending[3].resolve();
    await tick();
    expect(branch('A').run.status).toBe('stopped');
    expect(branch('A').run.bundle).toBeUndefined();
    resume();
    expect(pending[4].url).toBe(local);
    expect(branch('C').queued).toBe(true);
    pause();
    expect(pending[4].signal.aborted).toBe(true);
    expect(branch('C').queued).toBe(false);
  });

  it('rejects invalid goals without interruption and discards late results from a superseded study', async () => {
    const pending = deferRequests();
    const { start, branch, project, stop } = setup();
    start(goal);
    await tick();
    const old = project();
    expect(() => start({ ...goal, target: { ...goal.target, smiles: 'CC.O' } })).toThrow();
    expect(() => start({ ...goal, scope: 'structure' })).toThrow();
    expect(project()).toBe(old);
    expect(pending[0].signal.aborted).toBe(false);
    start({ ...goal, target: EXAMPLES[1] });
    await tick();
    expect(project().id).not.toBe(old.id);
    expect(pending[0].signal.aborted).toBe(true);
    pending[0].resolve();
    await tick();
    expect(branch('A').run.goal.target.id).toBe(EXAMPLES[1].id);
    expect(branch('A').run.result).toBeUndefined();
    expect(branch('A').run.stage).toBe('search');
    stop();
  });

  it('cancels pending local stage transitions and resumes one branch without its siblings', async () => {
    const engine = createParallelEngine();
    const { start, pause, resume } = engine.getState();
    const runs = () => engine.getState().project!.branches.map((b) => b.run);
    start({ ...goal, routeSource: 'demo' });
    await vi.advanceTimersByTimeAsync(100);
    pause();
    await vi.advanceTimersByTimeAsync(5000);
    expect(runs().every((r) => r.stage === 'structure' && r.status === 'paused')).toBe(true);
    resume('B');
    await vi.advanceTimersByTimeAsync(5000);
    expect(runs().map((r) => r.status)).toEqual(['paused', 'complete', 'paused']);
  });

  it('only uses fixtures on explicit request, checks precursor constraints, and re-infers changed strategies', async () => {
    const request = vi.fn();
    vi.stubGlobal('fetch', request);
    const { start, branch, revise, pause, resume, retry } = setup();
    start({ ...goal, routeSource: 'demo' });
    await vi.advanceTimersByTimeAsync(5000);
    const { run } = branch('A');
    const sibling = branch('C');
    expect(run.status).toBe('complete');
    expect(run.bundle).toBeUndefined();
    expect(() => revise('A', { constraint: { name: '不存在的前体', mode: 'buy' } })).toThrow('未找到前体');
    expect(() => revise('A', { limit: 13 })).toThrow();
    expect(() => revise('A', { preference: 'available', preferred: 2 })).toThrow('当前推理结果');
    expect(branch('A').run).toBe(run);
    revise('A', { preferred: 1 });
    await tick();
    expect(branch('A').run.delta).toContain('保持不变');
    revise('A', { constraint: { name: '乙酸酐', mode: 'exclude' } });
    await tick();
    expect(branch('A').run.status).toBe('blocked');
    expect(branch('A').run.result).toBe(run.result);
    expect(branch('A').run.draft).toBeUndefined();
    revise('A', { constraint: null, preference: 'available' });
    pause('A');
    revise('A', { limit: 1 });
    expect(branch('A').run.status).toBe('paused');
    expect(branch('A').run.result).toBeUndefined();
    expect(branch('A').options).toMatchObject({ strategy: 'available', maxSteps: 1 });
    resume('A');
    await vi.advanceTimersByTimeAsync(1600);
    const revised = branch('A').run;
    expect(revised.result!.routes).toHaveLength(1);
    expect(revised.result!.id).not.toBe(run.result!.id);
    expect(revised.delta).toContain('步数 0');
    retry('A');
    await vi.advanceTimersByTimeAsync(1600);
    expect(branch('A').run.revision).toBe(revised.revision + 1);
    expect(branch('A').run.result!.id).not.toBe(revised.result!.id);
    expect(branch('A').run.delta).toContain('步数 0');
    expect(branch('C')).toBe(sibling);
    expect(request).not.toHaveBeenCalled();
  });
});
