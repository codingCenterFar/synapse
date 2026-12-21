import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpenCheck,
  Check,
  ChevronDown,
  CircleAlert,
  CircleCheck,
  Crosshair,
  Gauge,
  GitBranch,
  LoaderCircle,
  PackageCheck,
  Pause,
  Play,
  Route,
  ShieldCheck,
  SlidersHorizontal,
  Waypoints,
} from 'lucide-react';
import { Modal } from '../components/ui/Modal';
import { directions, type Direction } from './loop-types';
import { outcomeMetrics } from './outcome-data';
import type { AutonomySettings, AutonomyView, StationInfo, StationJob } from './station-types';
import './autonomy-panel.css';

interface Source {
  job: StationJob;
  info: StationInfo;
}
interface PanelProps extends Source {
  disabled: boolean;
  onOpen: () => void;
  onControl: (cmd: 'suspend' | 'continue' | 'revoke') => void;
  onFocus: (id: string) => void;
}
interface DialogProps extends Source {
  busy: boolean;
  error?: string;
  onClose: () => void;
  onSave: (settings: AutonomySettings) => void;
}

const strategy: Record<Direction, typeof GitBranch> = {
  Evidence: BookOpenCheck,
  Alternate: GitBranch,
  Materials: PackageCheck,
  Steps: Route,
};
const choices = Object.keys(strategy) as Direction[];
const status: Record<AutonomyView['state'], string> = {
  active: '自主运行',
  paused: '授权已暂停',
  attention: '等待介入',
  revoked: '已撤销',
  achieved: '目标达成',
};
const money = (cents: number) =>
  '¥' +
  (cents / 100).toLocaleString('zh-CN', {
    minimumFractionDigits: cents % 100 ? 2 : 0,
    maximumFractionDigits: 2,
  });
const unit = (job: StationJob) => (job.unit === '%' ? '%' : job.unit === 'CNY' ? ' 元' : ' 分钟');
const measure = (job: StationJob, goal: AutonomySettings['goal']) =>
  outcomeMetrics[job.metric].label + (goal.operator === 'gte' ? ' ≥ ' : ' ≤ ') + goal.value + unit(job);
const final = (a: AutonomyView) => a.state === 'achieved' || a.state === 'revoked';
const occupied = (j: StationJob) =>
  ['approved', 'sending', 'uncertain', 'verifying'].includes(j.dispatch ?? '');
const limit = (n: number, max: number) => Math.min(100, Math.max(0, (100 * n) / max));

function unavailable(j: StationJob, info: StationInfo) {
  if (info.canApprove === false) return '请使用审核口令登录后设置授权。';
  if (!info.submissionEnabled) return '管理员尚未启用 ACCS 草稿创建。';
  if (!info.roundCents) return '请管理员配置单轮预算上限后再授权。';
  if (j.autonomy) {
    if (final(j.autonomy)) return '本次授权已结束。';
    if (j.autonomy.currentId !== j.id) return '请在当前轮次调整授权。';
    if (j.paused || j.problem) return '请先恢复本轮跟踪并核实数据。';
    return occupied(j) ? '提交或核对回执期间不能调整范围。' : '';
  }
  if (j.hasChild || j.submission || j.phase === 'archived') return '已有后续实验或提交记录。';
  if (j.paused || j.problem) return '待本轮恢复跟踪后可授权。';
  if (!['watching', 'received', 'aligned', 'decision', 'deviation', 'draft'].includes(j.phase))
    return '正在处理本轮，待处理完成后可授权。';
  return '';
}

function Usage({
  title,
  value,
  total,
  reserved,
  format,
}: {
  title: string;
  value: number;
  total: number;
  reserved: number;
  format: (n: number) => string;
}) {
  return (
    <div className="au-usage">
      <div>
        <small>{title}</small>
        <span>
          {format(value)}
          {reserved > 0 && <strong> + {format(reserved)} 预留</strong>} / {format(total)}
        </span>
      </div>
      <div className="au-bar" aria-hidden="true">
        <i style={{ width: limit(value, total) + '%' }} />
        <i style={{ width: limit(reserved, total) + '%' }} />
      </div>
    </div>
  );
}

export function AutonomyPanel({ job, info, disabled, onOpen, onControl, onFocus }: PanelProps) {
  const [revoke, setRevoke] = useState('');
  const a = job.autonomy,
    issue = unavailable(job, info);
  if (!a) {
    if (job.hasChild || job.submission || job.phase === 'archived') return null;
    return (
      <section className="au-panel au-start" aria-label="自主研究授权">
        <button
          className="au-open"
          aria-label="设置自主授权"
          disabled={disabled || !!issue}
          onClick={onOpen}
          type="button"
        >
          <ShieldCheck size={17} />
          设置自主授权
          <ArrowRight size={15} />
        </button>
        <p>{issue || '设定目标、预算与轮次，范围内自动提交 ACCS 草稿。'}</p>
      </section>
    );
  }
  const here = a.currentId === job.id;
  const confirmId = a.id + '-' + a.version + '-' + job.rev;
  const control = (target: 'suspend' | 'continue' | 'revoke') => {
    setRevoke('');
    onControl(target);
  };
  const open = here && !final(a) && info.canApprove !== false;
  return (
    <section className="au-panel" aria-label="自主研究授权" data-status={a.state}>
      <div className="au-row">
        <b>
          {a.state === 'achieved' ? <CircleCheck size={16} /> : <ShieldCheck size={16} />}
          {status[a.state]}
        </b>
        <small>{measure(job, a.goal)}</small>
      </div>
      {here && (
        <>
          <Usage
            title="已用额度"
            value={a.committedCents}
            total={a.budgetCents}
            reserved={a.reservedCents}
            format={money}
          />
          <Usage
            title="新增轮次"
            value={a.usedRounds}
            total={a.maxRounds}
            reserved={a.reservedRounds}
            format={String}
          />
        </>
      )}
      <p role="status">{a.message}</p>
      {!here && (
        <button type="button" className="au-open" onClick={() => onFocus(a.currentId)}>
          查看当前轮次
          <ArrowRight size={14} />
        </button>
      )}
      {here && (
        <details>
          <summary>授权范围 · {a.directions.length} 个方向</summary>
          <p>
            {a.directions.map((d) => directions[d]).join('、')}。最多 {a.maxSteps} 步，精确匹配至少{' '}
            {a.minExact}%，{a.allowSame ? '允许' : '禁止'}相同结构，至少 {a.minReviewers} 人意见一致。
          </p>
          <p>每轮按 {money(a.roundCents)} 计入额度，不代表实际支出。</p>
        </details>
      )}
      {open &&
        (revoke === confirmId ? (
          <div className="au-revoke">
            <p role="alert">撤销后不能恢复本次授权。已发出的请求不会撤回。</p>
            <div className="au-actions">
              <button type="button" className="ps-button" disabled={disabled} onClick={() => setRevoke('')}>
                取消
              </button>
              <button
                type="button"
                className="ps-button au-danger"
                disabled={disabled}
                onClick={() => control('revoke')}
              >
                确认撤销
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="au-actions">
              <button type="button" className="ps-button" disabled={disabled || !!issue} onClick={onOpen}>
                <SlidersHorizontal size={13} />
                调整授权
              </button>
              {a.state === 'active' && (
                <button
                  type="button"
                  className="ps-button"
                  disabled={disabled}
                  onClick={() => control('suspend')}
                >
                  <Pause size={13} />
                  暂停授权
                </button>
              )}
              {a.state === 'paused' && (
                <button
                  type="button"
                  className="ps-button"
                  disabled={disabled || !!issue}
                  onClick={() => control('continue')}
                >
                  <Play size={13} />
                  恢复授权
                </button>
              )}
              <button
                type="button"
                className="au-text"
                disabled={disabled}
                onClick={() => setRevoke(confirmId)}
              >
                撤销授权
              </button>
            </div>
            {issue && <p>{issue}</p>}
          </>
        ))}
    </section>
  );
}

type Form = {
  operator: AutonomySettings['goal']['operator'];
  value: string;
  amount: string;
  rounds: string;
  steps: string;
  exact: string;
  minReviewers: number;
  allowSame: boolean;
  directions: Direction[];
};
function seed(j: StationJob): Form {
  const a = j.autonomy;
  const goal = a?.goal ?? j.goal;
  return {
    operator: goal?.operator ?? outcomeMetrics[j.metric].operator,
    value: String(goal?.value ?? ''),
    amount: a ? String(a.budgetCents / 100) : '',
    rounds: a ? String(a.maxRounds) : '',
    steps: String(a?.maxSteps ?? 12),
    exact: String(a?.minExact ?? 100),
    minReviewers: a?.minReviewers ?? 2,
    allowSame: a?.allowSame ?? false,
    directions: a?.directions ?? choices,
  };
}
function integer(raw: string, min: number, max: number) {
  const n = Number(raw);
  return /^\d+$/.test(raw) && Number.isSafeInteger(n) && n >= min && n <= max ? n : undefined;
}
function cents(raw: string) {
  if (!/^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/.test(raw)) return;
  // Parse CNY directly into fen to avoid rounding floating-point products.
  const [yuan, fraction = ''] = raw.split('.');
  const value = Number(yuan) * 100 + Number(fraction.padEnd(2, '0'));
  if (Number.isSafeInteger(value) && value > 0 && value <= 10_000_000_000) return value;
}
function numberField(raw: string, max: number) {
  const n = Number(raw);
  return /^(?:\d+(?:\.\d+)?|\.\d+)$/.test(raw) &&
    Number.isFinite(n) &&
    n <= max &&
    !(n === 0 && /[1-9]/.test(raw))
    ? n
    : undefined;
}
function assess(form: Form, job: StationJob, rate: number) {
  const a = job.autonomy,
    budget = cents(form.amount),
    rounds = integer(form.rounds, 1, 47);
  const value = numberField(form.value, job.unit === '%' ? 100 : Number.MAX_SAFE_INTEGER);
  const steps = integer(form.steps, 1, 12),
    exact = integer(form.exact, 0, 100);
  const occupiedCents = a ? a.committedCents + a.reservedCents : 0;
  const already = a ? a.usedRounds + a.reservedRounds : 0;
  const minBudget = Math.max(occupiedCents, rate);
  const available = budget === undefined ? undefined : Math.max(0, budget - occupiedCents);
  const remaining = rounds === undefined ? undefined : Math.max(0, rounds - already);
  const capacity =
    remaining !== undefined && available !== undefined && rate
      ? Math.min(remaining, Math.floor(available / rate))
      : undefined;
  let settings: AutonomySettings | undefined;
  let issue = '';
  if (value === undefined) issue = job.unit === '%' ? '请输入 0 到 100 之间的目标值。' : '请输入非负目标值。';
  else if (budget === undefined || budget < minBudget)
    issue = '预算须为 ' + money(minBudget) + ' 至 1 亿元，最多两位小数。';
  else if (rounds === undefined || rounds < already)
    issue = '最大新增轮次须为 ' + Math.max(already, 1) + ' 至 47 的整数。';
  else if (!form.directions.length) issue = '至少保留一个授权方向。';
  else if (steps === undefined) issue = '路线步数上限须为 1 至 12 的整数。';
  else if (exact === undefined) issue = '精确覆盖率须为 0 至 100 的整数。';
  else
    settings = {
      goal: { operator: form.operator, value },
      budgetCents: budget,
      maxRounds: rounds,
      directions: form.directions,
      maxSteps: steps,
      minExact: exact,
      minReviewers: form.minReviewers,
      allowSame: form.allowSame,
    };
  return { settings, issue, occupiedCents, already, capacity, remaining, available };
}

function Dial({ total, used, capacity }: { total?: number; used: number; capacity?: number }) {
  const count = total ?? 0,
    circumference = Math.PI * 98,
    arc = circumference / Math.max(count, 1);
  const gap = Math.min(4, arc * 0.28);
  return (
    <div className="au-dial">
      <svg viewBox="0 0 126 126" width={126} height={126} aria-hidden="true" fill="none">
        <circle cx={63} cy={63} r={60} stroke="var(--ps-line)" strokeDasharray="1 3" />
        <circle cx={63} cy={63} r={41} stroke="var(--ps-line)" />
        <circle cx={63} cy={63} r={49} stroke="var(--ps-line)" strokeWidth={7} />
        {Array.from({ length: count }, (_, i) => (
          <circle
            key={i}
            cx={63}
            cy={63}
            r={49}
            stroke={i < used ? 'var(--pa)' : i < used + (capacity ?? 0) ? 'var(--pc)' : 'var(--ps-line)'}
            strokeWidth={7}
            strokeDasharray={arc - gap + ' ' + (circumference - arc + gap)}
            transform={'rotate(' + (-90 + ((i + (0.5 * gap) / arc) * 360) / count) + ' 63 63)'}
          />
        ))}
      </svg>
      <div>
        <b>{capacity ?? '—'}</b>
        <small>可再提交</small>
      </div>
    </div>
  );
}

function Field({
  label,
  value,
  unit,
  onEdit,
  decimal = false,
  placeholder,
}: {
  label: string;
  value: string;
  unit: string;
  onEdit: (value: string) => void;
  decimal?: boolean;
  placeholder?: string;
}) {
  return (
    <span className="au-field">
      <input
        type="text"
        aria-label={label}
        autoComplete="off"
        inputMode={decimal ? 'decimal' : 'numeric'}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onEdit(e.target.value)}
      />
      <span>{unit}</span>
    </span>
  );
}

export function AutonomyDialog({ job, info, busy, error, onClose, onSave }: DialogProps) {
  const a = job.autonomy;
  const [form, setForm] = useState(() => seed(job));
  const [accepted, accept] = useState('');
  const [touched, touch] = useState(false);
  const pending = useRef(false);
  const preview = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!busy) pending.current = false;
    if (error) accept('');
  }, [busy, error]);
  const current = JSON.stringify([job.id, job.rev, a?.id, a?.version, info.roundCents]);
  function edit(change: Partial<Form>) {
    setForm((prev) => ({ ...prev, ...change }));
    accept('');
    touch(true);
  }
  const rate = info.roundCents ?? 0;
  const { settings, issue, occupiedCents, already, capacity, remaining, available } = assess(form, job, rate);
  const blocker = unavailable(job, info) || (error && /回执未确认|已变化/.test(error) ? error : '');
  const shortage = !!info.models && form.minReviewers > info.models.length;
  const rounds = integer(form.rounds, 1, 47);
  const suggested = rounds && rate && rounds >= already ? occupiedCents + (rounds - already) * rate : 0;
  const target = numberField(form.value, job.unit === '%' ? 100 : Number.MAX_SAFE_INTEGER);
  const acknowledged = accepted === current;
  const matched =
    settings &&
    job.actual !== undefined &&
    (settings.goal.operator === 'gte'
      ? job.actual >= settings.goal.value
      : job.actual <= settings.goal.value);
  const lower = capacity !== undefined && remaining !== undefined && capacity < remaining;
  function save() {
    if (!settings || !acknowledged || busy || blocker || shortage || pending.current) return;
    pending.current = true;
    onSave(settings);
  }
  const note =
    error ||
    blocker ||
    (shortage && '常驻模型不足，请调整最低一致评审人数或检查服务器配置。') ||
    ((acknowledged || (touched && form.amount && form.rounds && form.value)) && issue);
  return (
    <Modal
      open
      onClose={onClose}
      title={a ? '调整自主授权' : '设置自主授权'}
      className="ps-dialog au-dialog"
      description="授权仅限当前研究链。智能体可自动复盘、创建 ACCS 草稿并跟踪，不会排程或启动设备。"
    >
      <div className="au-scroll">
        <div className="au-mobile">
          <span title={job.name}>
            #{job.experimentId}　{job.name}
          </span>
          <button
            type="button"
            onClick={() => {
              preview.current?.focus({ preventScroll: true });
              preview.current?.scrollIntoView({
                block: 'start',
                behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
              });
            }}
          >
            授权预览
            <ChevronDown size={14} />
          </button>
        </div>
        <div className="au-main">
          <fieldset disabled={busy || !!blocker}>
            <legend>
              <Crosshair size={16} />
              目标与额度
            </legend>
            <div className="au-inputs">
              <div className="au-condition">
                <span>目标{outcomeMetrics[job.metric].label}</span>
                <div>
                  <select
                    aria-label="目标方向"
                    value={form.operator}
                    onChange={(e) => edit({ operator: e.target.value as Form['operator'] })}
                  >
                    <option value="gte">≥ 至少</option>
                    <option value="lte">≤ 至多</option>
                  </select>
                  <Field
                    label="目标值"
                    value={form.value}
                    onEdit={(value) => edit({ value })}
                    unit={unit(job)}
                    decimal
                    placeholder="输入目标值"
                  />
                </div>
              </div>
              <label>
                总预算（元）
                <Field
                  label="总预算（元）"
                  value={form.amount}
                  onEdit={(amount) => edit({ amount })}
                  unit="元"
                  decimal
                  placeholder="最多两位小数"
                />
              </label>
              <label>
                最大新增轮次
                <Field
                  label="最大新增轮次"
                  value={form.rounds}
                  onEdit={(rounds) => edit({ rounds })}
                  unit="轮"
                  placeholder="1 – 47"
                />
              </label>
            </div>
            <div className="au-calc">
              <p>不含起始实验。每轮按上限预留 {rate ? money(rate) : '待配置'}。</p>
              {suggested > 0 && suggested <= 10_000_000_000 && suggested !== cents(form.amount) && (
                <button type="button" onClick={() => edit({ amount: String(suggested / 100) })}>
                  按轮次填入 {money(suggested)}
                </button>
              )}
            </div>
          </fieldset>
          <fieldset disabled={busy || !!blocker}>
            <legend>
              <Waypoints size={16} />
              授权范围
            </legend>
            <div className="au-strategies" role="group" aria-label="允许的研究方向">
              {choices.map((d) => {
                const Icon = strategy[d],
                  checked = form.directions.includes(d);
                return (
                  <button
                    type="button"
                    key={d}
                    aria-pressed={checked}
                    onClick={() =>
                      edit({
                        directions: choices.filter((k) => (k === d ? !checked : form.directions.includes(k))),
                      })
                    }
                  >
                    <Icon size={15} />
                    {directions[d]}
                    <i>{checked && <Check size={12} />}</i>
                  </button>
                );
              })}
            </div>
            <div className="au-conditions">
              <label>
                路线步数上限
                <Field
                  label="路线步数上限"
                  value={form.steps}
                  onEdit={(steps) => edit({ steps })}
                  unit="步"
                />
              </label>
              <label>
                最低精确覆盖率
                <Field
                  label="最低精确覆盖率"
                  value={form.exact}
                  onEdit={(exact) => edit({ exact })}
                  unit="%"
                />
              </label>
              <label>
                最低一致评审人数
                <select
                  aria-label="最低一致评审人数"
                  value={form.minReviewers}
                  onChange={(e) => edit({ minReviewers: Number(e.target.value) })}
                >
                  {[1, 2, 3].map((n) => (
                    <option key={n} value={n}>
                      {n} 人
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="au-toggle">
              <input
                type="checkbox"
                aria-label="允许相同反应结构"
                checked={form.allowSame}
                onChange={(e) => edit({ allowSame: e.target.checked })}
              />
              允许相同反应结构
            </label>
            <p>精确覆盖率按有结构精确匹配依据的步骤占比计算。评审有分歧时仍需你裁决。</p>
          </fieldset>
        </div>
        <aside className="au-preview" ref={preview} tabIndex={-1} aria-label="授权预览">
          <div className="au-row">
            <b>
              <Gauge size={16} />
              授权预览
            </b>
            <small>ACCS #{job.experimentId}</small>
          </div>
          <h3>{job.name}</h3>
          <div className="au-goal">
            <span>
              {target !== undefined
                ? measure(job, { operator: form.operator, value: target })
                : '等待填写目标'}
            </span>
            <small>本轮实测 {job.actual === undefined ? '—' : job.actual + unit(job)}</small>
          </div>
          <div className="au-gauge">
            <Dial total={rounds} used={already} capacity={capacity} />
            <div>
              <small>当前可用额度</small>
              <strong>{available === undefined ? '—' : money(available)}</strong>
              <small>已占用及预留 {money(occupiedCents)}</small>
            </div>
          </div>
          <dl>
            <div>
              <dt>可再提交草稿</dt>
              <dd>{capacity === undefined ? '待设置' : capacity + ' 轮'}</dd>
            </div>
            <div>
              <dt>授权方向</dt>
              <dd>
                {form.directions.length} / {choices.length}
              </dd>
            </div>
            <div>
              <dt>单轮额度上限</dt>
              <dd>{rate ? money(rate) : '未配置'}</dd>
            </div>
          </dl>
          <p className="au-note" data-caution={lower || matched || shortage}>
            {matched
              ? '当前实测已达到目标。'
              : lower
                ? '预算比轮次上限更早用尽。'
                : capacity === 0
                  ? '授权轮次已用尽。'
                  : '达标时停止新增草稿。'}
            {shortage ? '当前常驻模型数量不足，无法自动通过评审。' : ''}
            {a?.state === 'paused' ? '调整后仍暂停，恢复授权后生效。' : '超出范围或意见分歧时通知你介入。'}
          </p>
          <p>预留和已用额度均按服务器上限计算，不代表真实支出。</p>
        </aside>
      </div>
      <footer>
        {note && (
          <p role="alert">
            <CircleAlert size={14} />
            {note}
          </p>
        )}
        <label className="au-toggle">
          <input
            type="checkbox"
            aria-label="已核对自主授权范围"
            checked={acknowledged}
            disabled={busy || !!blocker}
            onChange={(e) => accept(e.target.checked ? current : '')}
          />
          已核对范围，同意在限额内自动提交 ACCS 草稿
        </label>
        <div className="au-actions">
          <button className="ps-button" type="button" onClick={onClose}>
            {busy ? '关闭' : '取消'}
          </button>
          <button
            className="ps-button ps-primary"
            type="button"
            disabled={!acknowledged || busy || !!blocker || !settings || shortage}
            onClick={save}
          >
            {busy ? <LoaderCircle size={15} className="au-loading" /> : <ShieldCheck size={15} />}
            {a ? '确认调整' : '确认并开启'}
          </button>
        </div>
      </footer>
    </Modal>
  );
}
