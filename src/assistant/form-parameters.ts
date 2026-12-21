import { isEmptyParameter, isIntegerField, isNumericField } from '../workflow/material-fields';
import { normalizeMaterialUnit } from '../workflow/materials';
import { integerArray, numericBounds, optionIndex, visibleFields } from '../workflow/parameter-schema';
import type { PropertySchema, WorkflowNode } from '../workflow/types';
import { validateWorkflow } from '../workflow/validation';
import type { FormInput } from './form-types';

type Parameters = WorkflowNode['data']['parameters'];
type Binding = { field: PropertySchema; input: FormInput };
const hidden = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const aliasKey = (label: string) =>
  label
    .normalize('NFKC')
    .replace(/[\s·・]/g, '')
    .toLowerCase();

function record(value: unknown): value is Parameters {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

// A locator is a dotted UI path. A field name must be one unambiguous segment.
function writableKey(key: string) {
  return (
    /^[\p{L}\p{N}_-]+$/u.test(key) &&
    key !== 'prototype' &&
    !Object.hasOwn(Object.prototype, key) &&
    !/^(password|passwd|secret|credentials?|cookie|session|token|accesstoken|refreshtoken|apikey|authorization)$/i.test(
      key.replace(/[_-]/g, ''),
    )
  );
}

function unitFor(field: PropertySchema, active: PropertySchema[], values: Parameters) {
  const meta = field.meta_data;
  let unit: unknown = meta?.unit;
  if (meta?.unit_field) {
    const sibling = active.find((item) => item.key === meta.unit_field && writableKey(item.key));
    if (!sibling) return;
    unit = values[sibling.key];
    const choices = sibling.meta_data?.options;
    if (choices?.length) unit = choices[optionIndex(sibling, unit)]?.value;
  }
  return typeof unit === 'string' ? normalizeMaterialUnit(unit) || undefined : undefined;
}

function displayValue(field: PropertySchema, value: unknown) {
  if (isEmptyParameter(value)) return '';
  if (field.meta_data?.options?.length) {
    const selected = field.meta_data.options[optionIndex(field, value)];
    return selected?.label ?? '未识别的原值';
  }
  if (field.category === 'BOOLEAN') return value === true ? '是' : value === false ? '否' : '';
  if (integerArray(field)) return Array.isArray(value) ? value.join(', ') : '';
  return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
}

function fieldHint(field: PropertySchema) {
  if (field.meta_data?.options?.length || field.category === 'BOOLEAN') return '单选';
  if (integerArray(field)) return '整数列表，用逗号分隔';
  if (isNumericField(field)) {
    const { min, max } = numericBounds(field);
    return [
      isIntegerField(field) ? '整数' : '数值',
      min !== undefined && '≥ ' + min,
      max !== undefined && '≤ ' + max,
    ]
      .filter(Boolean)
      .join(' ');
  }
  return field.meta_data?.max_length ? '文本，最多 ' + field.meta_data.max_length + ' 字' : '文本';
}

function aliases(name: string, parents: string[]) {
  const prefix = parents.join('');
  const names = new Set([name, prefix + name]);
  if (prefix) names.add(prefix + '的' + name);
  if (name.startsWith('物料')) {
    const parent = prefix.replace(/物料名称$/, '物料');
    names.add(parent + name.slice(2));
    if (parent) names.add(parent + '的' + name.slice(2));
    if (name === '物料代码') names.add(parent + '编码');
  }
  if (name.length > 2 && name.endsWith('用量')) names.add(name.slice(0, -2) + '的用量');
  if (name.endsWith('用量单位')) names.add(name.replace(/用量单位$/, '单位'));
  if (name.startsWith('震荡')) names.add(name.replace(/^震荡/, '振荡'));
  if (name === '进样流速') names.add('进样速度');
  return [...names];
}

function bindings(node: WorkflowNode) {
  const result = new Map<string, Binding>();
  if (node.data.kind !== 'operation') return result;

  function group(fields: PropertySchema[], values: Parameters, prefix: string, parents: string[]) {
    const active = visibleFields(fields, values);
    for (const field of active) {
      if (!writableKey(field.key)) continue;
      const path = prefix + field.key;
      const name = field.name || field.key;
      if (typeof name !== 'string' || !name.trim() || hidden.test(name)) continue;
      const value = values[field.key];
      const meta = field.meta_data;
      // Several native operations have identically named controls behind
      // independent switches. Name the branch before falling back to a raw ID.
      const rule = meta?.display_condition;
      const gate =
        record(rule) && active.some((other) => other !== field && other.name === name)
          ? active.find((other) => other.key === rule.property)?.name
          : undefined;
      const groups = gate ? [...parents, gate.replace(/^是否/, '')] : parents;
      if (field.category === 'OBJECT') {
        // A blank group can be populated one leaf at a time. Never overwrite
        // a malformed imported object with an empty one.
        if (meta?.schema?.length && (record(value) || isEmptyParameter(value))) {
          group(meta.schema, record(value) ? value : {}, path + '.', [...groups, name]);
        }
        continue;
      }
      const choices = meta?.options;
      if (field.category === 'ENUM' && !choices?.length) continue;
      if (
        !isNumericField(field) &&
        !integerArray(field) &&
        !['ENUM', 'BOOLEAN', 'STRING', 'TEXT'].includes(field.category)
      )
        continue;
      const options = choices?.length
        ? choices.map((choice) => choice.label)
        : field.category === 'BOOLEAN'
          ? ['是', '否']
          : undefined;
      const input: FormInput = {
        id: path,
        path,
        label: [...groups, name].join(' / '),
        aliases: aliases(name, groups),
        value: displayValue(field, value),
        options,
        required: !!field.required,
        unit: unitFor(field, active, values),
        hint: fieldHint(field),
      };
      result.set(path, { field, input });
    }
  }
  group(node.data.fields, node.data.parameters, '', []);
  return result;
}

export function parameterInputs(node: WorkflowNode): FormInput[] {
  const inputs = [...bindings(node).values()].map(({ input }) => input);
  // A bare “物料名称” must never resolve to the first of several materials.
  const count = new Map<string, number>();
  for (const input of inputs) {
    for (const name of new Set([input.label, ...(input.aliases ?? [])].map(aliasKey)))
      count.set(name, (count.get(name) ?? 0) + 1);
  }
  for (const input of inputs) {
    if (count.get(aliasKey(input.label))! > 1) input.label += '（' + input.id + '）';
    input.aliases = input.aliases?.filter(
      (alias) => alias !== input.label && count.get(aliasKey(alias)) === 1,
    );
  }
  return inputs;
}

function readValue({ field, input }: Binding, raw: string, suffixes: Map<string, string>) {
  const text = raw.trim();
  const label = input.label;
  if (!text || hidden.test(raw)) throw new Error('请明确填写' + label + '，不能留空或包含隐藏字符。');
  const choices = field.meta_data?.options;
  if (choices?.length) {
    const matches = choices.filter((choice) => choice.label === text || String(choice.value) === text);
    if (matches.length !== 1) throw new Error(label + '需要一个明确的可选项。');
    return matches[0].value;
  }
  if (field.category === 'BOOLEAN') {
    if (/^(是|true)$/i.test(text)) return true;
    if (/^(否|false)$/i.test(text)) return false;
    throw new Error(label + '请选择“是”或“否”。');
  }
  if (integerArray(field)) {
    const body = text.startsWith('[') && text.endsWith(']') ? text.slice(1, -1).trim() : text;
    if (!body) return [];
    return body.split(/[,，、]/).map((item) => {
      if (!/^[+-]?\d+$/.test(item.trim()) || !Number.isSafeInteger(Number(item))) {
        throw new Error(label + '需要用逗号分隔的整数。');
      }
      return Number(item);
    });
  }
  if (!isNumericField(field)) return raw;

  const match = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)\s*(.*)$/i.exec(text);
  const number = Number(match?.[1]);
  if (
    !match ||
    !Number.isFinite(number) ||
    Math.abs(number) > Number.MAX_SAFE_INTEGER ||
    (number === 0 && /[1-9]/.test(match[1].split(/e/i)[0]))
  ) {
    throw new Error(label + '需要有效的数值。');
  }
  if (isIntegerField(field) && !Number.isSafeInteger(number)) throw new Error(label + '需要有效的整数。');
  if (match[2]) suffixes.set(input.id, match[2]);
  return number;
}

// Spellings of the same unit only. Do not convert scales, change SI prefixes,
// or interpret ambiguous shorthand such as “度”.
const unitNames = new Map([
  ['摄氏度', '°C'],
  ['℃', '°C'],
  ['千帕', 'kPa'],
  ['克', 'g'],
  ['毫克', 'mg'],
  ['升', 'L'],
  ['毫升', 'mL'],
  ['微升', 'μL'],
  ['秒', 's'],
  ['分钟', 'min'],
  ['小时', 'h'],
]);
function unitKey(unit: string) {
  if (unit === '转/分钟' || unit === '转每分钟') return 'rpm';
  return unit
    .split(/[/每]/)
    .map((part) => unitNames.get(part.trim()) ?? normalizeMaterialUnit(part))
    .join('/');
}

/** Prepare a complete, isolated draft. No defaults, saving, graph or equipment actions. */
export function prepareParameters(node: WorkflowNode, values: Record<string, string>): Parameters {
  if (!record(values) || node.data.kind !== 'operation') throw new Error('请选择有效的操作和参数。');
  const before = bindings(node);
  const parameters = structuredClone(node.data.parameters);
  const suffixes = new Map<string, string>();
  for (const [id, raw] of Object.entries(values)) {
    const binding = before.get(id);
    if (!binding || typeof raw !== 'string') throw new Error('只能修改当前可见、可编辑的参数。');
    let target = parameters;
    for (const key of id.split('.').slice(0, -1)) {
      const current = target[key];
      const child = record(current) ? { ...current } : {};
      target[key] = child;
      target = child;
    }
    target[binding.field.key] = readValue(binding, raw, suffixes);
  }

  // Recheck the final visibility and resolved unit after *all* edits so a
  // sibling switch or unit change cannot make the result order-dependent.
  const candidate = { ...node, data: { ...node.data, parameters } };
  const after = bindings(candidate);
  for (const id of Object.keys(values)) {
    const input = after.get(id)?.input;
    if (!input) throw new Error('修改后有参数被隐藏，请先调整开关，再单独填写可见项。');
    const suffix = suffixes.get(id);
    if (suffix && (!input.unit || unitKey(suffix) !== unitKey(input.unit))) {
      throw new Error(
        input.label + (input.unit ? '的单位应为 ' + input.unit + '。' : '的单位未确定，请单独填写单位。'),
      );
    }
  }
  // Reuse the workflow validator, but unrelated incomplete draft fields and
  // graph topology do not prevent editing a single parameter.
  const error = validateWorkflow({ nodes: [candidate], edges: [] }).find(
    (issue) =>
      issue.severity === 'error' &&
      issue.field &&
      (Object.hasOwn(values, issue.field) ||
        (issue.code === 'review-evidence' && Object.hasOwn(values, 'reviewStatus'))),
  );
  if (error) throw new Error(error.message);
  return parameters;
}
