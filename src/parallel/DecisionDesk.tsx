import { useState } from 'react';
import {
  ArrowUpRight,
  ChevronRight,
  Undo2,
  GitMerge,
  GitFork,
  LockKeyhole,
  LockKeyholeOpen,
  RotateCcw,
  ScanSearch,
  SlidersHorizontal,
  Sparkles,
  Waypoints,
  Archive,
  Pause,
  Check,
} from 'lucide-react';
import { strategies, type Strategy, type ParallelBranch, type ParallelProject } from './types';
import { canMerge, contested, active, rated, MAX_ROUNDS } from './decisions';
import { phaseName, providerName } from './guidance';
import { Modal } from '../components/ui/Modal';
import { useParallel } from './engine';
import type { Intervention } from './governance';
import { coverage } from './metrics';
import { BallotStrip, verdictLabels } from './Arbitration';
import './decision.css';

type Props = {
  project: ParallelProject;
  select: (id: string) => void;
  arbitrate: () => void;
  review: (id: string) => void;
  act: (cmd: Intervention) => void;
};
export function DecisionDesk({ project, select, review, act, arbitrate }: Props) {
  const d = project.director!;
  const w = d.recommendation;
  const winner = w && project.branches.find((b) => b.id === w.id);
  const busy = ['planning', 'reviewing', 'recommending'].includes(d.phase);
  const [focus, setFocus] = useState('');
  const [edit, setEdit] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const canFinish =
    project.branches.some(rated) &&
    !project.branches.some((b) => active(b) && ['running', 'paused'].includes(b.run.status));
  const feed = d.history.slice(showAll ? 0 : -5).reverse();
  const status =
    project.branches.some((b) => b.run.status === 'paused') && d.phase === 'running'
      ? '等待继续'
      : phaseName[d.phase];
  return (
    <div className="gd-desk" data-phase={d.phase}>
      <div className="gd-head">
        <span className="gd-sigil" data-busy={busy}>
          <Waypoints size={21} />
        </span>
        <div>
          <strong>
            {project.council?.ballot && d.phase === 'complete'
              ? verdictLabels[project.council.ballot.phase]
              : status}
          </strong>
          <small>{providerName(project)}</small>
        </div>
        <span className="gd-round" title="本轮自动调整次数">
          调整 {d.round} / {MAX_ROUNDS}
        </span>
      </div>
      <div className="gd-scroll" key={w?.id ?? d.phase}>
        <div className="gd-goal">
          <span>研究目标</span>
          <p title={project.goal.text}>{project.goal.text}</p>
          {d.instruction && <p>最新偏好 · {d.instruction}</p>}
        </div>
        {project.council?.ballot && <BallotStrip p={project} open={arbitrate} />}
        {project.council?.ballot?.reason && (
          <p className="mv-saved">裁决理由 · {project.council.ballot.reason}</p>
        )}
        {w && winner && (
          <section className="gd-rec" data-id={w.id}>
            <div>
              <Sparkles size={17} />
              建议优先评审 <b>{w.id}</b>
              <strong>{winner.name}</strong>
            </div>
            <p>{w.reason}</p>
            <small>{w.caveat}</small>
            <button type="button" className="ps-button" onClick={() => review(w.id)}>
              <ScanSearch size={14} />
              核对 {coverage(winner.run).total} 步依据
              <ArrowUpRight size={13} />
            </button>
          </section>
        )}
        {d.message && (
          <div role="alert" className="ps-error">
            {d.message}
          </div>
        )}
        {d.phase === 'error' && (
          <button className="ps-button" onClick={() => useParallel.getState().retryDecision()}>
            <RotateCcw size={14} />
            重试本次决策
          </button>
        )}
        {busy && (
          <div className="gd-pending" role="status">
            <i />
            <span>
              {d.phase === 'planning'
                ? '正在匹配策略与研究目标'
                : d.phase === 'reviewing'
                  ? '正在比较反应路径和文献覆盖'
                  : '正在权衡证据、步数与原料'}
            </span>
          </div>
        )}
        {d.phase === 'paused' && (
          <div className="gd-pending">
            <Pause size={14} />
            已保留进度，继续后再请求模型。
          </div>
        )}
        {d.phase === 'planning' && (
          <div className="gd-policies">
            {Object.entries(strategies).map(([k, v], i) => (
              <div key={k}>
                <span>0{i + 1}</span>
                {v}
              </div>
            ))}
          </div>
        )}
        {feed.length > 0 && (
          <div className="gd-events">
            <div className="gd-log-title">
              决策记录 <small>{d.history.length}</small>
            </div>
            {feed.map((item, i) => (
              <section key={item.at + item.title + (d.history.length - i)} data-origin={item.actor}>
                <header>
                  <small>
                    {item.actor === 'model' ? '模型决策' : item.actor === 'user' ? '人工介入' : '系统'} ·{' '}
                    {new Date(item.at).toLocaleTimeString('zh-CN', { hour12: false })}
                  </small>
                  {item.ids.map((id) => (
                    <button
                      type="button"
                      key={id}
                      title={'查看分支 ' + id}
                      data-id={id}
                      onClick={() => select(id)}
                    >
                      {id}
                    </button>
                  ))}
                </header>
                <strong>{item.title}</strong>
                {item.kind !== 'recommend' && <p>{item.reason}</p>}
              </section>
            ))}
            {d.history.length > 5 && (
              <button className="ps-button" onClick={() => setShowAll(!showAll)}>
                {showAll ? '收起记录' : '查看全部决策'}
              </button>
            )}
          </div>
        )}
      </div>
      {d.phase !== 'stopped' && (
        <div className="gd-desk-actions">
          <button
            className="ps-button"
            onClick={() => {
              setFocus(d.instruction ?? '');
              setEdit(true);
            }}
          >
            <SlidersHorizontal size={14} />
            引导模型
          </button>
          {canFinish && d.phase !== 'recommending' && d.phase !== 'complete' && (
            <button className="ps-button" onClick={() => act({ kind: 'conclude' })}>
              立即推荐
              <ChevronRight size={14} />
            </button>
          )}
          {winner && (
            <button className="ps-button" onClick={() => select(winner.id)}>
              查看推荐分支
              <ChevronRight size={14} />
            </button>
          )}
        </div>
      )}
      <Modal
        open={edit}
        onClose={() => setEdit(false)}
        title="引导后续决策"
        description="补充研究偏好。已锁定分支和原有硬性限制保持不变。会在当前任务结束后重新评估，最多再调整四次。"
        className="ps-dialog"
      >
        <form
          className="ps-goal"
          onSubmit={(e) => {
            e.preventDefault();
            act({ kind: 'focus', text: focus });
            setEdit(false);
          }}
        >
          <label>
            最新研究偏好
            <textarea
              maxLength={500}
              value={focus}
              onChange={(e) => setFocus(e.target.value)}
              placeholder="优先比较有更多结构匹配专利的路线"
              required
            />
          </label>
          <button className="ps-button ps-primary" disabled={!focus.trim()}>
            更新研究方向
          </button>
        </form>
      </Modal>
    </div>
  );
}

export function BranchActions({ project, b, act }: Pick<Props, 'project' | 'act'> & { b: ParallelBranch }) {
  const [tool, setTool] = useState<'fork' | 'merge' | 'retire'>();
  const [strategy, setStrategy] = useState<Strategy>('evidence');
  const targets = project.branches.filter((t) => canMerge(b, t) && !contested(project, t));
  const [into, setInto] = useState('');
  const id = b.id;
  if (project.director?.phase === 'stopped') return null;
  if (b.disposition)
    return (
      <div className="gd-intervene">
        <span>{b.disposition === 'merged' ? '已合并至 ' + b.mergedInto : '已淘汰'} · 原记录保留</span>
        <button className="ps-button" onClick={() => act({ kind: 'revive', id })}>
          <Undo2 size={13} />
          恢复
        </button>
      </div>
    );
  if (!active(b)) return null;
  const disabled = b.locked || b.run.status === 'paused';
  return (
    <>
      <div className="gd-intervene">
        <button
          className="ps-button"
          aria-pressed={!!b.locked}
          title={b.locked ? '允许模型调整' : '避免被模型改动'}
          onClick={() => act({ kind: 'lock', id, locked: !b.locked })}
        >
          {b.locked ? <LockKeyhole size={13} /> : <LockKeyholeOpen size={13} />}
          {b.locked ? '解锁' : '锁定'}
        </button>
        <button
          className="ps-button"
          disabled={project.branches.length >= project.director!.budget}
          onClick={() => setTool('fork')}
        >
          <GitFork size={13} />
          衍生
        </button>
        <button
          className="ps-button"
          disabled={!targets.length || disabled}
          title="相同反应路径可以合并"
          onClick={() => {
            setInto(targets[0].id);
            setTool('merge');
          }}
        >
          <GitMerge size={13} />
          合并
        </button>
        <button
          className="ps-button"
          disabled={disabled || project.branches.filter(active).length < 2}
          onClick={() => setTool('retire')}
        >
          <Archive size={13} />
          淘汰
        </button>
      </div>
      <Modal
        open={!!tool}
        title={
          tool === 'fork' ? '从 ' + id + ' 衍生分支' : tool === 'merge' ? '合并同一路线' : '淘汰分支 ' + id
        }
        onClose={() => setTool(undefined)}
        className="ps-dialog"
      >
        <div className="ps-goal">
          {tool === 'fork' ? (
            <>
              <p>
                继承分支 {id} 的 R{b.run.revision} 限制。新分支独立推理并自动锁定，原分支保持不变。
              </p>
              <label>
                新分支策略
                <select value={strategy} onChange={(e) => setStrategy(e.target.value as Strategy)}>
                  {Object.entries(strategies).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
            </>
          ) : tool === 'merge' ? (
            <>
              <p>停止将 {id} 单独纳入推荐，原始依据可随时回看或恢复。</p>
              <label>
                合并到
                <select value={into} onChange={(e) => setInto(e.target.value)}>
                  {targets.map((t) => (
                    <option value={t.id} key={t.id}>
                      {t.id} · {t.name}
                    </option>
                  ))}
                </select>
              </label>
            </>
          ) : (
            <p>停止分支 {id} 的研究，保留已完成的步骤，后续可恢复。</p>
          )}
          <button
            className="ps-button ps-primary"
            onClick={() => {
              if (tool)
                act(
                  tool === 'fork'
                    ? { kind: tool, id, strategy }
                    : tool === 'merge'
                      ? { kind: tool, id, into }
                      : { kind: tool, id },
                );
              setTool(undefined);
            }}
          >
            <Check size={14} />
            确认{tool === 'fork' ? '衍生' : tool === 'merge' ? '合并' : '淘汰'}
          </button>
        </div>
      </Modal>
    </>
  );
}
