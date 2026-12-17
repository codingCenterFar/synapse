import { describe, expect, it } from 'vitest';
import { proposal } from '../assistant/mission/proposal';
import { attachEvidence } from '../evidence/record';
import type { InferenceBatch } from '../store/inference-history';
import type { SynthesisRoute } from '../types';
import { emptyWorkflow } from '../workflow/adapter';
import { emptyExperiment } from '../workflow/experiment';
import { routeLinkFor } from '../workflow/route-link';
import type { WorkflowNode } from '../workflow/types';
import { buildSpace, type ResearchSpace, type SpaceNode } from './data';
import { placement, type Exhibit } from './layout';
import {
  catalog,
  cursorFor,
  entrance,
  missionCursor,
  present,
  resolve,
  subjects,
  type Cursor,
} from './navigation';

const stamp = '2026-01-02T00:00:00.000Z';
function batch(id: string): InferenceBatch {
  const input = { name: '目标', smiles: 'CCO', mode: 'molecule' as const };
  const route: SynthesisRoute = {
    id: 'same-route',
    name: '同名路线',
    description: '',
    score: 65,
    availability: 40,
    duration: '未知',
    steps: 2,
    nodes: [
      { id: 'source', name: '起始', smiles: 'C', kind: 'starting' },
      { id: 'mid', name: '中间结构', smiles: 'CC', kind: 'intermediate' },
      { id: 'target', name: '目标', smiles: 'CCO', kind: 'target' },
    ],
    reactions: [
      { id: 'r1', name: '记录甲', inputs: ['source'], output: 'mid', description: '' },
      { id: 'r2', name: '记录乙', inputs: ['mid'], output: 'target', description: '' },
    ],
    edges: [
      { id: 'e1', source: 'source', target: 'mid', label: '关联' },
      { id: 'e2', source: 'mid', target: 'target', label: '关联' },
    ],
  };
  return {
    id,
    input,
    options: { strategy: 'balanced', maxRoutes: 3, maxSteps: 6 },
    source: 'api',
    result: { id: 'same-result', input, source: 'api', createdAt: stamp, routes: [route] },
    status: 'succeeded',
    startedAt: stamp,
    finishedAt: stamp,
    lastOpenedAt: 1,
    error: null,
    adoptedRouteId: route.id,
    adoptedAt: stamp,
  };
}
function operation(id: string, reactionId?: string): WorkflowNode {
  return {
    id,
    type: 'workflow',
    position: { x: 0, y: 0 },
    data: {
      kind: 'operation',
      platformId: 2,
      operationCode: 'TEST',
      operationName: '同名节点',
      fields: [],
      parameters: {},
      note: '',
      reactionId,
    },
  };
}
function experiment(id: string, b?: InferenceBatch) {
  const doc = emptyWorkflow('同名草稿');
  doc.id = id;
  if (b) doc.route = routeLinkFor(b.result!.routes[0], b)!;
  doc.nodes = [operation('op1', 'r1'), operation('op2', 'r2'), operation('op3', 'r2'), operation('op4')];
  return doc;
}
function review(b: InferenceBatch) {
  const result = b.result!,
    route = result.routes[0];
  const doc = proposal(result, route);
  doc.id = 'correct';
  doc.route = routeLinkFor(route, b)!;
  return attachEvidence(doc, {
    version: 1,
    resultId: result.id,
    routeId: route.id,
    steps: route.reactions.map((r) => ({
      reactionId: r.id,
      topic: '测试题录',
      retrievedAt: stamp,
      model: 'fixture',
      neighbors: 1,
      patents: [{ id: 'US1234567A1', row: 1, match: 'analog', similarity: 0.5, conditions: {} }],
      predictions: [],
      state: 'weak',
      papers: [],
      literature: 'empty',
    })),
  });
}
function find(graph: ResearchSpace, kind: SpaceNode['kind'], draftId?: string) {
  const match = graph.nodes.find((n) => n.kind === kind && (!draftId || n.draftId === draftId));
  if (!match) throw new Error('缺少合成测试节点 ' + kind);
  return match;
}

describe('research-space navigation', () => {
  it('keeps route, scenario, lab and retained mission entrances tied to their own batches', () => {
    const a = batch('a'),
      b = batch('b');
    const first = experiment('first', a),
      second = experiment('second', b);
    const graph = buildSpace(
      { history: [a, b], result: b.result, activeBatchId: b.id },
      {
        drafts: [emptyExperiment(first), emptyExperiment(second)],
        document: first,
        selectedNodeId: 'op3',
      },
    );
    const lab = resolve(graph, entrance(graph, { from: 'workflow' }));
    expect(lab.doc).toBe(first);
    expect(lab.batch?.batch).toBe(a);
    expect(lab.op).toBe(first.nodes[2]);
    expect(lab.reaction?.reaction).toBe(a.result!.routes[0].reactions[1]);
    const other = resolve(graph, entrance(graph, { from: 'routes', batchId: b.id, routeId: 'same-route' }));
    expect(other.doc).toBe(second);
    expect(other.route?.route).toBe(b.result!.routes[0]);
    expect(resolve(graph, entrance(graph, { from: 'strategy', strategyId: 'batch:a' })).doc).toBe(first);
    const pointer = { batchId: a.id, resultId: 'same-result', routeId: 'same-route', draftId: first.id };
    expect(resolve(graph, missionCursor(graph, pointer)!).doc).toBe(first);
    expect(missionCursor(graph, { ...pointer, draftId: 'second' })).toBeUndefined();
    expect(missionCursor(graph, { ...pointer, resultId: 'wrong' })).toBeUndefined();
    const switched = resolve(graph, {
      level: 'routes',
      project: other.route!.targetId!,
      route: other.route!.routeKey,
      batch: other.route!.batchKey,
    });
    expect(switched.result).toBe(b.result);
    expect(switched.drafts.map((n) => n.document)).toEqual([second]);
  });

  it('does not reuse an unrelated active batch or sibling draft when a deep link has expired', () => {
    const b = batch('current');
    const graph = buildSpace(
      { history: [b], result: b.result, activeBatchId: b.id },
      { document: experiment('present', b) },
    );
    const current = cursorFor(find(graph, 'route'), 'routes');
    expect(resolve(graph, { ...current, batch: 'expired' }).batch).toBeUndefined();
    expect(resolve(graph, { ...current, batch: 'expired' }).route).toBeUndefined();
    expect(resolve(graph, { ...current, route: 'expired' }).route).toBeUndefined();
    expect(resolve(graph, { ...current, draft: 'expired' }).doc).toBeUndefined();
    expect(resolve(graph, { ...current, op: 'removed', level: 'equipment' }).op).toBeUndefined();
  });

  it('uses stored source snapshots without borrowing the current result for an identical target', () => {
    const active = batch('live');
    const detached = experiment('detached', batch('archived'));
    const legacy = experiment('legacy', active);
    delete legacy.route!.provenance;
    const graph = buildSpace(
      { history: [active], activeBatchId: active.id, result: active.result },
      { drafts: [emptyExperiment(legacy), emptyExperiment(detached)] },
    );
    for (const doc of [legacy, detached]) {
      const snapshot = find(graph, 'route', doc.id);
      const c: Cursor = {
        level: 'routes',
        project: snapshot.targetId!,
        route: snapshot.routeKey,
        batch: snapshot.batchKey,
      };
      const r = resolve(graph, c);
      expect(r.route).toBe(snapshot);
      expect(r.doc).toBe(doc);
      expect(r.batch).toBeUndefined();
      expect(r.result).toBeUndefined();
      expect(present(r, c).wires).toEqual([]);
      const step = resolve(graph, cursorFor(find(graph, 'operation', doc.id), 'equipment'));
      expect(step.reaction?.snapshot).toBe(true);
      expect(step.reaction?.reactionId).toBe('r1');
    }
  });

  it('preserves a lone experiment without a target and never consumes an unrelated same-id reaction', () => {
    const inference = batch('active');
    const doc = experiment('independent');
    const graph = buildSpace(
      { history: [inference], activeBatchId: inference.id, result: inference.result },
      { document: doc },
    );
    const c = cursorFor(find(graph, 'operation', doc.id), 'equipment');
    const s = resolve(graph, c);
    expect(s.doc).toBe(doc);
    expect(s.op).toBe(doc.nodes[0]);
    expect(s.target).toBeUndefined();
    expect(s.batch).toBeUndefined();
    expect(s.route).toBeUndefined();
    expect(s.reaction).toBeUndefined();
    expect(s.evidenceSource).toBeUndefined();
    expect(s.available).not.toContain('routes');
    expect(present(s, c).items).toMatchObject([{ id: 'op1', caption: '实验操作' }]);
  });

  it('keeps the original target in view when predictions list an intermediate first', () => {
    const b = batch('inference');
    const graph = buildSpace({ history: [b] }, { document: experiment('lab', b) });
    const batchNode = graph.nodes.find((n) => n.kind === 'batch')!;
    const c = cursorFor(batchNode, 'routes');
    for (const level of ['routes', 'molecule'] as const) {
      const cursor = { ...c, level };
      const s = resolve(graph, cursor);
      expect(s.member?.kind).toBe('target');
      expect(s.reaction?.reactionId).toBe('r2');
      expect(present(s, cursor).selected).toBe('target');
    }
    expect(resolve(graph, { ...c, reaction: 'r1' }).reaction?.reactionId).toBe('r1');
    expect(resolve(graph, { ...c, node: 'missing' }).reaction).toBeUndefined();
  });

  it('a selected starting molecule has no producing reaction; an intermediate retains its identity at deeper levels', () => {
    const b = batch('one'),
      doc = experiment('one', b);
    const graph = buildSpace({ history: [b] }, { document: doc });
    const cursor = cursorFor(find(graph, 'route'), 'routes');
    const input = { ...cursor, node: 'source', reaction: 'r2' };
    const raw = resolve(graph, input);
    expect(raw.member?.kind).toBe('starting');
    expect(raw.reaction).toBeUndefined();
    expect(raw.available).not.toContain('evidence');
    expect(present(raw, input).selected).toBe('source');
    const mid = { ...cursor, node: 'mid', reaction: 'r2' };
    const selected = resolve(graph, mid);
    expect(selected.reaction?.reactionId).toBe('r1');
    const overview = present(selected, mid);
    const molecule = overview.items.find((n) => n.id === 'mid')!;
    expect(overview.selected).toBe(molecule.id);
    const detail = cursorFor(selected.reaction!, 'evidence');
    const evidence = present(resolve(graph, detail), detail);
    expect(evidence.items).toMatchObject([
      { identity: molecule.identity, title: molecule.title, smiles: molecule.smiles },
    ]);
    const second = { ...cursor, reaction: 'r2' };
    const target = resolve(graph, second);
    expect(target.op).toBe(doc.nodes[1]);
    expect(present(target, second).selected).toBe('target');
  });

  it('does not substitute another draft’s evidence or show a stale review as the newly assigned reaction', () => {
    const b = batch('b');
    const good = review(b);
    const bad = { ...structuredClone(good), id: 'changed' };
    const operation = bad.nodes.find((n) => n.data.kind === 'operation')!;
    operation.data.reactionId = 'r2';
    const graph = buildSpace({ history: [b] }, { drafts: [emptyExperiment(good)], document: bad });
    const ok = resolve(graph, cursorFor(find(graph, 'evidence', good.id), 'evidence'));
    expect(ok.evidenceSource?.resultId).toBe(b.result!.id);
    expect(ok.reaction?.reactionId).toBe('r1');
    const c = cursorFor(find(graph, 'operation', bad.id), 'equipment');
    const s = resolve(graph, c);
    expect(s.doc).toBe(bad);
    expect(s.reaction).toBeUndefined();
    expect(s.evidenceSource).toBeUndefined();
    const [item] = present(s, c).items;
    expect(item.smiles).toBe('CC');
    expect(item.caption).toContain('待核对');
    expect(item.caption).not.toContain('记录乙');
  });

  it('resolves the explicit instrument library independent of the number of real projects', () => {
    const c: Cursor = { level: 'lab', project: 'catalog:ACT-REP-TASK', op: 'ACT-REP-TASK' };
    for (const n of [0, 1, 3, 6]) {
      const docs = Array.from({ length: n }, (_, i) => emptyExperiment(experiment('project-' + i)));
      const graph = buildSpace({}, { drafts: docs });
      const before = subjects(graph).map((p) => p.id);
      const s = resolve(graph, c);
      expect(s.fromLibrary).toBe(true);
      expect(s.op?.data.operationCode).toBe(c.op);
      expect(s.project?.operation).toBe(s.op);
      expect(s.doc).toBeUndefined();
      expect(s.available).toContain('lab');
      expect(present(s, c).selected).toBe(c.op);
      expect(s.projects.map((p) => p.id)).toEqual(before);
      expect(graph.counts.experiment).toBe(n);
      if (n >= 3) expect(before.some((id) => id.startsWith(catalog))).toBe(false);
    }
  });
});

describe('paged presentation and layout', () => {
  it('retains absolute operation numbers, excludes cross-page edges and isolates equipment closeups', () => {
    const doc = experiment('long');
    doc.nodes = Array.from({ length: 14 }, (_, i) => operation('item-' + i));
    doc.edges = doc.nodes.slice(1).map((n, i) => ({ id: 'e' + i, source: doc.nodes[i].id, target: n.id }));
    const graph = buildSpace({}, { document: doc, selectedNodeId: 'item-12' });
    const c = entrance(graph, { from: 'workflow' });
    const s = resolve(graph, c);
    const page = present(s, c);
    expect(page.all).toHaveLength(14);
    expect(page.offset).toBe(9);
    expect(page.items.map((n) => n.index)).toEqual([10, 11, 12, 13, 14]);
    expect(page.wires).toHaveLength(4);
    expect(page.selected).toBe('item-12');
    const ids = new Set(page.items.map((n) => n.id));
    expect(page.wires.every((e) => ids.has(e.source) && ids.has(e.target) && e.source !== e.target)).toBe(
      true,
    );
    const zoom = { ...c, level: 'equipment' as const };
    const closeup = present(resolve(graph, zoom), zoom);
    expect(closeup.items).toHaveLength(1);
    expect(closeup.items[0].index).toBe(13);
    expect(closeup.items[0].identity).toBe(page.items[3].identity);
    expect(closeup.wires).toEqual([]);
  });
  it('keeps an ordered DAG in rank order and uses finite fallback positions for cycles and disconnected items', () => {
    const exhibit: Exhibit = {
      key: 'layout-fixture',
      level: 'routes',
      selected: 'a',
      dark: true,
      focus: false,
      split: false,
      items: ['a', 'b', 'c', 'd'].map((id, i) => ({
        id,
        title: id,
        index: i + 1,
        caption: '',
        identity: id,
      })),
      wires: [
        { source: 'a', target: 'b' },
        { source: 'a', target: 'c' },
        { source: 'b', target: 'd' },
        { source: 'c', target: 'd' },
      ],
    };
    for (const aspect of [0.6, 1.7]) {
      const positions = placement(exhibit, aspect);
      const axis = aspect < 0.92 ? 'z' : 'x';
      for (const e of exhibit.wires)
        expect(positions.get(e.source)![axis]).toBeLessThan(positions.get(e.target)![axis]);
      const cycle = placement(
        {
          ...exhibit,
          wires: [...exhibit.wires, { source: 'd', target: 'a' }, { source: 'absent', target: 'c' }],
        },
        aspect,
      );
      expect(cycle.size).toBe(4);
      expect(
        [...cycle.values()].every((p) => Number.isFinite(p.x) && Number.isFinite(p.z) && p.scale > 0),
      ).toBe(true);
      expect(new Set([...cycle.values()].map((p) => p.x + ',' + p.z)).size).toBe(4);
    }
  });
});
