import { useState, useEffect, useMemo } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  CircleAlert,
  ClipboardCheck,
  Database,
  FlaskConical,
  GitBranch,
  History,
  Link2,
  Network,
  Pause,
  Play,
  Plus,
  RefreshCw,
  ScanLine,
  ShieldCheck,
  Unlink,
  X,
} from 'lucide-react';
import { Modal } from '../components/ui/Modal';
import { useWorkflow } from '../workflow/store';
import { retain } from '../assistant/mission/handoff';
import { useLoops, seedFromPlan } from './loop-store';
import { comparisonOf, stateLabel, resultLabel } from './loop-policy';
import { policy, seedsFor } from './loop-research';
import { WatchDialog } from './WatchDialog';
import { outcomeMetrics } from './outcome-data';
import { useEvolution } from './evolution-book';
import { useTrial } from './evolution-runner';
import { directions, type LoopStage, type LoopVisual, type LoopWatch, type Direction } from './loop-types';
import type { ParallelProject } from './types';
import type { MoleculeExample } from '../types';
import { names, stages, reading } from './spatial-loop';
import './loop-desk.css';
const time = (at: number) =>
  new Date(at).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
export function visualFor(w: LoopWatch | undefined, target?: MoleculeExample): LoopVisual {
  const metric = w?.binding.metric ?? 'yield',
    goal = w?.seed?.goal.target ?? target;
  return {
    experimentId: w?.latest.experimentId ?? 0,
    code: w?.latest.code ?? '待绑定',
    batchId: w?.batch ?? null,
    status: w?.latest.status ?? '未绑定',
    phase: w?.phase ?? 'watching',
    paused: !!w?.paused,
    steps: w?.latest.steps ?? [],
    stepTotal: w?.latest.stepTotal ?? null,
    metric,
    unit: outcomeMetrics[metric].unit,
    expected: w?.locked?.value,
    tolerance: w?.locked?.tolerance,
    actual: w?.reading?.value,
    delta: w ? comparisonOf(w).delta : undefined,
    goal: w?.binding.goal?.value,
    team: w?.team ?? [],
    direction: w?.decision ? directions[w.decision] : undefined,
    draft: w?.plan ? { steps: w.plan.target.steps, title: w.plan.run.draft!.name } : undefined,
    smiles: goal?.smiles,
    name: goal?.name,
  };
}
export function stageFor(w?: LoopWatch): LoopStage {
  if (!w) return 'experiment';
  if (w.plan || w.phase === 'planning') return 'proposal';
  if (w.phase === 'reviewing' || (w.phase === 'blocked' && w.team.length)) return 'review';
  return w.reading ? 'evidence' : 'experiment';
}
export function explainWatch(w: LoopWatch) {
  return [
    'ACCS #' +
      w.latest.experimentId +
      ' · ' +
      w.latest.status +
      ' · ' +
      (w.paused ? '已暂停' : stateLabel[w.phase]),
    w.problem,
    w.reading
      ? outcomeMetrics[w.binding.metric].label +
        '实测 ' +
        reading(w.reading.value, w.reading.unit) +
        '。' +
        comparisonOf(w).description
      : resultLabel[w.latest.resultState],
    w.reason,
    w.summary,
    w.decision ? '下一轮 · ' + directions[w.decision] : '',
    w.plan ? '已生成 ' + w.plan.target.steps + ' 步评审草稿，未经实验验证。' : '',
  ]
    .filter(Boolean)
    .join('\n');
}
export type BindingIntent = { experiment?: number; parent?: string };
interface Props {
  project?: ParallelProject;
  selected: string;
  stage: LoopStage;
  step?: string;
  focusStep: (id: string) => void;
  pick: (s: LoopStage) => void;
  intent?: BindingIntent;
  setup: (v?: BindingIntent) => void;
  back: () => void;
  openLab: () => void;
}
function Overview({ w }: { w: LoopWatch }) {
  const op = w.binding.goal,
    m = w.binding.metric,
    forecast = w.locked;
  const c = comparisonOf(w);
  return (
    <div className="cl-evidence" data-alert={c.deviation}>
      <header>
        <ScanLine size={15} />
        {outcomeMetrics[m].label}对照
        <small>
          {w.reading
            ? c.deviation
              ? '需复盘'
              : c.delta !== undefined || c.missed !== undefined
                ? '已核对'
                : '仅实测'
            : '待实测'}
        </small>
      </header>
      <div className="cl-pair">
        <span>
          事前预测<b>{forecast ? reading(forecast.value, forecast.unit) : '—'}</b>
        </span>
        <ArrowRight size={18} />
        <span>
          ACCS 实测<b>{w.reading ? reading(w.reading.value, w.reading.unit) : '—'}</b>
        </span>
      </div>
      <p>{c.description}</p>
      {op && (
        <small>
          判定目标 {op.operator === 'gte' ? '≥' : '≤'} {reading(op.value, outcomeMetrics[m].unit)}
        </small>
      )}
    </div>
  );
}
export function LoopDesk({
  project,
  selected,
  stage,
  step,
  focusStep,
  pick,
  intent,
  setup,
  back,
  openLab,
}: Props) {
  const state = useLoops(),
    w = state.items.find((x) => x.id === state.selected) ?? state.items[0];
  const [confirm, setConfirm] = useState<{
    kind: 'detach' | 'keep' | 'sync' | 'rerun';
    id: string;
    revision?: string;
    plan?: string;
  }>();
  const [error, showError] = useState(''),
    [mode, selectMode] = useState<Direction | 'Auto'>('Auto');
  const sources = useMemo(() => seedsFor(project), [project]);
  const parent = state.items.find((x) => x.id === intent?.parent);
  const seeds = parent?.plan ? [seedFromPlan(parent.plan)] : intent?.parent ? [] : sources;
  const history = useEvolution((s) => s.book.outcomes);
  const trial = useTrial();
  const current = seeds.find((s) => s.target.branch === selected) ?? seeds[0];
  const snapshot = w?.latest,
    plan = w?.plan,
    latest = w?.reading,
    forecast = w?.locked;
  const running = w && ['reviewing', 'planning'].includes(w.phase);
  const loading = !!w && state.fetching.includes(w.id);
  const disabled = !w || w.paused || !!w.problem;
  const switched = w?.id;
  useEffect(() => {
    selectMode('Auto');
    showError('');
    setConfirm(undefined);
  }, [switched]);
  const prompt = (kind: 'detach' | 'keep' | 'sync' | 'rerun') =>
    w && setConfirm({ kind, id: w.id, revision: latest?.updateId, plan: plan?.id });
  const review = () => {
    if (w) {
      showError('');
      pick('review');
      void state.review(w.id, mode);
    }
  };
  const [checking, setChecking] = useState(false);
  const act = async () => {
    if (!w || !confirm) return;
    showError('');
    try {
      if (w.id !== confirm.id || latest?.updateId !== confirm.revision || plan?.id !== confirm.plan)
        throw Error('记录已更新，需重新核对。');
      if (confirm.kind === 'detach') state.detach(w.id);
      else if (disabled) throw Error('请先恢复有效的跟踪连接。');
      else if (confirm.kind === 'sync') state.sync(w.id, true);
      else if (confirm.kind === 'rerun') review();
      else if (plan) {
        if (loading || checking) throw Error('正在核对企业最新记录。');
        setChecking(true);
        await state.refresh(w.id);
        const store = useLoops.getState(),
          fresh = store.items.find((x) => x.id === confirm.id);
        if (
          !fresh ||
          fresh.id !== store.selected ||
          fresh.paused ||
          fresh.problem ||
          fresh.plan?.id !== plan.id ||
          fresh.reading?.updateId !== confirm.revision
        )
          throw Error('企业记录已变化或不可用，未打开旧方案。');
        const { run } = plan;
        const receipt = retain(run.result!, run.ranking!.chosen!, run.draft, plan.options);
        if (!receipt.draftId) throw Error('实验草稿未能保留。');
        state.approve(w.id, receipt.draftId);
        setChecking(false);
        setConfirm(undefined);
        openLab();
        return;
      }
    } catch (e) {
      showError(e instanceof Error ? e.message : '无法处理当前任务。');
    }
    setChecking(false);
    setConfirm(undefined);
  };
  function visit(id: string) {
    const message = useWorkflow.getState().openDraft(id);
    if (message) showError(message);
    else openLab();
  }
  const titles = {
    detach: '解除跟踪',
    keep: '保留并打开草稿',
    sync: '替代原实测记录',
    rerun: '调整复盘方向',
  };
  return (
    <div className="cl-desk" data-phase={w?.phase ?? 'unbound'}>
      <header className="cl-head">
        <Database size={17} />
        <div>
          <strong>ACCS 实验闭环</strong>
          <small>{w ? '最近核对 ' + time(w.checkedAt) : '只读连接 · 审核后交接'}</small>
        </div>
        {w && (
          <button className="ps-button" title="关联另一项实验" type="button" onClick={() => setup({})}>
            <Plus size={14} />
            绑定
          </button>
        )}
      </header>
      {state.warning && (
        <p role="alert" className="ps-error">
          {state.warning}
        </p>
      )}
      {!w || !snapshot ? (
        <div className="cl-empty">
          <div className="cl-icon">
            <FlaskConical size={31} />
          </div>
          <h2>让实测结果驱动下一轮</h2>
          <p>
            {current
              ? '已取得 ' + seeds.length + ' 个可关联的研究分支。请选择实验号并核对版本和批次。'
              : '先完成一轮本机或内网路线研究，再将已生成草稿的分支与具体企业实验关联。'}
          </p>
          {['跟踪企业实验进度', '核对实测偏差与来源', '按证据重新组队复盘', '生成可审阅的独立草稿'].map(
            (t, i) => (
              <div className="cl-tick" key={t}>
                <b>0{i + 1}</b>
                {t}
              </div>
            ),
          )}
          {current ? (
            <button type="button" className="ps-button ps-primary" onClick={() => setup({})}>
              <Link2 size={15} />
              绑定 ACCS 实验
            </button>
          ) : (
            <button type="button" className="ps-button ps-primary" onClick={back}>
              返回研究 <ArrowRight size={14} />
            </button>
          )}
          <small>绑定前显示空间示意。不会向企业系统提交实验。</small>
        </div>
      ) : (
        <>
          <div className="cl-select">
            <select value={w.id} onChange={(e) => state.choose(e.target.value)} aria-label="切换跟踪实验">
              {state.items.map((item) => (
                <option key={item.id} value={item.id}>
                  #{item.latest.experimentId} · {item.latest.code} ·{' '}
                  {outcomeMetrics[item.binding.metric].label}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="ps-button"
              disabled={loading || w.paused}
              title="立即同步"
              aria-label="立即同步"
              onClick={() => void state.refresh(w.id)}
            >
              <RefreshCw size={14} className={loading ? 'cl-spin' : ''} />
            </button>
            <button
              type="button"
              className="ps-button"
              aria-label={w.paused ? '继续跟踪' : '暂停跟踪'}
              title={w.paused ? '继续跟踪' : '暂停跟踪'}
              onClick={() => (w.paused ? state.resume(w.id) : state.pause(w.id))}
            >
              {w.paused ? <Play size={14} /> : <Pause size={14} />}
            </button>
          </div>
          <nav className="cl-tabs">
            {stages.map((s, i) => (
              <button
                key={s}
                type="button"
                aria-label={'查看' + names[s]}
                aria-pressed={s === stage}
                onClick={() => pick(s)}
              >
                <span>0{i + 1}</span>
                {['进度', '偏差', '复盘', '草稿'][i]}
              </button>
            ))}
          </nav>
          <div className="cl-scroll" key={stage + w.id}>
            {(error || w.problem || w.reason) && (
              <div role="alert" className="ps-error">
                {error || w.problem || w.reason}
              </div>
            )}
            {stage === 'experiment' && (
              <>
                <section className="cl-tile">
                  <header>
                    <GitBranch size={15} />
                    分支 {w.seed?.target.branch} · R{w.seed?.target.revision} · 候选{' '}
                    {w.seed?.target.candidate}
                  </header>
                  <p>
                    {w.seed?.goal.target.name} · 企业版本 V{snapshot.version} · 批次 {w.batch ?? '待分配'}
                  </p>
                  <strong>{snapshot.status}</strong>
                  <p>{resultLabel[snapshot.resultState]}</p>
                </section>
                <h3>
                  步骤记录 <small>{snapshot.stepTotal ?? '未知'} 条</small>
                </h3>
                {snapshot.steps.map((s) => (
                  <button
                    type="button"
                    className="cl-step"
                    aria-pressed={step === s.id}
                    data-active={step === s.id}
                    key={s.id}
                    onClick={() => focusStep(s.id)}
                  >
                    <b>{s.name}</b>
                    <small>{s.status}</small>
                  </button>
                ))}
                {!snapshot.steps.length && <p>暂无可核对的步骤明细。记录数不代表完成比例。</p>}
                {w.parent && (
                  <p>
                    承接上一轮实验 #
                    {state.items.find((item) => item.id === w.parent)?.latest.experimentId ?? '已解除'}
                  </p>
                )}
                <button type="button" className="cl-link" onClick={() => prompt('detach')}>
                  <Unlink size={13} />
                  解除跟踪
                </button>
              </>
            )}
            {stage === 'evidence' && (
              <>
                <Overview w={w} />
                {forecast && (
                  <section className="cl-tile">
                    <header>预测依据 · {w.binding.forecast ? '绑定时登记' : '企业记录'}</header>
                    <p>
                      {forecast.source} · {time(forecast.forecastAt)}
                    </p>
                    <small>
                      允许偏差 ± {forecast.tolerance} {forecast.unit === '%' ? '个百分点' : forecast.unit}
                    </small>
                  </section>
                )}
                {latest && (
                  <section className="cl-tile">
                    <header>实测依据 · {latest.recordId}</header>
                    <p>
                      修订 {latest.updateId} · {time(latest.observedAt)}
                    </p>
                    <small>
                      {w.outcomeId && !w.syncProblem
                        ? '已关联团队实测库'
                        : w.binding.goal
                          ? '待同步到实测库'
                          : '未设置判定目标，仅参与偏差分析'}
                    </small>
                  </section>
                )}
                {w.syncProblem && <p>{w.syncProblem}</p>}
                {w.syncProblem?.includes('其他来源') && (
                  <button className="ps-button" disabled={disabled} onClick={() => prompt('sync')}>
                    核对后替代原记录
                  </button>
                )}
                {trial.busy && (
                  <p role="status">
                    {trial.message} · {trial.done} / {trial.total}
                  </p>
                )}
                {latest && (
                  <button className="cl-link" onClick={() => pick('review')}>
                    查看复盘分工
                    <ArrowRight size={13} />
                  </button>
                )}
              </>
            )}
            {stage === 'review' && (
              <>
                <Overview w={w} />
                <h3>
                  <Network size={14} />
                  复盘小组 <small>{w.team.length ? w.team.length + ' 位成员' : '待组队'}</small>
                </h3>
                {w.team.map((m) => (
                  <section className="cl-tile" key={m.id} data-member={m.id} data-state={m.state}>
                    <header>
                      {m.id} · {m.role}
                      <small>
                        {m.state === 'active'
                          ? '推理中'
                          : m.state === 'done'
                            ? '已完成'
                            : m.state === 'error'
                              ? '失败'
                              : '等待'}
                      </small>
                    </header>
                    <small>{m.model}</small>
                    {m.choice && (
                      <p>
                        {directions[m.choice]} · {m.text}
                      </p>
                    )}
                  </section>
                ))}
                {w.summary && <p>{w.summary}</p>}
                <label>
                  调整方向
                  <select
                    aria-label="调整复盘方向"
                    value={mode}
                    onChange={(e) => selectMode(e.target.value as Direction | 'Auto')}
                  >
                    <option value="Auto">按偏差自主决策</option>
                    {Object.entries(directions).map(([key, value]) => (
                      <option key={key} value={key}>
                        {value}
                      </option>
                    ))}
                  </select>
                </label>
                <p>
                  {mode === 'Auto'
                    ? '按能力匹配复核、领域和来源评审。至少需要两个已启用的独立部署。'
                    : policy[mode]}
                </p>
                <button
                  type="button"
                  className="ps-button cl-wide"
                  disabled={!latest || disabled}
                  onClick={() => (running || plan ? prompt('rerun') : review())}
                >
                  {running ? '中断并调整方向' : plan ? '重新生成草稿' : '立即复盘'}
                </button>
              </>
            )}
            {stage === 'proposal' && (
              <>
                <section className="cl-tile">
                  <header>
                    <ClipboardCheck size={15} />
                    {w.decision ? directions[w.decision] : '下一轮实验方案'}
                  </header>
                  <p>
                    {w.decision
                      ? policy[w.decision]
                      : latest
                        ? '可在复盘中指定研究方向。'
                        : '收到可核对的实测后才能生成。'}
                  </p>
                </section>
                {w.progress && <p role="status">{w.progress}…</p>}
                {plan && (
                  <>
                    <h3>新草稿 · 候选 {plan.target.candidate}</h3>
                    <p>
                      {plan.same === true
                        ? '本轮与原方案路径相同，请重点复核依据。'
                        : plan.same === false
                          ? '本轮与原方案反应路径不同。'
                          : '暂无可比较的原始路径。'}
                    </p>
                    <div className="cl-stats">
                      <span>
                        <b>{plan.target.steps}</b>反应步数
                      </span>
                      <span>
                        <b>
                          {plan.target.exact}/{plan.target.total}
                        </b>
                        精确匹配
                      </span>
                      <span>
                        <b>{plan.target.warnings}</b>校验提醒
                      </span>
                    </div>
                    {plan.run.ranking?.chosen?.reactions.map((r, i) => (
                      <div className="cl-step" key={r.id}>
                        <b>
                          {i + 1} · {r.name}
                        </b>
                      </div>
                    ))}
                    <p>
                      {plan.target.papers} 篇题录 · {plan.target.patents} 件专利 ·{' '}
                      {plan.target.offline ? '检索不完整' : '待核对原文'}
                    </p>
                    <button
                      className="ps-button ps-primary cl-wide"
                      disabled={disabled || loading}
                      onClick={() => (plan.retainedId ? visit(plan.retainedId) : prompt('keep'))}
                    >
                      {plan.retainedId ? '打开已保留草稿' : '保留并打开草稿'}
                      <ArrowUpRight size={14} />
                    </button>
                    <button
                      className="cl-link"
                      disabled={disabled || loading}
                      onClick={() => setup({ parent: w.id })}
                    >
                      <Link2 size={13} />
                      关联下一轮 ACCS 实验
                    </button>
                  </>
                )}
                {!plan && (
                  <button className="cl-link" onClick={() => pick('review')}>
                    查看团队复盘
                    <ArrowRight size={13} />
                  </button>
                )}
              </>
            )}
            <h3>
              <History size={14} />
              跟踪记录
            </h3>
            <ol>
              {w.events
                .slice()
                .reverse()
                .map((e, i) => (
                  <li key={i}>
                    <small>{time(e.at)}</small>
                    {e.message}
                  </li>
                ))}
            </ol>
          </div>
          <footer>
            <button
              role="switch"
              aria-label="自动复盘"
              aria-checked={w.auto}
              onClick={() => state.configure(w.id, !w.auto)}
            >
              <ShieldCheck size={14} />
              自动复盘 <i />
            </button>
            <small>
              {w.paused
                ? '跟踪已暂停'
                : loading
                  ? '正在读取'
                  : w.problem
                    ? '重试前核对连接'
                    : w.binding.interval + ' 秒轮询 · 只读'}
            </small>
          </footer>
        </>
      )}
      <WatchDialog
        open={!!intent}
        initialExperiment={intent?.experiment}
        options={seeds.map((s) => s.target)}
        history={history}
        initial={current?.target.id}
        onClose={() => setup(undefined)}
        onSave={(input) => {
          const match = seeds.find((s) => s.target.id === input.targetId);
          if (!match) throw Error('来源已变化。');
          state.bind(input, match, intent?.parent);
        }}
      />
      {confirm && w && (
        <Modal
          open
          className="ps-dialog cl-confirm"
          title={titles[confirm.kind]}
          onClose={() => {
            if (!checking) setConfirm(undefined);
          }}
        >
          {confirm.kind === 'sync' && (
            <p>
              现有来源 ·{' '}
              {
                history
                  .filter((o) => o.targetId === w.binding.targetId && o.metric === w.binding.metric)
                  .at(-1)?.source
              }
              <br />
              企业结果 · {latest?.recordId} / {latest?.updateId} · {latest?.value} {latest?.unit}
            </p>
          )}
          <p>
            {confirm.kind === 'detach'
              ? '停止自动检查并移除本标签页跟踪，未保留的草稿会一并移除。原始记录和已保留版本不受影响。'
              : confirm.kind === 'keep'
                ? '将新路线和草稿写入本机工作台并打开实验编排。原实验不会被覆盖，不会向 ACCS 提交。'
                : confirm.kind === 'sync'
                  ? '将该指标的当前实测记录替代为已核对的企业结果，相关旧题不再计分。'
                  : '停止本次复盘并按指定方向重新生成，旧的待审方案将撤下。'}
          </p>
          <footer>
            <button className="ps-button" disabled={checking} onClick={() => setConfirm(undefined)}>
              <X size={13} />
              取消
            </button>
            <button className="ps-button ps-primary" disabled={checking} onClick={act}>
              <Check size={13} />
              {checking ? '核对最新修订…' : '确认' + titles[confirm.kind]}
            </button>
          </footer>
        </Modal>
      )}
    </div>
  );
}
