import { describe, expect, it } from 'vitest';
import type { WorkflowDocument, WorkflowNode } from '../workflow/types';
import type { ManualStockEntry } from '../workflow/materials';
import { prepareStocks, stockInputs } from './form-stocks';

function material(id: string, code = 'M-1', unit = 'mL', name = '乙醇', amount: unknown = 7): WorkflowNode {
  return {
    id,
    type: 'workflow',
    position: { x: 0, y: 0 },
    data: {
      kind: 'operation',
      operationCode: 'fixture',
      operationName: '物料核对',
      platformId: 3,
      note: '',
      fields: [
        { key: 'material', category: 'OBJECT' },
        { key: 'amount', category: 'FLOAT', meta_data: { quantity_for: 'material', unit } },
      ],
      parameters: { material: { name, code }, amount },
      sourceData: { privateField: 'not-for-form' },
    },
  };
}

const draft = (...nodes: WorkflowNode[]): WorkflowDocument => ({
  id: 'test',
  name: '核对',
  description: '',
  schemaVersion: 2,
  nodes,
  edges: [],
  notices: [],
  updatedAt: '',
});
const stock: ManualStockEntry = {
  available: '1',
  unit: 'mL',
  sourceNote: '现有备注',
  updatedAt: '2026-01-02T03:04:05.000Z',
  source: 'manual',
};
const doc = draft(material('a'), material('b', 'M-1', 'ml'));
const path = 'material:M-1';
const amount = 'stock:available:' + path;
const note = 'stock:note:' + path;

describe('assistant material checks', () => {
  it('offers one pair of inputs per explicit material without leaking the demand or unrelated records', () => {
    const fields = stockInputs(doc, { other: { ...stock, sourceNote: 'not-for-form' } });
    expect(fields).toHaveLength(2);
    expect(fields[0]).toMatchObject({
      id: amount,
      path,
      label: '乙醇可用量',
      value: '',
      hint: expect.stringContaining('mL'),
      aliases: expect.arrayContaining(['M-1可用量', '乙醇库存']),
    });
    expect(fields[1]).toMatchObject({
      id: note,
      path,
      label: '乙醇核对备注',
      value: '',
      aliases: expect.arrayContaining(['M-1核对备注']),
    });
    expect(JSON.stringify(fields)).not.toContain('not-for-form');
    expect(stockInputs(doc, { [path]: stock }).map((field) => field.value)).toEqual(['1 mL', '现有备注']);
    expect(stockInputs(draft(), { [path]: stock })).toEqual([]);
  });

  it('accepts explicit zero and notation aliases, preserving both edits in either order', () => {
    const next = prepareStocks(doc, {}, { [note]: ' 核对记录 ', [amount]: '0 ml' });
    expect(next).toEqual({
      [path]: { available: '0', unit: 'mL', sourceNote: '核对记录', source: 'manual', updatedAt: '' },
    });
    expect(prepareStocks(doc, {}, { [amount]: '0mL', [note]: '核对记录' })).toEqual(next);
    expect(prepareStocks(draft(material('c', 'M-1', 'μL')), {}, { [amount]: '2.50 µL' })[path]).toMatchObject(
      { available: '2.50', unit: 'μL' },
    );
  });

  it('does not relabel old quantities or refresh timestamps at preview time', () => {
    const previous = Object.freeze({ ...stock, unit: 'L' });
    const records = Object.freeze({ [path]: previous, legacy: stock });
    expect(stockInputs(doc, records)[0].value).toBe('1 L');
    expect(prepareStocks(doc, records, { [note]: '复核中' })[path]).toEqual({
      ...previous,
      sourceNote: '复核中',
    });
    expect(prepareStocks(doc, records, { [amount]: '2.1mL' })).toEqual({
      [path]: { ...stock, available: '2.1' },
      legacy: stock,
    });
    expect(records[path]).toEqual({ ...stock, unit: 'L' });
    expect(prepareStocks(doc, {}, { [note]: '未查到' })[path].available).toBe('');
  });

  it('requires codes for duplicate names and omits ambiguous identities', () => {
    const two = draft(material('a'), material('b', 'M-2'));
    const inputs = stockInputs(two, {});
    expect(inputs.map(({ label }) => label)).toEqual([
      '乙醇（M-1）可用量',
      '乙醇（M-1）核对备注',
      '乙醇（M-2）可用量',
      '乙醇（M-2）核对备注',
    ]);
    for (const input of inputs) {
      expect(input.aliases).not.toContain('乙醇库存');
      expect(input.aliases).not.toContain('乙醇核对备注');
    }
    expect(prepareStocks(two, {}, { [inputs[2].id]: '4 mL' })).toHaveProperty('material:M-2.available', '4');
    expect(() => prepareStocks(two, {}, { 乙醇可用量: '4 mL' })).toThrow(/唯一定位/);
    expect(stockInputs(draft(material('x', ''), material('y')), {})[0].label).toBe('乙醇（M-1）可用量');
    expect(stockInputs(draft(material('x', ''), material('y', 'M-2', 'g', '')), {})).toEqual([]);
    expect(stockInputs(draft(material('a'), material('b', 'M-1', 'mL', '另一名称')), {})).toEqual([]);
    expect(stockInputs(draft(material('a'), material('b', 'm-1')), {})).toEqual([]);
  });

  it('allows notes only when the identity is clear but the demand cannot be assessed', () => {
    for (const incomplete of [
      draft(material('a', 'M-1', '')),
      draft(material('a', 'M-1', 'g', '甲', '')),
      draft(material('a', 'M-1', 'g', '甲', -1)),
      draft(material('a'), material('b', 'M-1', 'L')),
    ]) {
      expect(stockInputs(incomplete, {}).map((field) => field.id)).toEqual([note]);
      expect(prepareStocks(incomplete, {}, { [note]: '待核对' })[path]).toMatchObject({
        sourceNote: '待核对',
        available: '',
        unit: '',
      });
      expect(() => prepareStocks(incomplete, {}, { [amount]: '1 mL' })).toThrow(/单位/);
    }
  });

  it('resolves a unit selected by its display label and rechecks the unit before applying', () => {
    const operation = material('x');
    operation.data.fields[1].meta_data = { quantity_for: 'material', unit_field: 'unit' };
    operation.data.fields.push({
      key: 'unit',
      category: 'ENUM',
      meta_data: {
        options: [
          { label: '毫升', value: 'mL' },
          { label: '升', value: 'L' },
        ],
      },
    });
    operation.data.parameters.unit = '毫升';
    const document = draft(operation);
    expect(prepareStocks(document, {}, { [amount]: '0.5 ml' })[path].unit).toBe('mL');
    operation.data.parameters.unit = '升';
    expect(() => prepareStocks(document, {}, { [amount]: '0.5 ml' })).toThrow(/单位必须为 L/);
    operation.data.parameters.unit = '无效单位';
    expect(stockInputs(document, {}).map((field) => field.id)).toEqual([note]);
  });

  it('rejects stale or hidden fields, including unexpected object keys', () => {
    const hidden = material('a');
    hidden.data.fields[0].meta_data = { display_condition: { property: 'enabled', value: true } };
    for (const changed of [draft(), draft(hidden), draft(material('a', 'M-2'))]) {
      expect(() => prepareStocks(changed, {}, { [amount]: '8 mL' })).toThrow(/当前草稿/);
    }
    for (const key of ['__proto__', 'constructor', 'unknown-id']) {
      expect(() => prepareStocks(doc, {}, { [key]: 'secret-input' })).toThrow(/唯一定位/);
    }
    expect(() => prepareStocks(doc, {}, Object.create({ [amount]: '1 mL' }))).toThrow(/格式无效/);
  });

  it.each([
    '',
    ' ',
    '-1 mL',
    '1.1.2 mL',
    '2-3 mL',
    '约 3 mL',
    'NaN mL',
    'Infinity mL',
    '0x10 mL',
    '1e999 mL',
    '1e-999 mL',
    '2',
    '1 ML',
    '1 L',
    '0 mg',
    '1 mL 2 mL',
    '2\nmL',
  ])('rejects malformed values or unmatched units without committing a sibling edit [%s]', (input) => {
    const records = { [path]: { ...stock } };
    expect(() => prepareStocks(doc, records, { [note]: '新备注', [amount]: input })).toThrow(/可用量/);
    expect(records[path]).toEqual(stock);
  });

  it('keeps notes single-line and within the manual form limit without echoing their content', () => {
    const accepted = '核'.repeat(200);
    expect(prepareStocks(doc, {}, { [note]: accepted })[path].sourceNote).toBe(accepted);
    for (const value of [' ', 'private-note\nsecond-line', 'private-note' + accepted]) {
      const apply = () => prepareStocks(doc, {}, { [note]: value });
      expect(apply).toThrow(/备注/);
      expect(apply).not.toThrow(/private-note/);
    }
  });
});
