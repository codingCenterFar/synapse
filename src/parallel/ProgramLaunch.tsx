import { useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Boxes,
  ChevronDown,
  CircleAlert,
  Compass,
  Crosshair,
  FileCheck2,
  GitBranch,
  LoaderCircle,
  LockKeyhole,
  Network,
  ShieldCheck,
  Sparkles,
  Users,
  Wallet,
} from 'lucide-react';
import { Modal } from '../components/ui/Modal';
import type { ProgramInput } from './program-types';
import type { StationInfo } from './station-types';
import type { LoopMetric } from './loop-types';
import { outcomeMetrics } from './outcome-data';
import { parseProgram, programExamples } from './program-intent';
import './program-launch.css';

interface Props {
  selection?: import('../frontier/types').Handoff;
  text: string;
  info: StationInfo;
  busy: boolean;
  error?: string;
  onStart: (input: ProgramInput) => void;
  onClose: () => void;
}
type Criterion = {
  metric: LoopMetric;
  operator: ProgramInput['goal']['operator'];
  raw: string;
};
const metricKeys = Object.keys(outcomeMetrics) as LoopMetric[];
const unit = (metric: LoopMetric) => ({ yield: '%', purity: '%', cost: '元', duration: '分钟' })[metric];
const money = (cents: number) =>
  '¥' +
  (cents / 100).toLocaleString('zh-CN', {
    minimumFractionDigits: cents % 100 ? 2 : 0,
    maximumFractionDigits: 2,
  });
function access(info: StationInfo) {
  if (!info.enabled) return '服务器值守未启用，当前只能预览授权范围。';
  if (!info.authenticated) return '请登录值守台，核对每份额度和可用模型。';
  if (!info.canApprove) return '仅有查看权限。请使用审核口令登录后授权。';
  if (!info.accs || !info.submissionEnabled) return '请管理员核对 ACCS 读取和草稿创建通道。';
  if (!info.roundCents) return '服务器未设置每份草稿的预留上限。';
  if (!info.models?.length) return '请管理员配置常驻模型。';
  if (!info.programsEnabled || !info.campaignsEnabled) return '服务器尚未启用方向探索或自主研究。';
}
function readValue(metric: LoopMetric, raw: string) {
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(raw)) return;
  const val = Number(raw);
  if (!Number.isFinite(val) || val > Number.MAX_SAFE_INTEGER || (val === 0 && /[1-9]/.test(raw))) return;
  if (unit(metric) === '%' && val > 100) return;
  if (metric === 'cost' && ((raw.split('.')[1]?.length ?? 0) > 2 || val > 100_000_000)) return;
  return val;
}
function ScopeFlow({ projects }: { projects: number }) {
  const nodes = Array.from({ length: projects }, (_, i) => 42 + (i - (projects - 1) / 2) * 24);
  return (
    <div className="pg-map" aria-label="授权后流程示意">
      <svg viewBox="0 0 320 84" aria-hidden="true" fill="none">
        <g className="pg-links">
          <path d="M 36 42 H 194" />
          {nodes.map((y) => (
            <path key={y} d={'M 194 42 C 240 42, 238 ' + y + ', 288 ' + y} />
          ))}
        </g>
        <g className="pg-signals" strokeDasharray="2 14">
          <path d="M 36 42 H 194" />
          {nodes.map((y) => (
            <path key={y} d={'M 194 42 C 240 42, 238 ' + y + ', 288 ' + y} />
          ))}
        </g>
        {[BookOpen, Sparkles, Boxes].map((Icon, i) => (
          <g transform={'translate(' + (35 + i * 81) + ' 42)'} key={i}>
            <circle r={22} className="pg-halo" />
            <circle r={17} className="pg-hub" />
            <Icon size={16} x={-8} y={-8} />
          </g>
        ))}
        {nodes.map((y) => (
          <g transform={'translate(286 ' + y + ')'} key={y}>
            <circle r={10} className="pg-hub" />
            <GitBranch size={12} x={-6} y={-6} />
          </g>
        ))}
      </svg>
      <div>
        <span>离线检索</span>
        <span>形成假设</span>
        <span>筛选候选</span>
        <span>立项跟踪</span>
      </div>
    </div>
  );
}
function Limits({
  info,
  budget,
  projects,
  rounds,
}: {
  info: StationInfo;
  budget?: number;
  projects: number;
  rounds: number;
}) {
  const rate = info.roundCents;
  const slots = projects * rounds;
  const count = budget && rate ? Math.min(slots, Math.floor(budget / rate)) : undefined;
  return (
    <section className="pg-fund">
      <div className="pg-line">
        <b>
          <Wallet size={15} />
          共享总预算
        </b>
        <strong>{budget ? money(budget) : '—'}</strong>
      </div>
      <div className="pg-bar" aria-hidden="true">
        {Array.from({ length: slots }, (_, i) => (
          <i key={i} data-active={i < (count ?? 0)} />
        ))}
      </div>
      <dl>
        <div>
          <dt>每份预留上限</dt>
          <dd>{rate ? money(rate) : '待配置'}</dd>
        </div>
        <div>
          <dt>全部项目合计最多</dt>
          <dd>{count !== undefined ? count + ' 份草稿' : '待核对'}</dd>
        </div>
        <div>
          <dt>合计预留上限</dt>
          <dd>{count !== undefined && rate ? money(count * rate) : '—'}</dd>
        </div>
      </dl>
      <p>亮色格表示预算可覆盖的草稿。含各项目首轮，额度在所有项目间共享，不代表实际支出。</p>
    </section>
  );
}

export function ProgramLaunch({ text, info, busy, error, onClose, onStart, selection }: Props) {
  const [draft, edit] = useState(text);
  const [manual, setManual] = useState<Criterion>();
  const [projects, setProjects] = useState<number>();
  const [rounds, setRounds] = useState<number>();
  const [approval, ack] = useState('');
  const [requested, lock] = useState(false);
  const gate = useRef(false);
  const side = useRef<HTMLElement>(null);
  const ceiling = selection ? Math.min(3, selection.names.length) : 3;
  const parsed = useMemo(() => {
    if (!selection) return parseProgram(draft);
    if (!/^\d+(?:\.\d{1,2})?$/.test(draft.trim())) return { problem: '请填写总预算，精确到分。' };
    const budgetCents = Math.round(Number(draft) * 100);
    if (budgetCents < 1 || budgetCents > 1e10) return { problem: '请核对共享总预算。' };
    return {
      topic: selection.title,
      budgetCents,
      suggested: true,
      metric: 'yield' as const,
      goal: { operator: 'gte' as const, value: 80 },
      maxProjects: undefined,
      maxRounds: undefined,
    };
  }, [draft, selection]);
  const spec = 'problem' in parsed ? undefined : parsed;
  const automatic: Criterion = {
    metric: selection?.suggestion?.metric ?? spec?.metric ?? 'yield',
    operator: selection?.suggestion?.operator ?? spec?.goal.operator ?? 'gte',
    raw: String(selection?.suggestion?.value ?? spec?.goal.value ?? 80),
  };
  const criterion = manual ?? automatic;
  const { metric, operator, raw } = criterion;
  const goal = readValue(metric, raw);
  const proposed = !manual && !!spec?.suggested;
  const rate = info.roundCents,
    capacity = spec && rate ? Math.floor(spec.budgetCents / rate) : 0;
  const maxProjects = spec?.maxProjects ?? projects ?? Math.min(ceiling, 2, Math.max(1, capacity));
  const maxRounds = spec?.maxRounds ?? rounds ?? Math.min(8, Math.max(1, capacity));
  const label =
    outcomeMetrics[metric].label + (operator === 'gte' ? ' ≥ ' : ' ≤ ') + (goal ?? '—') + unit(metric);
  const issue = access(info);
  const problem =
    'problem' in parsed
      ? parsed.problem
      : goal === undefined
        ? unit(metric) === '%'
          ? '请输入 0 至 100 的百分比。'
          : metric === 'cost'
            ? '请填写非负金额，单位为元，最多两位小数。'
            : '请输入非负分钟数。'
        : rate && !capacity
          ? '预算不足以支持一份草稿，请核对每份上限 ' + money(rate) + '。'
          : '';
  const version = JSON.stringify([
    draft,
    criterion,
    maxRounds,
    maxProjects,
    rate,
    info.models,
    info.campaignProvider,
  ]);
  const accepted = approval === version;
  const ready = !issue && !problem && !!spec;
  const disabled = busy || requested;
  function change(next: Partial<Criterion>) {
    ack('');
    setManual({ ...criterion, ...next });
  }
  function modify(next: string) {
    ack('');
    edit(next);
    // Explicit outcome edits in the sentence take precedence. A budget edit
    // alone should not silently reset a hand-tuned suggestion.
    if (manual && !selection) {
      const changed = parseProgram(next);
      if (
        !('problem' in changed) &&
        !changed.suggested &&
        (spec?.suggested ||
          spec?.metric !== changed.metric ||
          spec.goal.value !== changed.goal.value ||
          spec.goal.operator !== changed.goal.operator)
      )
        setManual(undefined);
    }
  }
  function start() {
    if (!ready || !accepted || !spec || goal === undefined || disabled || gate.current) return;
    gate.current = true;
    lock(true);
    onStart({
      topic: spec.topic,
      budgetCents: spec.budgetCents,
      metric,
      goal: { value: goal, operator },
      maxProjects,
      maxRounds,
    });
  }
  return (
    <Modal
      open
      onClose={onClose}
      title="研究方向授权"
      className="ps-dialog pg-launch"
      description="无需先选定分子。确认后，智能体从内网离线资料出发，筛选候选、并行立项并持续跟踪。"
    >
      <div className="pg-scroll">
        <div className="pg-main">
          <section className="pg-intent">
            <div className="pg-line">
              <b>
                <Compass size={16} />
                研究方向与总预算
              </b>
              <small>
                <LockKeyhole size={12} />
                本机解析
              </small>
            </div>
            {selection ? (
              <>
                <h3>{selection.title}</h3>
                <p>{selection.names.join(' · ')}</p>
                <label>
                  总预算（元）
                  <input
                    className="pg-amount"
                    placeholder="填写总额"
                    aria-label="发现方向总预算"
                    inputMode="decimal"
                    value={draft}
                    onChange={(e) => modify(e.target.value)}
                    disabled={disabled}
                  />
                </label>
                <p>
                  确认后将 {selection.seed.sources.length}{' '}
                  条标准化资料（含正文和暂存记录）发送给本站复算。原文件不发送。来源与候选摘要对站内成员可见。
                </p>
              </>
            ) : (
              <textarea
                aria-label="研究方向与总预算"
                autoComplete="off"
                spellCheck={false}
                rows={2}
                disabled={disabled}
                value={draft}
                placeholder={programExamples[0]}
                onChange={(e) => modify(e.target.value)}
              />
            )}
            {!selection && !draft.trim() && (
              <div className="pg-examples">
                <small>试填方向</small>
                {programExamples.map((q, i) => (
                  <button key={q} type="button" title={q} disabled={disabled} onClick={() => modify(q)}>
                    {['芳香酯', '酰胺类', '芳香醚'][i]}
                  </button>
                ))}
              </div>
            )}
            {problem && draft.trim() && (
              <p className="pg-issue" role="status">
                <CircleAlert size={14} />
                {problem}
              </p>
            )}
            <button
              type="button"
              className="pg-jump"
              onClick={() => {
                side.current?.focus({ preventScroll: true });
                side.current?.scrollIntoView({
                  block: 'start',
                  behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
                });
              }}
            >
              查看方向与共享预算
              <ChevronDown size={13} />
            </button>
          </section>
          <section className="pg-goal" data-suggested={proposed}>
            <div className="pg-line">
              <b>
                <Crosshair size={15} />
                达标条件
              </b>
              <small>{manual ? '已手动调整' : spec && !proposed ? '从原句识别' : '建议指标'}</small>
            </div>
            <div className="pg-fields">
              <label>
                评审指标
                <select
                  aria-label="评审指标"
                  disabled={disabled}
                  value={metric}
                  onChange={(e) => {
                    const next = e.target.value as LoopMetric;
                    change({ metric: next, operator: outcomeMetrics[next].operator, raw: '' });
                  }}
                >
                  {metricKeys.map((k) => (
                    <option key={k} value={k}>
                      {outcomeMetrics[k].label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                目标方向
                <select
                  aria-label="目标方向"
                  disabled={disabled}
                  value={operator}
                  onChange={(e) => change({ operator: e.target.value as Criterion['operator'] })}
                >
                  <option value="gte">≥ 至少</option>
                  <option value="lte">≤ 至多</option>
                </select>
              </label>
              <label>
                目标值
                <span className="pg-value">
                  <input
                    type="text"
                    aria-label="目标值"
                    autoComplete="off"
                    inputMode="decimal"
                    disabled={disabled}
                    value={raw}
                    onChange={(e) => change({ raw: e.target.value })}
                  />
                  <span>{unit(metric)}</span>
                </span>
              </label>
            </div>
            <p>
              {selection?.suggestion && !manual
                ? '建议门槛来自该方向历史读数的区间中点，可修改。单次达标不等于假设得到验证。'
                : proposed || (!spec && !manual)
                  ? '收率 ≥ 80% 是可修改的建议值，尚未经文献或实测验证。'
                  : manual
                    ? '授权以此栏为准。'
                    : '请核对原句中的指标和单位。'}
              任一项目实测达标，整个方向停止追加草稿。
            </p>
          </section>
          <section className="pg-limits">
            <div className="pg-line">
              <b>
                <Network size={15} />
                探索范围
              </b>
              <small>含首轮</small>
            </div>
            <div className="pg-pair">
              <label>
                并行项目上限
                <select
                  aria-label="并行项目上限"
                  value={maxProjects}
                  disabled={disabled || !!spec?.maxProjects}
                  onChange={(e) => {
                    ack('');
                    setProjects(Number(e.target.value));
                  }}
                >
                  {[1, 2, 3].slice(0, ceiling).map((i) => (
                    <option key={i} value={i}>
                      {i} 项
                    </option>
                  ))}
                </select>
              </label>
              <label>
                每项目最大代数
                <select
                  aria-label="每项目最大代数"
                  value={maxRounds}
                  disabled={disabled || !!spec?.maxRounds}
                  onChange={(e) => {
                    ack('');
                    setRounds(Number(e.target.value));
                  }}
                >
                  {Array.from({ length: 8 }, (_, i) => (
                    <option key={i + 1} value={i + 1}>
                      {i + 1} 代
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p>
              {spec?.maxProjects || spec?.maxRounds ? '原句指定的上限可直接在原文修改。' : ''}
              {selection ? '只对选中设计重新核对路线与逐步来源。' : '只使用内网题录及候选索引。'}
              资料不匹配或遇关键分歧时暂停，等待你介入。
            </p>
          </section>
        </div>
        <aside tabIndex={-1} className="pg-side" ref={side} aria-label="方向与额度预览">
          <section className="pg-plan">
            <div className="pg-line">
              <small>方向预览</small>
              <small>流程示意 · 尚未启动</small>
            </div>
            <h3>{spec?.topic || '等待填写研究方向'}</h3>
            <ScopeFlow projects={maxProjects} />
          </section>
          <Limits info={info} budget={spec?.budgetCents} projects={maxProjects} rounds={maxRounds} />
          <section className="pg-access">
            <div>
              <Users size={14} />
              {info.models?.length ? info.models.length + ' 个常驻模型' : '常驻模型待核对'} ·{' '}
              {info.campaignProvider === 'intranet'
                ? '内网路线服务'
                : info.campaignProvider === 'local'
                  ? '服务器本机路线模型'
                  : '路线服务待核对'}
            </div>
            <div>
              <FileCheck2 size={14} />
              仅创建 ACCS 草稿，不排程或启动设备。
            </div>
          </section>
        </aside>
      </div>
      <footer>
        {(issue || error) && (
          <p role="alert" className="pg-issue">
            <CircleAlert size={14} />
            {error || issue}
          </p>
        )}
        {!issue && (
          <label className="pg-ack">
            <input
              type="checkbox"
              aria-label="已核对方向与共享预算"
              checked={accepted}
              disabled={!ready || disabled}
              onChange={(e) => ack(e.target.checked ? version : '')}
            />
            <span>
              已核对方向与共享预算，同意按<strong>{label}</strong>自动创建草稿
            </span>
          </label>
        )}
        <div className="pg-buttons">
          <button type="button" className="ps-button" onClick={onClose}>
            {disabled || issue ? '关闭' : '取消'}
          </button>
          <button
            type="button"
            className="ps-button ps-primary"
            disabled={!ready || disabled || !accepted}
            onClick={start}
          >
            {busy ? <LoaderCircle className="pg-spin" size={15} /> : <ShieldCheck size={15} />}
            {busy ? '正在登记授权' : requested ? '已发送，请核对状态' : '确认并启动探索'}
          </button>
        </div>
      </footer>
    </Modal>
  );
}
