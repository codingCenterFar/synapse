import { canUseService } from '../services/network';
import type { LabOutcome } from './evolution-types';
import type { Forecast, LoopMetric, MonitorSnapshot, MonitorStep, Reading, WatchRequest } from './loop-types';
import { outcomeMetrics } from './outcome-data';
import { containsCredential } from './seat-ref';

const states = [
  'unconfigured',
  'invalid-config',
  'pending',
  'empty',
  'unavailable',
  'mismatch',
  'ready',
] as const;
export const intervals = [10, 30, 60, 300];
const pendingStates = new Set([
  'DRAFT',
  'AVAILABLE',
  'PENDING',
  'CREATED',
  'QUEUED',
  'SCHEDULING',
  'SCHEDULED',
  'READY',
  'RUNNING',
  'EXECUTING',
  'PAUSED',
  'WAITING',
  'IN_PROGRESS',
]);
const failedStates = new Set([
  'UNKNOWN',
  'FAILED',
  'ERROR',
  'ABORTED',
  'CANCELLED',
  'CANCELED',
  'STOPPED',
  'DELETED',
  'REJECTED',
  'INVALID',
  'SKIPPED',
  'TIMEOUT',
]);
function check(valid: unknown, message = '实验记录格式无效，请重新读取。'): asserts valid {
  if (!valid) throw Error(message);
}
function object(raw: unknown): asserts raw is Record<string, unknown> {
  check(raw && typeof raw === 'object' && !Array.isArray(raw));
}
function text(value: unknown, length: number) {
  check(
    typeof value === 'string' &&
      !!value &&
      value.length <= length &&
      value === value.trim() &&
      !/[\p{Cc}\p{Cf}]/u.test(value) &&
      !containsCredential(value) &&
      !/(?:https?|file|data|ftp|javascript):|(?:^|\s)\/\/|www\.|@|(?:api[ _-]?key|passwd|cookie|password|authorization|secret|token)\s*[:=：]/i.test(
        value,
      ),
  );
  return value;
}
function token(value: unknown, max = 96) {
  const key = text(value, max);
  check(/^[A-Za-z0-9][A-Za-z0-9_:.-]*$/.test(key));
  return key;
}
function state(value: unknown) {
  const key = text(value, 40);
  check(/^[A-Z][A-Z0-9_]*$/.test(key));
  return key;
}
function integer(value: unknown, minimum = 1) {
  check(typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum);
  return value;
}
function time(raw: unknown) {
  const value = integer(raw);
  check(value <= Date.now(), '实验记录时间晚于当前时间，请核对时钟。');
  return value;
}
function metric(value: unknown): LoopMetric {
  check(typeof value === 'string' && Object.hasOwn(outcomeMetrics, value), '没有此实测指标。');
  return value as LoopMetric;
}
function number(raw: unknown, kind: LoopMetric) {
  check(
    typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 && raw <= Number.MAX_SAFE_INTEGER,
    '请填写非负有限数值。',
  );
  check(outcomeMetrics[kind].unit !== '%' || raw <= 100, '百分比数值和偏差不能超过 100。');
  return raw;
}
function measure(raw: Record<string, unknown>) {
  const kind = metric(raw.metric),
    unit = outcomeMetrics[kind].unit;
  check(raw.unit === unit, '测量单位与指标不匹配。');
  return { metric: kind, unit, value: number(raw.value, kind) };
}
function step(raw: unknown): MonitorStep {
  object(raw);
  return {
    id: token(raw.id, 128),
    name: text(raw.name, 80),
    code: token(raw.code, 80),
    status: state(raw.status),
  };
}
function reading(raw: unknown): Reading {
  object(raw);
  const observedAt = time(raw.observedAt),
    updatedAt = time(raw.updatedAt);
  check(observedAt <= updatedAt, '实测时间不能晚于记录更新时间。');
  return {
    recordId: token(raw.recordId),
    updateId: token(raw.updateId),
    ...measure(raw),
    observedAt,
    updatedAt,
  };
}
function forecast(raw: unknown): Forecast {
  object(raw);
  const data = measure(raw);
  const source = text(raw.source, 80);
  check(
    /^[\p{L}\p{N}][\p{L}\p{N} ._\-/#():：、（）·]*$/u.test(source) && !source.includes('//'),
    '请填写有效的预测出处编号。',
  );
  return { ...data, tolerance: number(raw.tolerance, data.metric), forecastAt: time(raw.forecastAt), source };
}

/** Monitor responses and restored browser records cross the same boundary.
 * Rebuild only the permitted observations, never carry raw ACCS fields. */
export function validateSnapshot(raw: unknown, id: number): MonitorSnapshot {
  object(raw);
  const experimentId = integer(raw.experimentId);
  check(experimentId === id, '读取的实验 ID 不一致。');
  const code = raw.code === null ? null : token(raw.code);
  const batchId = raw.batchId === null ? null : token(raw.batchId);
  const version = raw.version === null ? null : integer(raw.version);
  const status = state(raw.status);
  const { terminal, resultState } = raw;
  check(typeof terminal === 'boolean');
  check(
    !terminal || (!pendingStates.has(status) && !failedStates.has(status)),
    '完成标记与企业实验状态冲突。',
  );
  const completedAt = raw.completedAt === null ? null : time(raw.completedAt);
  const updatedAt = raw.updatedAt === null ? null : time(raw.updatedAt);
  const stepTotal = raw.stepTotal === null ? null : integer(raw.stepTotal, 0);
  check(Array.isArray(raw.steps) && raw.steps.length <= 500 && raw.steps.length <= (stepTotal ?? 0));
  const steps = raw.steps.map(step);
  check(new Set(steps.map((s) => s.id)).size === steps.length, '步骤标识重复。');
  check(states.some((state) => state === resultState));
  if (resultState === 'ready' || resultState === 'empty') {
    check(terminal && completedAt && version && code && batchId, '结果缺少已完成的批次和版本。');
    check(
      steps.every(
        (s) => !pendingStates.has(s.status) && (!failedStates.has(s.status) || s.status === 'SKIPPED'),
      ),
      '步骤状态与已完成的实验冲突。',
    );
  }
  check(
    Array.isArray(raw.results) &&
      raw.results.length <= 256 &&
      Array.isArray(raw.forecasts) &&
      raw.forecasts.length <= 4,
  );
  const results = raw.results.map(reading);
  check(
    resultState === 'ready' ? results.length > 0 : !results.length,
    '实测记录与实验版本、批次或完成状态不一致。',
  );
  check(
    resultState !== 'pending' || (!terminal && !completedAt && pendingStates.has(status)),
    '完成状态与实验进度不一致。',
  );
  const records = new Map<string, LoopMetric>();
  const updates = new Set<string>();
  const times = new Set<string>();
  for (const item of results) {
    const key = JSON.stringify([item.recordId, item.updateId]);
    const stamp = JSON.stringify([item.recordId, item.updatedAt]);
    check(
      !times.has(stamp) &&
        !updates.has(key) &&
        (!records.has(item.recordId) || records.get(item.recordId) === item.metric),
      '实测记录编号重复或指标不一致。',
    );
    times.add(stamp);
    updates.add(key);
    records.set(item.recordId, item.metric);
  }
  const forecasts = raw.forecasts.map(forecast);
  check(new Set(forecasts.map((f) => f.metric)).size === forecasts.length, '同一指标返回了多份预测。');
  for (const f of forecasts)
    check(
      (!completedAt || f.forecastAt < completedAt) &&
        results.every((r) => r.metric !== f.metric || f.forecastAt < r.observedAt),
      '预测必须早于该指标首次实测。',
    );
  return {
    experimentId,
    code,
    version,
    batchId,
    status,
    terminal,
    completedAt,
    updatedAt,
    stepTotal,
    steps,
    resultState: resultState as MonitorSnapshot['resultState'],
    results,
    forecasts,
  };
}

export function manualForecastAllowed(
  snapshot: MonitorSnapshot,
  kind: LoopMetric,
  targetId: string,
  history: LabOutcome[],
) {
  return (
    !snapshot.terminal &&
    snapshot.completedAt === null &&
    snapshot.resultState === 'pending' &&
    !snapshot.results.length &&
    !snapshot.forecasts.some((f) => f.metric === kind) &&
    !history.some((row) => row.targetId === targetId)
  );
}
export function bindingProblem(s: MonitorSnapshot) {
  if (!s.code || !s.version) return '缺少企业实验编码或版本，无法确认绑定。';
  if (s.terminal && !s.batchId) return '已结束的实验缺少执行批次，不能绑定。';
  if (s.resultState === 'mismatch') return '企业实验与实测身份或进度冲突，请在原系统核对后重新读取。';
  return '';
}
export function validateWatch(raw: unknown): WatchRequest {
  object(raw);
  object(raw.snapshot);
  const snapshot = validateSnapshot(raw.snapshot, integer(raw.snapshot.experimentId));
  const problem = bindingProblem(snapshot);
  check(!problem, problem);
  const targetId = text(raw.targetId, 220);
  const kind = metric(raw.metric);
  check(
    new Set(snapshot.results.filter((r) => r.metric === kind).map((r) => r.recordId)).size <= 1,
    '此指标存在多条独立记录，请在企业服务中明确最终记录。',
  );
  const { interval, auto } = raw;
  check(
    typeof auto === 'boolean' && typeof interval === 'number' && intervals.includes(interval),
    '请选择有效的检查间隔。',
  );
  const request: WatchRequest = { targetId, snapshot, metric: kind, interval, auto };
  if (raw.forecast !== undefined) {
    check(
      manualForecastAllowed(snapshot, kind, targetId, []),
      '已有实测、企业预测或未能确认待测状态，不能补填事前预测。',
    );
    const prediction = forecast(raw.forecast);
    check(prediction.metric === kind, '预测与跟踪指标不一致。');
    check(
      !/(?:路线评分|模型评分|参考库存|模拟值|演示数据|无来源|^(?:未知|无|库存|示例|demo|stock|score|unknown|null)$)/i.test(
        prediction.source,
      ),
      '请提供独立的事前预测报告编号，不能使用路线评分、库存或模拟值。',
    );
    request.forecast = prediction;
  }
  if (raw.goal !== undefined) {
    object(raw.goal);
    const operator = raw.goal.operator;
    check(operator === 'gte' || operator === 'lte', '请选择明确的目标条件。');
    request.goal = { value: number(raw.goal.value, kind), operator };
  }
  return request;
}
const errors: Record<number, string> = {
  401: '企业服务身份验证失败，请检查工作台的 ACCS 配置。',
  403: '企业服务未授权读取此实验。',
  404: '未找到该实验或跟踪接口尚未启用。',
  429: '读取过于频繁，请稍后再试。',
  502: '企业服务未返回可核对的实验详情，请核对实验 ID 和网关配置。',
  503: '当前工作台未配置 ACCS 服务，请联系管理员。',
  504: '企业服务响应超时，请稍后再试。',
};
export async function fetchMonitor(id: number, signal: AbortSignal): Promise<MonitorSnapshot> {
  check(Number.isSafeInteger(id) && id > 0, '请输入正整数实验 ID。');
  if (!canUseService()) throw Error('请通过本机工作台或受信任的内网工作台查询实验。');
  signal.throwIfAborted();
  let response: Response;
  try {
    response = await fetch('/__synapse/accs/experiments/' + id + '/monitor', {
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      signal,
    });
  } catch {
    signal.throwIfAborted();
    throw Error('无法连接工作台，请检查网络后重试。');
  }
  if (!response.ok) throw Error(errors[response.status] ?? '无法读取企业实验，请稍后再试。');
  check(
    /^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? ''),
    '当前工作台未提供实验跟踪接口。',
  );
  let raw: unknown;
  try {
    raw = await response.json();
  } catch {
    signal.throwIfAborted();
    throw Error('无法读取企业实验响应。');
  }
  signal.throwIfAborted();
  return validateSnapshot(raw, id);
}
