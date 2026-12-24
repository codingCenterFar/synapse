import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ChartNoAxesColumn,
  GitFork,
  Layers,
  Orbit,
  Radar,
  Radio,
  Network,
  Sparkles,
} from 'lucide-react';
import type { View } from '../components/StudioHeader';
import { Modal } from '../components/ui/Modal';
import { useAssistant, useSpaceTarget } from '../assistant/bridge';
import { progress } from '../assistant/mission/engine';
import { researchSource, sourcePreference, type ResearchSource } from '../assistant/providers';
import type { Answer } from '../assistant/logic';
import { useWorkspace } from '../store/useWorkspace';
import { useWorkflow } from '../workflow/store';
import { openLens, type LensTools } from '../research-lens/launch';
import { intranetRouteEnabled } from '../services/network';
import { useParallel } from './engine';
import { useStudyWarning } from './session';
import { retainedBranches, retainStudy } from './archive';
import { comparison, compareText, finished, coverage } from './metrics';
import { reply } from './conversation';
import type { ParallelProject, Revision } from './types';
import type { BranchLaunch, StudyCommand } from './entry';
import { BranchSpace } from './BranchSpace';
import { Inspector, type Panel } from './Inspector';
import { Advantages, PairedRoutes } from './Compare';
import { GoalForm, previewGoal, readGoal } from './GoalForm';
import './parallel.css';
import { DecisionDesk, BranchActions } from './DecisionDesk';
import { explain, phaseName } from './guidance';
import type { Intervention } from './governance';
import { active } from './decisions';

import { CouncilDesk } from './CouncilDesk';
import { ReviewRequest } from './ReviewRequest';
import { reviewThreads } from './objections';
import { speakerName, transcript } from './council';
import { PoolSettings } from './PoolSettings';
import { PoolTeam, PoolNotice, poolReport } from './PoolTeam';
import { loadPool, rememberPool, poolPreferred } from './pool-registry';
import type { PoolEntry, PoolSkill } from './pool-types';
import { ModelFleet } from './ModelFleet';
import { Arbitration, ballotText } from './Arbitration';
import { containsCredential, loadAssignments, rememberAssignments } from './seat-ref';
import type { Statement, Ballot, SeatRef } from './council-types';
import { AbilitySpace } from './AbilitySpace';
import { PortraitInspector } from './ModelPortrait';
import { useProfiles, profileFor } from './pool-learning';
import { EvolutionSpace } from './EvolutionSpace';
import { EvolutionDesk, EvolutionStart, TrialBadge, useTeamFrames, type EvolutionTab } from './EvolutionDesk';

import { stopTrial, useTrial } from './evolution-runner';
import { LoopDesk, visualFor, stageFor, explainWatch, type BindingIntent } from './LoopDesk';
import { LoopSpace } from './LoopSpace';
import { useLoops } from './loop-store';
import type { LoopStage } from './loop-types';
import { StudioHeaderBar } from './studio/StudioHeaderBar';
import { StudioCommandBar } from './studio/StudioCommandBar';
import { RetainBranchesModal } from './studio/RetainBranchesModal';
import { studioCaptionText, studioCountLabel, type StudioMode } from './studio/studio-status';
import { runStudioCommand } from './studio/studio-commands';

type Mode = StudioMode;
interface Props {
  launch: BranchLaunch;
  onClose: () => void;
  navigate: (v: View) => void;
}
const reason = (e: unknown) => (e instanceof Error ? e.message : '未能完成操作，请核对当前分支。');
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
    return runStudioCommand(q, {
      project,
      council: c,
      director: d,
      ballot,
      selected,
      running,
      paused,
      watch,
      loopItems: loop.items,
      chooseLoop: loop.choose,
      pauseLoop: loop.pause,
      resumeLoop: loop.resume,
      refreshLoop: loop.refresh,
      pickLoop,
      bindLoop,
      framesCount: frames.length,
      portraitEntries,
      portrait,
      setMode,
      setDesk,
      showForum,
      setSelected,
      setPanel,
      setNewGoal,
      setLabRef,
      evolve,
      viewAbility,
      openTeam,
      configurePool,
      configureModels: configure,
      arbitrate,
      viewReviews,
      reviewClaim,
      editGoal: edit,
      startGoal: start,
      applyCommand,
      revise,
      control,
    });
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
        <StudioHeaderBar
          project={project}
          activeMode={activeMode}
          ballot={ballot}
          poolPanel={poolPanel}
          running={running}
          paused={paused}
          done={done}
          remaining={remaining}
          receipt={receipt}
          receipts={receipts}
          onClose={onClose}
          onFocusDecision={() => {
            setMode('space');
            setDesk(true);
            showForum(false);
          }}
          onToggleTeam={() =>
            activeMode === 'loop' ||
            activeMode === 'ability' ||
            activeMode === 'evolution' ||
            poolPanel === undefined
              ? openTeam()
              : showPool(undefined)
          }
          onConfigureModels={() => configure('project')}
          onCommand={(cmd) => send(cmd)}
          onNewGoal={() => {
            setError('');
            setNewGoal(true);
          }}
          onArchive={() => archive()}
        />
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
                {studioCountLabel({
                  activeMode,
                  watch,
                  trialBusy: trial.busy,
                  frameCount: frames.length,
                  measuredCount: measuredEntries.length,
                  portraitCount: portraitEntries.length,
                  project,
                  view,
                  done,
                  adaptive,
                  running,
                  selected,
                  ballot,
                  summaryText: summary.text,
                })}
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
                {studioCaptionText({
                  activeMode,
                  watch,
                  trialBusy: trial.busy,
                  frameCount: frames.length,
                  measuredCount: measuredEntries.length,
                  portraitCount: portraitEntries.length,
                  project,
                  view,
                  done,
                  adaptive,
                  running,
                  selected,
                  ballot,
                  summaryText: summary.text,
                })}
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
          <StudioCommandBar
            composerRef={composer}
            council={c}
            director={d}
            desk={desk}
            selected={selected}
            selectedMember={selectedMember}
            quote={quote}
            question={question}
            onQuestionChange={setQuestion}
            onPickMember={pickMember}
            onCancelQuote={() => setQuote(undefined)}
            onSubmit={(q) => send(q, true)}
            onClearFeedback={() => setFeedback('')}
          />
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
      <RetainBranchesModal
        choices={choices}
        remaining={remaining}
        selectionAtOpen={selectionAtOpen.current}
        saveError={saveError}
        onChangeChoices={setChoices}
        onClose={() => setChoices(undefined)}
        onSave={save}
      />
    </main>
  );
}
