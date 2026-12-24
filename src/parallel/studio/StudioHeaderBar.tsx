import {
  ArrowLeft,
  Download,
  GitFork,
  Pause,
  Play,
  Plus,
  Radio,
  Save,
  Sparkles,
  Square,
} from 'lucide-react';
import { researchSource, routeLabel } from '../../assistant/providers';
import { openLens } from '../../research-lens/launch';
import { verdictLabels } from '../Arbitration';
import { phaseName } from '../guidance';
import { activeCount } from '../pool-review';
import type { Ballot } from '../council-types';
import type { ParallelBranch, ParallelProject } from '../types';
import { downloadParallelReport } from './export-report';
import type { StudioMode } from './studio-status';

export interface StudioHeaderBarProps {
  project?: ParallelProject;
  activeMode: StudioMode;
  ballot?: Ballot;
  poolPanel?: string;
  running: boolean;
  paused: boolean;
  done: ParallelBranch[];
  remaining: ParallelBranch[];
  receipt?: { nodeId: string };
  receipts: { nodeId: string }[];
  onClose: () => void;
  onFocusDecision: () => void;
  onToggleTeam: () => void;
  onConfigureModels: () => void;
  onCommand: (cmd: string) => void;
  onNewGoal: () => void;
  onArchive: () => void;
}

export function StudioHeaderBar({
  project,
  activeMode,
  ballot,
  poolPanel,
  running,
  paused,
  done,
  remaining,
  receipt,
  receipts,
  onClose,
  onFocusDecision,
  onToggleTeam,
  onConfigureModels,
  onCommand,
  onNewGoal,
  onArchive,
}: StudioHeaderBarProps) {
  const c = project?.council;
  const d = project?.director;
  return (
    <header className="ps-header">
      <button
        className="ps-button ps-back"
        title="返回原工作区，任务继续运行"
        aria-label="收起多分支研究"
        onClick={onClose}
      >
        <ArrowLeft size={17} />
      </button>
      <div className="ps-title">
        <h1>{c?.pool ? '自主研究组' : c?.seats ? '多模型研究' : c ? '多角色研究' : '多分支研究'}</h1>
        {d && (
          <button className="gd-chip" onClick={onFocusDecision}>
            <Sparkles size={14} />
            {c?.pool?.pending
              ? d.phase === 'reviewing'
                ? '独立复核中'
                : phaseName[d.phase]
              : ballot && ballot.phase !== 'voting'
                ? verdictLabels[ballot.phase]
                : c?.speaking
                  ? '成员发言中'
                  : c?.stage === 'design' && d.phase === 'planning'
                    ? '设计研究组'
                    : phaseName[d.phase]}
          </button>
        )}
        <span>
          {project
            ? c?.seats
              ? routeLabel(researchSource(project.goal)).replace('模型', '逆合成')
              : routeLabel(researchSource(project.goal))
            : '设定目标'}
        </span>
      </div>
      <button type="button" className="ps-button" onClick={() => openLens({ station: true })}>
        <Radio size={14} />
        服务器值守
      </button>
      {project && (
        <div className="ps-actions">
          {c?.pool ? (
            <button
              type="button"
              className="ps-button pt-open"
              aria-label="研究团队"
              aria-pressed={poolPanel !== undefined}
              onClick={onToggleTeam}
            >
              <GitFork size={14} />
              研究团队 · {activeCount(c.pool) || '组建中'}
            </button>
          ) : (
            c && (
              <button
                className="ps-button mv-config"
                type="button"
                aria-label="成员模型"
                title={running ? '打开设置将暂停当前研究' : '配置各成员使用的模型'}
                onClick={onConfigureModels}
              >
                <GitFork size={14} />
                成员模型{c.seats ? ' · ' + c.seats.length : ''}
              </button>
            )
          )}
          {running && (
            <button className="ps-button" onClick={() => onCommand('暂停全部')}>
              <Pause size={14} />
              暂停全部
            </button>
          )}
          {paused && (
            <button className="ps-button" onClick={() => onCommand('继续全部')}>
              <Play size={14} />
              继续全部
            </button>
          )}
          {(paused || running) && (
            <button
              className="ps-button"
              aria-label="停止全部"
              title="停止全部"
              onClick={() => onCommand('停止全部')}
            >
              <Square size={13} />
            </button>
          )}
          <button className="ps-button" onClick={onNewGoal}>
            <Plus size={15} />
            新目标
          </button>
          {done.length > 0 && (
            <button
              className="ps-button"
              aria-label="下载对比报告"
              title={c ? '报告包含本轮讨论与个人发言' : '下载对比报告'}
              onClick={() => downloadParallelReport(project)}
            >
              <Download size={15} />
            </button>
          )}
          {remaining.length ? (
            <button className="ps-button ps-primary" onClick={onArchive}>
              <Save size={15} />
              保留到工作台
            </button>
          ) : receipts.length > 0 ? (
            <button
              className="ps-button ps-primary"
              onClick={() => openLens({ timeline: true, nodeId: (receipt ?? receipts[0]).nodeId })}
            >
              <GitFork size={15} />
              科研时间轴
            </button>
          ) : null}
        </div>
      )}
    </header>
  );
}
