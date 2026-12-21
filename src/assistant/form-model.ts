import { verifyExtraction } from './form-parse';
import type { Scope } from './bridge';
import { respond, type AssistantStatus } from './client';
import type { FormInput } from './form-types';

export function modelFields(fields: FormInput[]) {
  const labels = fields.map((field) => field.label);
  const unique = new Set(labels);
  if (fields.length > 60 || unique.size !== labels.length || labels.some((label) => label.length > 120))
    throw Error('字段过多或有同名项，请用本地识别并逐项指定。');
  const payload = JSON.stringify(Object.fromEntries(labels.map((label, i) => ['F' + (i + 1), label])));
  if (payload.length > 3600) throw Error('字段清单过长，请使用本地识别。');
  return payload;
}

const invalid = '模型未能从原文准确识别字段。请按“字段名 + 值”填写后使用本地识别。';

// Do not let a shorter numeral become a different amount (e.g. 5 in -15.5).
function quoted(text: string, value: string, field: FormInput) {
  let at = text.indexOf(value);
  while (at >= 0) {
    const before = text[at - 1] ?? '';
    const after = text[at + value.length] ?? '';
    const suffix = text.slice(at + value.length).trimStart();
    const numeric =
      field.unit ||
      field.hint?.startsWith('数值') ||
      field.hint?.startsWith('整数') ||
      field.id.startsWith('stock:available:');
    const cutUnit = numeric && !/^(?:$|[，。；;、,\n！!]|然后|并保存|并提交)/.test(suffix);
    if (
      !cutUnit &&
      !(/^[+\-.\d]/.test(value) && /[\d.\-+−eE]/.test(before)) &&
      !(/\d$/.test(value) && /[\d.eE]/.test(after))
    )
      return true;
    at = text.indexOf(value, at + 1);
  }
  return false;
}

export function readModelFields(raw: string, text: string, fields: FormInput[]) {
  if (
    /[?？]|不要|别改|请勿|不(?:提交|保存|修改|需要|改|用)|保持不变|如果|假设|能否|怎么|为何|[吗呢么][。！!]*$|能不能|可不可以/.test(
      text,
    )
  )
    throw Error(invalid);
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1'));
  } catch {
    throw Error(invalid);
  }
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    Object.keys(parsed).length !== 1 ||
    !('items' in parsed) ||
    !Array.isArray(parsed.items) ||
    parsed.items.length > fields.length
  )
    throw Error(invalid);
  const entries = new Map<string, string>();
  for (const item of parsed.items) {
    if (
      !item ||
      typeof item.field !== 'string' ||
      typeof item.value !== 'string' ||
      Object.keys(item).length !== 2 ||
      !/^F[1-9]\d?$/.test(item.field)
    )
      throw Error(invalid);
    const target = fields[Number(item.field.slice(1)) - 1];
    if (!target || entries.has(target.id)) throw Error(invalid);
    const value = item.value.trim();
    if (!value) continue;
    if (!text.split(target.label).join('').includes(value)) throw Error(invalid);
    if (!quoted(text, value, target)) throw Error(invalid);
    entries.set(target.id, value);
  }
  if (!entries.size || !verifyExtraction(text, fields, entries)) throw Error(invalid);
  return Object.fromEntries(entries);
}

export async function extractForm(
  scope: Scope,
  fields: FormInput[],
  text: string,
  service: AssistantStatus,
  signal: AbortSignal,
  status: (progress: string) => void,
) {
  if (!service.available || service.provider === 'deepseek-cloud' || service.provider === 'unavailable')
    throw Error('请使用本地识别，或先连接内网模型。');
  const result = await respond({
    purpose: 'form',
    mode: 'chat',
    scope,
    question: text,
    history: '',
    evidence: modelFields(fields),
    available: true,
    provider: service.provider,
    signal,
    status,
    chunk: () => {},
  });
  if (result.kind !== 'model') throw Error(invalid);
  return readModelFields(result.answer.text, text, fields);
}
