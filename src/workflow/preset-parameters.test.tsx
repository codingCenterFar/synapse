import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { WorkflowParameters } from '../components/WorkflowParameters';
import { collectMaterialDemands, assessMaterial } from './materials';
import { withEditableMaterialFields } from './material-fields';
import { materialField, optionIndex, visibleFields } from './parameter-schema';
import { validateWorkflow } from './validation';
import type { PropertySchema, WorkflowDocument } from './types';

const gate = { display_condition: { property: 'enabled', value: true } };
const toggle: PropertySchema = {
  key: 'enabled',
  category: 'BOOLEAN',
  required: false,
  meta_data: { default: true },
};
const material: PropertySchema = {
  key: 'item',
  name: '测试物料',
  category: 'OBJECT',
  required: true,
  meta_data: {
    model: 'material.MaterialInfo',
    schema: [
      { key: 'name', category: 'STRING', required: true },
      { key: 'code', category: 'STRING', required: true },
    ],
  },
};
const amount: PropertySchema = {
  key: 'amount',
  category: 'FLOAT',
  meta_data: { quantity_for: 'item', unit: 'ml', max: 8 },
};
const item = { name: '测试对象', code: 'SYNTHETIC' };
type Values = Record<string, unknown>;
const doc = (fields: PropertySchema[], parameters: Values): WorkflowDocument => ({
  schemaVersion: 2,
  id: 'draft',
  name: '参数视图测试',
  description: '',
  updatedAt: '',
  notices: [],
  edges: [],
  nodes: [
    {
      id: 'op',
      position: { x: 0, y: 0 },
      type: 'workflow',
      data: {
        kind: 'operation',
        operationCode: 'synthetic',
        operationName: '测试',
        platformId: 3,
        fields,
        parameters,
        note: '',
      },
    },
  ],
});
const issues = (fields: PropertySchema[], values: Values) =>
  validateWorkflow(doc(fields, values)).filter((i) => i.field);
const html = (fields: PropertySchema[], values: Values) =>
  renderToStaticMarkup(
    <WorkflowParameters nodeId="op" fields={fields} values={values} onChange={() => {}} issues={new Map()} />,
  );
const group = (schema: PropertySchema[]): PropertySchema => ({
  key: 'group',
  category: 'OBJECT',
  meta_data: { schema },
});

describe('native preset field projection', () => {
  it('keeps explicit false and null despite defaults and ignores hidden values consistently', () => {
    const fields = [
      toggle,
      { ...material, meta_data: { ...material.meta_data, ...gate } },
      { ...amount, required: true, meta_data: { ...amount.meta_data, ...gate } },
    ];
    for (const enabled of [false, null, undefined]) {
      const values = { enabled, item, amount: -1 };
      expect(html(fields, values)).not.toContain('测试物料');
      expect(issues(fields, values)).toEqual([]);
      expect(collectMaterialDemands(doc(fields, values))).toEqual([]);
      expect(values).toEqual({ enabled, item, amount: -1 });
    }
    const values = { enabled: true, item, amount: -1 };
    expect(html(fields, values)).toContain('物料对象');
    expect(html(fields, values)).toContain('mL');
    expect(issues(fields, values)).toMatchObject([{ field: 'amount', code: 'material-quantity' }]);
    expect(assessMaterial(collectMaterialDemands(doc(fields, values))[0]).status).toBe('demand-invalid');
  });
  it('resolves nested conditions against siblings while preserving the full parameter path', () => {
    const fields = [
      toggle,
      group([
        toggle,
        { ...material, meta_data: { ...material.meta_data, ...gate } },
        { ...amount, meta_data: { ...amount.meta_data, quantity_for: 'group.item', ...gate } },
      ]),
    ];
    const off = { enabled: true, group: { enabled: false, item, amount: 9 } };
    expect(issues(fields, off)).toEqual([]);
    expect(collectMaterialDemands(doc(fields, off))).toHaveLength(0);
    const on = { enabled: false, group: { enabled: true, item, amount: 9 } };
    expect(issues(fields, on)).toMatchObject([{ field: 'group.amount' }]);
    const [demand] = collectMaterialDemands(doc(fields, on));
    expect(demand.references[0]).toMatchObject({ quantityState: 'invalid', parameterKey: 'group.amount' });
    on.group.amount = 0;
    expect(collectMaterialDemands(doc(fields, on))[0].quantities).toEqual([{ amount: 0, unit: 'mL' }]);
  });
  it('ignores hidden controlling flags, handles false conditions and does not loop on circular dependencies', () => {
    const inactive = { ...toggle, key: 'inactive', meta_data: gate };
    const chained = {
      ...toggle,
      key: 'chained',
      meta_data: { display_condition: { property: 'inactive', value: true } },
    };
    const negative = {
      ...toggle,
      key: 'negative',
      meta_data: { display_condition: { property: 'enabled', value: false } },
    };
    expect(visibleFields([toggle, inactive, chained, negative], { enabled: false, inactive: true })).toEqual([
      toggle,
      negative,
    ]);
    expect(visibleFields([toggle, negative], { enabled: null })).toEqual([toggle]);
    expect(visibleFields([{ ...toggle, meta_data: gate }], { enabled: true })).toHaveLength(0);
  });
  it('accepts a unique enum label or its exact typed value and rejects ambiguous labels', () => {
    const field = {
      key: 'role',
      category: 'ENUM',
      meta_data: {
        options: [
          { label: '组甲', value: '1' },
          { label: '组乙', value: '2' },
        ],
      },
    };
    for (const role of ['组甲', '1']) {
      expect(optionIndex(field, role)).toBe(0);
      expect(issues([field], { role })).toHaveLength(0);
    }
    expect(issues([field], { role: 1 })).toMatchObject([{ field: 'role' }]);
    field.meta_data.options[1].label = '组甲';
    expect(issues([field], { role: '组甲' })).toMatchObject([{ field: 'role' }]);
  });
  it('renders and validates numeric option IDs and integer arrays without converting null to zero', () => {
    const fields = [
      group([
        {
          key: 'choice',
          name: '计划',
          category: 'INTEGER',
          required: true,
          meta_data: { options: [{ label: '测试', value: 7 }] },
        },
        {
          key: 'list',
          name: '序列',
          category: 'ARRAY',
          required: true,
          meta_data: { child_type: 'INTEGER' },
        },
      ]),
    ];
    const values = { group: { choice: 7, list: [0, 3] } };
    expect(issues(fields, values)).toHaveLength(0);
    const markup = html(fields, values);
    expect(markup).toContain('参数组');
    expect(markup).toContain('role="combobox"');
    expect(markup).toContain('序列 第 2 项');
    expect(issues(fields, { group: null })).toHaveLength(0);
    for (const list of [[], [null], [1.1], ['2'], '1,2']) {
      expect(issues(fields, { group: { choice: 9, list } }).map((i) => i.field)).toEqual([
        'group.choice',
        'group.list',
      ]);
    }
  });
});

describe('material identity and source associations', () => {
  it('keeps non-material objects and metadata separate from material slots', () => {
    const generic = {
      ...material,
      key: 'inspection',
      meta_data: { ...material.meta_data, model: 'experiment.Inspection' },
    };
    const fields = [
      generic,
      { ...generic, key: 'project', meta_data: { schema: material.meta_data?.schema } },
      material,
    ];
    const values = { inspection: item, project: item, item };
    expect(fields.map((f) => materialField(f, fields))).toEqual([false, false, true]);
    const [demand] = collectMaterialDemands(doc(fields, values));
    expect(demand.references).toMatchObject([{ fieldKey: 'item', quantityState: 'unconfigured' }]);
    expect(collectMaterialDemands(doc([{ ...material, required: false }], { item: null }))).toEqual([]);
  });
  it('never guesses a replacement target when an amount points at an inactive material', () => {
    const fields = [
      toggle,
      { ...material, meta_data: { ...material.meta_data, ...gate } },
      { ...material, key: 'other' },
      amount,
    ];
    const values = { enabled: false, item, other: { name: '第二项', code: 'OTHER' }, amount: 2 };
    expect(issues(fields, values)).toMatchObject([{ field: 'amount', code: 'material-link' }]);
    const demands = collectMaterialDemands(doc(fields, values));
    expect(demands).toHaveLength(1);
    expect(demands[0].quantities).toHaveLength(0);
  });
  it('reads a visible unit field, handles enum labels, and never falls back to a stale unit', () => {
    const fields = [
      toggle,
      material,
      { ...amount, meta_data: { ...amount.meta_data, unit_field: 'unit' } },
      { key: 'unit', category: 'ENUM', meta_data: { ...gate, options: [{ label: '毫升', value: 'ml' }] } },
    ];
    const ref = (enabled: boolean, unit: unknown) =>
      collectMaterialDemands(doc(fields, { enabled, unit, item, amount: 2 }))[0].references[0];
    expect(ref(true, '毫升')).toMatchObject({ unit: 'mL', quantityState: 'specified' });
    expect(ref(true, null)).toMatchObject({ unit: '', quantityState: 'missing', parameterKey: 'unit' });
    expect(ref(true, 'unknown')).toMatchObject({ unit: '', quantityState: 'invalid', parameterKey: 'unit' });
    expect(ref(false, 'ml')).toMatchObject({ unit: '', quantityState: 'unconfigured' });
  });
  it('adds legacy fields only for known material slots and never overwrites a stored null', () => {
    const original = { enabled: false, desiccant: item, desiccant_qty: 1, desiccant_qty_unit: null };
    const upgraded = withEditableMaterialFields(
      'ACT-SLP-Drying',
      [
        toggle,
        { ...material, key: 'desiccant', meta_data: { ...material.meta_data, ...gate } },
        { ...amount, key: 'desiccant_qty', meta_data: { ...gate, unit: 'g', quantity_for: 'desiccant' } },
      ],
      original,
    );
    expect(upgraded.parameters.desiccant_qty_unit).toBeNull();
    expect(visibleFields(upgraded.fields, upgraded.parameters)).toEqual([toggle]);
  });
});
