import { useEffect, useState } from 'react';
import { ArrowUpRight, GitBranch, Layers, Pause, Play, RefreshCw, Workflow } from 'lucide-react';
import { AutonomyPanel } from '../AutonomyPanel';
import { DispatchPanel } from '../DispatchPanel';
import { dispatchInfo } from '../spatial-station-dispatch';
import { metrics, stateText, timestamp } from '../spatial-station';
import { resultLabel, signed } from '../loop-policy';
import { policy } from '../loop-research';
import { directions, type Direction } from '../loop-types';
import type { AutonomyCommand, StationInfo, StationJob, StationNode } from '../station-types';

export interface StationActionRequest {
  j: StationJob;
  action: 'direct' | 'review' | 'archive' | 'plan';
  direction?: Direction;
}

export function Reading({ n }: { n: StationNode }) {
  const value = (v?: number) => (v === undefined ? '—' : v + n.unit);
  return (
    <section className="sv-reading" aria-label="实测对照">
      <div>
        <small>事前预测</small>
        <b>{value(n.expected)}</b>
      </div>
      <div>
        <small>实测{metrics[n.metric]}</small>
        <b>{value(n.actual)}</b>
      </div>
      <div data-warn={n.delta !== undefined && Math.abs(n.delta) > (n.tolerance ?? 0)}>
        <small>偏差{n.unit === '%' ? ' · 百分点' : ''}</small>
        <b>{n.delta === undefined ? '—' : signed(n.delta)}</b>
      </div>
    </section>
  );
}

export interface StationJobPanelProps {
  job: StationJob;
  info: StationInfo;
  manage: (cmd: AutonomyCommand) => void;
  disabled: boolean;
  onAct: (a: string) => void;
  onBind: () => void;
  onInspect: () => void;
  openChild: (id: string) => void;
  onRequest: (a: StationActionRequest) => void;
}

export function StationJobPanel({
  job: j,
  info,
  manage,
  disabled,
  onAct,
  onBind,
  onInspect,
  openChild,
  onRequest,
}: StationJobPanelProps) {
  const p = j.proposal;
  const autonomous = j.autonomy && j.autonomy.state !== 'revoked';
  const intervene =
    !autonomous ||
    (j.autonomy?.currentId === j.id && ['attention', 'active'].includes(j.autonomy.state) && info.canApprove);

  const awaiting = ['approved', 'sending', 'uncertain', 'verifying'].includes(j.dispatch ?? '');
  const blocked = disabled || !!j.problem || j.paused;
  const [dir, choose] = useState<Direction>(j.direction ?? 'Evidence');
  useEffect(() => {
    const choices = j.autonomy?.directions;
    if (autonomous && choices?.length) choose(choices.find((k) => k === j.direction) ?? choices[0]);
    else if (j.direction) choose(j.direction);
  }, [j.direction, j.autonomy?.version, autonomous]);
  return (
    <>
      <div className="sv-line">
        <b className="sv-led">{j.dispatch && !j.paused ? dispatchInfo[j.dispatch].title : stateText(j)}</b>
        <small>
          第 {j.round} 轮 · 分支 {j.branch}
        </small>
      </div>
      <h2>
        #{j.experimentId}　{j.name}
      </h2>
      <p>
        {j.code} · V{j.version} · 批次 {j.batchId || '待分配'} · {j.status}
      </p>
      <Reading n={j} />
      <AutonomyPanel
        job={j}
        info={info}
        disabled={disabled}
        onOpen={() => manage(j.autonomy ? 'amend' : 'authorize')}
        onControl={manage}
        onFocus={openChild}
      />
      <p className="sv-summary" data-warn={!!j.problem}>
        {j.problem ||
          (j.phase === 'watching'
            ? resultLabel[j.resultState]
            : (p || (autonomous && j.reading)) && !j.paused
              ? j.description
              : j.last)}
      </p>
      {j.phase !== 'archived' && (
        <div className="sv-row">
          <button
            className="ps-button"
            disabled={disabled}
            onClick={() => onAct(j.paused ? 'resume' : 'pause')}
          >
            {j.paused ? <Play size={14} /> : <Pause size={14} />}
            {j.paused ? '继续跟踪' : '暂停跟踪'}
          </button>
          <button className="ps-button" disabled={disabled || j.paused} onClick={() => onAct('refresh')}>
            <RefreshCw size={14} />
            立即同步
          </button>
          <small>{j.interval} 秒 / 次</small>
        </div>
      )}
      {j.dispatch && j.phase !== 'archived' && (
        <DispatchPanel
          job={j}
          disabled={blocked}
          inspect={onInspect}
          check={() => onAct('reconcile')}
          openChild={openChild}
        />
      )}
      {p && j.phase === 'draft' && (
        <section className="sv-draft">
          <div className="sv-line">
            <b>
              <Workflow size={16} />
              下一轮评审草稿
            </b>
            <small>{p.steps} 步</small>
          </div>
          <strong>{directions[p.direction]}</strong>
          <p>
            {p.same
              ? '与原路线反应结构相同，仍需复核。'
              : p.same === false
                ? '与原路线反应结构不同。'
                : '尚未完成结构对照。'}
            结构匹配 {p.exact}/{p.total} 步，{p.warnings} 项提醒。{p.offline ? '检索不完整。' : ''}
          </p>
          <div className="sv-row">
            <button
              className={j.dispatch ? 'ps-button' : 'ps-button ps-primary'}
              disabled={blocked}
              onClick={() => onRequest({ j, action: 'plan' })}
            >
              打开草稿
              <ArrowUpRight size={14} />
            </button>
            {!autonomous && (!j.dispatch || j.dispatch === 'pending') && (
              <button className="ps-button" disabled={blocked} onClick={onBind}>
                <GitBranch size={14} />
                {j.dispatch ? '关联已有实验' : '接续下一轮'}
              </button>
            )}
          </div>
        </section>
      )}
      {!!j.team.length && (
        <section className="sv-members">
          <div className="sv-line">
            <b>
              <Layers size={15} />
              复盘意见
            </b>
            <small>{j.summary || j.team.length + ' 名成员'}</small>
          </div>
          {j.team.map((m) => (
            <details key={m.id}>
              <summary>
                <span>{m.id}</span>
                {m.role}
                <b>
                  {m.choice
                    ? directions[m.choice]
                    : m.state === 'active'
                      ? '核对中'
                      : m.state === 'error'
                        ? '未完成'
                        : '等待中'}
                </b>
              </summary>
              <p>
                {m.model} · {m.text || '尚未取得意见'}
              </p>
            </details>
          ))}
        </section>
      )}
      {intervene && j.reading && !awaiting && j.dispatch !== 'linked' && j.phase !== 'archived' && (
        <details className="sv-intervene" open={j.phase === 'decision' || undefined}>
          <summary>介入复盘与调整方向</summary>
          <select aria-label="下一轮方向" value={dir} onChange={(e) => choose(e.target.value as Direction)}>
            {(Object.keys(directions) as Direction[])
              .filter(
                (k) =>
                  (!autonomous || j.autonomy?.directions.includes(k)) && (k !== 'Alternate' || j.canCompare),
              )
              .map((k) => (
                <option key={k} value={k}>
                  {directions[k]}
                </option>
              ))}
          </select>
          <p>{policy[dir]}</p>
          <div className="sv-row">
            <button
              className="ps-button ps-primary"
              disabled={blocked}
              onClick={() => onRequest({ j, action: 'direct', direction: dir })}
            >
              指定方向
            </button>
            <button
              className="ps-button"
              disabled={blocked}
              onClick={() => onRequest({ j, action: 'review' })}
            >
              重新组队
            </button>
          </div>
        </details>
      )}
      <details>
        <summary>实测来源与步骤记录</summary>
        <p>
          {resultLabel[j.resultState]} · {j.auto ? '自动复盘' : '人工裁决'}
        </p>
        <p>{j.description}</p>
        {j.goal && (
          <p>
            目标 {j.goal.operator === 'gte' ? '≥' : '≤'} {j.goal.value}
            {j.unit}
          </p>
        )}
        {j.forecast && (
          <p>
            预测 {j.forecast.value} ± {j.tolerance} {j.unit} · {j.forecast.source} ·{' '}
            {timestamp(j.forecast.forecastAt)}
          </p>
        )}
        {j.reading && (
          <p>
            观测于 {timestamp(j.reading.observedAt)} · {j.reading.recordId} / {j.reading.updateId}
          </p>
        )}
        {j.records.map((s) => (
          <div key={s.id} className="sv-line">
            <span>{s.name}</span>
            <small>{s.status}</small>
          </div>
        ))}
        {(j.steps ?? 0) > j.records.length && <p>仅展示前 {j.records.length} 条</p>}
      </details>
      <div className="sv-line">
        <small>
          核对于 {j.checkedAt ? timestamp(j.checkedAt) : '—'} · {j.id.slice(0, 8).toUpperCase()}
        </small>
        {j.phase !== 'archived' && (
          <button
            className="sv-link"
            disabled={disabled || awaiting}
            onClick={() => onRequest({ j, action: 'archive' })}
          >
            归档
          </button>
        )}
      </div>
    </>
  );
}
