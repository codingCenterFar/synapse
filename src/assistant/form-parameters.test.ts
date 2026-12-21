import { describe, expect, it } from 'vitest';
import { REVIEW_OPERATION_CODE } from '../workflow/adapter';
import { builtinTemplate, createOperationNode, createPlatformNode, OPERATIONS } from '../workflow/catalog';
import type { PropertySchema, WorkflowNode } from '../workflow/types';
import { parameterInputs, prepareParameters } from './form-parameters';

const point = { x: 0, y: 0 };
function operation(fields: PropertySchema[], parameters: Record<string, unknown> = {}): WorkflowNode {
  const node = createOperationNode('ACT-CPP-Parameters', point);
  node.data.fields = fields;
  node.data.parameters = parameters;
  return node;
}
const ids = (node: WorkflowNode) => parameterInputs(node).map(({ id }) => id);

describe('current operation form', () => {
  it('lists only writable leaves of the selected operation and invents no defaults', () => {
    const platform = createPlatformNode(2, point);
    expect(parameterInputs(platform)).toEqual([]);
    expect(() => prepareParameters(platform, { speed: '1' })).toThrow(/操作/);
    for (const { code } of OPERATIONS) {
      const node = createOperationNode(code, point);
      const inputs = parameterInputs(node);
      expect(inputs.length).toBeGreaterThan(0);
      expect(new Set(ids(node)).size).toEqual(inputs.length);
      for (const input of inputs) {
        expect(input.id).toEqual(input.path);
        expect(input.value).toEqual('');
      }
      expect(prepareParameters(node, {})).toEqual(node.data.parameters);
    }
    expect(ids(createOperationNode('ACT-CPP-Parameters', point))).toEqual(['speed', 'dosage']);
  });

  it('keeps the imported catalog, original data, and the other fields when editing one value', () => {
    const node = builtinTemplate('user').nodes.find((n) => n.data.operationCode === 'ACT-CPP-Parameters')!;
    const original = structuredClone(node);
    expect(parameterInputs(node)).toMatchObject([
      { id: 'speed', label: '进样流速', value: '12', unit: 'ml/min' },
      { id: 'dosage', label: '进样量', value: '15', unit: 'mL' },
      {
        id: 'method',
        label: '过柱方法',
        value: 'Adh-gm-28759',
        options: ['ltc-6688', 'ADH-GM-23208', 'Adh-gm-28759'],
      },
    ]);
    const values = prepareParameters(node, { speed: '0 mL/min' });
    expect(values).toEqual({ ...original.data.parameters, speed: 0 });
    expect(prepareParameters(node, { speed: '0 毫升每分钟', dosage: '1 毫升' })).toEqual({
      ...values,
      dosage: 1,
    });
    expect(() => prepareParameters(node, { dosage: '1 升' })).toThrow(/单位/);
    expect(() => prepareParameters(node, { method: '自行选择' })).toThrow(/选项/);
    expect(node).toEqual(original);
  });

  it('uses exact UI paths and removes ambiguous aliases for sibling materials', () => {
    const node = createOperationNode('ACT-SLP-Filter', point);
    const inputs = parameterInputs(node);
    const name = inputs.find((field) => field.id === 'filter_material.name')!;
    expect(name.path).toBe('filter_material.name');
    expect(name.aliases).toContain('滤膜名称');
    expect(name.aliases).not.toContain('物料名称');
    expect(inputs.find((field) => field.id === 'clean_material.code')?.aliases).toContain('清洗剂代码');
    const values = prepareParameters(node, {
      'filter_material.name': '样品甲',
      'filter_material.code': 'F1',
    });
    expect(values.filter_material).toEqual({ name: '样品甲', code: 'F1' });
    expect(values.clean_material).toBeNull();
    expect(node.data.parameters.filter_material).toBeNull();
    expect(() => prepareParameters(node, { filter_material: '覆盖整个对象' })).toThrow(/可见/);
  });

  it('keeps duplicate labels distinguishable by path, even when both branches are open', () => {
    const node = createOperationNode('ACT-REP-TASK', point);
    node.data.parameters = { ...node.data.parameters, is_condense_wash: true, is_rotary_wash: true };
    const inputs = parameterInputs(node);
    expect(new Set(inputs.map((field) => field.label)).size).toEqual(inputs.length);
    expect(inputs.some((field) => field.aliases?.includes('清洗速度'))).toBe(false);
    expect(inputs.find((field) => field.id === 'wash_rotary_speed')?.label).toBe('旋蒸管路清洗 / 清洗速度');
  });
});

describe('atomic parameter changes', () => {
  const rule = { display_condition: { property: 'enabled', value: true } };
  const fields: PropertySchema[] = [
    {
      key: 'group',
      name: '参数',
      category: 'OBJECT',
      meta_data: {
        schema: [
          { key: 'enabled', name: '显示', category: 'BOOLEAN' },
          {
            key: 'sub',
            name: '子组',
            category: 'OBJECT',
            meta_data: {
              ...rule,
              schema: [
                { key: 'enabled', name: '启用', category: 'BOOLEAN' },
                { key: 'n', name: '数量', category: 'INTEGER', meta_data: { ...rule, min: 0, max: 10 } },
              ],
            },
          },
        ],
      },
    },
  ];
  it('never changes a hidden value, including when a sibling switch changes in the same request', () => {
    const node = operation(fields, {
      group: { enabled: true, sub: { enabled: false, n: 4, unknown: '保留' } },
    });
    expect(ids(node)).toEqual(['group.enabled', 'group.sub.enabled']);
    expect(parameterInputs(node)[1]).toMatchObject({ value: '否', options: ['是', '否'] });
    expect(() => prepareParameters(node, { 'group.sub.enabled': '是', 'group.sub.n': '3' })).toThrow(/可见/);
    node.data.parameters = prepareParameters(node, { 'group.sub.enabled': '是' });
    expect(ids(node)).toContain('group.sub.n');
    expect(() => prepareParameters(node, { 'group.enabled': '否', 'group.sub.n': '3' })).toThrow(/隐藏/);
    expect(() => prepareParameters(node, { 'group.sub.n': '3', 'group.sub.enabled': '否' })).toThrow(/隐藏/);
    expect(() => prepareParameters(node, { 'group.sub.enabled': '自行判断' })).toThrow(/是.*否/);
    const next = prepareParameters(node, { 'group.sub.n': '0' });
    expect(next.group).toEqual({ enabled: true, sub: { enabled: true, n: 0, unknown: '保留' } });
    expect(node.data.parameters.group).toEqual({
      enabled: true,
      sub: { enabled: true, n: 4, unknown: '保留' },
    });
  });

  it('validates typed option IDs, text lengths, integer lists, and fields with existing unrelated errors', () => {
    const node = operation(
      [
        {
          key: 'mode',
          category: 'INTEGER',
          meta_data: {
            options: [
              { label: '甲', value: 0 },
              { label: '乙', value: 7 },
            ],
          },
        },
        {
          key: 'enum',
          category: 'ENUM',
          meta_data: {
            options: [
              { label: '甲', value: 'A' },
              { label: '乙', value: 'B' },
            ],
          },
        },
        { key: 'numbers', category: 'ARRAY', required: true, meta_data: { child_type: 'INT' } },
        { key: 'note', category: 'TEXT', meta_data: { max_length: 4 } },
        { key: 'missing', category: 'STRING', required: true },
      ],
      { mode: 0, enum: '乙', numbers: [0, 3] },
    );
    expect(parameterInputs(node).map((x) => x.value)).toEqual(['甲', '乙', '0, 3', '', '']);
    expect(prepareParameters(node, { mode: '乙', enum: '甲', numbers: '[0，3、-1]', note: '甲' })).toEqual({
      mode: 7,
      enum: 'A',
      numbers: [0, 3, -1],
      note: '甲',
    });
    expect(() => prepareParameters(node, { mode: '1' })).toThrow(/选项/);
    for (const numbers of ['[]', '1,,3', '1.5', '[1,2', '1,', '9007199254740993']) {
      expect(() => prepareParameters(node, { numbers })).toThrow();
    }
    for (const note of ['', '   ', '甲乙丙丁戊', '甲\n乙', '甲\u200b乙']) {
      expect(() => prepareParameters(node, { note })).toThrow();
    }
  });

  it('respects visible linked units and validates the final unit independently of key order', () => {
    const node = operation(
      [
        { key: 'enabled', category: 'BOOLEAN' },
        { key: 'amount', category: 'FLOAT', meta_data: { unit_field: 'u', unit: 'g' } },
        {
          key: 'u',
          category: 'ENUM',
          meta_data: {
            ...rule,
            options: [
              { label: '毫升', value: 'ml' },
              { label: '升', value: 'L' },
            ],
          },
        },
      ],
      { enabled: false, amount: 0, u: '毫升' },
    );
    expect(parameterInputs(node).find((x) => x.id === 'amount')?.unit).toBeUndefined();
    expect(() => prepareParameters(node, { amount: '1 g' })).toThrow(/单位/);
    node.data.parameters.enabled = true;
    expect(parameterInputs(node)[1].unit).toEqual('mL');
    expect(prepareParameters(node, { amount: '1 L', u: '升' })).toEqual({ enabled: true, amount: 1, u: 'L' });
    expect(() => prepareParameters(node, { u: '升', amount: '1 mL' })).toThrow(/单位/);
    expect(() => prepareParameters(node, { amount: '1 L' })).toThrow(/单位/);
  });

  it('rejects invalid and out-of-bounds numbers without interpreting blanks as zero or converting units', () => {
    const node = operation([
      { key: 'n', name: '数量', category: 'INTEGER', meta_data: { min: -1, max: 3 } },
      { key: 'a', name: '用量', category: 'FLOAT', meta_data: { quantity_for: 'sample', unit: 'g' } },
    ]);
    expect(prepareParameters(node, { n: '-1', a: '.5 g' })).toEqual({ n: -1, a: 0.5 });
    for (const n of ['', '  ', '一', '2.1', '-2', '4', '0x2', '1~3', '1e999', '2e-999', 'NaN', 'Infinity']) {
      expect(() => prepareParameters(node, { a: '1', n })).toThrow();
    }
    for (const a of ['-1', '1mg', '2 g 后继续', '1.1.0', '1e+'])
      expect(() => prepareParameters(node, { a })).toThrow();
    expect(node.data.parameters).toEqual({});
  });

  it('rejects unsafe, unsupported, malformed and off-schema edits and preserves foreign data', () => {
    const node = operation(
      [
        ...['__proto__', 'prototype', 'constructor', 'toString', 'a.b', 'a[0]', 'api_key'].map((key) => ({
          key,
          category: 'STRING',
        })),
        { key: 'unsupported', category: 'ARRAY', meta_data: { child_type: 'STRING' } },
        { key: 'legacy', category: 'OBJECT', meta_data: { schema: [{ key: 'leaf', category: 'STRING' }] } },
        { key: 'safe', category: 'STRING' },
      ],
      { legacy: '原始数据', extra: { version: 1 } },
    );
    expect(ids(node)).toEqual(['safe']);
    for (const id of [
      '__proto__',
      '__proto__.polluted',
      'constructor.prototype.polluted',
      'legacy.leaf',
      'a.b',
      'extra.version',
    ]) {
      expect(() => prepareParameters(node, { [id]: '修改' })).toThrow();
    }
    const result = prepareParameters(node, { safe: '甲' });
    expect(result).toEqual({ safe: '甲', legacy: '原始数据', extra: { version: 1 } });
    expect(result.extra).not.toBe(node.data.parameters.extra);
    expect(Object.hasOwn(Object.prototype, 'polluted')).toBe(false);
  });

  it('checks review evidence when the user explicitly changes a review decision', () => {
    const node = operation([
      {
        key: 'reviewStatus',
        category: 'ENUM',
        meta_data: { options: [{ label: '记录已核对', value: 'checked' }] },
      },
      { key: 'confirmation', category: 'TEXT' },
    ]);
    node.data.operationCode = REVIEW_OPERATION_CODE;
    expect(() => prepareParameters(node, { reviewStatus: '记录已核对' })).toThrow(/复核依据/);
    expect(prepareParameters(node, { reviewStatus: '记录已核对', confirmation: '已给出的复核记录' })).toEqual(
      {
        reviewStatus: 'checked',
        confirmation: '已给出的复核记录',
      },
    );
  });
});
