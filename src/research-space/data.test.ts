import { describe, expect, it } from 'vitest';
import { proposal } from '../assistant/mission/proposal';
import { attachEvidence } from '../evidence/record';
import type { EvidenceBundle, StepEvidence } from '../evidence/types';
import type { InferenceBatch } from '../store/inference-history';
import type { InferenceResult, MoleculeInput, SynthesisRoute } from '../types';
import { emptyWorkflow } from '../workflow/adapter';
import { emptyExperiment } from '../workflow/experiment';
import { routeLinkFor } from '../workflow/route-link';
import type { WorkflowDocument, WorkflowNode } from '../workflow/types';
import { buildSpace, type ResearchSpace, type SpaceKind } from './data';

const stamp = '2026-01-01T00:00:00.000Z';
const rows = (graph: ResearchSpace, kind: SpaceKind) => graph.nodes.filter((n) => n.kind === kind);
const molecule = (smiles = 'CCO'): MoleculeInput => ({ name: '测试目标', smiles, mode: 'molecule' });

// Synthetic graph with repeated identifiers. No inference, browser storage or
// experimental procedure is involved.
function candidate(id = 'shared:route', smiles = 'CCO'): SynthesisRoute {
  return {
    id,
    name: '同名候选',
    description: '',
    duration: '未知',
    score: 50,
    availability: 50,
    steps: 2,
    nodes: [
      { id: 'a', kind: 'starting', name: '输入', smiles: 'CCO' },
      { id: 'b', kind: 'intermediate', name: '记录', smiles: 'OCC' },
      { id: 'c', kind: 'target', name: '测试目标', smiles },
    ],
    reactions: [
      { id: 'rx:1', name: '第一项', inputs: ['a'], output: 'b', description: '' },
      { id: 'rx:2', name: '第二项', inputs: ['b'], output: 'c', description: '' },
    ],
    edges: [
      { id: 'a-b', source: 'a', target: 'b', label: '记录' },
      { id: 'b-c', source: 'b', target: 'c', label: '记录' },
    ],
  };
}
function batch(id = 'first', smiles = 'CCO'): InferenceBatch {
  const input = molecule(smiles);
  const result: InferenceResult = {
    id: 'reused-result',
    input,
    source: 'api',
    createdAt: stamp,
    routeProvider: 'intranet',
    routes: [candidate('shared:route', smiles)],
  };
  return {
    id,
    result,
    input,
    source: 'api',
    options: { strategy: 'balanced', maxRoutes: 3, maxSteps: 6 },
    adoptedAt: stamp,
    adoptedRouteId: 'shared:route',
    status: 'succeeded',
    startedAt: stamp,
    finishedAt: stamp,
    lastOpenedAt: 10,
    error: null,
  };
}
function operation(id: string, reactionId?: string): WorkflowNode {
  return {
    id,
    type: 'workflow',
    position: { x: 0, y: 0 },
    data: {
      kind: 'operation',
      operationName: '重复操作',
      operationCode: 'GENERIC',
      platformId: 2,
      parameters: {},
      fields: [],
      note: '',
      reactionId,
    },
  };
}
function draft(id: string, b?: InferenceBatch): WorkflowDocument {
  const doc = emptyWorkflow('同名实验');
  doc.id = id;
  if (b) doc.route = routeLinkFor(b.result!.routes[0], b)!;
  doc.nodes = [
    operation('duplicate', 'rx:1'),
    operation('second', 'rx:1'),
    operation('unknown', 'foreign'),
    operation('none'),
  ];
  return doc;
}
function validStep(reactionId: string): StepEvidence {
  const doi = '10.0000/' + (reactionId === 'rx:1' ? 'Sample' : 'sample');
  return {
    reactionId,
    retrievedAt: stamp,
    topic: '合成测试数据',
    model: 'fixture',
    neighbors: 1,
    state: 'weak',
    predictions: [],
    literature: 'ok',
    patents: [{ id: 'US1234567A1', row: 1, match: 'analog', similarity: 0.6, conditions: {} }],
    papers: [
      {
        doi,
        url: 'https://doi.org/' + doi,
        title: '测试记录',
        year: '2025',
        journal: 'fixture',
        provider: 'fixture',
      },
    ],
  };
}
function review(id: string, b: InferenceBatch, steps?: StepEvidence[]) {
  const result = b.result!,
    route = result.routes[0];
  const doc = proposal(result, route);
  doc.id = id;
  doc.route = routeLinkFor(route, b)!;
  const bundle: EvidenceBundle = {
    version: 1,
    resultId: result.id,
    routeId: route.id,
    steps: steps ?? route.reactions.map((r) => validStep(r.id)),
  };
  return attachEvidence(doc, bundle);
}

describe('research-space projection', () => {
  it('excludes the untouched transient document, supports an editor-only target, and waits for product selection', () => {
    const graph = buildSpace({}, { document: emptyWorkflow() });
    expect(graph.nodes).toEqual([]);
    expect(graph.focusId).toBeUndefined();
    const editor = molecule();
    const active = buildSpace({}, {}, { editor });
    expect(active.nodes).toHaveLength(1);
    expect(active.byId.get(active.focusId!)?.input).toBe(editor);
    expect(active.nodes[0]).toMatchObject({ kind: 'target', active: true, editor: true, smiles: 'CCO' });
    const reaction: MoleculeInput = { mode: 'reaction', smiles: 'CCO>>CC.O' };
    expect(buildSpace({}, {}, { editor: reaction }).nodes).toHaveLength(0);
    expect(buildSpace({}, {}, { editor: { ...reaction, targetSmiles: 'CC' } }).nodes[0].smiles).toBe('CC');
    expect(buildSpace({}, {}, { editor: molecule('') }).nodes).toHaveLength(0);
  });

  it('merges only chemically equivalent targets and preserves unsuccessful history without inventing routes', () => {
    const a = batch('one'),
      b = batch('two', 'OCC');
    const c = batch('third', 'N[C@@H](C)C(=O)O'),
      d = batch('fourth', 'N[C@H](C)C(=O)O');
    d.status = 'failed';
    d.result = null;
    d.error = '测试失败';
    const graph = buildSpace(
      { history: [a, b, c, d], activeBatchId: b.id, result: b.result },
      {},
      { editor: molecule() },
    );
    expect(graph.counts).toMatchObject({ target: 3, batch: 4, route: 3, reaction: 6 });
    const batches = rows(graph, 'batch');
    expect(batches[0].targetId).toBe(batches[1].targetId);
    expect(batches[2].targetId).not.toBe(batches[3].targetId);
    expect(batches[1].batch).toBe(b);
    expect(batches[1].result?.input).toBe(b.input);
    expect(batches[3].detail).toContain('失败');
    expect(graph.neighbors.get(batches[3].id)?.map((n) => n.kind)).toEqual(['target']);
    expect(buildSpace({ result: b.result }).counts).toMatchObject({ target: 1, batch: 1, route: 1 });
    expect(buildSpace({ history: [a], result: structuredClone(a.result) }).counts.batch).toBe(1);
  });

  it('binds only by full provenance regardless of the active route and keeps multiple drafts and repeated operations distinct', () => {
    const a = batch('a'),
      b = batch('b');
    const first = draft('draft:a', a),
      second = draft('draft:b', a),
      current = draft('standalone');
    const original = structuredClone({ a, b, first, second, current });
    const input = {
      history: [a, b],
      activeBatchId: b.id,
      result: b.result,
      selectedRouteId: b.adoptedRouteId,
    };
    const workflow = {
      drafts: [emptyExperiment(first), emptyExperiment(second)],
      document: current,
      selectedNodeId: 'duplicate',
      hasUnsavedChanges: true,
    };
    const graph = buildSpace(input, workflow);
    const [routeA, routeB] = rows(graph, 'route');
    expect(routeA.route).toBe(a.result!.routes[0]);
    expect(routeB.active).toBe(true);
    expect(graph.neighbors.get(routeB.id)?.some((n) => n.kind === 'experiment')).toBe(false);
    expect(
      graph.neighbors
        .get(routeA.id)
        ?.filter((n) => n.kind === 'experiment')
        .map((n) => n.document),
    ).toEqual([first, second]);
    const ops = rows(graph, 'operation');
    expect(ops).toHaveLength(12);
    expect(new Set(ops.map((n) => n.id)).size).toBe(12);
    expect(ops[0].operation).toBe(first.nodes[0]);
    expect(ops[0].reaction).toBe(a.result!.routes[0].reactions[0]);
    expect(ops[1].reactionKey).toBe(ops[0].reactionKey);
    expect(ops[1].ordinal).toBe(2);
    expect(graph.stats.unmapped).toBe(8);
    expect(ops[2].reactionId).toBeUndefined();
    expect(graph.byId.get(graph.focusId!)).toMatchObject({
      draftId: 'standalone',
      nodeId: 'duplicate',
      unsaved: true,
      unmapped: true,
    });
    expect(graph.byId.get(graph.focusId!)?.route).toBeUndefined();
    for (const edge of graph.links) {
      expect(graph.neighbors.get(edge.target)).toContain(graph.byId.get(edge.source));
      expect(graph.neighbors.get(edge.source)).toContain(graph.byId.get(edge.target));
    }
    expect({ a, b, first, second, current }).toEqual(original);
    expect(buildSpace(input, workflow).nodes.map((n) => n.id)).toEqual(graph.nodes.map((n) => n.id));
  });

  it('overlays the unsaved document only once, preserving previous route associations after a new adoption', () => {
    const a = batch();
    const original = draft('active', a),
      unsaved = structuredClone(original);
    unsaved.nodes[0].data.reactionId = 'rx:2';
    a.result!.routes.push(candidate('other'));
    a.adoptedRouteId = 'other';
    const graph = buildSpace(
      { history: [a], result: a.result, activeBatchId: a.id, selectedRouteId: 'other' },
      { drafts: [emptyExperiment(original)], document: unsaved, hasUnsavedChanges: true },
    );
    expect(graph.counts.experiment).toBe(1);
    const [op] = rows(graph, 'operation');
    expect(op.document).toBe(unsaved);
    expect(op.route).toBe(a.result!.routes[0]);
    expect(op.reactionId).toBe('rx:2');
    expect(
      rows(graph, 'route')
        .filter((n) => n.adopted)
        .map((n) => n.routeId),
    ).toEqual(['other']);
    expect(original.nodes[0].data.reactionId).toBe('rx:1');
  });

  it.each(['absent', 'batch', 'result', 'source', 'provider', 'target', 'time'])(
    'isolates %s provenance as a snapshot and offers no clickable unrelated batch',
    (reason) => {
      const a = batch();
      const old = draft('legacy', a);
      const p = old.route!.provenance!;
      if (reason === 'absent') delete old.route!.provenance;
      if (reason === 'batch') p.batchId = 'missing';
      if (reason === 'result') p.resultId = 'changed';
      if (reason === 'source') p.source = 'demo';
      if (reason === 'provider') p.routeProvider = 'local';
      if (reason === 'target') old.route!.target.smiles = 'CC';
      if (reason === 'time') p.createdAt = '2025-01-01T00:00:00Z';
      const graph = buildSpace({ history: [a], activeBatchId: a.id, result: a.result }, { document: old });
      const [exp] = rows(graph, 'experiment');
      expect(exp.snapshot).toBe(true);
      expect(exp.batchId).toBeUndefined();
      expect(exp.route).toBeUndefined();
      expect(exp.link).toBe(old.route);
      expect(graph.byId.get(exp.routeKey!)?.snapshot).toBe(true);
      expect(rows(graph, 'operation')[0].reaction?.id).toBeUndefined();
      expect(rows(graph, 'operation')[0].reactionId).toBe('rx:1');
    },
  );

  it('deduplicates DOI and patent ids across snapshots without losing their bound evidence or reverse navigation', () => {
    const a = batch();
    const doc = review('one', a);
    const duplicate = { ...structuredClone(doc), id: 'copy' };
    const graph = buildSpace({ history: [a] }, { document: doc, drafts: [emptyExperiment(duplicate)] });
    expect(graph.stats).toMatchObject({ papers: 1, patents: 1, missing: 0, unmapped: 0 });
    expect(graph.counts.evidence).toBe(4);
    for (const item of rows(graph, 'evidence')) {
      expect(item.bundle?.steps.find((step) => step.reactionId === item.reactionId)).toBe(item.evidence);
      expect(item.document?.id).toBe(item.draftId);
      expect(graph.byId.get(item.operationKey!)?.operation).toBe(item.operation);
      expect(graph.byId.get(item.reactionKey!)?.reaction).toBe(item.reaction);
      expect(
        graph.neighbors
          .get(item.id)
          ?.map((n) => n.kind)
          .sort(),
      ).toEqual(['operation', 'reaction']);
    }
    const restored = buildSpace({}, { document: doc });
    expect(restored.counts).toMatchObject({ batch: 0, route: 1, reaction: 2, evidence: 2 });
    expect(rows(restored, 'evidence')[0]).toMatchObject({ snapshot: true, draftId: 'one' });
  });

  it('does not lend verified sources to another draft and discards stale or unsafe bundles as a whole', () => {
    const a = batch();
    const good = review('good', a),
      bad = review('bad', a);
    const first = bad.nodes.find((n) => n.data.kind === 'operation')!;
    const step = first.data.sourceData!.evidence as StepEvidence;
    step.papers[0].url = 'https://example.invalid/mismatch';
    const mixed = buildSpace({ history: [a] }, { drafts: [emptyExperiment(good)], document: bad });
    expect(rows(mixed, 'evidence').every((n) => n.draftId === 'good')).toBe(true);
    expect(
      rows(mixed, 'operation')
        .filter((n) => n.draftId === 'bad')
        .every((n) => n.missing && !n.bundle),
    ).toBe(true);
    const invalid = buildSpace({ history: [a] }, { document: bad });
    expect(invalid.stats).toMatchObject({ papers: 0, patents: 0, missing: 2 });
    first.data.reactionId = 'rx:2';
    const changed = buildSpace({ history: [a] }, { document: bad });
    expect(rows(changed, 'operation')[0].unmapped).toBe(true);
    expect(changed.stats.unmapped).toBe(1);
  });

  it('distinguishes unavailable retrievals, missing model evidence and demo routes', () => {
    const a = batch(),
      demo = batch('demo');
    demo.source = demo.result!.source = 'demo';
    const empty: StepEvidence = {
      ...validStep('rx:1'),
      literature: 'offline',
      state: 'unavailable',
      papers: [],
      patents: [],
      neighbors: 0,
    };
    const doc = review('incomplete', a, [empty, validStep('rx:2')]);
    const graph = buildSpace({ history: [a, demo] }, { document: doc });
    expect(graph.stats).toMatchObject({ missing: 1, papers: 1, patents: 1 });
    expect(graph.counts.evidence).toBe(1);
    expect(
      rows(graph, 'reaction')
        .filter((n) => n.missing)
        .map((n) => n.reactionId),
    ).toEqual(['rx:1']);
    expect(rows(graph, 'operation')[0].evidence?.state).toBe('unavailable');
  });
  it('rejects a review whose copied structure no longer matches its referenced reaction', () => {
    const a = batch();
    const doc = review('imported', a);
    const op = doc.nodes.find((n) => n.data.kind === 'operation')!;
    const snapshot = op.data.sourceData!.output as { smiles: string };
    snapshot.smiles = 'CCC';
    const graph = buildSpace({ history: [a] }, { document: doc });
    expect(graph.stats).toMatchObject({ papers: 0, patents: 0, unmapped: 1, missing: 2 });
    expect(graph.counts.evidence).toBe(0);
  });
  it('keeps standalone review snapshots without a retained batch isolated from same-id library routes', () => {
    const a = batch();
    const doc = review('isolated', a);
    delete doc.route!.provenance;
    const graph = buildSpace({ history: [a] }, { document: doc });
    expect(graph.counts.route).toBe(2);
    expect(graph.counts.evidence).toBe(2);
    for (const evidence of rows(graph, 'evidence')) {
      expect(evidence.batchId).toBeUndefined();
      expect(evidence.snapshot).toBe(true);
      expect(evidence.resultId).toBe(a.result!.id);
      expect(graph.byId.get(evidence.reactionKey!)?.snapshot).toBe(true);
    }
    expect(rows(graph, 'reaction').filter((r) => r.batchId === a.id && r.missing)).toHaveLength(2);
  });
});
