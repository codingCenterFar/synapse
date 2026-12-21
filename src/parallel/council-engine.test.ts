import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Goal } from '../assistant/mission/intent';
import { EXAMPLES } from '../data/examples';
import { DEMO_ROUTES } from '../data/routes';
import { readEvidence } from '../evidence/record';
import type { EvidenceBundle } from '../evidence/types';
import type { InferenceOptions } from '../types';
import { loadStudy, saveStudy } from './archive-session';
import type { Member } from './council-types';
import { createParallelEngine } from './engine';
import type { Consult, CouncilQuery, ModelIdentity, SelectAction, StudyQuery } from './study-model';

const goal: Goal = {
  target: EXAMPLES[0],
  text: '研究阿司匹林，核对专利和步数',
  scope: 'full',
  preference: 'score',
  routeSource: 'local',
};
const identity: ModelIdentity = { provider: 'local', model: 'Qwen3 1.7B' };
const tick = () => vi.advanceTimersByTimeAsync(0);
const roles: Omit<Member, 'id'>[] = [
  {
    role: '来源核对员',
    brief: '核对每步结构出处再比较模型评分',
    strategy: '出处与评分兼顾',
    primary: 'exact',
    secondary: 'score',
    weight: 70,
  },
  {
    role: '路线分析员',
    brief: '比较反应步骤和可行候选的模型评分',
    strategy: '最短路径评分',
    primary: 'steps',
    secondary: 'score',
    weight: 65,
  },
];
const convergent = [{ ...roles[0], primary: 'score' as const, secondary: 'stock' as const }, roles[1]];
type Pending = {
  query: CouncilQuery | StudyQuery;
  signal: AbortSignal;
  expected?: ModelIdentity;
  reply: (payload: unknown, model?: ModelIdentity) => void;
};

// Manual model replies and deterministic transports only. The real driver
// assembles queries, ranks candidates, cross-checks sources and audits drafts.
function scenario() {
  const requests: Pending[] = [];
  const consult: Consult = (query, signal, expected) =>
    new Promise((resolve) => {
      requests.push({
        query,
        signal,
        expected,
        reply: (payload, model = identity) => resolve({ ...model, payload }),
      });
    });
  const select: SelectAction = (query, signal, expected) =>
    new Promise((resolve) => {
      requests.push({
        query,
        signal,
        expected,
        reply: (choice, model = identity) => resolve({ ...model, choice: String(choice) }),
      });
    });
  const searches: InferenceOptions[] = [];
  const lookups: EvidenceBundle[] = [];
  let revision = 0;
  let unavailable = false;
  const transport = (url: string, init: RequestInit) => {
    const payload = JSON.parse(String(init.body));
    if (url === '/__synapse/retro') {
      searches.push(payload.options);
      const routes = structuredClone(DEMO_ROUTES.aspirin).filter((r) => r.steps <= payload.options.maxSteps);
      for (const route of routes) {
        const leaves = route.nodes.filter((n) => n.kind === 'starting');
        leaves.forEach((n) => (n.referenceStock = true));
        route.model = { solved: true, total: leaves.length, matched: leaves.length };
        route.reactions.forEach((r) => (r.prediction = { template: 1, prior: 0.3, filter: 0.8 }));
      }
      return Response.json({
        id: 'council-' + searches.length,
        source: 'api',
        createdAt: new Date().toISOString(),
        routes,
        model: { name: 'test', version: '1', stock: 'fixture', dataset: 'fixture', elapsedMs: 1 },
      });
    }
    if (url !== '/__synapse/evidence') throw Error('Unexpected request ' + url);
    const request: EvidenceBundle = payload;
    lookups.push(request);
    if (unavailable) return Response.json({}, { status: 503 });
    // Route two alone has matching source rows for all transformations.
    const matched = request.routeId === DEMO_ROUTES.aspirin[1].id;
    return Response.json({
      ...request,
      steps: request.steps.map(({ reactionId }, i) => ({
        reactionId,
        topic: 'unshared index row',
        model: 'test',
        retrievedAt: new Date().toISOString(),
        literature: 'empty',
        papers: [],
        predictions: [],
        state: matched ? 'weak' : 'empty',
        neighbors: matched ? 1 : 0,
        patents: matched
          ? [{ id: 'US12345' + i, row: 1 + revision, match: 'exact', similarity: 1, conditions: {} }]
          : [],
      })),
    });
  };
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => transport(url, init));
  const store = createParallelEngine({ consult, select, dwell: {} });
  const project = () => store.getState().project!;
  const team = () => project().council!;
  const director = () => project().director!;
  const last = () => requests.at(-1)!;
  const choices = () => last().query.choices.map((c) => c.id);
  const message = () => team().messages.at(-1)!;
  const design = async (members = roles) => {
    expect(last().query.phase).toBe('design');
    last().reply({ members });
    await tick();
  };
  const send = async (
    phase: Pending['query']['phase'],
    choice = choices()[0],
    text = '请对照步骤和证据。',
  ) => {
    expect(last().signal.aborted).toBe(false);
    expect(last().query.phase).toBe(phase);
    expect(choices()).toContain(choice);
    last().reply(phase === 'review' ? choice : { choice, text });
    await tick();
  };
  const discuss = async () => {
    const count = team().cycle === 1 ? team().members.length : 1;
    const proposals = [];
    for (let i = 0; i < count; i++) {
      await send('propose');
      proposals.push(message());
    }
    for (const proposal of proposals) {
      await send('challenge');
      const challenge = message();
      expect(challenge).toMatchObject({
        target: proposal.speaker,
        replyTo: proposal.id,
        branch: proposal.branch,
        revision: proposal.revision,
      });
      expect(challenge.speaker).not.toBe(proposal.speaker);
      expect(challenge.metric).not.toBe(proposal.metric);
      await send('verify');
      expect(message()).toMatchObject({
        target: challenge.speaker,
        replyTo: challenge.id,
        branch: proposal.branch,
        revision: proposal.revision,
      });
      expect(message().speaker).not.toBe(challenge.speaker);
    }
  };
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
  store.getState().start(goal, 'council');
  return {
    ...store.getState(),
    team,
    director,
    project,
    requests,
    searches,
    lookups,
    last,
    choices,
    message,
    send,
    design,
    discuss,
    snapshot,
    transport,
    changeIndex() {
      revision++;
    },
    disconnect() {
      unavailable = true;
    },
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

describe('model-led council', () => {
  it('uses distinct weighted objectives, replies to a specific proposal and verifies the exact branch again', async () => {
    const s = scenario();
    expect(s.last().query.choices).toEqual([]);
    expect(s.searches).toEqual([]);
    await s.design();
    const [a, b] = s.project().branches;
    expect(s.project().branches.map((x) => [x.author, x.name])).toEqual([
      ['R1', roles[0].strategy],
      ['R2', roles[1].strategy],
    ]);
    expect(s.searches.map((x) => x.strategy)).toEqual(['balanced', 'shortest']);
    expect(a.run.agentPick).toBe(2);
    expect(b.run.agentPick).toBe(1);
    expect(s.lookups).toHaveLength(4);
    for (const { run } of [a, b]) {
      expect(run.status).toBe('complete');
      expect(run.audit?.errors).toBe(0);
      expect(readEvidence(run.draft!)).toEqual(run.bundle);
      expect(run.bundle!.resultId).toBe(run.result!.id);
      expect(run.bundle!.routeId).toBe(run.ranking!.chosen!.id);
    }
    expect(s.last().query.summary).toContain(roles[0].role);
    expect(s.last().query.summary).toContain('70%');
    expect(s.choices().every((x) => x.startsWith('A_'))).toBe(true);
    await s.send('propose', 'A_exact', '优先核对匹配的专利来源。');
    const proposal = s.message();
    expect(proposal).toMatchObject({ speaker: 'R1', branch: 'A', revision: 1, metric: 'exact' });
    expect(s.last().query.summary).toContain(roles[1].role);
    expect(s.choices().every((x) => x.startsWith('B_'))).toBe(true);
    await s.send('propose', 'B_steps');
    const second = s.message();
    await s.send('challenge', 'A_steps', '增加的步骤值得吗？');
    const question = s.message();
    expect(question).toMatchObject({
      speaker: 'R2',
      replyTo: proposal.id,
      target: 'R1',
      branch: 'A',
      metric: 'steps',
    });
    expect(s.last().query.summary).toContain(proposal.text);
    expect(s.last().query.summary).toContain(question.text);
    expect(s.lookups).toHaveLength(5);
    expect(s.lookups.at(-1)).toEqual(
      s.lookups.find((l) => l.resultId === a.run.result!.id && l.routeId === a.run.ranking!.chosen!.id),
    );
    await s.send('verify', 'CheckA', '应继续核对原始文献。');
    expect(s.message()).toMatchObject({
      speaker: 'R1',
      replyTo: question.id,
      target: 'R2',
      branch: 'A',
      revision: 1,
      verification: 'match',
    });
    expect(s.message().fact).toContain('US123450');
    expect(s.choices().every((c) => c.startsWith('B_') && c !== 'B_steps')).toBe(true);
    await s.send('challenge');
    const secondCheck = s.message();
    expect(secondCheck).toMatchObject({ speaker: 'R1', target: 'R2', replyTo: second.id, branch: 'B' });
    await s.send('verify', 'CheckB', '还需补充匹配记录。');
    expect(s.message()).toMatchObject({
      speaker: 'R2',
      target: 'R1',
      replyTo: secondCheck.id,
      branch: 'B',
      verification: 'gap',
    });
    expect(s.last().query.summary).toContain(s.message().text);
    expect(s.lookups).toHaveLength(6);
    await s.send('review', 'Keep');
    await s.send('decide', 'PickA', '首选具有结构匹配记录的方向。');
    expect(s.requests.map((r) => r.query.phase)).toEqual([
      'design',
      'propose',
      'propose',
      'challenge',
      'verify',
      'challenge',
      'verify',
      'review',
      'decide',
    ]);
    expect(s.requests.slice(1).every((r) => r.expected?.model === identity.model)).toBe(true);
    expect(JSON.stringify(s.requests.map((r) => r.query))).not.toContain('unshared index row');
    expect(s.director()).toMatchObject({ phase: 'complete', recommendation: { id: 'A', revision: 1 } });
    expect(s.director().recommendation!.reason).toContain('US123450');
    expect(s.snapshot().council!.messages).toEqual(s.team().messages);
  });

  it('merges convergent hypotheses, derives an independent recipe branch and debates the new evidence', async () => {
    const s = scenario();
    await s.design(convergent);
    await s.discuss();
    expect(s.message().verification).toBe('gap');
    await s.send('review', 'MergeBA');
    const [a, b] = s.project().branches;
    expect(b).toMatchObject({ mergedInto: 'A', disposition: 'merged' });
    expect(a.run.draft!.id).not.toBe(b.run.draft!.id);
    expect(s.team().cycle).toBe(1);
    expect(s.team().messages).toHaveLength(6);
    expect(s.last().query.phase).toBe('review');
    expect(s.choices().some((c) => c.startsWith('Fork'))).toBe(false);
    await s.send('review', 'ExtendAR2');
    const child = s.project().branches[2];
    expect(child).toMatchObject({ parentId: 'A', parentRevision: 1, author: 'R2', name: roles[1].strategy });
    expect(child.run.ranking!.chosen!.id).not.toBe(a.run.ranking!.chosen!.id);
    expect(s.team().cycle).toBe(2);
    await s.discuss();
    expect(
      s
        .team()
        .messages.filter((m) => m.cycle === 2)
        .map((m) => m.branch),
    ).toEqual(['C', 'C', 'C']);
    await s.send('review', 'Keep');
    expect(s.choices().sort()).toEqual(['PickA', 'PickC']);
    await s.send('decide', 'PickC');
    expect(s.snapshot().director!.recommendation!.id).toBe('C');
    expect(s.searches).toHaveLength(3);
  });

  it('blocks a source conflict, rejects a fabricated vote and retries the same decision only', async () => {
    const s = scenario();
    await s.design();
    s.changeIndex();
    await s.discuss();
    expect(s.team().messages.find((m) => m.phase === 'verify' && m.branch === 'A')?.verification).toBe(
      'conflict',
    );
    expect(s.message()).toMatchObject({ branch: 'B', verification: 'gap' });
    await s.send('review', 'Keep');
    expect(s.choices()).toEqual(['PickB']);
    const lookups = s.lookups.length;
    s.last().reply({ choice: 'PickA', text: '这条结论不可接受。' });
    await tick();
    expect(s.director().phase).toBe('error');
    expect(s.director().recommendation).toBeUndefined();
    expect(s.team().messages.some((m) => m.phase === 'decide')).toBe(false);
    s.retryDecision();
    await s.send('decide', 'PickB');
    expect(s.lookups).toHaveLength(lookups);
    expect(s.snapshot().director!.recommendation?.id).toBe('B');
  });

  it('marks an offline recheck as incomplete instead of confirming the cached draft', async () => {
    const s = scenario();
    await s.design();
    s.disconnect();
    await s.discuss();
    expect(
      s
        .team()
        .messages.filter((m) => m.phase === 'verify')
        .map((m) => m.verification),
    ).toEqual(['gap', 'gap']);
    expect(s.message()).toMatchObject({ phase: 'verify', branch: 'B', verification: 'gap' });
    expect(s.message().fact).toContain('索引不完整');
    expect(s.project().branches[0].run.bundle!.steps[0].patents.length).toBeGreaterThan(0);
  });

  it('rejects bad team designs and a changed model identity without applying either response', async () => {
    const s = scenario();
    await s.design([roles[0], roles[0]]);
    expect(s.director().phase).toBe('error');
    expect(s.searches).toHaveLength(0);
    s.retryDecision();
    await s.design();
    const old = s.last();
    old.reply({ choice: 'A_exact', text: '不属于当前会话。' }, { provider: 'compatible', model: 'other' });
    await tick();
    expect(s.director().phase).toBe('error');
    expect(s.team().messages).toHaveLength(0);
    s.retryDecision();
    await s.send('propose', 'A_exact');
    expect(s.searches).toHaveLength(2);
    expect(s.message().speaker).toBe('R1');
  });
});

describe('researcher intervention in council sessions', () => {
  it('answers an addressed follow-up before the interrupted challenge and drops its stale reply', async () => {
    const s = scenario();
    await s.design();
    await s.send('propose', 'A_exact', '核对结构来源。');
    const quote = s.message();
    await s.send('propose', 'B_steps');
    const obsolete = s.last();
    s.post('请说明这项依据的缺口。', 'R1', quote.id);
    const user = s.message();
    expect(user).toMatchObject({ speaker: 'user', target: 'R1', replyTo: quote.id });
    expect(obsolete.signal.aborted).toBe(true);
    expect(s.last().query.phase).toBe('respond');
    expect(s.last().query.question).toBe(user.text);
    expect(s.last().query.summary).toContain(quote.text);
    obsolete.reply({ choice: 'A_score', text: '不应展示的过期质疑。' });
    await tick();
    expect(s.message().id).toBe(user.id);
    await s.send('respond', 'A_exact', '相关记录需要进一步核实。');
    expect(s.message()).toMatchObject({
      phase: 'respond',
      speaker: 'R1',
      target: 'user',
      replyTo: user.id,
      branch: 'A',
    });
    await s.send('challenge', 'A_steps');
    expect(s.message().replyTo).toBe(quote.id);
    await s.send('verify', 'CheckA');
    await s.send('challenge');
    await s.send('verify', 'CheckB');
    await s.send('review', 'Keep');
    await s.send('decide', 'PickA');
    const recommendation = s.director().recommendation;
    const count = s.lookups.length;
    s.post('请核对另一条路线。', 'R2');
    await s.send('respond', 'B_steps');
    expect(s.snapshot().director!.recommendation).toEqual(recommendation);
    expect(s.lookups).toHaveLength(count);
    expect(s.snapshot().council!.messages.map((m) => m.phase)).toEqual([
      'propose',
      'propose',
      'user',
      'respond',
      'challenge',
      'verify',
      'challenge',
      'verify',
      'decide',
      'user',
      'respond',
    ]);
  });

  it('does not resurrect a stale branch stage when inference completes during a user question', async () => {
    const s = scenario();
    let finish!: () => void;
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const res = s.transport(url, init);
      if (url === '/__synapse/retro' && s.searches.length === 1)
        return new Promise<Response>((resolve) => {
          finish = () => resolve(res);
        });
      return res;
    });
    await s.design();
    s.post('还没有候选时有什么结论？', 'R1');
    const pending = s.last();
    expect(s.choices()).toContain('StateA');
    finish();
    await tick();
    expect(s.project().branches.every((b) => b.run.status === 'complete')).toBe(true);
    const drafts = s.project().branches.map((b) => b.run.draft?.id);
    expect(s.last()).toBe(pending);
    await s.send('respond', 'StateA', '当时还没有可供比较的候选。');
    expect(s.message()).toMatchObject({ cycle: 0, branch: 'A', revision: 1 });
    expect(s.message().fact).toContain('暂时没有选路数据');
    expect(s.project().branches.map((b) => b.run.draft?.id)).toEqual(drafts);
    expect(s.lookups).toHaveLength(4);
    expect(s.last().query.phase).toBe('propose');
    expect(s.snapshot().council!.agenda[0].phase).toBe('propose');
  });

  it('keeps a human lock through a new focus and excludes a cancelled model action', async () => {
    const s = scenario();
    await s.design(convergent);
    await s.discuss();
    const old = s.last();
    expect(s.choices()).toContain('MergeBA');
    s.intervene({ kind: 'lock', id: 'B', locked: true });
    expect(old.signal.aborted).toBe(true);
    expect(s.choices().some((x) => /^(Merge|Shift|Prune)B/.test(x))).toBe(false);
    old.reply('MergeBA');
    await tick();
    const b = s.project().branches[1];
    expect(b.locked).toBe(true);
    expect(b.disposition).toBeUndefined();
    await s.send('review', 'Keep');
    const previous = s.last();
    s.intervene({ kind: 'focus', text: '重新关注原料的参考库命中情况' });
    expect(previous.signal.aborted).toBe(true);
    previous.reply({ choice: 'PickB', text: '旧偏好的总结。' });
    await tick();
    expect(s.director().recommendation).toBeUndefined();
    expect(s.last().query.question).toContain('重新关注原料');
    expect(s.team().cycle).toBe(2);
    await s.discuss();
    expect(s.project().branches[1]).toBe(b);
    await s.send('review', 'Keep');
    await s.send('decide', 'PickB');
    expect(s.searches).toHaveLength(2);
    expect(s.director().recommendation).toMatchObject({ id: 'B', revision: 1 });
  });

  it('pauses during cross-check, restores only the next turn and ignores a late verification', async () => {
    const s = scenario();
    await s.design();
    await s.send('propose');
    await s.send('propose');
    await s.send('challenge');
    const verify = s.last(),
      before = s.team().messages.slice(),
      lookups = s.lookups.length;
    expect(verify.query.phase).toBe('verify');
    s.pause();
    expect(verify.signal.aborted).toBe(true);
    const saved = s.snapshot();
    expect(saved.council!.speaking).toBeUndefined();
    expect(saved.council!.agenda[0].phase).toBe('verify');
    s.restore(saved);
    verify.reply({ choice: 'CheckA', text: '这条过期核对不能写入。' });
    await tick();
    expect(s.last()).toBe(verify);
    expect(s.team().messages).toEqual(before);
    expect(s.director()).toMatchObject({ phase: 'paused', resumePhase: 'reviewing' });
    s.resume();
    await tick();
    expect(s.last().query.phase).toBe('verify');
    expect(s.lookups).toHaveLength(lookups + 1);
    expect(s.searches).toHaveLength(2);
    await s.send('verify', 'CheckA');
    expect(s.team().messages.filter((m) => m.phase === 'verify')).toHaveLength(1);
    expect(s.message().replyTo).toBe(before.at(-1)!.id);
  });

  it('never attaches a cancelled verification to a new candidate revision', async () => {
    const s = scenario();
    await s.design();
    await s.send('propose');
    await s.send('propose');
    let delayed!: () => void, signal!: AbortSignal;
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const response = s.transport(url, init);
      if (url === '/__synapse/evidence' && !delayed) {
        signal = init.signal!;
        return new Promise<Response>((resolve) => {
          delayed = () => resolve(response);
        });
      }
      return response;
    });
    await s.send('challenge', 'A_steps');
    const peer = s.project().branches[1];
    expect(s.team().speaking).toBe('R1');
    s.revise('A', { preferred: 1 });
    await tick();
    expect(signal.aborted).toBe(true);
    delayed();
    await tick();
    expect(s.team().messages.some((m) => m.verification)).toBe(false);
    expect(s.project().branches[1]).toBe(peer);
    expect(s.project().branches[0]).toMatchObject({ locked: true, run: { revision: 2, preferred: 1 } });
    expect(s.team().cycle).toBe(2);
    expect(s.last().query.phase).toBe('propose');
    expect(s.snapshot().branches[0].run.bundle!.routeId).toBe(DEMO_ROUTES.aspirin[0].id);
  });

  it('keeps a manually assigned child tied to its parent edition and role after refresh', async () => {
    const s = scenario();
    await s.design();
    await s.discuss();
    const action = s.last();
    s.forkWith('A', 'R2');
    await tick();
    expect(action.signal.aborted).toBe(true);
    action.reply('Keep');
    await tick();
    const child = s.project().branches[2];
    expect(child).toMatchObject({
      author: 'R2',
      name: roles[1].strategy,
      parentId: 'A',
      parentRevision: 1,
      locked: true,
    });
    expect(child.run.draft!.id).not.toBe(s.project().branches[1].run.draft!.id);
    expect(s.searches).toHaveLength(3);
    s.revise('A', { preferred: 1 });
    await tick();
    expect(s.snapshot().branches[2]).toMatchObject({ author: 'R2', parentRevision: 1, locked: true });
    expect(s.snapshot().branches[0].run.revision).toBe(2);
  });

  it('suppresses a final recommendation after stopping or replacing a study', async () => {
    const s = scenario();
    await s.design();
    await s.discuss();
    await s.send('review', 'Keep');
    const late = s.last(),
      id = s.project().id;
    s.stop();
    expect(late.signal.aborted).toBe(true);
    late.reply({ choice: 'PickA', text: '不允许展示此结果。' });
    await tick();
    expect(s.director().phase).toBe('stopped');
    expect(s.director().recommendation).toBeUndefined();
    expect(() => s.post('继续提问')).toThrow();
    s.start(goal, 'council');
    const previous = s.last();
    s.start({ ...goal, text: '更换方向' }, 'council');
    previous.reply({ members: roles });
    await tick();
    expect(previous.signal.aborted).toBe(true);
    expect(s.project().id).not.toBe(id);
    expect(s.project().branches).toHaveLength(0);
    expect(s.team().messages).toHaveLength(0);
    expect(s.searches).toHaveLength(2);
  });
});

describe('council boundaries', () => {
  it('queues a question before roles exist and consumes each question exactly once in order', async () => {
    const s = scenario();
    const design = s.last();
    s.post('先解释核对范围。');
    expect(s.last()).toBe(design);
    expect(design.signal.aborted).toBe(false);
    const first = s.message();
    expect(s.snapshot().council!.messages).toEqual([first]);
    expect(s.searches).toHaveLength(0);
    await s.design();
    expect(s.last().query.phase).toBe('respond');
    const old = s.last();
    s.post('再看题录覆盖。', 'R2');
    const second = s.message();
    if (old.signal.aborted) {
      old.reply({ choice: old.query.choices[0].id, text: '旧的回复。' });
      await tick();
    }
    expect(s.last().query.question).toBe(first.text);
    await s.send('respond');
    expect(s.message()).toMatchObject({ speaker: 'R1', target: 'user', replyTo: first.id });
    expect(s.last().query.question).toBe(second.text);
    await s.send('respond');
    expect(s.message()).toMatchObject({ speaker: 'R2', target: 'user', replyTo: second.id });
    expect(s.last().query.phase).toBe('propose');
    expect(s.snapshot().council!.messages.map((m) => m.phase)).toEqual([
      'user',
      'user',
      'respond',
      'respond',
    ]);
    expect(() => s.post('问题', 'R4')).toThrow();
    expect(() => s.post('问题', 'R2', crypto.randomUUID())).toThrow();
    expect(() => s.post('问'.repeat(501))).toThrow();
  });

  it('never votes when the sole remaining branch has an unresolved contradiction', async () => {
    const s = scenario();
    await s.design();
    s.intervene({ kind: 'retire', id: 'B' });
    s.changeIndex();
    await s.discuss();
    expect(s.message()).toMatchObject({ branch: 'A', revision: 1, verification: 'conflict' });
    expect(s.director().phase).toBe('complete');
    expect(s.director().recommendation).toBeUndefined();
    expect(s.director().message).toContain('没有可推荐');
    expect(s.requests.some((r) => r.query.phase === 'decide')).toBe(false);
    expect(s.snapshot().council!.stage).toBe('complete');
  });

  it('reassesses an alternate candidate within the same input batch and cites the new revision', async () => {
    const s = scenario();
    await s.design();
    await s.discuss();
    const [a, b] = s.project().branches;
    expect(b.run.agentPick).toBe(1);
    await s.send('review', 'ShiftB3');
    const after = s.project().branches[1];
    expect(s.project().branches[0]).toBe(a);
    expect(after).toMatchObject({
      name: roles[1].strategy,
      author: 'R2',
      run: { agentPick: 3, revision: 2 },
    });
    expect(after.run.result).toBe(b.run.result);
    expect(after.run.preferred).toBeUndefined();
    expect(after.run.bundle!.routeId).toBe(b.run.result!.routes[2].id);
    expect(readEvidence(after.run.draft!)).toEqual(after.run.bundle);
    expect(s.searches).toHaveLength(2);
    await s.discuss();
    expect(s.message()).toMatchObject({ branch: 'B', revision: 2, verification: 'gap' });
    const messages = s.snapshot().council!.messages.filter((m) => m.branch === 'B');
    expect(messages.some((m) => m.revision === 1)).toBe(true);
    expect(messages.some((m) => m.revision === 2)).toBe(true);
  });

  it('runs a four-person team without borrowing another role’s first-round evidence', async () => {
    const s = scenario();
    await s.design([
      ...roles,
      {
        role: '原料评估员',
        brief: '对照参考库并核实起始原料种类',
        strategy: '原料精简平衡',
        primary: 'stock',
        secondary: 'simplicity',
        weight: 55,
      },
      {
        role: '独立评审员',
        brief: '复核反应条件和相关题录的不足',
        strategy: '依据质量评估',
        primary: 'support',
        secondary: 'coverage',
        weight: 60,
      },
    ]);
    expect(s.searches.map((o) => o.strategy)).toEqual(['balanced', 'shortest', 'available', 'balanced']);
    for (const b of s.project().branches) {
      expect(s.team().speaking).toBe(b.author);
      expect(s.choices().every((c) => c.startsWith(b.id + '_'))).toBe(true);
      await s.send('propose');
      expect(s.message()).toMatchObject({ branch: b.id, revision: 1, speaker: b.author });
    }
    await s.send('challenge');
    await s.send('verify');
    for (let i = 1; i < 4; i++) {
      await s.send('challenge');
      await s.send('verify');
    }
    const messages = s.team().messages;
    expect(messages.filter((m) => m.phase === 'propose')).toHaveLength(4);
    for (let i = 0; i < 4; i++) {
      const b = s.project().branches[i];
      const [proposal, challenge, verification] = messages.filter((m) => m.branch === b.id);
      expect(proposal.speaker).toBe(b.author);
      expect(challenge.replyTo).toBe(proposal.id);
      expect(verification.replyTo).toBe(challenge.id);
      expect(verification.verification).toBeTruthy();
      expect(new Set([proposal.speaker, challenge.speaker, verification.speaker]).size).toBe(3);
    }
    expect(s.snapshot().council!.members).toHaveLength(4);
  });
});

describe('shortcut recommendation', () => {
  it('runs a separate source query for the requested winner when ordinary debate is skipped', async () => {
    const s = scenario();
    await s.design();
    const old = s.last();
    s.intervene({ kind: 'conclude' });
    expect(old.signal.aborted).toBe(true);
    old.reply({ choice: 'A_exact', text: '应丢弃的旧提案。' });
    await tick();
    expect(s.team().messages).toEqual([]);
    const before = s.lookups.length;
    await s.send('decide', 'PickA');
    expect(s.lookups).toHaveLength(before + 1);
    expect(s.lookups.at(-1)!.routeId).toBe(s.project().branches[0].run.ranking!.chosen!.id);
    expect(s.message().fact).toContain('重新检索');
    expect(s.snapshot().director!.recommendation?.id).toBe('A');
  });
  it('prevents publication if the independent source query contradicts the vote', async () => {
    const s = scenario();
    await s.design();
    s.changeIndex();
    s.intervene({ kind: 'conclude' });
    await s.send('decide', 'PickA');
    expect(s.director().recommendation).toBeUndefined();
    expect(s.team().messages.filter((m) => m.phase === 'decide')).toEqual([]);
    expect(s.director().phase).toBe('error');
    expect(s.director().message).toContain('差异');
    s.retryDecision();
    await s.send('decide', 'PickB');
    expect(s.snapshot().director!.recommendation?.id).toBe('B');
  });
});

describe('user-directed second reviews', () => {
  async function settled() {
    const s = scenario();
    await s.design();
    await s.discuss();
    await s.send('review', 'Keep');
    await s.send('decide', 'PickA');
    const claim = s.team().messages.find((m) => m.phase === 'propose' && m.branch === 'A')!;
    return { s, claim };
  }
  it('withdraws the recommendation, rechecks the cited version and reports missing actual hours', async () => {
    const { s, claim } = await settled();
    const evidence = s.lookups.length;
    const searches = s.searches.length;
    expect(() => s.review(claim.id, claim.speaker, '复核原始记录')).toThrow();
    expect(() => s.review(claim.id, 'R3', '复核原始记录')).toThrow();
    expect(() => s.review(claim.id, 'R2', ' ')).toThrow();
    expect(() => s.review(claim.id, 'R2', '问'.repeat(241))).toThrow();
    const objection = '步骤数少是否证明节省实际工时？';
    s.review(claim.id, 'R2', objection);
    expect(s.director().recommendation).toBeUndefined();
    expect(s.director().phase).toBe('reviewing');
    expect(() => s.review(claim.id, 'R2', objection)).toThrow();
    const question = s.message();
    expect(question).toMatchObject({ replyTo: claim.id, reviewOf: claim.id, phase: 'user', target: 'R2' });
    await tick();
    expect(s.last().query.question).toBe(objection);
    expect(s.last().query.summary).toContain(claim.text);
    expect(s.last().query.choices[0].label).toContain('缺少实际工时');
    await s.send('verify', 'CheckA');
    expect(s.message()).toMatchObject({
      reviewOf: claim.id,
      replyTo: question.id,
      speaker: 'R2',
      verification: 'gap',
      target: 'user',
      branch: 'A',
      revision: 1,
    });
    expect(s.lookups.length).toBe(evidence + 1);
    expect(s.searches.length).toBe(searches);
    await s.send('decide', 'PickA');
    expect(s.director().recommendation?.id).toBe('A');
    expect(s.snapshot().council!.messages.at(-2)?.reviewOf).toBe(claim.id);
  });
  it('a new conflict disqualifies the previous winner, even when a later recheck goes offline', async () => {
    const { s, claim } = await settled();
    s.changeIndex();
    s.review(claim.id, 'R2', '请检查原记录');
    await tick();
    await s.send('verify', 'CheckA');
    expect(s.message().verification).toBe('conflict');
    expect(s.choices()).toEqual(['PickB']);
    await s.send('decide', 'PickB');
    expect(s.snapshot().director!.recommendation?.id).toBe('B');
    s.disconnect();
    s.review(claim.id, 'R2', '重新核对');
    await tick();
    await s.send('verify', 'CheckA');
    expect(s.message().verification).toBe('conflict');
    expect(s.choices()).toEqual(['PickB']);
  });
  it('does not publish an obsolete receipt when a cited branch is edited during review', async () => {
    const { s, claim } = await settled();
    s.review(claim.id, 'R2', '依据来自同一版吗？');
    await tick();
    const old = s.last();
    s.revise('A', { preferred: 1 });
    expect(old.signal.aborted).toBe(true);
    old.reply({ choice: 'CheckA', text: '旧意见不应出现。' });
    await tick();
    expect(s.project().branches[0].run.revision).toBe(2);
    expect(s.team().messages.some((m) => m.phase === 'verify' && m.reviewOf === claim.id)).toBe(false);
    expect(() => s.review(claim.id, 'R2', '请复核旧版本')).toThrow();
    expect(s.snapshot().council!.agenda.some((t) => t.phase === 'verify' && t.replyTo)).toBe(false);
  });
  it('quarantines held text, retaining only the factual citation in future contexts', async () => {
    const s = scenario();
    await s.design();
    const raw = '实际库存足以保障到货。';
    s.last().reply({ choice: s.choices()[0], text: raw, withheld: true });
    await tick();
    expect(s.message().withheld).toBe(true);
    expect(JSON.stringify(s.project())).not.toContain(raw);
    await s.send('propose');
    expect(s.last().query.summary).not.toContain(raw);
    expect(s.last().query.summary).not.toContain('本条意见未通过');
    expect(s.last().query.summary).toContain('近期发言 ');
    expect(s.last().query.summary).toContain(s.team().messages[0].fact!);
  });
});
