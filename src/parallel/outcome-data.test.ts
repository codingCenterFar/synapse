import { describe, expect, it } from 'vitest';
import type { LabOutcome, OutcomeTarget } from './evolution-types';
import {
  currentOutcome,
  outcomeMetrics,
  outcomePassed,
  outcomeTemplate,
  parseOutcomeJson,
  validateOutcome,
} from './outcome-data';

const target: OutcomeTarget = {
  id: 'target-A-2',
  projectId: 'project-1',
  branch: 'A',
  revision: 2,
  resultId: 'results-v2',
  routeId: 'route-3',
  candidate: 3,
  at: Date.UTC(2024, 0, 2),
};
const original: LabOutcome = {
  id: 'O1',
  targetId: target.id,
  at: Date.UTC(2024, 0, 4),
  metric: 'yield',
  unit: '%',
  value: 0,
  threshold: 80,
  operator: 'gte',
  source: '台账-012/第3行',
  observedAt: Date.UTC(2024, 0, 3),
  origin: 'manual',
};
const file = {
  ...outcomeTemplate(target),
  value: 80,
  threshold: 80,
  source: 'QA-012/3',
  observedAt: '2024-01-03T08:00:00+08:00',
};
const parse = (raw: unknown) => parseOutcomeJson(JSON.stringify(raw), target);

describe('laboratory observation intake', () => {
  it('exports empty measured fields, requires explicit source and preserves real zero', () => {
    expect(outcomeTemplate(target)).toMatchObject({
      source: '',
      value: null,
      threshold: null,
      observedAt: null,
      routeId: target.routeId,
    });
    expect(() => parse(outcomeTemplate(target))).toThrow();
    const restored = validateOutcome({ ...original }, [target], []);
    expect(restored).toEqual(original);
    expect(outcomePassed(restored)).toBe(false);
    expect(outcomePassed(parse(file))).toBe(true);
    expect(parse(file).observedAt).toBe(Date.UTC(2024, 0, 3));
  });
  it.each(['targetId', 'projectId', 'branch', 'revision', 'resultId', 'routeId', 'candidate', 'version'])(
    'does not rebind JSON from another %s',
    (key) => {
      expect(() => parse({ ...file, [key]: key === 'revision' ? 3 : 'changed' })).toThrow();
      const raw = { ...file } as Record<string, unknown>;
      delete raw[key];
      expect(() => parse(raw)).toThrow();
    },
  );
  it('requires exact metric units, finite numbers and explicit inclusive rules', () => {
    for (const [metric, spec] of Object.entries(outcomeMetrics)) {
      const sample = { ...file, metric, unit: spec.unit, operator: spec.operator };
      expect(outcomePassed(parse(sample))).toBe(true);
      expect(outcomePassed(parse({ ...sample, value: spec.operator === 'lte' ? 81 : 79 }))).toBe(false);
      expect(() => parse({ ...sample, unit: spec.unit === '%' ? 'min' : '%' })).toThrow();
    }
    for (const key of ['value', 'threshold']) {
      for (const v of [null, '', false, '70', -1, 100.001, Number.NaN, Infinity, {}]) {
        expect(() => parse({ ...file, [key]: v })).toThrow();
        expect(() => validateOutcome({ ...original, [key]: v }, [target], [])).toThrow();
      }
    }
    for (const key of ['value', 'threshold', 'operator', 'unit', 'metric', 'source', 'observedAt']) {
      expect(() => parse({ ...file, [key]: undefined })).toThrow();
    }
  });
  it('rejects external judgments, credentials, ambiguous dates and duplicate fields', () => {
    for (const patch of [
      { score: 93 },
      { passed: true },
      { model: 'x' },
      { status: 'complete' },
      { source: ' ' },
      { source: 'https://example.org' },
      { source: 'sk-abcd12345678' },
      { source: 'Bearer secret' },
      { source: 'a\u202eb' },
      { source: 'a'.repeat(101) },
      { metric: 'model' },
      { operator: 'eq' },
      { observedAt: '2024-01-03T08:00:00' },
      { observedAt: '2024-02-31T09:20:00Z' },
      { observedAt: '2024-01-03T24:00:00Z' },
      { observedAt: '2999-01-02T10:33:00Z' },
    ])
      expect(() => parse({ ...file, ...patch })).toThrow();
    const raw = JSON.stringify(file);
    expect(() => parseOutcomeJson('{"v\\u0061lue":42,' + raw.slice(1), target)).toThrow(/重复/);
    expect(() => parseOutcomeJson(' '.repeat(33000) + raw, target)).toThrow();
    expect(() => parse([file])).toThrow();
    expect(() => parseOutcomeJson('{"bad"', target)).toThrow();
    expect(parseOutcomeJson('\uFEFF' + raw, target)).toEqual(parse(file));
  });
  it('maintains distinct append-only chains for each metric and exact target', () => {
    const options = [target, { ...target, id: 'target-B', branch: 'B' }];
    const history = [validateOutcome(original, options, [])];
    const append = (input: LabOutcome) => history.push(validateOutcome(input, options, history));
    const correction = { ...original, id: 'O2', value: 85, replaces: original.id };
    expect(() => append({ ...correction, replaces: undefined })).toThrow();
    expect(() => append({ ...correction, value: original.value })).toThrow();
    expect(() => append({ ...correction, at: original.at - 1 })).toThrow();
    expect(() => append({ ...correction, metric: 'purity' })).toThrow();
    append(correction);
    append({ ...original, id: 'O3', metric: 'purity' });
    append({ ...original, id: 'O4', targetId: 'target-B' });
    expect(() => append({ ...correction, id: 'O5', value: 75 })).toThrow();
    expect(() => append({ ...correction, id: 'O1', value: 75, replaces: 'O2' })).toThrow();
    expect(currentOutcome(target.id, 'yield', history)?.id).toBe('O2');
    expect(currentOutcome(target.id, 'purity', history)?.id).toBe('O3');
    expect(currentOutcome('target-B', 'yield', history)?.id).toBe('O4');
    expect(currentOutcome('target-B', 'purity', history)).toBeUndefined();
    expect(history[0]).toEqual(original);
  });
  it('rejects stale targets or forged stored records', () => {
    for (const patch of [
      { targetId: 'not-listed' },
      { observedAt: original.at + 1 },
      { at: Date.now() + 999999 },
      { id: '' },
      { source: 'API key:secret' },
      { origin: 'machine' },
      { replaces: 'nonexistent' },
      { outcome: true },
    ]) {
      expect(() => validateOutcome({ ...original, ...patch }, [target], [])).toThrow();
    }
  });
});
