import { describe, expect, it } from 'vitest';
import { examples } from '../../scenarios/sources';
import type { InferenceResult, SynthesisRoute } from '../../types';
import { builtinTemplate } from '../../workflow/catalog';
import { validateWorkflow } from '../../workflow/validation';
import { analyze, audit } from './analysis';

const aspirin = examples.find((t) => t.id === 'preset:aspirin')!;
const [one, two, three] = aspirin.routes;
function batch(routes: SynthesisRoute[] = aspirin.routes): InferenceResult {
  return {
    id: aspirin.resultId,
    source: 'demo',
    routes,
    input: { mode: 'molecule', smiles: aspirin.smiles, name: aspirin.name },
    createdAt: '2026-12-16T00:00:00Z',
  };
}
const buy = { name: '乙酸酐', mode: 'buy' } as const;
const exclude = { name: '乙酸酐', mode: 'exclude' } as const;

describe('single batch route analysis', () => {
  it('only interprets availability as reference coverage when the API identifies the stock set', () => {
    const external: InferenceResult = { ...batch(), source: 'api' };
    const legacy = analyze(external, 'available');
    expect(legacy.explanation).toContain('接口指标');
    expect(legacy.explanation).not.toContain('命中率');
    const real = analyze(
      { ...external, model: { name: 'test', version: 'v1', stock: 'PaRoutes', dataset: 'test', elapsedMs: 120 } },
      'available',
    );
    expect(real.explanation).toContain('参考库命中率');
    expect(real.comparisons[0].note).toContain('参考库命中率');
    expect(real.comparisons[0].note).not.toContain('可得性');
  });
  it('uses the three route browser sorts and never rearranges the input', () => {
    const result = batch([two, three, one]);
    const before = structuredClone(result);
    expect(analyze(result, 'shortest').ranked).toEqual([one, two, three]);
    expect(analyze(result, 'available').chosen).toBe(three);
    expect(analyze(result, 'score').chosen).toBe(one);
    expect(analyze(result, 'score', undefined, two.id).chosen).toBe(two);
    expect(result).toEqual(before);
  });

  it('uses score to break ties for steps and availability, then original batch order', () => {
    const lower = { ...one, id: 'lower', score: 20 };
    const equal = { ...one, id: 'equal' };
    for (const preference of ['shortest', 'available', 'score'] as const) {
      const response = analyze(batch([lower, equal, one]), preference);
      expect(response.ranked.map((r) => r.id)).toEqual([equal.id, one.id, lower.id]);
      expect(response.explanation).toContain('保留原顺序');
    }
  });

  it('separates a purchasing restriction from full exclusion and scans only remaining candidates', () => {
    const filtered = analyze(batch(), 'score', buy);
    expect(filtered.ranked).toEqual([three]);
    expect(filtered.blocked).toEqual([one, two]);
    expect(filtered.comparisons.map((item) => item.route)).toEqual([three, one, two]);
    expect(filtered.comparisons[1].note).toContain('起始原料');
    expect(filtered.risks).toContainEqual({ name: '乙酸酐', lost: 1 });
    expect(analyze(batch(), 'score').risks).toContainEqual({ name: '乙酸酐', lost: 3 });
    const none = analyze(batch(), 'score', exclude);
    expect(none).toMatchObject({ ranked: [], blocked: [one, two, three], risks: [] });
    expect(none.chosen).toBeUndefined();
    expect(none.comparisons[2].note).toContain('中间体');
    expect(analyze(batch([]), 'shortest')).toMatchObject({ ranked: [], blocked: [], comparisons: [], risks: [] });
  });

  it('checks exact names and structure aliases, refusing unknown or ambiguous references', () => {
    const named = { ...two, nodes: two.nodes.map((n) => (n.name === buy.name ? { ...n, name: '别名 A' } : n)) };
    const result = analyze(batch([one, named, three]), 'available', { ...buy, name: '别名 A' });
    expect(result.blocked).toEqual([one, named]);
    expect(() => analyze(batch(), 'score', { ...buy, name: '乙酸酐X' })).toThrow(/未找到/);
    const ambiguous = { ...one, nodes: one.nodes.map((n) => (n.name === '水杨酸' ? { ...n, name: buy.name } : n)) };
    expect(() => analyze(batch([ambiguous]), 'score', buy)).toThrow(/多个结构/);
  });

  it('intersects the step limit with the precursor rule and rejects stale choices', () => {
    const bounded = analyze(batch(), 'available', undefined, undefined, 2);
    expect(bounded.chosen).toBe(two);
    expect(bounded.blocked).toEqual([three]);
    expect(bounded.comparisons.at(-1)?.note).toContain('超过 2 步');
    const none = analyze(batch(), 'score', buy, undefined, 2);
    expect(none.ranked).toEqual([]);
    expect(none.chosen).toBeUndefined();
    expect(() => analyze(batch(), 'available', undefined, three.id, 2)).toThrow(/限制/);
    expect(() => analyze(batch(), 'score', buy, one.id)).toThrow(/限制/);
    expect(() => analyze(batch(), 'score', undefined, 'another-batch')).toThrow(/没有这条/);
    expect(() => analyze(batch(), 'score', undefined, undefined, 1.5)).toThrow(/正整数/);
  });
});

describe('document-only audit', () => {
  it('matches the wizard for an unnamed empty document without fabricating a reference flow', () => {
    const blank = builtinTemplate('blank');
    expect(audit(blank)).toMatchObject({ operations: [], materials: [], errors: 1, warnings: 1 });
    expect(audit({ ...blank, name: '复核实验' }).errors).toBe(0);
  });

  it('keeps unmet quantities unknown and never infers stock, parameters or reaction links', () => {
    const document = builtinTemplate('reference');
    document.route = {
      routeId: one.id,
      routeName: one.name,
      target: { name: aspirin.name, smiles: aspirin.smiles },
      reactions: one.reactions.map(({ id, name }) => ({ id, name })),
    };
    const before = structuredClone(document);
    const summary = audit(document);
    expect(summary.operations).toHaveLength(3);
    expect(summary.operations.every((node) => !node.data.reactionId)).toBe(true);
    expect(summary.notes.join(' ')).toContain('3 个操作尚未关联');
    expect(summary.materials).toHaveLength(3);
    expect(summary.materials.find((m) => m.code === 'MI251106000003')).toMatchObject({
      demand: '用量待确认',
      status: '需求未填写',
    });
    expect(summary.materials.find((m) => m.code === 'MI251000000004')).toMatchObject({
      demand: '5 g',
      status: '待核对',
    });
    const issues = validateWorkflow(document);
    expect(summary.errors).toBe(issues.filter((issue) => issue.severity === 'error').length);
    expect(summary.warnings).toBe(issues.filter((issue) => issue.severity === 'warning').length);
    expect(document).toEqual(before);
  });
});
