import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Atom,
  LayoutGrid,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Database,
  FlaskConical,
  GitBranch,
  History,
  LoaderCircle,
  Maximize2,
  Minimize2,
  Plus,
  Radar,
  RefreshCw,
  Settings2,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { currentView, type View } from '../components/StudioHeader';
import { useWorkspace } from '../store/useWorkspace';
import { modelId, names, scopeFor, useAssistant, type Scope } from './bridge';
import { dispatchAction, type OpenScenario } from './actions';
import {
  assistantStatus,
  serviceName,
  respond,
  sourceLabel as pageLabel,
  type Mode,
  type AssistantStatus,
} from './client';
import { modelLabel, replyLabel, researchSource, routeLabel, predictionSource } from './providers';
import { localAnswer, suggestions, type Action, type Answer } from './logic';
import { emptyThread, memoryOf, readThreads, remember, storeThreads, textOf, type Turn } from './threads';
import { Orb } from './Orb';
import { useMission } from './mission/launch';
import { planGoal } from './mission/intent';
import { Orbit } from 'lucide-react';
import { ElementBar, ToolList, quickTools, useKeyboardViewport } from './QuickTools';
import { ModelSettings } from './ModelSettings';
import './dock.css';

interface Props {
  view: View;
  navigate: (v: View) => void;
  explore: OpenScenario;
}
const icons = { editor: Atom, routes: GitBranch, workflow: FlaskConical, strategy: Radar, space: Orbit };
const narrow = '(max-width:1259px)';
function author(turn: Turn, status?: AssistantStatus) {
  if (turn.kind === 'model' || turn.kind === 'routed')
    return replyLabel(turn.provider, turn.kind === 'routed');
  if (turn.kind === 'tool') return '工作台工具';
  if (turn.kind === 'help') return '使用提示';
  return turn.chunk ? modelLabel(status) || '模型生成' : '研究助理';
}
const scopeNow = () =>
  scopeFor(currentView(), useWorkspace.getState().step === 'loading', useAssistant.getState());

function sourceLabel(s: Scope) {
  const page = s.page;
  if (page?.view !== 'routes' || page.stress || page.result.source !== 'api') return pageLabel(s);
  return [
    names.routes,
    s.name,
    s.hint,
    predictionSource(page.result.routeProvider, page.result.model),
    page.batch.slice(0, 8),
  ]
    .filter(Boolean)
    .join(' · ');
}

function inScope(t: Turn, s: Scope) {
  return t.key === s.key && (t.sceneId === undefined || (s.scene && t.sceneId === modelId(s.scene.model)));
}

const compactPrompts: Record<string, string> = {
  '找出最短路线，带我建实验草稿': '最短路线建实验',
  帮我开始逆合成推理: '探索路线',
  根据已采用路线创建实验: '新建关联实验',
  在三维实验台选择操作: '选择实验设备',
  '当前实验关联了哪条路线？': '查看来源路线',
  '哪些物料还要核对？': '核对物料',
  检查流程和缺失参数: '检查流程',
  采用当前预览路线: '采用当前路线',
};

function answerTitle(view: View) {
  return {
    space: '从当前视角继续探索',
    editor: '从这个分子开始',
    routes: '一起读懂候选路线',
    workflow: '一起核对实验草稿',
    strategy: '试试不同的研究假设',
  }[view];
}

function AnswerBody({ answer }: { answer: Answer }) {
  return (
    <div className="ai-answer">
      {answer.title && <h3>{answer.title}</h3>}
      <p>{answer.text}</p>
      {answer.reference && (
        <a className="ai-ref" href={answer.reference.url} target="_blank" rel="noopener noreferrer">
          {answer.reference.name} ↗
        </a>
      )}
      {!!answer.facts?.length && (
        <div className="ai-facts">
          {answer.facts.map(([title, value], i) => (
            <div key={i}>
              <span>{title}</span>
              <strong>{value}</strong>
            </div>
          ))}
        </div>
      )}
      {!!answer.rows?.length && (
        <dl className="ai-rows">
          {answer.rows.map(([key, val], i) => (
            <div key={i}>
              <dt>{key}</dt>
              <dd>{val}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

export default function AssistantDock({ view, navigate, explore }: Props) {
  const missionLabel = useMission((s) => s.label);
  const agent = useAssistant();
  const { open, launch, seed, hide, submitted } = agent;
  const loading = useWorkspace((s) => s.step === 'loading');
  const here = scopeFor(view, loading, agent);
  const [threads, setThreads] = useState(readThreads);
  const [mode, setMode] = useState<Mode>('auto');
  const [service, setService] = useState<AssistantStatus>();
  const [settings, setSettings] = useState(false);
  const settingsButton = useRef<HTMLButtonElement>(null);
  const available = service?.available ?? false;
  const [checking, setChecking] = useState(true);
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [applying, setApplying] = useState(false);
  const [pending, setPending] = useState<{ id: string; action: Action }>();
  const [history, setHistory] = useState(false);
  const [deleting, setDeleting] = useState('');
  const [copied, setCopied] = useState('');
  const [warning, setWarning] = useState('');
  const [compact, setCompact] = useState(() => matchMedia(narrow).matches);
  const [expanded, setExpanded] = useState(false);
  const [detached, setDetached] = useState(false);
  const [probe, setProbe] = useState(0);
  const [sheet, setSheet] = useState<HTMLDivElement | null>(null);
  const [tools, setTools] = useState(false);
  const [toolIndex, setToolIndex] = useState(0);
  const [inline, setInline] = useState<{ q: string; key: string }>();
  const drafts = useRef(new Map<string, string>());
  const input = useRef<HTMLTextAreaElement>(null);
  const feed = useRef<HTMLDivElement>(null);
  const bottom = useRef(true);
  const controller = useRef<AbortController>();
  const lastLaunch = useRef(0);
  const lastFocus = useRef<HTMLElement | null>(null);
  const active = threads[0];
  const turns = active.turns;
  const latest = turns.at(-1);
  const floating = compact || expanded;
  const Icon = icons[view];
  useKeyboardViewport(open && compact, sheet);
  const options = quickTools(here);
  const toolOpen = tools && !busy && !applying && !history;
  const used = latest && inScope(latest, here) && latest?.answer && !latest.receipt && !latest.problem;
  const follow = [...new Set([...(used ? (latest?.answer?.follow ?? []) : []), ...suggestions(here)])]
    .filter((x) => x !== latest?.question)
    .slice(0, 3);
  const patch = useCallback(
    (id: string, updates: Partial<Turn>) =>
      setThreads((t) =>
        remember(
          t,
          t[0].turns.map((m) => (m.id === id ? { ...m, ...updates } : m)),
        ),
      ),
    [],
  );
  const add = useCallback((turn: Turn) => {
    bottom.current = true;
    setDetached(false);
    setThreads((t) => remember(t, [...t[0].turns, turn]));
  }, []);
  const scrollEnd = () => {
    if (feed.current) feed.current.scrollTop = feed.current.scrollHeight;
    bottom.current = true;
    setDetached(false);
  };
  const restoreFocus = () => {
    if (lastFocus.current?.isConnected) lastFocus.current.focus({ preventScroll: true });
    else document.getElementById('assistant-launch')?.focus({ preventScroll: true });
  };
  function close() {
    setSettings(false);
    setTools(false);
    setPending(undefined);
    setExpanded(false);
    hide();
    requestAnimationFrame(restoreFocus);
  }
  useEffect(() => {
    const mq = matchMedia(narrow);
    const sync = () => setCompact(mq.matches);
    mq.addEventListener('change', sync);
    return () => {
      mq.removeEventListener('change', sync);
      controller.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (!open) return;
    const check = new AbortController();
    let active = true;
    const timer = setTimeout(() => check.abort(), 4500);
    setChecking(true);
    assistantStatus(check.signal)
      .then((status) => {
        if (active && !check.signal.aborted) setService(status);
      })
      .catch(() => {
        if (active) setService(undefined);
      })
      .finally(() => {
        clearTimeout(timer);
        if (active) setChecking(false);
      });
    return () => {
      active = false;
      clearTimeout(timer);
      check.abort();
    };
  }, [open, probe]);
  useLayoutEffect(() => {
    if (!open || lastLaunch.current === launch) return;
    lastLaunch.current = launch;
    lastFocus.current = document.activeElement as HTMLElement;
    setHistory(false);
    setDeleting('');
    setTools(false);
    setPending(undefined);
    if (seed) {
      if (question.trim() && question !== seed) setInline({ q: seed, key: here.key });
      else {
        setInline(undefined);
        setQuestion(seed);
      }
    }
    requestAnimationFrame(() => {
      if (!compact) input.current?.focus({ preventScroll: true });
      scrollEnd();
    });
  }, [open, launch, seed, compact]);
  useEffect(() => {
    if (!open || floating) return;
    const key = (e: globalThis.KeyboardEvent) => {
      if (
        e.key === 'Escape' &&
        tools &&
        !e.isComposing &&
        document.activeElement?.closest('.assistant-panel')
      ) {
        e.preventDefault();
        setTools(false);
        input.current?.focus();
        return;
      }
      if (
        e.key !== 'Escape' ||
        e.isComposing ||
        e.defaultPrevented ||
        document.querySelector('[role="dialog"],[role="listbox"]')
      )
        return;
      if (document.activeElement?.closest('.assistant-panel select')) return;
      if (!document.activeElement?.closest('.assistant-panel')) return;
      e.preventDefault();
      if (pending) setPending(undefined);
      else if (history) setHistory(false);
      else close();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [open, floating, history, pending, tools]);
  useLayoutEffect(() => {
    if (open && bottom.current && !history) scrollEnd();
  }, [turns, pending, busy, open, history, expanded, view]);
  useLayoutEffect(() => {
    const el = input.current;
    if (el) {
      el.style.height = 'auto';
      el.style.height = Math.min(el.scrollHeight, 130) + 'px';
    }
  }, [question, open, expanded, history, compact]);
  useEffect(() => {
    if (!busy && !applying && !storeThreads(threads)) setWarning('浏览器存储不可用，刷新后对话可能丢失。');
  }, [threads, busy, applying]);
  useEffect(() => {
    setPending(undefined);
    setTools(false);
    setToolIndex(0);
    setInline((prev) => (prev?.key === here.key ? prev : undefined));
  }, [here.key]);
  // An explicit send in the space opens this lazily mounted dock. Wait for
  // model discovery, keep text-only suggestions separate, and consume once.
  useEffect(() => {
    if (
      !open ||
      !submitted ||
      checking ||
      settings ||
      busy ||
      applying ||
      controller.current ||
      useAssistant.getState().submitted !== submitted
    )
      return;
    useAssistant.setState({ submitted: undefined });
    const live = scopeNow();
    if (live.key !== submitted.key || live.view !== 'space' || submitted.text.length > 2000) {
      setWarning('当前视角已变化或输入过长，请核对问题后再发送。');
      if (!question.trim()) setQuestion(submitted.text);
      return;
    }
    void send(submitted.text);
  }, [open, submitted, checking, settings, busy, applying, here.key]);
  useEffect(() => {
    if (!toolOpen) return;
    const outside = (e: PointerEvent) => {
      if (!(e.target instanceof Element && e.target.closest('.ai-composer'))) setTools(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [toolOpen]);

  async function send(value: string, force?: Mode) {
    const q = value.trim();
    if (q === '/' && !busy && !applying) {
      setTools(true);
      setToolIndex(0);
      return;
    }
    if (!q || busy || settings || controller.current || applying || q.length > 2000) return;
    const scope = scopeNow();
    if (!force && (!available || mode !== 'chat')) {
      const page = scope.page;
      const structure = page?.view === 'editor' || page?.view === 'space' ? page.smiles : undefined;
      const explicitGoal =
        /自主研究|重新研究|研究(?:当前|这个|这种|一下)|以.+为目标|跑(?:一遍|通)|完整流程|完成实验规划/.test(
          q,
        );
      const spatialCommand = page?.view === 'space' && !explicitGoal && !!localAnswer(scope, q);
      const goal = spatialCommand
        ? null
        : planGoal(q, structure, false, page?.view === 'editor' ? page.routePreference : undefined);
      if (goal) {
        setPending(undefined);
        setQuestion('');
        setInline(undefined);
        setTools(false);
        const problem = 'error' in goal;
        add({
          id: crypto.randomUUID(),
          question: q,
          source: problem
            ? '自主研究'
            : '自主研究 · ' + (goal.scope === 'structure' ? '结构观察' : routeLabel(researchSource(goal))),
          kind: 'tool',
          answer: problem
            ? { title: '核对研究目标', text: goal.error }
            : {
                title: '自主研究 · ' + goal.target.name,
                text: '已在独立工作区启动。收起后，可点击「继续研究」返回任务。',
              },
        });
        if (!problem) {
          setExpanded(false);
          hide();
          useMission.getState().show(goal);
        }
        return;
      }
    }
    const run = new AbortController();
    controller.current = run;
    const id = crypto.randomUUID();
    const topic = latest && inScope(latest, scope) ? latest.answer?.topic : undefined;
    setPending(undefined);
    setBusy(true);
    setTools(false);
    setInline(undefined);
    if (question.trim() === q || question === '/') setQuestion('');
    add({ id, question: q, key: scope.key, source: sourceLabel(scope), progress: '正在读取当前工作区' });
    const deadline = setTimeout(() => run.abort('timeout'), 93000);
    try {
      const response = await respond({
        scope,
        question: q,
        topic,
        history: memoryOf(turns),
        mode: force ?? (available ? mode : 'tools'),
        available,
        provider: service?.provider,
        signal: run.signal,
        status: (progress) => patch(id, { progress }),
        chunk: (chunk) => patch(id, { chunk, progress: '' }),
      });
      run.signal.throwIfAborted();
      const sceneId =
        scope.scene && response.answer.actions?.some((cmd) => cmd.kind === 'scene')
          ? modelId(scope.scene.model)
          : undefined;
      patch(id, { ...response, sceneId, chunk: '', progress: '' });
    } catch (error) {
      const problem = run.signal.aborted
        ? run.signal.reason === 'timeout'
          ? '回答超时，请稍后重试。'
          : '已停止生成。'
        : error instanceof Error
          ? error.message
          : '回答未完成。';
      patch(id, { problem, progress: '' });
    } finally {
      clearTimeout(deadline);
      controller.current = undefined;
      setBusy(false);
      if (!compact)
        requestAnimationFrame(() => {
          const activeElement = document.activeElement;
          if (activeElement === document.body || activeElement?.closest('.ai-composer'))
            input.current?.focus({ preventScroll: true });
        });
    }
  }
  function askKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (toolOpen && !event.nativeEvent.isComposing && event.keyCode !== 229) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        setToolIndex((idx) => (idx + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length);
        return;
      }
      if (event.key === 'Enter' && !event.shiftKey && options[toolIndex]) {
        event.preventDefault();
        void send(options[toolIndex][1], 'auto');
        return;
      }
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
      event.preventDefault();
      void send(question);
    }
  }
  function switchThread(id?: string) {
    if (busy || applying) return;
    for (const key of drafts.current.keys())
      if (!threads.some((t) => t.id === key)) drafts.current.delete(key);
    drafts.current.set(active.id, question);
    setHistory(false);
    setQuestion(id ? (drafts.current.get(id) ?? '') : '');
    setPending(undefined);
    setDeleting('');
    setTools(false);
    setInline(undefined);
    bottom.current = true;
    setDetached(false);
    setThreads((all) => {
      const thread = all.find((t) => t.id === id) ?? emptyThread();
      return [thread, ...all.filter((t) => t !== thread && t.turns.length > 0)].slice(0, 10);
    });
    requestAnimationFrame(() => {
      input.current?.focus({ preventScroll: true });
      scrollEnd();
    });
  }
  async function apply(turn: Turn, cmd: Action) {
    if (busy || applying || turn !== latest || turn.receipt || !turn.key) return;
    if (cmd.confirm && pending?.action !== cmd) {
      setPending({ id: turn.id, action: cmd });
      return;
    }
    setApplying(true);
    setPending(undefined);
    bottom.current = true;
    try {
      const current = scopeNow();
      if (!inScope(turn, current)) throw new Error('当前对象已变化，请重新提问。');
      const result = await dispatchAction(cmd, turn.key, current, navigate, explore);
      patch(turn.id, { receipt: result.note });
      if (result.hide || ((cmd.kind === 'scene' || cmd.kind === 'lab' || cmd.kind === 'space') && floating)) {
        hide();
        setExpanded(false);
        return;
      }
      if (result.ask && result.next) {
        // Wait for the new workspace to publish its state; never answer using the previous page.
        for (let i = 0; i < 50; i++) {
          await new Promise((resolve) => setTimeout(resolve, 40));
          const next = scopeNow();
          if (next.view !== result.next) break;
          if (
            !next.page ||
            next.loading ||
            (next.key === turn.key && cmd.kind !== 'scenario' && cmd.kind !== 'step' && cmd.kind !== 'lab')
          )
            continue;
          const reply = localAnswer(next, result.ask);
          if (reply)
            add({
              id: crypto.randomUUID(),
              question: '',
              source: sourceLabel(next),
              key: next.key,
              answer: reply,
              kind: 'tool',
            });
          break;
        }
      }
    } catch (error) {
      patch(turn.id, { problem: error instanceof Error ? error.message : '操作未完成，请重试。' });
    } finally {
      setApplying(false);
    }
  }
  async function copy(t: Turn) {
    try {
      await navigator.clipboard.writeText(textOf(t.answer!));
      setCopied(t.id);
      setTimeout(() => setCopied((prev) => (prev === t.id ? '' : prev)), 1700);
    } catch {
      setWarning('无法访问剪贴板，可选择回答文字手动复制。');
    }
  }
  if (!open) return null;
  const inner = (
    <div className="assistant-panel" id="assistant-panel" data-view={view}>
      <div className="ai-top">
        <div className="ai-id">
          <Orb small />
          <div>
            <strong>研究助理</strong>
            {service?.provider === 'deepseek-cloud' && <span className="ai-cloud-badge">公网</span>}
          </div>
        </div>
        <div className="ai-nav">
          <button
            className="ai-settings"
            ref={settingsButton}
            type="button"
            title="模型设置"
            aria-label="模型设置"
            aria-haspopup="dialog"
            disabled={busy || applying}
            onClick={() => {
              setTools(false);
              setSettings(true);
            }}
          >
            <Settings2 />
            <span>模型设置</span>
          </button>
          <button
            type="button"
            title="新对话"
            aria-label="新对话"
            disabled={busy || applying}
            onClick={() => switchThread()}
          >
            <Plus />
          </button>
          <button
            type="button"
            title="本页对话"
            aria-label="查看对话历史"
            aria-pressed={history}
            disabled={busy || applying}
            onClick={() => setHistory(!history)}
          >
            <History />
          </button>
          {!compact && (
            <button
              type="button"
              title={expanded ? '恢复侧栏' : '展开对话'}
              aria-label={expanded ? '恢复侧栏' : '展开对话'}
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? <Minimize2 /> : <Maximize2 />}
            </button>
          )}
          <button type="button" aria-label="关闭研究助理" title="关闭研究助理" onClick={close}>
            <X />
          </button>
        </div>
      </div>
      {settings && (
        <ModelSettings
          onClose={() => {
            setSettings(false);
            requestAnimationFrame(() => settingsButton.current?.focus({ preventScroll: true }));
          }}
          onChanged={() => {
            // Don't carry history from the previous gateway into a new one.
            const draft = question;
            if (turns.length) switchThread();
            setQuestion(draft);
            setHistory(false);
            setWarning('');
            setService(undefined);
            setChecking(true);
            setProbe((n) => n + 1);
          }}
        />
      )}
      {history ? (
        <div className="ai-histories">
          <button className="ai-link" onClick={() => setHistory(false)}>
            <ChevronLeft />
            返回对话
          </button>
          <h3>本页对话</h3>
          <p>仅保留在此标签页。最多 10 个对话，每个保留最近 40 轮。刷新后历史操作需重新提问。</p>
          {threads.map((t) => (
            <article key={t.id} className={t === active ? 'is-current' : ''}>
              <button type="button" className="ai-thread" onClick={() => switchThread(t.id)}>
                <strong>{t.turns.find((m) => m.question)?.question || '新对话'}</strong>
                <span>{t.turns.at(-1)?.source || '尚无消息'}</span>
              </button>
              {deleting === t.id ? (
                <div className="ai-delete">
                  <button onClick={() => setDeleting('')}>取消</button>
                  <button
                    onClick={() => {
                      const rest = threads.filter((item) => item.id !== t.id);
                      setThreads(rest.length ? rest : [emptyThread()]);
                      drafts.current.delete(t.id);
                      if (t.id === active.id) setQuestion(drafts.current.get(rest[0]?.id) ?? '');
                      setPending(undefined);
                      setDeleting('');
                    }}
                  >
                    确认删除
                  </button>
                </div>
              ) : (
                <button className="ai-trash" aria-label="删除此对话" onClick={() => setDeleting(t.id)}>
                  <Trash2 />
                </button>
              )}
            </article>
          ))}
        </div>
      ) : (
        <>
          <div className="ai-context">
            <span className="ai-context-icon">
              <Icon size={16} />
            </span>
            <div>
              <small>
                {names[view]}
                <ChevronRight />
                {here.name}
              </small>
              <strong title={here.hint}>{here.hint}</strong>
            </div>
            <span className="ai-sync">
              <i />
              跟随中
            </span>
          </div>
          {here.scene && (
            <ElementBar
              scene={here.scene}
              onPick={(element) => {
                const live = scopeNow();
                if (live.scene?.model !== here.scene?.model || !live.scene) return;
                try {
                  live.scene.apply({ type: 'highlight', element });
                  if (floating) {
                    hide();
                    setExpanded(false);
                  }
                } catch {
                  setWarning('三维观察器正在准备，请稍后重试。');
                }
              }}
            />
          )}
          <div
            className="ai-flow"
            role="log"
            aria-label="研究对话"
            ref={feed}
            onScroll={(e) => {
              const el = e.currentTarget;
              bottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 58;
              setDetached(!bottom.current);
            }}
          >
            {!turns.length ? (
              <div className="ai-welcome">
                <div className="ai-emblem">
                  <Orb />
                </div>
                <h2>{answerTitle(view)}</h2>
                <p>
                  直接提问，或从当前页面继续。
                  <br />
                  涉及数据变更的操作将先请你确认。
                </p>
                <div className="ai-prompts">
                  {suggestions(here).map((text, i) => {
                    const Mark = [Icon, Database, Sparkles][i] ?? Sparkles;
                    return (
                      <button key={text} onClick={() => send(text, 'auto')}>
                        <Mark />
                        {text}
                        <ArrowRight />
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              turns.map((turn, i) => {
                const recent = turn === latest;
                const enabled = recent && !turn.receipt && !turn.problem && inScope(turn, here);
                const a = turn.answer;
                return (
                  <article className="ai-turn" key={turn.id}>
                    {turn.question && <div className="ai-question">{turn.question}</div>}
                    <div className="ai-label">
                      <Orb small />
                      <strong>{author(turn, service)}</strong>
                      {a && (
                        <button aria-label="复制回答" onClick={() => copy(turn)}>
                          {copied === turn.id ? <Check /> : <Copy />}
                        </button>
                      )}
                    </div>
                    {turn.progress && (
                      <div className="ai-progress" role="status">
                        <LoaderCircle className="spin" />
                        {turn.progress}
                      </div>
                    )}
                    {turn.chunk && <p className="ai-stream">{turn.chunk}</p>}
                    {a?.stage && recent && !turn.receipt && turn.key === here.key && (
                      <ol className="ai-path" aria-label="实验准备进度">
                        {['获取候选', '选定路线', '新建草稿', '核对实验'].map((name, index) => (
                          <li
                            key={name}
                            aria-current={index + 1 === a.stage ? 'step' : undefined}
                            data-done={index + 1 < a.stage!}
                          >
                            <span>{index + 1 < a.stage! ? <Check size={11} /> : index + 1}</span>
                            {name}
                          </li>
                        ))}
                      </ol>
                    )}
                    {a && <AnswerBody answer={a} />}
                    <div className="ai-citation" title={turn.source}>
                      <Database />
                      {turn.source}
                    </div>
                    {turn.problem && (
                      <div className="ai-problem" role="status">
                        {turn.problem}
                      </div>
                    )}
                    {turn.receipt && (
                      <div className="ai-receipt">
                        <Check />
                        {turn.receipt}
                      </div>
                    )}
                    {recent && a?.actions?.length && !enabled && !turn.receipt && !turn.problem ? (
                      <small className="ai-changed">页面对象已变化，重新提问后可继续操作。</small>
                    ) : null}
                    {enabled && pending?.id === turn.id ? (
                      <div className="ai-confirm">
                        <strong>
                          <ShieldCheck />
                          请确认操作
                        </strong>
                        <p>
                          {pending.action.label} · {here.name}
                        </p>
                        <div>
                          <button onClick={() => setPending(undefined)}>取消</button>
                          <button className="ai-primary" onClick={() => apply(turn, pending.action)}>
                            确认执行
                          </button>
                        </div>
                      </div>
                    ) : enabled && a?.actions?.length ? (
                      <div className="ai-actions">
                        {a.actions.map((cmd, idx) => (
                          <button
                            key={idx}
                            disabled={applying || busy}
                            onClick={() => apply(turn, cmd)}
                            className={cmd.confirm ? 'ai-primary' : ''}
                          >
                            {cmd.label}
                            <ArrowRight />
                          </button>
                        ))}
                      </div>
                    ) : null}
                    {recent && !applying && !busy && !pending && turn.question && (
                      <div className="ai-retry">
                        <button className="ai-link" onClick={() => send(turn.question)}>
                          <RefreshCw />
                          重新提问
                        </button>
                        {available && turn.kind !== 'model' && (
                          <button className="ai-link" onClick={() => send(turn.question, 'chat')}>
                            <Sparkles />
                            让模型解释
                          </button>
                        )}
                      </div>
                    )}
                  </article>
                );
              })
            )}
            {applying && (
              <div className="ai-progress" role="status">
                <LoaderCircle className="spin" />
                等待工作台返回结果
              </div>
            )}
          </div>
          {detached && (
            <button className="ai-jump" aria-label="回到最新消息" onClick={scrollEnd}>
              <ArrowDown size={16} />
            </button>
          )}
          <div className="ai-foot">
            {inline && inline.key === here.key && !busy && !applying && (
              <div className="ai-inline">
                <button onClick={() => send(inline.q, 'auto')}>
                  <Sparkles />
                  {inline.q}
                </button>
                <button aria-label="忽略快捷问题" onClick={() => setInline(undefined)}>
                  <X />
                </button>
              </div>
            )}
            {!!turns.length && !pending && !busy && !applying && !inline && !toolOpen && (
              <div className="ai-follow">
                {follow.map((text) => (
                  <button key={text} title={text} aria-label={text} onClick={() => send(text, 'auto')}>
                    <span>{compactPrompts[text] ?? text}</span>
                  </button>
                ))}
              </div>
            )}
            {warning && <div className="ai-problem">{warning}</div>}
            <form
              className="ai-composer"
              onSubmit={(e) => {
                e.preventDefault();
                if (toolOpen && options[toolIndex]) void send(options[toolIndex][1], 'auto');
                else void send(question);
              }}
            >
              {toolOpen && <ToolList items={options} index={toolIndex} onChoose={(q) => send(q, 'auto')} />}
              <textarea
                ref={input}
                aria-controls={toolOpen ? 'ai-tool-list' : undefined}
                aria-activedescendant={toolOpen ? 'ai-skill-' + toolIndex : undefined}
                rows={2}
                maxLength={2000}
                aria-label="向研究助理提问"
                placeholder={busy ? '可以继续输入下一个问题…' : '说一个研究目标，或输入 / 选择工具…'}
                onKeyDown={askKey}
                value={question}
                onChange={(e) => {
                  setQuestion(e.target.value);
                  setTools(e.target.value === '/');
                  setToolIndex(0);
                }}
              />
              <div>
                <button
                  type="button"
                  className="ai-tool-btn"
                  aria-label="快捷提问"
                  aria-expanded={toolOpen}
                  aria-haspopup="listbox"
                  title="快捷提问 · /"
                  disabled={busy || applying}
                  onClick={() => {
                    setTools(!tools);
                    setToolIndex(0);
                    input.current?.focus();
                  }}
                >
                  <LayoutGrid />
                </button>
                <button
                  type="button"
                  className="ai-mission-trigger"
                  disabled={busy || applying}
                  title={
                    question.trim() ? '以输入内容为研究目标，启动自主研究' : '打开工作室，先设定研究目标'
                  }
                  onClick={() => {
                    const raw = question.trim();
                    const editor = here.page?.view === 'editor' ? here.page : undefined;
                    const goal =
                      raw && raw !== '/'
                        ? planGoal(
                            raw,
                            here.page?.view === 'space' ? here.page.smiles : editor?.smiles,
                            true,
                            editor?.routePreference,
                          )
                        : null;
                    if (goal && 'error' in goal) {
                      add({
                        id: crypto.randomUUID(),
                        question: raw,
                        source: '自主研究',
                        kind: 'tool',
                        answer: { title: '核对研究目标', text: goal.error },
                      });
                      return;
                    }
                    if (goal) setQuestion('');
                    setExpanded(false);
                    hide();
                    useMission.getState().show(goal ?? undefined);
                  }}
                >
                  <Orbit />
                  {question.trim() && question.trim() !== '/'
                    ? '启动研究'
                    : missionLabel
                      ? '继续研究'
                      : '设定目标'}
                </button>
                <select
                  aria-label="回答模式"
                  value={available ? mode : 'tools'}
                  disabled={busy || !available}
                  onChange={(e) => setMode(e.target.value as Mode)}
                >
                  {available && <option value="auto">智能选择</option>}
                  {available && <option value="chat">模型问答</option>}
                  <option value="tools">工作台工具</option>
                </select>
                {question.length > 1700 && <small>{question.length}/2000</small>}
                {busy ? (
                  <button
                    type="button"
                    className="ai-send"
                    title="停止生成"
                    aria-label="停止生成"
                    onClick={() => controller.current?.abort()}
                  >
                    <Square size={14} />
                  </button>
                ) : (
                  <button
                    className="ai-send"
                    aria-label="发送问题"
                    type="submit"
                    disabled={!question.trim() || applying}
                  >
                    <ArrowUp size={18} />
                  </button>
                )}
              </div>
            </form>
            <div className="ai-privacy" data-provider={service?.provider}>
              <span title={modelLabel(service)} role="status">
                <i data-ready={available} />
                {checking
                  ? '检查连接'
                  : available
                    ? modelLabel(service)
                    : service?.expired
                      ? '连接已过期，请重新设置'
                      : service && !['local', 'unavailable'].includes(service.provider)
                        ? serviceName(service.provider) + ' 暂不可用'
                        : '仅本地工具'}
              </span>
              {available ? (
                <span>{service?.provider === 'deepseek-cloud' ? '公网问答 · 需核对' : '模型回答需核对'}</span>
              ) : (
                <button className="ai-link" onClick={() => setProbe((n) => n + 1)}>
                  重新检测
                </button>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
  if (!floating)
    return (
      <aside role="complementary" aria-label="研究助理" className="assistant-dock">
        {inner}
      </aside>
    );
  return (
    <Dialog.Root
      open
      onOpenChange={(v) => {
        if (!v) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="agent-mask" />
        <Dialog.Content
          ref={setSheet}
          className={'agent-sheet' + (expanded ? ' agent-wide' : '')}
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => {
            if (!compact) {
              e.preventDefault();
              input.current?.focus();
            }
          }}
          onCloseAutoFocus={(e) => e.preventDefault()}
          onEscapeKeyDown={(e) => {
            if (tools) {
              e.preventDefault();
              setTools(false);
              input.current?.focus();
            } else if (pending || history) {
              e.preventDefault();
              setPending(undefined);
              setHistory(false);
            }
          }}
        >
          <Dialog.Title className="ai-sr">研究助理</Dialog.Title>
          {inner}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
