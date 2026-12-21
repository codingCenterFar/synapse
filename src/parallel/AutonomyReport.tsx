import { ArrowUpRight, ChartNoAxesCombined, GitBranch, ShieldCheck } from 'lucide-react';
import { Modal } from '../components/ui/Modal';
import { autonomySeries, autonomyStates, money } from './spatial-station-autonomy';
import { metrics, timestamp } from './spatial-station';
import type { StationJob } from './station-types';
import { directions } from './loop-types';
import './autonomy-report.css';

export function AutonomyReport({
  jobs,
  open,
  onClose,
  focus,
}: {
  jobs: StationJob[];
  open: boolean;
  onClose: () => void;
  focus: (id: string) => void;
}) {
  const entries = jobs
    .flatMap((job) => (job.autonomy?.currentId === job.id ? [{ job, g: job.autonomy }] : []))
    .sort((a, b) => Number(b.g.state === 'attention') - Number(a.g.state === 'attention') || b.g.at - a.g.at);
  const sum = (k: 'reservedCents' | 'committedCents' | 'usedRounds') =>
    entries.reduce((n, { g }) => n + g[k], 0);
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="自主研究简报"
      description="按授权汇总最新进展。点击实验编号，回到三维空间查看该轮详情。"
      className="ps-dialog aur"
    >
      <section className="aur-totals">
        <div>
          <small>研究链</small>
          <b>{entries.length}</b>
        </div>
        <div>
          <small>待介入</small>
          <b>{entries.filter((x) => x.g.state === 'attention').length}</b>
        </div>
        <div>
          <small>已建草稿</small>
          <b>{sum('usedRounds')}</b>
        </div>
        <div>
          <small>已用额度</small>
          <b>{money(sum('committedCents'))}</b>
        </div>
        <div>
          <small>待核对预留</small>
          <b>{money(sum('reservedCents'))}</b>
        </div>
      </section>
      <div className="aur-rows">
        {entries.map(({ job, g }) => {
          const series = autonomySeries(g, jobs);
          const chain = jobs.filter((x) => x.autonomy?.id === g.id).sort((a, b) => a.round - b.round);
          const st = autonomyStates[g.state];
          return (
            <section className="aur-row" data-tone={st.tone} key={g.id}>
              <div className="aur-title">
                <strong>
                  <GitBranch size={15} />
                  {job.name} · #{chain[0].experimentId}
                </strong>
                <b>{st.title}</b>
                <small>{timestamp(g.at)}</small>
              </div>
              <div className="aur-chart">
                <div>
                  <small>
                    {metrics[job.metric]}目标 {g.goal.operator === 'gte' ? '≥' : '≤'} {g.goal.value}
                    {job.unit}
                  </small>
                  <b>{g.latest === undefined ? '待测' : g.latest + job.unit}</b>
                </div>
                <svg viewBox="-2 -2 104 36" aria-label="实测变化与目标线" role="img">
                  <path
                    d={'M 1 ' + series.threshold + ' H 99'}
                    stroke="currentColor"
                    opacity=".48"
                    strokeDasharray="3 3"
                  />
                  <path d={series.path} stroke="currentColor" strokeWidth="1.6" fill="none" />
                  {series.points.map((pt) => (
                    <circle key={pt.node.id} cx={pt.x} cy={pt.y} r="2.5" fill="currentColor" />
                  ))}
                </svg>
                <div className="aur-rounds">
                  {chain.map((x) => (
                    <button key={x.id} onClick={() => focus(x.id)} aria-label={'定位实验 ' + x.experimentId}>
                      <small>#{x.experimentId}</small>
                      <strong>{x.actual === undefined ? '待测' : x.actual + x.unit}</strong>
                    </button>
                  ))}
                </div>
              </div>
              <p>{g.message}</p>
              <div className="aur-caption">
                <span>
                  新增 {g.usedRounds} / {g.maxRounds} 轮　已用 {money(g.committedCents)} /{' '}
                  {money(g.budgetCents)}
                  {g.reservedCents ? '　预留 ' + money(g.reservedCents) : ''}
                </span>
                <button className="ps-button" onClick={() => focus(job.id)}>
                  <ChartNoAxesCombined size={14} />
                  {g.state === 'attention' ? '查看分歧与限制' : '前往当前轮次'}
                  <ArrowUpRight size={14} />
                </button>
              </div>
              <details>
                <summary>授权范围与复盘依据</summary>
                <p>
                  {g.directions.map((k) => directions[k]).join('、')} · 至多 {g.maxSteps} 步 · 精确覆盖率 ≥{' '}
                  {g.minExact}% · {g.allowSame ? '允许重复结构' : '仅限不同结构'}
                </p>
                {chain.map((x) => (
                  <p key={x.id}>
                    #{x.experimentId}　
                    {x.team
                      .filter((m) => m.choice)
                      .map((m) => m.id + ' ' + directions[m.choice!])
                      .join(' / ') || x.description}
                  </p>
                ))}
              </details>
            </section>
          );
        })}
      </div>
      <p className="aur-foot">
        <ShieldCheck size={14} />
        额度按服务器配置的单轮上限计算，实际费用以企业结算为准。
      </p>
    </Modal>
  );
}
