import { describe, expect, it } from 'vitest';
import { createResearchHistory, timelineForRoute, timelineNodes } from './history';
import { REVISION_KEY } from './history-revisions';
import { createWorkspaceStore } from '../store/useWorkspace';
import { createWorkflowStore } from '../workflow/store';
import { HISTORY_PREFIX } from '../store/inference-history';
import { DRAFTS_KEY, emptyExperiment, readDraftLibrary } from '../workflow/experiment';
import { routeLinkFor } from '../workflow/route-link';
import { readEvidence } from '../evidence/record';
import { proposal } from '../assistant/mission/proposal';
import type { EvidenceBundle } from '../evidence/types';
import { DEMO_ROUTES } from '../data/routes';
import { EXAMPLES } from '../data/examples';
import type { InferenceResult, SynthesisRoute } from '../types';

function memory() {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    key: (index: number) => [...data.keys()][index] ?? null,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
    removeItem: (key: string) => {
      data.delete(key);
    },
    entries: () => [...data.entries()],
  };
}
function setup(storage = memory()) {
  const ws = createWorkspaceStore(storage),
    wf = createWorkflowStore(storage);
  const actions = createResearchHistory(ws, wf, storage);
  return {
    ws,
    wf,
    storage,
    ...actions,
    rows: () => timelineNodes(ws.getState().history, wf.getState().drafts, storage),
    current: () => ws.getState().history.find((b) => b.id === ws.getState().activeBatchId)!,
    start: () => {
      ws.getState().openExample('aspirin');
      const result = ws.getState().result!;
      ws.getState().selectRoute(result.routes[0].id);
      const link = routeLinkFor(result.routes[0], ws.getState().history[0]);
      expect(wf.getState().createDraft(link!)).toBeNull();
      wf.getState().patchMetadata({ name: '原始记录', owner: '王工' });
      return result.routes;
    },
  };
}
function evidence(route: SynthesisRoute): EvidenceBundle {
  return {
    version: 1,
    resultId: 'lab-run',
    routeId: route.id,
    steps: route.reactions.map((r) => ({
      reactionId: r.id,
      topic: '离线检索记录',
      model: '测试数据',
      state: 'empty',
      neighbors: 0,
      retrievedAt: '2026-12-10T00:00:00Z',
      papers: [
        {
          title: '文献示例',
          journal: '测试',
          year: '2025',
          provider: '本地',
          doi: '10.1111/fixture',
          url: 'https://doi.org/10.1111/fixture',
        },
      ],
      patents: [],
      predictions: [],
      literature: 'ok',
    })),
  };
}

describe('research history and branching', () => {
  it('retains a new event per adoption and forks an earlier decision without rewriting the original', () => {
    const t = setup();
    const [a, b] = t.start();
    t.ws.getState().selectRoute(b.id);
    t.ws.getState().selectRoute(a.id);
    const source = t.current();
    const u = setup(t.storage);
    const steps = u.rows().filter((n) => n.kind === 'adoption');
    expect(steps.map((n) => n.route!.id)).toEqual([a.id, b.id, a.id]);
    expect(new Set(steps.map((n) => n.id)).size).toBe(3);
    const before = t.storage.getItem(HISTORY_PREFIX + source.id);
    const fork = u.forkResearch(steps[1], '分支乙');
    expect(u.current().id).not.toBe(source.id);
    expect(u.current().adoptedRouteId).toBe(b.id);
    expect(u.current().result?.id).toBe(source.result!.id);
    expect(u.current().branch?.parentId).toBe(steps[1].id);
    expect(u.rows().find((n) => n.id === fork.id)).toMatchObject({ kind: 'branch', branchName: '分支乙' });
    u.ws.getState().selectRoute(a.id);
    expect(t.storage.getItem(HISTORY_PREFIX + source.id)).toEqual(before);
    const v = setup(t.storage);
    expect(v.rows().find((n) => n.id === fork.id)?.route?.id).toBe(b.id);
    expect(v.current().adoptedRouteId).toBe(a.id);
    expect(v.current().branch?.name).toBe('分支乙');
    const initial = v.rows().find((n) => n.kind === 'inference')!;
    expect(v.forkResearch(initial, '重新比较').routeId).toBeUndefined();
    expect(v.current().adoptedRouteId).toBeNull();
    expect(v.wf.getState().drafts).toHaveLength(1);
  });
  it('copies parameters, metadata, reaction links and manual checks from a frozen version, isolating edits on either side', () => {
    const t = setup();
    const [route] = t.start();
    const original = t.wf.getState().document.id;
    t.wf.getState().add('operation', 'ACT-CPP-Parameters', { x: 0, y: 0 });
    const op = t.wf.getState().selectedNodeId!;
    t.wf.getState().patchNode(op, { reactionId: route.reactions[0].id });
    t.wf.getState().setParameter(op, 'dosage', 15);
    t.wf.getState().setManualStock('stock', {
      available: '22',
      unit: 'g',
      source: 'manual',
      sourceNote: '旧记录',
      updatedAt: '',
    });
    const point = t.rows().find((n) => n.kind === 'draft' && !n.archived)!;
    const id = t.saveSnapshot(point, '中期记录');
    t.wf.getState().setParameter(op, 'dosage', 17);
    t.wf.getState().patchMetadata({ owner: '周工' });
    const u = setup(t.storage);
    const version = u.rows().find((n) => n.id === id)!;
    expect(version.draft?.document.nodes.find((n) => n.id === op)?.data.parameters.dosage).toBe(15);
    const fork = u.forkResearch(version, '方案副本');
    const child = u.wf.getState();
    expect(fork.draftId).not.toBe(original);
    expect(child.document.id).toBe(fork.draftId);
    expect(child.metadata).toMatchObject({ owner: '王工', workflowId: fork.draftId, name: '方案副本' });
    expect(child.document.route?.provenance?.batchId).toBe(fork.batchId);
    expect(child.document.nodes.find((n) => n.id === op)?.data).toMatchObject({
      reactionId: route.reactions[0].id,
      parameters: { dosage: 15 },
    });
    expect(child.stocks.stock.sourceNote).toBe('旧记录');
    child.setParameter(op, 'dosage', 21);
    const v = setup(t.storage);
    expect(v.rows().find((n) => n.id === fork.id)?.parentId).toBe(id);
    expect(
      v
        .rows()
        .find((n) => n.id === fork.id)
        ?.draft?.document.nodes.find((n) => n.id === op)?.data.parameters.dosage,
    ).toBe(15);
    expect(v.wf.getState().document.nodes.find((n) => n.id === op)?.data.parameters.dosage).toBe(21);
    const source = readDraftLibrary(t.storage).drafts.find((d) => d.document.id === original)!;
    expect(source.document.nodes.find((n) => n.id === op)?.data.parameters.dosage).toBe(17);
    expect(source.metadata.owner).toBe('周工');
  });
  it('allows a different preview to branch from a draft, but never attaches that draft to the other candidate', () => {
    const t = setup();
    const [, b] = t.start();
    const parent = t.rows().find((n) => n.kind === 'draft' && !n.archived)!;
    expect(timelineForRoute(t.current(), b, parent.draft).canFork).toBe(false);
    const node = timelineForRoute(t.current(), b, undefined, parent.id);
    const fork = t.forkResearch(node, '另一条候选');
    expect(fork.draftId).toBeUndefined();
    expect(t.wf.getState().drafts).toHaveLength(1);
    expect(t.current().adoptedRouteId).toBe(b.id);
    expect(t.rows().find((n) => n.id === fork.id)?.parentId).toBe(parent.id);
  });
  it('does not associate an imported route link to the wrong model or batch', () => {
    const t = setup();
    t.start();
    const bad = structuredClone(t.wf.getState().drafts[0]);
    bad.document.route!.provenance!.resultId = 'stale';
    const [point] = timelineNodes(t.ws.getState().history, [bad]).filter((r) => r.kind === 'draft');
    expect(point.canFork).toBe(false);
    expect(() => t.forkResearch({ ...point, canFork: true }, '误绑')).toThrow();
  });
  it('restores independent drafts and previous committed versions without adding synthetic inference records', () => {
    const t = setup();
    t.wf.getState().createDraft();
    t.wf.getState().patchMetadata({ name: '独立实验' });
    const before = t.wf.getState();
    expect(before.submitReviewed(before, { kind: 'basic', patch: { name: '改名' } })).toBeNull();
    const archived = t.rows().find((n) => n.title === '独立实验' && n.archived)!;
    expect(archived.canFork).toBe(true);
    const fork = t.forkResearch(archived, '独立副本');
    expect(fork.batchId).toBeUndefined();
    const u = setup(t.storage);
    expect(u.rows().find((n) => n.id === fork.id)).toMatchObject({ branchName: '独立副本', kind: 'branch' });
    expect(u.wf.getState().drafts).toHaveLength(2);
    expect(u.ws.getState().history).toHaveLength(0);
    expect(u.wf.getState().document.route).toBeUndefined();
  });
  it.each(['batch', 'archive', 'draft'])('rolls back all new keys if the %s write fails', (phase) => {
    const t = setup();
    t.start();
    const save = t.storage.setItem;
    t.storage.setItem = (key, value) => {
      if (
        phase === 'batch'
          ? key.startsWith(HISTORY_PREFIX)
          : phase === 'draft'
            ? key === DRAFTS_KEY
            : key.startsWith('synapse.research.version.')
      )
        throw Error('quota');
      save(key, value);
    };
    const copy = t.storage.entries();
    const before = t.wf.getState().document;
    const entry = t.rows().find((n) => n.kind === 'draft' && !n.archived)!;
    expect(() => t.forkResearch(entry, '分支')).toThrow();
    expect(t.storage.entries()).toEqual(copy);
    expect(t.ws.getState().history).toHaveLength(1);
    expect(t.wf.getState().document).toBe(before);
    expect(t.wf.getState().drafts).toHaveLength(1);
  });
  it('keeps evidence qualified to the original result, reaction and selected route', () => {
    const t = setup();
    const [a, b] = DEMO_ROUTES.aspirin;
    const result: InferenceResult = {
      input: { mode: 'molecule', smiles: EXAMPLES[0].smiles },
      source: 'api',
      id: 'lab-run',
      routes: [a, b],
      createdAt: '2026-12-10T00:00:00.000Z',
    };
    t.ws.getState().retainMission(result, a.id, { strategy: 'balanced', maxRoutes: 3, maxSteps: 6 });
    const draft = emptyExperiment({ ...proposal(result, a), route: routeLinkFor(a, t.current())! });
    expect(t.wf.getState().importExperiment(draft)).toBeNull();
    expect(t.wf.getState().saveEvidence(t.wf.getState().document, evidence(a))).toBeNull();
    const node = t.rows().find((n) => n.kind === 'evidence')!;
    expect(node.canFork).toBe(true);
    const id = t.saveSnapshot({ ...node, evidence: [evidence(a), evidence(b)] }, '双路线文献');
    const u = setup(t.storage);
    const frozen = u.rows().find((n) => n.id === id)!;
    expect(frozen.evidence?.map((e) => e.routeId)).toEqual([a.id, b.id]);
    const fork = u.forkResearch(frozen, '实验分支');
    const v = setup(t.storage);
    const branch = v.rows().find((n) => n.id === fork.id)!;
    expect(branch.evidence?.map((e) => e.routeId)).toEqual([a.id, b.id]);
    expect(readEvidence(v.wf.getState().document)).toMatchObject({ routeId: a.id, resultId: result.id });
    expect(v.wf.getState().document.route?.provenance?.batchId).toBe(fork.batchId);
    const preview = timelineForRoute(v.current(), b, undefined, branch.id);
    const isolated = v.forkResearch({ ...preview, evidence: branch.evidence }, '仅候选');
    const leaf = setup(t.storage)
      .rows()
      .find((n) => n.id === isolated.id)!;
    expect(leaf.draft).toBeUndefined();
    expect(leaf.evidence?.map((e) => e.routeId)).toEqual([a.id, b.id]);
    expect(() => v.saveSnapshot({ ...preview, evidence: [{ ...evidence(b), resultId: 'stale' }] })).toThrow();
  });
  it('isolates corrupt archive rows, wrong source evidence and demo submissions', () => {
    const t = setup();
    const [a] = t.start();
    const node = timelineForRoute(t.current(), a);
    expect(() => t.saveSnapshot({ ...node, evidence: [evidence(a)] })).toThrow();
    expect(() => t.forkResearch({ ...node, evidence: [evidence(a)] }, '测试')).toThrow();
    t.storage.setItem('synapse.research.version.v1:bad', '{bad');
    t.storage.setItem(REVISION_KEY, '[{"id":"bad"}]');
    expect(t.rows().some((row) => row.id === node.id)).toBe(true);
  });
});

describe('version safeguards', () => {
  it('a second-generation branch retains the original parent, archived source, and its own independent current draft', () => {
    const t = setup();
    t.start();
    const first = t.rows().find((n) => n.kind === 'draft' && !n.archived)!;
    const left = t.forkResearch(first, '第一分支');
    t.wf.getState().patchMetadata({ notes: '仅给第二代' });
    const second = t
      .rows()
      .find((n) => n.kind === 'draft' && !n.archived && n.draft?.document.id === left.draftId)!;
    const snapshot = t.saveSnapshot(second, '第一分支核对点');
    const right = t.forkResearch(t.rows().find((n) => n.id === snapshot)!, '第二分支');
    expect(right.batchId).not.toBe(left.batchId);
    expect(right.draftId).not.toBe(left.draftId);
    const reopened = setup(t.storage);
    expect(reopened.current().branch).toMatchObject({ name: '第二分支', parentId: snapshot });
    expect(reopened.wf.getState().metadata.notes).toBe('仅给第二代');
    expect(reopened.wf.getState().document.route?.provenance?.batchId).toBe(right.batchId);
    expect(reopened.rows().find((n) => n.id === left.id)).toMatchObject({
      branchName: '第一分支',
      parentId: first.id,
    });
    expect(reopened.rows().find((n) => n.id === snapshot)?.branchId).toBe(left.id);
    expect(reopened.rows().find((n) => n.id === right.id)?.branchId).toBe(right.id);
  });
  it('prevents a stale live draft from a different tab from being mistaken for the current version; frozen copies stay available', () => {
    const t = setup();
    t.start();
    const point = t.rows().find((n) => n.kind === 'draft' && !n.archived)!;
    const named = t.saveSnapshot(point, '见证版本');
    const other = setup(t.storage);
    expect(other.wf.getState().patchMetadata({ owner: '已更新' })).toBeNull();
    const before = t.storage.entries();
    expect(() => t.forkResearch(point, '旧活动草稿')).toThrow(/已变化/);
    expect(() => t.saveSnapshot(point, '旧活动草稿')).toThrow(/已变化/);
    expect(t.storage.entries()).toEqual(before);
    const copy = t.forkResearch(t.rows().find((n) => n.id === named)!, '之前的快照');
    const restored = setup(t.storage);
    expect(restored.wf.getState().document.id).toBe(copy.draftId);
    expect(restored.wf.getState().metadata.owner).toBe('王工');
    expect(restored.wf.getState().drafts.some((d) => d.metadata.owner === '已更新')).toBe(true);
  });
  it('refuses a missing result or a reused result ID with a different candidate graph', () => {
    const t = setup();
    t.start();
    const batch = t.current();
    const key = HISTORY_PREFIX + batch.id;
    const node = timelineForRoute(batch, batch.result!.routes[0]);
    const old = JSON.parse(t.storage.getItem(key)!);
    old.result.routes[0].name = '另一次不相同的记录';
    t.storage.setItem(key, JSON.stringify(old));
    expect(() => t.forkResearch(node, '错误版本')).toThrow(/已变化/);
    t.storage.removeItem(key);
    expect(() => t.saveSnapshot(node, '错误版本')).toThrow(/已变化/);
  });
  it('uses one tab-local checkpoint per edit group and survives quota failure without blocking a draft save', () => {
    const storage = memory(),
      session = memory();
    const t = setup(storage);
    const read = session.getItem,
      write = session.setItem;
    let reads = 0,
      writes = 0;
    session.getItem = (k) => {
      reads++;
      return read(k);
    };
    session.setItem = (k, v) => {
      writes++;
      write(k, v);
    };
    const windowBefore = Object.getOwnPropertyDescriptor(globalThis, 'window');
    Object.defineProperty(globalThis, 'window', {
      value: { localStorage: storage, sessionStorage: session },
      configurable: true,
    });
    try {
      t.wf.getState().createDraft();
      for (let i = 0; i < 20; i++) t.wf.getState().patchMetadata({ notes: '甲'.repeat(i + 1) });
      expect(reads).toBe(1);
      expect(writes).toBe(1);
      expect(storage.getItem(REVISION_KEY)).toBeNull();
      session.setItem = () => {
        throw Error('QuotaExceededError');
      };
      expect(t.wf.getState().saveDraft()).toBeNull();
      expect(t.wf.getState().hasUnsavedChanges).toBe(false);
      expect(readDraftLibrary(storage).drafts[0].metadata.notes.length).toBe(20);
    } finally {
      if (windowBefore) Object.defineProperty(globalThis, 'window', windowBefore);
      else Reflect.deleteProperty(globalThis, 'window');
    }
  });
  it('rolling limits have no effect on explicitly named snapshots, including across independent draft branches', () => {
    const t = setup();
    t.wf.getState().createDraft();
    const selected = t.rows().find((r) => r.kind === 'draft')!;
    const id = t.saveSnapshot(selected, '早期版本');
    for (let i = 0; i < 18; i++) {
      const s = t.wf.getState();
      expect(
        s.submitReviewed(s, { kind: 'basic', patch: { name: '批次 ' + i, notes: 'X'.repeat(26000) } }),
      ).toBeNull();
    }
    const versions = t.storage.getItem(REVISION_KEY)!;
    expect(versions.length).toBeLessThanOrEqual(256 * 1024);
    expect(JSON.parse(versions).length).toBeLessThanOrEqual(12);
    const point = setup(t.storage)
      .rows()
      .find((n) => n.id === id)!;
    const fork = t.forkResearch(point, '独立分支');
    const child = setup(t.storage);
    const grand = child.forkResearch(child.rows().find((row) => row.id === fork.id)!, '独立分支二代');
    const final = setup(t.storage);
    expect(final.rows().find((n) => n.id === grand.id)).toMatchObject({
      parentId: fork.id,
      branchName: '独立分支二代',
    });
    expect(final.wf.getState().drafts).toHaveLength(3);
    expect(final.ws.getState().history).toHaveLength(0);
  });
});

describe('timeline ancestry', () => {
  it('points at the earlier state after editing the source, without duplicating the current draft in history', () => {
    const t = setup();
    t.start();
    const current = t.rows().find((row) => row.kind === 'draft' && !row.archived)!;
    const id = t.saveSnapshot(current, '核对时点');
    expect(t.rows().filter((row) => row.id === current.id)).toHaveLength(1);
    t.wf.getState().patchMetadata({ owner: '新负责人' });
    const rows = setup(t.storage).rows();
    const target = rows.find((row) => row.id === id)!;
    const parent = rows.find((row) => row.id === target.parentId)!;
    expect(parent.draft?.metadata.owner).toBe('王工');
    expect(rows.find((row) => row.kind === 'draft' && !row.archived)?.draft?.metadata.owner).toBe('新负责人');
    expect(new Set(rows.map((row) => row.id)).size).toBe(rows.length);
  });
  it('does not duplicate the same adoption from another tab', () => {
    const first = setup();
    const [, b] = first.start();
    const other = setup(first.storage);
    first.ws.getState().selectRoute(b.id);
    const time = first.current().adoptedAt;
    other.ws.getState().selectRoute(b.id);
    expect(other.current().adoptedAt).toEqual(time);
    expect(
      setup(first.storage)
        .rows()
        .filter((n) => n.kind === 'adoption' && n.route?.id === b.id),
    ).toHaveLength(1);
  });
});

describe('saved comparison lens', () => {
  it('restores both candidates, mode and mix without changing the actual adoption', () => {
    const lab = setup();
    const [a, b] = lab.start();
    const first = lab.rows().find((n) => n.kind === 'draft' && !n.archived)!;
    const comparison = { base: a.id, candidate: b.id, mode: 'evidence' as const, mix: 0.35 };
    const snapshot = lab.saveSnapshot({ ...first, comparison }, '核对版本');
    const restored = setup(lab.storage);
    const version = restored.rows().find((n) => n.id === snapshot)!;
    expect(version.comparison).toEqual(comparison);
    const branch = restored.forkResearch(version, '新方向');
    const recent = setup(lab.storage).rows();
    expect(recent.find((n) => n.id === branch.id)?.comparison).toEqual(comparison);
    expect(lab.current().adoptedRouteId).toBe(a.id);
  });
  it('never restores references to a candidate outside this result', () => {
    const lab = setup();
    const [a] = lab.start();
    const id = lab.saveSnapshot(
      { ...lab.rows()[0], comparison: { base: a.id, candidate: 'other', mode: 'lab', mix: 2 } },
      '版本',
    );
    expect(lab.rows().find((n) => n.id === id)?.comparison).toBeUndefined();
  });
});
