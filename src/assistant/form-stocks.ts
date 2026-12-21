import {
  assessMaterial,
  collectMaterialDemands,
  normalizeMaterialUnit,
  type ManualStockEntry,
} from '../workflow/materials';
import type { WorkflowDocument } from '../workflow/types';
import type { FormInput } from './form-types';

type Stocks = Record<string, ManualStockEntry>;
type StockField = {
  input: FormInput & { path: string };
  kind: 'available' | 'note';
  expectedUnit: string;
};

// Only compare aliases loosely. Never fold a material ID or the case of a unit.
const aliasKey = (s: string) => s.normalize('NFKC').replace(/\s/g, '').toLowerCase();
const hidden = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const withCode = (name: string, code: string) => `${name}（${code}）`;

function fieldsFor(doc: WorkflowDocument, stocks: Stocks): StockField[] {
  const demands = collectMaterialDemands(doc);
  const owners = new Map<string, string | null>();
  // Include incomplete rows in collision checks. Their names must not resolve
  // to a different, editable row simply because they cannot yet be checked.
  for (const demand of demands) {
    const qualified = demand.names.map((name) => withCode(name, demand.code));
    for (const name of [demand.code, ...demand.names, ...qualified]) {
      const key = aliasKey(name);
      if (!key) continue;
      if (!owners.has(key)) owners.set(key, demand.id);
      else if (owners.get(key) !== demand.id) owners.set(key, null);
    }
  }

  const fields: StockField[] = [];
  for (const demand of demands) {
    const { id, name, code, names } = demand;
    if (!code || names.length !== 1 || hidden.test(name) || hidden.test(code)) continue;
    const byName = owners.get(aliasKey(name)) === id;
    const byCode = owners.get(aliasKey(code)) === id;
    if (!byName && !byCode) continue;

    const qualified = withCode(name, code);
    const byQualified = owners.get(aliasKey(qualified)) === id;
    const title = byName ? name : byQualified ? qualified : code;
    const identifiers = new Set([title]);
    if (byCode) identifiers.add(code);
    if (byQualified) identifiers.add(qualified);
    const previous = stocks[id];
    // Validate the demand independently of a possibly incorrect old stock unit.
    const check = assessMaterial(demand);
    const expectedUnit =
      check.status === 'pending' && check.unit.length <= 30 && !hidden.test(check.unit) ? check.unit : '';

    function append(kind: StockField['kind'], suffixes: string[], value: string, hint: string) {
      const label = title + suffixes[0];
      const aliases = new Set(
        [...identifiers].flatMap((prefix) => suffixes.map((suffix) => prefix + suffix)),
      );
      aliases.delete(label);
      fields.push({
        kind,
        expectedUnit,
        input: { id: `stock:${kind}:${id}`, path: id, label, aliases: [...aliases], value, hint },
      });
    }

    if (expectedUnit) {
      // Do not relabel a mismatched amount, infer missing units or copy demand quantities.
      const value = previous?.available.trim() ? `${previous.available} ${previous.unit}`.trim() : '';
      append('available', ['可用量', '库存', '现有量'], value, `请填写手动核对的数量和单位 ${expectedUnit}`);
    }
    append(
      'note',
      ['核对备注', '核对来源说明', '库存备注'],
      previous?.sourceNote ?? '',
      '核对来源，最多 200 字',
    );
  }
  return fields;
}

export function stockInputs(doc: WorkflowDocument, stocks: Stocks): FormInput[] {
  return fieldsFor(doc, stocks).map(({ input }) => input);
}

function quantity(value: string, unit: string) {
  const number = /^(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?/i.exec(value)?.[0];
  const amount = Number(number);
  if (
    !number ||
    !Number.isFinite(amount) ||
    amount > Number.MAX_SAFE_INTEGER ||
    (amount === 0 && /[1-9]/.test(number.split(/e/i)[0]))
  ) {
    throw new Error('可用量须为有效的非负数，并注明单位。');
  }
  const provided = value.slice(number.length).trim();
  if (!provided) throw new Error(`可用量缺少单位，请明确填写 ${unit}。`);
  if (normalizeMaterialUnit(provided) !== unit) {
    throw new Error(`可用量单位必须为 ${unit}，请核对后填写，不自动换算。`);
  }
  return { available: number, unit };
}

/** Values are explicit edits keyed by FormInput.id. The caller timestamps the committed edits. */
export function prepareStocks(doc: WorkflowDocument, stocks: Stocks, values: Record<string, string>): Stocks {
  if (
    !values ||
    typeof values !== 'object' ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(values))
  ) {
    throw new Error('物料核对字段格式无效，请重新填写。');
  }
  const fields = new Map(fieldsFor(doc, stocks).map((field) => [field.input.id, field]));
  const next = { ...stocks };
  for (const [fieldId, raw] of Object.entries(values)) {
    const field = fields.get(fieldId);
    if (!field) {
      throw new Error('无法唯一定位可写的物料字段，请核对当前草稿的物料编码、名称、用量和单位。');
    }
    if (typeof raw !== 'string' || hidden.test(raw) || !raw.trim()) {
      throw new Error('请填写明确的可用量及单位或单行核对备注，不能留空。');
    }
    const { input, kind, expectedUnit } = field;
    const value = raw.trim();
    const row = next[input.path] ?? {
      available: '',
      unit: expectedUnit,
      source: 'manual',
      sourceNote: '',
      updatedAt: '',
    };
    if (kind === 'available') {
      next[input.path] = { ...row, ...quantity(value, expectedUnit) };
    } else {
      if (value.length > 200) throw new Error('核对备注不能超过 200 字。');
      next[input.path] = { ...row, sourceNote: value };
    }
  }
  return next;
}
