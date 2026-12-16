import type { PropertySchema, WorkflowDocument } from './types';
import { materialField, optionIndex, visibleFields } from './parameter-schema';
import { isEmptyParameter, isNumericField, isValidQuantity } from './material-fields';

type QuantityState = 'unconfigured' | 'missing' | 'invalid' | 'specified';

export interface MaterialReference {
  nodeId: string;
  nodeName: string;
  fieldKey: string;
  fieldLabel: string;
  quantityKey?: string;
  parameterKey: string;
  quantityState: QuantityState;
  quantity: number | null;
  unit: string;
}
export interface MaterialDemand {
  id: string;
  code: string;
  name: string;
  names: string[];
  references: MaterialReference[];
  quantities: { unit: string; amount: number | null }[];
  unknownQuantityCount: number;
  notes: string[];
}
export interface ManualStockEntry {
  available: string;
  unit: string;
  source: 'manual';
  sourceNote: string;
  updatedAt: string;
}
export type MaterialCheckStatus = 'pending' | 'incomplete-demand' | 'demand-unconfigured' | 'demand-missing' | 'demand-invalid' | 'unit-conflict' | 'unit-mismatch' | 'invalid-stock' | 'sufficient' | 'shortage';
export interface MaterialAssessment {
  status: MaterialCheckStatus;
  label: string;
  message: string;
  required: number | null;
  available: number | null;
  deficit: number | null;
  unit: string;
}
const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown): string => typeof value === 'string' ? value.trim() : '';

/** Typography aliases only. g and mg, or L and mL, are never converted or added. */
export function normalizeMaterialUnit(value: string): string {
  const unit = value.trim();
  const aliases: Record<string, string> = { ml: 'mL', mL: 'mL', l: 'L', L: 'L', ul: 'μL', uL: 'μL', 'µl': 'μL', 'µL': 'μL', 'μl': 'μL', 'μL': 'μL' };
  return Object.hasOwn(aliases, unit) ? aliases[unit] : unit;
}
const pathFor = (prefix: string, key: string) => prefix ? `${prefix}.${key}` : key;

/** Read only explicit operation material objects and quantity_for associations. */
export function collectMaterialDemands(document: WorkflowDocument): MaterialDemand[] {
  const groups = new Map<string, MaterialDemand>();
  for (const node of document.nodes) {
    if (node.data.kind !== 'operation') continue;
    const walk = (fields: PropertySchema[], values: Record<string, unknown>, prefix = '') => {
      const active = visibleFields(fields,values);
      for (const field of active) {
        const path = pathFor(prefix, field.key);
        const value = values[field.key];
        if (materialField(field, fields, path)) {
          const quantityFields = active.filter((candidate) => candidate.meta_data?.quantity_for === field.key || candidate.meta_data?.quantity_for === path);
          if (!field.required && isEmptyParameter(value) &&
              !quantityFields.some(candidate => !isEmptyParameter(values[candidate.key]))) continue;
          const material = isRecord(value) ? value : {};
          const code = text(material.code);
          const name = text(material.name);
          // Missing codes never merge by name: equal labels are not proof of identity.
          const id = code ? `material:${code}` : `unidentified:${node.id}:${path}`;
          let demand = groups.get(id);
          if (!demand) {
            demand = { id, code, name: name || '未填写物料名称', names: name ? [name] : [], references: [], quantities: [], unknownQuantityCount: 0, notes: [] };
            groups.set(id, demand);
          }
          if (name && !demand.names.includes(name)) demand.names.push(name);
          const base = { nodeId: node.id, nodeName: node.data.operationName, fieldKey: path, fieldLabel: field.name || field.key };
          if (!quantityFields.length) {
            demand.references.push({ ...base, parameterKey: path, quantityState: 'unconfigured', quantity: null, unit: '' });
            demand.unknownQuantityCount++;
          } else {
            for (const quantityField of quantityFields) {
              const rawAmount = values[quantityField.key];
              const amount = isValidQuantity(quantityField, rawAmount) ? rawAmount : null;
              const unitField = quantityField.meta_data?.unit_field;
              const unitSchema = unitField ? active.find(candidate=>candidate.key===unitField) : undefined;
              const rawUnit = unitField ? (unitSchema ? values[unitField] : undefined) : quantityField.meta_data?.unit;
              const unitOption = unitSchema?.meta_data?.options?.length ? optionIndex(unitSchema,rawUnit) : undefined;
              const resolvedUnit = unitOption===undefined ? rawUnit : unitSchema?.meta_data?.options?.[unitOption]?.value;
              const unit = normalizeMaterialUnit(text(resolvedUnit));
              const unitConfigured = unitField ? !!unitSchema : !!unit;
              const quantityKey = pathFor(prefix, quantityField.key);
              let quantityState: QuantityState = 'specified';
              if (!isNumericField(quantityField) || !unitConfigured) quantityState = 'unconfigured';
              else if ((!isEmptyParameter(rawAmount) && amount === null) || (!isEmptyParameter(rawUnit) &&
                (unitOption===-1 || typeof resolvedUnit !== 'string'))) quantityState = 'invalid';
              else if (amount === null || !unit) quantityState = 'missing';
              const parameterKey = amount !== null && !unit && unitField && unitConfigured ? pathFor(prefix, unitField) : quantityKey;
              demand.references.push({ ...base, quantityKey, parameterKey, quantityState, quantity: amount, unit });
              if (quantityState !== 'specified' || amount === null) { demand.unknownQuantityCount++; continue; }
              const aggregate = demand.quantities.find((item) => item.unit === unit);
              if (aggregate) {
                const total = aggregate.amount === null ? null : aggregate.amount + amount;
                aggregate.amount = total !== null && Number.isFinite(total) ? Number(total.toPrecision(12)) : null;
              } else demand.quantities.push({ amount, unit });
            }
          }
        } else if (field.category === 'OBJECT' && field.meta_data?.schema && isRecord(value)) {
          walk(field.meta_data.schema, value, path);
        }
      }
    };
    walk(node.data.fields, node.data.parameters);
  }
  for (const demand of groups.values()) {
    if (!demand.code) demand.notes.push('物料编码缺失，不能与其他同名物料合并。');
    if (!demand.names.length) demand.notes.push('请补全物料名称。');
    if (demand.names.length > 1) demand.notes.push('同一编码出现不同物料名称，请核对物料定义。');
    if (demand.unknownQuantityCount) demand.notes.push(`${demand.unknownQuantityCount} 处用量或单位尚未明确，不能作为零需求处理。`);
    if (demand.quantities.length > 1) demand.notes.push('该物料使用不同单位，保留分项，未直接相加或自动换算。');
    if (demand.quantities.some((quantity) => quantity.amount === null)) demand.notes.push('需求量超出可计算范围，请检查数值。');
  }
  return [...groups.values()];
}

export function assessMaterial(demand: MaterialDemand, stock?: ManualStockEntry): MaterialAssessment {
  const quantity = demand.quantities[0];
  const result: MaterialAssessment = { status: 'pending', label: '待核对', message: '尚未录入可用量，库存状态未知。', required: quantity?.amount ?? null, available: null, deficit: null, unit: quantity?.unit ?? '' };
  if (demand.references.some((reference) => reference.quantityState === 'invalid') || demand.quantities.some((item) => item.amount === null)) {
    return { ...result, status: 'demand-invalid', label: '需求数值无效', message: '请修正流程参数中的无效用量或单位，再计算缺口。' };
  }
  if (demand.references.some((reference) => reference.quantityState === 'unconfigured')) {
    return { ...result, status: 'demand-unconfigured', label: '需求未配置', message: '操作参数缺少关联的用量或单位定义，请先核对该操作的参数配置。' };
  }
  if (demand.references.some((reference) => reference.quantityState === 'missing')) {
    return { ...result, status: 'demand-missing', label: '需求未填写', message: '请在操作参数中填写用量和单位。' };
  }
  if (demand.quantities.length > 1) return { ...result, required: null, unit: '', status: 'unit-conflict', label: '单位需确认', message: '需求包含多个单位，请在流程中统一单位或分别核对；未计算合并缺口。' };
  if (!demand.code || demand.names.length !== 1 || !quantity || quantity.amount === null || !quantity.unit) return { ...result, status: 'incomplete-demand', label: '需求待确认', message: '物料名称或编码尚未确认，请先补全流程参数。' };
  if (!stock || stock.available.trim() === '') return result;
  // Inputs stay strings until explicit manual entry; blanks never become zero.
  const available = Number(stock.available);
  if (!Number.isFinite(available) || available < 0 || !/^\s*(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?\s*$/i.test(stock.available)) return { ...result, status: 'invalid-stock', label: '数值无效', message: '请输入大于或等于零的有效可用量。' };
  if (!stock.unit.trim() || normalizeMaterialUnit(stock.unit) !== quantity.unit) return { ...result, available, status: 'unit-mismatch', label: '单位不匹配', message: `需求单位为 ${quantity.unit}；核对可用量单位后才能计算缺口。` };
  const deficit = Math.max(0, Number((quantity.amount - available).toPrecision(12)));
  if (deficit > 0) return { ...result, available, deficit, status: 'shortage', label: '需补料', message: `按手动录入量，建议补齐 ${formatMaterialNumber(deficit)} ${quantity.unit}。仅为差额提示，未创建采购或设备任务。` };
  return { ...result, available, deficit: 0, status: 'sufficient', label: '数量满足', message: '按本次手动核对量，数量满足当前需求；未验证批次、有效期或设备可用性。' };
}
export function formatMaterialNumber(value: number): string {
  return new Intl.NumberFormat('zh-CN', { maximumSignificantDigits: 12, ...(value !== 0 && (Math.abs(value) < 1e-6 || Math.abs(value) >= 1e12) ? { notation: 'scientific' as const } : {}) }).format(value);
}
export function demandLabel(demand: MaterialDemand): string {
  const known = demand.quantities.map(({ amount, unit }) => `${amount === null ? '数值待确认' : formatMaterialNumber(amount)} ${unit}`);
  if (demand.unknownQuantityCount || !known.length) known.push(known.length ? '另有待确认用量' : '用量待确认');
  return known.join(' · ');
}
