import { useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Atom,
  ChevronDown,
  CircleAlert,
  FileCheck2,
  GitFork,
  LoaderCircle,
  LockKeyhole,
  Orbit,
  Radio,
  ShieldCheck,
  Users,
  Wallet,
  Waypoints,
} from 'lucide-react';
import { Modal } from '../components/ui/Modal';
import { MoleculeView } from '../components/MoleculeView';
import { outcomeMetrics } from './outcome-data';
import { parseCampaign, campaignExamples } from './campaign-intent';
import type { CampaignInput } from './campaign-types';
import type { StationInfo } from './station-types';

import './campaign-launch.css';

interface Props {
  text: string;
  info: StationInfo;
  busy: boolean;
  error?: string;
  onClose: () => void;
  onStart: (input: CampaignInput) => void;
}

function money(fen: number) {
  return (
    '¥' +
    (fen / 100).toLocaleString('zh-CN', {
      minimumFractionDigits: fen % 100 ? 2 : 0,
      maximumFractionDigits: 2,
    })
  );
}
function access(info: StationInfo) {
  if (!info.enabled) return '当前工作台未启用服务器值守。可在本机预览目标，尚不能发起研究。';
  if (!info.authenticated) return '请先登录值守台，登录后核对可用模型、预算与授权上限。';
  if (!info.canApprove) return '当前仅有查看权限。请使用审核口令登录后授权。';
  if (!info.accs || !info.submissionEnabled)
    return '企业草稿通道未配置。请联系管理员核对 ACCS 读取及草稿创建权限。';
  if (!info.roundCents) return '缺少每份草稿的预算上限，请联系管理员配置。';
  if (!info.models?.length) return '没有可用的常驻评审模型，请联系管理员配置。';
  if (!info.campaignsEnabled) return '服务器未启用自主研究，请联系管理员。';
}
const options = (count: number) =>
  Array.from({ length: count }, (_, i) => (
    <option value={i + 1} key={i}>
      {i + 1}
    </option>
  ));

function Funding({
  rate,
  budget,
  count,
  slots,
}: {
  rate?: number;
  budget?: number;
  count: number;
  slots: number;
}) {
  const known = !!rate && !!budget;
  return (
    <section className="cg-funding" aria-label="预算预览">
      <div className="cg-row">
        <b>
          <Wallet size={15} />
          总预算
        </b>
        <strong>{budget ? money(budget) : '—'}</strong>
      </div>
      <div className="cg-cells" aria-hidden="true">
        {Array.from({ length: slots }, (_, i) => (
          <i key={i} data-funded={known && i < count} />
        ))}
      </div>
      <dl>
        <div>
          <dt>每份预留上限</dt>
          <dd>{rate ? money(rate) : '待配置'}</dd>
        </div>
        <div>
          <dt>预算与范围内最多可提交</dt>
          <dd>{known ? count + ' 份草稿' : '待核对'}</dd>
        </div>
        <div>
          <dt>合计预留上限</dt>
          <dd>{known ? money(count * rate) : '—'}</dd>
        </div>
      </dl>
      <p>{known ? '亮色格代表预算可覆盖的草稿数。' : ''}授权额度不代表真实支出。</p>
    </section>
  );
}

function Roster({ info }: { info: StationInfo }) {
  const models = info.models ?? [];
  return (
    <section className="cg-roster" aria-label="常驻模型">
      <div className="cg-row">
        <b>
          <Users size={15} />
          评审团队
        </b>
        <small>{models.length ? models.length + ' 个模型可选' : '待配置'}</small>
      </div>
      {models.length > 0 && (
        <>
          <div className="cg-models">
            {models.map((m) => (
              <span key={m.id} title={m.model}>
                <b>{m.id}</b>
                {m.model}
              </span>
            ))}
          </div>
          <p>
            每代按研究目标和模型能力选择
            {models.length === 1 ? ' 1 位' : ' 1–' + Math.min(3, models.length) + ' 位'}成员。
          </p>
        </>
      )}
    </section>
  );
}

export function CampaignLaunch({ text, info, busy, error, onStart, onClose }: Props) {
  const [draft, setDraft] = useState(text);
  const [rounds, setRounds] = useState<number>();
  const [parallel, setParallel] = useState<number>();
  const [checked, ack] = useState('');
  const [requested, lock] = useState(false);
  const guard = useRef(false);
  const preview = useRef<HTMLElement>(null);
  const parsed = useMemo(() => parseCampaign(draft), [draft]);
  const target = parsed.target;
  const spec = 'problem' in parsed ? undefined : parsed;
  const rate = info.roundCents;
  const capacity = spec && rate ? Math.floor(spec.budgetCents / rate) : 0;
  const maxRounds = spec?.maxRounds ?? rounds ?? Math.min(8, Math.max(1, capacity));
  const width = spec?.width ?? parallel ?? Math.min(2, Math.max(1, capacity));
  const slots = width * maxRounds;
  const count = Math.min(capacity, slots);
  const metric = spec && outcomeMetrics[spec.metric];
  const limit =
    spec && metric
      ? metric.label +
        (spec.goal.operator === 'gte' ? ' ≥ ' : ' ≤ ') +
        spec.goal.value +
        (metric.unit === '%' ? '%' : metric.unit === 'min' ? ' 分钟' : ' 元')
      : '等待识别指标';
  const issue = access(info);
  const problem =
    'problem' in parsed
      ? parsed.problem
      : rate && !capacity
        ? '预算不足以预留首份草稿，至少需要 ' + money(rate) + '。'
        : '';
  const ready = !!spec && !issue && !problem;
  const disabled = busy || requested;
  const version = JSON.stringify([draft, rate, maxRounds, width, info.models, info.campaignProvider]);
  const accepted = checked === version;
  function edit(value: string) {
    ack('');
    setDraft(value);
  }
  function start() {
    if (!spec || !accepted || !ready || disabled || guard.current) return;
    guard.current = true;
    lock(true);
    const { smiles, name } = spec.target;
    // The server receives an explicit, finite mandate. No raw free text,
    // chat history, pasted URLs, gateway details or example-only metadata.
    onStart({
      target: { smiles, name },
      metric: spec.metric,
      goal: spec.goal,
      budgetCents: spec.budgetCents,
      maxRounds,
      width,
    });
  }
  return (
    <Modal
      open
      onClose={onClose}
      title="自主研究授权"
      className="ps-dialog cg-launch"
      description="输入一个分子、可核对的实测目标和预算。确认后服务器可自主组队、生成候选、提交 ACCS 草稿并持续跟踪。"
    >
      <div className="cg-scroll">
        <div className="cg-main">
          <section className="cg-intent">
            <div className="cg-row">
              <b>
                <Waypoints size={15} />
                研究目标与预算
              </b>
              <small>
                <LockKeyhole size={12} />
                仅在本机解析
              </small>
            </div>
            <textarea
              aria-label="研究目标与预算"
              value={draft}
              onChange={(e) => edit(e.target.value)}
              rows={3}
              disabled={disabled}
              placeholder={campaignExamples[0]}
              autoComplete="off"
              spellCheck={false}
            />
            {!draft.trim() && (
              <div className="cg-examples">
                <small>填入示例</small>
                {campaignExamples.map((sample, i) => (
                  <button
                    type="button"
                    disabled={disabled}
                    key={sample}
                    title={sample}
                    onClick={() => edit(sample)}
                  >
                    {['收率目标', 'SMILES', '限定轮次'][i]}
                  </button>
                ))}
              </div>
            )}
            {problem && (
              <p className="cg-issue" role="status">
                <CircleAlert size={14} />
                {problem}
              </p>
            )}
            <button
              type="button"
              className="cg-jump"
              onClick={() => {
                preview.current?.focus({ preventScroll: true });
                preview.current?.scrollIntoView({
                  block: 'start',
                  behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
                });
              }}
            >
              核对预算与模型
              <ChevronDown size={13} />
            </button>
          </section>
          <section className="cg-structure" data-ready={!!target} aria-label="研究结构预览">
            <div className="cg-orbit">
              <svg
                className="cg-reticle"
                viewBox="0 0 100 100"
                fill="none"
                stroke="currentColor"
                aria-hidden="true"
              >
                <circle cx="50" cy="50" r="49" strokeWidth=".55" strokeDasharray="1.3 1.8" opacity=".54" />
                <circle cx="50" cy="50" r="41" strokeWidth=".5" opacity=".24" fill="var(--ps-plate)" />
              </svg>
              {target ? (
                <MoleculeView smiles={target.smiles} width={200} height={126} />
              ) : (
                <Atom size={45} strokeWidth={1.15} />
              )}
            </div>
            <div className="cg-target">
              <small>{target?.formula || '单分子结构'}</small>
              <h3>{target?.name || '等待识别目标'}</h3>
              {target ? <code>{target.smiles}</code> : <p>可用内置分子名称，或直接写单分子 SMILES。</p>}
              <strong>{limit}</strong>
            </div>
          </section>
          <section className="cg-limits">
            <div className="cg-row">
              <b>
                <GitFork size={15} />
                授权范围
              </b>
              <small>
                {info.campaignProvider === 'intranet'
                  ? '内网路线服务'
                  : info.campaignProvider === 'local'
                    ? '服务器本机路线模型'
                    : '推理服务待核对'}
              </small>
            </div>
            <div className="cg-bound">
              <label>
                最大代数 <small>含首轮</small>
                <select
                  aria-label="最大代数"
                  value={maxRounds}
                  disabled={disabled || !spec || !!spec.maxRounds}
                  onChange={(e) => {
                    ack('');
                    setRounds(Number(e.target.value));
                  }}
                >
                  {options(8)}
                </select>
              </label>
              <label>
                每代并行上限 <small>份草稿</small>
                <select
                  aria-label="每代并行上限"
                  value={width}
                  disabled={disabled || !spec || !!spec.width}
                  onChange={(e) => {
                    ack('');
                    setParallel(Number(e.target.value));
                  }}
                >
                  {options(3)}
                </select>
              </label>
            </div>
            <p>
              {spec?.maxRounds || spec?.width ? '文字中明确的上限请在原句修改。' : ''}
              每代在限定范围内探索不同结构。达标或用尽额度时停止新增草稿。
            </p>
          </section>
        </div>
        <aside className="cg-side" aria-label="预算与模型" tabIndex={-1} ref={preview}>
          <Funding budget={spec?.budgetCents} rate={rate} count={count} slots={slots} />
          <Roster info={info} />
          <section className="cg-policy">
            <b>
              <ShieldCheck size={15} />
              一次授权，持续值守
            </b>
            <div>
              <Orbit size={15} />
              按目标选择路线并核对逐步来源
            </div>
            <div>
              <FileCheck2 size={15} />
              仅创建草稿，不排程或启动设备
            </div>
            <div>
              <Radio size={15} />
              {info.webhook ? '需要介入时通知至内网网关' : '需要介入时发送站内通知'}
            </div>
            <p>确认后，结构和目标将交给值守服务器处理。关闭浏览器后任务继续。</p>
          </section>
        </aside>
      </div>
      <footer>
        {(issue || error) && (
          <p className="cg-issue" role="alert">
            <CircleAlert size={14} />
            {error || issue}
          </p>
        )}
        {!issue && (
          <label className="cg-ack">
            <input
              aria-label="已核对研究目标与授权范围"
              type="checkbox"
              disabled={disabled || !ready}
              checked={accepted}
              onChange={(e) => ack(e.target.checked ? version : '')}
            />
            已核对研究目标与授权范围，同意限额内自动创建草稿
          </label>
        )}
        <div className="cg-buttons">
          <button className="ps-button" type="button" onClick={onClose}>
            {!info.authenticated && info.enabled ? '返回值守台登录' : disabled || issue ? '关闭' : '取消'}
          </button>
          <button
            type="button"
            className="ps-button ps-primary"
            disabled={disabled || !ready || !accepted}
            onClick={start}
          >
            {busy ? <LoaderCircle className="cg-spin" size={15} /> : <ArrowRight size={15} />}
            {busy ? '正在登记授权' : requested ? '已发送，请核对状态' : '确认并启动研究'}
          </button>
        </div>
      </footer>
    </Modal>
  );
}
