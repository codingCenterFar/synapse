import { useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  CircleAlert,
  CircleCheck,
  ClipboardPenLine,
  Download,
  FileJson,
  FileUp,
  History,
  LockKeyhole,
  ScanLine,
  ShieldCheck,
  Timer,
  Waypoints,
} from 'lucide-react';
import { Modal } from '../components/ui/Modal';
import type { LabOutcome, OutcomeTarget } from './evolution-types';
import {
  currentOutcome,
  maximumOutcomeSize,
  outcomeMetrics,
  outcomePassed,
  outcomeTemplate,
  parseOutcomeJson,
  validateObservation,
  validateOutcome,
  type Observation,
  type OutcomeMetric,
} from './outcome-data';
import './outcome-dialog.css';

type Props = {
  open: boolean;
  options: OutcomeTarget[];
  initial?: string;
  history: LabOutcome[];
  auto?: boolean;
  onSave: (result: LabOutcome) => void;
  onClose: () => void;
};
type Draft = Pick<Observation, 'metric' | 'operator' | 'source'> & {
  value: string;
  threshold: string;
  time: string;
  original?: Observation;
};
const metrics = Object.keys(outcomeMetrics) as OutcomeMetric[];
const sign = (operator: Observation['operator']) => (operator === 'gte' ? '≥' : '≤');
const failure = (e: unknown) => (e instanceof Error ? e.message : '记录未保存，请核对来源。');
const date = (v: number) => new Date(v).toLocaleString('zh-CN', { hour12: false });
const localTime = (v: number) =>
  new Date(v - new Date(v).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
function blank(metric: OutcomeMetric): Draft {
  return {
    metric,
    operator: outcomeMetrics[metric].operator,
    value: '',
    threshold: '',
    time: '',
    source: '',
  };
}
function prefill(old: Observation): Draft {
  return {
    metric: old.metric,
    operator: old.operator,
    value: String(old.value),
    threshold: String(old.threshold),
    time: localTime(old.observedAt),
    source: old.source,
    original: old,
  };
}
function numberField(text: string) {
  return /^(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text.trim()) ? Number(text) : NaN;
}
function inspect(d: Draft): { sample?: Observation; message: string; error?: boolean } {
  if (!d.value.trim() || !d.threshold.trim()) return { message: '填写实测值与判定阈值后核对。' };
  const unit = outcomeMetrics[d.metric].unit;
  const value = numberField(d.value),
    threshold = numberField(d.threshold);
  if (
    ![value, threshold].every(
      (v) => Number.isFinite(v) && v >= 0 && v <= Number.MAX_SAFE_INTEGER && (unit !== '%' || v <= 100),
    )
  )
    return {
      message: unit === '%' ? '实测值和阈值都应在 0 到 100 之间。' : '请填写有效的非负数值。',
      error: true,
    };
  if (!d.source.trim() || !d.time) return { message: '请补充来源编号与观测时间。' };
  const observedAt =
    d.original && d.time === localTime(d.original.observedAt) ? d.original.observedAt : Date.parse(d.time);
  if (!Number.isFinite(observedAt) || localTime(observedAt) !== d.time)
    return { message: '请核对本地观测时间。', error: true };
  try {
    const sample = validateObservation({
      metric: d.metric,
      operator: d.operator,
      value,
      threshold,
      source: d.source.trim(),
      unit,
      observedAt,
    });
    return { sample, message: '' };
  } catch (e) {
    return { error: true, message: failure(e) };
  }
}
function download(target: OutcomeTarget, metric: OutcomeMetric) {
  const file = new Blob([JSON.stringify(outcomeTemplate(target, metric), null, 2)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.download = 'Synapse-outcome-' + target.branch + '-R' + target.revision + '-' + metric + '.json';
  link.href = url;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function identifier() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return 'lab-' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function CheckResult({ sample, metric }: { sample?: Observation; metric: OutcomeMetric }) {
  const good = sample && outcomePassed(sample);
  const limit = sample && sample.unit !== '%' ? Math.max(1, sample.threshold, sample.value) * 1.18 : 100;
  const unit = outcomeMetrics[metric].unit;
  return (
    <section
      className="oc-meter"
      data-state={!sample ? 'pending' : good ? 'met' : 'missed'}
      aria-label="判定预览"
    >
      <div className="oc-line">
        <strong>{outcomeMetrics[metric].label}</strong>
        <b aria-live="polite">
          {!sample ? (
            <>
              <ScanLine size={14} />
              待核对
            </>
          ) : good ? (
            <>
              <CircleCheck size={14} />
              达到
            </>
          ) : (
            <>
              <CircleAlert size={14} />
              未达到
            </>
          )}
        </b>
      </div>
      <strong className="oc-observed">
        {sample?.value ?? '—'} <small>{unit}</small>
      </strong>
      <div className="oc-track" aria-hidden="true">
        {sample && (
          <>
            <i style={{ width: (sample.value / limit) * 100 + '%' }} />
            <em style={{ left: (sample.threshold / limit) * 100 + '%' }} />
          </>
        )}
      </div>
      <div className="oc-line">
        <span>判定条件</span>
        <strong>
          {sample ? sign(sample.operator) + ' ' + sample.threshold + ' ' + sample.unit : '等待原始记录'}
        </strong>
      </div>
      <p>{sample ? '仅表示该实测指标是否达到阈值。' : '不会根据模型分数、选票或实验状态推算结果。'}</p>
    </section>
  );
}

export function OutcomeDialog({ open, ...props }: Props) {
  return open ? <OutcomeForm {...props} /> : null;
}
function OutcomeForm({ options, history, initial, onClose, onSave, auto = false }: Omit<Props, 'open'>) {
  const [id, select] = useState(() => {
    if (!initial) return options[0]?.id ?? '';
    const matches = options.filter((o) => o.branch === initial);
    return options.find((target) => target.id === initial)?.id ?? (matches.length === 1 ? matches[0].id : '');
  });
  const target = options.find((o) => o.id === id);
  const [draft, setDraft] = useState(() => blank('yield'));
  const [jsonMode, json] = useState(false);
  const [imported, setImported] = useState<Observation>();
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');
  const [confirmed, confirm] = useState('');
  const [drag, setDrag] = useState(false);
  const generation = useRef(0);
  const submitted = useRef(false);
  const metric = jsonMode && imported ? imported.metric : draft.metric;
  const previous = currentOutcome(id, metric, history);
  const prior = history.filter((r) => r.targetId === id && r.metric === metric).reverse();
  const spec = outcomeMetrics[metric];
  const preview = jsonMode
    ? { sample: imported, message: '请先导入当前分支的结果文件。', error: false }
    : inspect(draft);
  const { sample } = preview;
  const unchanged = !!(
    previous &&
    sample &&
    previous.value === sample.value &&
    previous.threshold === sample.threshold &&
    previous.operator === sample.operator &&
    previous.source === sample.source &&
    previous.observedAt === sample.observedAt
  );
  const stamp =
    target && sample && !unchanged && !reading
      ? JSON.stringify([outcomeTemplate(target, metric), sample, jsonMode, previous?.id, auto])
      : '';
  const ready = !!stamp && stamp === confirmed;
  function change(patch: Partial<Draft>) {
    setDraft({ ...draft, ...patch });
    confirm('');
    setError('');
  }
  function reset() {
    generation.current++;
    setReading(false);
    setDrag(false);
    setImported(undefined);
    setError('');
    confirm('');
  }
  function toggle(next: boolean) {
    if (next === jsonMode) return;
    reset();
    json(next);
  }
  async function read(files: FileList | null) {
    if (!files?.length || !target) return;
    reset();
    const version = generation.current;
    const file = files[0];
    if (files.length !== 1 || !file.name.toLowerCase().endsWith('.json') || file.size > maximumOutcomeSize) {
      setError('请选择一个不超过 32 KB 的 JSON 文件。');
      return;
    }
    setReading(true);
    try {
      const bytes = await file.arrayBuffer();
      const raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      const record = parseOutcomeJson(raw, target);
      if (generation.current === version) setImported(record);
    } catch (e) {
      if (generation.current === version)
        setError(e instanceof TypeError ? '文件不是有效的 UTF-8 文本。' : failure(e));
    } finally {
      if (generation.current === version) setReading(false);
    }
  }
  function save() {
    if (!ready || !target || !sample || submitted.current) return;
    submitted.current = true;
    try {
      const row = validateOutcome(
        {
          id: identifier(),
          targetId: target.id,
          at: Date.now(),
          origin: jsonMode ? 'json' : 'manual',
          ...sample,
          ...(previous ? { replaces: previous.id } : {}),
        },
        options,
        history,
      );
      onSave(row);
      onClose();
    } catch (e) {
      submitted.current = false;
      setError(failure(e));
      confirm('');
    }
  }
  const screening =
    error || (unchanged ? '与当前记录完全一致，无需重复保存。' : !sample ? preview.message : '');
  return (
    <Modal
      open
      title="实验结果回填"
      onClose={onClose}
      className="ps-dialog oc-dialog"
      description="按分支、路线版本和候选记录实测数据。此操作不会写入 ACCS 或启动实验。"
    >
      {!options.length ? (
        <div className="oc-empty">
          <ScanLine size={34} />
          <strong>暂无可关联的研究分支</strong>
          <p>获得明确的候选路线和版本后，再关联已有的实验记录。</p>
          <button className="ps-button" type="button" onClick={onClose}>
            关闭
          </button>
        </div>
      ) : (
        <>
          <div className="oc-scroll">
            <section className="oc-target">
              <div>
                <Waypoints size={17} />
                <label htmlFor="oc-target">研究分支</label>
              </div>
              <select
                id="oc-target"
                aria-label="研究分支"
                value={id}
                onChange={(e) => {
                  reset();
                  select(e.target.value);
                  setDraft(blank(metric));
                }}
              >
                {!target && (
                  <option value={id} disabled>
                    原分支已失效，请重新选择
                  </option>
                )}
                {options.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.branch +
                      ' · R' +
                      o.revision +
                      ' · 候选 ' +
                      o.candidate +
                      ' · ' +
                      o.routeId +
                      ' · ' +
                      o.projectId}
                  </option>
                ))}
              </select>
              {target && (
                <details>
                  <summary>核对关联编号</summary>
                  <dl>
                    <dt>研究号</dt>
                    <dd>{target.projectId}</dd>
                    <dt>推理结果</dt>
                    <dd>{target.resultId}</dd>
                    <dt>候选路线</dt>
                    <dd>{target.routeId}</dd>
                  </dl>
                </details>
              )}
            </section>
            {target && (
              <>
                <div className="oc-layout">
                  <div className="oc-fields">
                    <div className="oc-tabs" role="group" aria-label="录入方式">
                      <button type="button" aria-pressed={!jsonMode} onClick={() => toggle(false)}>
                        <ClipboardPenLine size={15} />
                        手动录入
                      </button>
                      <button type="button" aria-pressed={jsonMode} onClick={() => toggle(true)}>
                        <FileJson size={15} />
                        导入 JSON
                      </button>
                    </div>
                    {!jsonMode ? (
                      <div className="oc-grid">
                        <label>
                          实测指标
                          <select
                            aria-label="实测指标"
                            value={metric}
                            onChange={(e) => change(blank(e.target.value as OutcomeMetric))}
                          >
                            {metrics.map((m) => (
                              <option key={m} value={m}>
                                {outcomeMetrics[m].label}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label>
                          实测值
                          <div className="oc-with-unit">
                            <input
                              type="text"
                              inputMode="decimal"
                              autoComplete="off"
                              aria-label="实测值"
                              placeholder="输入数值"
                              value={draft.value}
                              maxLength={32}
                              onChange={(e) => change({ value: e.target.value })}
                            />
                            <span>{spec.unit}</span>
                          </div>
                        </label>
                        <label>
                          判定条件
                          <select
                            aria-label="判定条件"
                            value={draft.operator}
                            onChange={(e) => change({ operator: e.target.value as Observation['operator'] })}
                          >
                            <option value="gte">≥ 至少达到</option>
                            <option value="lte">≤ 不得超过</option>
                          </select>
                        </label>
                        <label>
                          判定阈值
                          <div className="oc-with-unit">
                            <input
                              type="text"
                              inputMode="decimal"
                              autoComplete="off"
                              aria-label="判定阈值"
                              placeholder="填写目标值"
                              value={draft.threshold}
                              maxLength={32}
                              onChange={(e) => change({ threshold: e.target.value })}
                            />
                            <span>{spec.unit}</span>
                          </div>
                        </label>
                        <label className="oc-wide">
                          来源标识
                          <input
                            aria-label="来源标识"
                            autoComplete="off"
                            maxLength={100}
                            placeholder="原始报告或台账编号，可加行号"
                            value={draft.source}
                            onChange={(e) => change({ source: e.target.value })}
                          />
                        </label>
                        <div className="oc-wide oc-date">
                          <label htmlFor="oc-observed">
                            观测时间 <small>本地时间</small>
                          </label>
                          <input
                            type="datetime-local"
                            id="oc-observed"
                            aria-label="观测时间"
                            value={draft.time}
                            onChange={(e) => change({ time: e.target.value, original: undefined })}
                          />
                          <button
                            className="ps-button"
                            type="button"
                            onClick={() => change({ time: localTime(Date.now()), original: undefined })}
                          >
                            <Timer size={14} />
                            填入当前时间
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <label
                          className="oc-drop"
                          data-drag={drag}
                          onDragOver={(e) => {
                            e.preventDefault();
                            setDrag(true);
                          }}
                          onDragLeave={() => setDrag(false)}
                          onDrop={(e) => {
                            e.preventDefault();
                            setDrag(false);
                            void read(e.dataTransfer.files);
                          }}
                        >
                          <input
                            type="file"
                            accept=".json,application/json"
                            aria-label="导入实验结果 JSON"
                            onChange={(e) => {
                              void read(e.currentTarget.files);
                              e.currentTarget.value = '';
                            }}
                          />
                          <FileUp size={24} />
                          <strong>
                            {reading ? '核对中…' : imported ? '重新选择文件' : '点击或拖入结果文件'}
                          </strong>
                          <small>单条 JSON · UTF-8 · 最大 32 KB</small>
                        </label>
                        <div className="oc-line">
                          <label className="oc-template">
                            样表指标
                            <select
                              aria-label="样表指标"
                              value={metric}
                              onChange={(e) => {
                                reset();
                                change(blank(e.target.value as OutcomeMetric));
                              }}
                            >
                              {metrics.map((m) => (
                                <option key={m} value={m}>
                                  {outcomeMetrics[m].label}
                                </option>
                              ))}
                            </select>
                          </label>
                          <button
                            type="button"
                            className="ps-button"
                            onClick={() => download(target, metric)}
                          >
                            <Download size={15} />
                            下载样表
                          </button>
                        </div>
                        {imported ? (
                          <section className="oc-imported">
                            <div>
                              <CircleCheck size={16} />
                              文件与当前候选一致，待人工核对
                            </div>
                            <dl>
                              <dt>来源标识</dt>
                              <dd>{sample?.source}</dd>
                              <dt>本地时间</dt>
                              <dd>{date(imported.observedAt)}</dd>
                            </dl>
                          </section>
                        ) : (
                          <div className="oc-format">
                            <strong>使用当前分支的样表</strong>
                            <p>
                              保留原有关联编号。填写数值 value、阈值 threshold 和来源编号 source。operator 取
                              gte（≥）或 lte（≤）。
                            </p>
                            <p>observedAt 需带时区，如 2026-01-01T09:30:00+08:00。文件不自动保存。</p>
                          </div>
                        )}
                      </>
                    )}
                    {screening && (
                      <p className="oc-screen" role={error || preview.error ? 'alert' : 'status'}>
                        <CircleAlert size={14} />
                        {screening}
                      </p>
                    )}
                  </div>
                  <aside>
                    <CheckResult sample={sample} metric={metric} />
                    <section className="oc-history">
                      <div className="oc-line">
                        <strong>
                          <History size={15} />
                          {spec.label}记录
                        </strong>
                        <span>{prior.length} 条</span>
                      </div>
                      {previous ? (
                        <>
                          <div className="oc-previous">
                            <strong>
                              {previous.value} {previous.unit}
                            </strong>
                            <span>
                              {sign(previous.operator)} {previous.threshold} {previous.unit}
                            </span>
                            <span>{outcomePassed(previous) ? '达到' : '未达到'}</span>
                          </div>
                          <p>
                            {previous.source} · {date(previous.observedAt)}
                          </p>
                          {!jsonMode && (
                            <button
                              type="button"
                              className="oc-link"
                              onClick={() => change(prefill(previous))}
                            >
                              载入上次记录
                              <ArrowRight size={13} />
                            </button>
                          )}
                          {prior.length > 1 && (
                            <details>
                              <summary>查看更正前的记录</summary>
                              <ol>
                                {prior.slice(1).map((item) => (
                                  <li key={item.id}>
                                    {item.value} {item.unit} · 条件 {sign(item.operator)} {item.threshold}{' '}
                                    {item.unit}
                                    <p>
                                      {item.source} · {date(item.observedAt)}
                                    </p>
                                  </li>
                                ))}
                              </ol>
                            </details>
                          )}
                        </>
                      ) : (
                        <p>此版本的候选尚无{spec.label}记录。不同指标分别保存。</p>
                      )}
                    </section>
                  </aside>
                </div>
                {previous && (
                  <p className="oc-correction">
                    <CircleAlert size={15} />
                    更正将保留历史，并作废依赖旧值的评测任务。其他指标的回填值保持不变。
                  </p>
                )}
                <div className="oc-privacy" id="oc-privacy" data-auto={auto}>
                  {auto ? <ShieldCheck size={16} /> : <LockKeyhole size={16} />}
                  <p>
                    来源及关联编号留在本机。评测题使用分支别名、版本、实测数据和复查规则，可能包含校验错误数及冲突状态。
                    <strong>
                      {auto
                        ? '确认后，自动向本研究中已参与、已启用且有画像的池模型发送评测题。'
                        : '确认后只在本机出题，可手动发起评测。'}
                    </strong>
                  </p>
                </div>
              </>
            )}
          </div>
          <footer>
            <label>
              <input
                type="checkbox"
                aria-label="已核对原始记录"
                aria-describedby="oc-privacy"
                disabled={!stamp}
                checked={ready}
                onChange={(e) => confirm(e.target.checked ? stamp : '')}
              />
              {auto ? '已核对原始记录，同意发送匿名评测题' : '我已核对原始记录、数值和判定条件'}
            </label>
            <button type="button" className="ps-button" onClick={onClose}>
              取消
            </button>
            <button type="button" className="ps-button ps-primary" disabled={!ready} onClick={save}>
              <Check size={15} />
              {previous ? '确认更正' : '确认回填'}
            </button>
          </footer>
        </>
      )}
    </Modal>
  );
}
