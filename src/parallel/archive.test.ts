import { describe, expect, it, vi } from 'vitest';
import {
  advance,
  begin,
  decision,
  execute,
  inferenceSettings,
  preferenceNames,
  type Run,
} from '../assistant/mission/engine';
import type { Goal } from '../assistant/mission/intent';
import { EXAMPLES } from '../data/examples';
import { DEMO_ROUTES } from '../data/routes';
import { readEvidence } from '../evidence/record';
import { createResearchHistory, timelineNodes } from '../research-lens/history';
import { HISTORY_PREFIX } from '../store/inference-history';
import { createWorkspaceStore } from '../store/useWorkspace';
import { DRAFTS_KEY } from '../workflow/experiment';
import { createWorkflowStore } from '../workflow/store';
import { createStudyArchive, loadStudy, saveStudy } from './archive';
import { createParallelEngine } from './engine';
import type { ParallelProject } from './types';
import { parseMembers, withheldOpinion } from './council-checkpoint';
import { requestReview } from './objections';
import type { Council, Member, Statement } from './council-types';

function memory() {
  const values = new Map<string, string>();
  return {
    values,
    get length() {
      return values.size;
    },
    key: (i: number) => [...values.keys()][i] ?? null,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: vi.fn((key: string, value: string) => {
      values.set(key, value);
    }),
    removeItem: (key: string) => {
      values.delete(key);
    },
  };
}
function setup(storage = memory()) {
  const ws = createWorkspaceStore(storage);
  const wf = createWorkflowStore(storage);
  const timeline = () => timelineNodes(ws.getState().history, wf.getState().drafts, storage);
  return { storage, ws, wf, timeline, ...createStudyArchive(ws, wf, storage) };
}

// Fixture-only transport results, intentionally converging on one server ID.
// Execute the production ranking, proposal, audit and report stages offline.
async function project(source: 'demo' | 'intranet' = 'intranet', explore = false): Promise<ParallelProject> {
  const demo = source === 'demo';
  const startedAt = '2026-12-10T00:00:00Z';
  const goal: Goal = {
    target: EXAMPLES[0],
    text: '内部项目专有文字',
    scope: 'full',
    routeSource: source,
    real: !demo,
    preference: 'score',
  };
  const branches = await Promise.all(
    (['score', 'shortest', 'available'] as const).map(async (preference, i) => {
      const id = 'ABC'[i];
      const strategy = preference === 'score' ? 'balanced' : preference;
      const options = { ...inferenceSettings(goal), strategy } as const;
      let run: Run = begin({ ...goal, preference });
      run.interpret = false;
      run.stage = 'rank';
      run.logs = { structure: '识别完成', search: '检索完成' };
      const routes = structuredClone(DEMO_ROUTES.aspirin);
      if (!demo) routes.forEach((r) => (r.name = '测试-' + r.name));
      if (explore && id === 'B') run.preferred = 1;
      if (explore && id === 'C') routes[0].availability = routes[2].availability;
      const explored = explore && id === 'C' ? [structuredClone(routes[0])] : [];
      run.result = {
        id: 'server-converged',
        input: { mode: 'molecule', name: goal.target.name, smiles: goal.target.smiles },
        source: demo ? 'demo' : 'api',
        routeProvider: demo ? undefined : 'intranet',
        routes,
        createdAt: startedAt,
      };
      while (run.status === 'running') {
        if (run.stage === 'evidence') {
          const chosen = run.ranking!.chosen!;
          run.bundle = {
            version: 1,
            resultId: run.result!.id,
            routeId: chosen.id,
            steps: chosen.reactions.map(({ id: reactionId }) => ({
              reactionId,
              topic: '记录 ' + id,
              retrievedAt: startedAt,
              state: 'empty',
              model: 'test',
              neighbors: 0,
              papers: [
                {
                  title: '文献 ' + id,
                  journal: 'test',
                  year: '2025',
                  provider: 'fixture',
                  doi: '10.1234/sample',
                  url: 'https://doi.org/10.1234/sample',
                },
              ],
              patents: [],
              predictions: [],
              literature: 'ok',
            })),
          };
          run.logs.evidence = '检索完成';
        } else run = await execute(run, new AbortController().signal, options, explored);
        run = advance(run);
      }
      return { id, name: preferenceNames[preference], options, run, startedAt, updatedAt: startedAt };
    }),
  );
  return { id: 'study-1', goal, branches, startedAt, updatedAt: startedAt };
}

describe('parallel research archive', () => {
  it('keeps tie exploration separate from an explicit selection across checkpoint and timeline reload', async () => {
    const study = await project('intranet', true);
    const tab = memory();
    const auto = study.branches[2].run;
    const routes = auto.result!.routes;
    expect(decision({ ...auto, exploration: undefined }).chosen).toBe(routes[0]);
    expect(auto.exploration).toBe(3);
    expect(saveStudy(study, tab)).toBeNull();
    const restored = loadStudy(tab)!;
    const run = restored.branches[2].run;
    expect(run.exploration).toBe(3);
    expect(run.preferred).toBeUndefined();
    expect(run.ranking!.chosen).toBe(run.result!.routes[2]);
    const first = setup();
    const receipts = first.retainStudy(restored, ['B', 'C']);
    const second = setup(first.storage);
    expect(second.retainedBranches(restored)).toEqual(receipts);
    const timeline = second.timeline();
    const [chosen, explored] = receipts.map((r) => timeline.find((n) => n.id === r.nodeId)!);
    expect(chosen.summary).toContain('指定候选 1');
    expect(chosen.summary).not.toContain('探索');
    expect(explored.summary).toContain('主指标并列，优先探索第 3 条候选');
    expect(explored.summary).not.toContain('指定候选');
    expect(explored.batch?.branch?.study?.preferred).toBeUndefined();
    expect(explored.batch?.branch?.study?.exploration).toBe(3);
    const changed = structuredClone(study);
    [changed.branches[0].id, changed.branches[2].id] = ['C', 'A'];
    saveStudy(changed, tab);
    expect(loadStudy(tab)).toBeUndefined();
    for (const patch of [{ preferred: 3 }, { exploration: 0 }, { exploration: 2 }, { exploration: 1.5 }]) {
      const invalid = structuredClone(study);
      Object.assign(invalid.branches[2].run, patch);
      saveStudy(invalid, tab);
      expect(loadStudy(tab)).toBeUndefined();
      expect(() => second.retainStudy(invalid, ['C'])).toThrow();
    }
    routes[0].availability = 100;
    saveStudy(study, tab);
    expect(loadStudy(tab)).toBeUndefined();
    // A malformed optional marker cannot turn automation into a manual action
    // or make the valid underlying historical experiment disappear.
    const key = HISTORY_PREFIX + receipts[1].batchId;
    const entry = JSON.parse(first.storage.getItem(key)!);
    entry.branch.study.preferred = 3;
    first.storage.setItem(key, JSON.stringify(entry));
    const row = setup(first.storage)
      .timeline()
      .find((n) => n.id === receipts[1].nodeId)!;
    expect(row.canFork).toBe(true);
    expect(row.summary).not.toMatch(/指定候选|优先探索/);
  });

  it('round-trips checkpoints, rebinds the exact candidate objects, and pauses interrupted work', async () => {
    const tab = memory();
    const study = await project();
    const b = study.branches[1];
    Object.assign(study.goal, { apiKey: 'ignored project extension' });
    Object.assign(b.options, { auth: 'ignored branch extension' });
    b.run = {
      ...b.run,
      stage: 'evidence',
      status: 'running',
      logs: { structure: '结构', search: '推理', rank: '排序' },
      bundle: undefined,
      draft: undefined,
      audit: undefined,
    };
    b.queued = true;
    expect(saveStudy(study, tab)).toBeNull();
    expect([...tab.values.values()].join('')).not.toContain('ignored');
    const loaded = loadStudy(tab)!;
    expect(loaded.branches[1].run.status).toBe('paused');
    expect(loaded.branches[1].queued).toBeFalsy();
    expect(loaded.branches[1].run.result!.routes).toContain(loaded.branches[1].run.ranking!.chosen);
    expect(loaded.branches[0].run.status).toBe('complete');
    expect(loaded.branches[0].run.audit?.materials).toEqual(study.branches[0].run.audit?.materials);
    expect(readEvidence(loaded.branches[0].run.draft!)).toEqual(study.branches[0].run.bundle);
    const { retainStudy, ws } = setup();
    expect(() => retainStudy(loaded, ['A', 'B'])).toThrow(/已完成/);
    expect(ws.getState().history).toEqual([]);
    expect(retainStudy(loaded).map((r) => r.id)).toEqual(['A', 'C']);
    tab.setItem.mockImplementationOnce(() => {
      throw Error('quota');
    });
    expect(saveStudy(study, tab)).toMatch(/进度/);
    expect(loadStudy(tab)?.id).toBe(study.id);
  });

  it('preserves evidence, provenance and the editing context through a reload and timeline fork', async () => {
    const study = await project();
    const first = setup();
    first.ws.getState().openExample('benzene');
    first.wf.getState().createDraft();
    first.wf.getState().rename('旧实验');
    const active = first.ws.getState().activeBatchId!;
    const editing = first.wf.getState().document;
    const previous = first.storage.getItem(HISTORY_PREFIX + active);
    const saved = first.retainStudy(study);
    expect(new Set(saved.map((r) => r.batchId)).size).toBe(3);
    expect(new Set(saved.map((r) => r.draftId)).size).toBe(3);
    expect(first.ws.getState().activeBatchId).toBe(active);
    expect(first.wf.getState().document).toBe(editing);
    expect([...first.storage.values.values()].join('')).not.toContain(study.goal.text);
    expect(first.storage.getItem(HISTORY_PREFIX + active)).toBe(previous);
    first.wf.getState().rename('继续编辑原实验');
    expect(first.wf.getState().hasUnsavedChanges).toBe(false);
    const next = setup(first.storage);
    expect(next.ws.getState().activeBatchId).toBe(active);
    expect(next.wf.getState().document.id).toBe(editing.id);
    expect(next.wf.getState().document.name).toBe('继续编辑原实验');
    expect(next.retainedBranches(study)).toEqual(saved);
    const rows = next.timeline();
    const root = rows.filter((n) => n.kind === 'snapshot' && n.id.startsWith('parallel:'));
    expect(root).toHaveLength(1);
    expect(root[0].batch).toBeUndefined();
    expect(root[0].canFork).toBe(false);
    for (const [index, r] of saved.entries()) {
      const node = rows.find((n) => n.id === r.nodeId)!;
      expect(node).toMatchObject({ kind: 'branch', parentId: root[0].id, canFork: true, archived: true });
      expect(node.batch!.options).toEqual(study.branches[index].options);
      expect(node.batch!.result!.id).toBe('server-converged');
      expect(node.draft?.document.route?.provenance).toMatchObject({
        batchId: r.batchId,
        routeProvider: 'intranet',
      });
      expect(readEvidence(node.draft!.document)?.steps[0].topic).toBe('记录 ' + r.id);
      expect(node.evidence).toEqual([study.branches[index].run.bundle]);
    }
    const title = '手工修订';
    next.ws.getState().openBatch(saved[0].batchId);
    expect(next.ws.getState().selectedRouteId).toBe(saved[0].routeId);
    expect(next.wf.getState().openDraft(saved[0].draftId!)).toBeNull();
    next.wf.getState().rename(title);
    const before = first.storage.setItem.mock.calls.length;
    expect(next.retainStudy(study)).toEqual(saved);
    expect(first.storage.setItem.mock.calls.length).toBe(before);
    const frozen = next.timeline().find((n) => n.id === saved[0].nodeId)!;
    expect(frozen.draft?.document.name).not.toBe(title);
    const fork = createResearchHistory(next.ws, next.wf, next.storage).forkResearch(frozen, '延伸研究');
    expect(fork.batchId).not.toBe(saved[0].batchId);
    expect(readEvidence(next.wf.getState().document)?.steps[0].topic).toBe('记录 A');
    expect(next.wf.getState().drafts.find((d) => d.document.id === saved[0].draftId)?.document.name).toBe(
      title,
    );
  });

  it('restores failed, empty and stopped branches without scheduling or retaining any of them', async () => {
    const study = await project();
    const [blocked, failed, stopped] = study.branches;
    const result = { ...blocked.run.result!, routes: [] };
    blocked.run = {
      ...begin(blocked.run.goal),
      result,
      stage: 'search',
      status: 'blocked',
      logs: { structure: '结构', search: '未找到候选' },
    };
    failed.run = {
      ...begin(failed.run.goal),
      stage: 'search',
      status: 'error',
      logs: { structure: '结构', search: '未连接' },
      error: '未连接',
    };
    stopped.run = { ...begin(stopped.run.goal), status: 'stopped' };
    const tab = memory();
    expect(saveStudy(study, tab)).toBeNull();
    const restored = loadStudy(tab)!;
    expect(restored.branches.map((b) => b.run.status)).toEqual(['blocked', 'error', 'stopped']);
    const { retainStudy, storage } = setup();
    expect(() => retainStudy(restored)).toThrow(/完成/);
    expect(storage.length).toBe(0);
  });

  it('rejects a mismatched review even when all model and reaction IDs are reused', async () => {
    const study = await project();
    const op = study.branches[0].run.draft!.nodes.find((n) => n.data.reactionId)!;
    const output = op.data.sourceData!.output as { smiles: string };
    output.smiles = 'C';
    const { retainStudy, storage } = setup();
    expect(() => retainStudy(study, ['A'])).toThrow(/来源/);
    expect(storage.length).toBe(0);
  });

  it('keeps demo drafts isolated and records a later revision as a new sibling', async () => {
    const study = await project('demo');
    const first = setup();
    const [a] = first.retainStudy(study, ['A', 'A']);
    const next = setup(first.storage);
    expect(next.ws.getState().activeBatchId).toBeNull();
    expect(next.wf.getState().document.id).not.toBe(a.draftId);
    study.branches[0].run.revision++;
    expect(next.retainedBranches(study)).toHaveLength(0);
    const [latest] = next.retainStudy(study);
    expect(latest.batchId).not.toBe(a.batchId);
    const branches = next.timeline().filter((n) => n.kind === 'branch');
    expect(branches).toHaveLength(4);
    expect(new Set(branches.map((n) => n.parentId)).size).toBe(1);
    expect(branches.every((n) => n.batch?.source === 'demo' && n.canFork)).toBe(true);
    expect(branches.every((n) => !n.evidence)).toBe(true);
  });

  it('rolls back every failed write without changing old storage or either live store', async () => {
    const study = await project('demo');
    for (let index = 0; index < 7; index++) {
      const { ws, wf, storage, retainStudy } = setup();
      wf.getState().createDraft();
      const old = new Map(storage.values);
      const session = [ws.getState(), wf.getState()];
      let n = 0;
      storage.setItem.mockImplementation((key, v) => {
        if (n++ === index) throw Error('quota');
        storage.values.set(key, v);
      });
      expect(() => retainStudy(study)).toThrow(/存储/);
      expect(storage.values).toEqual(old);
      expect(ws.getState()).toBe(session[0]);
      expect(wf.getState()).toBe(session[1]);
    }
  });
  it('rejects mismatched evidence or provider and refuses to overwrite stale records', async () => {
    const study = await project();
    const tab = memory();
    for (const field of ['bundle', 'channel', 'target', 'choice'] as const) {
      const changed = structuredClone(study);
      const run = changed.branches[0].run;
      if (field === 'bundle') run.bundle = changed.branches[1].run.bundle;
      if (field === 'channel') run.result!.routeProvider = 'local';
      if (field === 'target') run.goal = { ...run.goal, target: EXAMPLES[1] };
      if (field === 'choice') run.ranking!.chosen = run.result!.routes.at(-1);
      saveStudy(changed, tab);
      expect(loadStudy(tab)).toBeUndefined();
      const first = setup();
      expect(() => first.retainStudy(changed)).toThrow();
      expect(first.storage.length).toBe(0);
    }
    const first = setup();
    const stale = setup(first.storage);
    first.retainStudy(study, ['C']);
    const before = new Map(first.storage.values);
    expect(() => stale.retainStudy(study)).toThrow(/冲突/);
    expect(first.storage.values).toEqual(before);
    first.storage.setItem(DRAFTS_KEY, '{}');
    expect(() => first.retainStudy(study, ['A'])).toThrow(/草稿库/);
    expect(first.storage.getItem(DRAFTS_KEY)).toBe('{}');
  });
});

// Build on the exact same inference and evidence objects used by the original
// archive tests. The additional branches deliberately reuse provider IDs.
async function adaptive(count = 8): Promise<ParallelProject> {
  const p = await project();
  const initial = p.branches;
  p.branches = Array.from({ length: count }, (_, i) => {
    const b = structuredClone(initial[i === 1 || i === 2 ? i : 0]);
    b.id = 'ABCDEFGH'[i];
    b.strategy = b.run.goal.preference;
    if (i >= 3) {
      b.parentId = 'ABCDEFGH'[i - 1];
      b.parentRevision = 1;
      b.strategy = i % 2 ? 'diverse' : 'evidence';
      b.run.agentPick = 1;
      b.run.selectionNote = '本地路线指标';
    }
    return b;
  });
  p.director = {
    provider: 'local',
    model: 'Qwen3 1.7B',
    round: 0,
    budget: 8,
    instruction: '仅标签页保留的新偏好',
    phase: count ? 'running' : 'planning',
    history: count
      ? [
          {
            actor: 'model',
            kind: 'plan',
            choice: 'P12',
            at: p.startedAt,
            title: '规划方向',
            reason: '选取研究策略',
            ids: p.branches.slice(0, 2).map((b) => b.id),
          },
        ]
      : [],
  };
  return p;
}

describe('adaptive study checkpoints and lineage', () => {
  it('waits for user consent to resume an interrupted model review and recomputes only the final recommendation', async () => {
    const study = await adaptive(2);
    study.director!.phase = 'reviewing';
    const select = vi.fn(async ({ phase }: { phase: string }) => ({
      provider: 'local' as const,
      model: 'Qwen3 1.7B',
      choice: phase === 'review' ? 'Keep' : 'PickA',
    }));
    const execute = vi.fn();
    const store = createParallelEngine({ select, execute });
    const tab = memory();
    const snapshots: ParallelProject[] = [];
    store.subscribe(({ project }) => {
      saveStudy(project!, tab);
      snapshots.push(loadStudy(tab)!);
    });
    store.getState().restore(study);
    expect(select).not.toHaveBeenCalled();
    expect(store.getState().project!.director).toMatchObject({ phase: 'paused', resumePhase: 'reviewing' });
    store.getState().resume();
    await vi.waitFor(() => expect(store.getState().project!.director?.phase).toBe('complete'));
    expect(select.mock.calls.map(([q]) => q.phase)).toEqual(['review', 'recommend']);
    expect(execute).not.toHaveBeenCalled();
    expect(snapshots.every((p) => p && ['paused', 'complete'].includes(p.director!.phase))).toBe(true);
    const saved = snapshots.at(-1)!;
    expect(saved.director!.recommendation).toMatchObject({ id: 'A', revision: 1 });
    saved.director!.recommendation!.id = 'B';
    saveStudy(saved, tab);
    expect(loadStudy(tab)).toBeUndefined();
  });
  it('suspends planning before any branch exists, and all running phases on refresh', async () => {
    const tab = memory(),
      p = await adaptive(0);
    saveStudy(p, tab);
    const restored = loadStudy(tab)!;
    expect(restored.branches).toEqual([]);
    expect(restored.director).toMatchObject({ phase: 'paused', resumePhase: 'planning' });
    saveStudy(restored, tab);
    expect(loadStudy(tab)?.director).toEqual(restored.director);
    for (const phase of ['error', 'stopped'] as const) {
      p.director!.phase = phase;
      saveStudy(p, tab);
      expect(loadStudy(tab)?.director?.phase).toBe(phase);
    }
    for (const [count, phase] of [
      [1, 'running'],
      [2, 'reviewing'],
      [5, 'recommending'],
    ] as const) {
      const study = await adaptive(count);
      study.director!.phase = phase;
      saveStudy(study, tab);
      expect(loadStudy(tab)?.director).toMatchObject({ phase: 'paused', resumePhase: phase });
      expect(loadStudy(tab)?.branches).toHaveLength(count);
    }
  });
  it('checks model-picked candidates while a review is interrupted at rank', async () => {
    const study = await adaptive(1),
      tab = memory();
    const branch = study.branches[0],
      run = branch.run;
    branch.run = {
      ...begin(run.goal),
      stage: 'rank',
      result: run.result,
      logs: { structure: '目标结构', search: '重新比较' },
      agentPick: 2,
      selectionNote: '补查依据',
    };
    saveStudy(study, tab);
    const paused = loadStudy(tab)!.branches[0].run;
    expect(paused.status).toBe('paused');
    expect(paused.agentPick).toBe(2);
    expect(decision(paused).chosen).toBe(paused.result!.routes[1]);
    expect(paused.preferred).toBeUndefined();
  });
  it('persists a nested source path without storing the other experiments or instructions', async () => {
    const study = await adaptive(),
      tab = memory();
    const [a, b, , , e, , , h] = study.branches;
    b.disposition = 'merged';
    b.mergedInto = a.id;
    e.disposition = 'retired';
    h.locked = true;
    const director = study.director!;
    director.phase = 'complete';
    director.recommendation = { id: 'H', revision: 1, reason: 'stale', caveat: 'stale' };
    director.history.push({
      at: study.startedAt,
      kind: 'recommend',
      actor: 'model',
      ids: ['H'],
      title: '建议评审 H',
      choice: 'PickH',
      reason: '按检索覆盖选取',
    });
    Object.assign(director, { auth: 'private auth' });
    Object.assign(director.history[0], { headers: 'private auth' });
    saveStudy(study, tab);
    expect([...tab.values.values()].join('')).not.toContain('private auth');
    const loaded = loadStudy(tab)!;
    expect(loaded.director?.history.at(-1)).toMatchObject({ choice: 'PickH', actor: 'model' });
    expect(loaded.director?.instruction).toBe(director.instruction);
    expect(loaded.director?.recommendation?.reason).toContain('H · 结构差异');
    expect(loaded.director?.recommendation?.reason).not.toContain('stale');
    expect(loaded.branches[1]).toMatchObject({ disposition: 'merged', mergedInto: 'A' });
    expect(loaded.branches[4]).toMatchObject({ strategy: 'evidence', disposition: 'retired' });
    expect(loaded.branches[7]).toMatchObject({
      strategy: 'diverse',
      locked: true,
      parentId: 'G',
      parentRevision: 1,
    });
    const archive = setup();
    const [receipt] = archive.retainStudy(loaded, ['H']);
    const next = setup(archive.storage);
    expect(next.retainedBranches(loaded)).toEqual([receipt]);
    expect(next.ws.getState().history).toHaveLength(1);
    expect(next.wf.getState().drafts).toHaveLength(1);
    const persistent = [...archive.storage.values.values()].join('');
    expect(persistent).not.toContain(director.instruction);
    expect(persistent).not.toContain(study.goal.text);
    const rows = next.timeline();
    const picked = rows.find((n) => n.id === receipt.nodeId)!;
    expect(picked.canFork).toBe(true);
    expect(picked.summary).toContain('保留时推荐');
    expect(picked.summary).toContain('Qwen3 1.7B');
    expect(picked.summary).toContain('智能体选择候选 1');
    expect(picked.summary).toContain('用户锁定');
    expect(picked.summary).not.toContain('指定候选');
    const parent = rows.find((n) => n.id === picked.parentId)!;
    expect(parent.title).toContain('G · R1');
    expect(parent.batch).toBeUndefined();
    expect(parent.draft).toBeUndefined();
    expect(parent.canFork).toBe(false);
    const [g] = next.retainStudy(loaded, ['G']);
    const live = setup(archive.storage);
    expect(live.timeline().find((n) => n.id === picked.id)?.parentId).toBe(g.nodeId);
    loaded.branches[6].run.revision++;
    const [newer] = live.retainStudy(loaded, ['G']);
    expect(newer.nodeId).not.toBe(g.nodeId);
    expect(
      setup(archive.storage)
        .timeline()
        .find((n) => n.id === picked.id)?.parentId,
    ).toBe(g.nodeId);
  });
  it('refuses invalid budgets, stale recommendations, false merges and broken parent references', async () => {
    const p = await adaptive(),
      tab = memory();
    const alter: ((study: ParallelProject) => void)[] = [
      (x) => {
        x.director!.budget = 12;
      },
      (x) => {
        x.director!.round = 5;
      },
      (x) => {
        x.branches.push({ ...x.branches[0], id: 'I' });
      },
      (x) => {
        x.branches[1].id = 'C';
      },
      (x) => {
        x.branches[5].parentRevision = 2;
      },
      (x) => {
        x.branches[3].parentId = 'H';
      },
      (x) => {
        x.branches[4].run.preferred = 1;
      },
      (x) => {
        x.branches[3].run.agentPick = 999;
      },
      (x) => {
        x.branches[3].run.agentPick = 2;
      },
      (x) => {
        x.branches[1].strategy = 'evidence';
      },
      (x) => {
        x.branches[1].disposition = 'merged';
        x.branches[1].mergedInto = 'C';
      },
      (x) => {
        x.branches[1].disposition = 'merged';
        x.branches[1].mergedInto = 'B';
      },
      (x) => {
        x.director!.history[0].ids = ['X'];
      },
      (x) => {
        x.director!.recommendation = { id: 'A', revision: 2, reason: '', caveat: '' };
      },
      (x) => {
        x.branches[0].disposition = 'retired';
        x.director!.recommendation = { id: 'A', revision: 1, reason: '', caveat: '' };
      },
    ];
    for (const change of alter) {
      const study = structuredClone(p);
      change(study);
      saveStudy(study, tab);
      expect(loadStudy(tab), String(change)).toBeUndefined();
      const archive = setup();
      expect(() => archive.retainStudy(study, ['A']), String(change)).toThrow();
      expect(archive.storage.length).toBe(0);
    }
  });
});

function team(): Member[] {
  return [
    {
      id: 'R1',
      role: '路线评估员',
      brief: '优先评估不同候选的评分差异',
      strategy: '评分与专利核对',
      primary: 'score',
      secondary: 'exact',
      weight: 60,
    },
    {
      id: 'R2',
      role: '精简路线分析员',
      brief: '以题录核对每一步的来源',
      strategy: '短路线题录对照',
      primary: 'steps',
      secondary: 'papers',
      weight: 75,
    },
  ];
}
async function roundtable() {
  const p = await adaptive(2);
  const members = team();
  const messages: Statement[] = [];
  const add = (line: Omit<Statement, 'id' | 'at' | 'cycle'>) => {
    const id = crypto.randomUUID();
    messages.push({ ...line, id, at: p.startedAt, cycle: 1 });
    return id;
  };
  const root = add({
    phase: 'propose',
    speaker: 'R1',
    branch: 'A',
    revision: 1,
    metric: 'score',
    text: '提交独立评分主张。',
    fact: '局部评分记录',
  });
  const counter = add({
    phase: 'challenge',
    speaker: 'R2',
    target: 'R1',
    replyTo: root,
    branch: 'A',
    revision: 1,
    text: '题录与当前路线是否对应？',
    fact: '题录记录',
  });
  add({
    phase: 'verify',
    speaker: 'R1',
    target: 'R2',
    replyTo: counter,
    branch: 'A',
    revision: 1,
    metric: 'papers',
    text: '与现有记录交叉核对。',
    verification: 'match',
    fact: '交叉核对详情',
  });
  const user = add({
    phase: 'user',
    speaker: 'user',
    target: 'R2',
    replyTo: counter,
    text: '这条用户消息只留在当前标签页',
  });
  p.council = {
    members,
    messages,
    cycle: 1,
    agenda: [{ phase: 'respond', speaker: 'R2', replyTo: user }],
    speaking: 'R2',
    stage: 'discussion',
  };
  p.branches.forEach((b, i) => {
    b.author = members[i].id;
    b.name = members[i].strategy;
    b.run.agentPick = b.run.result!.routes.indexOf(b.run.ranking!.chosen!) + 1;
  });
  p.director!.history[0].choice = 'Design';
  p.director!.phase = 'reviewing';
  return p as ParallelProject & { council: Council };
}

describe('council session and branch-local receipts', () => {
  it('keeps only the approved member fields and rejects identical weighted objectives', () => {
    const [first, next] = team();
    expect(parseMembers([{ ...first, apiKey: 'hidden' }, next])).toEqual([first, next]);
    for (const invalid of [
      [first],
      [first, { ...next, id: 'R3' }],
      [first, { ...next, primary: next.secondary }],
      [first, { ...next, role: first.role }],
      [first, { ...next, strategy: first.strategy }],
      [first, { ...next, primary: first.secondary, secondary: first.primary, weight: 100 - first.weight }],
      [first, { ...next, primary: first.primary, secondary: first.secondary, weight: first.weight }],
      [first, { ...next, weight: 81 }],
      [first, { ...next, weight: 19 }],
      [first, { ...next, weight: 70.3 }],
      [first, { ...next, primary: '__proto__' }],
      [first, { ...next, role: '机密地址 https://example.test' }],
      [first, { ...next, brief: '甲'.repeat(81) }],
      [first, { ...next, strategy: '甲'.repeat(25) }],
    ])
      expect(() => parseMembers(invalid)).toThrow();
  });
  it('supports a question before the first role is designed, without making requests on reload', async () => {
    const p = await adaptive(0),
      storage = memory();
    const id = crypto.randomUUID();
    p.council = {
      stage: 'design',
      members: [],
      messages: [{ id, cycle: 0, speaker: 'user', phase: 'user', text: '请说明依据。', at: p.startedAt }],
      cycle: 0,
      agenda: [{ speaker: 'R1', phase: 'respond', replyTo: id }],
    };
    expect(saveStudy(p, storage)).toBeNull();
    const saved = loadStudy(storage)!;
    expect(saved.council).toEqual(p.council);
    const execute = vi.fn(),
      select = vi.fn();
    const engine = createParallelEngine({ execute, select });
    engine.getState().restore(saved);
    expect(engine.getState().project!.director).toMatchObject({ phase: 'paused', resumePhase: 'planning' });
    expect(select).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });
  it('keeps the next turn but never a transient speaker, model headers or unknown fields', async () => {
    const p = await roundtable(),
      storage = memory();
    const extras = { headers: { Authorization: 'secret headers' }, baseUrl: 'sensitive endpoint' };
    for (const item of [p.council, p.council.members[0], p.council.messages[0], p.council.agenda[0]])
      Object.assign(item, extras);
    expect(saveStudy(p, storage)).toBeNull();
    const serialized = [...storage.values.values()].join('');
    expect(serialized).not.toContain('secret headers');
    expect(serialized).not.toContain('sensitive endpoint');
    const loaded = loadStudy(storage)!;
    expect(loaded.council!.members).toEqual(team());
    expect(loaded.council!.speaking).toBeUndefined();
    expect(loaded.council!.agenda).toEqual([
      { phase: 'respond', speaker: 'R2', replyTo: p.council.messages.at(-1)!.id },
    ]);
    expect(loaded.council!.messages.at(-1)?.text).toBe(p.council.messages.at(-1)!.text);
    expect(loaded.director).toMatchObject({ phase: 'paused', resumePhase: 'reviewing' });
    expect(loaded.branches[0]).toMatchObject({ author: 'R1', name: '评分与专利核对' });
    expect(loaded.branches[1]).toMatchObject({ author: 'R2', name: '短路线题录对照' });
  });
  it('freezes per-revision discussion counts with structured role labels, never a transcript', async () => {
    const p = await roundtable(),
      archive = setup();
    const [receipt] = archive.retainStudy(p, ['A']);
    const records = [...archive.storage.values.values()].join('');
    for (const hidden of [
      p.goal.text,
      ...p.council.members.map((m) => m.brief),
      ...p.council.messages.flatMap((m) => [m.text, m.fact]).filter(Boolean),
    ])
      expect(records).not.toContain(hidden);
    expect(records).not.toContain('精简路线分析员');
    const reopened = setup(archive.storage);
    expect(reopened.retainedBranches(p)).toEqual([receipt]);
    const timeline = reopened.timeline();
    const node = timeline.find((row) => row.id === receipt.nodeId)!;
    expect(node.title).toContain('评分与专利核对');
    expect(node.summary).toContain('路线评估员');
    expect(node.summary).toContain('综合评分 60% + 结构匹配 40%');
    expect(node.summary).toContain('质疑 1 次');
    expect(node.summary).toContain('交叉核对 1 次');
    expect(node.summary).toContain('一致 1');
    expect(node.batch?.branch?.study?.council).toMatchObject({
      size: 2,
      author: { id: 'R1', primary: 'score', secondary: 'exact', weight: 60 },
      checks: 1,
      matches: 1,
    });
    expect(timeline.find((row) => row.id === node.parentId)?.title).toContain('多角色研究');
    expect(node.canFork).toBe(true);
    p.branches[0].run.revision = 2;
    const [next] = reopened.retainStudy(p, ['A']);
    expect(next.nodeId).not.toBe(receipt.nodeId);
    const second = setup(archive.storage).timeline();
    expect(second.find((row) => row.id === next.nodeId)?.summary).toContain('交叉核对 0 次');
    expect(second.find((row) => row.id === receipt.nodeId)?.summary).toContain('交叉核对 1 次');
  });
  it('rejects unknown role assignments, fabricated versions and invalid message dependencies', async () => {
    const original = await roundtable();
    const mutations: ((p: typeof original) => void)[] = [
      (p) => {
        p.branches[1].author = 'R1';
      },
      (p) => {
        p.branches[0].author = 'R4';
      },
      (p) => {
        delete p.branches[0].author;
      },
      (p) => {
        p.council.agenda[0].speaker = 'R1';
      },
      (p) => {
        p.council.members[0].primary = 'stock';
      },
      (p) => {
        p.council.cycle = 161;
      },
      (p) => {
        p.council.agenda = Array(25).fill(p.council.agenda[0]);
      },
      (p) => {
        p.council.agenda[0].speaker = 'R4';
      },
      (p) => {
        p.council.agenda[0].replyTo = crypto.randomUUID();
      },
      (p) => {
        p.council.messages[1].id = p.council.messages[0].id;
      },
      (p) => {
        p.council.messages[1].speaker = 'R4';
      },
      (p) => {
        p.council.messages[1].replyTo = p.council.messages[2].id;
      },
      (p) => {
        p.council.messages[1].cycle = 0;
      },
      (p) => {
        p.council.messages[1].text = '超'.repeat(161);
      },
      (p) => {
        p.council.messages[1].revision = 2;
      },
      (p) => {
        p.council.messages[1].branch = 'C';
      },
      (p) => {
        p.council.messages[3].verification = 'match';
      },
      (p) => {
        p.council.messages[3].text = '超'.repeat(501);
      },
    ];
    for (const mutate of mutations) {
      const invalid = structuredClone(original);
      mutate(invalid);
      const storage = memory();
      saveStudy(invalid, storage);
      expect(loadStudy(storage), String(mutate)).toBeUndefined();
      const archive = setup();
      expect(() => archive.retainStudy(invalid, ['A']), String(mutate)).toThrow();
      expect(archive.storage.length).toBe(0);
    }
  });
});

describe('council checkpoints during live model requests', () => {
  it('retains only the chosen branch when a separate rank and an answer are both pending', async () => {
    const p = await roundtable(),
      archive = setup(),
      tab = memory();
    p.council.stage = 'research';
    p.director!.phase = 'running';
    const other = p.branches[1],
      old = other.run;
    other.run = {
      ...begin(old.goal),
      stage: 'rank',
      result: old.result,
      agentPick: old.agentPick,
      logs: { structure: '识别完成', search: '候选已就绪' },
    };
    const execute = vi.fn(() => new Promise<never>(() => {}));
    const consult = vi.fn(() => new Promise<never>(() => {}));
    const engine = createParallelEngine({ execute, consult });
    const view = () => engine.getState().project!;
    engine.getState().restore(p);
    expect(consult).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
    engine.getState().resume();
    await vi.waitFor(() => expect(consult).toHaveBeenCalledTimes(1));
    expect(execute).toHaveBeenCalledTimes(1);
    const running = view();
    expect(running.council!.speaking).toBe('R2');
    expect(running.branches[1].run).toMatchObject({ status: 'running', stage: 'rank' });
    const [receipt] = archive.retainStudy(running, ['A']);
    expect(running.council!.speaking).toBe('R2');
    expect(running.branches[1].run.status).toBe('running');
    saveStudy(running, tab);
    engine.getState().pause();
    const saved = loadStudy(tab)!;
    expect(saved.director!.phase).toBe('paused');
    expect(saved.council!.agenda[0]).toEqual(p.council.agenda[0]);
    expect(saved.council!.speaking).toBeUndefined();
    expect(saved.branches[1].run).toMatchObject({
      stage: 'rank',
      status: 'paused',
      agentPick: old.agentPick,
    });
    const after = setup(archive.storage);
    expect(after.retainedBranches(saved)).toEqual([receipt]);
    expect(after.ws.getState().history).toHaveLength(1);
    expect(after.wf.getState().drafts).toHaveLength(1);
    expect([...archive.storage.values.values()].join('')).not.toContain(p.council.messages.at(-1)!.text);
  });
  it('does not automatically resend an interrupted follow-up or change a completed recommendation', async () => {
    const p = await roundtable(),
      tab = memory(),
      archive = setup();
    const d = p.director!;
    d.phase = 'complete';
    d.recommendation = { id: 'B', revision: 1, reason: '复核前', caveat: '核对依据' };
    d.history.push({
      actor: 'model',
      kind: 'recommend',
      at: p.updatedAt,
      title: '推荐 B',
      ids: ['B'],
      choice: 'PickB',
      reason: '核对结果',
    });
    p.council.stage = 'complete';
    const consult = vi.fn(async () => ({
      provider: 'local' as const,
      model: d.model!,
      payload: { choice: 'A_score', text: '当前评分不代表实验成功。' },
    }));
    const store = createParallelEngine({ consult });
    const view = () => store.getState().project!;
    saveStudy(p, tab);
    store.getState().restore(loadStudy(tab)!);
    expect(view().council!.agenda).toEqual([]);
    expect(consult).not.toHaveBeenCalled();
    const before = view().director!.recommendation;
    store.getState().post('结束后的单独追问，请核对分支 A 的评分', 'R2');
    const [receipt] = archive.retainStudy(view(), ['B']);
    await vi.waitFor(() => expect(view().council!.agenda).toEqual([]));
    expect(consult).toHaveBeenCalledTimes(1);
    expect(view().director!.phase).toBe('complete');
    expect(view().director!.recommendation).toEqual(before);
    saveStudy(view(), tab);
    const reloaded = loadStudy(tab)!;
    expect(reloaded.council!.messages.at(-1)).toMatchObject({
      phase: 'respond',
      speaker: 'R2',
      target: 'user',
      branch: 'A',
      revision: 1,
    });
    expect(reloaded.director!.recommendation).toEqual(before);
    expect(archive.retainStudy(reloaded, ['B'])).toEqual([receipt]);
    expect([...archive.storage.values.values()].join('')).not.toContain('结束后的单独追问');
  });
  it('binds a manual child to the selected role rather than to the role of its parent', async () => {
    const p = await roundtable(),
      tab = memory();
    p.council.agenda = [];
    const store = createParallelEngine();
    store.getState().restore(p);
    store.getState().forkWith('A', 'R2');
    saveStudy(store.getState().project!, tab);
    expect(loadStudy(tab)!.branches[2]).toMatchObject({
      id: 'C',
      strategy: 'shortest',
      name: team()[1].strategy,
      author: 'R2',
      parentId: 'A',
      parentRevision: 1,
      locked: true,
      run: { status: 'paused' },
    });
  });
  it('rejects a conflicting verification only for the active edition and ignores forged permanent summaries', async () => {
    const p = await roundtable(),
      archive = setup(),
      tab = memory();
    const d = p.director!;
    p.council.messages[2].verification = 'conflict';
    p.council.agenda = [];
    p.council.stage = 'complete';
    d.phase = 'complete';
    d.recommendation = { id: 'A', revision: 1, reason: '复核前', caveat: '核对依据' };
    saveStudy(p, tab);
    expect(loadStudy(tab)).toBeUndefined();
    expect(() => archive.retainStudy(p, ['A'])).toThrow();
    p.branches[0].run.revision = 2;
    d.recommendation.revision = 2;
    const [receipt] = archive.retainStudy(p, ['A']);
    const key = HISTORY_PREFIX + receipt.batchId;
    const item = JSON.parse(archive.storage.getItem(key)!);
    item.branch.study.council.matches = 12;
    archive.storage.setItem(key, JSON.stringify(item));
    const reopened = setup(archive.storage);
    expect(reopened.ws.getState().history[0].branch?.study?.council).toBeUndefined();
    expect(reopened.retainedBranches(p)).toEqual([]);
    expect(reopened.timeline().find((row) => row.id === receipt.nodeId)?.summary).not.toContain('一致 12');
  });
});

async function awaitingReview() {
  const p = await roundtable();
  p.council.agenda = [];
  p.council.stage = 'complete';
  p.director!.phase = 'complete';
  p.director!.recommendation = { id: 'A', revision: 1, reason: '已完成的旧版建议', caveat: '待复核' };
  const requested = requestReview(p, p.council.messages[0].id, 'R2', '指定异议仅留在标签页');
  return requested as typeof p;
}

function acknowledge(p: Awaited<ReturnType<typeof awaitingReview>>, result: Statement['verification']) {
  const c = p.council;
  const ticket = c.messages.find((m) => m.id === c.agenda[0].replyTo)!;
  const receipt: Statement = {
    id: crypto.randomUUID(),
    at: p.updatedAt,
    cycle: c.cycle,
    phase: 'verify',
    speaker: ticket.target!,
    target: 'user',
    replyTo: ticket.id,
    reviewOf: ticket.reviewOf,
    branch: ticket.branch,
    revision: ticket.revision,
    metric: ticket.metric,
    verification: result,
    fact: '指定核对的事实卡',
    withheld: true,
    text: withheldOpinion,
  };
  c.messages.push(receipt);
  c.agenda.shift();
  return receipt;
}

describe('researcher-requested verification checkpoints', () => {
  it('preserves an interruption and resumes only one review before the new recommendation', async () => {
    const p = await awaitingReview(),
      tab = memory();
    const ticket = p.council.messages.at(-1)!;
    expect(p.director?.recommendation).toBeUndefined();
    p.council.speaking = 'R2';
    saveStudy(p, tab);
    const restored = loadStudy(tab)!;
    expect(restored.director).toMatchObject({ phase: 'paused', resumePhase: 'reviewing' });
    expect(restored.council!.speaking).toBeUndefined();
    expect(restored.council!.messages.at(-1)).toEqual(ticket);
    expect(restored.council!.agenda).toEqual([{ phase: 'verify', speaker: 'R2', replyTo: ticket.id }]);
    const branch = p.branches[0];
    const calls: string[] = [];
    const consult = vi.fn(async ({ phase }: { phase: string }) => {
      calls.push(phase);
      return {
        provider: 'local' as const,
        model: p.director!.model!,
        payload:
          phase === 'verify'
            ? { choice: 'CheckA', withheld: true, text: '不可公开的意见' }
            : { choice: 'PickA', text: '建议查看最新的来源。' },
      };
    });
    const lookup = vi.fn(async () => Response.json(branch.run.bundle));
    const execute = vi.fn();
    try {
      vi.stubGlobal('location', { hostname: '127.0.0.1' });
      vi.stubGlobal('fetch', lookup);
      const store = createParallelEngine({ consult, execute });
      const view = () => store.getState().project!;
      store.getState().restore(restored);
      expect(calls).toEqual([]);
      expect(lookup).not.toHaveBeenCalled();
      store.getState().resume();
      await vi.waitFor(() => expect(view().director!.phase).toBe('complete'));
      expect(calls).toEqual(['verify', 'decide']);
      expect(lookup).toHaveBeenCalledTimes(1);
      expect(execute).not.toHaveBeenCalled();
      expect(view().director?.recommendation?.id).toBe('A');
      saveStudy(view(), tab);
      const after = loadStudy(tab)!;
      expect(after.council!.agenda).toEqual([]);
      expect(after.council!.messages.at(-2)).toMatchObject({
        phase: 'verify',
        speaker: 'R2',
        target: 'user',
        reviewOf: ticket.reviewOf,
        replyTo: ticket.id,
        branch: 'A',
        revision: 1,
        metric: 'score',
        withheld: true,
      });
      expect([...tab.values.values()].join('')).not.toContain('不可公开的意见');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('freezes only completed reviews for this branch and revision and keeps their text tab-local', async () => {
    const p = await awaitingReview(),
      archive = setup(),
      tab = memory();
    const user = p.council.messages.at(-1)!;
    const receipt = acknowledge(p, 'gap');
    expect(saveStudy(p, tab)).toBeNull();
    const after = loadStudy(tab)!;
    expect(after.council!.messages.at(-1)).toEqual(receipt);
    const saved = archive.retainStudy(after);
    const timeline = setup(archive.storage).timeline();
    const [a, b] = saved.map((ref) => timeline.find((n) => n.id === ref.nodeId)!);
    expect(a.batch!.branch!.study!.council).toMatchObject({
      requested: 1,
      checks: 2,
      gaps: 1,
      matches: 1,
      latest: 'gap',
    });
    expect(a.summary).toContain('指定复核 1 次');
    expect(b.batch!.branch!.study!.council).toMatchObject({ requested: 0, checks: 0 });
    expect(b.summary).not.toContain('指定复核');
    const permanent = [...archive.storage.values.values()].join('');
    for (const secret of [receipt.text, receipt.fact, user.text, user.id, receipt.reviewOf])
      expect(permanent).not.toContain(secret);
    const another = requestReview(after, user.reviewOf!, 'R2', '第二条异议') as typeof p;
    acknowledge(another, 'match');
    expect(archive.retainStudy(another)).toEqual(saved);
    expect([...archive.storage.values.values()].join('')).toBe(permanent);
    another.branches[0].run.revision++;
    const [later] = archive.retainStudy(another, ['A']);
    const versioned = setup(archive.storage).timeline();
    expect(versioned.find((n) => n.id === later.nodeId)!.summary).not.toContain('指定复核');
    expect(versioned.find((n) => n.id === a.id)!.summary).toContain('指定复核 1 次');
  });

  it('redacts a withheld opinion even when a checkpoint contains the original model text', async () => {
    const p = await awaitingReview(),
      tab = memory();
    const receipt = acknowledge(p, 'gap');
    receipt.text = '被扣留的未核实推断';
    saveStudy(p, tab);
    const [key, serialized] = [...tab.values][0];
    expect(serialized).not.toContain(receipt.text);
    tab.values.set(key, serialized.replace(withheldOpinion, receipt.text));
    expect(loadStudy(tab)!.council!.messages.at(-1)).toMatchObject({
      withheld: true,
      text: withheldOpinion,
      fact: receipt.fact,
    });
  });

  it('rejects invalid reviewer, mismatched subject, duplicate receipt and crossed request links before writing', async () => {
    const pending = await awaitingReview();
    type Study = typeof pending;
    const received = structuredClone(pending);
    acknowledge(received, 'match');
    const last = (patch: Partial<Statement>) => (p: Study) =>
      Object.assign(p.council.messages.at(-1)!, patch);
    const mutations: [Study, (p: Study) => void][] = [
      [
        pending,
        (p) => {
          p.council.agenda[0].speaker = 'R1';
        },
      ],
      [
        pending,
        (p) => {
          p.council.agenda[0].phase = 'respond';
        },
      ],
      [
        pending,
        (p) => {
          p.council.agenda.push({ ...p.council.agenda[0] });
        },
      ],
      [
        pending,
        (p) => {
          p.council.messages.at(-1)!.target = 'R1';
          p.council.agenda[0].speaker = 'R1';
        },
      ],
      [pending, last({ reviewOf: pending.council.messages[3].id })],
      [pending, last({ reviewOf: pending.council.messages[1].id })],
      [pending, last({ branch: 'B' })],
      [pending, last({ metric: 'steps' })],
      [pending, last({ withheld: true })],
      [pending, last({ text: '超'.repeat(241) })],
      [
        pending,
        (p) => {
          p.branches[0].run.revision++;
        },
      ],
      [
        pending,
        (p) => {
          p.branches[0].disposition = 'retired';
        },
      ],
      [
        pending,
        (p) => {
          p.director!.phase = 'complete';
        },
      ],
      [
        received,
        (p) => {
          p.council.agenda.push({ ...pending.council.agenda[0] });
        },
      ],
      [received, last({ reviewOf: received.council.messages[2].id })],
      [received, last({ reviewOf: undefined })],
      [received, last({ speaker: 'R1' })],
      [received, last({ replyTo: received.council.messages[3].id })],
      [received, last({ branch: 'B' })],
      [received, last({ metric: 'steps' })],
      [received, last({ verification: undefined })],
      [
        received,
        (p) => {
          p.council.messages.push({ ...p.council.messages.at(-1)!, id: crypto.randomUUID() });
        },
      ],
    ];
    for (const [source, mutate] of mutations) {
      const invalid = structuredClone(source),
        tab = memory(),
        archive = setup();
      mutate(invalid);
      saveStudy(invalid, tab);
      expect(loadStudy(tab), String(mutate)).toBeUndefined();
      expect(() => archive.retainStudy(invalid, ['A']), String(mutate)).toThrow();
      expect(archive.storage.length).toBe(0);
    }
  });

  it('blocks a new conflict, accepts a fresh clean review, and reads legacy counts', async () => {
    const p = await awaitingReview(),
      tab = memory();
    const receipt = acknowledge(p, 'conflict');
    p.council.stage = 'complete';
    p.director!.phase = 'complete';
    p.director!.recommendation = { id: 'A', revision: 1, reason: '过期建议', caveat: '待核对' };
    saveStudy(p, tab);
    expect(loadStudy(tab)).toBeUndefined();
    expect(() => setup().retainStudy(p)).toThrow();
    delete p.director!.recommendation;
    const archive = setup(),
      [saved] = archive.retainStudy(p, ['A']);
    const key = HISTORY_PREFIX + saved.batchId;
    const raw = JSON.parse(archive.storage.getItem(key)!);
    raw.branch.study.recommended = true;
    archive.storage.setItem(key, JSON.stringify(raw));
    expect(
      setup(archive.storage)
        .timeline()
        .find((n) => n.id === saved.nodeId)!.summary,
    ).not.toContain('保留时推荐');
    raw.branch.study.council.requested = 45;
    archive.storage.setItem(key, JSON.stringify(raw));
    expect(setup(archive.storage).ws.getState().history[0].branch!.study!.council).toBeUndefined();
    delete raw.branch.study.council.requested;
    delete raw.branch.study.council.latest;
    archive.storage.setItem(key, JSON.stringify(raw));
    expect(setup(archive.storage).ws.getState().history[0].branch!.study!.council?.requested).toBe(0);
    const restored = requestReview(p, receipt.id, 'R1', '复核冲突是否已解决') as typeof p;
    acknowledge(restored, 'match');
    restored.council.stage = 'complete';
    restored.director!.phase = 'complete';
    restored.director!.recommendation = { id: 'A', revision: 1, reason: '已恢复', caveat: '待核对' };
    saveStudy(restored, tab);
    expect(loadStudy(tab)!.director!.recommendation?.id).toBe('A');
  });
});
