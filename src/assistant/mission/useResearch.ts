import { openStudy, multiRequest, defaultStudy } from '../../parallel/entry';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { EXAMPLES } from '../../data/examples';
import { useWorkspace } from '../../store/useWorkspace';
import { useConformer } from '../../spatial/preview';
import { useAssistant, useSpaceTarget, type Scope } from '../bridge';
import { respond, serviceName, assistantStatus, type AssistantStatus, type ModelProvider } from '../client';
import { researchSource, type ResearchSource } from '../providers';
import { concept, sceneAnswer } from '../scene';
import { textOf } from '../threads';
import { useMission } from './launch';
import {
  begin,
  advance,
  execute,
  inferenceSettings,
  sameGoal,
  progress,
  preferenceNames,
  scopeNames,
  stages,
  type Step,
  type Run,
} from './engine';
import { initialLens, measurement } from './MoleculeStage';
import { planGoal, steerGoal, type Goal } from './intent';
import { retain, retainedTarget } from './handoff';
import { showLibrary } from '../../enterprise/launch';
import { answerEvidence, report, evidenceText, type Evidence } from './insights';
import { currentView, type View } from '../../components/StudioHeader';
import type { OpenScenario } from '../actions';
import { condition, blankRules, buildAtlas } from '../../scenarios/engine';

export interface Entry {
  id: string;
  role: 'user' | 'tool' | 'model' | 'revision';
  text: string;
  revision: number;
  step?: Step;
  provider?: ModelProvider;
}
export type Research = ReturnType<typeof useResearch>;
const dwell: Record<Step, number> = {
  structure: 2400,
  search: 1400,
  rank: 3300,
  evidence: 0,
  lab: 3000,
  check: 2600,
  report: 0,
};

function startingTarget() {
  const p = useAssistant.getState().pages[currentView()];
  if ((p?.view === 'editor' || p?.view === 'space') && p.smiles) {
    const found = planGoal('研究当前分子', p.smiles, true);
    if (found && 'target' in found) return found.target;
  }
  return EXAMPLES[0];
}

function editorPreference() {
  const page = useAssistant.getState().pages[currentView()];
  return page?.view === 'editor' ? page.routePreference : undefined;
}

export function useResearch(navigate: (view: View) => void, explore: OpenScenario) {
  const { ticket, visible, goal: request, hide } = useMission();
  const [sample, setSample] = useState(startingTarget);
  const [run, setRun] = useState<Run>();
  const [lens, setLens] = useState(() => initialLens());
  const [review, setReview] = useState<Step>();
  const [node, setNode] = useState<string>();
  const [device, setDevice] = useState<string>();
  const [fast, setFast] = useState(false);
  const [input, setInput] = useState('');
  const [entries, setEntries] = useState<Entry[]>([]);
  const [service, setService] = useState<AssistantStatus>();
  const online = service?.available ?? false;
  const [routeChoice, setRouteChoice] = useState<ResearchSource | undefined>(editorPreference);
  const [stream, setStream] = useState('');
  const [warning, setWarning] = useState('');
  const [past, setPast] = useState<Run[]>([]);
  const ticketSeen = useRef(0);
  const sent = useRef(new Set<string>());
  const modelTask = useRef<AbortController>();
  const target = run?.goal.target ?? sample;
  const backend = run
    ? researchSource(run.goal)
    : researchSource({ target, real: true, routeSource: routeChoice });
  const prediction = backend !== 'demo';
  const stage = review ?? run?.stage ?? 'structure';
  const chosen = run?.ranking?.chosen;

  const operations = run?.draft?.nodes.filter((n) => n.data.kind === 'operation') ?? [];
  const operation = operations.find((n) => n.id === device) ?? operations[0];
  const paused = run?.status === 'paused';
  const playing = run?.status === 'running';
  const lab = (stage === 'lab' || stage === 'check') && !!run?.draft;
  const reaction =
    prediction && lab ? chosen?.reactions.find((x) => x.id === operation?.data.reactionId) : undefined;
  const focusId = node ?? reaction?.output;
  const focused = chosen?.nodes.find((n) => n.id === focusId);
  const focus = focused ?? target;
  const { model, error } = useConformer(visible ? focus.smiles : '');
  const reading = measurement(model, lens);

  function say(
    role: Entry['role'],
    text: string,
    revision = run?.revision ?? 1,
    step?: Step,
    provider?: ModelProvider,
  ) {
    const id = crypto.randomUUID();
    setEntries((list) => [...list, { id, role, text, revision, step, provider }].slice(-100));
  }
  function cancelModel() {
    modelTask.current?.abort();
    modelTask.current = undefined;
    setStream('');
  }
  function start(goal: Goal, via?: string, choice?: number, fresh = false) {
    cancelModel();
    setInput('');
    setWarning('');
    setReview(undefined);
    setNode(undefined);
    setDevice(undefined);
    if (run && via) setPast((items) => [...items.slice(-7), run]);
    else setPast([]);
    if (
      via &&
      run &&
      sameGoal(run.goal, goal) &&
      run.preferred &&
      !choice &&
      goal.scope !== 'structure' &&
      !/评分|得分|原料|最短|步数|优先|最少|采购/.test(via) &&
      goal.preference === run.goal.preference
    )
      choice = run.preferred;
    const next = begin(
      goal,
      via ? (fresh && run ? { ...run, result: undefined } : run) : undefined,
      fresh ? undefined : choice,
    );
    setLens(initialLens(goal.element));
    setRun(next);
    if (!via) {
      setEntries([]);
      sent.current.clear();
    }
    say('user', via ?? goal.text, next.revision);
    const note = next.interpret
      ? '正在识别排序偏好。'
      : next.result
        ? '保留本批次，重新推演。'
        : next.plan.length + ' 步计划，先核对结构。';
    say(
      'revision',
      goal.target.name +
        ' · ' +
        scopeNames[goal.scope] +
        (goal.scope === 'structure' || next.interpret
          ? ''
          : ' · ' +
            (choice
              ? '指定第 ' + choice + ' 条'
              : researchSource(goal) === 'local' && goal.preference === 'available'
                ? '参考库命中率'
                : preferenceNames[goal.preference])) +
        '\n' +
        note,
      next.revision,
    );
  }
  function undo() {
    const previous = past.at(-1);
    if (!previous || !run) return;
    cancelModel();
    setWarning('');
    setInput('');
    setReview(undefined);
    setNode(undefined);
    setDevice(undefined);
    const restored = { ...previous, revision: run.revision + 1 };
    setRun(restored);
    setLens(initialLens(previous.goal.element));
    setPast((items) => items.slice(0, -1));
    say(
      'revision',
      '已恢复 R' +
        previous.revision +
        ' · ' +
        previous.goal.target.name +
        '\n' +
        (previous.ranking?.chosen?.name ?? scopeNames[previous.goal.scope]),
      restored.revision,
    );
  }
  function change(text: string) {
    if (!run) return;
    const direction = steerGoal(text, run.goal, run.result);
    if (!direction || 'error' in direction) {
      say('tool', direction?.error ?? '请换一个调整条件。');
      return;
    }
    start(direction.goal, text, direction.number);
  }
  function pause() {
    setRun((prev) => (prev?.status === 'running' ? { ...prev, status: 'paused' } : prev));
  }
  function resume() {
    setReview(undefined);
    setNode(undefined);
    if (node) setLens(initialLens(run?.goal.element));
    setRun((prev) =>
      prev && ['paused', 'stopped', 'error'].includes(prev.status)
        ? { ...prev, error: undefined, status: 'running' }
        : prev,
    );
  }
  function stop() {
    cancelModel();
    setReview(undefined);
    setRun((prev) =>
      prev && ['running', 'paused'].includes(prev.status) ? { ...prev, status: 'stopped' } : prev,
    );
  }
  function close() {
    pause();
    cancelModel();
    hide(run ? target.name + ' · ' + (playing ? '已暂停' : progress(run)) : '');
  }
  function clear() {
    cancelModel();
    setInput('');
    setWarning('');
    sent.current.clear();
    setEntries([]);
    setNode(undefined);
    setSample(target);
    setLens(initialLens());
    setRun(undefined);
    setReview(undefined);
    setDevice(undefined);
    setPast([]);
  }
  function inspect(step: Step) {
    cancelModel();
    if (!run || (!run.logs[step] && step !== run.stage)) return;
    if (playing && step !== run.stage) pause();
    setReview(step === run.stage ? undefined : step);
    setNode(undefined);
    setLens(initialLens(run.goal.element));
  }
  function showNode(id?: string) {
    cancelModel();
    setNode(id);
    setLens(initialLens());
    if (playing) pause();
  }
  function showDevice(id: string) {
    setNode(undefined);
    setLens(initialLens());
    cancelModel();
    if (playing) pause();
    setDevice(id);
  }
  useLayoutEffect(() => {
    if (!visible || ticket === ticketSeen.current) return;
    ticketSeen.current = ticket;
    if (request) start(request);
    else if (!run) {
      setSample(startingTarget());
      setRouteChoice(editorPreference());
    }
  }, [ticket, visible]);
  useEffect(() => {
    if (!visible) return;
    const c = new AbortController();
    setService(undefined);
    assistantStatus(c.signal)
      .then((value) => {
        if (!c.signal.aborted) setService(value);
      })
      .catch(() => {
        if (!c.signal.aborted) setService(undefined);
      });
    const check = () => {
      if (document.hidden) pause();
    };
    document.addEventListener('visibilitychange', check);
    return () => {
      c.abort();
      document.removeEventListener('visibilitychange', check);
    };
  }, [visible]);
  useEffect(
    () => () => {
      modelTask.current?.abort();
    },
    [],
  );

  // Never let an old response advance a changed plan, even if a module ignores abort.
  useEffect(() => {
    if (!visible || !run || !playing) return;
    const c = new AbortController();
    if (!run.logs[run.stage]) {
      execute(run, c.signal)
        .then((next) => {
          if (!c.signal.aborted) setRun((live) => (live === run ? next : live));
        })
        .catch((err) => {
          if (!c.signal.aborted)
            setRun((live) => (live === run ? { ...run, status: 'error', error: err.message } : live));
        });
      return () => c.abort();
    }
    // The 3D player owns this transition, including scrubbing and pauses.
    if (run.stage === 'evidence' && run.bundle) return;
    const duration = dwell[run.stage] * (fast ? 0.25 : 1);
    const timeout = setTimeout(() => setRun((live) => (live === run ? advance(run) : live)), duration);
    return () => clearTimeout(timeout);
  }, [run, playing, fast, visible]);

  useEffect(() => {
    if (!run) return;
    const text = run.error || run.logs[run.stage];
    const key = run.revision + '~' + run.stage + '~' + text;
    if (!text || sent.current.has(key)) return;
    sent.current.add(key);
    say('tool', text, run.revision, run.stage);
    if (run.stage === 'check' && !run.error) setDevice(run.audit?.operations[1]?.id);
    if (prediction && (run.stage === 'check' || run.stage === 'lab' || run.stage === 'report')) {
      setNode(undefined);
      setLens(initialLens());
    }
  }, [run]);

  function evidence(): Evidence {
    return {
      goal: run!.goal,
      revision: run!.revision,
      progress: progress(run!),
      result: run!.result,
      ranking: run!.ranking,
      draft: run!.draft,
      audit: run!.audit,
      bundle: run!.bundle,
      selectedOperation: lab ? operation?.id : undefined,
      measurement: reading,
      focus: focused && focused.kind !== 'target' ? focused : undefined,
      preferred: run!.preferred,
      error: run!.error,
    };
  }
  function fullReport() {
    return report(evidence()) + (run?.delta ? '\n\n## 方向调整\n\n' + run.delta + '\n' : '');
  }
  function download() {
    if (!run) return;
    const body = fullReport();
    const file = URL.createObjectURL(new Blob([body], { type: 'text/markdown;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = file;
    a.download = target.name + '-研究报告-R' + run.revision + '.md';
    a.click();
    setTimeout(() => URL.revokeObjectURL(file), 30000);
  }
  function save(destination: 'workbench' | 'enterprise' | 'space' = 'workbench') {
    if (!run?.result || !chosen || run.status !== 'complete' || (run.retained && destination !== 'space'))
      return;
    try {
      if (!run.retained && useWorkspace.getState().step === 'loading')
        throw new Error('工作台仍在推理，请等待完成再保留。');
      const retained = run.retained ?? retain(run.result, chosen, run.draft, inferenceSettings(run.goal));
      if (!run.retained) setRun({ ...run, retained });
      if (destination === 'space') {
        useSpaceTarget.setState({ target: retainedTarget(retained, run.result, chosen.id) });
      }
      cancelModel();
      setWarning('');
      useAssistant.getState().hide();
      hide(target.name + ' · 研究完成');
      const page = retained.draftId ? 'workflow' : 'routes';
      navigate(destination === 'space' ? 'space' : page);
      if (destination === 'enterprise') showLibrary(page);
    } catch (e) {
      setWarning(e instanceof Error ? e.message : '保留失败，结果仍在任务中。');
    }
  }
  function sendToStrategy() {
    if (!run?.retained || !run.result) return;
    cancelModel();
    const atlas = buildAtlas([
      {
        id: 'batch:' + run.retained.batchId,
        resultId: run.result.id,
        origin: run.result.source,
        name: target.name,
        smiles: target.smiles,
        routes: run.result.routes,
      },
    ]);
    const c = run.goal.constraint;
    const key = c && atlas.substances.find((s) => s.name === c.name || s.aliases.includes(c.name))?.key;
    const base = { ...blankRules(), limit: run.goal.limit ?? null };
    const rules = key && c ? condition(base, key, c.mode) : base;
    hide(target.name + ' · 研究完成');
    explore(run.retained.batchId, rules, key);
  }

  function parallel(value?: string) {
    const text = value?.trim();
    close();
    setInput('');
    openStudy({ text, start: !!text, target: target.smiles, source: routeChoice });
  }

  async function ask(value: string) {
    const q = value.trim();
    if (!q || q.length > 2000) return;
    setWarning('');
    if (multiRequest(q)) return parallel(q);
    if (!run) {
      const goal = planGoal(q, sample.smiles, true, routeChoice);
      if (!goal || 'error' in goal) {
        setWarning(goal?.error || '请描述一个研究目标，例如“研究阿司匹林，优先最少步数”。');
        return;
      }
      if (defaultStudy(q, goal)) return parallel(q);
      start(goal);
      return;
    }
    cancelModel();
    if (input.trim() === q) setInput('');
    if (/^(撤回调整|撤销调整|回到上一版|退回上一版|上一个版本|撤回上一步)[。！!]*$/.test(q)) {
      if (past.length) undo();
      else say('tool', '当前已经是第一版。');
      return;
    }
    if (/^(请|先|帮我)?(暂停|等一下|停一下|暂停任务|暂停研究)[。！!]*$/.test(q)) {
      pause();
      return;
    }
    if (/^(请|帮我)?(继续|继续任务|继续研究|恢复|继续执行|恢复运行)[。！!]*$/.test(q)) {
      if (run.status === 'blocked') say('tool', '当前没有可用候选，请先调整限制。');
      else if (run.status === 'complete') say('tool', '这份研究已完成。可以调整目标或下载报告。');
      else resume();
      return;
    }
    if (/^(停止|取消|结束)(任务|研究|执行)?[！!。]*$/.test(q)) {
      stop();
      return;
    }
    if (
      /^(查看|切换到|打开|回到|播放|重播)?(实验依据|3D演示|三维演示|实验演示|文献与条件|条件预测)$/i.test(q)
    ) {
      if (!run.bundle) say('tool', '选定路线后，完整研究会自动核对实验依据。');
      else inspect('evidence');
      return;
    }
    if (/(导出|下载).*报告/.test(q)) {
      download();
      return;
    }
    if (/^(查看|打开|切换到|回到)?(三维实验台|实验台|物料核对|路线推演|分子结构|目标分子)$/.test(q)) {
      const step = /实验台/.test(q)
        ? 'lab'
        : /物料/.test(q)
          ? 'check'
          : /路线/.test(q)
            ? 'rank'
            : 'structure';
      if (!run.logs[step]) say('tool', '该步骤还没有结果，可以先查看上方进度。');
      else inspect(step);
      return;
    }
    if (
      chosen &&
      !/如果|为何|为什么|怎样|全程|不能外购|排除|采用/.test(q) &&
      /聚焦|看一下|查看|展示|放大|显示/.test(q)
    ) {
      const matched = chosen.nodes
        .filter((n) => q.includes(n.name))
        .sort((a, b) => b.name.length - a.name.length)[0];
      if (matched) {
        inspect('rank');
        showNode(matched.kind === 'target' ? undefined : matched.id);
        say('user', q);
        say('tool', '已聚焦「' + matched.name + '」，可拖动查看构象。');
        return;
      }
    }
    const op = operations.find((n) => q.includes(n.data.operationName));
    if (op && /定位|聚焦|切到|看一下|查看|切换/.test(q)) {
      inspect('lab');
      showDevice(op.id);
      say('user', q);
      say('tool', '已选中「' + op.data.operationName + '」。这里仅展示参考操作，不会控制设备。');
      return;
    }
    const scope: Scope = {
      view: 'editor',
      key: 'mission',
      name: focus.name,
      hint: target.name,
      measurement: reading,
      scene: model
        ? {
            smiles: focus.smiles,
            model,
            fill: lens.style === 'fill',
            highlight: lens.element,
            measurement: reading,
            apply: () => {},
          }
        : undefined,
    };
    const visual = sceneAnswer(scope, q);
    if (visual && !/改成.*分子|换成|研究.*(流程|目标)/.test(q)) {
      const cmd = visual.actions?.find((a) => a.kind === 'scene');
      if (cmd?.kind === 'scene') {
        if (lab && !prediction) inspect('structure');
        const x = cmd.change;
        if (x.type === 'style') setLens({ ...lens, style: x.fill ? 'fill' : 'ball' });
        else if (x.type === 'measure') {
          setLens({ ...lens, element: null, picked: x.indices, spin: false });
          pause();
        } else setLens({ ...lens, element: x.element, picked: [] });
      }
      say('user', q);
      say('tool', focus.name + ' · ' + textOf(visual));
      return;
    }
    if (/^(重新预测|重新推理|重新搜索|重新运行|重试)[。！!]*$/.test(q)) {
      start({ ...run.goal }, q, undefined, true);
      return;
    }
    const evidenceQuestion =
      run.bundle && /论文|文献|依据|专利|条件|催化剂|溶剂|试剂/.test(q)
        ? answerEvidence(evidence(), q)
        : null;
    if (evidenceQuestion && !/(改成|改为|换成|指定|重新预测)/.test(q)) {
      say('user', q);
      say('tool', evidenceQuestion);
      return;
    }
    const steer = steerGoal(q, run.goal, run.result);
    if (steer) {
      if ('error' in steer) {
        say('user', q);
        say('tool', steer.error);
        return;
      }
      start(steer.goal, q, steer.number);
      return;
    }
    const facts = evidence();
    const answer = answerEvidence(facts, q) ?? concept(q)?.text;
    say('user', q);
    if (answer) {
      say('tool', answer);
      return;
    }
    if (!online) {
      say(
        'tool',
        serviceName(service?.provider) + '暂不可用。可继续询问当前进度、路线差异、依赖风险与材料记录。',
      );
      return;
    }
    cancelModel();
    const c = new AbortController();
    modelTask.current = c;
    setStream('正在查阅本轮研究记录…');
    const timeout = setTimeout(() => c.abort(), 93000);
    try {
      const result = await respond({
        question: q,
        scope,
        mode: 'chat',
        available: true,
        provider: service?.provider,
        history: entries
          .filter((m) => m.revision === run.revision)
          .slice(-5)
          .map((m) => m.role + ' ' + m.text)
          .join('\n'),
        evidence: evidenceText(facts),
        signal: c.signal,
        chunk: (s) => {
          if (!c.signal.aborted) setStream(s);
        },
        status: (s) => {
          if (!c.signal.aborted) setStream(s);
        },
      });
      if (!c.signal.aborted) say('model', result.answer.text, run.revision, undefined, result.provider);
    } catch (e) {
      if (modelTask.current === c)
        say('tool', c.signal.aborted ? '回答超时' : e instanceof Error ? e.message : '请重试。');
    } finally {
      clearTimeout(timeout);
      if (modelTask.current === c) cancelModel();
    }
  }
  return {
    fullReport,
    parallel,
    target,
    backend,
    prediction,
    service,
    routeChoice,
    setRouteChoice,
    reaction,
    operations,
    focus,
    reading,
    model,
    error,
    run,
    lens,
    setLens,
    node: focusId,
    showNode,
    operation,
    showDevice,
    lab,
    input,
    setInput,
    entries,
    fast,
    setFast,
    stream,
    warning,
    visible,
    online,
    undo,
    canUndo: past.length > 0,
    stage,
    review,
    playing,
    paused,
    pause,
    resume,
    stop,
    clear,
    close,
    change,
    inspect,
    continueAfterAnimation: () =>
      setRun((live) =>
        live === run && live?.stage === 'evidence' && live.status === 'running' ? advance(live) : live,
      ),
    start,
    ask,
    cancelModel,
    download,
    save,
    sendToStrategy,
    sample,
    chooseSample: (x: typeof sample) => {
      setSample(x);
      setLens(initialLens());
      setWarning('');
      setInput('研究' + x.name + '，优先原料可得性，完成实验规划');
    },
  };
}
