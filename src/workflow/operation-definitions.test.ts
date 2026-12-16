import { describe, expect, it } from 'vitest';
import { palette } from '../lab/stations';
import { emptyWorkflow, importWorkflow, operationFromRaw, serializeWorkflow } from './adapter';
import { builtinTemplate, createOperationNode, createPlatformNode, OPERATIONS } from './catalog';
import { collectMaterialDemands } from './materials';
import { visibleFields } from './parameter-schema';
import type { PropertySchema } from './types';
import { validateWorkflow } from './validation';

const codes = [
  'ACT-CPP-Parameters',
  'ACT-SLP-Filter',
  'ACT-SLP-Drying',
  'ACT-FRP-LiquidInput',
  'ACT-FRP-SolidInput',
  'ACT-FRP-GeneralReact',
  'ACT-SLP-Quenching',
  'ACT-SLP-Extract',
  'ACT-REP-TASK',
];
const point = { x: 0, y: 0 };

function checkFields(fields: PropertySchema[]) {
  const keys = new Set(fields.map((f) => f.key));
  expect(keys.size).toBe(fields.length);
  for (const field of fields) {
    const { meta_data: meta } = field;
    for (const key of Object.keys(field))
      expect(['key', 'name', 'category', 'required', 'meta_data', 'description', 'value']).toContain(key);
    if (Object.hasOwn(field, 'value')) expect(field.value).toBeNull();
    for (const key of Object.keys(meta ?? {}))
      expect([
        'unit',
        'quantity_for',
        'unit_field',
        'max_length',
        'display_condition',
        'child_type',
        'schema',
        'options',
        'model',
      ]).toContain(key);
    if (meta?.options) expect(['take_layer', 'container_type']).toContain(field.key);
    if (meta?.model) expect(meta.model).toBe('material.MaterialInfo');
    if (meta?.display_condition) {
      const { property, value } = meta.display_condition as { property: string; value: boolean };
      expect(fields.find((f) => f.key === property)?.category).toBe('BOOLEAN');
      expect(value).toBe(true);
    }
    if (meta?.quantity_for) {
      const target = fields.find((f) => f.key === meta.quantity_for);
      expect(target?.category).toBe('OBJECT');
      expect(target?.meta_data?.display_condition).toEqual(meta.display_condition);
    }
    if (meta?.unit_field) expect(keys.has(meta.unit_field)).toBe(true);
    if (meta?.schema) checkFields(meta.schema);
  }
}

describe('manual operation definitions', () => {
  it('keeps the three established codes first and maps all nine to 3D stations', () => {
    expect(OPERATIONS.map((op) => op.code)).toEqual(codes);
    for (const op of OPERATIONS) {
      expect(palette(op.code)).not.toEqual(palette('unknown'));
      const parent = createPlatformNode(op.platformId, point);
      expect(parent.data.operationCode).toBe('NOD-' + op.code.split('-')[1]);
    }
  });
  it('preserves an empty editable form through the raw parser without importing source records', () => {
    for (const op of OPERATIONS) {
      expect(Object.keys(op.sourceData).sort()).toEqual(['code', 'module_node_id', 'name', 'preset']);
      expect(Object.keys(op.sourceData.preset as object)).toEqual(['properties']);
      checkFields(op.fields);
      expect(op.defaults).toEqual(Object.fromEntries(op.fields.map((f) => [f.key, null])));
      expect(operationFromRaw({ data: op.sourceData })).toEqual(op);
      const node = createOperationNode(op.code, point);
      expect(node.data.parameters).toEqual(op.defaults);
      expect(node.data.fields).toEqual(op.fields);
      expect(node.data.sourceData).toEqual(op.sourceData);
      expect(node.accsNode).toBeUndefined();
      expect(node.data.reactionId).toBeUndefined();
    }
  });
  it('does not share user edits, field definitions or source metadata between repeated nodes', () => {
    const a = createOperationNode('ACT-FRP-LiquidInput', point);
    const b = createOperationNode('ACT-FRP-LiquidInput', point);
    a.data.parameters.material = { name: '测试项', code: 'SYNTHETIC' };
    a.data.fields[0].meta_data!.schema![0].name = '已编辑';
    a.data.sourceData!.name = '已编辑';
    expect(a.id).not.toBe(b.id);
    expect(b.data.parameters.material).toBeNull();
    expect(b.data.fields[0].meta_data!.schema![0].name).toBe('物料名称');
    expect(b.data.sourceData!.name).toBe('液体加料');
    expect(createOperationNode('ACT-FRP-LiquidInput', point).data).toEqual(b.data);
  });
  it('keeps editable amounts and units for old manual material slots and round-trips empty controls', () => {
    const doc = emptyWorkflow();
    const group = createPlatformNode(3, point);
    const filter = createOperationNode('ACT-SLP-Filter', point);
    const dry = createOperationNode('ACT-SLP-Drying', point);
    filter.parentId = group.id;
    dry.parentId = group.id;
    doc.nodes = [group, filter, dry];
    const fresh = importWorkflow(JSON.parse(serializeWorkflow(doc)));
    for (const node of fresh.nodes.filter((n) => n.data.kind === 'operation'))
      expect(Object.values(node.data.parameters).every((v) => v === null)).toBe(true);
    const demands = collectMaterialDemands(fresh);
    expect(demands).toHaveLength(3);
    expect(demands.every((d) => !d.code && d.unknownQuantityCount === 1 && d.quantities.length === 0)).toBe(
      true,
    );
    for (const node of [filter, dry]) {
      const slots = node.data.fields.filter((f) => f.meta_data?.quantity_for);
      expect(slots).toHaveLength(node === filter ? 2 : 1);
      for (const field of slots) {
        const key = field.meta_data!.quantity_for!;
        node.data.parameters[key] = { code: 'TEST-' + key, name: '测试项' };
        node.data.parameters[field.key] = 1;
        node.data.parameters[field.meta_data!.unit_field!] = '件';
      }
    }
    const saved = importWorkflow(JSON.parse(serializeWorkflow(doc)));
    expect(collectMaterialDemands(saved).map((d) => d.quantities)).toEqual(
      Array.from({ length: 3 }, () => [{ amount: 1, unit: '件' }]),
    );
  });
  it('does not enable gated parameters or associate unrelated material fields', () => {
    const node = createOperationNode('ACT-REP-TASK', point);
    const { fields, parameters } = node.data;
    const visible = () => visibleFields(fields, parameters).map((f) => f.key);
    expect(visible()).not.toContain('wash_condense_material');
    parameters.is_condense_wash = true;
    expect(visible()).toContain('wash_condense_material');
    expect(visible()).not.toContain('wash_rotary_material');
    const doc = emptyWorkflow();
    doc.nodes = [node];
    expect(collectMaterialDemands(doc)[0]?.references[0].quantityState).toBe('unconfigured');
    expect(validateWorkflow(doc).some((i) => i.field === 'wash_rotary_material')).toBe(false);
    const nested = fields.find((f) => f.key === 'outcome_params')!.meta_data!.schema!;
    expect(visibleFields(nested, {}).some((f) => f.key === 'step_temperature')).toBe(false);
    expect(visibleFields(nested, { is_step_rise: true }).some((f) => f.key === 'step_temperature')).toBe(
      true,
    );
  });
  it('keeps example payloads exclusive to explicitly loaded reference templates', () => {
    const reference = builtinTemplate('reference'),
      user = builtinTemplate('user');
    const values = (doc: typeof reference) =>
      doc.nodes.filter((node) => node.data.kind === 'operation').map((node) => node.data.parameters);
    expect(values(reference)).toEqual(values(user));
    expect(collectMaterialDemands(reference).every((d) => d.code)).toBe(true);
    for (const node of user.nodes.filter((n) => n.data.kind === 'operation')) {
      expect(node.data.parameters).not.toEqual(
        createOperationNode(node.data.operationCode, point).data.parameters,
      );
    }
  });
});
