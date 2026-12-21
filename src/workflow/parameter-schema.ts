import type { PropertySchema } from './types';

type Parameters = Record<string, unknown>;
const record = (value: unknown): value is Parameters =>
  !!value && typeof value === 'object' && !Array.isArray(value);

// Native display_condition references a sibling in this group. Hidden values
// remain in the draft, but cannot enable another field or enter its demand.
export function visibleFields(fields: PropertySchema[], values: Parameters): PropertySchema[] {
  const byKey = new Map(fields.map((field) => [field.key, field]));
  const visible = new Map<PropertySchema, boolean>();
  function show(field: PropertySchema): boolean {
    if (visible.has(field)) return visible.get(field)!;
    const rule = field.meta_data?.display_condition;
    if (rule == null) return true;
    if (!record(rule) || typeof rule.property !== 'string' || !Object.hasOwn(rule, 'value')) return false;
    const dependency = byKey.get(rule.property);
    visible.set(field, false); // also breaks malformed cycles
    const result =
      !!dependency &&
      Object.hasOwn(values, rule.property) &&
      values[rule.property] === rule.value &&
      show(dependency);
    visible.set(field, result);
    return result;
  }
  return fields.filter(show);
}

/** Match typed values first. Some native ENUMs store a display label instead. */
export function optionIndex(field: PropertySchema, value: unknown) {
  const options = field.meta_data?.options ?? [];
  const index = options.findIndex((option) => option.value === value);
  if (index !== -1 || field.category !== 'ENUM' || typeof value !== 'string') return index;
  const label = options.findIndex((option) => option.label === value);
  if (label < 0 || options.some((option, i) => i !== label && option.label === value)) return -1;
  return label;
}

export function numericBounds(field: PropertySchema) {
  const meta = field.meta_data;
  const min = typeof meta?.min === 'number' && Number.isFinite(meta.min) ? meta.min : undefined;
  const max = typeof meta?.max === 'number' && Number.isFinite(meta.max) ? meta.max : undefined;
  return { min: meta?.quantity_for ? Math.max(0, min ?? 0) : min, max };
}

export function integerArray(field: PropertySchema) {
  const child = field.meta_data?.child_type;
  return field.category === 'ARRAY' && (child === 'INTEGER' || child === 'INT');
}

export function materialField(field: PropertySchema, fields: PropertySchema[], path = field.key) {
  if (field.category !== 'OBJECT') return false;
  const model = field.meta_data?.model;
  if (typeof model === 'string' && model.trim())
    return /^(?:material\.)?material(?:info)?$/i.test(model.trim());
  const schema = field.meta_data?.schema;
  if (schema?.length && !['name', 'code'].every((key) => schema.some((child) => child.key === key)))
    return false;
  // Explicit amount links, including generated review fields, and legacy
  // material slots are meaningful. Generic objects may also have a name/code.
  return (
    fields.some(
      (candidate) =>
        candidate.meta_data?.quantity_for === field.key || candidate.meta_data?.quantity_for === path,
    ) || /(^|[_-])material([_-]|$)|^(desiccant|quencher)$/i.test(field.key)
  );
}

export const parameterId = (nodeId: string, path: string) =>
  'wf-param-' + encodeURIComponent(JSON.stringify([nodeId, path]));
