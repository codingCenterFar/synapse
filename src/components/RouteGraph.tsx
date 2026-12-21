import { createContext, lazy, memo, Suspense, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import {
  Background, BackgroundVariant, BaseEdge, getSmoothStepPath, Handle, MarkerType, MiniMap, Position, ReactFlow,
  ReactFlowProvider, useNodesState, useReactFlow, useStore,
  type Edge, type EdgeProps, type Node, type NodeProps, type OnMove, type OnNodesChange,
} from '@xyflow/react';
import {
  Atom, Box, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, CircleHelp, Expand, Focus, Layers3,
  LayoutGrid, LoaderCircle, Map, Maximize2, Minus, MoveHorizontal, MoveVertical,
  Plus, Pause, Play, RotateCcw, Search, UnfoldVertical, X,
} from 'lucide-react';
import type { ReactionStep, SynthesisEdge, SynthesisNode, SynthesisRoute } from '../types';
import { InspectMolecule } from '../spatial/InspectMolecule';
import { useRouteSelection } from '../assistant/bridge';
import { getRouteNode, hasUpstreamNodes, projectRouteGraph, searchNodes, type FocusMode } from '../routes/graph-utils';
import { useGraphLayout, type LayoutMeasurement } from '../routes/useGraphLayout';
import type { GraphDensity, LayoutDirection } from '../routes/layout';
import type { RouteAlignment } from '../routes/difference';
import { MoleculeView } from './MoleculeView';
import '@xyflow/react/dist/style.css';
import './route-graph.css';
import './route-spatial.css';

const Thumbnail = lazy(()=>import('../spatial/Thumbnail'));
const SpatialNodes = createContext(false);
const duration = (ms:number) => matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : ms;
// A manual camera is independent of the adoption decision. Remember its
// centre in graph coordinates so a sidebar on return cannot shift the focus.
const routeCamera = new WeakMap<SynthesisRoute, { x:number; y:number; zoom:number; aligned:boolean }>();
const graphState = new WeakMap<SynthesisRoute, {
  query: string; use3d:boolean; direction: LayoutDirection; density: GraphDensity; selected: string | null; showMap: boolean;
  focus: {mode:FocusMode;id:string|null}; collapsed:Set<string>; step:number;
}>();

type MoleculeNodeData = SynthesisNode & {
  density: GraphDensity;
  direction: LayoutDirection;
  collapsedCount: number;
  isCollapsed: boolean;
} & Record<string, unknown>;
type MoleculeFlowNode = Node<MoleculeNodeData, 'molecule'>;

const kindLabels = { target: '目标分子', intermediate: '中间体', starting: '起始原料' };
const nodeColor: Record<SynthesisNode['kind'], string> = { target: '#7776ea', intermediate: '#9277cf', starting: '#56a99a' };
const minZoom = 0.005;
const maxZoom = 1.8;
const emptyEdges: SynthesisEdge[] = [];
const cachedFlowEdges = new WeakMap<SynthesisEdge[], { plain?: Edge[]; labeled?: Edge[] }>();

const StructurePreview = memo(function StructurePreview({ smiles }: { smiles: string }) {
  const spatial = useContext(SpatialNodes);
  const visible = useStore((state) => state.transform[2] >= 0.52);
  if (spatial) return <Suspense fallback={<MoleculeView smiles={smiles} width={174} height={100}/>}>
    <Thumbnail smiles={smiles}/>
  </Suspense>;
  return visible ? <MoleculeView smiles={smiles} width={174} height={100} /> :
    <div className="route-molecule__semantic-placeholder"><Atom size={31} /><span>放大查看结构</span></div>;
});

const MoleculeNode = memo(function MoleculeNode({ data, selected }: NodeProps<MoleculeFlowNode>) {
  const compact = data.density === 'compact';
  const vertical = data.direction === 'TB';
  const className = [
    'route-molecule', `route-molecule--${data.kind}`,
    compact && 'route-molecule--compact', selected && 'is-selected',
  ].filter(Boolean).join(' ');
  return <div className={className}>
    <Handle type="target" position={vertical ? Position.Top : Position.Left} isConnectable={false} />
    {compact ? <>
      <span className="route-molecule__compact-icon"><Atom size={20} /></span>
      <div className="route-molecule__compact-text">
        <span>{kindLabels[data.kind]}</span><strong title={data.name}>{data.name}</strong>
      </div>
    </> : <>
      <div className="route-molecule__topline"><span>{kindLabels[data.kind]}</span>{data.kind === 'target' && <Focus size={14} />}</div>
      <StructurePreview smiles={data.smiles} />
      <strong className="route-molecule__name" title={data.name}>{data.name}</strong>
    </>}
    {data.isCollapsed && <span className="route-molecule__collapsed">
      <Layers3 size={11} />{data.collapsedCount ? `+${data.collapsedCount}` : '已折叠'}
    </span>}
    <Handle type="source" position={vertical ? Position.Bottom : Position.Right} isConnectable={false} />
  </div>;
});
const nodeTypes = { molecule: MoleculeNode };
function TraceEdge(props:EdgeProps){
  const [path,x,y] = getSmoothStepPath(props);
  const {id,markerEnd,label,labelStyle,labelBgStyle,labelBgPadding,labelBgBorderRadius}=props;
  return <>
    <BaseEdge {...{id,path,markerEnd,label,labelStyle,labelBgStyle,labelBgPadding,labelBgBorderRadius}} labelX={x} labelY={y}/>
    <g className="route-tracer" aria-hidden="true" pointerEvents="none">
      {[0,1,2].map(i=><circle key={i} r={4-i} fill="currentColor"
        style={{offsetPath:'path("'+path+'")',animationDelay:i*.055+'s',fillOpacity:1-i*.26}}/>)}
    </g>
  </>;
}
const edgeTypes={trace:TraceEdge};
const minimapNodeColor = (node: Node) => nodeColor[node.data.kind as keyof typeof nodeColor] ?? '#8290a8';

function flowEdges(edges: SynthesisEdge[], labeled: boolean) {
  let cached = cachedFlowEdges.get(edges);
  if (!cached) {
    cached = {};
    cachedFlowEdges.set(edges, cached);
  }
  return cached[labeled ? 'labeled' : 'plain'] ??= edges.map(({ id, source, target, label }) => ({
    id, source, target, type: 'smoothstep',
    label: labeled ? label : undefined,
    className: 'route-flow-edge',
    markerEnd: { type: MarkerType.ArrowClosed, color: '#838fa8', width: 14, height: 14 },
    labelBgPadding: [7, 4], labelBgBorderRadius: 4, selectable: false, focusable: false,
  }));
}

const Diagram = memo(function Diagram({ nodes, edges, density, showMap, reaction, onNodesChange, onSelect, onDeselect, onMoveStart }: {
  nodes: MoleculeFlowNode[];
  edges: SynthesisEdge[];
  density: GraphDensity;
  showMap: boolean;
  reaction?: ReactionStep;
  onNodesChange: OnNodesChange<MoleculeFlowNode>;
  onSelect: (id: string) => void;
  onDeselect: () => void;
  onMoveStart: OnMove;
}) {
  const showLabels = useStore((state) => density === 'structure' && state.transform[2] > 0.55);
  const selectNode = useCallback((_event: React.MouseEvent, node: MoleculeFlowNode) => onSelect(node.id), [onSelect]);
  const activeNodes = useMemo(()=> {
    if (!reaction) return nodes;
    const ids = new Set([...reaction.inputs,reaction.output]);
    return nodes.map(node=>({...node,className:ids.has(node.id)?'step-participant':'step-muted'}));
  },[nodes,reaction]);
  const activeEdges = useMemo(()=>{
    const all = flowEdges(edges,showLabels);
    if (!reaction) return all;
    const inputs = new Set(reaction.inputs);
    return all.map(edge=>{
      const active=inputs.has(edge.source)&&edge.target===reaction.output;
      return {...edge,type:active && all.length<=60?'trace':edge.type,className:edge.className+(active?' step-edge':' step-muted')};
    });
  },[edges,showLabels,reaction]);
  return <ReactFlow<MoleculeFlowNode>
    nodes={activeNodes} edges={activeEdges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} onNodesChange={onNodesChange}
    onNodeClick={selectNode} onPaneClick={onDeselect} onMoveStart={onMoveStart}
    nodesDraggable={false} nodesConnectable={false} edgesReconnectable={false}
    deleteKeyCode={null} minZoom={minZoom} maxZoom={maxZoom}
    attributionPosition="bottom-right" onlyRenderVisibleElements selectionOnDrag={false} elevateNodesOnSelect>
    <Background color="#8899b1" gap={22} size={1} variant={BackgroundVariant.Dots} />
    {showMap && <MiniMap className="route-minimap" position="bottom-right" pannable zoomable nodeBorderRadius={5}
      nodeStrokeWidth={2} nodeColor={minimapNodeColor} maskColor="rgba(123,139,168,.2)" ariaLabel="路线图导航缩略图" />}
  </ReactFlow>;
});

function ViewControls({ onFit, onManual }: { onFit: () => void; onManual: () => void }) {
  const { zoomIn, zoomOut } = useReactFlow();
  const zoomPercent = useStore((state) => Math.max(1, Math.round(state.transform[2] * 100)));
  return <div className="route-view-controls" aria-label="路线图视图控制">
    <button type="button" title="缩小" aria-label="缩小路线图"
      onClick={() => { onManual(); void zoomOut({ duration: duration(150) }); }}><Minus size={17} /></button>
    <span className="route-view-controls__zoom">{zoomPercent}%</span>
    <button type="button" title="放大" aria-label="放大路线图"
      onClick={() => { onManual(); void zoomIn({ duration: duration(150) }); }}><Plus size={17} /></button>
    <span className="route-view-controls__divider" />
    <button type="button" title="展示完整路线图" aria-label="展示完整路线图" onClick={onFit}><Expand size={17} /></button>
  </div>;
}

interface ToolbarProps {
  route: SynthesisRoute;
  query: string;
  searchOpen: boolean;
  density: GraphDensity;
  direction: LayoutDirection;
  showMap: boolean;
  expanded: boolean;
  onQuery: (value: string) => void;
  onSearchOpen: (value: boolean) => void;
  onLocate: (id: string) => void;
  onDensity: (density: GraphDensity) => void;
  onDirection: () => void;
  onMap: () => void;
  onExpanded: () => void;
}

function Toolbar({
  route, query, searchOpen, density, direction, showMap, expanded,
  onQuery, onSearchOpen, onLocate, onDensity, onDirection, onMap, onExpanded,
}: ToolbarProps) {
  const showResults = searchOpen && query.trim() !== '';
  const results = showResults ? searchNodes(route.nodes, query, 12) : [];
  const directionLabel = direction === 'LR' ? '切换为纵向布局' : '切换为横向布局';
  const expandLabel = expanded ? '退出展开视图' : '展开路线图';
  return <div className="route-graph-toolbar">
    <div className="route-node-search">
      <Search size={16} />
      <input value={query} aria-label="搜索路线中的分子节点" placeholder="搜索分子名称、编号或 SMILES"
        onFocus={() => onSearchOpen(true)} onChange={(event) => { onQuery(event.target.value); onSearchOpen(true); }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') onSearchOpen(false);
          if (event.key === 'Enter' && results[0]) {
            event.preventDefault();
            onLocate(results[0].id);
          }
        }} />
      {query && <button type="button" aria-label="清空节点搜索" onClick={() => onQuery('')}><X size={14} /></button>}
      {showResults && <div className="route-node-search__results" aria-label="节点搜索结果">
        {results.length ? <>
          {results.map((node) => <button type="button" key={node.id} onClick={() => onLocate(node.id)}>
            <Atom size={16} />
            <span><strong>{node.name}</strong><small>{kindLabels[node.kind]} · {node.id}</small></span>
            <Focus size={15} />
          </button>)}
          <p role="status">显示前 {results.length} 个匹配</p>
        </> : <p role="status">没有匹配的节点，试试名称或 SMILES。</p>}
      </div>}
    </div>
    <div className="route-graph-toolbar__views">
      <div className="route-density-control" role="group" aria-label="路线显示模式">
        <button type="button" className={density === 'structure' ? 'is-active' : ''} aria-pressed={density === 'structure'}
          onClick={() => onDensity('structure')}><Atom size={15} />结构</button>
        <button type="button" className={density === 'compact' ? 'is-active' : ''} aria-pressed={density === 'compact'}
          onClick={() => onDensity('compact')}><LayoutGrid size={15} />概览</button>
      </div>
      <button type="button" className="route-orientation-control" title={directionLabel} aria-label={directionLabel} onClick={onDirection}>
        {direction === 'LR' ? <MoveHorizontal size={16} /> : <MoveVertical size={16} />}
        <span>{direction === 'LR' ? '横向' : '纵向'}</span>
      </button>
      <button type="button" className="route-graph-expand" title="导航小地图" aria-pressed={showMap}
        aria-label={showMap ? '隐藏导航小地图' : '显示导航小地图'} onClick={onMap}><Map size={17} /></button>
      <button type="button" className="route-graph-expand" title={expandLabel} aria-label={expandLabel} onClick={onExpanded}>
        {expanded ? <X size={18} /> : <Maximize2 size={17} />}
      </button>
    </div>
  </div>;
}

function NodeInspector({ node, hasUpstream, collapsed, onFocus, onCollapse, onClose }: {
  node: SynthesisNode;
  hasUpstream: boolean;
  collapsed: boolean;
  onFocus: (mode: FocusMode) => void;
  onCollapse: () => void;
  onClose: () => void;
}) {
  return <div className="route-node-inspector has-selection">
    <div className="route-node-inspector__title"><Atom size={17} /><strong title={node.name}>{node.name}</strong><span>{kindLabels[node.kind]}</span></div>
    <div className="route-node-actions">
      <button type="button" onClick={() => onFocus('upstream')}><ChevronUp size={15} />上游</button>
      <button type="button" onClick={() => onFocus('downstream')}><ChevronDown size={15} />下游</button>
      <button type="button" disabled={!hasUpstream} onClick={onCollapse}>
        <UnfoldVertical size={15} />{collapsed ? '展开上游' : '折叠上游'}
      </button>
      <button type="button" aria-label="取消分子选择" onClick={onClose}><X size={15} /></button>
    </div>
    <code>{node.smiles}</code>
  </div>;
}

function GraphFooter({ measurements, edges, error }: { measurements: LayoutMeasurement | null; edges: number; error: boolean }) {
  const elapsed = measurements?.cached ? '读取缓存' : '含线程启动和通信';
  const title = measurements
    ? `${measurements.engine}；${measurements.nodes}节点/${measurements.edges}边；布局算法 ${measurements.algorithmMs.toFixed(1)}ms；${elapsed} ${measurements.totalMs.toFixed(1)}ms，不含绘图`
    : '尚未完成布局';
  return <div className="route-graph-footer">
    <div className="route-graph-legend" aria-label={`图例 · ${edges} 条连接`}>
      <span><i className="legend-starting" />起始原料</span>
      <span><i className="legend-intermediate" />中间体</span>
      <span><i className="legend-target" />目标分子</span>
    </div>
    <span className="route-layout-time" title={title}>
      {measurements ? (measurements.cached ? '布局已缓存' : `布局 ${Math.round(measurements.algorithmMs)} ms`) : error ? '布局失败' : '等待布局'}
      {measurements && <small>{measurements.engine.startsWith('Web') ? 'Worker' : '主线程'}</small>}
    </span>
  </div>;
}

export interface RouteGraphProps {
  route: SynthesisRoute;
  alignment?: RouteAlignment;
  selectedNodeId?: string | null;
  onNodeSelect?: (id: string | null) => void;
  onMeasurement?: (measurement: LayoutMeasurement) => void;
  stressMode?: boolean;
}

function useExpandedView(expanded: boolean, panel: RefObject<HTMLDivElement>, onClose: () => void) {
  useEffect(() => {
    if (!expanded) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    panel.current?.focus();
    function handleKey(event: KeyboardEvent) {
      if (document.querySelector('.ui-modal[role="dialog"]')) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = [...(panel.current?.querySelectorAll<HTMLElement>('button:not([disabled]),input,[tabindex="0"]') ?? [])]
        .filter((element) => element.getClientRects().length);
      if (!focusable.length) return;
      const [first] = focusable;
      const last = focusable.at(-1);
      if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('keydown', handleKey);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus();
    };
  }, [expanded, onClose, panel]);
}

function RouteCanvas({ route, selectedNodeId, onNodeSelect, onMeasurement, stressMode = false, alignment }: RouteGraphProps) {
  const remembered = graphState.get(route);
  const [localSelectedId, setLocalSelectedId] = useState<string | null>(remembered?.selected ?? null);
  const selected = selectedNodeId === undefined ? localSelectedId : selectedNodeId;
  const selectedNode = getRouteNode(route, selected);
  useRouteSelection(route,selectedNode??undefined,!stressMode);
  const [direction, setDirection] = useState<LayoutDirection>(remembered?.direction ?? 'LR');
  const [density, setDensity] = useState<GraphDensity>(remembered?.density ?? (route.nodes.length > 60 ? 'compact' : 'structure'));
  const [focus, setFocus] = useState<{ mode: FocusMode; id: string | null }>(remembered?.focus ?? { mode: 'all', id: null });
  const [collapsed, setCollapsed] = useState<Set<string>>(() => remembered?.collapsed ?? new Set());
  const [query, setQuery] = useState(remembered?.query ?? '');
  const [searchOpen, setSearchOpen] = useState(false);
  const [showMap, setShowMap] = useState(remembered?.showMap ?? route.nodes.length > 8);
  const [step, setStep] = useState(remembered?.step ?? -1);
  const [watch,setWatch] = useState(false);
  useEffect(()=>{
    const pause=()=>{if(document.hidden)setWatch(false);};
    document.addEventListener('visibilitychange',pause);
    return ()=>document.removeEventListener('visibilitychange',pause);
  },[]);
  useEffect(()=>{
    if(!watch || step<0) return;
    const timer = window.setTimeout(()=>{
      if(step+1>=route.reactions.length) setWatch(false);
      else setStep(step+1);
    },2900);
    return ()=>window.clearTimeout(timer);
  },[step,watch,route.reactions.length]);
  const reaction = route.reactions[step];
  const [use3d, setUse3d] = useState(remembered?.use3d ?? true);
  const allow3d = !stressMode && route.nodes.length <= 12;
  const inspection = selectedNode ?? route.nodes.find(node=>node.kind==='target');
  useEffect(()=>{
    if (!stressMode) graphState.set(route,{direction,density,selected,showMap,focus,collapsed,step,query,use3d});
  },[route,direction,density,selected,showMap,focus,collapsed,step,stressMode,query,use3d]);
  const [expanded, setExpanded] = useState(false);
  const [layoutAttempt, setLayoutAttempt] = useState(0);
  const [nodes, setNodes, onNodesChange] = useNodesState<MoleculeFlowNode>([]);
  const panelRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const pendingLocate = useRef<string | null>(null);
  const manuallyFramed = useRef(false);
  const { fitView, getViewport, setCenter, setViewport } = useReactFlow();

  const projected = useMemo(() => projectRouteGraph(route, { focusId: focus.id, focus: focus.mode, collapsed }), [route, focus, collapsed]);
  const aligned = focus.mode==='all' && !collapsed.size && direction==='LR' && density==='structure' ? alignment : undefined;
  const rememberedCamera = useRef(stressMode ? undefined : routeCamera.get(route));
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    return () => {
      if (!canvas || stressMode || !canvas.clientWidth || !canvas.clientHeight) return;
      if (!manuallyFramed.current) { routeCamera.delete(route); return; }
      const { x, y, zoom } = getViewport();
      routeCamera.set(route, {x:x-canvas.clientWidth/2, y:y-canvas.clientHeight/2, zoom, aligned:!!aligned});
    };
  },[route,stressMode,getViewport,aligned]);
  const geometry = aligned?.reference ?? projected;
  const layoutInput = useMemo(() => ({
    nodes: geometry.nodes.map(({ id }) => ({ id })),
    edges: geometry.edges.map(({ source, target }) => ({ source, target })),
    direction,
    density,
  }), [geometry.nodes, geometry.edges, direction, density]);
  const { layout: originalLayout, busy, error, measurement } = useGraphLayout(layoutInput, layoutAttempt);
  const layout = useMemo(()=>{
    if (!aligned || !originalLayout) return originalLayout;
    const positions = Object.fromEntries([...aligned.positions].map(([id,key])=>[id,originalLayout.positions[key]]));
    return {...originalLayout,positions};
  },[aligned,originalLayout]);
  // Only use the coordinates of the layout that has actually reached the
  // viewport. Search often completes between the worker reply and the two
  // animation frames React Flow needs to mount a large graph.
  const paintedLayout = useRef<typeof layout>(null);
  const locateInLayout = useCallback((id: string) => {
    const position = layout?.positions[id];
    if (!layout || !position) return;
    manuallyFramed.current = true;
    void setCenter(position.x + layout.nodeWidth / 2, position.y + layout.nodeHeight / 2,
      { zoom: 1, duration: duration(250) });
  }, [layout, setCenter]);
  const selectNode = useCallback((id: string | null) => {
    setLocalSelectedId(id);
    onNodeSelect?.(id);
  }, [onNodeSelect]);

  const closeExpanded = useCallback(() => setExpanded(false), []);
  const deselect = useCallback(() => {
    selectNode(null);
    setSearchOpen(false);
  }, [selectNode]);
  const markManual = useCallback(() => { manuallyFramed.current = true; }, []);
  const onMoveStart = useCallback<OnMove>((event) => {
    if (event) markManual();
  }, [markManual]);
  const fitAligned = useCallback(()=>{
    const canvas = canvasRef.current;
    if (!aligned || !layout || !canvas?.clientWidth || !canvas.clientHeight) return false;
    const zoom = Math.min(1,canvas.clientWidth/layout.width,canvas.clientHeight/layout.height)*.93;
    void setViewport({zoom,x:(canvas.clientWidth-layout.width*zoom)/2,y:(canvas.clientHeight-layout.height*zoom)/2});
    return true;
  },[aligned,layout,setViewport]);
  const reframe = useCallback(() => {
    manuallyFramed.current = false;
    if (fitAligned()) return;
    return fitView({ padding: 0.14, duration: duration(200), maxZoom: 1 });
  }, [fitView,fitAligned]);
  useExpandedView(expanded, panelRef, closeExpanded);

  useEffect(() => { if (measurement) onMeasurement?.(measurement); }, [measurement, onMeasurement]);
  useEffect(() => {
    paintedLayout.current = null;
    if (!layout) return;
    setNodes(projected.nodes.map((node) => ({
      id: node.id, type: 'molecule',
      data: { ...node, density, direction, collapsedCount: projected.collapsedCounts[node.id] ?? 0, isCollapsed: collapsed.has(node.id) },
      position: layout.positions[node.id], width: layout.nodeWidth, height: layout.nodeHeight,
      selected: node.id === selected,
      ariaLabel: `${kindLabels[node.kind]}：${node.name}`,
    })));
    let paint = 0;
    let cancelled = false;
    const mounted = requestAnimationFrame(() => {
      paint = requestAnimationFrame(async () => {
        const camera = rememberedCamera.current;
        rememberedCamera.current = undefined;
        const canvas=canvasRef.current;
        if (camera && canvas && camera.aligned === !!aligned && !pendingLocate.current) {
          manuallyFramed.current = true;
          await setViewport({ x:camera.x+canvas.clientWidth/2,y:camera.y+canvas.clientHeight/2,zoom:camera.zoom });
        } else if (!pendingLocate.current) await reframe();
        if (cancelled) return;
        paintedLayout.current = layout;
        const locate = pendingLocate.current;
        pendingLocate.current = null;
        if (locate) locateInLayout(locate);
      });
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(mounted);
      cancelAnimationFrame(paint);
    };
    // Selection changes only update selected flags so they cannot reset the camera.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout, projected, density, direction, collapsed, setNodes, locateInLayout, reframe]);

  useEffect(() => {
    setNodes((current) => current.map((node) => node.selected === (node.id === selected)
      ? node : { ...node, selected: node.id === selected }));
  }, [selected, setNodes]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !layout || typeof ResizeObserver === 'undefined') return;
    let width = canvas.clientWidth;
    let height = canvas.clientHeight;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const nextWidth = canvas.clientWidth;
        const nextHeight = canvas.clientHeight;
        if (!nextWidth || !nextHeight || (width === nextWidth && height === nextHeight)) return;
        if (manuallyFramed.current) {
          const viewport = getViewport();
          void setViewport({ ...viewport, x: viewport.x + (nextWidth - width) / 2, y: viewport.y + (nextHeight - height) / 2 });
        } else if (!fitAligned()) void fitView({ padding: 0.14, maxZoom: 1 });
        width = nextWidth;
        height = nextHeight;
      });
    });
    observer.observe(canvas);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [layout, fitView, getViewport, setViewport,fitAligned]);

  function locateNode(id: string) {
    selectNode(id);
    setQuery('');
    setSearchOpen(false);
    if (layout?.positions[id]) {
      if (paintedLayout.current === layout) locateInLayout(id);
      else pendingLocate.current = id;
    } else {
      pendingLocate.current = id;
      setFocus({ mode: 'all', id: null });
      setCollapsed(new Set());
    }
  }
  function resetGraph() {
    setFocus({ mode: 'all', id: null });
    setCollapsed(new Set());
    setQuery('');
  }
  function changeFocus(mode: FocusMode) {
    if (!selected) return;
    setWatch(false);
    setStep(-1);
    setFocus({ mode, id: selected });
    setCollapsed(new Set());
  }
  function toggleCollapse() {
    if (!selected) return;
    setWatch(false);
    setStep(-1);
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(selected)) next.delete(selected);
      else next.add(selected);
      return next;
    });
  }
  const focused = focus.mode !== 'all' || collapsed.size > 0;

  return <div className={`route-graph-panel${expanded ? ' route-graph-panel--expanded' : ''}`} ref={panelRef}
    tabIndex={-1} role={expanded ? 'dialog' : undefined} aria-modal={expanded || undefined}
    aria-label={expanded ? '展开的合成路线图' : undefined}
    data-layout-ready={!busy && !error} data-layout-nodes={projected.nodes.length} data-small={allow3d}
    data-layout-ms={measurement?.algorithmMs.toFixed(1)} data-layout-cached={measurement?.cached}>
    {expanded && <div className="route-graph-heading">
      <strong>{route.name}</strong><span>{route.nodes.length} 个分子 · {route.edges.length} 条连接{stressMode ? ' · 渲染测试' : ''}</span>
    </div>}
    <Toolbar route={route} query={query} searchOpen={searchOpen} density={density} direction={direction} showMap={showMap} expanded={expanded}
      onQuery={setQuery} onSearchOpen={setSearchOpen} onLocate={locateNode} onDensity={setDensity}
      onDirection={() => setDirection((value) => value === 'LR' ? 'TB' : 'LR')}
      onMap={() => setShowMap((value) => !value)} onExpanded={() => setExpanded((value) => !value)} />
    {!stressMode && <div className="route-spatial-bar">
      <div className="route-step-tools">
        {reaction ? <>
          <button type="button" aria-label="上一个转化" disabled={step===0} onClick={()=>{setWatch(false);setStep(step-1);}}><ChevronLeft size={15}/></button>
          <span role="status" title={reaction.name}>{step+1} / {route.reactions.length}　{reaction.name}</span>
          <button type="button" aria-label="下一个转化" disabled={step===route.reactions.length-1} onClick={()=>{setWatch(false);setStep(step+1);}}><ChevronRight size={15}/></button>
          <button type="button" onClick={()=>{setWatch(false);setStep(-1);}}>看全图</button>
        </> : <button type="button" onClick={()=>{if(focused)resetGraph();setStep(0);}}><Layers3 size={15}/>逐步聚焦</button>}
        {route.reactions.length>1 && <button className="tour-toggle" aria-pressed={watch} type="button" onClick={()=>{
          if (focused)resetGraph();
          if(!watch&&(step<0||step===route.reactions.length-1))setStep(0);
          setWatch(!watch);
        }}>{watch?<Pause size={14}/>:<Play size={14}/>}{watch?'暂停播放':'播放路线'}</button>}
      </div>
      {aligned && <span className="alignment-status">已对齐 {aligned.shared} 个共有分子</span>}
      <div className="route-structure-tools">
        {allow3d && <button type="button" aria-pressed={use3d && density==='structure'} title="计算构象缩略图隐藏氢原子，未指定构型时保留二维" onClick={()=>{
          setUse3d(density==='compact'||!use3d);setDensity('structure');
        }}><Box size={15}/>3D 缩略图</button>}
        {inspection && <InspectMolecule smiles={inspection.smiles} name={inspection.name} label={selectedNode?'观察所选分子':'观察目标分子'}/>}
      </div>
    </div>}
    {reaction&&!stressMode&&<div className="step-explainer" key={reaction.id}>
      <span>{reaction.inputs.map(id=>getRouteNode(route,id)?.name).join(' + ')}</span>
      <span aria-hidden="true">→</span>
      <strong>{getRouteNode(route,reaction.output)?.name}</strong>
      <i className={watch?'is-playing':''}/>
    </div>}
    {focused && <div className="route-focus-banner">
      <Focus size={15} />
      <span>
        {focus.mode !== 'all'
          ? `聚焦「${getRouteNode(route, focus.id)?.name}」的${focus.mode === 'upstream' ? '上游原料' : '下游产物'}`
          : `已折叠 ${collapsed.size} 处分支`}
        <small>显示 {projected.nodes.length} / {route.nodes.length} 个节点</small>
      </span>
      <button type="button" onClick={resetGraph}><RotateCcw size={14} />还原完整路线</button>
    </div>}
    <div className="route-graph-canvas" ref={canvasRef} role="region" aria-label={`${route.name}完整合成路线`}
      onKeyDownCapture={event => {
        if (!(event.target instanceof HTMLElement) || !event.target.matches('.react-flow__node')) return;
        const id = event.target.dataset.id;
        if (!id || !['Enter', ' ', 'Escape'].includes(event.key)) return;
        if (event.key === 'Escape' && expanded) return;
        event.preventDefault();
        event.stopPropagation();
        selectNode(event.key === 'Escape' ? null : id);
      }}>
      <SpatialNodes.Provider value={allow3d && use3d}>
      <Diagram nodes={nodes} edges={layout ? projected.edges : emptyEdges} density={density} showMap={showMap} reaction={reaction}
        onNodesChange={onNodesChange} onSelect={selectNode} onDeselect={deselect} onMoveStart={onMoveStart} />
      </SpatialNodes.Provider>
      {busy && <div className="route-layout-overlay" role="status">
        <LoaderCircle size={26} className="route-spin" /><strong>正在排列 {projected.nodes.length} 个分子节点</strong>
      </div>}
      {error && <div className="route-layout-overlay route-layout-overlay--error" role="alert">
        <CircleHelp size={26} /><strong>无法展示当前路线</strong><span>{error}</span>
        <button type="button" onClick={() => setLayoutAttempt((attempt) => attempt + 1)}>重试布局</button>
      </div>}
      {!busy && !error && <div className="route-graph-direction">
        <span className="route-direction-dot" />{density === 'compact' ? '紧凑概览' : '分子结构'}<span>起始原料 → 目标分子</span>
      </div>}
      <ViewControls onFit={reframe} onManual={markManual} />
      {!busy && !error && nodes.length > 60 && <div className="route-large-graph-tip"><Search size={13} />用名称、编号或 SMILES 定位分子</div>}
    </div>
    {selectedNode && <NodeInspector node={selectedNode} hasUpstream={hasUpstreamNodes(route, selectedNode.id)}
      collapsed={collapsed.has(selectedNode.id)} onFocus={changeFocus} onCollapse={toggleCollapse} onClose={() => selectNode(null)} />}
    <GraphFooter measurements={measurement} edges={route.edges.length} error={!!error} />
  </div>;
}
export const RouteGraph = memo(function RouteGraph(props: RouteGraphProps) {
  return <ReactFlowProvider key={props.route.id}><RouteCanvas {...props} /></ReactFlowProvider>;
});
export default RouteGraph;
