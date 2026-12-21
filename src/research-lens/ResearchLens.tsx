import { openStudy } from '../parallel/entry';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowLeftRight,
  ArrowUpRight,
  BookmarkPlus,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  FlaskConical,
  GitFork,
  History,
  Layers3,
  Orbit,
  Sparkles,
  X,
} from 'lucide-react';
import { useAssistant } from '../assistant/bridge';
import { useContinuity } from '../assistant/continuity';
import type { View } from '../components/StudioHeader';
import { DEMO_ROUTES } from '../data/routes';
import { EXAMPLES } from '../data/examples';
import { retrieveEvidence } from '../evidence/client';
import type { EvidenceBundle } from '../evidence/types';
import { LabView } from '../lab/LabView';
import { useWorkspace } from '../store/useWorkspace';
import { useWorkflow } from '../workflow/store';
import type { InferenceBatch } from '../store/inference-history';
import type { SynthesisRoute } from '../types';
import { Overlay } from './Overlay';
import { ImpactPanel } from './ImpactPanel';
import { analyzeImpact } from './impact';
import { forkResearch, saveSnapshot, timelineForRoute, useTimeline, type TimelineNode } from './history';
import { Lineage } from './Lineage';
import { Timeline, ArchivePanel, stamp } from './Timeline';
import { VersionDialog, type Intent } from './VersionDialog';
import { lensAnswer } from './assistant';
import type { Launch, LensMode, LensTools, Picked, Side } from './launch';
import './lens.css';

const modes = { overlay: '路线叠合', lab: '实验关联', evidence: '文献依据' };
const icons = { overlay: Layers3, lab: FlaskConical, evidence: BookOpen };
const fixture = EXAMPLES[0];
const sampleInput = { mode: 'molecule' as const, smiles: fixture.smiles, name: fixture.name };
const sampleBatch: InferenceBatch = {
  id: 'preview',
  source: 'demo',
  input: sampleInput,
  status: 'succeeded',
  options: { maxRoutes: 3, maxSteps: 6, strategy: 'balanced' },
  startedAt: '',
  finishedAt: null,
  adoptedRouteId: null,
  adoptedAt: null,
  error: null,
  lastOpenedAt: null,
  result: {
    id: 'preview',
    input: sampleInput,
    source: 'demo',
    createdAt: '',
    routes: DEMO_ROUTES[fixture.id],
  },
};
const pad = (i: number) => String(i + 1).padStart(2, '0');
const emptyRoutes: SynthesisRoute[] = [];
const blankMarks = {};
const defaultMode: LensMode = 'overlay';
function pickStart(rows: TimelineNode[], request: Launch, active: string | null) {
  if (request.nodeId) return rows.find((n) => n.id === request.nodeId);
  const draft =
    request.draftId &&
    rows.find((n) => n.draft?.document.id === request.draftId && n.kind === 'draft' && !n.archived);
  if (draft) return draft;
  const target = request.batchId ?? active;
  const options = rows.filter((n) => n.batch?.id === target);
  if (request.baseId) {
    const exact =
      options.find((n) => n.route?.id === request.baseId && n.kind === 'draft' && !n.archived) ??
      options.find((n) => n.route?.id === request.baseId && n.kind === 'adoption');
    if (exact) return exact;
  }
  return (
    (request.timeline ? options[0] : options.find((n) => n.kind === 'draft' && !n.archived)) ??
    options.find((n) => n.kind === 'adoption') ??
    options.find((n) => n.kind === 'branch') ??
    options.find((n) => n.kind === 'inference') ??
    rows[0]
  );
}
function choosePair(routes: SynthesisRoute[], a?: string, b?: string) {
  const base = routes.find((r) => r.id === a) ?? routes[0];
  const candidate =
    routes.find((r) => r.id === b && r !== base) ?? [...routes].reverse().find((r) => r !== base) ?? base;
  return { base, candidate };
}
function keyFor(batch: InferenceBatch, routeId: string) {
  return JSON.stringify([batch.id, batch.result?.id, batch.result?.createdAt, routeId]);
}
function RoutePicker({
  routes,
  route,
  side,
  onPick,
  exclude,
}: {
  routes: SynthesisRoute[];
  route: SynthesisRoute;
  side: Side;
  exclude?: string;
  onPick: (id: string) => void;
}) {
  return (
    <label className="rl-route" data-side={side} title={route.name}>
      <b>{side === 'base' ? 'A' : 'B'}</b>
      <select
        aria-label={side === 'base' ? '参照路线 A' : '对照路线 B'}
        value={route.id}
        disabled={routes.length < 2}
        onChange={(e) => onPick(e.target.value)}
      >
        {routes.map((r, i) => (
          <option key={r.id} value={r.id} disabled={r.id === exclude}>
            {pad(i)} · {r.name}
          </option>
        ))}
      </select>
      <ChevronDown size={14} />
    </label>
  );
}
type Props = {
  request: Launch;
  onClose: () => void;
  navigate: (view: View) => void;
  onRoute: (routeId: string) => void;
};
export default function ResearchLens({ request, onClose, navigate, onRoute }: Props) {
  const history = useWorkspace((s) => s.history);
  const activeBatch = useWorkspace((s) => s.activeBatchId);
  const drafts = useWorkflow((s) => s.drafts);
  const rows = useTimeline();
  const [start] = useState(() => pickStart(rows, request, activeBatch));
  const [eventId, choose] = useState(start?.id);
  const cursor = rows.find((n) => n.id === eventId) ?? rows[0];
  const sample = !cursor;
  const batch = sample ? sampleBatch : cursor.batch;
  const live = history.find((b) => b.id === batch?.id);
  const routes = batch?.result?.routes ?? emptyRoutes;
  const restored = !request.baseId && !request.candidateId ? start?.comparison : undefined;
  const [pair, setPair] = useState(() => ({
    a: request.baseId ?? restored?.base ?? start?.route?.id ?? live?.adoptedRouteId ?? undefined,
    b: request.candidateId ?? restored?.candidate,
  }));
  const { base, candidate } = choosePair(routes, pair.a, pair.b);
  const [mode, setMode] = useState<LensMode>(
    request.mode ?? restored?.mode ?? (start?.kind === 'evidence' ? 'evidence' : defaultMode),
  );
  const [picked, pick] = useState<Picked>();
  const [mix, blend] = useState(restored?.mix ?? 0.5);
  const [expanded, showHistory] = useState(!!request.timeline || !base);
  const [tree, showTree] = useState(false);
  const [intent, dialog] = useState<Intent>();
  const [toast, notify] = useState('');
  const [failure, fail] = useState('');
  const [busy, setBusy] = useState(false);
  const [lookups, cache] = useState(() => {
    const byId = new Map<string, EvidenceBundle>();
    const data = request.evidence;
    if (batch && data && request.batchId === batch.id && batch.result?.id === data.resultId)
      byId.set(keyFor(batch, data.routeId), data);
    return byId;
  });
  const alive = useRef<AbortController>();
  const focus = useRef<HTMLElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [revision] = useState(() => crypto.randomUUID());
  const bKey = batch?.id;
  useLayoutEffect(() => {
    if (!focus.current) return;
    if (!busy && !intent) focus.current.dataset.state = 'ready';
    else delete focus.current.dataset.state;
  }, [busy, intent]);
  useEffect(() => {
    focus.current?.focus({ preventScroll: true });
    return () => alive.current?.abort();
  }, []);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => notify(''), 5100);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    const escape = (e: KeyboardEvent) => {
      if (
        e.key !== 'Escape' ||
        e.defaultPrevented ||
        e.isComposing ||
        useAssistant.getState().open ||
        document.querySelector('[role=dialog]') ||
        e.target instanceof HTMLSelectElement
      )
        return;
      e.preventDefault();
      if (tree) showTree(false);
      else if (picked) pick(undefined);
      else if (expanded && base) showHistory(false);
      else onClose();
    };
    addEventListener('keydown', escape);
    return () => removeEventListener('keydown', escape);
  }, [tree, picked, expanded, base, onClose]);
  const retained = useMemo(
    () => cursor?.evidence ?? rows.find((r) => r.id === cursor?.branchId)?.evidence ?? [],
    [rows, cursor],
  );
  const evidence = useMemo(() => {
    if (!batch || !base) return [];
    return [...new Set([base, candidate])].flatMap((route) => {
      const fresh = lookups.get(keyFor(batch, route.id));
      return fresh ? [fresh] : [];
    });
  }, [lookups, batch, base, candidate]);
  const impact = useMemo(
    () =>
      batch && base
        ? analyzeImpact({
            batch,
            base,
            candidate,
            drafts: cursor?.archived ? (cursor.draft ? [cursor.draft] : []) : drafts,
            evidence,
            retained,
          })
        : undefined,
    [batch, base, candidate, cursor, drafts, evidence, retained],
  );
  const cancel = () => {
    alive.current?.abort();
    alive.current = undefined;
    setBusy(false);
    fail('');
    notify('');
  };
  function visit(node: TimelineNode) {
    cancel();
    choose(node.id);
    setPair({ a: node.comparison?.base ?? node.route?.id, b: node.comparison?.candidate });
    pick(undefined);
    blend(node.comparison?.mix ?? 0.5);
    setMode(node.comparison?.mode ?? (node.kind === 'evidence' ? 'evidence' : 'overlay'));
  }
  function compare(a: string, b: string) {
    if (!routes.some((r) => r.id === a) || !routes.some((r) => r.id === b) || a === b) return;
    cancel();
    pick(undefined);
    blend(0.5);
    setPair({ a, b });
    showTree(false);
    showHistory(false);
  }
  const setSide = (side: Side, id: string) => {
    if (side === 'base') compare(id, id === candidate.id ? base.id : candidate.id);
    else compare(id === base.id ? candidate.id : base.id, id);
  };
  const select = useCallback((side: Side, id: string) => {
    pick({ side, id });
    showTree(false);
    showHistory(false);
    blend((x) => ((x === 0 && side === 'candidate') || (x === 1 && side === 'base') ? 0.5 : x));
  }, []);
  function inspect(next: LensMode) {
    setMode(next);
    showTree(false);
    showHistory(false);
  }
  function openDraft(id: string, node?: string) {
    const store = useWorkflow.getState();
    const target = store.drafts.find((d) => d.document.id === id);
    if (!target || (node && !target.document.nodes.some((n) => n.id === node))) {
      fail('当前草稿或操作已经变化。');
      return;
    }
    const error = store.document.id === id ? null : store.openDraft(id);
    if (error) {
      fail(error);
      return;
    }
    if (node) {
      store.select(node);
      const page = useAssistant.getState().pages.workflow;
      if (page?.view === 'workflow') page.locate(node);
      else useContinuity.getState().enter(id, node);
    }
    navigate('workflow');
  }
  function showRoute() {
    if (!batch?.result || !base) return;
    if (sample) {
      startSample();
      return;
    }
    const store = useWorkspace.getState();
    if (store.step === 'loading') {
      fail('请等待当前推理结束。');
      return;
    }
    if (store.activeBatchId !== batch.id) store.openBatch(batch.id);
    const page = useAssistant.getState().pages.routes;
    if (page?.view === 'routes' && page.batch === batch.id) page.previewRoute(base.id);
    onRoute(base.id);
  }
  function startSample() {
    const store = useWorkspace.getState();
    if (store.step === 'loading') {
      fail('请等待当前推理结束。');
      return;
    }
    store.openExample(fixture.id);
    const id = useWorkspace.getState().activeBatchId;
    if (id) choose('inference:' + JSON.stringify(id));
    notify('已创建独立的演示批次，可保存版本或创建分支。');
  }
  async function retrieve() {
    if (!batch?.result || !base || batch.source !== 'api' || alive.current) return;
    const control = new AbortController();
    alive.current = control;
    setBusy(true);
    fail('');
    notify('');
    try {
      const data: EvidenceBundle[] = [];
      for (const route of new Set([base, candidate])) {
        const bundle = await retrieveEvidence(batch.result, route, control.signal);
        control.signal.throwIfAborted();
        data.push(bundle);
      }
      if (alive.current !== control) return;
      const found = data.filter((b) =>
        b.steps.some((s) => s.state !== 'unavailable' || s.literature !== 'offline'),
      );
      cache((old) => {
        const next = new Map(old);
        for (const bundle of found) next.set(keyFor(batch, bundle.routeId), bundle);
        return next;
      });
      if (!found.length) fail('本地索引暂不可用，原有依据继续保留。');
      else notify('已核对 ' + found.length + ' / ' + data.length + ' 条路线。保存版本可保留本次检索结果。');
    } catch (e) {
      if (!control.signal.aborted) fail(e instanceof Error ? e.message : '检索未完成。');
    } finally {
      if (alive.current === control) {
        alive.current = undefined;
        setBusy(false);
      }
    }
  }
  function begin(kind: Intent['kind']) {
    if (!cursor?.canFork || busy) return;
    const choices: TimelineNode[] = [];
    if (batch?.result && base)
      for (const route of new Set([candidate, base])) {
        if (cursor.route?.id !== route.id) choices.push(timelineForRoute(batch, route, undefined, cursor.id));
      }
    const bundles = [
      ...new Map([...retained, ...evidence].map((bundle) => [bundle.routeId, bundle])).values(),
    ];
    dialog({ kind, source: cursor, alternatives: choices, bundles, candidate: candidate?.id });
  }
  function save(node: TimelineNode, title: string) {
    if (!intent || intent.source !== cursor) throw Error('当前版本已变化，请重新选择来源。');
    if (useContinuity.getState().handoff?.document.id === node.draft?.document.id && node.draft)
      throw Error('此实验还有暂存修改，请在实验编排中先保存或放弃。');
    const branching = intent.kind === 'fork';
    // The displayed comparison is distinct from the adoption of the source batch.
    const swapped = branching && node.route?.id === candidate?.id && candidate !== base;
    const comparison = base
      ? {
          base: swapped ? candidate.id : base.id,
          candidate: swapped ? base.id : candidate.id,
          mode,
          mix: swapped ? 1 - mix : mix,
        }
      : undefined;
    const source = { ...node, evidence: intent.bundles, comparison };
    const id = branching ? forkResearch(source, title).id : saveSnapshot(source, title);
    cancel();
    dialog(undefined);
    afterPick.current = id;
    choose(id);
    if (branching) {
      showTree(true);
      setPair({ a: comparison?.base, b: comparison?.candidate });
      pick(undefined);
      blend(comparison?.mix ?? 0.5);
    }
    showHistory(true);
    notify((branching ? '已创建独立分支「' : '已保存版本「') + title + '」。原记录保持不变。');
  }

  const solo = !impact || base === candidate;
  const timeline = expanded || !impact || tree;
  const title =
    batch?.input.name ||
    cursor?.draft?.document.name ||
    batch?.input.targetSmiles ||
    batch?.input.smiles ||
    '研究记录';
  const onVisit = (n: TimelineNode) => {
    visit(n);
    if (!n.batch?.result) showHistory(true);
  };
  const afterPick = useRef<string>();
  useEffect(() => {
    if (!afterPick.current || !cursor || cursor.id !== afterPick.current) return;
    afterPick.current = undefined;
    if (focus.current && focus.current.clientWidth < 905)
      (tree ? focus.current.querySelector('.rl-visual') : panel.current)?.scrollIntoView({
        block: 'start',
        behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
      });
  }, [cursor, tree]);
  const mobileJump = () => {
    if (focus.current && focus.current.clientWidth < 945)
      requestAnimationFrame(() =>
        panel.current?.scrollIntoView({
          block: 'start',
          behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
        }),
      );
  };
  const changeMix = (value: number) => {
    if (picked && ((value === 0 && picked.side === 'candidate') || (value === 1 && picked.side === 'base')))
      pick(undefined);
    blend(value);
  };
  const key = JSON.stringify([
    'lens',
    revision,
    cursor?.id,
    bKey,
    base?.id,
    candidate?.id,
    mode,
    timeline,
    tree,
    mix,
    picked?.side,
    picked?.id,
    evidence.map((b) => b.steps.map((s) => s.retrievedAt)),
    cursor?.at,
    impact?.stats,
  ]);
  const suggestions = timeline
    ? ['这个版本来自哪里？', '回到上一个版本', '从这里创建研究分支']
    : ['切换路线会影响哪些实验？', '哪些步骤缺少文献依据？', '从这里创建研究分支'];
  useLayoutEffect(() => {
    const tools: LensTools = {
      key,
      title,
      hint: timeline
        ? '时间轴 · ' + (cursor?.title ?? '无记录')
        : modes[mode] +
          ' · ' +
          (picked && impact
            ? impact[picked.side].nodes.find((n) => n.id === picked.id)?.name
            : solo
              ? '单路线'
              : 'A → B'),
      context:
        '当前为研究版本和路线对照视图。' +
        (sample ? '预览示例。' : batch?.source === 'demo' ? '内置演示。' : '') +
        (impact?.summary ?? '独立实验。') +
        '只提供对比统计。不可声称已保存或执行。',
      suggestions,
      answer: (q) => lensAnswer({ rows, cursor, routes, impact, selected: picked, sample }, q),
      execute: (cmd) => {
        if (useAssistant.getState().lens?.key !== key) throw Error('对照对象已变，请重新提问。');
        switch (cmd.type) {
          case 'study':
            throw Error('请先进入多分支研究。');
          case 'tree':
            showTree(true);
            showHistory(true);
            return '已打开所选节点的分支图。';
          case 'mode':
            inspect(cmd.mode);
            return '已切换到' + modes[cmd.mode];
          case 'compare':
            compare(cmd.base, cmd.candidate);
            return '已切换对照，采用记录保持不变。';
          case 'select':
            select(cmd.pick.side, cmd.pick.id);
            return '已聚焦相关结构与反应。';
          case 'visit': {
            const item = rows.find((n) => n.id === cmd.id);
            if (!item) throw Error('节点已不可用。');
            onVisit(item);
            showHistory(true);
            return '正在回看「' + item.title + '」。';
          }
          case 'timeline':
            showHistory(true);
            return '已打开科研时间轴。';
          case 'fork':
          case 'snapshot':
            if (!cursor?.canFork || busy) throw Error('当前记录暂时无法保存或创建分支。');
            begin(cmd.type);
            return '已打开范围核对，请填写名称并确认。';
          case 'retrieve':
            inspect('evidence');
            void retrieve();
            return '已请求核对文献索引。';
          case 'draft':
            openDraft(cmd.id, cmd.node);
            return '已请求打开关联实验。';
          case 'clear':
            pick(undefined);
            showHistory(false);
            return '已显示全部步骤。';
          case 'back':
            onClose();
            return '已离开对比视图。';
        }
      },
    };
    useAssistant.setState({ lens: tools });
    return () => {
      if (useAssistant.getState().lens === tools) useAssistant.setState({ lens: undefined });
    };
  }, [key, rows, busy, impact]);
  const toggleHistory = () => {
    showTree(false);
    showHistory(!timeline);
    if (!timeline) mobileJump();
    else if (focus.current && focus.current.clientWidth < 945)
      focus.current.querySelector('.rl-visual')?.scrollIntoView({ block: 'start' });
  };
  const timelineProps = {
    rows,
    cursor,
    onVisit,
    expanded: timeline,
    toggle: toggleHistory,
    paused: !!intent,
  };
  const doc = cursor?.draft?.document;
  return (
    <main className="studio-main lens-host" ref={focus} tabIndex={-1} aria-label="科研轨迹与三维对比">
      <div className="lens-studio" data-mode={mode}>
        <header className="rl-header">
          <button
            type="button"
            className="rl-icon"
            onClick={onClose}
            title="返回工作区"
            aria-label="返回工作区"
          >
            <ArrowLeft />
          </button>
          <div className="rl-identity">
            <h1 title={title}>{title}</h1>
            <span>
              {sample
                ? '示例预览'
                : cursor?.branchName
                  ? '分支 · ' + cursor.branchName
                  : batch?.source === 'demo'
                    ? '演示批次'
                    : batch
                      ? '推理批次'
                      : '独立实验'}
              {!sample && bKey ? ' · ' + bKey.slice(0, 8) : ''}
            </span>
          </div>
          {cursor && (
            <button
              aria-label="查看选中节点"
              className="rl-now"
              onClick={() => {
                showTree(false);
                showHistory(true);
              }}
              title={cursor.title}
            >
              <History />
              <span>{cursor.title}</span>
              <time>{stamp(cursor).slice(-8)}</time>
            </button>
          )}
          <div className="rl-actions">
            <button
              type="button"
              className="rl-research"
              aria-label="多分支研究"
              title="为同一目标启动多个研究方向"
              onClick={() => openStudy({ target: batch?.input.targetSmiles ?? batch?.input.smiles })}
            >
              <Orbit />
              <span>多分支研究</span>
            </button>
            <button
              type="button"
              className="rl-ask"
              aria-label="问研究助理"
              onClick={() => useAssistant.getState().ask(suggestions[0])}
            >
              <Sparkles />
              <span>问助理</span>
            </button>
            {sample ? (
              <button
                className="rl-primary"
                disabled={useWorkspace.getState().step === 'loading'}
                onClick={startSample}
              >
                载入演示批次
              </button>
            ) : (
              <>
                <button
                  type="button"
                  aria-label="保存版本"
                  disabled={busy || !cursor.canFork}
                  title={cursor.reason ?? '保存版本'}
                  onClick={() => begin('snapshot')}
                >
                  <BookmarkPlus />
                  <span>保存版本</span>
                </button>
                <button
                  type="button"
                  className="rl-primary"
                  disabled={busy || !cursor.canFork}
                  title={cursor.reason ?? '独立创建，不覆盖原记录'}
                  onClick={() => begin('fork')}
                >
                  <GitFork />
                  新建分支
                </button>
              </>
            )}
          </div>
        </header>
        <div className="rl-grid">
          <section className="rl-visual" aria-label="三维路线对比">
            <div className="rl-bar">
              <div className="rl-modes">
                {(Object.keys(modes) as LensMode[]).map((value) => {
                  const Icon = icons[value];
                  return (
                    <button
                      key={value}
                      disabled={!impact}
                      aria-pressed={mode === value && !timeline}
                      onClick={() => {
                        inspect(value);
                        if (value !== 'overlay') mobileJump();
                      }}
                    >
                      <Icon />
                      {modes[value]}
                    </button>
                  );
                })}
              </div>
              {cursor && (
                <button
                  className="rl-tree-switch"
                  type="button"
                  aria-pressed={tree}
                  onClick={() => {
                    showTree(!tree);
                    showHistory(true);
                  }}
                >
                  <GitFork />
                  分支图
                </button>
              )}
              {impact && (
                <button
                  className="rl-version"
                  type="button"
                  aria-pressed={timeline && !tree}
                  onClick={timelineProps.toggle}
                >
                  <History />
                  时间轴
                </button>
              )}
            </div>
            {tree && cursor ? (
              <div className="rl-choices rl-source-title">
                <span>当前节点</span>
                <strong>{cursor.title}</strong>
                {impact && (
                  <button type="button" onClick={() => inspect('overlay')}>
                    回到三维对比
                    <ChevronRight />
                  </button>
                )}
              </div>
            ) : impact ? (
              <div className="rl-choices">
                <RoutePicker side="base" route={base} routes={routes} onPick={(id) => setSide('base', id)} />
                {!solo && (
                  <>
                    <button
                      className="rl-swap"
                      type="button"
                      aria-label="交换参照与对照路线"
                      title="交换参照与对照路线"
                      onClick={() => compare(candidate.id, base.id)}
                    >
                      <ArrowLeftRight />
                    </button>
                    <RoutePicker
                      side="candidate"
                      exclude={base.id}
                      route={candidate}
                      routes={routes}
                      onPick={(id) => setSide('candidate', id)}
                    />
                  </>
                )}
                {solo && <span className="rl-solo">此批次仅一条候选</span>}
                <button
                  className="rl-jump"
                  type="button"
                  onClick={showRoute}
                  aria-label="在路线探索中查看参照"
                  title="在路线探索中查看参照"
                >
                  <ArrowUpRight />
                </button>
              </div>
            ) : (
              <div className="rl-choices rl-source-title">
                <strong>{cursor?.title}</strong>
                <button type="button" onClick={() => navigate('editor')}>
                  分子设计
                  <ArrowUpRight />
                </button>
              </div>
            )}
            <div className="lens-scene">
              {tree && cursor ? (
                <Lineage rows={rows} cursor={cursor} onVisit={onVisit} />
              ) : impact ? (
                <Overlay
                  base={base}
                  candidate={candidate}
                  routes={routes}
                  mode={mode}
                  selected={picked}
                  onSelect={select}
                  mix={solo ? 0.5 : mix}
                  marks={
                    mode === 'lab' ? impact.labMarks : mode === 'evidence' ? impact.evidenceMarks : blankMarks
                  }
                />
              ) : doc?.nodes.some((n) => n.data.kind === 'operation') ? (
                <LabView
                  key={cursor?.id}
                  nodes={doc.nodes.filter((n) => n.data.kind === 'operation')}
                  edges={doc.edges}
                  route={doc.route}
                />
              ) : (
                <div className="rl-blank">
                  <Orbit size={44} />
                  <h3>{cursor?.title}</h3>
                  <p>{cursor?.summary}</p>
                  {cursor?.reason && <p>{cursor.reason}</p>}
                </div>
              )}
            </div>
            {tree ? (
              <footer className="rl-floor rl-lineage-foot">
                <span>仅连结有明确来源的节点</span>
                <span>虚线 · 当前版本的来源路径</span>
              </footer>
            ) : (
              <footer className="rl-floor">
                <div className="rl-legend" data-mode={mode}>
                  {impact ? (
                    mode === 'overlay' ? (
                      <>
                        <span>A 参照</span>
                        {!solo && (
                          <>
                            <span>共有结构</span>
                            <span>B 对照</span>
                          </>
                        )}
                      </>
                    ) : (
                      <>
                        <span>{mode === 'lab' ? '已关联' : '有依据'}</span>
                        <span>待复核</span>
                        <span>{mode === 'lab' ? '未映射' : '无出处'}</span>
                      </>
                    )
                  ) : (
                    <span>仅回看 · 不改动草稿</span>
                  )}
                </div>
                {!solo && (
                  <div className="rl-mix">
                    <button
                      type="button"
                      aria-pressed={mix === 0}
                      aria-label="仅显示参照 A"
                      onClick={() => changeMix(0)}
                    >
                      A
                    </button>
                    <input
                      type="range"
                      min="0"
                      max="100"
                      value={Math.round(mix * 100)}
                      onChange={(e) => changeMix(Number(e.target.value) / 100)}
                      aria-label="叠合比例"
                      aria-valuetext={'对照 ' + Math.round(mix * 100) + '%'}
                    />
                    <button
                      type="button"
                      aria-pressed={mix === 1}
                      aria-label="仅显示对照 B"
                      onClick={() => changeMix(1)}
                    >
                      B
                    </button>
                    <button type="button" aria-pressed={mix === 0.5} onClick={() => blend(0.5)}>
                      叠合
                    </button>
                  </div>
                )}
              </footer>
            )}
          </section>
          <div ref={panel} className="rl-side">
            {timeline ? (
              <ArchivePanel
                {...timelineProps}
                canClose={!!impact}
                onFork={() => begin('fork')}
                onOpenDraft={openDraft}
                onOpenRoute={showRoute}
              />
            ) : (
              <ImpactPanel
                archived={!!cursor?.archived}
                impact={impact!}
                mode={mode}
                selected={picked}
                onSelect={select}
                onClear={() => pick(undefined)}
                onOpenDraft={cursor?.archived ? undefined : openDraft}
                onRetrieve={batch?.source === 'api' ? () => void retrieve() : undefined}
                retrieving={busy}
              />
            )}
            <button
              type="button"
              className="rl-scroll-back"
              onClick={() => focus.current?.querySelector('.rl-visual')?.scrollIntoView({ block: 'start' })}
            >
              <ArrowLeft size={15} />
              回到{tree ? '分支图' : impact ? '路线图' : '实验'}
            </button>
          </div>
        </div>
        <Timeline {...timelineProps} canClose={!!impact} />
        {(failure || toast) && (
          <div className="rl-toast" role={failure ? 'alert' : 'status'}>
            {failure ? <X /> : <Check />}
            <span>{failure || toast}</span>
            <button
              type="button"
              aria-label="关闭提示"
              onClick={() => {
                fail('');
                notify('');
              }}
            >
              <X />
            </button>
          </div>
        )}
        {intent && <VersionDialog intent={intent} onClose={() => dialog(undefined)} onSave={save} />}
      </div>
    </main>
  );
}
