import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { audit } from '../assistant/mission/analysis';
import { EXAMPLES } from '../data/examples';
import { DEMO_ROUTES } from '../data/routes';
import { readEvidence } from '../evidence/record';
import type { EvidenceBundle } from '../evidence/types';
import type { InferenceOptions, SynthesisRoute } from '../types';
import { persistWatches, readWatches } from './loop-archive';
import { acceptMonitor, bindWatch } from './loop-policy';
import {
  assemble,
  makeEvidence,
  pathKey,
  policy,
  prepareLoopPlan,
  reviewDeviation,
  seedsFor,
} from './loop-research';
import type { Direction, LoopSeed, MonitorSnapshot, ReviewMember } from './loop-types';
import type { PoolEntry, PoolSkill } from './pool-types';
import type { Consult, CouncilQuery } from './study-model';

const base = DEMO_ROUTES.aspirin;
const goalText = '仅留在本机的初始研究材料';
const synthetic: LoopSeed = {
  target: {
    id: 'ref-' + 'a'.repeat(16),
    projectId: 'internal-study',
    branch: 'A',
    revision: 2,
    resultId: 'internal-result',
    routeId: base[0].id,
    candidate: 1,
    at: 100,
    score: 96,
    availability: 92,
    steps: 1,
    stock: true,
    total: 1,
    covered: 1,
    exact: 0,
    papers: 1,
    patents: 0,
    warnings: 2,
    errors: 0,
    offline: false,
    limit: 3,
    conflict: false,
  },
  goal: {
    text: goalText,
    target: EXAMPLES[0],
    scope: 'full',
    preference: 'score',
    limit: 3,
    routeSource: 'local',
    real: true,
  },
  path: pathKey(base[0]),
};
const entry = (i: number, skill: PoolSkill): PoolEntry => ({
  id: 'P' + i,
  model: 'same-model',
  provider: 'compatible',
  enabled: true,
  skills: [skill],
  deployment: String(i).repeat(32),
  binding: String(i + 4).repeat(32),
  profileId: String(i + 5).repeat(32),
});
const pool = [
  entry(1, 'process'),
  entry(2, 'review'),
  entry(3, 'literature'),
  { ...entry(4, 'planning'), enabled: false },
];
function deviation() {
  const start: MonitorSnapshot = {
    code: 'EX-PRIVATE-7301',
    version: 1,
    experimentId: 7301,
    batchId: 'BATCH-PRIVATE-9',
    status: 'RUNNING',
    terminal: false,
    completedAt: null,
    updatedAt: 100,
    stepTotal: 0,
    steps: [],
    results: [],
    resultState: 'pending',
    forecasts: [
      { metric: 'yield', unit: '%', value: 85, tolerance: 5, forecastAt: 90, source: 'PREDICTION-PRIVATE' },
    ],
  };
  const current = bindWatch({
    targetId: synthetic.target.id,
    snapshot: start,
    metric: 'yield',
    goal: { value: 75, operator: 'gte' },
    auto: true,
    interval: 30,
  });
  return acceptMonitor(current, {
    ...start,
    status: 'COMPLETED',
    terminal: true,
    completedAt: 240,
    updatedAt: 250,
    resultState: 'ready',
    results: [
      {
        recordId: 'OBS-PRIVATE-98',
        updateId: 'V1-PRIVATE-12',
        metric: 'yield',
        unit: '%',
        value: 59,
        observedAt: 220,
        updatedAt: 230,
      },
    ],
  });
}
const signal = new AbortController().signal;
const noop = () => {};
function panel(order: Direction[], overrides: Record<number, object> = {}) {
  const requests: { query: CouncilQuery; poolId?: string; role: string; binding: string }[] = [];
  const frames: ReviewMember[][] = [];
  const ask: Consult = async (query, signal, model) => {
    signal.throwIfAborted();
    const seat = model!.seat!;
    const i = requests.length;
    requests.push({ query, poolId: seat.poolId, role: seat.slot, binding: seat.binding });
    return {
      model: seat.model,
      provider: seat.provider,
      payload: { choice: order[i], text: '独立意见第' + (i + 1) + '项', ...overrides[i] },
    };
  };
  const run = (entries = pool, seed = synthetic, advance: Consult = ask, token = signal) =>
    reviewDeviation(deviation(), seed, entries, [], token, (team) => frames.push(team), advance);
  return { run, requests, frames, ask };
}

// Only the route server and literature index are stubbed. Structure analysis,
// hard constraints, ranking, draft generation and auditing use the real executor.
function services(routes: SynthesisRoute[] = base, controller?: AbortController) {
  const searches: InferenceOptions[] = [],
    lookups: EvidenceBundle[] = [],
    paths: string[] = [];
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    paths.push(path);
    const data = JSON.parse(String(init.body));
    if (path === '/__synapse/retro') {
      searches.push(data.options);
      const candidates = structuredClone(routes);
      for (const route of candidates) {
        const leaves = route.nodes.filter((n) => n.kind === 'starting');
        leaves.forEach((n) => (n.referenceStock = true));
        route.model = { solved: true, matched: leaves.length, total: leaves.length };
        route.reactions.forEach(
          (reaction) => (reaction.prediction = { template: 1, prior: 0.4, filter: 0.8 }),
        );
      }
      return Response.json({
        id: 'test-result-' + searches.length,
        source: 'api',
        createdAt: new Date().toISOString(),
        routes: candidates,
        model: { name: 'fixture', version: '1', stock: 'fixture', dataset: 'test', elapsedMs: 1 },
      });
    }
    if (path !== '/__synapse/evidence') throw Error('不应访问此入口');
    const query: EvidenceBundle = data;
    lookups.push(query);
    controller?.abort();
    // If the selected route is fetched again, simulate the index changing
    // after ranking. The draft must be tied to the evidence used to choose it.
    const exact =
      query.routeId === base[1].id && lookups.filter((x) => x.routeId === query.routeId).length === 1;
    return Response.json({
      ...query,
      steps: query.steps.map(({ reactionId }, i) => ({
        reactionId,
        topic: 'fixture',
        model: 'test',
        retrievedAt: new Date().toISOString(),
        literature: 'empty',
        state: exact ? 'weak' : 'empty',
        neighbors: exact ? 1 : 0,
        papers: [],
        predictions: [],
        patents: exact ? [{ id: 'US12345' + i, row: 1, match: 'exact', similarity: 1, conditions: {} }] : [],
      })),
    });
  });
  return { searches, lookups, paths };
}
beforeEach(() => vi.stubGlobal('location', { hostname: '127.0.0.1' }));
afterEach(() => vi.unstubAllGlobals());

describe('independent review of a recorded deviation', () => {
  it('selects a new reviewer on a tie, then assigns the domain and evidence roles to distinct deployments', () => {
    const prior = entry(1, 'review');
    const candidates = [prior, entry(2, 'review'), entry(3, 'materials'), entry(4, 'literature')];
    const w = deviation();
    const members = assemble({ ...w, binding: { ...w.binding, metric: 'cost' } }, candidates, [
      prior.profileId!,
    ]);
    expect(members.map((m) => [m.id, m.skill])).toEqual([
      ['P2', 'review'],
      ['P3', 'materials'],
      ['P4', 'literature'],
    ]);
    expect(new Set(members.map((m) => m.profile)).size).toBe(members.length);
  });
  it('separates member opinions, chooses the right pool identities and gives the reviewer only the peer evidence on disagreement', async () => {
    const p = panel(['Materials', 'Steps', 'Alternate', 'Evidence']);
    const result = await p.run();
    expect(p.requests.map((r) => [r.poolId, r.role, r.binding])).toEqual([
      ['P2', 'R1', pool[1].binding],
      ['P1', 'R2', pool[0].binding],
      ['P3', 'R3', pool[2].binding],
      ['P2', 'R1', pool[1].binding],
    ]);
    expect(p.frames[0].map((m) => m.state)).toEqual(['active', 'waiting', 'waiting']);
    for (const { query } of p.requests) {
      expect(query.phase).toBe('retrospect');
      expect(query.summary).toContain('59');
      expect(query.summary).toContain('85');
      expect(query.summary).toContain('-26');
      expect(query.summary).toContain('75');
      expect(query.choices.map((c) => c.id).sort()).toEqual(Object.keys(policy).sort());
      expect(JSON.stringify(query)).not.toContain(synthetic.goal.target.smiles);
      expect(JSON.stringify(query)).not.toMatch(/PRIVATE|初始研究材料|internal-study|aspirin|阿司匹林|7301/);
    }
    expect(p.requests.slice(0, 3).every((r) => !r.query.summary.includes('独立意见第'))).toBe(true);
    const review = p.requests.at(-1)!.query.summary;
    expect(review).toContain('独立意见第2项');
    expect(review).toContain('独立意见第3项');
    expect(review).not.toContain('独立意见第1项');
    expect(result.direction).toBe('Evidence');
    expect(result.summary).toContain('独立意见第4项');
    expect(result.team.map((m) => m.choice)).toEqual(['Materials', 'Steps', 'Alternate']);
    expect(result.team.every((m) => m.state === 'done')).toBe(true);
  });
  it('preserves dissent on a majority, with no extra call, and omits alternate paths when structures cannot be compared', async () => {
    const p = panel(['Steps', 'Materials', 'Steps']);
    const { direction, team } = await p.run(pool, { ...synthetic, path: undefined });
    expect(direction).toBe('Steps');
    expect(team[1].choice).toBe('Materials');
    expect(p.requests).toHaveLength(3);
    expect(p.requests.every((r) => !r.query.choices.some((c) => c.id === 'Alternate'))).toBe(true);
    const invalid = panel(['Alternate']);
    await expect(invalid.run(pool, { ...synthetic, path: undefined })).rejects.toThrow();
    expect(invalid.frames.at(-1)![0].state).toBe('error');
  });
  it('excludes withheld opinions from cross-checks and blocks an absent or rebound model', async () => {
    const p = panel(['Steps', 'Evidence', 'Materials'], { 1: { withheld: true, text: '不可信的原始评语' } });
    const result = await p.run(pool.slice(0, 2));
    expect(result.direction).toBe('Materials');
    expect(JSON.stringify(result)).not.toContain('不可信的原始评语');
    expect(p.requests.at(-1)!.query.summary).not.toContain('不可信的原始评语');
    expect(() => assemble(deviation(), [pool[0]], [])).toThrow();
    expect(() => assemble(deviation(), [pool[0], pool[0]], [])).toThrow();
    await expect(
      p.run(pool, synthetic, async () => ({
        provider: 'compatible',
        model: 'wrong-name',
        payload: { choice: 'Steps', text: '无效' },
      })),
    ).rejects.toThrow('身份');
  });
  it('uses the enabled connection when a disabled slot shares its deployment', async () => {
    const p = panel(['Steps', 'Steps']);
    const disabled = { ...pool[1], id: 'P4', binding: 'b'.repeat(32), enabled: false };
    const result = await p.run([disabled, pool[0], pool[1]]);
    expect(result.direction).toBe('Steps');
    expect(p.requests.map((r) => r.poolId)).toEqual(['P2', 'P1']);
    expect(p.requests[0].binding).toBe(pool[1].binding);
  });
  it('marks the reviewer as failed when the final cross-check cannot finish', async () => {
    const p = panel(['Steps', 'Materials']);
    const unavailable: Consult = async (...args) => {
      if (p.requests.length === 2) throw Error('复核中断');
      return p.ask(...args);
    };
    await expect(p.run(pool.slice(0, 2), synthetic, unavailable)).rejects.toThrow('复核中断');
    expect(p.frames.at(-1)!.map((m) => m.state)).toEqual(['error', 'done']);
  });
  it('stops after cancellation even when a model resolves late', async () => {
    const p = panel(['Evidence', 'Evidence']);
    const ctrl = new AbortController();
    const ask: Consult = async (...args) => {
      const response = await p.ask(...args);
      ctrl.abort();
      return response;
    };
    await expect(p.run(pool, synthetic, ask, ctrl.signal)).rejects.toThrow();
    expect(p.requests).toHaveLength(1);
    expect(p.frames.flat().some((m) => m.state === 'done')).toBe(false);
  });
});

describe('evidence-linked next drafts', () => {
  it('selects a permitted alternative before escalating and keeps its evaluated evidence', async () => {
    services();
    const result = await prepareLoopPlan(synthetic, 'Steps', signal, noop, undefined, {
      maxSteps: 12,
      minExact: 100,
      allowSame: false,
    });
    expect(result.target.candidate).toBe(2);
    expect(result.same).toBe(false);
    expect(result.target.exact).toBe(result.target.total);
    expect(result.run.bundle?.routeId).toBe(result.target.routeId);
  });
  it('preserves the original exclusion in both source ranking and structural alternatives', async () => {
    const mock = services();
    const constraint = { mode: 'exclude' as const, name: '苯酚' };
    const constrained = { ...synthetic, goal: { ...synthetic.goal, constraint } };
    const plan = await prepareLoopPlan(constrained, 'Evidence', signal, noop);
    expect(plan.run.goal.constraint).toEqual(constraint);
    expect(plan.target.candidate).toBe(1);
    expect(mock.lookups.every((r) => r.routeId === base[0].id)).toBe(true);
    await expect(prepareLoopPlan(constrained, 'Alternate', signal, noop)).rejects.toThrow('结构不同');
  });
  it.each([
    ['Evidence', 'balanced', 2],
    ['Materials', 'available', 3],
    ['Steps', 'shortest', 1],
    ['Alternate', 'balanced', 2],
  ] as const)(
    'rebuilds %s through the original service and restores a verifiable draft',
    async (direction, strategy, candidate) => {
      const mock = services();
      const stages: string[] = [];
      const plan = await prepareLoopPlan(synthetic, direction, signal, (name) => stages.push(name));
      const { run, target } = plan;
      expect(run.status).toBe('complete');
      expect(run.goal.limit).toBe(synthetic.goal.limit);
      expect(stages.length).toBeGreaterThanOrEqual(6);
      expect(mock.searches).toHaveLength(1);
      expect(mock.searches[0].strategy).toBe(strategy);
      expect(mock.paths.every((path) => ['/__synapse/retro', '/__synapse/evidence'].includes(path))).toBe(
        true,
      );
      expect(target).toMatchObject({
        projectId: plan.id,
        candidate,
        routeId: base[candidate - 1].id,
        errors: 0,
      });
      expect(makeEvidence(plan.id, 'A', run)).toEqual(target);
      expect(readEvidence(run.draft!)).toEqual(run.bundle);
      expect(run.bundle?.routeId).toBe(target.routeId);
      expect(run.bundle?.resultId).toBe(target.resultId);
      expect(audit(run.draft!).errors).toBe(0);
      expect(plan.same).toBe(candidate === 1);
      if (direction === 'Evidence') {
        expect(new Set(mock.lookups.map((r) => r.routeId))).toEqual(new Set(base.map((r) => r.id)));
        expect(target.exact).toBe(target.total);
      }
      const w = { ...deviation(), seed: synthetic, plan, phase: 'draft' as const, decision: direction };
      let raw = '';
      const storage = {
        getItem: () => raw,
        setItem: (_key: string, value: string) => {
          raw = value;
        },
      };
      persistWatches([w], storage);
      const [reopened] = readWatches(storage);
      expect(reopened.plan?.target).toEqual(target);
      expect(audit(reopened.plan!.run.draft!).errors).toBe(0);
      expect(mock.searches).toHaveLength(1);
      const project = {
        id: plan.id,
        goal: run.goal,
        branches: [{ id: 'A', run, name: '复盘', options: plan.options, startedAt: '', updatedAt: '' }],
        startedAt: '',
        updatedAt: '',
      };
      expect(seedsFor(project)[0]).toMatchObject({ target, path: pathKey(base[candidate - 1]) });
    },
  );
  it('uses the original hard limit even if the service returns an ineligible alternate, and refuses a renamed copy', async () => {
    const m = services();
    await expect(
      prepareLoopPlan({ ...synthetic, goal: { ...synthetic.goal, limit: 1 } }, 'Alternate', signal, noop),
    ).rejects.toThrow('结构不同');
    expect(m.lookups).toHaveLength(0);
    const clone = { ...structuredClone(base[0]), id: 'another-route-id', name: '改名的候选' };
    expect(pathKey(clone)).toBe(synthetic.path);
    services([clone]);
    await expect(prepareLoopPlan(synthetic, 'Alternate', signal, noop)).rejects.toThrow('结构不同');
    await expect(
      prepareLoopPlan({ ...synthetic, path: undefined }, 'Alternate', signal, noop),
    ).rejects.toThrow('结构');
  });
  it('does not silently fall back to demonstration data or an empty candidate set', async () => {
    const m = services([]);
    await expect(
      prepareLoopPlan(
        { ...synthetic, goal: { ...synthetic.goal, routeSource: 'demo' } },
        'Steps',
        signal,
        noop,
      ),
    ).rejects.toThrow('真实推理');
    expect(m.paths).toEqual([]);
    await expect(prepareLoopPlan(synthetic, 'Steps', signal, noop)).rejects.toThrow();
    expect(m.lookups).toEqual([]);
  });
  it('aborts evidence ranking before draft generation and honors an already aborted request', async () => {
    const ctrl = new AbortController(),
      m = services(base, ctrl);
    await expect(prepareLoopPlan(synthetic, 'Evidence', ctrl.signal, noop)).rejects.toThrow();
    expect(m.lookups).toHaveLength(1);
    const count = m.paths.length;
    await expect(prepareLoopPlan(synthetic, 'Steps', ctrl.signal, noop)).rejects.toThrow();
    expect(m.paths).toHaveLength(count);
  });
});
