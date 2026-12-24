import { active } from '../decisions';
import { phaseName } from '../guidance';
import { stateLabel } from '../loop-policy';
import type { Ballot } from '../council-types';
import type { LoopWatch } from '../loop-types';
import type { ParallelBranch, ParallelProject } from '../types';

export type StudioMode = 'space' | 'pair' | 'summary' | 'ability' | 'evolution' | 'loop';

export interface StudioStatusInput {
  activeMode: StudioMode;
  watch?: LoopWatch;
  trialBusy: boolean;
  frameCount: number;
  measuredCount: number;
  portraitCount: number;
  project?: ParallelProject;
  view: ParallelProject;
  done: ParallelBranch[];
  adaptive: boolean;
  running: boolean;
  selected: string;
  ballot?: Ballot;
  summaryText: string;
}

export function studioCountLabel(s: StudioStatusInput): string {
  if (s.activeMode === 'loop') {
    if (!s.watch) return '等待绑定';
    if (s.watch.paused) return '已暂停';
    if (s.watch.problem) return '连接待核对';
    return stateLabel[s.watch.phase];
  }
  if (s.activeMode === 'evolution') {
    if (s.trialBusy) return '测评中';
    return s.frameCount ? s.frameCount + ' 帧历史' : '待连接';
  }
  if (s.activeMode === 'ability') {
    return s.measuredCount + ' / ' + s.portraitCount + ' 已评测';
  }
  if (s.project) {
    const d = s.project.director;
    if (d) {
      if (!s.project.branches.length) return phaseName[d.phase];
      if (s.project.branches.some((b) => b.disposition)) {
        return (
          '累计 ' +
          s.project.branches.length +
          ' 条 · ' +
          s.project.branches.filter(active).length +
          ' 条参与对比'
        );
      }
      return s.done.length + ' / ' + s.project.branches.filter(active).length + ' 已完成';
    }
    return s.done.length + ' / ' + s.project.branches.length + ' 已完成';
  }
  if (s.view.goal.text) return s.adaptive ? '目标预览' : '策略预览';
  return '示例预览';
}

export function studioCaptionText(s: StudioStatusInput): string {
  const { activeMode, watch, project, ballot, summaryText, adaptive, selected, done, running } = s;
  const c = project?.council;
  const d = project?.director;

  if (activeMode === 'loop') {
    if (!watch) return '点击设备、实测仪表、复盘成员和方案台查看阶段。绑定后按企业记录更新。';
    return watch.problem ?? watch.reason ?? watch.progress ?? watch.events.at(-1)?.message ?? '等待企业状态';
  }
  if (activeMode === 'evolution') {
    return '点选成员或连线查看协作依据，拖动时间轴回看历次研究、测评和实验更正。';
  }
  if (activeMode === 'ability') {
    return '六轴显示组队调度分。测评、意见检查与人工偏好分开计量，原始答题成绩可逐题回看。';
  }
  if (c?.pool?.pending) {
    return c.pool.pending.id + ' · ' + c.pool.pending.reason + '。复核意见将与主研选票分开显示。';
  }
  if (c?.pool?.phase === 'forming') {
    return '主持模型正在比较目标与可用专长，确定主研人数。';
  }
  if (ballot?.phase === 'split') {
    return '成员意见不一致，暂不自动推荐。请查看选票和证据，或先指定成员复核。';
  }
  if (ballot?.phase === 'ruled') {
    return '你已裁决优先评审 ' + ballot.winner + '。' + summaryText;
  }
  if (ballot?.phase === 'unanimous') {
    return '全员选择 ' + ballot.winner + '。' + summaryText;
  }
  if (c && !d?.recommendation) {
    if (d?.message) return d.message;
    if (c.stage === 'design') return '模型正在设计研究角色和指标权重。';
    if (c.stage === 'research') return '各成员独立评价候选。点击角色查看分工，点击分支核对原始依据。';
    return c.seats
      ? '每位成员使用自己的模型连接，最终投票相互隔离。'
      : '角色观点来自同一模型的独立调用。核对来源一致性不能替代实验验证。';
  }
  if (d) {
    if (d.recommendation) return '建议优先评审 ' + d.recommendation.id + ' · ' + summaryText;
    return d.message ?? d.history.at(-1)?.reason ?? '模型正在确定研究方向和分支数量。';
  }
  if (!project && adaptive) {
    return '目标分子确认后，模型按研究目标选择策略，并在每轮结束时复核路线和依据。';
  }
  if (!project) {
    return [
      'A 优先综合评分，保留不同候选供复核。',
      'B 优先选择反应步骤更少的路线，同步比较评分。',
      'C 优先原料可得性，库存需另行核对。',
    ]['ABC'.indexOf(selected)];
  }
  if (done.length) return summaryText;
  if (running) return '分支分别推进。模型和索引各处理一个请求，等待中的分支会自动继续。';
  return '可继续暂停中的分支，或单独重跑。';
}
