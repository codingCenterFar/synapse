import { describe, expect, it } from 'vitest';
import userWorkflow from '../data/user-workflow.json';
import { importWorkflow } from './adapter';
import { assessMaterial, collectMaterialDemands, formatMaterialNumber, normalizeMaterialUnit, type ManualStockEntry } from './materials';
import { validateWorkflow } from './validation';
import type { WorkflowDocument, WorkflowNode } from './types';

const operation = (id: string, code: string, amount: unknown, unit: string, name = '测试物料'): WorkflowNode => ({
  id, type: 'workflow', position: { x: 0, y: 0 }, data: {
    kind: 'operation', platformId: 3, operationCode: 'test', operationName: '测试操作', note: '',
    fields: [
      { key: 'material', category: 'OBJECT', name: '物料', meta_data: { schema: [{ key: 'name', category: 'STRING' }, { key: 'code', category: 'STRING' }] } },
      { key: 'amount', category: 'FLOAT', meta_data: { quantity_for: 'material', unit } },
    ], parameters: { material: { name, code }, amount },
  },
});
const doc = (...nodes: WorkflowNode[]): WorkflowDocument => ({ schemaVersion: 2, id: 'test', name: 'test', description: '', nodes, edges: [], notices: [], updatedAt: '2026-12-09' });
const stock = (available: string, unit: string): ManualStockEntry => ({ available, unit, source: 'manual', sourceNote: '', updatedAt: '2026-12-09' });

describe('explicit material demand aggregation', () => {
  it('uses the actual user objects and does not invent quantities for filter or cleaning materials', () => {
    const demands = collectMaterialDemands(importWorkflow(userWorkflow));
    expect(demands).toHaveLength(3);
    const filter = demands.find((item) => item.references.some((ref) => ref.fieldKey === 'filter_material'))!;
    expect(filter.code).toBe('MI251106000003');
    expect(filter.quantities).toHaveLength(0);
    expect(assessMaterial(filter).status).toBe('demand-missing');
    expect(filter.references[0].parameterKey).toBe('filter_material_qty');
    expect(demands.find((item) => item.code === 'MI251119000003')?.references[0].parameterKey).toBe('clean_material_qty');
    const desiccant = demands.find((item) => item.references.some((ref) => ref.fieldKey === 'desiccant'))!;
    expect(desiccant.quantities).toEqual([{ amount: 5, unit: 'g' }]);
    expect(assessMaterial(desiccant).status).toBe('pending');
  });
  it('sums equal codes with matching units and preserves every source reference', () => {
    const [demand] = collectMaterialDemands(doc(operation('a', 'MAT-1', 3, 'g'), operation('b', 'MAT-1', 5, 'g')));
    expect(demand.quantities).toEqual([{ amount: 8, unit: 'g' }]);
    expect(demand.references).toHaveLength(2);
    expect(assessMaterial(demand, stock('5', 'g')).deficit).toBe(3);
    expect(assessMaterial(demand, stock('8', 'g')).status).toBe('sufficient');
  });
  it('keeps g and mg separate and never calculates a combined shortage', () => {
    const [demand] = collectMaterialDemands(doc(operation('a', 'MAT-1', 3, 'g'), operation('b', 'MAT-1', 500, 'mg')));
    expect(demand.quantities).toHaveLength(2);
    expect(assessMaterial(demand, stock('20', 'g'))).toMatchObject({ status: 'unit-conflict', required: null, deficit: null });
  });
  it('does not guess a zero quantity or merge uncoded objects only by their names', () => {
    const rows = collectMaterialDemands(doc(operation('a', '', undefined, 'g'), operation('b', '', 2, 'g')));
    expect(rows).toHaveLength(2);
    expect(rows[0].unknownQuantityCount).toBe(1);
    expect(assessMaterial(rows[0], stock('20', 'g')).deficit).toBeNull();
  });
  it('keeps unknown inventory pending, rejects negative values, and requires matching units', () => {
    const [demand] = collectMaterialDemands(doc(operation('a', 'MAT-1', 3, 'g')));
    expect(assessMaterial(demand, stock('', 'g')).status).toBe('pending');
    expect(assessMaterial(demand, stock('-1', 'g')).status).toBe('invalid-stock');
    expect(assessMaterial(demand, stock('100', 'mg')).status).toBe('unit-mismatch');
    expect(assessMaterial(demand, stock('0', 'g')).deficit).toBe(3);
  });
  it('normalizes notation aliases only and flags mixed names for the same code', () => {
    expect(normalizeMaterialUnit(' ml ')).toBe('mL');
    expect(normalizeMaterialUnit('mg')).toBe('mg');
    expect(normalizeMaterialUnit('ML')).toBe('ML');
    expect(formatMaterialNumber(1e-11)).not.toBe('0');
    const [demand] = collectMaterialDemands(doc(operation('a', 'MAT-1', 3, 'ml', '乙'), operation('b', 'MAT-1', 5, 'mL', '甲')));
    expect(demand.quantities).toEqual([{ amount: 8, unit: 'mL' }]);
    expect(assessMaterial(demand, stock('20', 'mL')).status).toBe('incomplete-demand');
  });
  it('excludes non-operation nodes and does not treat overflowing totals as valid amounts', () => {
    const placeholder = operation('p', 'MAT-2', 1, 'g'); placeholder.data.kind = 'platform';
    const rows = collectMaterialDemands(doc(placeholder, operation('a', 'MAT-1', 1e308, 'g'), operation('b', 'MAT-1', 1e308, 'g')));
    expect(rows).toHaveLength(1);
    expect(rows[0].quantities[0].amount).toBeNull();
    expect(assessMaterial(rows[0], stock('20', 'g')).status).toBe('demand-invalid');
  });
  it('restores missing editable fields in legacy flows and reads changed amounts and units', () => {
    const source = importWorkflow(userWorkflow);
    const filter = source.nodes.find((node) => node.data.operationCode === 'ACT-SLP-Filter')!;
    filter.data.fields = filter.data.fields.filter((field) => !field.key.includes('_qty'));
    for (const field of Object.keys(filter.data.parameters).filter((key) => key.includes('_qty'))) delete filter.data.parameters[field];

    const restored = importWorkflow(source);
    const parameters = restored.nodes.find((node) => node.id === filter.id)!.data.parameters;
    expect(parameters).toMatchObject({ filter_material_qty: '', filter_material_qty_unit: '', clean_material_qty: '', clean_material_qty_unit: '' });
    parameters.filter_material_qty = 3;
    const findFilter = () => collectMaterialDemands(restored).find((demand) => demand.code === 'MI251106000003')!;
    expect(findFilter().references[0]).toMatchObject({ quantityState: 'missing', parameterKey: 'filter_material_qty_unit' });
    parameters.filter_material_qty_unit = '片';
    expect(assessMaterial(findFilter(), stock('1', '片')).deficit).toBe(2);
    parameters.filter_material_qty = -2;
    expect(assessMaterial(findFilter()).status).toBe('demand-invalid');
    expect(validateWorkflow(restored)).toContainEqual(expect.objectContaining({ field: 'filter_material_qty', code: 'material-quantity' }));
  });
  it('distinguishes an absent quantity definition and pinpoints nested invalid material quantities', () => {
    const nested = operation('nested', 'MAT-1', -1, 'g');
    nested.data.fields = [{ key: 'group', category: 'OBJECT', meta_data: { schema: nested.data.fields } }];
    nested.data.parameters = { group: nested.data.parameters };
    const [demand] = collectMaterialDemands(doc(nested));
    expect(demand.references[0]).toMatchObject({ parameterKey: 'group.amount', quantityState: 'invalid' });
    expect(validateWorkflow(doc(nested))).toContainEqual(expect.objectContaining({ field: 'group.amount', code: 'material-quantity' }));
    nested.data.fields[0].meta_data!.schema!.pop();
    expect(assessMaterial(collectMaterialDemands(doc(nested))[0]).status).toBe('demand-unconfigured');
  });
});
