import type { PropertySchema } from './types';
import { materialField, numericBounds } from './parameter-schema';

export const MAX_FIELDS_PER_GROUP = 200;

const materialKeys: Readonly<Record<string, readonly string[]>> = {
  'ACT-SLP-Filter': ['filter_material', 'clean_material'],
  'ACT-SLP-Drying': ['desiccant'],
};

export const isNumericField = (field: PropertySchema) => ['FLOAT', 'NUMBER', 'INTEGER', 'INT'].includes(field.category);
export const isIntegerField = (field: PropertySchema) => ['INTEGER', 'INT'].includes(field.category);
export const isEmptyParameter = (value: unknown) => value === undefined || value === null || (typeof value === 'string' && !value.trim());
export const isValidQuantity = (field: PropertySchema, value: unknown): value is number => {
  const { min, max } = numericBounds(field);
  return isNumericField(field) && typeof value === 'number' && Number.isFinite(value) &&
    value >= (min ?? 0) && (max === undefined || value <= max) && (!isIntegerField(field) || Number.isInteger(value));
};

function condition(field: PropertySchema) {
  const rule = field.meta_data?.display_condition;
  return rule == null ? {} : { display_condition: rule };
}

/** Complete the known sample schemas while leaving supplied amounts and units intact. */
export function withEditableMaterialFields(
  operationCode: string,
  fields: PropertySchema[],
  parameters: Record<string, unknown>,
) {
  if (!Object.hasOwn(materialKeys, operationCode)) return { fields, parameters };
  const nextFields = [...fields];
  const nextParameters = { ...parameters };
  const availableKey = (preferred: string) => {
    let key = preferred;
    let suffix = 2;
    while (nextFields.some((field) => field.key === key)) key = `${preferred}_${suffix++}`;
    return key;
  };
  for (const key of materialKeys[operationCode]) {
    const material = fields.find((field) => field.key === key && materialField(field, fields));
    if (!material) continue;
    const label = material.name || material.key;
    const quantities = fields.filter((field) => field.meta_data?.quantity_for === key);
    if (!quantities.length) {
      if (nextFields.length > MAX_FIELDS_PER_GROUP - 2) continue;
      const quantity: PropertySchema = { key: availableKey(`${key}_qty`), name: `${label}用量`, category: 'FLOAT', meta_data: { quantity_for: key, ...condition(material) } };
      nextFields.push(quantity);
      if (!Object.hasOwn(nextParameters,quantity.key)) nextParameters[quantity.key] = '';
      quantities.push(quantity);
    }
    for (const quantity of quantities) {
      if (!isNumericField(quantity) || quantity.meta_data?.unit_field || nextFields.length >= MAX_FIELDS_PER_GROUP) continue;
      const unitKey = availableKey(`${quantity.key}_unit`);
      const defaultUnit = quantity.meta_data?.unit ?? '';
      const index = nextFields.indexOf(quantity);
      nextFields[index] = { ...quantity, meta_data: { ...quantity.meta_data, unit_field: unitKey } };
      nextFields.splice(index + 1, 0, { key: unitKey, name: `${quantity.name || `${label}用量`}单位`, category: 'STRING', meta_data: { max_length: 30, ...condition(quantity) } });
      if (!Object.hasOwn(nextParameters,unitKey)) nextParameters[unitKey] = defaultUnit;
    }
  }
  return { fields: nextFields, parameters: nextParameters };
}
