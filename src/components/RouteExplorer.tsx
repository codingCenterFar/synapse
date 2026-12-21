import { openLens } from '../research-lens/launch';
import { RouteNotice } from '../research-lens/RouteNotice';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Activity, Atom, Check, CheckCircle2, ChevronLeft, ChevronRight, Download,
  Eye, Info, GitCompare, History, Layers3, PencilLine, Search, X, Network, Radar,
} from 'lucide-react';
import type { InferenceOptions, InferenceResult, SynthesisRoute } from '../types';
import { previewOnPage, queryRoutes, type RouteFilter, type RouteSort } from '../routes/graph-utils';
import { makeStressResult, STRESS_NOTICE } from '../routes/stress';
import type { LayoutMeasurement } from '../routes/useGraphLayout';
import { alignCandidates } from '../routes/difference';
import { coverageNote, predictionNote, reviewsRoute, useAssistantPage, usesReference } from '../assistant/bridge';
import {AskHere} from '../assistant/Trigger';
import { predictionSource } from '../assistant/providers';
import SelectField from './ui/SelectField';
import RouteGraph from './RouteGraph';
import { RouteComparison } from './RouteComparison';
import './route-explorer.css';

const PAGE_SIZE = 8;
const routeSortOptions: { value: RouteSort; label: string }[] = [
  { value: 'score', label: '按综合评分' },
  { value: 'steps', label: '按反应步数' },
  { value: 'availability', label: '按原料可得性' },
  { value: 'complexity', label: '按网络复杂度' },
];
const referenceSortOptions = routeSortOptions.map(option => option.value === 'availability'
  ? { ...option, label:'按参考库命中率' } : option);
const filters = [
  { value: 'all', label: '全部' },
  { value: 'short', label: '短路线' },
  { value: 'branched', label: '多分支' },
] as const;

interface BrowserState {
  query: string;
  sort: RouteSort;
  filter: RouteFilter;
  page: number;
  previewId: string | null;
}
type CandidatePage = ReturnType<typeof queryRoutes>;
const browseHistory = new WeakMap<InferenceResult, {browse: BrowserState; compare: string[]; adopted:string|null}>();

export interface RouteExplorerProps {
  result: InferenceResult;
  sourceRoute?: string;
  strategy?: InferenceOptions['strategy'];
  selectedRouteId: string | null;
  onSelect: (id: string) => void;
  handoff: ReactNode;
  onBack: () => void;
  onExplore?: () => void;
  batchId:string;
  createExperiment:()=>Promise<string|null>;
}

function initialBrowse(sort: RouteSort): BrowserState {
  return { query: '', sort, filter: 'all', page: 1, previewId: null };
}

function downloadRoute(route: SynthesisRoute, result: InferenceResult, stress: boolean) {
  const payload = {
    source: stress ? 'render-stress-test' : result.source,
    notice: stress ? STRESS_NOTICE : result.notice,
    ...(!stress && result.source === 'api' && result.model ? { model: result.model } : {}),
    ...(!stress && result.routeProvider ? { routeProvider: result.routeProvider } : {}),
    target: result.input,
    route,
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${stress ? 'render-test' : 'synthesis'}-${route.id.replace(/[^a-zA-Z0-9_-]/g, '_')}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Pagination({ page, pages, label, className, onPage }: {
  page: number;
  pages: number;
  label: '候选路线' | '反应步骤';
  className: string;
  onPage: (page: number) => void;
}) {
  return <nav className={className} aria-label={`${label}分页`}>
    <button type="button" disabled={page <= 1} aria-label={`上一页${label}`} onClick={() => onPage(page - 1)}>
      <ChevronLeft size={16} />
    </button>
    <span>第 {page} / {pages} 页</span>
    <button type="button" disabled={page >= pages} aria-label={`下一页${label}`} onClick={() => onPage(page + 1)}>
      <ChevronRight size={16} />
    </button>
  </nav>;
}

const ReactionSummary = memo(function ReactionSummary({ route }: { route: SynthesisRoute }) {
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false);
  const pageSize = 6;
  const pages = Math.max(1, Math.ceil(route.reactions.length / pageSize));
  const names = useMemo(() => open ? new Map(route.nodes.map((node) => [node.id, node.name])) : null, [open, route.nodes]);
  const pageOffset = (page - 1) * pageSize;
  return <details className="route-reaction-summary" onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary><span><Layers3 size={17} />反应步骤明细<small>{route.reactions.length} 个转化</small></span><ChevronRight size={16} /></summary>
    {open && <div className="route-reaction-summary__content">
      {route.reactions.slice(pageOffset, pageOffset + pageSize).map((reaction, index) => <div className="route-reaction-row" key={reaction.id}>
        <span className="route-reaction-number">{pageOffset + index + 1}</span>
        <div>
          <strong>{reaction.name}</strong>
          <p>{reaction.description}</p>
          <div className="route-reaction-formula">
            {reaction.inputs.map((id) => names?.get(id) ?? id).join(' + ')}
            <span>→</span><b>{names?.get(reaction.output) ?? reaction.output}</b>
          </div>
        </div>
      </div>)}
      {pages > 1 && <Pagination label="反应步骤" className="route-reaction-pagination" page={page} pages={pages} onPage={setPage} />}
    </div>}
  </details>;
});

function StressTools({ sample, measurement, nodes, candidates, onNodes, onCandidates, onClose }: {
  sample: { generationMs: number };
  measurement: LayoutMeasurement | null;
  nodes: string;
  candidates: string;
  onNodes: (value: string) => void;
  onCandidates: (value: string) => void;
  onClose: () => void;
}) {
  return <section className="route-stress-panel" aria-label="复杂度验证">
    <header className="route-stress-panel__heading">
      <span className="route-stress-icon"><Activity size={20} /></span>
      <div>
        <h3>复杂度验证</h3>
        <p>合成图用于验证布局与交互，不代表化学推理。</p>
      </div>
      <button type="button" aria-label="关闭复杂度验证" onClick={onClose}><X size={17} /></button>
    </header>
    <div className="route-stress-controls">
      <SelectField label="每条路线节点数" ariaLabel="压力测试节点数" value={nodes} onChange={onNodes}
        options={[32, 128, 512].map((count) => ({ value: String(count), label: `${count} 个节点` }))} />
      <SelectField label="候选路线数量" ariaLabel="压力测试候选数" value={candidates} onChange={onCandidates}
        options={[12, 60, 120].map((count) => ({ value: String(count), label: `${count} 条候选` }))} />
      <div className="route-stress-measure"><span>样本生成</span><strong>{sample.generationMs.toFixed(1)}<small>ms</small></strong></div>
      <div className="route-stress-measure">
        <span>{measurement?.cached ? '缓存复用 · 原布局' : '布局算法 · 实测'}</span>
        <strong>{measurement?.algorithmMs.toFixed(1) ?? '—'}<small>ms</small></strong>
      </div>
      <div className="route-stress-measure route-stress-measure--engine">
        <span>布局环境</span><strong>{measurement?.engine ?? '等待布局'}</strong>
        <small>{measurement ? `${measurement.nodes} 节点 / ${measurement.edges} 边` : `${nodes} 节点`}</small>
      </div>
    </div>
    <p className="route-stress-footnote">
      {measurement?.cached ? '读取缓存' : '启动、通信与布局'} {measurement ? `${measurement.totalMs.toFixed(1)} ms` : '待测'}，不含绘图。每页挂载最多 8 条候选。
    </p>
  </section>;
}

function CandidateCard({ route, ordinal, preview, adopted, comparing, canCompare, compareFull, demo, onPreview, onCompare }: {
  route: SynthesisRoute;
  ordinal?: number;
  preview: boolean;
  adopted: boolean;
  comparing: boolean;
  canCompare: boolean;
  compareFull: boolean;
  demo: boolean;
  onPreview: () => void;
  onCompare: () => void;
}) {
  return <div className="route-candidate-entry">
    <button type="button" className={`route-candidate-card${preview ? ' is-previewed' : ''}`}
      aria-pressed={preview} aria-label={`预览${route.name}`} aria-description={ordinal ? `本页第 ${ordinal} 条` : undefined}
      title={route.name} onClick={onPreview}>
      <div className="route-candidate-card__top">
        <h3>{ordinal && <small aria-hidden="true" style={{color:'var(--muted)',fontVariantNumeric:'tabular-nums'}}>{ordinal}. </small>}{route.name}</h3>
        {adopted && <span className="route-adopted-label"><Check size={12} />已采用</span>}
        {preview && !adopted && <span className="route-preview-label"><Eye size={12} />预览中</span>}
      </div>
      <div className="route-candidate-card__bottom">
        <span>{route.steps} 步 · {route.nodes.length} 个分子</span>
        <strong title={`综合评分${demo ? ' · 示例' : ''} ${route.score} / 100`}>{route.score}<small> 分</small></strong>
      </div>
    </button>
    {canCompare && <button
      type="button"
      className="route-secondary-button route-compare-pick"
      title={comparing ? '从对比移除' : '加入对比'}
      aria-label={`${comparing ? '从对比移除' : '加入对比'}：${route.name}`}
      aria-pressed={comparing}
      disabled={!comparing && compareFull}
      onClick={onCompare}>
      {comparing ? '已选' : '对比'}
    </button>}
  </div>;
}

function CandidateList({ browse, candidates, total, previewId, adoptedId, comparison, canCompare, demo, reference,
  onBrowse, onClear, onCompare, onOpenComparison, compareTrigger }: {
  browse: BrowserState;
  candidates: CandidatePage;
  total: number;
  previewId?: string;
  adoptedId?: string;
  comparison: SynthesisRoute[];
  canCompare: boolean;
  demo: boolean;
  reference: boolean;
  onBrowse: (patch: Partial<BrowserState>) => void;
  onClear: () => void;
  onCompare: (id: string) => void;
  onOpenComparison: () => void;
  compareTrigger: React.RefObject<HTMLButtonElement>;
}) {
  const filtered = browse.query.trim() !== '' || browse.filter !== 'all';
  return <aside className="route-candidates" aria-label="候选路线浏览">
    <div className="route-candidates__heading">
      <span><strong>候选路线</strong><b>{total}</b></span>
      {canCompare && <button type="button" ref={compareTrigger} className="route-secondary-button"
        disabled={comparison.length !== 2} onClick={onOpenComparison}>比较路线（{comparison.length}/2）</button>}
    </div>
    {canCompare && comparison.length > 0 && <ul className="route-compare-selection" aria-label="已加入对比">
      {comparison.map((route) => <li key={route.id}>
        <span title={route.name}>{route.name}</span>
        <button type="button" aria-label={`比较区移除：${route.name}`} onClick={() => onCompare(route.id)}><X size={14} /></button>
      </li>)}
    </ul>}
    <div className="route-candidate-controls">
      <div className="route-candidate-search">
        <Search size={16} />
        <input aria-label="搜索候选路线" placeholder="搜索路线名称" value={browse.query}
          onChange={(event) => onBrowse({ query: event.target.value, page: 1, previewId: null })} />
        {browse.query && <button type="button" aria-label="清空路线搜索"
          onClick={() => onBrowse({ query: '', page: 1, previewId: null })}><X size={14} /></button>}
      </div>
      <div className="route-candidate-sort">
        <SelectField ariaLabel="候选路线排序" value={browse.sort} options={reference ? referenceSortOptions : routeSortOptions}
          onChange={(sort) => onBrowse({ sort: sort as RouteSort, page: 1, previewId: null })} />
      </div>
    </div>
    <div className="route-candidate-filter-row">
      <div className="route-candidate-filters" role="group" aria-label="筛选候选路线">
        {filters.map(({ value, label }) => <button type="button" key={value}
          aria-pressed={browse.filter === value} className={browse.filter === value ? 'is-active' : ''}
          onClick={() => onBrowse({ filter: value, page: 1, previewId: null })}>{label}</button>)}
      </div>
      {filtered && <span className="route-candidate-results-count" role="status">{candidates.total} 条匹配</span>}
    </div>
    {candidates.items.length > 0 ? <div className="route-candidate-items" aria-label="路线候选列表">
      {candidates.items.map((route, index) => <CandidateCard key={route.id} route={route} ordinal={canCompare ? index + 1 : undefined}
        preview={route.id === previewId} adopted={route.id === adoptedId}
        comparing={comparison.some(({ id }) => id === route.id)} canCompare={canCompare}
        compareFull={comparison.length === 2} demo={demo}
        onPreview={() => onBrowse({ previewId: route.id })} onCompare={() => onCompare(route.id)} />)}
    </div> : <div className="route-no-candidates">
      <strong>{total ? '没有匹配的路线' : '尚无候选路线'}</strong>
      {filtered && <button type="button" onClick={onClear}>清除筛选</button>}
    </div>}
    {(candidates.pages > 1 || filtered) && <Pagination label="候选路线" className="route-candidate-pagination"
      page={candidates.page} pages={candidates.pages} onPage={(page) => onBrowse({ page, previewId: null })} />}
  </aside>;
}

function RoutePreview({ route, result, stress, adopted, onAdopt, onMeasurement, selection, compareTo }: {
  route: SynthesisRoute;
  result: InferenceResult;
  stress: boolean;
  adopted: boolean;
  onAdopt: () => void;
  selection: ReactNode;
  compareTo?: SynthesisRoute;
  onMeasurement?: (measurement: LayoutMeasurement) => void;
}) {
  const alignment = useMemo(()=>compareTo ? alignCandidates(route,compareTo) : undefined,[route,compareTo]);
  const reference = !stress && reviewsRoute(result,route);
  return <>
    <div className="route-preview-summary">
      <div className="route-preview-summary__name" key={route.id}><h3>{route.name}</h3><p>{route.description}</p></div>
      <div className="route-preview-summary__actions">
        {!stress&&<AskHere question="解读当前预览路线" label="问这条路线"/>}
        <button type="button" className="route-secondary-button graph-jump" onClick={event=>{
          const graph=event.currentTarget.closest('.route-preview-workspace')?.querySelector<HTMLElement>('.route-graph-panel');
          graph?.focus({preventScroll:true});
          graph?.scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
        }}><Network size={15}/>查看图谱</button>
        <button type="button" className="route-secondary-button route-export-button"
          title="导出当前路线 JSON" aria-label="导出当前路线 JSON" onClick={() => downloadRoute(route, result, stress)}><Download size={16} /></button>
        <button type="button" className={`route-adopt-button${adopted ? ' is-adopted' : ''}`}
          disabled={stress || adopted} onClick={onAdopt}>
          {adopted ? <CheckCircle2 size={16} /> : <Check size={16} />}
          {stress ? '测试路线不可采用' : adopted ? '已采用此路线' : '采用此路线'}
        </button>
      </div>
    </div>
    {selection}
    <div className="route-preview-metrics" key={"summary-"+route.id}>
      <div><span>反应步骤</span><strong>{route.steps}<small>步</small></strong></div>
      <div><span>分子节点</span><strong>{route.nodes.length}<small>个</small></strong></div>
      <div title={reference ? coverageNote : undefined}>
        <span>{reference ? '参考库命中率' : '原料可得性'}</span>
        <strong>{route.availability}<small>%</small></strong>
      </div>
      <div><span>综合评分</span><strong className="route-score-accent">{route.score}<small>/ 100</small></strong></div>
    </div>
    <RouteGraph route={route} onMeasurement={onMeasurement} stressMode={stress} alignment={alignment}/>
    <ReactionSummary key={route.id} route={route} />
  </>;
}

export function RouteExplorer({ result, strategy = 'balanced', selectedRouteId, sourceRoute, onSelect, handoff, onBack, onExplore, batchId, createExperiment }: RouteExplorerProps) {
  const defaultSort = strategy === 'available' ? 'availability' : strategy === 'shortest' ? 'steps' : 'score';
  const [liveBrowse, setLiveBrowse] = useState(() => {
    const recent = browseHistory.get(result);
    const restoreId = sourceRoute ?? selectedRouteId;
    if (recent && ((!sourceRoute && recent.adopted === selectedRouteId) || recent.browse.previewId === restoreId)) return recent.browse;
    const browse = initialBrowse(recent?.browse.sort ?? defaultSort);
    if (!restoreId) return browse;
    const sorted = queryRoutes(result.routes,{...browse,pageSize:result.routes.length});
    const index = sorted.items.findIndex(r=>r.id===restoreId);
    return {...browse,page:Math.max(1,Math.floor(index/PAGE_SIZE)+1),previewId:restoreId};
  });
  const [stressBrowse, setStressBrowse] = useState(() => initialBrowse('score'));
  const [compareIds, setCompareIds] = useState<string[]>(()=>browseHistory.get(result)?.compare ?? []);
  useEffect(()=>{browseHistory.set(result,{browse:liveBrowse,compare:compareIds,adopted:selectedRouteId});},[result,liveBrowse,compareIds,selectedRouteId]);
  const [compareOpen, setCompareOpen] = useState(false);
  const compareTrigger = useRef<HTMLButtonElement>(null);
  const [stressEnabled, setStressEnabled] = useState(false);
  const [stressNodes, setStressNodes] = useState('128');
  const [stressCandidates, setStressCandidates] = useState('60');
  const [layoutSample, setLayoutSample] = useState<{ key: string; measurement: LayoutMeasurement } | null>(null);
  const stressFixture = useMemo(() => {
    if (!stressEnabled) return null;
    const start = performance.now();
    const data = makeStressResult(Number(stressCandidates), Number(stressNodes));
    return { data, generationMs: performance.now() - start };
  }, [stressEnabled, stressNodes, stressCandidates]);

  const activeResult = stressFixture?.data ?? result;
  const reference = !stressEnabled && usesReference(result);
  const browse = stressEnabled ? stressBrowse : liveBrowse;
  const setBrowse = stressEnabled ? setStressBrowse : setLiveBrowse;
  const adopted = result.routes.find((route) => route.id === selectedRouteId);
  const candidates = useMemo(() => queryRoutes(activeResult.routes, { ...browse, pageSize: PAGE_SIZE }), [activeResult.routes, browse.query, browse.sort, browse.filter, browse.page]);
  const preview = previewOnPage(candidates.items, browse.previewId);
  const ordered=useMemo(()=>queryRoutes(result.routes,{...initialBrowse(liveBrowse.sort),pageSize:Math.max(1,result.routes.length)}).items,[result,liveBrowse.sort]);
  useAssistantPage({
    view:'routes',name:result.input.name||'目标分子',batch:batchId,result,preview:preview??undefined,selected:selectedRouteId,
    listing:{...candidates,query:browse.query,filter:browse.filter,sort:browse.sort},
    stress:stressEnabled,ordered,comparison:compareIds,adopt:onSelect,create:createExperiment,explore:onExplore,
    previewRoute:id=>{
      if (candidates.items.some(route => route.id === id)) {
        setLiveBrowse({...liveBrowse,previewId:id});
        return;
      }
      // An explicit whole-batch query can select another page. Keep the active
      // search whenever it still contains the requested route.
      const filtered=queryRoutes(result.routes,{...liveBrowse,page:1,pageSize:result.routes.length});
      const match=filtered.items.findIndex(r=>r.id===id);
      if (match>=0) {
        setLiveBrowse({...liveBrowse,page:Math.floor(match/PAGE_SIZE)+1,previewId:id});
        return;
      }
      const index=ordered.findIndex(r=>r.id===id);
      if(index<0)throw new Error('这条候选已经不可用。');
      setLiveBrowse({...initialBrowse(liveBrowse.sort),page:Math.floor(index/PAGE_SIZE)+1,previewId:id});
    },
    compare:ids=>{setCompareIds(ids);setCompareOpen(true);},
  });
  const adoptedVisible = candidates.items.some(({ id }) => id === adopted?.id);
  const comparison = compareIds.flatMap((id) => result.routes.find((route) => route.id === id) ?? []);
  const sampleKey = `${activeResult.id}:${preview?.id}`;
  const captureMeasurement = useCallback((measurement: LayoutMeasurement) => {
    setLayoutSample({ key: sampleKey, measurement });
  }, [sampleKey]);
  const updateBrowse = (patch: Partial<BrowserState>) => setBrowse((current) => ({ ...current, ...patch }));
  const clearBrowse = () => updateBrowse({ query: '', filter: 'all', page: 1, previewId: null });
  const toggleCompare = (id: string) => setCompareIds((selected) => {
    if (selected.includes(id)) return selected.filter((item) => item !== id);
    return selected.length === 2 ? selected : [...selected, id];
  });
  function locateAdopted() {
    if (!adopted) return;
    const unfiltered = queryRoutes(result.routes, { ...initialBrowse(liveBrowse.sort), pageSize: result.routes.length });
    const index = unfiltered.items.findIndex(({ id }) => id === adopted.id);
    setLiveBrowse({ ...initialBrowse(liveBrowse.sort), page: Math.floor(index / PAGE_SIZE) + 1, previewId: adopted.id });
  }

  const showHandoffHere = !!preview && !stressEnabled;
  const selection = (
    <div className="route-selection-footer" aria-live="polite">
      <div>
        <span className={`route-selection-status${adopted ? ' is-adopted' : ''}`}>{adopted ? <Check size={18}/> : <Eye size={18}/>}</span>
        <p>
          <strong>{adopted ? `已采用：${adopted.name}` : '预览路线后，点击「采用此路线」'}</strong>
          {stressEnabled && <span>退出复杂度验证后可继续实验编排。</span>}
          {adopted && !stressEnabled && !adoptedVisible && <span>当前页未显示这条已采用路线。</span>}
        </p>
      </div>
      {adopted && !stressEnabled && !adoptedVisible && <button type="button" className="route-secondary-button"
        onClick={locateAdopted}><Eye size={16} />定位已采用路线</button>}
      {adopted && !stressEnabled && handoff}
    </div>
  );

  function openComparison() {
    const [first,second]=comparison;
    const base=second ? first : (adopted ?? first ?? preview);
    const candidate=second ?? (base?.id!==preview?.id ? preview : first?.id!==base?.id ? first : undefined);
    openLens({batchId,baseId:base?.id,candidateId:candidate?.id});
  }
  return <div className="route-explorer">
    <div className="route-explorer-intro">
      <h2>{stressEnabled ? '路线图渲染测试' : `${result.input.name || '目标分子'} · 合成路线`}</h2>
      <div className="route-explorer-intro__actions">
        {!stressEnabled && preview && <button className="route-secondary-button lens-entry" type="button" onClick={openComparison}><GitCompare size={16}/>三维路线对比</button>}
        {!stressEnabled && <button className="route-secondary-button" type="button" onClick={()=>openLens({batchId,timeline:true,baseId:adopted?.id??preview?.id})}><History size={16}/>科研时间轴</button>}
        {!stressEnabled && onExplore && <button className="route-secondary-button launch-scenario" type="button" onClick={onExplore}><Radar size={16}/>推演本批次</button>}
        <button type="button" className="route-secondary-button" aria-pressed={stressEnabled}
          onClick={() => { setStressEnabled(!stressEnabled); setCompareOpen(false); }}>
          <Activity size={16} />{stressEnabled ? '退出复杂度验证' : '复杂度验证'}
        </button>
        <button type="button" className="route-secondary-button" onClick={onBack}><PencilLine size={16} />返回编辑</button>
      </div>
    </div>
    {stressFixture ? <StressTools sample={stressFixture} measurement={layoutSample?.key === sampleKey ? layoutSample.measurement : null}
      nodes={stressNodes} candidates={stressCandidates}
      onNodes={(value) => { setStressNodes(value); setStressBrowse(initialBrowse('score')); }}
      onCandidates={(value) => { setStressCandidates(value); setStressBrowse(initialBrowse('score')); }}
      onClose={() => setStressEnabled(false)} /> : <div className="route-source-note">
      <Info size={15} /><span>{result.source === 'demo'
        ? '演示推理 · 路线、评分与原料可得性均为示例。'
        : <>
          {predictionSource(result.routeProvider,result.model)} · {result.model ? result.model.stock+' · ' : ''}
          {predictionNote}{reference ? coverageNote : '可得性为接口指标，实际库存未知。'}
          {reference && preview?.model && ' 当前命中 '+preview.model.matched+' / '+preview.model.total+'。'+
            (preview.model.solved?'':'未命中的起始结构仍待展开或核查来源。')}
        </>}</span>
    </div>}
    {compareOpen && comparison[0] && comparison[1] && <RouteComparison onSpatial={()=>{setCompareOpen(false);openComparison()}} routes={[comparison[0], comparison[1]]} source={result.source} model={result.model} routeProvider={result.routeProvider}
      onClose={() => {
        setCompareOpen(false);
        requestAnimationFrame(() => compareTrigger.current?.focus());
      }} />}
    {!stressEnabled && preview && adopted && preview.id!==adopted.id && <RouteNotice batchId={batchId} base={adopted} candidate={preview}/>}
    <div className="route-explorer-workspace">
      <CandidateList browse={browse} candidates={candidates} total={activeResult.routes.length} previewId={preview?.id}
        adoptedId={stressEnabled ? undefined : adopted?.id} comparison={stressEnabled ? [] : comparison}
        canCompare={!stressEnabled && result.routes.length > 1} demo={activeResult.source === 'demo'} reference={reference}
        onBrowse={updateBrowse} onClear={clearBrowse} onCompare={toggleCompare} compareTrigger={compareTrigger}
        onOpenComparison={() => setCompareOpen(true)} />
      <main className="route-preview-workspace" aria-label="路线预览">
        {preview ? <RoutePreview route={preview} result={activeResult} stress={stressEnabled} adopted={!stressEnabled && preview.id === adopted?.id}
          compareTo={!stressEnabled && comparison.length===2 && comparison.includes(preview) ? comparison.find(r=>r!==preview) : undefined}
          selection={showHandoffHere ? selection : null}
          onAdopt={() => onSelect(preview.id)} onMeasurement={stressEnabled ? captureMeasurement : undefined} /> : <div className="route-preview-empty">
          <Atom size={26} />
          <h3>{activeResult.routes.length ? '当前筛选无可预览路线' : '尚无候选路线'}</h3>
          {activeResult.routes.length === 0 && <button type="button" className="route-adopt-button" onClick={onBack}>返回编辑</button>}
        </div>}
      </main>
    </div>
    {!showHandoffHere && selection}
  </div>;
}
export default RouteExplorer;
