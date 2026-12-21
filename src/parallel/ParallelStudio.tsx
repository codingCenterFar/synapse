import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUp,
  BookOpen,
  ChartNoAxesColumn,
  Download,
  GitFork,
  Layers,
  Orbit,
  Radar,
  Radio,
  Network,
  Pause,
  Play,
  Plus,
  Save,
  Sparkles,
  Square,
} from 'lucide-react';
import type { View } from '../components/StudioHeader';
import { Modal } from '../components/ui/Modal';
import { useAssistant, useSpaceTarget } from '../assistant/bridge';
import { progress } from '../assistant/mission/engine';
import { report } from '../assistant/mission/insights';
import { researchSource, routeLabel, sourcePreference, type ResearchSource } from '../assistant/providers';
import type { Answer } from '../assistant/logic';
import { useWorkspace } from '../store/useWorkspace';
import { useWorkflow } from '../workflow/store';
import { openLens, type LensTools } from '../research-lens/launch';
import { intranetRouteEnabled } from '../services/network';
import { useParallel } from './engine';
import { useStudyWarning } from './session';
import { retainedBranches, retainStudy } from './archive';
import { comparison, compareText, finished, coverage } from './metrics';
import { reply, instruction } from './conversation';
import type { ParallelProject, Revision } from './types';
import { multiRequest, type BranchLaunch, type StudyCommand } from './entry';
import { BranchSpace } from './BranchSpace';
import { Inspector, type Panel } from './Inspector';
import { Advantages, PairedRoutes } from './Compare';
import { GoalForm, previewGoal, readGoal } from './GoalForm';
import './parallel.css';
import { DecisionDesk, BranchActions } from './DecisionDesk';
import { manual, explain, phaseName, providerName } from './guidance';
import type { Intervention } from './governance';
import { active } from './decisions';

import { CouncilDesk, TeamComposer, discussionText } from './CouncilDesk';
import { ReviewRequest } from './ReviewRequest';
import { reviewable, reviewThreads } from './objections';
import { speakerName, transcript } from './council';
import { PoolSettings } from './PoolSettings';
import { PoolTeam, PoolNotice, poolReport } from './PoolTeam';
import { loadPool, rememberPool, poolPreferred } from './pool-registry';
import { activeCount, type PoolControl } from './pool-review';
import type { PoolEntry, PoolSkill } from './pool-types';
import { ModelFleet } from './ModelFleet';
import { Arbitration, ballotText, verdictLabels } from './Arbitration';
import { containsCredential, loadAssignments, rememberAssignments } from './seat-ref';
import type { Statement, Ballot, SeatRef } from './council-types';
import { AbilitySpace } from './AbilitySpace';
import { PortraitInspector } from './ModelPortrait';
import { useProfiles, profileFor } from './pool-learning';
import { profileLabel } from './ability-routing';
import { EvolutionSpace } from './EvolutionSpace';
import { EvolutionDesk, EvolutionStart, TrialBadge, useTeamFrames, type EvolutionTab } from './EvolutionDesk';

import { stopTrial, useTrial } from './evolution-runner';
import { LoopDesk, visualFor, stageFor, explainWatch, type BindingIntent } from './LoopDesk';
import { LoopSpace } from './LoopSpace';
import { stateLabel } from './loop-policy';
import { useLoops } from './loop-store';
import type { LoopStage } from './loop-types';
type Mode = 'space' | 'pair' | 'summary' | 'ability' | 'evolution' | 'loop';
interface Props {
  launch: BranchLaunch;
  onClose: () => void;
  navigate: (v: View) => void;
}
const reason = (e: unknown) => (e instanceof Error ? e.message : '未能完成操作，请核对当前分支。');
function download(p: ParallelProject) {
  const content = [
    '# ' + p.goal.target.name + ' · 多分支研究',
    ...(p.director
      ? [
          '## 模型决策 · ' + providerName(p),
          p.director.recommendation
            ? '建议优先评审 ' +
              p.director.recommendation.id +
              '。' +
              p.director.recommendation.reason +
              ' ' +
              p.director.recommendation.caveat
            : phaseName[p.director.phase],
          ...p.director.history.map(
            (h) =>
              h.at +
              ' · ' +
              (h.actor === 'model' ? '模型' : h.actor === 'user' ? '人工' : '系统') +
              ' · ' +
              h.title +
              ' · ' +
              h.reason.replace(/[\\`*_{}\[\]()<>!|#]/g, '\\$&'),
          ),
        ]
      : []),
    ...(p.council ? discussionText(p.council) : []),
    ...(p.council?.pool ? ['## 模型池组队与独立复核', poolReport(p.council)] : []),
    ...(p.council?.ballot
      ? ['## 成员表决', ballotText(p.council).replace(/[\\`*_{}\[\]()<>!|]/g, '\\$&')]
      : []),
    compareText(p).replace(/[\\`*_{}\[\]()<>!|]/g, '\\$&'),
    ...p.branches
      .filter(finished)
      .map(
        ({ id, name, run }) =>
          '## 分支 ' +
          id +
          ' · ' +
          name +
          ' · R' +
          run.revision +
          '\n\n' +
          report({ ...run, progress: progress(run) }),
      ),
  ].join('\n\n');
  const url = URL.createObjectURL(new Blob([content], { type: 'text/markdown;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = p.goal.target.name + '-多分支研究.md';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
export default function ParallelStudio({ launch, onClose, navigate }: Props) {
  const project = useParallel((s) => s.project);
  const warning = useStudyWarning((s) => s.text);
  const [current] = useState(() => {
    const input = useWorkspace.getState().input;
    return launch.target ?? input.targetSmiles ?? input.smiles;
  });
  const [source, setSource] = useState<ResearchSource>(
    () =>
      sourcePreference(launch.text ?? '') ??
      launch.source ??
      (launch.start ? undefined : project?.goal.routeSource) ??
      (intranetRouteEnabled() ? 'intranet' : 'local'),
  );
  const [auto, setAuto] = useState(true);
  const [councilMode, setCouncilMode] = useState(!/五策略模式|经典模式/.test(launch.text ?? ''));
  const c = project?.council;
  const [entries, setPoolEntries] = useState(loadPool);
  const [pooled, setPooled] = useState(poolPreferred);
  const [poolSetup, setPoolSetup] = useState<'goal' | 'project'>();
  const [poolPanel, showPool] = useState<string>();
  const portraitEntries = c?.pool?.entries ?? entries;
  const profiles = useProfiles();
  const measuredEntries = portraitEntries.filter((e) => profileFor(e, profiles));
  const frames = useTeamFrames(portraitEntries, project);
  const trial = useTrial();
  const [frameId, setFrameId] = useState<string>();
  const [memberKey, selectNode] = useState<string>();
  const [labRef, setLabRef] = useState<string>();
  const [evoTab, setEvoTab] = useState<EvolutionTab>('team');
  const past = frames.findIndex((f) => f.id === frameId);
  const frameIndex = past < 0 ? frames.length - 1 : past;
  function seek(i: number) {
    setFrameId(i === frames.length - 1 ? undefined : frames[i]?.id);
  }
  function evolve(tab: EvolutionTab = 'team') {
    setEvoTab(tab);
    setFrameId(undefined);
    selectNode(undefined);
    setMode('evolution');
    setFeedback('');
  }
  const [portraitId, setPortraitId] = useState('');
  const [axis, setAxis] = useState<PoolSkill>();
  const [at, setAt] = useState<number>();
  const portrait =
    portraitEntries.find((e) => e.id === portraitId) ?? measuredEntries[0] ?? portraitEntries[0];
  const highlight = portrait && profileFor(portrait, profiles)?.history.at(-1)?.skills[0];
  const activeAxis = axis ?? highlight ?? 'planning';
  function selectPortrait(id: string) {
    setPortraitId(id);
    setAxis(undefined);
    setAt(undefined);
  }
  function viewAbility(id?: string) {
    if (!portraitEntries.length) {
      configurePool(c?.pool ? 'project' : 'goal');
      return;
    }
    if (id) selectPortrait(id);
    setFeedback('');
    setMode('ability');
  }

  function openTeam(id = '') {
    setMode('space');
    showPool(id);
    requestAnimationFrame(() => {
      const node = main.current?.querySelector('.pt-team');
      if (node && node.getBoundingClientRect().top > innerHeight * 0.72)
        node.scrollIntoView({ block: 'center' });
    });
  }
  function configurePool(where: 'goal' | 'project') {
    stopTrial('更改设置前已停止动态测评。');
    if (project && running) useParallel.getState().pause();
    setPoolSetup(where);
  }
  function applyPool(list: PoolEntry[]) {
    if (poolSetup === 'project' && c?.pool) {
      if (!list.length) throw Error('当前研究需要模型池，可在新目标中退出自动组队。');
      useParallel.getState().updatePool(list);
      setFeedback(
        useParallel.getState().project?.director?.phase === 'paused'
          ? '连接已核对，点击「继续全部」恢复研究。'
          : '模型池已更新。',
      );
    }
    setPoolEntries(list);
    setPooled(!!list.length);
    rememberPool(list);
    setError('');
  }
  const [assignments, setAssignments] = useState(loadAssignments);
  const [editing, setEditing] = useState<'project' | 'goal'>();
  const [judging, setJudging] = useState<{ data: Ballot; initial?: string }>();
  const ballot = c?.ballot;
  const deliberation = useRef<{ ballot: Ballot; selection: string; reason: string }>();
  function configure(where: 'project' | 'goal') {
    if (where === 'project' && c?.pool) return configurePool(where);
    if (project && project.director?.phase === 'complete' && project.council?.speaking) {
      setFeedback('正在处理追问，等待回应后即可更改模型。');
      return;
    }
    if (project && running) {
      useParallel.getState().pause();
      setFeedback('已暂停研究，核对模型连接后可继续。');
    }
    setEditing(where);
  }
  function applyModels(seats: SeatRef[]) {
    if (editing === 'project') {
      if (!seats.length) throw Error('已有多模型研究需要重新绑定所有成员。');
      useParallel.getState().bindSeats(seats);
      setDesk(true);
      showForum(true);
      setOpenReviews(false);
      setSelectedMember(undefined);
      setQuote(undefined);
      setFeedback('已更新成员模型，点击「继续全部」后重新评估。');
    }
    setAssignments(seats);
    rememberAssignments(seats);
  }
  function arbitrate(initial?: string) {
    const current = useParallel.getState().project?.council;
    if (current?.pool?.pending) {
      openTeam(current.pool.pending.id);
      return;
    }
    const latest = current?.ballot;
    if (!latest || latest.phase === 'voting') {
      setFeedback('成员全部提交后可以查看结果。');
      return;
    }
    setJudging({
      data: latest,
      initial:
        initial ?? (deliberation.current?.ballot === latest ? deliberation.current.selection : undefined),
    });
  }
  const [reviewId, setReviewId] = useState<string>();
  const original = c?.messages.find((m) => m.id === reviewId);
  const [openReviews, setOpenReviews] = useState(false);
  function reviewClaim(id: string) {
    setReviewId(id);
    setFeedback('');
  }
  function viewReviews() {
    setSelectedMember(undefined);
    setQuote(undefined);
    setDesk(true);
    showForum(true);
    setOpenReviews(true);
  }
  const [forum, showForum] = useState(true);
  const [selectedMember, setSelectedMember] = useState<string>();
  const [quote, setQuote] = useState<Statement>();
  const composer = useRef<HTMLInputElement>(null);
  const adaptive = auto && source !== 'demo';
  const d = project?.director;
  const [desk, setDesk] = useState(true);
  const [text, setText] = useState(() => launch.text || (current ? '研究当前分子' : '研究阿司匹林'));
  const [error, setError] = useState('');
  const [newGoal, setNewGoal] = useState(
    !!project && (!!launch.start || (!!launch.target && launch.target !== project.goal.target.smiles)),
  );
  const [selected, setSelected] = useState('A');
  const [mode, setMode] = useState<Mode>('space');
  const loop = useLoops();
  const watch = loop.items.find((w) => w.id === loop.selected) ?? loop.items[0];
  const [intent, bindLoop] = useState<BindingIntent>();
  const [loopStage, pickLoop] = useState<LoopStage>(() => stageFor(watch));
  const [step, focusStep] = useState<string>();
  useEffect(() => {
    pickLoop(stageFor(watch));
    focusStep(undefined);
  }, [watch?.id, watch?.phase, watch?.reading?.updateId]);
  const [panel, setPanel] = useState<Panel>('progress');
  const [pair, setPair] = useState(['A', 'B']);
  const [choices, setChoices] = useState<string[]>();
  const selectionAtOpen = useRef(new Map<string, number>());
  const [saveError, setSaveError] = useState('');
  const [question, setQuestion] = useState('');
  const [feedback, setFeedback] = useState('');
  const [previewText, setPreviewText] = useState(text);
  const initial = useRef(false);
  const previousRec = useRef<string>();
  useEffect(() => {
    const key =
      d?.recommendation && project?.id + '/' + d.recommendation.id + '/' + d.recommendation.revision;
    if (key !== previousRec.current && d?.recommendation && desk && mode === 'space')
      setSelected(d.recommendation.id);
    previousRec.current = key;
  }, [d?.recommendation, project?.id, desk, mode]);
  const main = useRef<HTMLElement>(null);
  const view = useMemo(
    () => project ?? previewGoal(previewText, current, source, adaptive),
    [project, previewText, current, source, adaptive],
  );
  const branch = view.branches.find((b) => b.id === selected) ?? view.branches[0];
  const summary = useMemo(() => comparison(view), [view]);
  const { done } = summary;
  const visual = useMemo(() => visualFor(watch, view.goal.target), [watch, view.goal.target]);
  const history = useWorkspace((s) => s.history);
  const drafts = useWorkflow((s) => s.drafts);
  const receipts = useMemo(() => (project ? retainedBranches(project) : []), [project, history, drafts]);
  const receipt = receipts.find((r) => r.id === selected);
  const remaining = view.branches.filter(finished).filter((b) => !receipts.some((r) => r.id === b.id));
  const running =
    (!!d && ['planning', 'reviewing', 'recommending', 'running'].includes(d.phase)) ||
    (!!project && view.branches.some((b) => b.run.status === 'running'));
  const paused = d?.phase === 'paused' || (!!project && view.branches.some((b) => b.run.status === 'paused'));
  const available = view.branches.filter((b) => b.run.ranking?.chosen).map((b) => b.id);
  const activeMode =
    (mode === 'ability' && !portrait) || (mode === 'evolution' && !frames.length)
      ? 'space'
      : mode === 'pair' && pair.some((id) => !available.includes(id))
        ? 'space'
        : mode;
  function edit(value: string) {
    setError('');
    setText(value);
    const explicit = sourcePreference(value);
    if (explicit) setSource(explicit);
  }
  function start(value = text) {
    try {
      if (containsCredential(value)) throw Error('请从目标中移除密钥，改在「成员模型」中配置。');
      const goal = readGoal(value, current, source);
      if (value === text && goal.routeSource !== source)
        throw Error('文字指定的来源与下拉选择不一致，请修改目标或来源。');
      const mode =
        !auto || goal.routeSource === 'demo'
          ? 'fixed'
          : councilMode && !/五策略模式|经典模式/.test(value)
            ? 'council'
            : 'agent';
      const usePool = mode === 'council' && (pooled || /模型池|自动组队|自主组队/.test(value));
      if (usePool && !entries.length) {
        setPoolSetup('goal');
        setError('请解锁或配置模型池，确认可用模型后启动研究。');
        return;
      }
      useParallel
        .getState()
        .start(goal, mode, mode === 'council' && !usePool ? assignments : [], usePool ? entries : []);
      showPool(undefined);
      showForum(true);
      setSelectedMember(undefined);
      setQuote(undefined);
      setDesk(true);
      setError('');
      setFeedback('');
      setQuestion('');
      setNewGoal(false);
      setChoices(undefined);
      setSource(researchSource(goal));
      setReviewId(undefined);
      setOpenReviews(false);
      setSelected('A');
      setPanel('progress');
      setMode('space');
    } catch (e) {
      setError(reason(e));
    }
  }
  useEffect(() => {
    main.current?.focus({ preventScroll: true });
    if (initial.current) return;
    initial.current = true;
    if (launch.start && !project) start();
    if (
      launch.command &&
      (project ||
        /模型池|画像|能力空间|成长记录|团队进化|研究挑战|实验结果|闭环|跟踪|ACCS/.test(launch.command))
    )
      send(launch.command);
  }, []);
  useEffect(() => {
    if (project) return;
    const timer = setTimeout(() => setPreviewText(text), 300);
    return () => clearTimeout(timer);
  }, [text, project]);
  useEffect(() => {
    if (!feedback) return;
    const timer = setTimeout(() => setFeedback(''), 3600);
    return () => clearTimeout(timer);
  }, [feedback]);
  useEffect(() => {
    const escape = (e: KeyboardEvent) => {
      if (
        e.key !== 'Escape' ||
        e.defaultPrevented ||
        e.isComposing ||
        useAssistant.getState().open ||
        document.querySelector('[role="dialog"]') ||
        (e.target instanceof Element && e.target.closest('input,textarea,select'))
      )
        return;
      onClose();
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [onClose]);
  function choose(id: string) {
    if (mode === 'ability' || mode === 'evolution' || mode === 'loop') setMode('space');
    showPool(undefined);
    setSelectedMember(undefined);
    setQuote(undefined);
    setFeedback('');
    setSelected(id);
    setDesk(false);
    if (activeMode === 'pair' && !pair.includes(id)) {
      if (available.includes(id)) setPair([pair[0], id]);
      else setMode('space');
    }
  }
  function archive(id?: string) {
    const options = remaining.filter((b) => !id || b.id === id);
    if (!options.length) throw Error('请先完成分支研究，已保留的版本无需重复保存。');
    selectionAtOpen.current = new Map(options.map((b) => [b.id, b.run.revision]));
    setChoices(options.filter((b) => !!id || active(b)).map((b) => b.id));
    setSaveError('');
    setFeedback('');
  }
  function save() {
    if (!project || !choices?.length) return;
    try {
      if (
        choices.some(
          (id) => !remaining.some((b) => b.id === id && b.run.revision === selectionAtOpen.current.get(id)),
        )
      )
        throw Error('分支已发生变化，请重新打开保留窗口核对。');
      const saved = retainStudy(project, choices);
      setChoices(undefined);
      if (!saved.some((r) => r.id === selected)) choose(saved[0].id);
      setFeedback('已将 ' + saved.map((r) => r.id).join('、') + ' 的路线与独立草稿保留到工作台。');
    } catch (e) {
      setSaveError(reason(e));
    }
  }
  function open(dest: 'workflow' | 'space' | 'timeline' | 'routes') {
    if (!receipt) return;
    if (dest === 'timeline') {
      openLens({ timeline: true, nodeId: receipt.nodeId });
      return;
    }
    if (dest === 'workflow' && receipt.draftId) {
      const store = useWorkflow.getState();
      const warning = store.document.id === receipt.draftId ? null : store.openDraft(receipt.draftId);
      if (warning) {
        setFeedback(warning);
        return;
      }
      navigate('workflow');
      return;
    }
    if (dest === 'space' && branch.run.result) {
      useSpaceTarget.setState({
        target: {
          batchId: receipt.batchId,
          resultId: branch.run.result.id,
          routeId: receipt.routeId,
          draftId: receipt.draftId,
        },
      });
      navigate('space');
      return;
    }
    useWorkspace.getState().openBatch(receipt.batchId);
    navigate('routes');
  }
  function compare(first?: string, second?: string) {
    if (first && second) {
      if (![first, second].every((id) => available.includes(id)))
        throw Error('请等待这两个分支完成路线筛选。');
      setPair([first, second]);
      setSelected(first);
      setMode('pair');
    } else setMode('summary');
  }
  function applyCommand(cmd: Intervention) {
    useParallel.getState().intervene(cmd);
    const after = useParallel.getState().project!;
    if (cmd.kind === 'fork') {
      choose(after.branches.at(-1)!.id);
      setPanel('progress');
      setMode('space');
    }
    if (cmd.kind === 'focus' || cmd.kind === 'conclude') {
      setDesk(true);
      showForum(!!c);
    }
    return after.director!.history.at(-1)!.title;
  }
  function act(cmd: Intervention) {
    try {
      setFeedback(applyCommand(cmd));
    } catch (e) {
      setFeedback(reason(e));
    }
  }
  function control(cmd: StudyCommand) {
    const { op, id, other } = cmd;
    if (!project) throw Error('请先启动多分支研究。');
    const group = id ? '分支 ' + id : '全部分支';
    if (op === 'pause' || op === 'resume') {
      const target = project.branches.filter(
        (b) => (!id || b.id === id) && b.run.status === (op === 'pause' ? 'running' : 'paused'),
      );
      if (!target.length && !(d && !id && (op === 'pause' ? running : paused)))
        throw Error(group + ' 当前没有可' + (op === 'pause' ? '暂停' : '继续') + '的任务。');
      useParallel.getState()[op](id);
      if (id) {
        choose(id);
        setPanel('progress');
      }
      return (op === 'pause' ? '已暂停 ' : '已继续 ') + (target.map((b) => b.id).join('、') || '模型决策');
    }
    if (op === 'archive') {
      archive(id);
      return '请在保留窗口核对分支。';
    }
    if (op === 'compare') {
      compare(id, other);
      return compareText(
        id && other
          ? { ...project, branches: project.branches.filter((b) => [id, other].includes(b.id)) }
          : project,
      );
    }
    if (op === 'branches') {
      setMode('space');
      return '已返回三维全景。';
    }
    if (id) choose(id);
    setPanel(op === 'evidence' ? 'evidence' : op === 'tune' ? 'tune' : 'progress');
    return (
      '已打开分支 ' +
      (id ?? selected) +
      ' 的' +
      (op === 'evidence' ? '实验依据' : op === 'tune' ? '调整面板' : '研究进度') +
      '。'
    );
  }
  function revise(id: string, patch: Revision) {
    useParallel.getState().revise(id, patch);
    setDesk(false);
    setSelected(id);
    setPanel('progress');
    setMode('space');
    const next = useParallel.getState().project!.branches.find((b) => b.id === id)!.run;
    return (
      id +
      ' 已更新至 R' +
      next.revision +
      ' · ' +
      (next.status === 'paused'
        ? '仍保持暂停，继续后生效'
        : next.result
          ? '复用候选，重新核对依据和草稿'
          : '正在重新推理') +
      '。其他分支未改动。'
    );
  }
  function submit(q: string): Answer | null {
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
      setMode('loop');
      pickLoop(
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
      setMode('loop');
      const id = monitor[1] ? Number(monitor[1]) : undefined;
      const previous = id && loop.items.find((w) => w.latest.experimentId === id);
      if (previous) loop.choose(previous.id);
      else if (id || /绑定|跟踪/i.test(actionText)) bindLoop({ experiment: id });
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
      setMode('loop');
      if (actionText === '暂停跟踪') loop.pause(watch.id);
      else if (/^(继续|恢复)/.test(actionText)) loop.resume(watch.id);
      else if (actionText === '立即同步') void loop.refresh(watch.id);
      else
        pickLoop(
          actionText.includes('复盘') ? 'review' : actionText.includes('草稿') ? 'proposal' : 'evidence',
        );
      return {
        title: '实验闭环',
        text: explainWatch(useLoops.getState().items.find((x) => x.id === watch.id) ?? watch),
      };
    }
    if (
      /^(?:打开|查看|进入)?(?:团队进化|协作网络|研究挑战|动态题库|实验结果|回填实验结果)$/.test(actionText)
    ) {
      evolve(/挑战|题库/.test(actionText) ? 'tasks' : /实验结果/.test(actionText) ? 'results' : 'team');
      if (actionText === '回填实验结果' && frames.length) setLabRef('');
      return {
        title: '团队进化',
        text: frames.length ? '已打开团队协作、挑战和实验记录。' : '请先在模型池中启用模型。',
      };
    }
    const ability =
      /^(?:查看|打开|进入)?(P[1-8])?(?:的)?(?:能力空间|能力画像|模型画像|成长记录|模型成长)$/.exec(
        actionText.toUpperCase(),
      );
    if (ability) {
      const id = ability[1];
      if (id && !portraitEntries.some((e) => e.id === id))
        return { title: '能力画像', text: '模型池中没有这个编号。' };
      viewAbility(id);
      const entry = portraitEntries.find((e) => e.id === id) ?? portrait;
      return {
        title: '能力画像',
        text: entry
          ? entry.id + ' · ' + entry.model + ' · ' + (profileFor(entry) ? profileLabel(entry) : '尚未评测')
          : '请在模型池中连接并评测模型。',
      };
    }
    if (/^(?:打开|设置|配置|查看)模型池$/.test(actionText)) {
      if (project && c?.pool && actionText === '查看模型池') openTeam();
      else configurePool(project && c?.pool ? 'project' : 'goal');
      return { title: '模型池', text: '可在模型池中管理模型、专长与加密保存。' };
    }
    if (c?.pool) {
      if (/^(?:为什么|为何|如何|怎么).*(?:组队|分工|选人|邀请|增减成员|选择模型)/.test(actionText)) {
        openTeam();
        return { title: '组队与复核依据', text: poolReport(c) };
      }
      if (/^(?:打开|查看)?(?:研究团队|组队依据|复核团队|待命模型|组队记录)$/.test(actionText)) {
        openTeam();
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
          openTeam(match?.[2].toUpperCase());
          return { title: '研究团队', text: useParallel.getState().project!.council!.pool!.events.at(-1)! };
        } catch (e) {
          return { title: '研究团队', text: reason(e) };
        }
      }
    }
    if (/^(?:打开|设置|配置|查看)成员模型$/.test(actionText) && (!project || c)) {
      configure(project ? 'project' : 'goal');
      return { title: '成员模型', text: '请在设置面板中管理连接，不要在讨论区发送密钥。' };
    }
    if (c?.seats) {
      if (
        ballot &&
        /^(?:为什么有分歧|分歧在哪里|谁投了哪一票|谁支持哪条路线|怎么裁决|分歧原因)[？?]?$/.test(actionText)
      ) {
        if (ballot.phase !== 'voting') arbitrate();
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
          openTeam(c.pool.pending.id);
          return { title: '研究团队', text: '请等待复核完成，或在团队中撤回邀请。' };
        }
        arbitrate(call[1]?.toUpperCase());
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
      const exact = q
        .trim()
        .normalize('NFKC')
        .replace(/\s+/g, '')
        .replace(/[。!]+$/, '');
      if (/^(?:查看|打开|返回)(?:指定)?复核记录$/.test(exact)) {
        viewReviews();
        return { title: '指定复核', text: '已打开本轮复核记录。' };
      }
      const claim =
        /^(?:请|帮我)?(?:指定复核|复核|重新核对|重新复核)(?:分支)?([A-H])?(?:的)?(?:推荐|建议|这条发言|这条记录|依据)?$/i.exec(
          exact,
        );
      if (claim) {
        const id = claim[1]?.toUpperCase() ?? (/推荐|建议/.test(exact) ? d?.recommendation?.id : undefined);
        const cited = c.messages
          .slice()
          .reverse()
          .find((m) => reviewable(project, m) && (!id || m.branch === id));
        if (cited) reviewClaim(cited.id);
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
      edit(q);
      if (project) setNewGoal(true);
      else start(q);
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
        showForum(true);
        setDesk(true);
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
          showForum(false);
          setDesk(true);
          return { title: '研究决策', text: '已定位本轮决策。' };
        }
        const request = manual(q, selected);
        if (request) return { title: '已更新研究', text: applyCommand(request) };
        if (!project.branches.length) return null;
      } catch (e) {
        return { title: '核对指令', text: reason(e) };
      }
    }
    const cmd = instruction(project, selected, q.replace(/[，,]让?其[余他]分支继续[。！!]?$/, ''));
    if (!cmd) return null;
    try {
      if (cmd.type === 'problem') throw Error(cmd.text);
      if (cmd.type === 'revise') return { title: cmd.reason, text: revise(cmd.id, cmd.patch) };
      if (cmd.type === 'study')
        return { title: cmd.op === 'compare' ? '分支对照' : '研究助理', text: control(cmd) };
      if (cmd.type === 'retry' && cmd.id) {
        useParallel.getState().retry(cmd.id);
        setDesk(false);
        setSelected(cmd.id);
        setMode('space');
        setPanel('progress');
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
  function pickMember(id?: string) {
    if (mode === 'ability' || mode === 'evolution' || mode === 'loop') setMode('space');
    showPool(undefined);
    setOpenReviews(false);
    setSelectedMember(id);
    setQuote(undefined);
    setDesk(true);
    showForum(true);
    const b = project?.branches.find((x) => x.author === id && !x.disposition);
    if (id && b) setSelected(b.id);
  }
  function join(member?: string, reply?: Statement) {
    pickMember(member);
    setQuote(reply);
    setFeedback('');
    requestAnimationFrame(() => composer.current?.focus());
  }
  function post(text: string) {
    try {
      useParallel.getState().post(text, selectedMember, quote?.id);
      setOpenReviews(false);
      showForum(true);
      setDesk(true);
      setQuote(undefined);
      setQuestion('');
      setFeedback('');
    } catch (e) {
      setFeedback(reason(e));
    }
  }
  function send(q: string, typed = false) {
    if (!q.trim()) return;
    if (typed && containsCredential(q)) {
      setFeedback('请仅在「成员模型」设置中填写密钥。');
      setQuestion('');
      return;
    }
    if (
      typed &&
      mode !== 'loop' &&
      c &&
      (selectedMember || quote) &&
      !/^(?:暂停跟踪|继续跟踪|恢复跟踪|立即同步|查看偏差|查看复盘|查看下一轮草稿|查看实测依据|为什么复盘|(?:跟踪|绑定)\s*ACCS|(?:打开|查看)?(?:实验闭环|科研闭环|团队进化|研究挑战|实验结果|回填实验结果|协作网络)|查看模型池|打开模型池|查看研究团队|查看组队|(?:邀请|常驻|停用|撤回|恢复)\s*P[1-8]|打开裁决|参与裁决|裁决|查看投票|查看分歧|配置成员模型)/.test(
        q.trim(),
      )
    ) {
      post(q);
      return;
    }
    const response = submit(q.trim());
    if (response) {
      setFeedback(
        mode === 'loop' && response.title === '实验闭环'
          ? (response.text.split('\n')[1] ?? response.text.split('\n')[0])
          : response.text.split('\n')[0],
      );
      setQuestion('');
    } else if (typed && c) {
      post(q);
    } else {
      useAssistant.getState().ask(q);
      setQuestion('');
    }
  }
  const key =
    'study/' +
    view.id +
    '/' +
    view.branches.map((b) => b.run.revision).join('-') +
    '/' +
    selected +
    '/' +
    (d?.history.length ?? 0);
  useLayoutEffect(() => {
    const tools: LensTools = {
      key,
      title: '多分支研究',
      hint: project
        ? project.goal.target.name +
          (branch ? ' · 分支 ' + selected + ' · R' + branch.run.revision : ' · 模型规划')
        : '等待目标',
      context: project
        ? '多分支研究，当前选中 ' +
          selected +
          '。仅供实验评审。' +
          (d
            ? '当前阶段 ' +
              phaseName[d.phase] +
              (d.recommendation ? '，推荐 ' + d.recommendation.id : '') +
              '。'
            : '') +
          project.branches
            .map(({ id, name, run, disposition, mergedInto }) => {
              const route = run.ranking?.chosen,
                c = coverage(run);
              return (
                id +
                ' ' +
                name +
                ' R' +
                run.revision +
                ' ' +
                (disposition === 'merged'
                  ? '合并至 ' + mergedInto
                  : disposition === 'retired'
                    ? '已淘汰'
                    : progress(run)) +
                (route
                  ? '，' +
                    route.steps +
                    ' 步，评分 ' +
                    route.score +
                    '，可得性指标 ' +
                    route.availability +
                    '%'
                  : '') +
                (run.bundle
                  ? '，有出处 ' +
                    c.covered +
                    '/' +
                    c.total +
                    '，有结构匹配专利 ' +
                    c.exact +
                    ' 步' +
                    (c.offline ? '，检索不完整' : '')
                  : '，暂无依据')
              );
            })
            .join('。')
        : '请等待研究目标。',
      suggestions:
        mode === 'loop' && watch
          ? ['查看实测依据', '为什么要复盘？', '查看下一轮草稿']
          : c?.pool?.pending
            ? ['查看研究团队', '为什么邀请这位模型？', '查看投票']
            : ballot?.phase === 'split'
              ? ['查看投票', '为什么有分歧？', '参与裁决']
              : c
                ? ['介绍各成员的策略', '本轮有哪些质疑和核对？', '为什么推荐这个分支？']
                : d
                  ? ['为什么推荐这个分支？', '查看本轮决策依据', '如何调整研究方向？']
                  : project
                    ? ['比较各分支的优劣', '分支 ' + selected + ' 有哪些文献依据？', '如何调整分支方向？']
                    : ['如何让模型规划研究方向？'],
      answer: (q) =>
        mode === 'loop' && watch && /进度|实测|预测|偏差|复盘|下一轮|实验结果/.test(q)
          ? { title: '实验闭环', text: explainWatch(watch) }
          : c?.pool && /组队|待命|邀请|模型池|团队构成/.test(q)
            ? { title: '自主研究组', text: poolReport(c) }
            : c && ballot && /分歧|裁决|选票|投票|谁支持|为什么推荐/.test(q)
              ? { title: '成员表决与依据', text: ballotText(c) }
              : c && project && /复核记录|异议结果|指定复核/.test(q)
                ? {
                    title: '指定复核记录',
                    text:
                      reviewThreads(project)
                        .map(
                          (r) =>
                            r.request.branch +
                            ' · R' +
                            r.request.revision +
                            ' · ' +
                            speakerName(c, r.request.target!) +
                            ' · ' +
                            (r.receipt?.fact ?? (r.status === 'cancelled' ? '已取消' : '等待复核')) +
                            (r.current ? '' : ' · 历史版本'),
                        )
                        .join('\n') || '暂无指定复核记录。',
                  }
                : c?.members.length && /成员|角色|讨论|质疑|交叉验证/.test(q)
                  ? {
                      title: '研究组 · ' + c.members.length + ' 位成员',
                      text:
                        c.members
                          .map((m) =>
                            [m.role, c.seats?.find((s) => s.slot === m.id)?.model, m.strategy, m.brief]
                              .filter(Boolean)
                              .join(' · '),
                          )
                          .join('\n') +
                          '\n' +
                          transcript(project!) || '正在组建研究组。',
                    }
                  : project
                    ? (explain(project, q) ?? reply(project, selected, q))
                    : {
                        title: '设定一个研究目标',
                        text: '告诉我“研究阿司匹林”，或在工作室输入单分子 SMILES。模型会匹配目标、规划策略并复核证据。',
                      },
      submit,
      execute: (cmd) => {
        if (cmd.type !== 'study' || useAssistant.getState().lens?.key !== key)
          throw Error('分支版本已变，请重新提问。');
        return control(cmd);
      },
    };
    useAssistant.setState({ lens: tools });
    return () => {
      if (useAssistant.getState().lens === tools) useAssistant.setState({ lens: undefined });
    };
  }, [
    project,
    selected,
    mode,
    pair,
    panel,
    history,
    drafts,
    source,
    auto,
    councilMode,
    portraitId,
    watch,
    frames,
    profiles,
    assignments,
    entries,
    pooled,
    key,
  ]);
  const form = (
    <GoalForm
      pool={entries}
      poolActive={pooled}
      openPool={() => configurePool('goal')}
      seats={assignments}
      openModels={() => configure('goal')}
      adaptive={adaptive}
      council={adaptive && councilMode}
      setCouncil={setCouncilMode}
      setAdaptive={setAuto}
      text={text}
      edit={edit}
      current={current}
      source={source}
      setSource={(s) => {
        setSource(s);
        setError('');
      }}
      error={error}
      replace={!!project}
      onSubmit={() => start()}
    />
  );
  return (
    <main className="studio-main lens-host ps-host" ref={main} tabIndex={-1} aria-label="多分支研究工作室">
      <div
        className="ps-shell"
        data-id={selected}
        data-adaptive={!!d || (!project && adaptive)}
        data-phase={d?.phase}
        data-council={!!c}
        data-mode={activeMode}
        data-abilities={!!portraitEntries.length}
        data-evolution="true"
        data-trial={trial.busy}
        data-fleet={!!c?.seats}
        data-pool={c?.pool?.phase}
        data-guest={c?.pool?.pending?.id}
        data-ballot={ballot?.phase}
        data-council-stage={c?.stage}
      >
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
              <button
                className="gd-chip"
                onClick={() => {
                  setMode('space');
                  setDesk(true);
                  showForum(false);
                }}
              >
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
                  onClick={() =>
                    activeMode === 'loop' ||
                    activeMode === 'ability' ||
                    activeMode === 'evolution' ||
                    poolPanel === undefined
                      ? openTeam()
                      : showPool(undefined)
                  }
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
                    onClick={() => configure('project')}
                  >
                    <GitFork size={14} />
                    成员模型{c.seats ? ' · ' + c.seats.length : ''}
                  </button>
                )
              )}
              {running && (
                <button className="ps-button" onClick={() => send('暂停全部')}>
                  <Pause size={14} />
                  暂停全部
                </button>
              )}
              {paused && (
                <button className="ps-button" onClick={() => send('继续全部')}>
                  <Play size={14} />
                  继续全部
                </button>
              )}
              {(paused || running) && (
                <button
                  className="ps-button"
                  aria-label="停止全部"
                  title="停止全部"
                  onClick={() => send('停止全部')}
                >
                  <Square size={13} />
                </button>
              )}
              <button
                className="ps-button"
                onClick={() => {
                  setError('');
                  setNewGoal(true);
                }}
              >
                <Plus size={15} />
                新目标
              </button>
              {done.length > 0 && (
                <button
                  className="ps-button"
                  aria-label="下载对比报告"
                  title={c ? '报告包含本轮讨论与个人发言' : '下载对比报告'}
                  onClick={() => download(project)}
                >
                  <Download size={15} />
                </button>
              )}
              {remaining.length ? (
                <button className="ps-button ps-primary" onClick={() => archive()}>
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
        {warning && (
          <div className="ps-error" role="alert">
            {warning}
          </div>
        )}
        <div className="ps-grid" data-idle={!project}>
          <section className="ps-visual">
            <div className="ps-bar">
              <div className="ps-views">
                {(
                  [
                    ['space', '三维全景', Orbit],
                    ...(portraitEntries.length ? [['ability', '能力空间', Radar] as const] : []),
                    ['evolution', '团队进化', Network],
                    ['loop', '实验闭环', Radio],
                    ['pair', '路线叠合', Layers],
                    ['summary', '优势对照', ChartNoAxesColumn],
                  ] as const
                ).map(([k, label, Icon]) => (
                  <button
                    key={k}
                    className="ps-button"
                    aria-pressed={k === activeMode}
                    data-loop={k === 'loop' && !!watch}
                    disabled={
                      k === 'pair' ? available.length < 2 : k === 'summary' && !project?.branches.length
                    }
                    title={k === 'pair' && available.length < 2 ? '至少两个分支选出路线后可叠合' : label}
                    onClick={() => {
                      setFeedback('');
                      if (k === 'evolution') {
                        evolve();
                        return;
                      }
                      if (k === 'pair') {
                        const a = available.includes(selected) ? selected : available[0];
                        compare(
                          a,
                          available.find((id) => id !== a),
                        );
                      } else setMode(k);
                    }}
                  >
                    <Icon size={15} />
                    {label}
                  </button>
                ))}
              </div>
              <span
                className="ps-count"
                data-live={activeMode === 'loop' ? !!watch && !watch.paused && !watch.problem : running}
              >
                {activeMode === 'loop'
                  ? watch
                    ? watch.paused
                      ? '已暂停'
                      : watch.problem
                        ? '连接待核对'
                        : stateLabel[watch.phase]
                    : '等待绑定'
                  : activeMode === 'evolution'
                    ? trial.busy
                      ? '测评中'
                      : frames.length
                        ? frames.length + ' 帧历史'
                        : '待连接'
                    : activeMode === 'ability'
                      ? measuredEntries.length + ' / ' + portraitEntries.length + ' 已评测'
                      : project
                        ? d
                          ? !project.branches.length
                            ? phaseName[d.phase]
                            : project.branches.some((b) => b.disposition)
                              ? '累计 ' +
                                project.branches.length +
                                ' 条 · ' +
                                project.branches.filter(active).length +
                                ' 条参与对比'
                              : done.length + ' / ' + project.branches.filter(active).length + ' 已完成'
                          : done.length + ' / ' + project.branches.length + ' 已完成'
                        : view.goal.text
                          ? adaptive
                            ? '目标预览'
                            : '策略预览'
                          : '示例预览'}
              </span>
            </div>
            <div className="ps-stage" key={activeMode}>
              {activeMode === 'loop' ? (
                <LoopSpace
                  data={visual}
                  selectedStep={step}
                  stage={loopStage}
                  onStage={pickLoop}
                  onStep={(id) => {
                    focusStep(id);
                    pickLoop('experiment');
                  }}
                />
              ) : activeMode === 'evolution' && !frames.length ? (
                <EvolutionStart setup={() => configurePool(c?.pool ? 'project' : 'goal')} />
              ) : activeMode === 'evolution' ? (
                <EvolutionSpace
                  frames={frames}
                  index={frameIndex}
                  selected={memberKey}
                  onSelect={selectNode}
                  onIndex={seek}
                />
              ) : activeMode === 'ability' && portrait ? (
                <AbilitySpace
                  entries={portraitEntries}
                  selected={portrait.id}
                  onSelect={selectPortrait}
                  axis={activeAxis}
                  onAxis={setAxis}
                  onAt={setAt}
                />
              ) : activeMode === 'space' ? (
                <BranchSpace
                  project={view}
                  selected={selected}
                  onSelect={choose}
                  selectedMember={desk && forum ? selectedMember : undefined}
                  reviewMode={!!(desk && forum && openReviews)}
                  onArbitrate={() => arbitrate()}
                  onPool={openTeam}
                  onReview={c ? reviewClaim : undefined}
                  onMember={pickMember}
                  onJoin={d?.phase === 'stopped' ? undefined : () => join(selectedMember)}
                />
              ) : activeMode === 'summary' ? (
                <Advantages project={view} selected={selected} select={choose} />
              ) : (
                <PairedRoutes
                  key={pair.join('') + view.branches.map((b) => b.run.revision).join('')}
                  project={view}
                  selected={selected}
                  select={choose}
                  pair={pair}
                  setPair={setPair}
                />
              )}
            </div>
            <div className="ps-caption" aria-live="polite">
              <Sparkles size={15} />
              <span>
                {activeMode === 'loop'
                  ? watch
                    ? (watch.problem ??
                      watch.reason ??
                      watch.progress ??
                      watch.events.at(-1)?.message ??
                      '等待企业状态')
                    : '点击设备、实测仪表、复盘成员和方案台查看阶段。绑定后按企业记录更新。'
                  : activeMode === 'evolution'
                    ? '点选成员或连线查看协作依据，拖动时间轴回看历次研究、测评和实验更正。'
                    : activeMode === 'ability'
                      ? '六轴显示组队调度分。测评、意见检查与人工偏好分开计量，原始答题成绩可逐题回看。'
                      : c?.pool?.pending
                        ? c.pool.pending.id +
                          ' · ' +
                          c.pool.pending.reason +
                          '。复核意见将与主研选票分开显示。'
                        : c?.pool?.phase === 'forming'
                          ? '主持模型正在比较目标与可用专长，确定主研人数。'
                          : ballot?.phase === 'split'
                            ? '成员意见不一致，暂不自动推荐。请查看选票和证据，或先指定成员复核。'
                            : ballot?.phase === 'ruled'
                              ? '你已裁决优先评审 ' + ballot.winner + '。' + summary.text
                              : ballot?.phase === 'unanimous'
                                ? '全员选择 ' + ballot.winner + '。' + summary.text
                                : c && !d?.recommendation
                                  ? (d?.message ??
                                    (c.stage === 'design'
                                      ? '模型正在设计研究角色和指标权重。'
                                      : c.stage === 'research'
                                        ? '各成员独立评价候选。点击角色查看分工，点击分支核对原始依据。'
                                        : c.seats
                                          ? '每位成员使用自己的模型连接，最终投票相互隔离。'
                                          : '角色观点来自同一模型的独立调用。核对来源一致性不能替代实验验证。'))
                                  : d
                                    ? d.recommendation
                                      ? '建议优先评审 ' + d.recommendation.id + ' · ' + summary.text
                                      : (d.message ??
                                        d.history.at(-1)?.reason ??
                                        '模型正在确定研究方向和分支数量。')
                                    : !project && adaptive
                                      ? '目标分子确认后，模型按研究目标选择策略，并在每轮结束时复核路线和依据。'
                                      : !project
                                        ? [
                                            'A 优先综合评分，保留不同候选供复核。',
                                            'B 优先选择反应步骤更少的路线，同步比较评分。',
                                            'C 优先原料可得性，库存需另行核对。',
                                          ]['ABC'.indexOf(selected)]
                                        : done.length
                                          ? summary.text
                                          : running
                                            ? '分支分别推进。模型和索引各处理一个请求，等待中的分支会自动继续。'
                                            : '可继续暂停中的分支，或单独重跑。'}
              </span>
              {activeMode !== 'loop' &&
                activeMode !== 'ability' &&
                activeMode !== 'evolution' &&
                d &&
                !desk && (
                  <button
                    className="ps-button gd-reveal"
                    onClick={() => {
                      showForum(false);
                      setDesk(true);
                    }}
                  >
                    查看决策
                  </button>
                )}
            </div>
          </section>
          <aside className="ps-inspector" aria-label="研究分支控制">
            {activeMode !== 'loop' && activeMode !== 'evolution' && activeMode !== 'ability' && c?.pool && (
              <TrialBadge open={() => evolve('tasks')} />
            )}
            {activeMode !== 'loop' &&
              activeMode !== 'ability' &&
              activeMode !== 'evolution' &&
              poolPanel === undefined &&
              d &&
              branch && (
                <div className="gd-tabs ps-tabs">
                  {c && (
                    <button
                      className="ps-button"
                      aria-pressed={desk && forum}
                      onClick={() => {
                        setDesk(true);
                        showForum(true);
                        setOpenReviews(false);
                      }}
                    >
                      讨论 {c.messages.length}
                    </button>
                  )}
                  <button
                    className="ps-button"
                    aria-pressed={desk && (!c || !forum)}
                    onClick={() => {
                      setDesk(true);
                      showForum(false);
                    }}
                  >
                    <Sparkles size={13} />
                    模型决策
                  </button>
                  <button className="ps-button" aria-pressed={!desk} onClick={() => setDesk(false)}>
                    <GitFork size={13} />
                    分支详情 · {selected}
                  </button>
                </div>
              )}
            {activeMode === 'loop' ? (
              <LoopDesk
                project={project}
                stage={loopStage}
                selected={selected}
                step={step}
                focusStep={focusStep}
                pick={pickLoop}
                setup={bindLoop}
                intent={intent}
                back={() => setMode('space')}
                openLab={() => navigate('workflow')}
              />
            ) : activeMode === 'evolution' && frames.length > 0 ? (
              <EvolutionDesk
                frames={frames}
                index={frameIndex}
                selected={memberKey}
                select={selectNode}
                entries={portraitEntries}
                tab={evoTab}
                switchTab={setEvoTab}
                seek={seek}
                openProfile={viewAbility}
                record={labRef}
                setRecord={setLabRef}
                busy={running || paused}
              />
            ) : activeMode === 'ability' && portrait ? (
              <PortraitInspector
                entries={portraitEntries}
                selected={portrait.id}
                onSelect={selectPortrait}
                at={at}
                axis={activeAxis}
                onAxis={setAxis}
                setup={() => configurePool(c?.pool ? 'project' : 'goal')}
                close={() => setMode('space')}
              />
            ) : project && c?.pool && poolPanel !== undefined ? (
              <PoolTeam
                project={project}
                focus={poolPanel}
                select={showPool}
                setup={() => configurePool('project')}
                close={() => showPool(undefined)}
                vote={() => arbitrate()}
                join={join}
              />
            ) : project && c && d && (!branch || (desk && forum)) ? (
              <>
                {c.pool && <PoolNotice project={project} open={openTeam} />}
                <CouncilDesk
                  arbitrate={() => arbitrate()}
                  review={reviewClaim}
                  showReviews={openReviews}
                  setReviews={setOpenReviews}
                  key={project.id}
                  project={project}
                  selected={selectedMember}
                  pick={pickMember}
                  join={join}
                  inspect={(id) => {
                    choose(id);
                    setPanel('evidence');
                  }}
                  decisions={() => {
                    showForum(false);
                    setDesk(true);
                  }}
                  fork={(id, member) => {
                    try {
                      useParallel.getState().forkWith(id, member);
                      choose(useParallel.getState().project!.branches.at(-1)!.id);
                      setMode('space');
                      setPanel('progress');
                    } catch (e) {
                      setFeedback(reason(e));
                    }
                  }}
                />
              </>
            ) : project && d && (desk || !branch) ? (
              <DecisionDesk
                arbitrate={() => arbitrate()}
                project={project}
                act={act}
                select={choose}
                review={(id) => {
                  choose(id);
                  setPanel('evidence');
                }}
              />
            ) : project && branch ? (
              <>
                {d && <BranchActions key={branch.id} project={project} b={branch} act={act} />}
                <Inspector
                  project={project}
                  branch={branch}
                  select={choose}
                  panel={panel}
                  setPanel={(p) => {
                    setFeedback('');
                    setPanel(p);
                  }}
                  command={send}
                  receipt={receipt}
                  open={open}
                  keep={() => archive(selected)}
                  revise={(patch) => {
                    try {
                      setFeedback(revise(selected, patch));
                    } catch (e) {
                      setFeedback(reason(e));
                    }
                  }}
                />
              </>
            ) : (
              form
            )}
          </aside>
        </div>
        {project && (
          <form
            className="ps-command"
            onSubmit={(e) => {
              e.preventDefault();
              send(question, true);
            }}
          >
            <button className="ps-button ps-ask" type="button" onClick={() => useAssistant.getState().show()}>
              <Sparkles size={17} />
              研究助理
            </button>
            {c && (
              <TeamComposer
                c={c}
                selected={selectedMember}
                reply={quote}
                changeMember={pickMember}
                onCancel={() => setQuote(undefined)}
              />
            )}
            <input
              ref={composer}
              aria-label="分支指令或问题"
              autoComplete="off"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              maxLength={c ? 500 : 2000}
              placeholder={
                c
                  ? selectedMember
                    ? '向' + speakerName(c, selectedMember) + '提问…'
                    : '加入讨论，或输入“暂停 B”“锁定 A”'
                  : d
                    ? '试试“锁定 ' + selected + '”“从 ' + selected + ' 衍生文献分支”或“为什么推荐这条路线？”'
                    : '告诉助理想法，例如“' + selected + ' 最多两步”或“比较 A 和 C”'
              }
            />
            <button
              type="button"
              className="ps-button ps-discuss"
              onClick={() => {
                setFeedback('');
                useAssistant
                  .getState()
                  .ask(
                    d?.recommendation && desk
                      ? '为什么推荐这个分支？'
                      : '分支 ' + selected + ' 有哪些文献依据？',
                  );
              }}
            >
              <BookOpen size={14} />
              {d?.recommendation && desk ? '问推荐' : '问依据'}
            </button>
            <button className="ps-button ps-primary" aria-label="发送分支指令" disabled={!question.trim()}>
              <ArrowUp size={17} />
            </button>
          </form>
        )}
        {feedback && (
          <div className="ps-feedback" role="status" aria-live="polite">
            {feedback}
          </div>
        )}
      </div>
      {project && original && (
        <ReviewRequest
          key={original.id}
          project={project}
          original={original}
          close={() => setReviewId(undefined)}
          done={() => {
            setReviewId(undefined);
            viewReviews();
            setSelected(original.branch!);
            setMode('space');
            setFeedback('');

            requestAnimationFrame(() => {
              const element = main.current?.querySelector('.ps-inspector');
              if (element && element.getBoundingClientRect().top > innerHeight * 0.75)
                element.scrollIntoView({ block: 'nearest' });
            });
          }}
        />
      )}
      <PoolSettings
        inStudy={poolSetup === 'project'}
        open={!!poolSetup}
        onClose={() => setPoolSetup(undefined)}
        onApply={applyPool}
        entries={poolSetup === 'project' ? (c?.pool?.entries ?? entries) : entries}
        active={poolSetup === 'project' ? !!c?.pool : pooled}
      />
      <ModelFleet
        open={!!editing}
        seats={editing === 'project' ? (c?.seats ?? []) : assignments}
        members={editing === 'project' ? c?.members : undefined}
        onClose={() => setEditing(undefined)}
        onApply={applyModels}
      />
      {judging && project && c && (
        <Arbitration
          project={project}
          ballot={judging.data}
          initial={judging.initial}
          close={() => setJudging(undefined)}
          draft={deliberation.current?.ballot === judging.data ? deliberation.current.reason : undefined}
          review={(id) => {
            setJudging(undefined);
            reviewClaim(id);
          }}
          inspect={(id, selection, reason) => {
            deliberation.current = { ballot: judging.data, selection, reason };
            setJudging(undefined);
            choose(id);
            setPanel('evidence');
            setMode('space');
          }}
          finish={(id) => {
            setJudging(undefined);
            showPool(undefined);
            setSelected(id);
            setMode('space');
            setDesk(true);
            showForum(false);
            setFeedback('已记录你的裁决，工作台草稿保持不变。');
          }}
        />
      )}
      <Modal open={newGoal} title="新研究目标" className="ps-dialog" onClose={() => setNewGoal(false)}>
        {form}
      </Modal>
      <Modal
        open={!!choices}
        title="保留研究分支"
        description="每个版本将保存为独立推理记录、时间轴节点和实验草稿。当前工作台的采用路线与草稿保持不变。"
        onClose={() => setChoices(undefined)}
        className="ps-dialog"
      >
        {remaining
          .filter((b) => selectionAtOpen.current.get(b.id) === b.run.revision)
          .map((b) => (
            <label key={b.id} data-id={b.id} className="ps-check">
              <input
                type="checkbox"
                checked={choices?.includes(b.id) ?? false}
                onChange={(e) =>
                  setChoices(e.target.checked ? [...choices!, b.id] : choices!.filter((x) => x !== b.id))
                }
              />
              <strong>
                {b.id} · {b.name} · R{b.run.revision}
              </strong>
              <small>
                {b.disposition === 'merged'
                  ? '已并入 ' + b.mergedInto + ' · '
                  : b.disposition === 'retired'
                    ? '已淘汰 · '
                    : ''}
                {b.run.ranking!.chosen!.name}
              </small>
            </label>
          ))}
        {saveError && (
          <div role="alert" className="ps-error">
            {saveError}
          </div>
        )}
        <button className="ps-button ps-primary" onClick={save} disabled={!choices?.length}>
          确认保留 {choices?.length} 个分支
        </button>
      </Modal>
    </main>
  );
}
