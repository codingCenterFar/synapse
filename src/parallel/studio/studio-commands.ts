import type { Answer } from '../../assistant/logic';
import { profileLabel } from '../ability-routing';
import { ballotText } from '../Arbitration';
import { instruction } from '../conversation';
import { useParallel } from '../engine';
import { multiRequest, type StudyCommand } from '../entry';
import type { EvolutionTab } from '../EvolutionDesk';
import type { Intervention } from '../governance';
import { manual } from '../guidance';
import type { Panel } from '../Inspector';
import { explainWatch, type BindingIntent } from '../LoopDesk';
import { useLoops } from '../loop-store';
import type { LoopStage, LoopWatch } from '../loop-types';
import { reviewable } from '../objections';
import { profileFor } from '../pool-learning';
import type { PoolControl } from '../pool-review';
import { poolReport } from '../PoolTeam';
import type { PoolEntry } from '../pool-types';
import type { Ballot } from '../council-types';
import type { ParallelProject, Revision } from '../types';
import type { StudioMode } from './studio-status';

type CouncilState = NonNullable<ParallelProject['council']>;
type DirectorState = NonNullable<ParallelProject['director']>;

const reason = (e: unknown) => (e instanceof Error ? e.message : '未能完成操作，请核对当前分支。');

export interface StudioCommandContext {
  project?: ParallelProject;
  council?: CouncilState;
  director?: DirectorState;
  ballot?: Ballot;
  selected: string;
  running: boolean;
  paused: boolean;
  watch?: LoopWatch;
  loopItems: LoopWatch[];
  chooseLoop: (id: string) => void;
  pauseLoop: (id: string) => void;
  resumeLoop: (id: string) => void;
  refreshLoop: (id: string) => Promise<void> | void;
  pickLoop: (stage: LoopStage) => void;
  bindLoop: (intent: BindingIntent) => void;
  framesCount: number;
  portraitEntries: PoolEntry[];
  portrait?: PoolEntry;
  setMode: (mode: StudioMode) => void;
  setDesk: (open: boolean) => void;
  showForum: (open: boolean) => void;
  setSelected: (id: string) => void;
  setPanel: (panel: Panel) => void;
  setNewGoal: (open: boolean) => void;
  setLabRef: (ref: string) => void;
  evolve: (tab?: EvolutionTab) => void;
  viewAbility: (id?: string) => void;
  openTeam: (id?: string) => void;
  configurePool: (where: 'goal' | 'project') => void;
  configureModels: (where: 'goal' | 'project') => void;
  arbitrate: (initial?: string) => void;
  viewReviews: () => void;
  reviewClaim: (id: string) => void;
  editGoal: (value: string) => void;
  startGoal: (value: string) => void;
  applyCommand: (cmd: Intervention) => string;
  revise: (id: string, patch: Revision) => string;
  control: (cmd: StudyCommand) => string;
}

export function runStudioCommand(q: string, ctx: StudioCommandContext): Answer | null {
  const { project, council: c, director: d, ballot, selected, running, paused, watch } = ctx;
  const actionText = q
    .trim()
    .normalize('NFKC')
    .replace(/\s+/g, '')
    .replace(/[。!]+$/, '');

  if (
    watch &&
    /^(?:请|帮我)?(?:实验进展如何|有偏差吗|为什么有偏差|实测和预测差多少|实验结果怎么样|为什么要复盘|下一轮怎么调整|实验进行到哪了|复盘依据是什么)\??$/.test(
      actionText,
    )
  ) {
    ctx.setMode('loop');
    ctx.pickLoop(
      /进度|进展|进行/.test(actionText)
        ? 'experiment'
        : /下一轮/.test(actionText)
          ? 'proposal'
          : /复盘/.test(actionText)
            ? 'review'
            : 'evidence',
    );
    return { title: '实验闭环', text: explainWatch(watch) };
  }

  const monitor =
    /^(?:开始|打开|查看|进入)?(?:实验闭环|科研闭环|实验进度|跟踪实验|绑定实验|跟踪ACCS|绑定ACCS)(?:实验)?(?:#?([1-9]\d{0,15}))?$/i.exec(
      actionText,
    );
  if (monitor) {
    ctx.setMode('loop');
    const id = monitor[1] ? Number(monitor[1]) : undefined;
    const previous = id && ctx.loopItems.find((w) => w.latest.experimentId === id);
    if (previous) ctx.chooseLoop(previous.id);
    else if (id || /绑定|跟踪/i.test(actionText)) ctx.bindLoop({ experiment: id });
    return {
      title: '实验闭环',
      text: previous
        ? explainWatch(previous)
        : id
          ? '请核对实验与本地研究分支后确认绑定。'
          : watch
            ? explainWatch(watch)
            : '选择一个已完成真实推理的分支，绑定 ACCS 实验。',
    };
  }

  if (
    watch &&
    /^(暂停跟踪|继续跟踪|恢复跟踪|立即同步|查看偏差|为什么复盘|查看复盘|查看下一轮草稿|查看实测依据)$/.test(
      actionText,
    )
  ) {
    ctx.setMode('loop');
    if (actionText === '暂停跟踪') ctx.pauseLoop(watch.id);
    else if (/^(继续|恢复)/.test(actionText)) ctx.resumeLoop(watch.id);
    else if (actionText === '立即同步') void ctx.refreshLoop(watch.id);
    else
      ctx.pickLoop(
        actionText.includes('复盘') ? 'review' : actionText.includes('草稿') ? 'proposal' : 'evidence',
      );
    return {
      title: '实验闭环',
      text: explainWatch(useLoops.getState().items.find((x) => x.id === watch.id) ?? watch),
    };
  }

  if (/^(?:打开|查看|进入)?(?:团队进化|协作网络|研究挑战|动态题库|实验结果|回填实验结果)$/.test(actionText)) {
    ctx.evolve(/挑战|题库/.test(actionText) ? 'tasks' : /实验结果/.test(actionText) ? 'results' : 'team');
    if (actionText === '回填实验结果' && ctx.framesCount) ctx.setLabRef('');
    return {
      title: '团队进化',
      text: ctx.framesCount ? '已打开团队协作、挑战和实验记录。' : '请先在模型池中启用模型。',
    };
  }

  const ability =
    /^(?:查看|打开|进入)?(P[1-8])?(?:的)?(?:能力空间|能力画像|模型画像|成长记录|模型成长)$/.exec(
      actionText.toUpperCase(),
    );
  if (ability) {
    const id = ability[1];
    if (id && !ctx.portraitEntries.some((e) => e.id === id))
      return { title: '能力画像', text: '模型池中没有这个编号。' };
    ctx.viewAbility(id);
    const entry = ctx.portraitEntries.find((e) => e.id === id) ?? ctx.portrait;
    return {
      title: '能力画像',
      text: entry
        ? entry.id + ' · ' + entry.model + ' · ' + (profileFor(entry) ? profileLabel(entry) : '尚未评测')
        : '请在模型池中连接并评测模型。',
    };
  }

  if (/^(?:打开|设置|配置|查看)模型池$/.test(actionText)) {
    if (project && c?.pool && actionText === '查看模型池') ctx.openTeam();
    else ctx.configurePool(project && c?.pool ? 'project' : 'goal');
    return { title: '模型池', text: '可在模型池中管理模型、专长与加密保存。' };
  }

  if (c?.pool) {
    if (/^(?:为什么|为何|如何|怎么).*(?:组队|分工|选人|邀请|增减成员|选择模型)/.test(actionText)) {
      ctx.openTeam();
      return { title: '组队与复核依据', text: poolReport(c) };
    }
    if (/^(?:打开|查看)?(?:研究团队|组队依据|复核团队|待命模型|组队记录)$/.test(actionText)) {
      ctx.openTeam();
      return { title: '研究团队', text: c.pool.events.at(-1) ?? '正在匹配模型。' };
    }
    const match = /^(邀请|常驻|撤回|停用|恢复)(P[1-8])(?:复核|加入复核|加入)?$/i.exec(actionText);
    if (match || /^(开启|关闭|暂停)自动邀请$/.test(actionText)) {
      try {
        const actions: Record<string, Exclude<PoolControl['kind'], 'auto'>> = {
          邀请: 'invite',
          常驻: 'pin',
          撤回: 'release',
          停用: 'exclude',
          恢复: 'allow',
        };
        const command: PoolControl = match
          ? { kind: actions[match[1]], id: match[2].toUpperCase() }
          : { kind: 'auto', value: actionText.startsWith('开启') };
        useParallel.getState().managePool(command);
        ctx.openTeam(match?.[2].toUpperCase());
        return { title: '研究团队', text: useParallel.getState().project!.council!.pool!.events.at(-1)! };
      } catch (e) {
        return { title: '研究团队', text: reason(e) };
      }
    }
  }

  if (/^(?:打开|设置|配置|查看)成员模型$/.test(actionText) && (!project || c)) {
    ctx.configureModels(project ? 'project' : 'goal');
    return { title: '成员模型', text: '请在设置面板中管理连接，不要在讨论区发送密钥。' };
  }

  if (c?.seats) {
    if (
      ballot &&
      /^(?:为什么有分歧|分歧在哪里|谁投了哪一票|谁支持哪条路线|怎么裁决|分歧原因)[？?]?$/.test(actionText)
    ) {
      if (ballot.phase !== 'voting') ctx.arbitrate();
      return { title: '成员投票与依据', text: ballotText(c) };
    }
    const call =
      /^(?:打开裁决|参与裁决|查看分歧|查看投票|(?:我选|裁决|裁决为|选择)(?:分支)?([A-H]))$/i.exec(
        actionText,
      );
    if (call) {
      if (!ballot || ballot.phase === 'voting')
        return { title: '成员投票', text: '请等待全部成员完成评审。' };
      if (c.pool?.pending) {
        ctx.openTeam(c.pool.pending.id);
        return { title: '研究团队', text: '请等待复核完成，或在团队中撤回邀请。' };
      }
      ctx.arbitrate(call[1]?.toUpperCase());
      return {
        title: '成员表决',
        text:
          ballot.phase === 'split'
            ? '已打开裁决面板。核对证据、填写理由并确认后生效。'
            : '已打开表决记录。',
      };
    }
  }

  if (project && c) {
    if (/^(?:查看|打开|返回)(?:指定)?复核记录$/.test(actionText)) {
      ctx.viewReviews();
      return { title: '指定复核', text: '已打开本轮复核记录。' };
    }
    const claim =
      /^(?:请|帮我)?(?:指定复核|复核|重新核对|重新复核)(?:分支)?([A-H])?(?:的)?(?:推荐|建议|这条发言|这条记录|依据)?$/i.exec(
        actionText,
      );
    if (claim) {
      const id = claim[1]?.toUpperCase() ?? (/推荐|建议/.test(actionText) ? d?.recommendation?.id : undefined);
      const cited = c.messages
        .slice()
        .reverse()
        .find((m) => reviewable(project, m) && (!id || m.branch === id));
      if (cited) ctx.reviewClaim(cited.id);
      return {
        title: '指定复核',
        text: cited ? '请核对原发言并选择另一位成员。' : '当前没有可复核的有效发言。',
      };
    }
  }

  if (
    (/^(?:请|请帮我|帮我|开始|自动|自主|我想|我要)*(?:研究(?!助理|分支|报告|进度|历史|方向|结果|方案|目标是什么)|目标分子[：:]|以.+为目标|新目标[：:]|(?:启动|开始|创建)多分支研究)/.test(
      q,
    ) &&
      !/[?？]|怎么|如何|什么|为什么|假设|如果|不要|暂停|停止/.test(q)) ||
    (!project && multiRequest(q))
  ) {
    ctx.editGoal(q);
    if (project) ctx.setNewGoal(true);
    else ctx.startGoal(q);
    return {
      title: '多分支研究',
      text: project
        ? '请核对新目标。启动后将替换当前任务。'
        : useParallel.getState().project
          ? '已提交研究目标。'
          : '请核对目标与来源。',
    };
  }

  if (!project) return null;

  if (c && /^(?:加入讨论|向研究组提问|参与讨论|在讨论中说)[：:]/.test(q)) {
    try {
      useParallel.getState().post(q.replace(/^[^：:]+[：:]/, ''));
      ctx.showForum(true);
      ctx.setDesk(true);
      return { title: '已加入讨论', text: '发言已提交，成员将在讨论区回应。' };
    } catch (e) {
      return { title: '发言未提交', text: reason(e) };
    }
  }

  if (d) {
    const simple = q.trim().replace(/\s+/g, '');
    try {
      if (/^(暂停|继续|停止)(全部|所有分支)[。！!]*$/.test(simple)) {
        const op = simple.startsWith('暂停') ? 'pause' : simple.startsWith('继续') ? 'resume' : 'stop';
        if (
          (op === 'pause' && !running) ||
          (op === 'resume' && !paused) ||
          (op === 'stop' && !running && !paused)
        )
          throw Error('当前没有对应的任务。');
        useParallel.getState()[op]();
        return { title: '模型决策', text: '已' + simple.slice(0, 2) + '全部。' };
      }
      if (/^(查看|打开|回到)(模型决策|决策记录|推荐结果)$/.test(simple)) {
        ctx.showForum(false);
        ctx.setDesk(true);
        return { title: '研究决策', text: '已定位本轮决策。' };
      }
      const request = manual(q, selected);
      if (request) return { title: '已更新研究', text: ctx.applyCommand(request) };
      if (!project.branches.length) return null;
    } catch (e) {
      return { title: '核对指令', text: reason(e) };
    }
  }

  const cmd = instruction(project, selected, q.replace(/[，,]让?其[余他]分支继续[。！!]?$/, ''));
  if (!cmd) return null;
  try {
    if (cmd.type === 'problem') throw Error(cmd.text);
    if (cmd.type === 'revise') return { title: cmd.reason, text: ctx.revise(cmd.id, cmd.patch) };
    if (cmd.type === 'study')
      return { title: cmd.op === 'compare' ? '分支对照' : '研究助理', text: ctx.control(cmd) };
    if (cmd.type === 'retry' && cmd.id) {
      useParallel.getState().retry(cmd.id);
      ctx.setDesk(false);
      ctx.setSelected(cmd.id);
      ctx.setMode('space');
      ctx.setPanel('progress');
      return { title: '重新推理', text: '仅重跑分支 ' + cmd.id + '，按现有策略重新选择候选。' };
    }
    if (
      !project.branches.some(
        (b) => (!cmd.id || b.id === cmd.id) && ['paused', 'running'].includes(b.run.status),
      )
    )
      throw Error('没有可以停止的分支。');
    useParallel.getState().stop(cmd.id);
    return { title: '停止研究', text: '已停止' + (cmd.id ? '分支 ' + cmd.id : '所有未完成分支') + '。' };
  } catch (e) {
    return { title: '核对指令', text: reason(e) };
  }
}
