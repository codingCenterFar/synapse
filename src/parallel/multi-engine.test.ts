import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Goal } from '../assistant/mission/intent';
import { EXAMPLES } from '../data/examples';
import { DEMO_ROUTES } from '../data/routes';
import type { EvidenceBundle } from '../evidence/types';
import { loadStudy, saveStudy } from './archive-session';
import type { Member, SeatRef } from './council-types';
import type { PoolEntry, PoolSkill } from './pool-types';
import { createParallelEngine } from './engine';
import type { Consult, CouncilQuery, ExpectedModel, SelectAction, StudyQuery } from './study-model';

const goal: Goal = {
  target: EXAMPLES[0],
  text: '研究目标，独立比较路径及出处',
  scope: 'full',
  preference: 'score',
  routeSource: 'local',
};
const members: Omit<Member, 'id'>[] = [
  {
    role: '来源核对员',
    brief: '复核专利来源及评分',
    strategy: '出处优先',
    primary: 'exact',
    secondary: 'score',
    weight: 70,
  },
  {
    role: '路线分析员',
    brief: '对比路线长度及原料',
    strategy: '短路径优先',
    primary: 'steps',
    secondary: 'stock',
    weight: 60,
  },
];
const seats: SeatRef[] = [
  { slot: 'R1', binding: '1'.repeat(32), provider: 'compatible', model: 'model-one' },
  { slot: 'R2', binding: '2'.repeat(32), provider: 'compatible', model: 'model-two' },
];
const tick = () => vi.advanceTimersByTimeAsync(0);
type Call = { query: CouncilQuery | StudyQuery; seat: SeatRef; signal: AbortSignal };
type BallotCall = Call & { vote: (choice: string) => void; fail: () => void };

// Use the real scheduler, route ranking, evidence rechecks, draft validation
// and checkpoint codec. Only the external model and data services are faked.
function setup(
  initial = seats,
  options: { pool?: PoolEntry[]; text?: string; gap?: boolean; teamChoice?: string } = {},
) {
  const calls: Call[] = [];
  const pending: BallotCall[] = [];
  let searches = 0,
    lookups = 0;
  let disconnected = '';
  let sourceRevision = 1;
  const record = (query: Call['query'], signal: AbortSignal, expected?: ExpectedModel) => {
    const seat = expected?.seat;
    if (!seat || seat.model !== expected.model || seat.provider !== expected.provider)
      throw Error('调用缺少明确的成员绑定');
    const call = { query, seat, signal };
    calls.push(call);
    return call;
  };
  const consult: Consult = async (query, signal, expected) => {
    const call = record(query, signal, expected);
    const { slot, model, provider } = call.seat;
    if (slot === disconnected) throw Error('连接已过期');
    if (query.phase === 'design')
      return {
        model,
        provider,
        payload: { members: [...members, ...extraRoles].slice(0, query.seatCount ?? members.length) },
      };
    if (query.phase === 'ballot')
      return new Promise((resolve, reject) => {
        pending.push({
          ...call,
          vote: (choice) => resolve({ model, provider, payload: { choice, text: slot + ' 的未公开选票' } }),
          fail: () => reject(Error('成员连接已失效')),
        });
      });
    const choice = query.phase === 'independent' ? (slot === 'R1' ? 'Path2' : 'Path1') : query.choices[0].id;
    return { model, provider, payload: { choice, text: slot + ' 的 ' + query.phase + ' 意见' } };
  };
  const select: SelectAction = async (query, signal, expected) => {
    const {
      seat: { model, provider },
    } = record(query, signal, expected);
    if (query.phase === 'team') {
      const choice = query.question.includes('采购')
        ? 'Squad4'
        : query.question.includes('实验')
          ? 'Squad3'
          : 'Squad2';
      return { provider, model, choice: options.teamChoice ?? choice };
    }
    return { provider, model, choice: 'Keep' };
  };
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    if (url === '/__synapse/retro') {
      const routes = structuredClone(DEMO_ROUTES.aspirin).filter((r) => r.steps <= body.options.maxSteps);
      for (const route of routes) {
        const leaves = route.nodes.filter((n) => n.kind === 'starting');
        leaves.forEach((n) => (n.referenceStock = true));
        route.model = { solved: true, total: leaves.length, matched: leaves.length };
        route.reactions.forEach((r) => (r.prediction = { template: 1, prior: 0.3, filter: 0.8 }));
      }
      return Response.json({
        id: 'batch-' + ++searches,
        source: 'api',
        createdAt: new Date().toISOString(),
        routes,
        model: { name: 'test', version: '1', stock: 'fixture', dataset: 'fixture', elapsedMs: 1 },
      });
    }
    if (url !== '/__synapse/evidence') throw Error('非预期请求');
    lookups++;
    const request: EvidenceBundle = body;
    return Response.json({
      ...request,
      steps: request.steps.map(({ reactionId }, i) => ({
        reactionId,
        topic: 'private source title',
        model: 'test',
        retrievedAt: new Date().toISOString(),
        literature: 'empty',
        papers: [],
        predictions: [],
        state: options.gap ? 'empty' : 'weak',
        neighbors: options.gap ? 0 : 1,
        patents: options.gap
          ? []
          : [{ id: 'US12345' + i, row: sourceRevision, match: 'exact', similarity: 1, conditions: {} }],
      })),
    });
  });
  const store = createParallelEngine({ consult, select, dwell: {} });
  const project = () => store.getState().project!;
  const team = () => project().council!;
  const director = () => project().director!;
  const snapshot = () => {
    let raw = '';
    const tab = {
      getItem: () => raw,
      setItem: (_k: string, v: string) => {
        raw = v;
      },
    };
    expect(saveStudy(project(), tab)).toBeNull();
    const saved = loadStudy(tab);
    expect(saved).toBeDefined();
    return saved!;
  };
  store.getState().start({ ...goal, text: options.text ?? goal.text }, 'council', initial, options.pool);
  const settle = async (a = 'PickA', b = 'PickB') => {
    const pair = pending.slice(-2);
    expect(pair.map((q) => q.seat.slot)).toEqual(['R1', 'R2']);
    pair[1].vote(b);
    await tick();
    expect(team().ballot).toEqual({ phase: 'voting', votes: [] });
    pair[0].vote(a);
    await tick();
    expect(director().phase, director().message).toBe('complete');
    return team().ballot!;
  };
  return {
    ...store.getState(),
    calls,
    pending,
    project,
    team,
    director,
    snapshot,
    settle,
    disconnect(slot: string) {
      disconnected = slot;
    },
    changeSource() {
      sourceRevision++;
    },
    counts: () => ({ searches, lookups }),
  };
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('location', { hostname: '127.0.0.1' });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('independently connected council', () => {
  it('isolates initial reasoning and routes each challenge and verification to the actual speaker', async () => {
    const s = setup();
    await tick();
    expect(s.director().phase, s.director().message).toBe('recommending');
    expect(s.calls[0]).toMatchObject({ seat: seats[0], query: { phase: 'design', seatCount: 2 } });
    for (const [i, seat] of seats.entries()) {
      const turn = s.calls.find((c) => c.query.phase === 'independent' && c.seat.slot === seat.slot)!;
      expect(turn.seat).toEqual(seat);
      expect(turn.query.summary).toContain(members[i].role);
      expect(turn.query.summary).not.toContain(members[1 - i].role);
      expect(JSON.stringify(turn.query)).not.toMatch(/independent 意见|未公开选票|private source title/);
      expect(turn.query.choices.map((c) => c.id)).toContain('Path' + (2 - i));
      expect(s.project().branches[i]).toMatchObject({
        author: seat.slot,
        run: { status: 'complete', agentPick: 2 - i },
        independent: { index: 2 - i, model: seat.model, text: seat.slot + ' 的 independent 意见' },
      });
    }
    const messages = s.team().messages;
    expect(messages.map((m) => m.phase)).toEqual([
      'propose',
      'propose',
      'challenge',
      'verify',
      'challenge',
      'verify',
    ]);
    for (const [i, proposal] of messages.slice(0, 2).entries()) {
      const opponent = seats[1 - i],
        owner = seats[i];
      const challenge = messages[2 + 2 * i],
        verify = messages[3 + 2 * i];
      expect(challenge).toMatchObject({
        speaker: opponent.slot,
        model: opponent.model,
        replyTo: proposal.id,
        branch: proposal.branch,
        revision: proposal.revision,
        target: owner.slot,
      });
      expect(verify).toMatchObject({
        speaker: owner.slot,
        model: owner.model,
        replyTo: challenge.id,
        branch: proposal.branch,
        revision: proposal.revision,
        target: opponent.slot,
      });
      expect(verify.verification).toBeTruthy();
      const challengeCall = s.calls.find(
        (c) => c.query.phase === 'challenge' && c.seat.slot === opponent.slot,
      )!;
      expect(challengeCall.query.summary).toContain(proposal.text);
    }
    expect(s.counts()).toEqual({ searches: 2, lookups: 6 });
    expect(s.calls.find((c) => c.query.phase === 'review')?.seat).toEqual(seats[0]);
    expect(s.calls.some((c) => c.query.phase === 'decide')).toBe(false);
    expect(s.pending.map((c) => c.seat)).toEqual(seats);
    for (const vote of s.pending) {
      expect(vote.query.summary).toContain('已公开的讨论');
      expect(vote.query.summary).not.toContain('未公开选票');
      expect(vote.query.choices.map((c) => c.id)).toEqual(['PickA', 'PickB']);
    }
    await s.settle();
  });
  it('persists a split without recommending, then replays the researcher ruling and rejects stale ballots', async () => {
    const s = setup();
    await tick();
    const split = await s.settle();
    expect(split.phase).toBe('split');
    expect(split.votes.map((v) => [v.speaker, v.model, v.branch, v.revision])).toEqual([
      ['R1', seats[0].model, 'A', 1],
      ['R2', seats[1].model, 'B', 1],
    ]);
    expect(s.director().recommendation).toBeUndefined();
    const count = s.calls.length;
    s.restore(s.snapshot());
    expect(s.team().ballot).toEqual(split);
    expect(() => s.arbitrate(split, 'A', '旧票面')).toThrow();
    const live = s.team().ballot!;
    expect(() => s.arbitrate(live, 'A', '  ')).toThrow();
    expect(() => s.arbitrate(live, 'C', '缺失分支')).toThrow();
    s.arbitrate(live, 'B', '优先核对路径较短的方案');
    expect(() => s.arbitrate(live, 'A', '过期裁决')).toThrow();
    s.restore(s.snapshot());
    expect(s.team().ballot).toMatchObject({
      phase: 'ruled',
      winner: 'B',
      reason: '优先核对路径较短的方案',
      votes: split.votes,
    });
    expect(s.director().recommendation).toMatchObject({ id: 'B', revision: 1 });
    expect(s.director().history.at(-1)).toMatchObject({ actor: 'user', choice: 'PickB' });
    expect(s.calls).toHaveLength(count);
  });
  it('publishes only the complete consensus and refuses a contradictory saved vote', async () => {
    const s = setup();
    await tick();
    const ballot = await s.settle('PickA', 'PickA');
    expect(ballot).toMatchObject({ phase: 'unanimous', winner: 'A' });
    expect(s.director().recommendation?.id).toBe('A');
    expect(() => s.arbitrate(ballot, 'B', '改判')).toThrow();
    const saved = s.snapshot();
    saved.council!.ballot!.votes[0].branch = 'B';
    expect(() => s.restore(saved)).toThrow();
    expect(s.director().recommendation?.id).toBe('A');
  });
  it('stops on invalid seat assignments or a missing independent reply without borrowing the chair', async () => {
    expect(() => setup([seats[0]])).toThrow();
    expect(() => setup([seats[0], { ...seats[1], binding: seats[0].binding }])).toThrow();
    const s = setup();
    s.disconnect('R2');
    await tick();
    expect(s.director().phase).toBe('error');
    expect(s.director().message).toContain('R2');
    expect(s.project().branches[1].run).toMatchObject({ status: 'error', stage: 'rank' });
    expect(
      s.calls
        .filter((c) => c.query.phase === 'independent')
        .map((c) => c.seat.slot)
        .sort(),
    ).toEqual(['R1', 'R2']);
    expect(s.pending).toHaveLength(0);
    expect(s.team().ballot).toBeUndefined();
    expect(s.director().recommendation).toBeUndefined();
    const { searches } = s.counts();
    s.disconnect('');
    s.retryDecision();
    await tick();
    expect(
      s.calls
        .filter((c) => c.query.phase === 'independent')
        .map((c) => c.seat.slot)
        .sort(),
    ).toEqual(['R1', 'R2', 'R2']);
    expect(s.counts().searches).toBe(searches);
    expect((await s.settle()).phase).toBe('split');
  });
  it('discards all private votes on a failed ballot and collects both again on retry', async () => {
    const s = setup();
    await tick();
    s.pending[1].fail();
    await tick();
    expect(s.director().phase).toBe('error');
    expect(s.pending[0].signal.aborted).toBe(true);
    s.pending[0].vote('PickB');
    await tick();
    expect(s.snapshot().council!.ballot?.votes).toEqual([]);
    s.retryDecision();
    await tick();
    expect(s.pending).toHaveLength(4);
    expect((await s.settle('PickA', 'PickA')).winner).toBe('A');
  });
  it('withdraws a ballot for a question addressed to the second member, then reopens both votes', async () => {
    const s = setup();
    await tick();
    const interrupted = s.pending.slice();
    const question = '请核实出处是否覆盖每一步';
    s.post(question, 'R2');
    await tick();
    expect(interrupted.every((v) => v.signal.aborted)).toBe(true);
    const response = s.calls.find((c) => c.query.phase === 'respond')!;
    expect(response.seat).toEqual(seats[1]);
    expect(response.query.question).toBe(question);
    expect(s.pending).toHaveLength(4);
    interrupted.forEach((v) => v.vote('PickB'));
    await tick();
    expect(s.team().ballot).toEqual({ phase: 'voting', votes: [] });
    expect((await s.settle('PickA', 'PickA')).winner).toBe('A');
    const claim = s.team().messages.find((m) => m.phase === 'propose' && m.speaker === 'R1')!;
    s.review(claim.id, 'R2', '复核该提议');
    expect(s.team().ballot).toBeUndefined();
    expect(s.director().recommendation).toBeUndefined();
    await tick();
    expect(s.team().messages.at(-1)).toMatchObject({
      phase: 'verify',
      speaker: 'R2',
      model: seats[1].model,
      reviewOf: claim.id,
    });
    expect(s.pending).toHaveLength(6);
    expect((await s.settle()).phase).toBe('split');
  });
  it('restores an unfinished vote paused and never reuses a partial reply', async () => {
    const s = setup();
    await tick();
    s.pending[0].vote('PickA');
    await tick();
    const saved = s.snapshot();
    expect(saved.council!.ballot).toEqual({ phase: 'voting', votes: [] });
    expect(JSON.stringify(saved)).not.toContain('未公开选票');
    s.restore(saved);
    await tick();
    expect(s.director().phase).toBe('paused');
    expect(s.pending).toHaveLength(2);
    expect(s.pending[1].signal.aborted).toBe(true);
    s.resume();
    await tick();
    expect(s.pending).toHaveLength(4);
    expect((await s.settle('PickB', 'PickB')).winner).toBe('B');
  });
  it('serializes the shared local worker while retaining separate seat bindings', async () => {
    const local = seats.map((seat) => ({ ...seat, provider: 'local' as const, model: 'Qwen3 1.7B' }));
    const s = setup(local);
    await tick();
    expect(s.pending.map((c) => c.seat)).toEqual([local[0]]);
    s.pending[0].vote('PickA');
    await tick();
    expect(s.pending.map((c) => c.seat)).toEqual(local);
    expect(s.pending[1].query.summary).not.toContain('未公开选票');
    s.pending[1].vote('PickB');
    await tick();
    expect(s.snapshot().council!.ballot?.phase).toBe('split');
  });
  it('invalidates a resolved vote and reruns only the rebound member even for the same model name', async () => {
    const s = setup();
    await tick();
    const replacement = { ...seats[1], binding: '3'.repeat(32) };
    expect(() => s.bindSeats([seats[0], replacement])).toThrow();
    const old = await s.settle('PickA', 'PickA');
    const before = s.project().branches[0].run;
    s.bindSeats([seats[0], replacement]);
    expect(s.director().phase).toBe('paused');
    expect(s.director().recommendation).toBeUndefined();
    expect(s.team().ballot).toBeUndefined();
    expect(s.project().branches[1].independent).toBeUndefined();
    expect(s.snapshot().council!.seats).toEqual([seats[0], replacement]);
    s.resume();
    await tick();
    expect(s.counts().searches).toBe(3);
    expect(s.project().branches[0].run).toBe(before);
    expect(s.project().branches[1].run.revision).toBe(2);
    expect(s.calls.filter((c) => c.query.phase === 'independent').at(-1)?.seat).toEqual(replacement);
    expect(s.pending.at(-1)?.seat).toEqual(replacement);
    expect((await s.settle('PickB', 'PickB')).winner).toBe('B');
    expect(s.snapshot().director?.recommendation).toMatchObject({ id: 'B', revision: 2 });
    expect(() => s.arbitrate(old, 'B', '旧票面')).toThrow();
  });
});

const extraRoles: Omit<Member, 'id'>[] = [
  {
    role: '工艺复核员',
    brief: '审查实验支持与条件出处',
    strategy: '实验依据优先',
    primary: 'support',
    secondary: 'coverage',
    weight: 65,
  },
  {
    role: '采购分析员',
    brief: '评估原料可得性和种类',
    strategy: '原料精简',
    primary: 'stock',
    secondary: 'simplicity',
    weight: 55,
  },
];
function entry(n: number, ...skills: PoolSkill[]): PoolEntry {
  return {
    id: 'P' + n,
    model: 'deployment-' + n,
    provider: 'compatible',
    binding: String(n).repeat(32),
    deployment: n.toString(16).padStart(32, '0'),
    skills,
    enabled: true,
  };
}
// Intentionally put the planner last so the test also covers the distinction
// between pool IDs and the assigned R1...Rn debate roles.
const pool = [
  entry(1, 'review', 'literature'),
  entry(2, 'process'),
  entry(3, 'reasoning'),
  entry(4, 'materials'),
  entry(5, 'planning', 'literature'),
];
async function pooled(options: Parameters<typeof setup>[1] = {}) {
  const s = setup([], { pool, ...options });
  await tick();
  const state = () => s.team().pool!;
  const vote = async (...branches: string[]) => {
    const core = state().core;
    const votes = s.pending.filter((v) => !v.signal.aborted && core.includes(v.seat.poolId!));
    expect(votes.map((v) => v.seat.poolId)).toEqual(core);
    votes.forEach((v, i) => v.vote('Pick' + (branches[i] ?? 'A')));
    await tick();
  };
  const guest = () => s.pending.at(-1)!;
  return { ...s, state, vote, guest };
}

describe('automatic teams from a reusable pool', () => {
  it.each([
    ['核对文献和路线', ['P5', 'P3']],
    ['核对文献、路线和实验条件', ['P5', 'P3', 'P2']],
    ['核对文献、路线、实验和采购', ['P5', 'P3', 'P2', 'P4']],
  ] as const)('uses the chair decision and maps specialties to distinct roles for %s', async (text, core) => {
    const s = await pooled({ text });
    expect(s.director().phase, s.director().message).toBe('recommending');
    expect(s.calls.slice(0, 2).map((c) => [c.query.phase, c.seat.poolId, c.seat.slot])).toEqual([
      ['team', 'P5', 'R1'],
      ['design', 'P5', 'R1'],
    ]);
    expect(s.calls[0].query.choices.map((c) => c.id)).toEqual(['Squad2', 'Squad3', 'Squad4']);
    expect(s.calls[1].query).toMatchObject({ seatCount: core.length, question: text });
    expect(s.state()).toMatchObject({ chair: 'P5', size: core.length, core });
    expect(s.team().seats?.map((s) => s.poolId)).toEqual(core);
    for (const [i, id] of core.entries()) {
      const actor = pool.find((p) => p.id === id)!;
      expect(s.team().seats![i]).toMatchObject({
        slot: 'R' + (i + 1),
        poolId: id,
        model: actor.model,
        binding: actor.binding,
      });
      expect(s.project().branches[i].independent?.model).toBe(actor.model);
    }
    expect(s.calls.every((c) => core.some((id) => id === c.seat.poolId))).toBe(true);
    s.managePool({ kind: 'auto', value: false });
    await tick();
    await s.vote();
    expect(s.snapshot().council?.pool?.core).toEqual(core);
  });
  it('limits the chair menu to distinct enabled models and refuses an out-of-menu result', async () => {
    const enabled = pool.slice(2);
    const two = enabled.map((e) => (e.id === 'P4' ? { ...e, enabled: false } : e));
    const s = await pooled({ pool: two, teamChoice: 'Squad3' });
    expect(s.calls[0].query.choices.map((c) => c.id)).toEqual(['Squad2']);
    expect(s.director().phase).toBe('error');
    expect(s.calls).toHaveLength(1);
    expect(s.counts().searches).toBe(0);
    expect(() => setup([], { pool: [pool[0], { ...pool[1], deployment: pool[0].deployment }] })).toThrow();
  });
  it('invites an unused reviewer on disagreement and resumes only that review after a paused reload', async () => {
    const s = await pooled();
    await s.vote('A', 'B');
    const invitation = s.state().pending!;
    expect(invitation).toMatchObject({ id: 'P1', cause: 'split' });
    expect(s.guest().seat).toMatchObject({ poolId: 'P1', binding: pool[0].binding });
    expect(s.guest().query.summary).not.toContain('未公开选票');
    expect(s.team().ballot?.votes).toHaveLength(2);
    expect(() => s.arbitrate(s.team().ballot!, 'A', '等待独立复核')).toThrow();
    const original = s.guest(),
      before = s.counts(),
      n = s.calls.length;
    s.pause();
    expect(original.signal.aborted).toBe(true);
    s.restore(s.snapshot());
    await tick();
    expect(s.state().pending).toEqual(invitation);
    expect(s.director().phase).toBe('paused');
    expect(s.calls).toHaveLength(n);
    s.resume();
    await tick();
    expect(s.calls).toHaveLength(n + 1);
    expect(s.guest().seat.poolId).toBe('P1');
    original.vote('PickA');
    await tick();
    expect(s.state().reviews).toEqual([]);
    s.guest().vote('PickB');
    await tick();
    expect(s.counts()).toEqual({ ...before, lookups: before.lookups + 1 });
    expect(s.state().reviews).toHaveLength(1);
    expect(s.state().reviews[0]).toMatchObject({
      id: 'P1',
      cause: 'split',
      branch: 'B',
      revision: 1,
      model: pool[0].model,
    });
    expect(s.snapshot().council!.ballot?.phase).toBe('split');
    expect(s.director().recommendation).toBeUndefined();
  });
  it('lets a dissenting reviewer reopen a unanimous recommendation without changing the original ballots', async () => {
    const s = await pooled({ gap: true });
    await s.vote();
    expect(s.state().pending).toMatchObject({ id: 'P1', cause: 'gap' });
    expect(s.director().recommendation).toBeUndefined();
    const votes = s.team().ballot!.votes;
    expect(votes.every((v) => v.branch === 'A')).toBe(true);
    s.guest().vote('PickB');
    await tick();
    expect(s.team().ballot).toMatchObject({ phase: 'split', votes });
    expect(s.state().reviews[0]).toMatchObject({ id: 'P1', branch: 'B', verification: 'gap' });
    s.restore(s.snapshot());
    s.arbitrate(s.team().ballot!, 'B', '参考独立复核意见');
    expect(s.snapshot().director!.recommendation).toMatchObject({ id: 'B', revision: 1 });
  });
  it('withdraws a pending invitation, rejects late output, and allows a different manual reviewer', async () => {
    const s = await pooled();
    await s.vote('A', 'B');
    const late = s.guest();
    s.managePool({ kind: 'release', id: 'P1' });
    expect(late.signal.aborted).toBe(true);
    late.vote('PickA');
    await tick();
    expect(s.state().pending).toBeUndefined();
    expect(s.state().reviews).toEqual([]);
    expect(s.director().phase).toBe('complete');
    s.managePool({ kind: 'invite', id: 'P2' });
    await tick();
    expect(s.state().pending).toMatchObject({ id: 'P2', cause: 'user' });
    s.guest().vote('PickA');
    await tick();
    expect(s.snapshot().council?.pool?.reviews.map((r) => r.id)).toEqual(['P2']);
  });
  it('respects disabled auto-invites and explicit exclusions, then processes pinned and requested reviewers', async () => {
    const s = await pooled();
    s.managePool({ kind: 'auto', value: false });
    s.managePool({ kind: 'exclude', id: 'P1' });
    expect(() => s.managePool({ kind: 'invite', id: 'P1' })).toThrow();
    expect(() => s.managePool({ kind: 'invite', id: 'P5' })).toThrow();
    await tick();
    await s.vote('A', 'B');
    expect(s.state().reviews).toEqual([]);
    expect(s.state().pending).toBeUndefined();
    expect(s.director().phase).toBe('complete');
    s.managePool({ kind: 'allow', id: 'P1' });
    s.managePool({ kind: 'pin', id: 'P1' });
    await tick();
    expect(s.state().pinned).toEqual(['P1']);
    expect(s.state().pending).toMatchObject({ id: 'P1', cause: 'user' });
    s.guest().vote('PickB');
    await tick();
    s.managePool({ kind: 'invite', id: 'P4' });
    await tick();
    s.guest().vote('PickA');
    await tick();
    expect(s.snapshot().council!.pool!.reviews.map((r) => r.id)).toEqual(['P1', 'P4']);
  });
  it('retains the core vote on guest failure and retries without rerunning the original team', async () => {
    const s = await pooled();
    await s.vote('A', 'B');
    const before = s.counts();
    const votes = s.team().ballot!.votes;
    s.guest().fail();
    await tick();
    expect(s.director().phase).toBe('error');
    expect(s.director().message).toContain('P1');
    expect(s.snapshot().council!.ballot!.votes).toEqual(votes);
    const n = s.calls.length;
    s.retryDecision();
    await tick();
    expect(s.calls).toHaveLength(n + 1);
    expect(s.guest().seat.poolId).toBe('P1');
    s.guest().vote('PickB');
    await tick();
    expect(s.state().pending).toBeUndefined();
    expect(s.director().phase, s.director().message).toBe('complete');
    expect(s.counts()).toEqual({ ...before, lookups: before.lookups + 1 });
    expect(s.snapshot().council!.pool!.reviews).toHaveLength(1);
  });
});

describe('live pool changes', () => {
  it('withdraws voting when the guest recheck finds changed records after an in-flight reload', async () => {
    const s = await pooled();
    await s.vote('A', 'B');
    const live = s.guest();
    s.restore(s.snapshot());
    expect(live.signal.aborted).toBe(true);
    expect(s.director().phase).toBe('paused');
    s.resume();
    await tick();
    expect(s.guest().seat.poolId).toBe('P1');
    s.changeSource();
    s.guest().vote('PickA');
    await tick();
    expect(s.director().phase).toBe('complete');
    expect(s.team().ballot).toBeUndefined();
    expect(s.director().recommendation).toBeUndefined();
    expect(s.snapshot().council!.pool!.reviews[0]).toMatchObject({
      id: 'P1',
      branch: 'A',
      revision: 1,
      verification: 'conflict',
    });
  });
  it('keeps the active reviewer connected while queuing and excluding other models', async () => {
    const s = await pooled();
    await s.vote('A', 'B');
    const active = s.guest();
    const count = s.calls.length;
    expect(active.seat.poolId).toBe('P1');
    s.managePool({ kind: 'invite', id: 'P2' });
    s.managePool({ kind: 'exclude', id: 'P4' });
    await tick();
    expect(active.signal.aborted).toBe(false);
    expect(s.calls).toHaveLength(count);
    expect(s.state().pending?.id).toBe('P1');
    expect(s.state().waiting).toEqual(['P2']);
    active.vote('PickA');
    await tick();
    expect(s.calls).toHaveLength(count + 1);
    expect(s.guest().seat.poolId).toBe('P2');
    expect(s.state().pending?.cause).toBe('user');
    expect(s.state().reviews.map((r) => r.id)).toEqual(['P1']);
    s.guest().vote('PickB');
    await tick();
    const saved = s.snapshot().council!.pool!;
    expect(saved.reviews.map((r) => r.id)).toEqual(['P1', 'P2']);
    expect(saved.excluded).toEqual(['P4']);
    expect(saved.waiting).toEqual([]);
  });
  it('keeps in-flight core votes when only changing the automatic invitation preference', async () => {
    const s = await pooled();
    const [first, second] = s.pending;
    first.vote('PickA');
    await tick();
    s.managePool({ kind: 'auto', value: false });
    await tick();
    expect(second.signal.aborted).toBe(false);
    expect(s.pending).toHaveLength(2);
    second.vote('PickB');
    await tick();
    expect(s.state().auto).toBe(false);
    expect(s.state().pending).toBeUndefined();
    expect(s.team().ballot?.phase).toBe('split');
  });
  it('keeps a pending second guest restorable after the first guest challenged a unanimous ballot', async () => {
    const s = await pooled();
    s.managePool({ kind: 'pin', id: 'P1' });
    s.managePool({ kind: 'invite', id: 'P2' });
    await tick();
    await s.vote();
    expect(s.state().pending?.id).toBe('P1');
    s.guest().vote('PickB');
    await tick();
    expect(s.state().pending?.id).toBe('P2');
    expect(s.snapshot().council?.pool?.reviews[0].branch).toBe('B');
    s.guest().vote('PickA');
    await tick();
    expect(s.snapshot().council!.ballot?.phase).toBe('split');
  });
  it('withdraws a running review and re-evaluates only the seat taken over by a pool specialist', async () => {
    const s = await pooled();
    await s.vote('A', 'B');
    const outdated = s.guest();
    s.updatePool(pool, { id: 'P2', position: 1 });
    expect(outdated.signal.aborted).toBe(true);
    expect(s.team().ballot).toBeUndefined();
    expect(s.state().pending).toBeUndefined();
    expect(s.state().core).toEqual(['P5', 'P2']);
    expect(s.director().phase).toBe('paused');
    expect(s.snapshot().branches.map((b) => b.run.revision)).toEqual([1, 2]);
    outdated.vote('PickA');
    s.resume();
    await tick();
    expect(s.counts().searches).toBe(3);
    expect(s.project().branches[1].independent?.model).toBe(pool[1].model);
    expect(s.state().reviews).toEqual([]);
    expect(s.pending.slice(-2).map((c) => c.seat.poolId)).toEqual(['P5', 'P2']);
    await s.vote('A', 'B');
    expect(s.guest().seat.poolId).toBe('P1');
    s.guest().vote('PickB');
    await tick();
    expect(s.snapshot().council?.pool?.reviews[0]).toMatchObject({ id: 'P1', branch: 'B', revision: 2 });
  });
});
