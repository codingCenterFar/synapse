import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Database,
  FlaskConical,
  GitBranch,
  Link2,
  LoaderCircle,
  LockKeyhole,
  Orbit,
  Radio,
  RefreshCw,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { Modal } from '../components/ui/Modal';
import { getPage, type Summary } from '../enterprise/experiments';
import type { LoopMetric, MonitorSnapshot, WatchDialogProps, WatchRequest } from './loop-types';
import { currentOutcome, outcomeMetrics } from './outcome-data';
import {
  bindingProblem,
  fetchMonitor,
  intervals,
  manualForecastAllowed,
  validateWatch,
} from './watch-binding';
import './watch-dialog.css';

type Form = {
  metric: LoopMetric;
  manual: boolean;
  expected: string;
  tolerance: string;
  source: string;
  compare: boolean;
  threshold: string;
  operator: 'gte' | 'lte';
};
function blank(metric: LoopMetric = 'yield'): Form {
  return {
    metric,
    manual: false,
    expected: '',
    tolerance: '',
    source: '',
    compare: false,
    threshold: '',
    operator: outcomeMetrics[metric].operator,
  };
}
const metrics = Object.keys(outcomeMetrics) as LoopMetric[];
const statuses: Record<string, string> = {
  DRAFT: '草稿',
  AVAILABLE: '可用',
  CREATED: '已创建',
  QUEUED: '已排队',
  PENDING: '待执行',
  SCHEDULING: '调度中',
  RUNNING: '运行中',
  EXECUTING: '执行中',
  PAUSED: '已暂停',
  FAILED: '执行失败',
  CANCELLED: '已取消',
  COMPLETED: '已完成',
  UNKNOWN: '未知',
};
const availability: Record<MonitorSnapshot['resultState'], string> = {
  pending: '等待企业确认完成，尚未查询实测。',
  unconfigured: '未接入实测服务，当前只能跟踪状态。',
  'invalid-config': '实测服务配置有误，请联系管理员。当前只读状态。',
  unavailable: '暂时无法读取实测，仍可跟踪状态。',
  mismatch: '结果与实验身份或版本不符，暂不用于判断。',
  empty: '企业尚未提供可核对的实测记录。',
  ready: '已读取企业实测记录。',
};
const failure = (error: unknown) => (error instanceof Error ? error.message : '查询失败，请稍后重试。');
const date = (at: number) => new Date(at).toLocaleString('zh-CN', { hour12: false });
function numberField(text: string) {
  return /^(?:\d+(?:\.\d+)?|\.\d+)$/.test(text.trim()) ? Number(text) : NaN;
}
function identity(s: MonitorSnapshot) {
  return JSON.stringify([s.experimentId, s.code, s.version, s.batchId]);
}
function revision(s: MonitorSnapshot) {
  // Step animation and refresh timestamps alone do not change a decision.
  return JSON.stringify([
    identity(s),
    s.status,
    s.terminal,
    s.completedAt,
    s.resultState,
    s.results,
    s.forecasts,
  ]);
}
function draftWatch(
  targetId: string,
  snapshot: MonitorSnapshot,
  d: Form,
  interval: number,
  auto: boolean,
  canPredict: boolean,
) {
  const unit = outcomeMetrics[d.metric].unit;
  if (d.manual) {
    if (!canPredict) throw Error('当前已有实测或状态发生变化，请取消人工预测。');
    if (!d.expected.trim() || !d.tolerance.trim() || !d.source.trim())
      throw Error('请补全事前预测值、允许偏差和出处。');
  }
  if (d.compare && !d.threshold.trim()) throw Error('请填写目标阈值。');
  return validateWatch({
    targetId,
    snapshot,
    metric: d.metric,
    interval,
    auto,
    ...(d.manual
      ? {
          forecast: {
            metric: d.metric,
            unit,
            value: numberField(d.expected),
            tolerance: numberField(d.tolerance),
            forecastAt: Date.now(),
            source: d.source.trim(),
          },
        }
      : {}),
    ...(d.compare ? { goal: { value: numberField(d.threshold), operator: d.operator } } : {}),
  });
}

function Preview({ snapshot: s, metric }: { snapshot: MonitorSnapshot; metric: LoopMetric }) {
  const items = s.results.filter((r) => r.metric === metric).sort((a, b) => b.updatedAt - a.updatedAt);
  const unit = outcomeMetrics[metric].unit;
  return (
    <section className="wd-preview" aria-label="企业实验预览">
      <div className="wd-line">
        <strong>
          <FlaskConical size={16} />
          {s.code ?? '缺少实验编码'}
        </strong>
        <span>{statuses[s.status] ?? s.status}</span>
      </div>
      <dl>
        <div>
          <dt>实验 ID</dt>
          <dd>{s.experimentId}</dd>
        </div>
        <div>
          <dt>版本</dt>
          <dd>{s.version ? 'V' + s.version : '未知'}</dd>
        </div>
        <div>
          <dt>执行批次</dt>
          <dd>{s.batchId ?? (s.terminal ? '缺失' : '待分配')}</dd>
        </div>
        <div>
          <dt>步骤状态</dt>
          <dd>{s.stepTotal === null ? '未读取' : s.stepTotal + ' 条'}</dd>
        </div>
      </dl>
      <p data-state={s.resultState}>
        <Radio size={14} />
        {availability[s.resultState]}
        {s.resultState === 'ready' && !items.length ? ' 当前指标还没有实测。' : ''}
      </p>
      {items.length > 0 && (
        <details>
          <summary>
            {outcomeMetrics[metric].label}实测 · {items.length} 条，含历史更新
          </summary>
          <ol>
            {items.map((r) => (
              <li key={r.recordId + ' / ' + r.updateId}>
                <strong>
                  {r.value} {unit}
                </strong>{' '}
                · {date(r.observedAt)}
                <p>
                  {r.recordId} / {r.updateId}
                </p>
              </li>
            ))}
          </ol>
        </details>
      )}
    </section>
  );
}

export function WatchDialog({ open, ...props }: WatchDialogProps) {
  return open ? <BindingDialog {...props} /> : null;
}

function BindingDialog({
  options,
  history = [],
  initial,
  initialExperiment,
  onClose,
  onSave,
  station,
}: Omit<WatchDialogProps, 'open'>) {
  const [targetId, setTarget] = useState(() => initial || options[0]?.id || '');
  const target = options.find((o) => o.id === targetId);
  const [query, setQuery] = useState(initialExperiment ? String(initialExperiment) : '');
  const [page, setPage] = useState(1);
  const [library, setLibrary] = useState<{ list: Summary[]; total: number }>();
  const [listError, setListError] = useState('');
  const [readingList, setReadingList] = useState(false);
  const [reading, setReading] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const [snapshot, setSnapshot] = useState<MonitorSnapshot>();
  const [draft, setDraft] = useState(() => blank());
  const [interval, setIntervalSeconds] = useState(30);
  const [auto, setAuto] = useState(true);
  const [ack, setAck] = useState('');
  const [showList, openList] = useState(() => !window.matchMedia('(max-width:700px)').matches);
  const listQuery = useRef<AbortController>();
  const previewQuery = useRef<AbortController>();
  const latest = useRef({ history, options });
  latest.current = { history, options };
  const busy = reading || checking;
  const prior = currentOutcome(targetId, draft.metric, history);
  const spec = outcomeMetrics[draft.metric];
  const external = snapshot?.forecasts.find((f) => f.metric === draft.metric);
  const hasHistory = history.some((r) => r.targetId === targetId);
  const canPredict = !!snapshot && manualForecastAllowed(snapshot, draft.metric, targetId, history);
  const blocked = snapshot ? bindingProblem(snapshot) : '';
  const spinner = <LoaderCircle size={15} className="wd-spin" />;
  let issue = blocked;
  if (target && snapshot && !issue) {
    try {
      draftWatch(targetId, snapshot, draft, interval, auto, canPredict);
    } catch (e) {
      issue = failure(e);
    }
  }
  const stamp =
    target && snapshot && !issue
      ? JSON.stringify([target.id, revision(snapshot), draft, auto, interval, prior?.id, hasHistory])
      : '';
  const authorized = !!stamp && stamp === ack;

  function change(patch: Partial<Form>) {
    setDraft({ ...draft, ...patch });
    setAck('');
    setError('');
  }
  function clearPreview() {
    previewQuery.current?.abort();
    setReading(false);
    setSnapshot(undefined);
    setAck('');
    setError('');
    setDraft(blank(draft.metric));
  }
  function close() {
    listQuery.current?.abort();
    previewQuery.current?.abort();
    onClose();
  }
  async function load(n: number) {
    listQuery.current?.abort();
    const ctrl = new AbortController();
    listQuery.current = ctrl;
    setReadingList(true);
    setListError('');
    setPage(n);
    setLibrary(undefined);
    try {
      const data = await getPage(n, ctrl.signal);
      if (!ctrl.signal.aborted) setLibrary(data);
    } catch {
      if (!ctrl.signal.aborted) setListError('未能加载企业列表。可按实验 ID 查询，或检查 ACCS 网关。');
    } finally {
      if (!ctrl.signal.aborted) setReadingList(false);
    }
  }
  async function search(input: string, selection?: Summary) {
    if (checking) return;
    clearPreview();
    const key = input.trim();
    if (!/^[1-9]\d{0,15}$/.test(key) || !Number.isSafeInteger(Number(key))) {
      setError('请输入有效的正整数实验 ID。');
      return;
    }
    setQuery(key);
    setReading(true);
    const ctrl = new AbortController();
    previewQuery.current = ctrl;
    try {
      const result = await fetchMonitor(Number(key), ctrl.signal);
      if (ctrl.signal.aborted) return;
      if (selection && result.code && selection.code !== result.code)
        throw Error('列表与详情的编码不一致，请刷新列表后重新选择。');
      setSnapshot(result);
      if (window.matchMedia('(max-width:700px)').matches) openList(false);
    } catch (e) {
      if (!ctrl.signal.aborted) setError(failure(e));
    } finally {
      if (!ctrl.signal.aborted) setReading(false);
    }
  }
  useEffect(() => {
    if (options.length) {
      void load(1);
      if (initialExperiment) void search(String(initialExperiment));
    }
    return () => {
      listQuery.current?.abort();
      previewQuery.current?.abort();
    };
  }, []);

  async function save() {
    if (!authorized || !target || !snapshot || busy) return;
    setChecking(true);
    setError('');
    const ctrl = new AbortController();
    previewQuery.current = ctrl;
    try {
      // Read again at confirmation. The chosen batch may have finished or
      // been replaced while the researcher was reviewing the proposal.
      const fresh = await fetchMonitor(snapshot.experimentId, ctrl.signal);
      if (ctrl.signal.aborted) return;
      if (snapshot.updatedAt !== null && (fresh.updatedAt === null || fresh.updatedAt < snapshot.updatedAt))
        throw Error('确认时收到更早或缺少时间的实验状态，请重新读取。');
      if (revision(fresh) !== revision(snapshot)) {
        setSnapshot(fresh);
        if (identity(fresh) !== identity(snapshot)) setDraft(blank(draft.metric));
        else if (!manualForecastAllowed(fresh, draft.metric, targetId, latest.current.history))
          setDraft({ ...draft, manual: false, expected: '', tolerance: '', source: '' });
        throw Error('实验、执行批次或测量记录已有变化。预览已更新，请重新核对。');
      }
      const recent = currentOutcome(targetId, draft.metric, latest.current.history);
      if (!latest.current.options.some((t) => t.id === targetId) || recent?.id !== prior?.id)
        throw Error('本机研究记录已变化，请重新核对。');
      const permitted = manualForecastAllowed(fresh, draft.metric, targetId, latest.current.history);
      await onSave(draftWatch(targetId, fresh, draft, interval, auto, permitted));
      close();
    } catch (e) {
      if (!ctrl.signal.aborted) {
        setError(failure(e));
        setAck('');
      }
    } finally {
      if (!ctrl.signal.aborted) setChecking(false);
    }
  }
  return (
    <Modal
      open
      title="绑定 ACCS 实验"
      onClose={close}
      className="ps-dialog wd-dialog"
      description="将一个企业执行批次与本机的路线候选关联。确认前仅读取预览。"
    >
      {!options.length ? (
        <div className="wd-empty">
          <GitBranch size={30} />
          <strong>暂无可关联的本机候选</strong>
          <p>请选择有实际推理结果和明确版本的研究分支。</p>
          <button className="ps-button" type="button" onClick={close}>
            关闭
          </button>
        </div>
      ) : (
        <>
          <div className="wd-scroll">
            <section className="wd-target">
              <label htmlFor="wd-target">
                <GitBranch size={16} />
                研究分支
              </label>
              <select
                id="wd-target"
                aria-label="研究分支"
                value={targetId}
                disabled={checking}
                onChange={(e) => {
                  setTarget(e.target.value);
                  setDraft(blank(draft.metric));
                  setAck('');
                  setError('');
                }}
              >
                {!target && (
                  <option disabled value={targetId}>
                    请重新选择研究分支
                  </option>
                )}
                {options.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.branch +
                      ' · R' +
                      t.revision +
                      ' · 候选 ' +
                      t.candidate +
                      ' · ' +
                      t.routeId +
                      ' · ' +
                      t.projectId}
                  </option>
                ))}
              </select>
              {target && (
                <details>
                  <summary>关联编号</summary>
                  <p>
                    研究号 {target.projectId} · 推理结果 {target.resultId} · 路线 {target.routeId}
                  </p>
                </details>
              )}
            </section>
            <div className="wd-layout">
              <div className="wd-browser">
                <div className="wd-line">
                  <strong>
                    <Database size={16} />
                    企业实验库
                  </strong>
                  <button
                    type="button"
                    className="wd-link"
                    aria-label="刷新实验列表"
                    disabled={readingList || checking}
                    onClick={() => load(page)}
                  >
                    <RefreshCw size={14} />
                    刷新
                  </button>
                </div>
                <div className="wd-search">
                  <input
                    type="text"
                    inputMode="numeric"
                    aria-label="实验 ID"
                    placeholder="输入实验 ID"
                    autoComplete="off"
                    disabled={checking}
                    value={query}
                    onChange={(e) => {
                      clearPreview();
                      setQuery(e.target.value);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        void search(query);
                      }
                    }}
                  />
                  <button
                    className="ps-button"
                    type="button"
                    disabled={busy || !query.trim()}
                    onClick={() => search(query)}
                  >
                    {reading ? spinner : <Search size={14} />}读取实验
                  </button>
                </div>
                <details
                  className="wd-directory"
                  open={showList}
                  onToggle={(e) => openList(e.currentTarget.open)}
                >
                  <summary>{library ? '企业列表 · 共 ' + library.total + ' 项' : '浏览企业列表'}</summary>
                  {readingList ? (
                    <p>{spinner} 正在读取…</p>
                  ) : listError ? (
                    <p>{listError}</p>
                  ) : library?.list.length ? (
                    <div className="wd-list">
                      {library.list.map((item) => (
                        <button
                          type="button"
                          key={item.id}
                          aria-label={'选择实验 ' + item.id}
                          aria-pressed={snapshot?.experimentId === item.id}
                          disabled={checking}
                          title={item.name + ' · ' + item.code}
                          onClick={() => search(String(item.id), item)}
                        >
                          <span>
                            <strong>{item.name}</strong>
                            <small>
                              #{item.id} · {item.code}
                            </small>
                          </span>
                          {snapshot?.experimentId === item.id ? (
                            <CircleCheck size={16} />
                          ) : (
                            <ArrowRight size={14} />
                          )}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p>本页暂无企业实验。可直接输入实验 ID。</p>
                  )}
                  <div className="wd-pager">
                    <button
                      aria-label="上一页"
                      type="button"
                      disabled={checking || readingList || page <= 1}
                      onClick={() => load(page - 1)}
                    >
                      <ChevronLeft size={15} />
                    </button>
                    <span>第 {page} 页</span>
                    <button
                      aria-label="下一页"
                      type="button"
                      disabled={checking || readingList || !library || library.total <= page * 10}
                      onClick={() => load(page + 1)}
                    >
                      <ChevronRight size={15} />
                    </button>
                  </div>
                </details>
              </div>
              <section className="wd-details" aria-label="跟踪设置">
                {!snapshot ? (
                  <div className="wd-empty">
                    {reading ? (
                      <LoaderCircle className="wd-spin" size={35} />
                    ) : error ? (
                      <CircleAlert size={30} />
                    ) : (
                      <Orbit size={36} />
                    )}
                    <strong>{reading ? '读取执行批次…' : error ? '暂时无法读取' : '等待选择企业实验'}</strong>
                    <p>
                      {error
                        ? '请检查实验 ID、工作台配置与账号权限。'
                        : '从企业列表选择一项或输入 ID，核对编码、版本与批次后再建立关联。'}
                    </p>
                  </div>
                ) : (
                  <>
                    <Preview snapshot={snapshot} metric={draft.metric} />
                    {!snapshot.batchId && !snapshot.terminal && (
                      <p className="wd-warn">当前批次待分配。绑定后将锁定首次返回的非空执行批次。</p>
                    )}
                    {!blocked && (
                      <>
                        <div className="wd-row">
                          <label>
                            跟踪指标
                            <select
                              aria-label="跟踪指标"
                              disabled={checking}
                              value={draft.metric}
                              onChange={(e) => change(blank(e.target.value as LoopMetric))}
                            >
                              {metrics.map((m) => (
                                <option key={m} value={m}>
                                  {outcomeMetrics[m].label + ' · ' + outcomeMetrics[m].unit}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label>
                            检查间隔
                            <select
                              aria-label="检查间隔"
                              disabled={checking}
                              value={interval}
                              onChange={(e) => {
                                setIntervalSeconds(Number(e.target.value));
                                setAck('');
                              }}
                            >
                              {intervals.map((seconds) => (
                                <option key={seconds} value={seconds}>
                                  {seconds < 60 ? seconds + ' 秒' : seconds / 60 + ' 分钟'}
                                </option>
                              ))}
                            </select>
                          </label>
                        </div>
                        {external ? (
                          <section className="wd-reference">
                            <div className="wd-line">
                              <strong>企业事前预测</strong>
                              <b>
                                {external.value} {spec.unit} ± {external.tolerance}{' '}
                                {spec.unit === '%' ? '个百分点' : spec.unit}
                              </b>
                            </div>
                            <p>
                              {external.source} · {date(external.forecastAt)}
                            </p>
                          </section>
                        ) : (
                          <section className="wd-reference">
                            <label className="wd-check">
                              <input
                                type="checkbox"
                                aria-label="登记事前预测"
                                disabled={checking || (!canPredict && !draft.manual)}
                                checked={draft.manual}
                                onChange={(e) => change({ manual: e.target.checked })}
                              />
                              登记事前预测
                            </label>
                            {draft.manual ? (
                              <div className="wd-reference-input">
                                <div className="wd-row">
                                  <label>
                                    预测值 · {spec.unit}
                                    <input
                                      aria-label="预测值"
                                      type="text"
                                      inputMode="decimal"
                                      placeholder="独立预测"
                                      disabled={checking}
                                      value={draft.expected}
                                      onChange={(e) => change({ expected: e.target.value })}
                                    />
                                  </label>
                                  <label>
                                    允许偏差 · {spec.unit === '%' ? '百分点' : spec.unit}
                                    <input
                                      aria-label="允许偏差"
                                      type="text"
                                      inputMode="decimal"
                                      placeholder="绝对偏差"
                                      disabled={checking}
                                      value={draft.tolerance}
                                      onChange={(e) => change({ tolerance: e.target.value })}
                                    />
                                  </label>
                                </div>
                                <label>
                                  预测出处
                                  <input
                                    aria-label="预测出处"
                                    type="text"
                                    maxLength={80}
                                    autoComplete="off"
                                    placeholder="独立预测报告编号"
                                    disabled={checking}
                                    value={draft.source}
                                    onChange={(e) => change({ source: e.target.value })}
                                  />
                                </label>
                                <p>
                                  确认时登记预测。只有登记时间早于实际观测才能比较。不得使用路线评分、库存或模拟值。
                                </p>
                              </div>
                            ) : (
                              <p>
                                {canPredict
                                  ? '仅登记有出处的独立预测。留空时等待同指标的企业预测。'
                                  : hasHistory || snapshot.terminal || snapshot.results.length
                                    ? '已有实测或实验已完成，不能补填预测。'
                                    : '暂无法确认待测状态，不能登记事前预测。'}
                              </p>
                            )}
                          </section>
                        )}
                        <section className="wd-reference">
                          <div className="wd-line">
                            <label className="wd-check">
                              <input
                                type="checkbox"
                                aria-label="设置目标阈值"
                                disabled={checking}
                                checked={draft.compare}
                                onChange={(e) => change({ compare: e.target.checked })}
                              />
                              设置目标阈值
                            </label>
                            {prior && (
                              <button
                                type="button"
                                className="wd-link"
                                disabled={checking}
                                onClick={() =>
                                  change({
                                    compare: true,
                                    threshold: String(prior.threshold),
                                    operator: prior.operator,
                                  })
                                }
                              >
                                沿用上次目标
                              </button>
                            )}
                          </div>
                          {draft.compare ? (
                            <div className="wd-row">
                              <label>
                                目标条件
                                <select
                                  aria-label="目标条件"
                                  disabled={checking}
                                  value={draft.operator}
                                  onChange={(e) => change({ operator: e.target.value as Form['operator'] })}
                                >
                                  <option value="gte">≥ 至少达到</option>
                                  <option value="lte">≤ 不得超过</option>
                                </select>
                              </label>
                              <label>
                                目标阈值 · {spec.unit}
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  aria-label="目标阈值"
                                  disabled={checking}
                                  value={draft.threshold}
                                  placeholder="明确达标标准"
                                  onChange={(e) => change({ threshold: e.target.value })}
                                />
                              </label>
                            </div>
                          ) : (
                            <p>
                              {external || draft.manual
                                ? '仅按预测比较偏差，不判定是否达标。'
                                : '没有目标或预测时只跟踪，不判断。'}
                            </p>
                          )}
                        </section>
                        <button
                          role="switch"
                          type="button"
                          aria-label="自动复盘"
                          className="wd-auto"
                          aria-checked={auto}
                          disabled={checking}
                          onClick={() => {
                            setAuto(!auto);
                            setAck('');
                          }}
                        >
                          <Radio size={15} />
                          <strong>自动复盘</strong>
                          <span>{auto ? '开启' : '关闭'}</span>
                          <i />
                        </button>
                      </>
                    )}
                  </>
                )}
              </section>
            </div>
            {snapshot && !blocked && (
              <section id="wd-policy" className="wd-policy">
                <LockKeyhole size={16} />
                <div>
                  <p>
                    {station ? '服务器持续值守，每' : '工作台打开时每'} {interval} 秒只读查询。
                    {auto
                      ? '偏差触发后，已启用模型会收到匿名实测、预测、目标、路线步数、证据统计及评审意见。目标结构交给原推理服务生成评审草稿。'
                      : '已关闭自动复盘。'}
                    不会写入企业系统或控制设备。
                  </p>
                  <p>
                    {station
                      ? '本次关联与候选结构由值守服务器保存，团队成员可见。关页后继续运行，同批次同指标的本机跟踪将暂停。'
                      : draft.compare
                        ? '已设目标阈值。本机学习开启且有团队记录时，可同步实测并出题。自动复盘和自动测评均开启时，参与模型会收到匿名指标、版本和复查规则。'
                        : '只有勾选目标阈值才会同步至本机团队进化实测库并出题。预测只用于比较偏差。'}
                  </p>
                </div>
              </section>
            )}
          </div>
          <footer>
            {(error || issue) && (
              <p role={error || blocked ? 'alert' : 'status'}>
                <CircleAlert size={14} />
                {error || issue}
              </p>
            )}
            {snapshot && !blocked ? (
              <label className="wd-check">
                <input
                  type="checkbox"
                  aria-label="已核对关联"
                  aria-describedby="wd-policy"
                  disabled={busy || !stamp}
                  checked={authorized}
                  onChange={(e) => setAck(e.target.checked ? stamp : '')}
                />
                已核对候选、版本与批次{auto ? '，同意发送匿名复盘摘要' : ''}
                {draft.compare ? '，同步实测并按设置测评' : ''}
              </label>
            ) : (
              <span>
                <ShieldCheck size={14} />
                只读预览，确认后开始跟踪
              </span>
            )}
            <button type="button" className="ps-button" onClick={close}>
              取消
            </button>
            <button
              type="button"
              className="ps-button ps-primary"
              disabled={!authorized || busy}
              onClick={save}
            >
              {checking ? spinner : <Link2 size={15} />}确认绑定
            </button>
          </footer>
        </>
      )}
    </Modal>
  );
}
