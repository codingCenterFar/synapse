import { describe, it, expect } from 'vitest';
import { proposal } from '../assistant/mission/proposal';
import { DEMO_ROUTES } from '../data/routes';
import { attachEvidence } from '../evidence/record';
import type { EvidenceBundle, StepEvidence } from '../evidence/types';
import type { InferenceBatch } from '../store/inference-history';
import type { SynthesisRoute } from '../types';
import { emptyExperiment } from '../workflow/experiment';
import { builtinTemplate } from '../workflow/catalog';
import { routeLinkFor } from '../workflow/route-link';
import { analyzeImpact, describeImpact, selectedRows } from './impact';

const stamp = '2026-01-02T03:04:05.000Z';
const demo = (id: string) => structuredClone(DEMO_ROUTES[id]);
function fixture(routes: SynthesisRoute[], source: 'demo' | 'api' = 'demo') {
  const target = routes[0].nodes.find((n) => n.kind === 'target')!;
  const input = { mode: 'molecule' as const, name: target.name, smiles: target.smiles };
  const batch: InferenceBatch = {
    id: 'batch-1',
    input,
    options: { maxRoutes: 3, maxSteps: 5, strategy: 'balanced' },
    source,
    startedAt: stamp,
    finishedAt: stamp,
    status: 'succeeded',
    result: { id: 'result-1', input, routes, source, createdAt: stamp },
    adoptedAt: stamp,
    adoptedRouteId: routes[0].id,
    lastOpenedAt: 1,
    error: null,
  };
  return batch;
}
const compare = (routes: SynthesisRoute[]) =>
  analyzeImpact({ batch: fixture(routes), base: routes[0], candidate: routes[1] ?? routes[0], drafts: [] });
function sources(batch: InferenceBatch, route: SynthesisRoute): EvidenceBundle {
  return {
    version: 1,
    resultId: batch.result!.id,
    routeId: route.id,
    steps: route.reactions.map(
      ({ id }, i): StepEvidence => ({
        reactionId: id,
        topic: '测试题录组 ' + i,
        model: '测试资料',
        retrievedAt: stamp,
        state: 'weak',
        literature: 'ok',
        predictions: [],
        neighbors: 1,
        patents: [{ id: 'US1234567A1', row: 24, match: 'analog', similarity: 0.65, conditions: {} }],
        papers: [
          {
            title: '测试题录',
            journal: '测试期刊',
            year: '2023',
            provider: '本地资料包',
            doi: '10.1010/' + (i % 2 ? 'ABC' : 'abc'),
            url: 'https://doi.org/10.1010/' + (i % 2 ? 'ABC' : 'abc'),
          },
        ],
      }),
    ),
  };
}
function example(batch: InferenceBatch, route: SynthesisRoute) {
  const doc = builtinTemplate('user');
  doc.name = '关联草稿';
  doc.route = routeLinkFor(route, batch)!;
  const ops = doc.nodes.filter((n) => n.data.kind === 'operation');
  ops[0].data.reactionId = route.reactions[0].id;
  ops[1].data.reactionId = route.reactions.at(-1)!.id;
  return emptyExperiment(doc);
}

describe('route comparison follows chemical identity and dependencies', () => {
  it('marks the shared final reaction for review when its inputs change roles', () => {
    const [a, , b] = demo('aspirin');
    const report = compare([a, b]);
    expect(report.stats).toMatchObject({
      added: 2,
      removed: 0,
      shared: 1,
      changed: 0,
      upstream: 1,
      missingExperiments: 3,
    });
    expect(selectedRows(report, { side: 'base', id: 'salicylic' })).toHaveLength(2);
    expect(selectedRows(report, { side: 'candidate', id: 'salicylic' })).toHaveLength(2);
    expect(selectedRows(report, { side: 'base', id: 'not-a-node' })).toHaveLength(0);
    expect(report.rows[0].reason).toContain('水杨酸从起始原料变为中间体');
    expect(compare([b, a]).stats).toMatchObject({ removed: 2, added: 0, upstream: 1 });
  });
  it('propagates changed precursors through the route even in reverse display order', () => {
    const [, a, b] = demo('ibuprofen');
    b.reactions.reverse();
    const report = compare([a, b]);
    expect(report.stats).toMatchObject({ added: 1, shared: 2, upstream: 2 });
    expect(report.rows.every((r) => r.affected)).toBe(true);
    expect(report.rows.some((r) => r.reason.includes('上游步骤'))).toBe(true);
  });
  it('does not align by node names, route-local IDs or input order', () => {
    const [a, b] = demo('benzene');
    b.reactions[0].id = a.reactions[0].id;
    b.nodes[0].name = a.nodes[0].name;
    expect(compare([a, b]).stats.changed).toBe(1);
    const [c] = demo('aspirin'),
      d = structuredClone(c);
    d.id = 'new-id';
    d.reactions[0].inputs.reverse();
    d.nodes[0].smiles = 'Oc1ccccc1C(=O)O';
    expect(compare([c, d]).stats).toMatchObject({ shared: 1, changed: 0, upstream: 0 });
    d.nodes.push({ ...d.nodes[0], id: 'extra' });
    d.reactions[0].inputs.push('extra');
    expect(compare([c, d]).stats.changed).toBe(1);
  });
  it('does not manufacture exact matches for changed or missing templates and duplicate products', () => {
    const [a] = demo('aspirin'),
      b = structuredClone(a);
    b.id = 'alternate';
    b.reactions[0].prediction = { template: 2, prior: 0.5, filter: 0.2 };
    expect(compare([a, b]).stats.ambiguous).toBe(1);
    a.reactions[0].prediction = { template: 1, prior: 0.5, filter: 0.2 };
    expect(compare([a, b]).stats.changed).toBe(1);
    b.reactions.push({ ...b.reactions[0], id: 'duplicate' });
    const report = compare([a, b]);
    expect(report.stats.ambiguous).toBe(3);
    expect(report.rows.every((row) => !(row.base && row.candidate))).toBe(true);
  });
  it('keeps an ambiguous occurrence isolated from a repeated molecular identity on the other side', () => {
    const [a, , b] = demo('aspirin');
    const precursor = b.nodes.find((n) => n.id === 'salicylic')!;
    b.nodes.push({ ...precursor, id: 'extra' });
    b.reactions.push({ ...b.reactions[0], id: 'new', output: 'extra' });
    const row = selectedRows(compare([a, b]), { side: 'base', id: 'salicylic' });
    expect(row).toHaveLength(1);
    expect(row[0].base).toBeDefined();
  });
});

describe('affected experiments and evidence are tied to exact stored records', () => {
  it('ignores the wrong batch, result, timestamp, target, or a route without provenance and reports gaps', () => {
    const [a, b] = demo('aspirin'),
      batch = fixture([a, b]);
    const doc = example(batch, a);
    const invalid = ['batchId', 'resultId', 'createdAt', 'target', 'provenance'].map((k) => {
      const copy = structuredClone(doc);
      copy.document.id = 'copy-' + k;
      const route = copy.document.route!;
      if (k === 'target') route.target.smiles = 'C';
      else if (k === 'provenance') delete route.provenance;
      else Object.assign(route.provenance!, { [k]: k === 'createdAt' ? '2025-01-01' : 'other' });
      return copy;
    });
    const before = structuredClone(doc);
    const report = analyzeImpact({ base: a, candidate: b, batch, drafts: [doc, ...invalid] });
    expect(report.stats).toMatchObject({
      affectedDrafts: 1,
      affectedOperations: 2,
      unmapped: 1,
      missingExperiments: 2,
    });
    expect(report.labMarks['base:target']).toBe('review');
    expect(report.labMarks['candidate:target']).toBe('missing');
    expect(describeImpact(report)).toContain('关联草稿');
    expect(report.drafts.map((r) => r.id)).toEqual([doc.document.id]);
    expect(doc).toEqual(before);
  });
  it('deduplicates papers and patents across snapshots and only marks sources on the owning side', () => {
    const [, a, b] = demo('aspirin'),
      batch = fixture([a, b], 'api');
    const doc = proposal(batch.result!, a);
    doc.route = routeLinkFor(a, batch)!;
    doc.name = '甲组评审';
    const saved = emptyExperiment(attachEvidence(doc, sources(batch, a)));
    const other = structuredClone(saved);
    other.document.id = 'other';
    const report = analyzeImpact({
      base: a,
      candidate: b,
      batch,
      drafts: [saved, other],
      evidence: [sources(batch, a)],
    });
    expect(report.stats).toMatchObject({
      affectedDrafts: 2,
      affectedOperations: 2,
      affectedPapers: 1,
      affectedPatents: 1,
      missingEvidence: 3,
    });
    expect(report.evidenceMarks['base:target']).toBe('review');
    expect(report.evidenceMarks['candidate:target']).toBe('missing');
    expect(report.evidenceMarks['base:phenol']).toBe('linked');
    expect(describeImpact(report)).toMatch(/测试题录/);
    expect(describeImpact(report)).toMatch(/US1234567A1/);
    expect(describeImpact(report)).toContain('甲组评审');
    expect(describeImpact(report)).not.toContain('other');
    const gapReply = describeImpact(report, undefined, '哪些步骤缺少文献依据？');
    expect(gapReply).toContain('B02 酸酐构建');
    expect(gapReply).not.toContain('A01 芳环羧化');
    const labReply = describeImpact(report, undefined, '切换路线会影响哪些实验？');
    expect(labReply).toContain('甲组评审');
    expect(labReply).toContain('A02');
    expect(labReply).toContain('需复核');
    expect(labReply).toContain('US1234567A1');
    expect(labReply).toContain('10.1010/');
    const sourceReply = describeImpact(report, undefined, '哪些论文需要复核？');
    expect(sourceReply).toContain('测试题录');
    expect(sourceReply).toContain('A02 待复核');
  });
  it('shows a single route as coverage, with no projected changes', () => {
    const [a] = demo('aspirin'),
      batch = fixture([a], 'api');
    const report = analyzeImpact({
      base: a,
      candidate: a,
      batch,
      drafts: [example(batch, a)],
      evidence: [sources(batch, a)],
    });
    expect(report.single).toBe(true);
    expect(report.stats).toMatchObject({
      affectedDrafts: 0,
      affectedOperations: 0,
      affectedPapers: 0,
      affectedPatents: 0,
      missingEvidence: 0,
      missingExperiments: 0,
    });
    expect(report.labMarks['base:target']).toBe('linked');
    expect(report.labMarks['candidate:target']).toBe('linked');
  });
  it('rejects altered review structures and late, invalid or incomplete lookups', () => {
    const [a, b] = demo('aspirin'),
      batch = fixture([a, b], 'api');
    const doc = proposal(batch.result!, a);
    doc.route = routeLinkFor(a, batch)!;
    const saved = emptyExperiment(attachEvidence(doc, sources(batch, a)));
    const op = saved.document.nodes.find((n) => n.data.kind === 'operation')!;
    op.data.sourceData!.output = { id: 'target', smiles: 'C' };
    const report = analyzeImpact({
      base: a,
      candidate: b,
      batch,
      drafts: [saved],
      evidence: [
        { ...sources(batch, a), resultId: 'old' },
        { ...sources(batch, b), steps: [] },
        { ...sources(batch, a), steps: sources(batch, a).steps.map((s) => ({ ...s, literature: 'empty' })) },
      ],
    });
    expect(report.stats).toMatchObject({
      affectedDrafts: 0,
      unmapped: 1,
      affectedPapers: 0,
      affectedPatents: 0,
      missingEvidence: 2,
    });
    expect(report.evidenceMarks['base:target']).toBe('missing');
  });
  it('keeps retrieved, archived and experimental sources independent without overcounting', () => {
    const [a, b] = demo('aspirin'),
      batch = fixture([a, b], 'api');
    const original = sources(batch, a),
      fresh = structuredClone(original);
    fresh.steps[0].retrievedAt = '2026-02-01T00:00:00.000Z';
    const doc = proposal(batch.result!, a);
    doc.route = routeLinkFor(a, batch)!;
    const record = emptyExperiment(attachEvidence(doc, original));
    const report = analyzeImpact({
      base: a,
      candidate: b,
      batch,
      drafts: [record],
      retained: [original],
      evidence: [original, fresh],
    });
    expect(report.rows[0].base?.sources.map((s) => s.origin).sort()).toEqual([
      'lookup',
      'snapshot',
      'version',
    ]);
    expect(report.rows[0].base?.sources.find((s) => s.origin === 'version')?.step.retrievedAt).toBe(stamp);
    expect(report.stats).toMatchObject({ affectedPapers: 1, affectedPatents: 1, affectedDrafts: 1 });
    expect(describeImpact(report)).toContain('B01 芳环羧化');
  });
  it('never presents an unattached evidence bundle for demo data', () => {
    const [a, b] = demo('aspirin'),
      batch = fixture([a, b]);
    const report = analyzeImpact({ base: a, candidate: b, batch, drafts: [], evidence: [sources(batch, b)] });
    expect(report.stats.missingEvidence).toBe(2);
    expect(describeImpact(report)).toContain('演示数据');
  });
});
