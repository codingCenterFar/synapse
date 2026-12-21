import type { Forecast, LoopWatch, MonitorSnapshot, Reading, LoopMetric, WatchRequest } from './loop-types';
import { outcomeMetrics } from './outcome-data';
import { shortId } from './evolution-evidence';

const round = (v: number) => Number(v.toPrecision(12));
export const signed = (v: number) => (v > 0 ? '+' : '') + round(v);
export const isPercent = (m: LoopMetric) => outcomeMetrics[m].unit === '%';
export function comparisonOf(w: Pick<LoopWatch, 'binding' | 'reading' | 'locked'>) {
  const { goal, metric } = w.binding,
    actual = w.reading;
  const expected = w.locked;
  const valid =
    expected && actual && expected.forecastAt < actual.observedAt && expected.unit === actual.unit;
  const delta = valid ? round(actual.value - expected.value) : undefined;
  const outside = delta !== undefined ? Math.abs(delta) > expected!.tolerance : undefined;
  const missed =
    goal && actual
      ? goal.operator === 'gte'
        ? actual.value < goal.value
        : actual.value > goal.value
      : undefined;
  const deviation = outside === true || missed === true;
  const unit = isPercent(metric) ? ' 个百分点' : ' ' + outcomeMetrics[metric].unit;
  const rows = [
    delta !== undefined
      ? '相对预测 ' + signed(delta) + unit + (outside ? '，超出容差' : '，在容差内')
      : expected && actual
        ? '预测时间未早于观测，不能对比'
        : '',
    missed === undefined ? '' : missed ? '未达到目标' : '达到目标',
  ];
  return {
    delta,
    outside,
    missed,
    deviation,
    description:
      rows.filter(Boolean).join('。') ||
      (actual ? '只记录实测，暂无有效的事前预测或判定目标。' : '等待已确认的实测记录。'),
  };
}
export function sameExperiment(w: LoopWatch, s: MonitorSnapshot) {
  const origin = w.binding.snapshot;
  if (origin.experimentId !== s.experimentId || origin.version !== s.version || origin.code !== s.code)
    return '实验编码或版本与绑定不一致，已暂停。请核对后重新绑定。';
  if (w.batch && s.batchId !== w.batch) return '执行批次已改变，已暂停跟踪原批次。请另行绑定。';
  if (w.latest.updatedAt && (!s.updatedAt || s.updatedAt < w.latest.updatedAt))
    return '收到过期的实验状态，暂不采用。';
  if (w.latest.terminal && !s.terminal) return '已完成实验退回非完成状态，请核对原始记录。';
}
export function event(w: LoopWatch, phase: LoopWatch['phase'], message: string): LoopWatch {
  return { ...w, phase, events: [...w.events, { at: Date.now(), phase, message }].slice(-60) };
}
export function readingKey(s: MonitorSnapshot, r: Reading) {
  return (
    'accs-' +
    shortId(JSON.stringify([s.experimentId, s.code, s.version, s.batchId, r.metric, r.recordId, r.updateId]))
  );
}
function forecastDiffers(a: Forecast, b: Forecast) {
  return (
    a.metric !== b.metric ||
    a.value !== b.value ||
    a.unit !== b.unit ||
    a.tolerance !== b.tolerance ||
    a.source !== b.source ||
    a.forecastAt !== b.forecastAt
  );
}
export function bindWatch(binding: WatchRequest, parent?: string): LoopWatch {
  const s = binding.snapshot;
  const locked = s.forecasts.find((f) => f.metric === binding.metric) ?? binding.forecast;
  return event(
    {
      id: crypto.randomUUID(),
      parent,
      binding,
      latest: s,
      batch: s.batchId,
      locked,
      mode: 'Auto',
      team: [],
      phase: 'watching',
      paused: false,
      auto: binding.auto,
      checkedAt: Date.now(),
      events: [],
    },
    'watching',
    '已关联 ACCS #' + s.experimentId + ' · V' + s.version + ' · ' + s.status,
  );
}
export function acceptMonitor(current: LoopWatch, s: MonitorSnapshot) {
  const issue = sameExperiment(current, s);
  if (issue) throw Error(issue);
  const metric = current.binding.metric;
  const predicted = s.forecasts.find((f) => f.metric === metric);
  if (current.locked && predicted && forecastDiffers(current.locked, predicted))
    throw Error('企业预测与已锁定的事前记录不同，需人工核对。');
  const locked = current.locked ?? predicted;
  const before = current.reading;
  let w = {
    ...current,
    batch: current.batch ?? s.batchId,
    latest: s,
    locked,
    checkedAt: Date.now(),
    problem: undefined,
  } as LoopWatch;
  if (current.latest.status !== s.status || current.batch !== s.batchId)
    w = event(w, w.phase, '状态更新 · ' + s.status + ' · 批次 ' + (s.batchId ?? '待分配'));
  if (s.resultState === 'mismatch') throw Error('企业读数身份或版本不符，拒绝并入本轮。');
  if (!s.terminal || s.resultState !== 'ready' || !s.completedAt || !s.batchId) {
    if (before) throw Error('此前的实测目前无法核实，已暂停采用相关方案。');
    return w;
  }
  const rows = s.results.filter((r) => r.metric === metric);
  if (!rows.length) {
    if (before) throw Error('此前的跟踪指标已不可用，请检查原始数据。');
    return w;
  }
  if (new Set(rows.map((v) => v.recordId)).size !== 1)
    throw Error('同一指标有多条独立记录，请在网关明确最终记录。');
  const [fresh, next] = rows.slice().sort((a, b) => b.updatedAt - a.updatedAt);
  if (next && fresh.updatedAt === next.updatedAt) throw Error('同时存在多个最新修订，无法唯一确认。');
  const earliestObservedAt = Math.min(
    current.earliestObservedAt ?? Infinity,
    ...rows.map((r) => r.observedAt),
    before?.observedAt ?? Infinity,
  );
  if (locked && locked.forecastAt >= earliestObservedAt)
    throw Error('预测时间不早于实测，不能作为事前预测。');
  w.earliestObservedAt = earliestObservedAt;
  if (before) {
    if (fresh.recordId !== before.recordId) throw Error('实测记录编号发生改变，需核对复测与更正的区别。');
    if (fresh.updateId === before.updateId) {
      if (
        fresh.updatedAt !== before.updatedAt ||
        fresh.observedAt !== before.observedAt ||
        fresh.value !== before.value ||
        fresh.unit !== before.unit
      )
        throw Error('相同修订号返回了不同内容，已暂停。');
      if (!predicted || current.locked) return w;
    } else if (fresh.updatedAt <= before.updatedAt)
      throw Error('实测修订早于当前记录或时间相同，已拒绝覆盖。');
  }
  w = {
    ...w,
    earliestObservedAt,
    reading: fresh,
    team: [],
    decision: undefined,
    summary: undefined,
    progress: undefined,
    plan: undefined,
    syncProblem: undefined,
    reason: undefined,
  };
  const c = comparisonOf(w);
  const phase = c.deviation
    ? 'deviation'
    : c.delta !== undefined || c.missed !== undefined
      ? 'aligned'
      : 'received';
  return event(
    w,
    phase,
    (before ? '更正 · 上版方案失效。' : '收到实测 · ') +
      outcomeMetrics[metric].label +
      ' ' +
      fresh.value +
      ' ' +
      fresh.unit +
      '。' +
      c.description,
  );
}
export const stateLabel: Record<LoopWatch['phase'], string> = {
  watching: '跟踪进度',
  received: '已收实测',
  deviation: '需复盘',
  reviewing: '联合复盘',
  planning: '生成下一轮',
  draft: '草稿待审',
  aligned: '核对完成',
  blocked: '等待处理',
};
export const resultLabel: Record<MonitorSnapshot['resultState'], string> = {
  unconfigured: '仅进度 · 未配置结果接口',
  'invalid-config': '请检查结果路径或字段映射',
  pending: '等待实验完成',
  empty: '已完成，尚无实测',
  unavailable: '实测暂不可读',
  mismatch: '身份或版本不符',
  ready: '实测已就绪',
};
