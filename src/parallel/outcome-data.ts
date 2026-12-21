import type { LabOutcome, OutcomeTarget } from './evolution-types';
import { containsCredential } from './seat-ref';

export type OutcomeMetric = LabOutcome['metric'];
export type Observation = Pick<
  LabOutcome,
  'metric' | 'unit' | 'value' | 'threshold' | 'operator' | 'source' | 'observedAt'
>;
export const outcomeMetrics = {
  yield: { label: '收率', unit: '%', operator: 'gte' },
  purity: { label: '纯度', unit: '%', operator: 'gte' },
  duration: { label: '用时', unit: 'min', operator: 'lte' },
  cost: { label: '费用', unit: 'CNY', operator: 'lte' },
} as const satisfies Record<
  OutcomeMetric,
  { label: string; unit: LabOutcome['unit']; operator: LabOutcome['operator'] }
>;
export const maximumOutcomeSize = 32 * 1024;
export const outcomePassed = (row: Pick<LabOutcome, 'value' | 'threshold' | 'operator'>) =>
  row.operator === 'gte' ? row.value >= row.threshold : row.value <= row.threshold;
export function currentOutcome(targetId: string, metric: OutcomeMetric, history: LabOutcome[]) {
  for (let i = history.length - 1; i >= 0; i--) {
    const row = history[i];
    if (row.targetId === targetId && row.metric === metric) return row;
  }
}

const fields = ['metric', 'unit', 'value', 'threshold', 'operator', 'source', 'observedAt'];
const keys = ['projectId', 'branch', 'revision', 'resultId', 'routeId', 'candidate'] as const;
function check(valid: unknown, message: string): asserts valid {
  if (!valid) throw Error(message);
}
function object(raw: unknown): asserts raw is Record<string, unknown> {
  check(raw && typeof raw === 'object' && !Array.isArray(raw), '请使用单条实验结果对象。');
}
function structure(raw: Record<string, unknown>, required: string[], optional: string[] = []) {
  check(
    required.every((k) => Object.hasOwn(raw, k)),
    '缺少必填字段，请使用当前分支的样表。',
  );
  check(
    Object.keys(raw).every((k) => required.includes(k) || optional.includes(k)),
    '包含样表之外的字段。只接受原始观测与判据，不导入外部结论。',
  );
}
function number(n: unknown, unit: LabOutcome['unit'], label: string): asserts n is number {
  check(
    typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= Number.MAX_SAFE_INTEGER,
    label + '应为非负有限数值。',
  );
  check(unit !== '%' || n <= 100, label + '应在 0 和 100 之间。');
}
function timestamp(value: unknown, latest: number, label: string): asserts value is number {
  check(
    typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= latest,
    label + '无效或晚于记录时间。',
  );
}

/** A missing or mismatched unit is never filled in from an inferred metric. */
export function validateObservation(raw: unknown, latest = Date.now()): Observation {
  object(raw);
  const { metric, unit, value, threshold, operator, source, observedAt } = raw;
  check(typeof metric === 'string' && Object.hasOwn(outcomeMetrics, metric), '请选择有效的实测指标。');
  const kind = metric as OutcomeMetric;
  const spec = outcomeMetrics[kind];
  check(unit === spec.unit, spec.label + '的单位必须是 ' + spec.unit + '。');
  check(operator === 'gte' || operator === 'lte', '请明确选择达到下限或不超过上限。');
  number(value, spec.unit, '实测值');
  number(threshold, spec.unit, '判定阈值');
  timestamp(observedAt, latest, '观测时间');
  check(
    typeof source === 'string' &&
      source.trim() === source &&
      source.length > 0 &&
      source.length <= 100 &&
      /^[\p{L}\p{N}][\p{L}\p{N} ._\-/#():：、（）·]*$/u.test(source) &&
      !/(?:\/\/|(?:bearer|token|password|secret|api[-_ ]?key)(?:[\s:：]|$)|(?:https?|file|ftp):)/i.test(
        source,
      ) &&
      !containsCredential(source),
    '请输入原始报告或台账的编号，最多 100 字。不要填写网址、个人资料或密钥。',
  );
  return { metric: kind, unit: spec.unit, value, threshold, operator, source, observedAt };
}

/** Call in append order, passing only earlier records. Corrections may not
 * silently supersede another metric, branch or already corrected revision. */
export function validateOutcome(raw: unknown, options: OutcomeTarget[], history: LabOutcome[]): LabOutcome {
  object(raw);
  structure(raw, ['id', 'targetId', 'at', 'origin', ...fields], ['replaces']);
  const { id, targetId, at, origin, replaces } = raw;
  check(
    typeof id === 'string' &&
      /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(id) &&
      !containsCredential(id) &&
      !history.some((row) => row.id === id),
    '结果编号无效或已记录。',
  );
  check(
    typeof targetId === 'string' && !!targetId && options.some((option) => option.id === targetId),
    '研究目标或路线版本已失效，请重新选择。',
  );
  timestamp(at, Date.now(), '记录时间');
  check(origin === 'manual' || origin === 'json' || origin === 'accs', '结果来源不明确。');
  const data = validateObservation(raw, at);
  const previous = currentOutcome(targetId, data.metric, history);
  check(replaces === previous?.id, '此指标的记录已变化，请核对最新结果再更正。');
  if (previous) {
    check(at >= previous.at, '更正时间不能早于原记录。');
    check(
      previous.value !== data.value ||
        previous.threshold !== data.threshold ||
        previous.operator !== data.operator ||
        previous.source !== data.source ||
        previous.observedAt !== data.observedAt,
      '当前记录与上次完全一致，无需重复回填。',
    );
  }
  return { id, targetId, at, origin, ...data, ...(previous ? { replaces: previous.id } : {}) };
}

function binding(target: OutcomeTarget) {
  const { id: targetId, projectId, branch, revision, resultId, routeId, candidate } = target;
  return { version: 1, targetId, projectId, branch, revision, resultId, routeId, candidate };
}
export function outcomeTemplate(target: OutcomeTarget, metric: OutcomeMetric = 'yield') {
  const { unit, operator } = outcomeMetrics[metric];
  return {
    ...binding(target),
    metric,
    unit,
    value: null,
    threshold: null,
    operator,
    source: '',
    observedAt: null,
  };
}
function observedTime(raw: unknown) {
  check(
    typeof raw === 'string' &&
      /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(
        raw,
      ),
    'observedAt 需使用带时区的 ISO 日期时间。',
  );
  const day = raw.slice(0, 10),
    utc = Date.parse(day + 'T00:00:00Z');
  check(Number.isFinite(utc) && new Date(utc).toISOString().slice(0, 10) === day, '观测日期不存在。');
  return Date.parse(raw);
}
export function parseOutcomeJson(text: string, target: OutcomeTarget): Observation {
  check(new TextEncoder().encode(text).length <= maximumOutcomeSize, '单条记录不能超过 32 KB。');
  const clean = text.replace(/^\uFEFF/, '');
  let raw: unknown;
  try {
    raw = JSON.parse(clean);
  } catch {
    throw Error('无法解析 JSON，请检查文件格式。');
  }
  object(raw);
  structure(raw, ['version', 'targetId', ...keys, ...fields]);
  // A valid template is a flat object. JSON.parse alone would silently keep
  // the final value of a repeated key, including escaped spelling variants.
  const members = Array.from(clean.matchAll(/"(?:[^"\\]|\\.)*"(\s*:)?/g)).filter((t) => !!t[1]);
  check(members.length === Object.keys(raw).length, '检测到重复字段或嵌套对象，请重新核对原件。');
  check(raw.version === 1, '不支持此样表版本。');
  check(
    raw.targetId === target.id && keys.every((k) => raw[k] === target[k]),
    '文件与当前研究、分支、路线版本或候选不匹配，请核对样表。',
  );
  return validateObservation({ ...raw, observedAt: observedTime(raw.observedAt) });
}
