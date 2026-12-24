import { lazy, Suspense, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bookmark,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Compass,
  Database,
  Download,
  Eye,
  FlaskConical,
  GitBranch,
  GitFork,
  History,
  Layers3,
  LoaderCircle,
  Lock,
  PackageCheck,
  Pin,
  Radar,
  RotateCcw,
  ScanLine,
  Search,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Undo2,
  Wrench,
  X,
} from 'lucide-react';
import { useWorkspace } from '../store/useWorkspace';
import { useWorkflow } from '../workflow/store';
import type { WorkflowRouteLink } from '../workflow/types';
import type { SynthesisRoute } from '../types';
import { Modal } from '../components/ui/Modal';
import { SelectField } from '../components/ui/SelectField';
import {
  activeProcessFilterCount,
  blankRules,
  condition,
  objectives,
  pin,
  relief,
  routeProfileKey,
  scopes,
  setProcessFilter,
  solve,
  type Atlas,
  type Candidate,
  type Mode,
  type Objective,
  type PortfolioChemistryIntel,
  type ProcessFilterFlags,
  type Rules,
  type Target,
} from './engine';
import {
  chooseTargets,
  examples,
  getTargets,
  prepareAtlas,
  sourceNames,
  type Session,
} from './sources';
import {
  createSnapshot,
  exportReport,
  fetchPersistedSnapshots,
  listSnapshots,
  persistScenarioSnapshot,
  validateSession,
  type Snapshot,
} from './records';
import { buildInstantPortfolioIntel, fetchPortfolioChemistryIntel } from './portfolio-intel';
import { DependencyMap } from './DependencyMap';
import { RecordsPanel, SavePanel, ScanPanel, TargetsPanel } from './Panels';
import { DecisionAuditPanel } from './DecisionAuditPanel';
import './scenarios.css';
import { useAssistantPage } from '../assistant/bridge';
import { AskHere } from '../assistant/Trigger';

const RouteGraph = lazy(() => import('../components/RouteGraph'));
const RouteWorkbench = lazy(() => import('./workbench/RouteWorkbench'));

type Preview = (target: Target, routeId: string) => void;
interface StudioProps {
  session: MutableRefObject<Session | undefined>;
  onPreview: Preview;
  onAdoptToWorkflow?: (routeLink: WorkflowRouteLink) => Promise<string | null> | string | null;
}

interface PortfolioToWorkbenchSync {
  preferredRoutes?: Record<string, string>;
  blacklist?: { smiles: string; label: string }[];
  activeTargetId?: string;
  nonce: number;
}

const fresh = () => ({ ids: examples.map((t) => t.id) });
const count = (n: number) => n.toLocaleString('zh-CN');

const PROCESS_FILTER_META: {
  flag: keyof ProcessFilterFlags;
  label: string;
  title: string;
}[] = [
  {
    flag: 'excludeHardBottlenecks',
    label: '排除放大硬瓶颈',
    title: '基于 RDKit 反应机理识别，过滤含 CO 剧毒高压气体、强放热硝化、>400℃ 脱氢等公斤级硬瓶颈的候选路线',
  },
  {
    flag: 'requireReferenceStock',
    label: '仅限 PaRoutes 标准库',
    title: '要求路线的所有起始原料均命中本地 PaRoutes v2（20,342 种）商品化砌块库',
  },
  {
    flag: 'requirePatentPrecedent',
    label: '需 USPTO 专利支撑',
    title: '要求路线每一步转化均在本地 537,714 条 USPTO 专利反应库中存在近邻先例',
  },
];

export default function ScenarioStudio({ session, onPreview, onAdoptToWorkflow }: StudioProps) {
  const history = useWorkspace((s) => s.history);
  const baseLibrary = useMemo(() => getTargets(history), [history]);
  const [workbenchRoutesByTarget, setWorkbenchRoutesByTarget] = useState<
    Record<string, SynthesisRoute[]>
  >({});

  // Merge any closed branches published from RouteWorkbench back into the candidate pool
  const library = useMemo(() => {
    const keys = Object.keys(workbenchRoutesByTarget);
    if (!keys.length) return baseLibrary;
    return baseLibrary.map((target) => {
      const injected = workbenchRoutesByTarget[target.id];
      if (!injected?.length) return target;
      const existingIds = new Set(target.routes.map((r) => r.id));
      const merged = [
        ...target.routes.map((r) => injected.find((x) => x.id === r.id) ?? r),
        ...injected.filter((x) => !existingIds.has(x.id)),
      ];
      return { ...target, routes: merged };
    });
  }, [baseLibrary, workbenchRoutesByTarget]);

  const [source, setSource] = useState<Session>(() => session.current ?? fresh());
  const [loaded, setLoaded] = useState<{ source: Session; atlas: Atlas; rules: Rules }>();
  const [error, setError] = useState('');
  const [panel, setPanel] = useState<'targets' | 'records'>();
  const [studioMode, setStudioMode] = useState<'portfolio' | 'workbench'>('portfolio');
  const [portfolioSync, setPortfolioSync] = useState<PortfolioToWorkbenchSync>({ nonce: 0 });
  const [focusTargetRequest, setFocusTargetRequest] = useState<{
    targetId: string;
    nonce: number;
  } | null>(null);

  const [records, setRecords] = useState<{
    items: Snapshot[];
    warning: string;
    storage: 'sqlite' | 'local';
  }>(() => ({ ...listSnapshots(), storage: 'local' }));

  const refresh = () => {
    void fetchPersistedSnapshots().then((res) => setRecords(res));
  };

  const [message, setMessage] = useState('');

  useEffect(() => {
    refresh();
    const onStorage = (e: StorageEvent) => {
      if (!e.key || e.key.startsWith('synapse.scenarios.')) refresh();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(''), 4400);
    return () => clearTimeout(timer);
  }, [message]);

  useEffect(() => {
    const abort = new AbortController();
    setError('');
    (async () => {
      try {
        const atlas = await prepareAtlas(chooseTargets(library, source.ids), abort.signal, {
          allowMixedOrigins: true,
        });
        if (!atlas || abort.signal.aborted) return;
        const activeSession =
          session.current && JSON.stringify(session.current.ids) === JSON.stringify(source.ids)
            ? session.current
            : source;
        let rules: Rules;
        try {
          rules = validateSession(atlas, activeSession);
        } catch {
          rules = validateSession(atlas, source);
        }
        setLoaded({ source, atlas, rules });
        if ('fingerprint' in source) setMessage('已恢复推演条件与评审备注。');
      } catch (e) {
        if (!abort.signal.aborted) setError(e instanceof Error ? e.message : '未能识别结构。');
      }
    })();
    return () => abort.abort();
  }, [source, library, session]);

  function changeSource(next: Session) {
    setPanel(undefined);
    setLoaded(undefined);
    setSource(next);
  }

  function handleOpenInWorkbench(payload: {
    preferredRoutes: Record<string, string>;
    blacklist: { smiles: string; label: string }[];
    activeTargetId?: string;
    toast?: string;
  }) {
    setPortfolioSync((prev) => ({
      preferredRoutes: payload.preferredRoutes,
      blacklist: payload.blacklist,
      activeTargetId: payload.activeTargetId,
      nonce: prev.nonce + 1,
    }));
    setStudioMode('workbench');
    setMessage(payload.toast ?? '已将组合推演胜出方案与排除黑名单同步至路线沙盘。');
  }

  function handlePublishBranchToPortfolio(targetId: string, route: SynthesisRoute) {
    setWorkbenchRoutesByTarget((prev) => {
      const existing = prev[targetId] ?? [];
      const nextList = [...existing.filter((r) => r.id !== route.id), route];
      return { ...prev, [targetId]: nextList };
    });
    setFocusTargetRequest((prev) => ({ targetId, nonce: (prev?.nonce ?? 0) + 1 }));
    setStudioMode('portfolio');
    setMessage(`已将沙盘新分支「${route.name}」回注至组合推演，并立即参与全盘重算。`);
  }

  const ready = loaded && loaded.source === source;
  const sourceSummaryLabel = useMemo(() => {
    if (!ready) return '选择目标';
    const origins = [...new Set(loaded.atlas.groups.map((g) => g.target.origin))];
    const originText = origins.length === 1 ? sourceNames[origins[0]] : '跨来源混选';
    return `${originText} · ${source.ids.length} 个目标`;
  }, [ready, loaded, source.ids.length]);

  return (
    <div className="scenario">
      <header className="sim-top">
        <div className="sim-title">
          <i>
            <Radar size={24} />
          </i>
          <div>
            <h1>研究推演</h1>
            <p>
              多目标供应组合优化与路线沙盘双向闭环 · 接入 PaRoutes 20,342 砌块库、RDKit 放大筛查与
              USPTO 53.7 万专利先例。
            </p>
          </div>
        </div>
        <div className="sim-tools">
          <div className="sim-segment wb-mode-switch" role="tablist" aria-label="研究推演视角">
            <button
              type="button"
              role="tab"
              aria-selected={studioMode === 'portfolio'}
              aria-pressed={studioMode === 'portfolio'}
              onClick={() => setStudioMode('portfolio')}
            >
              组合推演
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={studioMode === 'workbench'}
              aria-pressed={studioMode === 'workbench'}
              onClick={() => setStudioMode('workbench')}
            >
              <GitBranch size={14} />
              路线沙盘
            </button>
          </div>
          <button className="sim-btn" onClick={() => setPanel('targets')} aria-label="选择研究目标">
            <Layers3 size={16} />
            {sourceSummaryLabel}
            <ChevronDown size={14} />
          </button>
          <button
            className="sim-btn"
            onClick={() => {
              refresh();
              setPanel('records');
            }}
          >
            <History size={16} />
            推演记录{records.items.length > 0 && <b>{records.items.length}</b>}
          </button>
        </div>
      </header>
      {error ? (
        <div className="sim-empty" role="alert">
          <p>{error}</p>
          <button className="sim-btn" onClick={() => changeSource(fresh())}>
            打开内置演示
          </button>
        </div>
      ) : ready ? (
        studioMode === 'workbench' ? (
          <Suspense
            fallback={
              <div className="sim-empty" role="status">
                <LoaderCircle size={23} className="spin" />
                正在加载路线沙盘…
              </div>
            }
          >
            <RouteWorkbench
              key={JSON.stringify(source.ids)}
              targets={loaded.atlas.groups.map((g) => g.target)}
              preferredRoutes={portfolioSync.preferredRoutes}
              initialBlacklist={portfolioSync.blacklist}
              initialActiveTargetId={portfolioSync.activeTargetId}
              portfolioSyncNonce={portfolioSync.nonce}
              onPreviewTarget={onPreview}
              onAdoptToWorkflow={onAdoptToWorkflow}
              onPublishBranchToPortfolio={handlePublishBranchToPortfolio}
            />
          </Suspense>
        ) : (
          <Desk
            key={JSON.stringify([source.ids, (source as Snapshot).id])}
            source={source}
            atlas={loaded.atlas}
            initial={loaded.rules}
            session={session}
            focusTargetRequest={focusTargetRequest}
            storageMode={records.storage}
            onPreview={onPreview}
            onAdoptToWorkflow={onAdoptToWorkflow}
            onOpenInWorkbench={handleOpenInWorkbench}
            onNotify={setMessage}
            onSaved={(storage) => {
              refresh();
              setMessage(
                storage === 'sqlite'
                  ? '已保存到 SQLite 服务端与本机，可在推演记录中跨会话恢复。'
                  : '已保存到本机，可在推演记录中恢复。',
              );
            }}
          />
        )
      ) : (
        <div className="sim-empty" role="status">
          <LoaderCircle size={23} className="spin" />
          正在按结构归并分子…
        </div>
      )}
      {panel === 'targets' && (
        <TargetsPanel
          library={library}
          initial={source.ids}
          onClose={() => setPanel(undefined)}
          onApply={(ids) => {
            if (!error && JSON.stringify(ids) === JSON.stringify(source.ids)) setPanel(undefined);
            else changeSource({ ids });
          }}
        />
      )}
      {panel === 'records' && (
        <RecordsPanel
          warning={records.warning}
          entries={records.items}
          library={library}
          refresh={refresh}
          onClose={() => setPanel(undefined)}
          onOpen={(r) => changeSource({ ...r })}
        />
      )}
      {message && (
        <div role="status" className="sim-toast">
          {message}
        </div>
      )}
    </div>
  );
}

function Desk({
  atlas,
  initial,
  source,
  session,
  focusTargetRequest,
  storageMode,
  onPreview,
  onAdoptToWorkflow,
  onOpenInWorkbench,
  onNotify,
  onSaved,
}: StudioProps & {
  atlas: Atlas;
  initial: Rules;
  source: Session;
  focusTargetRequest: { targetId: string; nonce: number } | null;
  storageMode: 'sqlite' | 'local';
  onOpenInWorkbench: (payload: {
    preferredRoutes: Record<string, string>;
    blacklist: { smiles: string; label: string }[];
    activeTargetId?: string;
    toast?: string;
  }) => void;
  onNotify: (msg: string) => void;
  onSaved: (storage: 'sqlite' | 'local') => void;
}) {
  const [rules, setRules] = useState(initial);
  const [previous, setPrevious] = useState<Rules[]>([]);
  const [focusKey, setFocus] = useState(source.focus ?? atlas.substances[0]?.key);
  const [targetKey, setTarget] = useState(source.target ?? atlas.groups[0].target.id);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(24);
  const [panel, setPanel] = useState<'save' | 'scan' | 'questions' | 'double'>();
  const [record, setRecord] = useState({ title: source.title ?? '', note: source.note ?? '' });
  const [detail, setDetail] = useState<{ candidate: Candidate; target: Target }>();
  const drafts = useWorkflow((s) => s.drafts);

  // Real Chemistry Intelligence: instant <1ms baseline + async RDKit/PaRoutes/USPTO hydration
  const instantIntel = useMemo(() => buildInstantPortfolioIntel(atlas), [atlas]);
  const [fetchedIntel, setFetchedIntel] = useState<{
    atlas: Atlas;
    data: PortfolioChemistryIntel;
  } | null>(null);

  useEffect(() => {
    const abort = new AbortController();
    fetchPortfolioChemistryIntel(atlas, abort.signal)
      .then((data) => {
        if (!abort.signal.aborted) setFetchedIntel({ atlas, data });
      })
      .catch(() => {
        /* keep instant fallback */
      });
    return () => abort.abort();
  }, [atlas]);

  useEffect(() => {
    if (focusTargetRequest && atlas.groups.some((g) => g.target.id === focusTargetRequest.targetId)) {
      setTarget(focusTargetRequest.targetId);
    }
  }, [focusTargetRequest, atlas.groups]);

  const intel = fetchedIntel?.atlas === atlas ? fetchedIntel.data : instantIntel;

  const focus = atlas.substances.find((s) => s.key === focusKey) ?? atlas.substances[0];
  const mode = rules.conditions.find((c) => c.key === focus?.key)?.mode;
  const pfCount = activeProcessFilterCount(rules.processFilters);
  const activeCount =
    rules.conditions.length + rules.pins.length + Number(rules.limit !== null) + pfCount;

  const base = useMemo(() => solve(atlas, blankRules(), intel), [atlas, intel]);
  const result = useMemo(
    () =>
      activeCount
        ? solve(atlas, rules, intel)
        : { ...base, plan: base.choices?.[rules.objective] ?? null },
    [atlas, rules, activeCount, base, intel],
  );

  const current = result.groups.find((g) => g.target.id === targetKey) ?? result.groups[0];
  const recommendation = result.plan?.routes.find((c) => c.target === current.target.id);
  const suggestion = useMemo(() => relief(current, rules), [current, rules]);
  const marked = rules.pins.find((p) => p.target === current.target.id);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return atlas.substances.filter(
      (s) => !q || [s.name, s.smiles, ...s.aliases].some((text) => text.toLowerCase().includes(q)),
    );
  }, [atlas, query]);

  const draftLinks = useMemo(() => {
    const index = new Map<string, string[]>();
    for (const d of drafts) {
      const ref = d.document.route;
      if (!ref?.provenance) continue;
      const key = JSON.stringify([
        'batch:' + ref.provenance.batchId,
        ref.provenance.resultId,
        ref.routeId,
      ]);
      const names = index.get(key) ?? [];
      names.push(d.document.name || '未命名实验');
      index.set(key, names);
    }
    return index;
  }, [drafts]);

  const experiments = (t: Target, r: string) =>
    draftLinks.get(JSON.stringify([t.id, t.resultId, r])) ?? [];
  const affected = result.groups.flatMap((g) =>
    g.verdicts.flatMap((v) =>
      v.conflicts.length ? experiments(g.target, v.candidate.route.id) : [],
    ),
  );

  const reportRef = useRef<HTMLElement>(null);
  const mapRef = useRef<HTMLDivElement>(null);
  const reasonsRef = useRef<HTMLElement>(null);

  const state = useMemo(
    () => ({ ids: source.ids, rules, focus: focus?.key, target: current.target.id, ...record }),
    [source.ids, rules, focus, current.target.id, record],
  );

  useEffect(() => {
    session.current = state;
  }, [session, state]);

  function jump(el: HTMLElement | null) {
    if (!el || !matchMedia('(max-width:1040px)').matches) return;
    el.scrollIntoView({
      block: 'nearest',
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
  }

  function update(next: Rules) {
    if (JSON.stringify(next) === JSON.stringify(rules)) return;
    setPrevious((stack) => [...stack.slice(-29), rules]);
    setRules(next);
  }

  useAssistantPage({
    view: 'strategy',
    name: focus?.name ?? current.target.name,
    atlas,
    rules,
    result,
    focus: focus?.key,
    target: current.target.id,
    scan: () => setPanel('scan'),
    apply: (next, key) => {
      if (key) setFocus(key);
      update(next);
      const missing = solve(atlas, next, intel).groups.find((g) => !g.passing.length);
      if (missing) setTarget(missing.target.id);
    },
  });

  function tryRule(key: string, next: Mode | null) {
    const after = condition(rules, key, next);
    if (next === 'buy' || next === 'exclude') {
      const group = result.groups.find(
        (g) =>
          g.passing.length &&
          g.passing.every((c) => (next === 'buy' ? c.starting.has(key) : c.uses.has(key))),
      );
      if (group) setTarget(group.target.id);
    }
    update(after);
  }

  function save(title: string, text: string) {
    try {
      const snap = createSnapshot(atlas, state, rules, base, result, title, text);
      void persistScenarioSnapshot(snap).then((storage) => onSaved(storage));
      setRecord({ title, note: text });
      setPanel(undefined);
      return '';
    } catch {
      return '浏览器存储不足或不可用，请关闭后直接导出评审。';
    }
  }

  function sendToWorkbench(overrideTargetId?: string, overrideRouteId?: string, customToast?: string) {
    const preferredRoutes: Record<string, string> = {};
    for (const g of result.groups) {
      const chosen =
        (overrideTargetId === g.target.id && overrideRouteId) ||
        result.plan?.routes.find((r) => r.target === g.target.id)?.route.id ||
        g.passing[0]?.route.id ||
        g.options[0]?.route.id;
      if (chosen) preferredRoutes[g.target.id] = chosen;
    }
    const blacklist = rules.conditions
      .filter((c) => c.mode === 'exclude')
      .map((c) => atlas.substances.find((s) => s.key === c.key))
      .filter((s): s is NonNullable<typeof s> => Boolean(s))
      .map((s) => ({ smiles: s.smiles, label: s.name }));

    onOpenInWorkbench({
      preferredRoutes,
      blacklist,
      activeTargetId: overrideTargetId ?? current.target.id,
      toast:
        customToast ??
        (blacklist.length
          ? `已将 ${Object.keys(preferredRoutes).length} 套胜出路线与 ${blacklist.length} 条全程排除黑名单同步至路线沙盘。`
          : `已将 ${Object.keys(preferredRoutes).length} 套胜出路线同步至路线沙盘。`),
    });
  }

  async function adoptCandidateToWorkflow(target: Target, candidate: Candidate) {
    if (!onAdoptToWorkflow) return;
    const prof = intel.routeProfiles[routeProfileKey(target.id, candidate.route.id)];
    const routeLink: WorkflowRouteLink = {
      routeId: candidate.route.id,
      routeName: candidate.route.name,
      target: { name: target.name, smiles: target.smiles },
      reactions: candidate.route.reactions.map(({ id, name }) => ({ id, name })),
      scenarioBranch: {
        workspaceId: `portfolio-${source.ids.join('-')}`,
        branchId: candidate.route.id,
        branchName: `${candidate.route.name}（组合推演）`,
        targetScale: 'kg',
        totalSteps: candidate.route.steps,
        lls: candidate.route.steps,
        manualSteps: [],
        scaleAlerts: (prof?.riskDetails ?? []).map((title) => ({
          title,
          detail: '来自组合推演 RDKit 反应机理与 USPTO 先例真实筛查',
          severity: prof && prof.hardBottlenecks > 0 ? 'error' : 'warn',
        })),
        acceptedCritiques: [],
      },
    };
    const err = await onAdoptToWorkflow(routeLink);
    if (err) onNotify(err);
  }

  const blocked = result.groups.filter((g) => !g.passing.length);
  const objectivePreference = result.choices;
  const delta =
    result.plan && base.choices ? result.plan.steps - base.choices[rules.objective].steps : 0;

  const limitOptions = useMemo(
    () => [
      { value: '', label: '不限步数' },
      ...Array.from({ length: atlas.maxSteps }, (_, i) => ({
        value: String(i + 1),
        label: `${i + 1} 步`,
      })),
    ],
    [atlas.maxSteps],
  );

  const targetOptions = useMemo(
    () => atlas.groups.map((g) => ({ value: g.target.id, label: g.target.name })),
    [atlas.groups],
  );

  function formatObjectiveMetric(id: Objective, p: NonNullable<typeof result.plan>) {
    switch (id) {
      case 'steps':
        return `${p.steps} 步`;
      case 'variety':
        return `${p.distinct} SKU`;
      case 'consolidate':
        return `共用 ${p.sharedPairs}`;
      case 'independent':
        return `耦合 ${p.sharedPairs}`;
      case 'cmc':
        return p.hardBottlenecks === 0 ? '0 瓶颈' : `${p.hardBottlenecks} 瓶颈`;
      case 'supply':
        return intel.stockCatalogSize > 0
          ? `${p.stockCoverage.toFixed(0)}% 库`
          : `${p.availability.toFixed(1)}%`;
    }
  }

  const engineBadgeText =
    intel.engine === 'rdkit+uspto'
      ? `RDKit · PaRoutes ${intel.stockCatalogSize.toLocaleString()} · USPTO 53.7万`
      : intel.engine === 'rdkit'
        ? `RDKit · PaRoutes ${intel.stockCatalogSize.toLocaleString()}`
        : intel.ready
          ? '离线机理规则'
          : '正在拉取 RDKit/USPTO…';

  return (
    <>
      <div className="sim-totals" aria-live="polite">
        <div>
          <span>目标覆盖</span>
          <strong className={blocked.length ? 'sim-bad' : 'sim-good'}>
            {result.covered}
            <small> / {atlas.groups.length}</small>
          </strong>
        </div>
        <div>
          <span>匹配路线</span>
          <strong>
            {result.remaining}
            <small> / {atlas.total}</small>
          </strong>
        </div>
        <div>
          <button
            className="sim-shortcut"
            aria-label="查看多目标组合"
            onClick={() => {
              reportRef.current?.focus({ preventScroll: true });
              reportRef.current?.scrollIntoView({
                block: 'start',
                behavior: matchMedia('(prefers-reduced-motion: reduce)').matches
                  ? 'instant'
                  : 'smooth',
              });
            }}
          >
            完整组合
            <ChevronDown size={13} />
          </button>
          <strong key={result.combinations}>
            {count(result.combinations)}
            <small> 种</small>
          </strong>
        </div>
        <div>
          <span>组合总步数 · 瓶颈</span>
          <strong>
            {result.plan ? `${result.plan.steps} 步` : '—'}
            {delta !== 0 && (
              <small title="与相同偏好、无限制的方案相比">
                {delta > 0 ? ` +${delta}` : ` ${delta}`}
              </small>
            )}
            {result.plan && (
              <small
                className={
                  result.plan.hardBottlenecks > 0 ? 'sim-kpi-risk hot' : 'sim-kpi-risk ok'
                }
              >
                {result.plan.hardBottlenecks > 0
                  ? `${result.plan.hardBottlenecks} 硬瓶颈`
                  : '0 硬瓶颈'}
              </small>
            )}
          </strong>
        </div>
        <div className="sim-save">
          <AskHere label="问推演" question="解释当前推演" />
          <button
            className="sim-btn"
            onClick={() =>
              exportReport(
                createSnapshot(atlas, state, rules, base, result, record.title, record.note),
              )
            }
          >
            <Download size={15} />
            导出评审
          </button>
          <button className="sim-btn" onClick={() => setPanel('save')}>
            <Bookmark size={15} />
            保存推演
          </button>
          <button
            className="sim-btn primary"
            onClick={() => sendToWorkbench()}
            title="将当前多目标胜出路线与全程排除前体同步到路线沙盘进行深度改造"
          >
            <GitBranch size={15} />
            全套进沙盘
          </button>
        </div>
      </div>

      {/* Above-the-fold Strategy & Real-Chemistry CMC Filter Ribbon */}
      <section className="sim-strategy-ribbon" aria-label="多目标优选策略与真实化学硬约束">
        <div className="sim-ribbon-objectives">
          <div className="sim-ribbon-label">
            <Sparkles size={13} />
            <span>优选目标</span>
          </div>
          <div className="sim-pareto-pills" role="group" aria-label="组合优化目标">
            {(Object.keys(objectives) as Objective[]).map((id) => {
              const p = objectivePreference?.[id];
              return (
                <button
                  key={id}
                  type="button"
                  className="sim-pareto-pill"
                  aria-pressed={rules.objective === id}
                  onClick={() => update({ ...rules, objective: id })}
                  title={
                    p
                      ? `${objectives[id]}：${p.steps} 步 · ${p.distinct} 种原料 · 共用 ${p.sharedPairs} · ${p.hardBottlenecks} 硬瓶颈 · 专利覆盖 ${p.patentCoverage}%`
                      : objectives[id]
                  }
                >
                  <span>{objectives[id]}</span>
                  {p && <b>{formatObjectiveMetric(id, p)}</b>}
                </button>
              );
            })}
          </div>
        </div>

        <div className="sim-ribbon-cmc">
          <div className="sim-ribbon-label">
            <ShieldCheck size={13} />
            <span>CMC 硬约束</span>
          </div>
          <div className="sim-cmc-filters" role="group" aria-label="真实化学工艺过滤">
            {PROCESS_FILTER_META.map(({ flag, label, title }) => {
              const active = Boolean(rules.processFilters?.[flag]);
              const disabled =
                (flag === 'requireReferenceStock' && intel.stockCatalogSize === 0) ||
                (flag === 'requirePatentPrecedent' && intel.engine !== 'rdkit+uspto');
              return (
                <button
                  key={flag}
                  type="button"
                  className="sim-cmc-chip"
                  aria-pressed={active}
                  disabled={disabled}
                  title={title}
                  onClick={() => update(setProcessFilter(rules, flag, !active))}
                >
                  {active ? <CheckCircle2 size={12} /> : <AlertTriangle size={12} />}
                  {label}
                </button>
              );
            })}
          </div>
          <span
            className={`sim-engine-badge ${intel.ready ? 'ready' : 'loading'}`}
            title={
              storageMode === 'sqlite'
                ? '真实化学核验引擎在线 · 推演快照已启用 SQLite 持久化'
                : '真实化学核验引擎状态'
            }
          >
            {intel.ready ? <Database size={11} /> : <LoaderCircle size={11} className="spin" />}
            {engineBadgeText}
          </span>
        </div>
      </section>

      <div className="sim-deck">
        <aside className="sim-pane sim-molecules">
          <div className="sim-pane-head">
            <h2>前体分子</h2>
            <span>{atlas.substances.length} 种结构</span>
          </div>
          <button
            className="sim-scanner"
            onClick={() => setPanel('scan')}
            disabled={!atlas.substances.length}
          >
            <ScanLine size={18} />
            单点依赖扫描
            <ChevronRight size={15} />
          </button>
          <div className="sim-audit-triggers">
            <button
              type="button"
              className="sim-audit-trigger"
              onClick={() => setPanel('questions')}
              disabled={!atlas.substances.length}
            >
              <Compass size={14} />
              下一条查证
            </button>
            <button
              type="button"
              className="sim-audit-trigger"
              onClick={() => setPanel('double')}
              disabled={atlas.substances.length < 2}
            >
              <GitFork size={14} />
              双重中断测试
            </button>
          </div>
          <label className="sim-query">
            <Search size={15} />
            <input
              value={query}
              aria-label="查找前体"
              placeholder="名称或 SMILES"
              onChange={(e) => {
                setQuery(e.target.value);
                setLimit(24);
              }}
            />
            {query && (
              <button aria-label="清空查找" onClick={() => setQuery('')}>
                <X size={14} />
              </button>
            )}
          </label>
          <div className="sim-list">
            {list.slice(0, limit).map((s) => {
              const status = rules.conditions.find((c) => c.key === s.key);
              const inStock =
                intel.stockCatalogSize > 0 ? intel.stockVerifiedKeys.has(s.key) : null;
              return (
                <button
                  key={s.key}
                  className="sim-substance"
                  aria-pressed={focus?.key === s.key}
                  title={
                    s.name +
                    ' · ' +
                    s.smiles +
                    (inStock === false
                      ? ' · 未命中 PaRoutes 20,342 砌块库'
                      : inStock === true
                        ? ' · PaRoutes 20,342 标准库命中'
                        : '')
                  }
                  onClick={() => {
                    setFocus(s.key);
                    jump(mapRef.current);
                  }}
                >
                  <span>
                    <strong>{s.name}</strong>
                    <small>
                      {s.uses} 条路线 · {s.targets} 个目标
                      {inStock === false ? ' · 非标' : ''}
                    </small>
                  </span>
                  {status ? (
                    <em data-scope={status.mode}>{scopes[status.mode]}</em>
                  ) : s.targets > 1 ? (
                    <span className="sim-share">共用</span>
                  ) : inStock === false ? (
                    <span className="sim-stock-pill miss">非标</span>
                  ) : (
                    <ChevronRight size={14} />
                  )}
                </button>
              );
            })}
            {!list.length && <div className="sim-empty">没有匹配的前体</div>}
            {limit < list.length && (
              <button className="sim-btn" onClick={() => setLimit(limit + 24)}>
                更多分子
              </button>
            )}
          </div>
        </aside>

        <div className="sim-pane sim-network" ref={mapRef}>
          <DependencyMap
            atlas={atlas}
            focus={focus}
            current={mode}
            result={result}
            rules={rules}
            intel={intel}
            target={current.target.id}
            setFocus={setFocus}
            setTarget={(id) => {
              setTarget(id);
              jump(reasonsRef.current);
            }}
            setMode={(m) => focus && tryRule(focus.key, m)}
          />
        </div>

        <aside className="sim-pane sim-reasons" ref={reasonsRef}>
          <div className="sim-pane-head">
            <h2>
              <SlidersHorizontal size={16} />
              推演条件
            </h2>
            <div>
              <button
                className="sim-reset"
                disabled={!previous.length}
                onClick={() => {
                  setRules(previous.at(-1)!);
                  setPrevious(previous.slice(0, -1));
                }}
              >
                <Undo2 size={14} />
                撤销
              </button>
              <button
                className="sim-reset"
                disabled={!activeCount && rules.objective === 'steps'}
                onClick={() => update(blankRules())}
              >
                <RotateCcw size={14} />
                重置
              </button>
            </div>
          </div>

          <div className="sim-limit">
            <span>每条路线最多</span>
            <SelectField
              ariaLabel="每条路线最多"
              value={rules.limit === null ? '' : String(rules.limit)}
              onChange={(val) => update({ ...rules, limit: val ? Number(val) : null })}
              options={limitOptions}
            />
          </div>

          <div className="sim-conditions">
            {!activeCount && (
              <span className="sim-hint">当前保留全部候选，可在上方或图中添加策略。</span>
            )}
            {PROCESS_FILTER_META.filter(({ flag }) => rules.processFilters?.[flag]).map(
              ({ flag, label }) => (
                <button
                  key={flag}
                  data-scope="cmc"
                  onClick={() => update(setProcessFilter(rules, flag, false))}
                >
                  <ShieldCheck size={12} />
                  {label}
                  <X size={13} />
                </button>
              ),
            )}
            {rules.conditions.map((c) => (
              <button
                key={c.key}
                data-scope={c.mode}
                onClick={() => update(condition(rules, c.key, null))}
              >
                {c.mode === 'stock' && <PackageCheck size={12} />}
                {atlas.substances.find((s) => s.key === c.key)?.name} · {scopes[c.mode]}
                <X size={13} />
              </button>
            ))}
            {rules.pins.map((p) => (
              <button key={p.target} onClick={() => update(pin(rules, p.target, null))}>
                <Lock size={12} />
                {atlas.groups.find((g) => g.target.id === p.target)?.target.name}
                <X size={13} />
              </button>
            ))}
          </div>

          <div className="sim-rule-title">
            <span>候选明细</span>
            <SelectField
              ariaLabel="切换查看目标"
              value={current.target.id}
              onChange={(val) => setTarget(val)}
              options={targetOptions}
            />
          </div>

          <div className="sim-reasons-list" key={current.target.id}>
            {suggestion && (
              <div className="sim-relief">
                <strong>
                  <ShieldAlert size={15} />
                  该目标没有匹配路线
                </strong>
                <p>
                  试算恢复「{suggestion.candidate.route.name}」需调整 {suggestion.actions.length} 项
                </p>
                <ul>
                  {suggestion.actions.map((a, i) => (
                    <li key={i}>{a}</li>
                  ))}
                </ul>
                <div className="sim-relief-actions">
                  <button className="sim-btn" onClick={() => update(suggestion.next)}>
                    试算这组调整
                    <ArrowRight size={14} />
                  </button>
                  <button
                    className="sim-btn primary"
                    onClick={() =>
                      sendToWorkbench(
                        current.target.id,
                        suggestion.candidate.route.id,
                        `已带入受阻目标「${current.target.name}」与排除黑名单，请在路线沙盘中重构 Plan-B 并回注。`,
                      )
                    }
                  >
                    <Wrench size={13} />
                    去沙盘重构新路线
                  </button>
                </div>
              </div>
            )}
            {!current.verdicts.length && (
              <p className="sim-empty">该批次没有返回路线，放宽本地条件无法新增候选。</p>
            )}
            {[...current.verdicts]
              .sort((a, b) => a.conflicts.length - b.conflicts.length)
              .map(({ candidate, conflicts }) => {
                const r = candidate.route;
                const linked = experiments(current.target, r.id);
                const locked = marked?.route === r.id;
                const prof = intel.routeProfiles[routeProfileKey(current.target.id, r.id)];
                const isSandboxInjected = r.id.startsWith('wb-');

                return (
                  <article
                    key={r.id}
                    className={
                      'sim-candidate ' +
                      (conflicts.length ? 'out' : recommendation === candidate ? 'best' : '')
                    }
                  >
                    <div>
                      <strong>
                        {r.name}
                        {isSandboxInjected && <em className="sim-wb-tag">沙盘回注</em>}
                      </strong>
                      <span>{r.steps} 步</span>
                    </div>
                    <p>
                      {conflicts.length
                        ? '排除 · ' + conflicts.map((c) => c.text).join('，')
                        : recommendation === candidate
                          ? '组合选中'
                          : '条件匹配'}
                    </p>
                    {prof && (
                      <div className="sim-cand-intel">
                        {prof.hardBottlenecks > 0 ? (
                          <span className="sim-intel-tag hot" title={prof.riskDetails.join('；')}>
                            <AlertTriangle size={10} />
                            {prof.riskTags[0] ?? `${prof.hardBottlenecks} 硬瓶颈`}
                          </span>
                        ) : prof.warnings > 0 ? (
                          <span className="sim-intel-tag warn" title={prof.riskDetails.join('；')}>
                            {prof.riskTags[0] ?? `${prof.warnings} 预警`}
                          </span>
                        ) : (
                          <span className="sim-intel-tag ok">0 放大硬瓶颈</span>
                        )}
                        {intel.stockCatalogSize > 0 && (
                          <span
                            className={`sim-intel-tag ${
                              prof.unverifiedStartingKeys.length === 0 ? 'ok' : 'warn'
                            }`}
                            title="起始原料命中本地 PaRoutes v2 (20,342) 商品化标准库比例"
                          >
                            库 {prof.stockHits}/{prof.stockTotal}
                          </span>
                        )}
                        {intel.engine === 'rdkit+uspto' && (
                          <span
                            className={`sim-intel-tag ${prof.patentCoverage === 100 ? 'ok' : 'neutral'}`}
                            title={
                              prof.topPatentIds.length
                                ? `USPTO 专利近邻：${prof.topPatentIds.join(', ')}`
                                : 'USPTO 537,714 条专利覆盖率'
                            }
                          >
                            专利 {prof.patentCoverage}%
                          </span>
                        )}
                      </div>
                    )}
                    {current.target.adopted === r.id && <small>原批次已采用</small>}
                    {!!linked.length && (
                      <small title={linked.join('、')}>关联实验 {linked.length} 份</small>
                    )}
                    <footer>
                      <button
                        aria-label={'查看路线图 ' + r.name}
                        onClick={() => setDetail({ candidate, target: current.target })}
                      >
                        <Eye size={13} />
                        路线图
                      </button>
                      <button
                        aria-label={'在路线沙盘精修 ' + r.name}
                        onClick={() =>
                          sendToWorkbench(
                            current.target.id,
                            r.id,
                            `已将「${current.target.name} · ${r.name}」载入路线沙盘。`,
                          )
                        }
                      >
                        <GitBranch size={13} />
                        进沙盘
                      </button>
                      <button
                        aria-label={(locked ? '解除锁定 ' : '锁定 ') + r.name}
                        aria-pressed={locked}
                        onClick={() => update(pin(rules, current.target.id, locked ? null : r.id))}
                      >
                        {locked ? <Lock size={13} /> : <Pin size={13} />}
                        {locked ? '已锁定' : '锁定'}
                      </button>
                      {onAdoptToWorkflow && !conflicts.length && (
                        <button
                          aria-label={'编排实验 ' + r.name}
                          onClick={() => void adoptCandidateToWorkflow(current.target, candidate)}
                        >
                          <FlaskConical size={13} />
                          编排
                        </button>
                      )}
                    </footer>
                  </article>
                );
              })}
          </div>
        </aside>
      </div>

      <section className="sim-pane sim-portfolio" ref={reportRef} tabIndex={-1}>
        <div className="sim-pane-head">
          <h2>多目标组合 Pareto 决策矩阵</h2>
          <span>
            {result.plan
              ? result.exact
                ? '已遍历全部 ' + count(result.combinations) + ' 种合法组合'
                : '近似搜索 · 不保证全局最优'
              : '需要每个目标至少有一条匹配路线'}
          </span>
        </div>
        {record.title && (
          <div className="sim-record-title">
            <Bookmark size={14} />
            <b>{record.title}</b>
            {record.note && <span>{record.note}</span>}
          </div>
        )}
        {affected.length > 0 && (
          <p className="sim-affected">
            本次排除的路线关联 {affected.length} 份实验草稿，均保持原状。{affected.slice(0, 3).join('、')}
          </p>
        )}
        {objectivePreference ? (
          <div className="sim-objectives">
            {(Object.keys(objectives) as Objective[]).map((id) => {
              const p = objectivePreference[id];
              return (
                <button
                  key={id}
                  aria-pressed={rules.objective === id}
                  onClick={() => update({ ...rules, objective: id })}
                >
                  <span>{objectives[id]}</span>
                  <strong>{formatObjectiveMetric(id, p)}</strong>
                  <small>
                    {p.steps} 步 · {p.distinct} SKU · 共用 {p.sharedPairs} ·{' '}
                    {p.hardBottlenecks} 硬瓶颈
                    {intel.engine === 'rdkit+uspto' ? ` · 专利 ${p.patentCoverage.toFixed(0)}%` : ''}
                    {p.stockedHits > 0 ? ` · 命中备货 ${p.stockedHits}` : ''}
                  </small>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="sim-blocked">
            <ShieldAlert size={18} />
            以下目标没有匹配候选
            {blocked.map((g) => (
              <button
                key={g.target.id}
                onClick={() => {
                  setTarget(g.target.id);
                  reasonsRef.current?.scrollIntoView({ block: 'nearest' });
                }}
              >
                {g.target.name}
                <ChevronRight size={13} />
              </button>
            ))}
          </div>
        )}
        {result.plan && (
          <div className="sim-plan-rows">
            {result.plan.routes.map((candidate, i) => {
              const t = result.groups[i].target;
              const former = base.choices?.[rules.objective].routes[i];
              const prof = intel.routeProfiles[routeProfileKey(t.id, candidate.route.id)];
              return (
                <div className="sim-plan-row" key={t.id}>
                  <button
                    className="sim-plan-row-main"
                    onClick={() => setDetail({ target: t, candidate })}
                  >
                    <b>{t.name}</b>
                    <span>
                      {former && former.route.id !== candidate.route.id && (
                        <del>{former.route.name}</del>
                      )}
                      {candidate.route.name}
                    </span>
                    <span className="sim-plan-metrics">
                      <em>{candidate.route.steps} 步</em>
                      {prof && prof.hardBottlenecks > 0 ? (
                        <em className="hot">{prof.riskTags[0] ?? `${prof.hardBottlenecks} 瓶颈`}</em>
                      ) : prof && intel.engine === 'rdkit+uspto' ? (
                        <em className="ok">专利 {prof.patentCoverage}%</em>
                      ) : null}
                    </span>
                  </button>
                  <div className="sim-plan-row-actions">
                    <button
                      type="button"
                      className="sim-mini-btn"
                      onClick={() =>
                        sendToWorkbench(
                          t.id,
                          candidate.route.id,
                          `已将胜出路线「${t.name} · ${candidate.route.name}」送入路线沙盘。`,
                        )
                      }
                    >
                      <GitBranch size={12} />
                      进沙盘
                    </button>
                    {onAdoptToWorkflow && (
                      <button
                        type="button"
                        className="sim-mini-btn primary"
                        onClick={() => void adoptCandidateToWorkflow(t, candidate)}
                      >
                        <FlaskConical size={12} />
                        编排实验
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
        <p className="sim-hint">
          每个目标选一条路线。原料按规范化化学结构去重；「集约共用」最大化跨目标共用起始砌块，「分散依赖」降低供应链耦合，「工艺稳健」基于本机
          RDKit 反应机理、PaRoutes v2（20,342 种）商品砌块库及 USPTO 53.7 万专利先例综合择优。
          {atlas.groups.some((g) => g.target.origin !== 'api') && ' 包含演示数据。'}
        </p>
      </section>

      {panel === 'save' && (
        <SavePanel
          initial={
            record.title ||
            (focus?.name ?? '研究') +
              ' · ' +
              (mode ? scopes[mode] : objectives[rules.objective])
          }
          note={record.note}
          onSave={save}
          onClose={() => setPanel(undefined)}
        />
      )}
      {panel === 'scan' && (
        <ScanPanel
          atlas={atlas}
          result={result}
          onClose={() => setPanel(undefined)}
          onChoose={(key, mode) => {
            setFocus(key);
            setQuery('');
            tryRule(key, mode);
            setPanel(undefined);
            requestAnimationFrame(() => jump(mapRef.current));
          }}
        />
      )}
      {(panel === 'questions' || panel === 'double') && (
        <DecisionAuditPanel
          key={panel}
          atlas={atlas}
          rules={rules}
          result={result}
          intel={intel}
          initialTab={panel}
          onClose={() => setPanel(undefined)}
          onApplyRules={(nextRules, key, targetId) => {
            if (key) setFocus(key);
            if (targetId) setTarget(targetId);
            setQuery('');
            update(nextRules);
            setPanel(undefined);
            requestAnimationFrame(() => jump(mapRef.current));
          }}
          onInspectRoute={(target, candidate) => {
            setPanel(undefined);
            setDetail({ target, candidate });
          }}
        />
      )}
      {detail && (
        <Modal
          open
          title={detail.target.name + ' · ' + detail.candidate.route.name}
          onClose={() => setDetail(undefined)}
          className="scenario-dialog sim-graph-modal"
        >
          <p className="sim-hint">
            {sourceNames[detail.target.origin]} · {detail.candidate.route.steps} 步 ·{' '}
            {detail.candidate.route.nodes.length} 个节点
          </p>
          <Suspense fallback={<LoaderCircle size={20} className="spin" />}>
            <RouteGraph route={detail.candidate.route} />
          </Suspense>
          <div className="sim-graph-bottom">
            <p>
              {detail.target.origin === 'examples'
                ? '会在推理历史中新增一条内置演示记录。'
                : '将打开原推理批次。'}
              也可直接送入路线沙盘进行结构手术或直接编排实验。
            </p>
            <div className="sim-actions">
              <button
                className="sim-btn"
                onClick={() => {
                  const target = detail.target;
                  const routeId = detail.candidate.route.id;
                  setDetail(undefined);
                  sendToWorkbench(target.id, routeId);
                }}
              >
                <GitBranch size={15} />
                进入路线沙盘
              </button>
              <button
                className="sim-btn primary"
                onClick={() => onPreview(detail.target, detail.candidate.route.id)}
              >
                {detail.target.origin === 'examples' ? '存入历史并预览' : '打开原批次并预览'}
                <ArrowRight size={15} />
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
