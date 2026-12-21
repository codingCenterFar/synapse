import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Goal } from '../assistant/mission/intent';
import { EXAMPLES } from '../data/examples';
import { DEMO_ROUTES } from '../data/routes';
import { readEvidence } from '../evidence/record';
import type { EvidenceBundle } from '../evidence/types';
import type { InferenceOptions, MoleculeInput } from '../types';
import { loadStudy, saveStudy } from './archive-session';
import { MAX_BRANCHES, MAX_ROUNDS } from './decisions';
import { createParallelEngine } from './engine';
import type { ModelIdentity, SelectAction, StudyQuery } from './study-model';

const goal: Goal = {
  target: EXAMPLES[0],
  text: '研究阿司匹林，关注文献覆盖',
  scope: 'full',
  preference: 'score',
  routeSource: 'local',
};
const model: ModelIdentity = { provider: 'local', model: 'Qwen3 1.7B' };
const tick = () => vi.advanceTimersByTimeAsync(0);
type Request = { input: MoleculeInput; options: InferenceOptions };
const assistant = '/__synapse/assistant';

// Fixture transport only. The actual batch validator, scheduler, route ranking,
// evidence client, proposal builder and workflow audit execute for every branch.
// Candidate 2 is the only one with an exact source for every transformation.
function transport(fail?: InferenceOptions['strategy'] | 'all') {
  const searches: Request[] = [];
  const lookups: EvidenceBundle[] = [];
  const respond = (url: string, init: RequestInit) => {
    if (url === '/__synapse/retro') {
      const req: Request = JSON.parse(String(init.body));
      searches.push(req);
      if (fail === 'all' || req.options.strategy === fail)
        return Response.json({ error: '测试服务不可用' }, { status: 503 });
      const example = EXAMPLES.find((t) => t.smiles === req.input.smiles)!;
      const routes = structuredClone(DEMO_ROUTES[example.id]).filter((r) => r.steps <= req.options.maxSteps);
      for (const route of routes) {
        const inputs = route.nodes.filter((n) => n.kind === 'starting');
        for (const input of inputs) input.referenceStock = true;
        route.model = { solved: true, total: inputs.length, matched: inputs.length };
        route.reactions.forEach((r) => (r.prediction = { template: 1, prior: 0.5, filter: 0.75 }));
      }
      return Response.json({
        id: 'batch-' + searches.length,
        createdAt: new Date().toISOString(),
        source: 'api',
        routes,
        model: { name: 'test', version: '1', dataset: 'test', stock: 'fixture', elapsedMs: 1 },
      });
    }
    if (url !== '/__synapse/evidence') throw Error('Unexpected transport ' + url);
    const req: EvidenceBundle = JSON.parse(String(init.body));
    lookups.push(req);
    const match = req.routeId === DEMO_ROUTES.aspirin[1].id;
    return Response.json({
      ...req,
      steps: req.steps.map(({ reactionId }, i) => ({
        reactionId,
        topic: 'private topic',
        model: 'test',
        retrievedAt: new Date().toISOString(),
        literature: 'empty',
        papers: [],
        predictions: [],
        state: match ? 'weak' : 'empty',
        neighbors: match ? 1 : 0,
        patents: match
          ? [{ id: 'US123456' + i, row: i + 1, match: 'exact', similarity: 1, conditions: {} }]
          : [],
      })),
    });
  };
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => respond(url, init));
  return { respond, searches, lookups };
}

type Pending = {
  query: StudyQuery;
  signal: AbortSignal;
  expected?: ModelIdentity;
  resolve: (id: string, identity?: ModelIdentity) => void;
};
function controlled(fail?: Parameters<typeof transport>[0]) {
  const api = transport(fail);
  const pending: Pending[] = [];
  // Resolve even cancelled requests so the stale-decision guard is exercised.
  const select: SelectAction = (query, signal, expected) =>
    new Promise((resolve) => {
      pending.push({
        query,
        signal,
        expected,
        resolve: (choice, identity = model) => resolve({ ...identity, choice }),
      });
    });
  const store = createParallelEngine({ select, dwell: {} });
  const project = () => store.getState().project!;
  const director = () => project().director!;
  const current = () => pending.at(-1)!;
  const menu = () => current().query.choices.map((c) => c.id);
  async function answer(choice: string) {
    expect(current().signal.aborted).toBe(false);
    expect(menu(), current().query.phase + ' choices').toContain(choice);
    current().resolve(choice);
    await tick();
  }
  return { ...store.getState(), ...api, pending, project, director, current, menu, answer };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('location', { hostname: '127.0.0.1' });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('adaptive research director', () => {
  it('takes the sole branch from P1, then grows a literature branch and recommends its better supported candidate', async () => {
    const s = controlled();
    s.start({ ...goal, limit: 2 }, 'agent');
    expect(s.project().branches).toEqual([]);
    expect(s.current().query.phase).toBe('plan');
    await s.answer('P1');
    const [a] = s.project().branches;
    expect(s.project().branches).toHaveLength(1);
    expect(s.current().query.phase).toBe('review');
    expect(s.current().query.summary).toContain('有出处 0/1');
    expect(s.current().expected).toEqual(model);
    await s.answer('ForkA4');
    const [unchanged, b] = s.project().branches;
    expect(unchanged).toBe(a);
    expect(b).toMatchObject({
      id: 'B',
      strategy: 'evidence',
      parentId: 'A',
      parentRevision: 1,
      options: { maxSteps: 2 },
    });
    expect(s.searches).toHaveLength(2);
    expect(s.lookups.filter((r) => r.resultId === b.run.result!.id).map((r) => r.routeId)).toEqual(
      b.run.result!.routes.map((r) => r.id),
    );
    expect(b.run.agentPick).toBe(2);
    expect(b.run.preferred).toBeUndefined();
    expect(readEvidence(b.run.draft!)).toEqual(b.run.bundle);
    expect(b.run.bundle?.routeId).toBe(b.run.result!.routes[1].id);
    expect(s.current().query.summary).toContain('有出处 2/2');
    expect(JSON.stringify(s.current().query)).not.toContain('private topic');
    await s.answer('Keep');
    expect(s.current().query.phase).toBe('recommend');
    await s.answer('PickB');
    const d = s.director();
    expect(d.phase).toBe('complete');
    expect(d.history.map((e) => e.choice)).toEqual(['P1', 'ForkA4', 'Keep', 'PickB']);
    expect(d.recommendation).toMatchObject({ id: 'B', revision: 1 });
    expect(d.recommendation?.reason).toContain('结构匹配专利覆盖 2 步');
    expect(d.recommendation?.reason).toContain('相对 A');
    expect(d.recommendation?.reason).toContain('评分低 6 分');
    expect(d.recommendation?.caveat).toContain('未验证');
  });

  it('executes the P234 policies and keeps each selected reaction linked to its own evidence', async () => {
    const s = controlled();
    s.start(goal, 'agent');
    await s.answer('P234');
    const { branches } = s.project();
    expect(branches.map((b) => b.strategy)).toEqual(['shortest', 'available', 'evidence']);
    expect(s.searches.map((s) => s.options.strategy)).toEqual(['shortest', 'available', 'balanced']);
    expect(branches.map((b) => b.run.ranking?.chosen?.steps)).toEqual([1, 3, 2]);
    expect(s.lookups).toHaveLength(5);
    for (const { run } of branches) {
      expect(run.status).toBe('complete');
      const sources = readEvidence(run.draft!)!;
      expect(sources.resultId).toBe(run.result!.id);
      expect(sources.routeId).toBe(run.ranking!.chosen!.id);
      expect(sources.steps.map((s) => s.reactionId)).toEqual(run.ranking!.chosen!.reactions.map((r) => r.id));
    }
    expect(s.menu().some((c) => c.startsWith('Merge'))).toBe(false);
    expect(() => s.intervene({ kind: 'merge', id: 'A', into: 'B' })).toThrow();
    await s.answer('Keep');
    await s.answer('PickC');
    expect(s.director().recommendation?.id).toBe('C');
  });

  it('merges only equivalent routes, preserves both originals, and unlinks on a review-driven re-ranking', async () => {
    const s = controlled();
    s.start(goal, 'agent');
    await s.answer('P12');
    const [a, b] = s.project().branches;
    await s.answer('MergeBA');
    expect(s.project().branches[1]).toMatchObject({ disposition: 'merged', mergedInto: 'A' });
    expect(s.project().branches[1].run).toBe(b.run);
    expect(s.menu()).not.toContain('MergeBA');
    await s.answer('ShiftA2');
    const [updated, released] = s.project().branches;
    expect(updated.run).toMatchObject({ revision: 2, agentPick: 2, status: 'complete' });
    expect(updated.run.preferred).toBeUndefined();
    expect(updated.run.bundle?.routeId).not.toBe(a.run.bundle?.routeId);
    expect(updated.run.bundle?.resultId).toBe(a.run.result?.id);
    expect(updated.run.draft!.id).not.toBe(a.run.draft!.id);
    expect(released.disposition).toBeUndefined();
    expect(released.run).toBe(b.run);
    expect(s.searches).toHaveLength(2);
    expect(s.lookups).toHaveLength(3);
    await s.answer('Keep');
    await s.answer('PickA');
    expect(s.director().recommendation).toMatchObject({ id: 'A', revision: 2 });
  });

  it('retires a failed branch without losing it, excludes it from recommendations, and permits manual recovery', async () => {
    const s = controlled('available');
    s.start(goal, 'agent');
    await s.answer('P13');
    expect(s.project().branches[1].run.status).toBe('error');
    await s.answer('PruneB');
    expect(s.project().branches[1]).toMatchObject({ disposition: 'retired', run: { status: 'error' } });
    expect(() => s.retry('B')).toThrow();
    await s.answer('Keep');
    expect(s.menu()).toEqual(['PickA']);
    await s.answer('PickA');
    s.intervene({ kind: 'revive', id: 'B' });
    expect(s.director().recommendation).toBeUndefined();
    expect(s.project().branches[1].locked).toBe(true);
    expect(s.menu()).not.toContain('PruneB');
    s.revise('B', { strategy: 'shortest' });
    await tick();
    expect(s.project().branches[1].run).toMatchObject({ status: 'complete', revision: 2 });
    s.intervene({ kind: 'conclude' });
    await s.answer('PickB');
    expect(s.director().recommendation).toMatchObject({ id: 'B', revision: 2 });
  });

  it('protects locked or manually chosen branches from stale reviews and invalidates a pending recommendation on a change of focus', async () => {
    const s = controlled();
    s.start(goal, 'agent');
    await s.answer('P12');
    const review = s.current();
    s.intervene({ kind: 'lock', id: 'B', locked: true });
    expect(review.signal.aborted).toBe(true);
    expect(s.menu()).not.toContain('MergeBA');
    review.resolve('MergeBA');
    await tick();
    expect(s.project().branches[1].disposition).toBeUndefined();
    expect(() => s.intervene({ kind: 'retire', id: 'B' })).toThrow();
    s.revise('B', { preferred: 3 });
    await tick();
    expect(s.project().branches[1]).toMatchObject({ locked: true, run: { preferred: 3, revision: 2 } });
    s.intervene({ kind: 'lock', id: 'B', locked: false });
    expect(s.menu().some((c) => /^(Shift|Prune|Merge)B/.test(c))).toBe(false);
    await s.answer('Keep');
    const previous = s.current();
    s.intervene({ kind: 'focus', text: '更重视文献出处' });
    expect(previous.signal.aborted).toBe(true);
    expect(s.current().query.summary).toContain('更重视文献出处');
    previous.resolve('PickA');
    await tick();
    expect(s.director().recommendation).toBeUndefined();
    s.intervene({ kind: 'conclude' });
    await s.answer('PickB');
    expect(s.director().recommendation).toMatchObject({ id: 'B', revision: 2 });
  });
});

describe('director interruption and decision limits', () => {
  it('lets unaffected siblings finish but waits to review until the individually paused search resumes', async () => {
    const s = controlled();
    let late!: () => void, signal!: AbortSignal;
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const response = s.respond(url, init);
      if (url === '/__synapse/retro' && s.searches.length === 1) {
        signal = init.signal!;
        return new Promise<Response>((resolve) => {
          late = () => resolve(response);
        });
      }
      return response;
    });
    s.start(goal, 'agent');
    await s.answer('P123');
    s.pause('A');
    await tick();
    expect(signal.aborted).toBe(true);
    expect(s.project().branches.map((b) => b.run.status)).toEqual(['paused', 'complete', 'complete']);
    const completed = s.project().branches.slice(1);
    late();
    await tick();
    expect(s.project().branches[0].run.result).toBeUndefined();
    expect(s.pending).toHaveLength(1);
    s.resume('A');
    await tick();
    expect(s.project().branches.slice(1)).toEqual(completed);
    expect(s.project().branches[0].run.result?.id).toBe('batch-4');
    expect(s.current().query.phase).toBe('review');
    expect(s.lookups.map((e) => e.resultId)).not.toContain('batch-1');
    await s.answer('Keep');
    await s.answer('PickA');
    expect(s.director().phase).toBe('complete');
  });
  it('drops late replies after a global pause, stop and target replacement without scheduling obsolete requests', async () => {
    const s = controlled();
    s.start(goal, 'agent');
    const initial = s.current();
    s.pause();
    expect(initial.signal.aborted).toBe(true);
    initial.resolve('P234');
    await tick();
    expect(s.director()).toMatchObject({ phase: 'paused', resumePhase: 'planning' });
    expect(s.project().branches).toEqual([]);
    expect(s.searches).toHaveLength(0);
    s.resume();
    const second = s.current();
    expect(second).not.toBe(initial);
    s.stop();
    expect(second.signal.aborted).toBe(true);
    second.resolve('P1');
    await tick();
    expect(s.director().phase).toBe('stopped');
    expect(s.searches).toHaveLength(0);
    s.start(goal, 'agent');
    await s.answer('P1');
    const old = s.current();
    const id = s.project().id;
    s.start({ ...goal, text: '研究苯', target: EXAMPLES[1] }, 'agent');
    expect(old.signal.aborted).toBe(true);
    old.resolve('ForkA4');
    await tick();
    expect(s.project().id).not.toBe(id);
    expect(s.project().branches).toEqual([]);
    await s.answer('P2');
    await s.answer('Keep');
    const last = s.current();
    s.stop();
    last.resolve('PickA');
    await tick();
    expect(s.director().phase).toBe('stopped');
    expect(s.director().recommendation).toBeUndefined();
    expect(s.searches.map((r) => r.input.smiles)).toEqual([goal.target.smiles, EXAMPLES[1].smiles]);
  });

  it('restores at the review boundary, preserves the selected evidence, and waits for explicit resume', async () => {
    const s = controlled();
    s.start(goal, 'agent');
    await s.answer('P14');
    const old = s.current();
    let raw = '';
    const tab = {
      getItem: () => raw,
      setItem: (_: string, v: string) => {
        raw = v;
      },
    };
    expect(saveStudy(s.project(), tab)).toBeNull();
    const copy = loadStudy(tab)!;
    const evidence = s.project().branches[1].run.bundle;
    const count = s.lookups.length;
    expect(copy.director).toMatchObject({ phase: 'paused', resumePhase: 'reviewing' });
    s.restore(copy);
    expect(old.signal.aborted).toBe(true);
    old.resolve('Keep');
    await tick();
    expect(s.director().phase).toBe('paused');
    expect(s.current()).toBe(old);
    s.resume();
    expect(s.current().query.phase).toBe('review');
    await s.answer('Keep');
    await s.answer('PickB');
    expect(s.lookups).toHaveLength(count);
    expect(s.searches).toHaveLength(2);
    expect(s.project().branches[1].run.bundle).toEqual(evidence);
    expect(saveStudy(s.project(), tab)).toBeNull();
    const complete = loadStudy(tab)!;
    expect(complete.director?.recommendation).toEqual(s.director().recommendation);
    const messages = s.pending.length;
    s.restore(complete);
    await tick();
    expect(s.pending).toHaveLength(messages);
  });

  it('switches directly to recommending when the bounded review budget is exhausted', async () => {
    const s = controlled();
    s.start(goal, 'agent');
    for (const action of ['P1', 'ForkA2', 'MergeBA', 'ForkA3', 'ForkA4']) await s.answer(action);
    expect(s.director().round).toBe(MAX_ROUNDS);
    expect(s.pending.filter((r) => r.query.phase === 'review')).toHaveLength(MAX_ROUNDS);
    expect(s.current().query.phase).toBe('recommend');
    expect(s.menu()).toEqual(['PickA', 'PickC', 'PickD']);
    await s.answer('PickD');
    expect(s.director().phase).toBe('complete');
  });

  it('honors the cumulative branch cap, including retired IDs, and preserves manual children during global pause', async () => {
    const s = controlled();
    s.start(goal, 'agent');
    await s.answer('P1');
    s.pause();
    for (let i = 1; i < MAX_BRANCHES; i++) s.intervene({ kind: 'fork', id: 'A', strategy: 'diverse' });
    expect(
      s
        .project()
        .branches.map((b) => b.id)
        .join(''),
    ).toBe('ABCDEFGH');
    expect(
      s
        .project()
        .branches.slice(1)
        .every((b) => b.locked && b.run.status === 'paused'),
    ).toBe(true);
    expect(s.searches).toHaveLength(1);
    s.resume('B');
    await tick();
    expect(s.searches).toHaveLength(2);
    expect(s.project().branches[1].run.status).toBe('complete');
    expect(
      s
        .project()
        .branches.slice(2)
        .every((b) => b.run.status === 'paused'),
    ).toBe(true);
    s.resume();
    await tick();
    expect(s.searches).toHaveLength(MAX_BRANCHES);
    expect(s.project().branches[7]).toMatchObject({
      parentId: 'A',
      parentRevision: 1,
      run: { status: 'complete' },
    });
    expect(s.project().branches[1].run.agentPick).toBeGreaterThan(1);
    expect(s.menu().some((c) => c.startsWith('Fork'))).toBe(false);
    s.intervene({ kind: 'lock', id: 'B', locked: false });
    s.intervene({ kind: 'retire', id: 'B' });
    expect(() => s.intervene({ kind: 'fork', id: 'A', strategy: 'score' })).toThrow();
    expect(s.project().branches).toHaveLength(MAX_BRANCHES);
    s.intervene({ kind: 'conclude' });
    expect(s.menu()).not.toContain('PickB');
    await s.answer('PickH');
    expect(s.director().recommendation?.id).toBe('H');
  });

  it('rejects an invalid action or provider switch and retries just the interrupted model decision', async () => {
    const s = controlled();
    s.start({ ...goal, text: '研究阿司匹林，开两个分支' }, 'agent');
    expect(s.menu()).not.toContain('P1');
    expect(s.menu()).toContain('P24');
    s.current().resolve('P1');
    await tick();
    expect(s.director()).toMatchObject({ phase: 'error', resumePhase: 'planning' });
    expect(s.searches).toHaveLength(0);
    s.retryDecision();
    await s.answer('P24');
    const first = s.project().branches;
    s.current().resolve('Keep', { provider: 'compatible', model: 'different' });
    await tick();
    expect(s.director()).toMatchObject({ phase: 'error', resumePhase: 'reviewing' });
    s.retryDecision();
    expect(s.current().expected).toEqual(model);
    await s.answer('Keep');
    s.current().resolve('PickH');
    await tick();
    expect(s.director()).toMatchObject({ phase: 'error', resumePhase: 'recommending' });
    expect(s.director().recommendation).toBeUndefined();
    s.retryDecision();
    await s.answer('PickB');
    expect(s.searches).toHaveLength(2);
    expect(s.project().branches).toEqual(first);
  });

  it('publishes no recommendation when every search failed', async () => {
    const s = controlled('all');
    s.start(goal, 'agent');
    await s.answer('P234');
    expect(s.director().phase).toBe('complete');
    expect(s.director().recommendation).toBeUndefined();
    expect(s.director().message).toContain('暂无可推荐');
    expect(s.pending).toHaveLength(1);
    expect(s.lookups).toEqual([]);
  });
});

describe('study model transport', () => {
  it.each(['unknown', 'incomplete', 'duplicate', 'wrong-provider'])(
    'halts before inference on %s model output',
    async (fault) => {
      const request = vi.fn(async (url: string, init: RequestInit) => {
        if (url !== assistant) throw Error('Unexpected inference request');
        if (init.method !== 'POST') return Response.json({ ...model, available: true, local: true });
        const choice = { type: 'decision', text: fault === 'unknown' ? 'P0' : 'P1' };
        const events = [choice];
        if (fault === 'duplicate') events.push(choice);
        if (fault !== 'incomplete') events.push({ type: 'done', text: '' });
        return new Response(events.map((e) => JSON.stringify(e)).join('\n'), {
          headers: {
            'content-type': 'application/x-ndjson',
            'x-synapse-llm': fault === 'wrong-provider' ? 'compatible' : 'local',
          },
        });
      });
      vi.stubGlobal('fetch', request);
      const store = createParallelEngine({ dwell: {} });
      store.getState().start(goal, 'agent');
      await tick();
      expect(request).toHaveBeenCalledTimes(2);
      expect(store.getState().project).toMatchObject({
        branches: [],
        director: { phase: 'error', resumePhase: 'planning', history: [] },
      });
    },
  );
  it('submits the live menus and evidence summary to the selected local model, with no chat transcript or raw records', async () => {
    const { respond } = transport();
    const requests: {
      history: string;
      question: string;
      context: string;
      purpose: string;
      choices: { id: string }[];
    }[] = [];
    const answers = ['P14', 'Keep', 'PickB'];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      if (url !== assistant) return respond(url, init);
      if (init.method !== 'POST') return Response.json({ ...model, available: true, local: true });
      const request = JSON.parse(String(init.body));
      requests.push(request);
      const text = answers.shift();
      return new Response(
        [JSON.stringify({ type: 'decision', text }), JSON.stringify({ type: 'done' })].join('\n'),
        {
          headers: { 'content-type': 'application/x-ndjson', 'x-synapse-llm': 'local' },
        },
      );
    });
    const store = createParallelEngine({ dwell: {} });
    store.getState().start({ ...goal, text: '研究 ' + goal.target.smiles }, 'agent');
    await tick();
    const director = store.getState().project!.director!;
    expect(director).toMatchObject({ ...model, phase: 'complete', recommendation: { id: 'B' } });
    expect(requests.map((r) => JSON.parse(r.context).phase)).toEqual(['plan', 'review', 'recommend']);
    for (const r of requests) {
      expect(r).toMatchObject({ purpose: 'study', history: '' });
      expect(JSON.stringify(r)).not.toContain(goal.target.smiles);
      expect(JSON.stringify(r)).not.toContain('private topic');
    }
    expect(requests[2].choices.map((c) => c.id)).toEqual(['PickA', 'PickB']);
    expect(JSON.parse(requests[1].context).summary).toContain('结构匹配专利覆盖 2 步');
  });

  it('does not send a goal to an official public model or fall back to a fixed study', async () => {
    const request = vi.fn(async () =>
      Response.json({ available: true, local: false, provider: 'deepseek-cloud', model: 'deepseek-chat' }),
    );
    vi.stubGlobal('fetch', request);
    const store = createParallelEngine({ dwell: {} });
    store.getState().start(goal, 'agent');
    await tick();
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith(assistant, expect.not.objectContaining({ method: 'POST' }));
    expect(store.getState().project).toMatchObject({
      branches: [],
      director: { phase: 'error', resumePhase: 'planning' },
    });
  });
});
