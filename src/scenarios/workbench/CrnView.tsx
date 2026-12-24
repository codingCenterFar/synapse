import {
  createContext,
  lazy,
  memo,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Background,
  BackgroundVariant,
  BaseEdge,
  getSmoothStepPath,
  Handle,
  MarkerType,
  MiniMap,
  NodeToolbar,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useNodesInitialized,
  useNodesState,
  useReactFlow,
  useStore,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  Atom,
  Box,
  CheckSquare,
  Compass,
  Expand,
  Flame,
  GitBranchPlus,
  Layers3,
  Maximize2,
  Minimize2,
  Minus,
  Network,
  Orbit,
  Pause,
  Play,
  Plus,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Zap,
} from 'lucide-react';
import type { Target } from '../engine';
import { MoleculeView } from '../../components/MoleculeView';
import { useConformer } from '../../spatial/preview';
import { molecularFormula, molecularWeight } from './metrics';
import {
  buildCrn,
  extractCrnPathToGraph,
  projectCrnVisible,
  simulateFailurePlanB,
  type CrnGraph,
  type CrnMolecule,
  type CrnReaction,
  type PlanBResult,
} from './crn';
import {
  mountCrn3DStage,
  type Crn3DCallbacks,
  type Crn3DCameraPreset,
  type Crn3DController,
  type ProjectedCrnMarker,
} from './crn-3d-scene';
import { computeBipartitePositions } from './layout-engine';
import type { WorkbenchGraph } from './types';

const Thumbnail = lazy(() => import('../../spatial/Thumbnail'));
const Crn3DContext = createContext(true);
const CrnSpotlightContext = createContext<Set<string> | null>(null);

const ConformerFeeder = memo(function ConformerFeeder({
  molId,
  smiles,
  stageRef,
  stageReady,
}: {
  molId: string;
  smiles: string;
  stageRef: React.RefObject<Crn3DController | null>;
  stageReady: number;
}) {
  const { model } = useConformer(smiles, false);
  useEffect(() => {
    if (model && stageReady > 0) {
      stageRef.current?.setConformer(molId, model);
    }
  }, [model, molId, stageRef, stageReady]);
  return null;
});

function AutoFitViewport({ trigger }: { trigger: string }) {
  const nodesInitialized = useNodesInitialized();
  const { fitView } = useReactFlow();
  const lastFitted = useRef('');

  useEffect(() => {
    if (!nodesInitialized || lastFitted.current === trigger) return;
    lastFitted.current = trigger;
    const id = requestAnimationFrame(() => {
      void fitView({ padding: 0.22, duration: 280 });
    });
    return () => cancelAnimationFrame(id);
  }, [nodesInitialized, trigger, fitView]);

  return null;
}

/* ==================== 2D Zero-Overlap Topology View ==================== */

interface CrnMolNodeData extends Record<string, unknown> {
  molecule: CrnMolecule;
  hiddenNeighbors: number;
  isEscapeHub: boolean;
  isPlanB: boolean;
  hasFailure: boolean;
  onExpand: (molId: string) => void;
}

interface CrnRxnNodeData extends Record<string, unknown> {
  reaction: CrnReaction;
  isFailed: boolean;
  isPlanB: boolean;
  isPicked: boolean;
  hasFailure: boolean;
  onSimulateFail: (rxnId: string) => void;
  onTogglePick: (rxnId: string) => void;
}

type CrnMolFlowNode = Node<CrnMolNodeData, 'crnMolecule'>;
type CrnRxnFlowNode = Node<CrnRxnNodeData, 'crnReaction'>;
type AnyCrnNode = CrnMolFlowNode | CrnRxnFlowNode;

function CrnFlowEdge(props: EdgeProps) {
  const spotlight = useContext(CrnSpotlightContext);
  const [path] = getSmoothStepPath({ ...props, borderRadius: 16 });
  const { id, source, target, markerEnd, style, data } = props;
  const tone = (data?.tone as string) || '#7d8ba6';
  const dashed = Boolean(data?.dashed);
  const trace = Boolean(data?.trace);
  const failDimmed = Boolean(data?.failDimmed);
  const isSpot = Boolean(spotlight && spotlight.has(source) && spotlight.has(target));
  const dimmed = failDimmed || (Boolean(spotlight) && !isSpot);

  return (
    <g
      className={`wb-energy-edge ${isSpot ? 'is-spotlight' : ''}`}
      style={{ color: isSpot ? '#38e4cf' : tone, opacity: dimmed ? 0.2 : 1 }}
    >
      {!dimmed && (
        <path d={path} className="wb-edge-halo" fill="none" stroke={isSpot ? '#38e4cf' : tone} />
      )}
      <BaseEdge
        id={id}
        path={path}
        markerEnd={markerEnd}
        style={{
          stroke: isSpot ? '#38e4cf' : tone,
          strokeWidth: isSpot || trace ? 2.6 : 1.85,
          ...(dashed ? { strokeDasharray: '6 4' } : {}),
          ...style,
        }}
      />
      {(trace || isSpot) && !dimmed && (
        <g className="wb-edge-particles" aria-hidden="true" pointerEvents="none">
          {[0, 1, 2].map((i) => (
            <circle
              key={i}
              r={3.5 - i * 0.72}
              fill={isSpot ? '#38e4cf' : tone}
              style={{
                offsetPath: `path("${path}")`,
                animationDelay: `${i * 0.14}s`,
                fillOpacity: 1 - i * 0.26,
              }}
            />
          ))}
        </g>
      )}
    </g>
  );
}

const crnEdgeTypes = { crnFlow: CrnFlowEdge };

const CrnMoleculeCard = memo(function CrnMoleculeCard({
  id,
  data,
  selected,
}: NodeProps<CrnMolFlowNode>) {
  const use3d = useContext(Crn3DContext);
  const spotlight = useContext(CrnSpotlightContext);
  const { molecule, hiddenNeighbors, isEscapeHub, isPlanB, hasFailure, onExpand } = data;
  const formula = useMemo(() => molecularFormula(molecule.smiles), [molecule.smiles]);
  const mw = useMemo(() => molecularWeight(molecule.smiles), [molecule.smiles]);

  const isSpot = Boolean(spotlight?.has(id));
  const dimmed =
    (hasFailure && !isPlanB && !isEscapeHub) || (Boolean(spotlight) && !isSpot && !hasFailure);

  const cls = [
    'wb-crn-mol',
    molecule.isTarget && 'is-target',
    molecule.isHub && 'is-hub',
    isEscapeHub && 'is-escape-hub',
    isPlanB && 'is-planb',
    isSpot && 'is-spotlight',
    dimmed && 'is-dimmed',
    selected && 'is-selected',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={cls}>
      <Handle
        type="target"
        position={Position.Left}
        isConnectable={false}
        className={molecule.inDegree === 0 ? 'wb-handle-hidden' : 'wb-handle'}
      />
      <div className="wb-crn-mol-head">
        <span className="wb-role-dot-label">
          <i className="wb-role-dot" />
          {molecule.isTarget
            ? '目标分子'
            : molecule.isHub
              ? `枢纽 · 度 ${molecule.degree}`
              : '前体 / 中间体'}
        </span>
        {molecule.targetIds.length > 1 ? (
          <em className="wb-crn-shared">共用 {molecule.targetIds.length} 目标</em>
        ) : formula ? (
          <code className="wb-formula-pill">{formula}</code>
        ) : null}
      </div>
      <div className="wb-node-mol-svg wb-crn-mol-stage">
        {use3d ? (
          <Suspense fallback={<MoleculeView smiles={molecule.smiles} width={174} height={92} />}>
            <div className="wb-3d-thumb-wrap">
              <Thumbnail smiles={molecule.smiles} />
            </div>
          </Suspense>
        ) : (
          <MoleculeView smiles={molecule.smiles} width={174} height={92} />
        )}
      </div>
      <div className="wb-crn-mol-foot">
        <div className="wb-crn-mol-name-row">
          <strong title={`${molecule.name} · ${molecule.smiles}`}>{molecule.name}</strong>
          {mw !== null && <span className="wb-mw-badge">MW {mw.toFixed(1)}</span>}
        </div>
        {hiddenNeighbors > 0 ? (
          <button
            type="button"
            className="wb-crn-expand-btn"
            title="向外渐进展开 1 跳备选反应"
            onClick={(e) => {
              e.stopPropagation();
              onExpand(molecule.id);
            }}
          >
            <Plus size={11} />
            展开 {hiddenNeighbors} 条备选路径
          </button>
        ) : (
          <span className="wb-crn-mol-sub">涉及 {molecule.routeCount} 条候选路线</span>
        )}
      </div>
      <Handle
        type="source"
        position={Position.Right}
        isConnectable={false}
        className={molecule.isTarget ? 'wb-handle-hidden' : 'wb-handle'}
      />
    </div>
  );
});

const CrnReactionCard = memo(function CrnReactionCard({
  id,
  data,
  selected,
}: NodeProps<CrnRxnFlowNode>) {
  const spotlight = useContext(CrnSpotlightContext);
  const { reaction, isFailed, isPlanB, isPicked, hasFailure, onSimulateFail, onTogglePick } = data;
  const isSpot = Boolean(spotlight?.has(id));
  const dimmed =
    (hasFailure && !isFailed && !isPlanB) || (Boolean(spotlight) && !isSpot && !hasFailure);

  const cls = [
    'wb-crn-rxn',
    isFailed && 'is-failed',
    isPlanB && 'is-planb',
    isPicked && 'is-picked',
    isSpot && 'is-spotlight',
    dimmed && 'is-dimmed',
    selected && 'is-selected',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={cls} title="单击浮出操作栏，右键可直接模拟此步失败并寻找 Plan-B">
      <NodeToolbar isVisible={Boolean(selected)} position={Position.Top} offset={10}>
        <div className="wb-float-bar" role="toolbar" aria-label="CRN 反应快捷操作">
          <button
            type="button"
            className="primary"
            onClick={(e) => {
              e.stopPropagation();
              onSimulateFail(reaction.id);
            }}
          >
            <ShieldAlert size={12} />
            假设此步失败（Plan-B）
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onTogglePick(reaction.id);
            }}
          >
            <CheckSquare size={12} />
            {isPicked ? '移出提取' : '加入提取'}
          </button>
        </div>
      </NodeToolbar>

      <Handle type="target" position={Position.Left} isConnectable={false} className="wb-handle" />
      <div className="wb-crn-rxn-head">
        <span>
          {isFailed
            ? '假设失败'
            : isPlanB
              ? 'Plan-B 逃生'
              : isPicked
                ? '已选提取'
                : `${reaction.routeRefs.length} 路线共用`}
        </span>
      </div>
      <strong title={reaction.name}>{reaction.name}</strong>
      <small title={reaction.routeRefs[0]?.routeName ?? ''}>
        {reaction.routeRefs[0]?.routeName ?? ''}
      </small>
      <i className="wb-rxn-meter" aria-hidden="true" />
      <Handle type="source" position={Position.Right} isConnectable={false} className="wb-handle" />
    </div>
  );
});

const crnNodeTypes = {
  crnMolecule: CrnMoleculeCard,
  crnReaction: CrnReactionCard,
};

function Crn2DZoomBar({ expanded, onToggleExpand }: { expanded: boolean; onToggleExpand: () => void }) {
  const { zoomIn, zoomOut, fitView } = useReactFlow();
  const zoom = useStore((s) => Math.round(s.transform[2] * 100));
  return (
    <div className="wb-zoom-bar" role="toolbar" aria-label="反应网络视图控制">
      <button type="button" title="缩小" onClick={() => zoomOut({ duration: 180 })}>
        <Minus size={14} />
      </button>
      <span className="wb-zoom-pct">{zoom}%</span>
      <button type="button" title="放大" onClick={() => zoomIn({ duration: 180 })}>
        <Plus size={14} />
      </button>
      <i className="wb-zoom-sep" />
      <button type="button" title="自适应居中" onClick={() => fitView({ padding: 0.16, duration: 300 })}>
        <Expand size={14} />
      </button>
      <button
        type="button"
        title={expanded ? '退出全屏' : '全屏查看反应网络'}
        aria-pressed={expanded}
        onClick={onToggleExpand}
      >
        {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
      </button>
    </div>
  );
}

function Crn2DCanvas({
  crn,
  visible,
  planB,
  failedRxnId,
  pickedIds,
  selectedRxnId,
  expanded,
  scope,
  showAll,
  onSelectRxn,
  onExpandMol,
  onSimulateFail,
  onTogglePick,
  onToggleExpand,
}: {
  crn: CrnGraph;
  visible: ReturnType<typeof projectCrnVisible>;
  planB: PlanBResult | null;
  failedRxnId: string | null;
  pickedIds: string[];
  selectedRxnId: string | null;
  expanded: boolean;
  scope: 'active' | 'all';
  showAll: boolean;
  onSelectRxn: (id: string | null) => void;
  onExpandMol: (id: string) => void;
  onSimulateFail: (id: string) => void;
  onTogglePick: (id: string) => void;
  onToggleExpand: () => void;
}) {
  const [hoveredFlowId, setHoveredFlowId] = useState<string | null>(null);

  const spotlightSet = useMemo(() => {
    if (!hoveredFlowId) return null;
    const set = new Set<string>([hoveredFlowId]);
    if (hoveredFlowId.startsWith('cr:')) {
      const r = crn.reactions[hoveredFlowId.slice(3)];
      if (r) {
        r.inputIds.forEach((id) => set.add(`cm:${id}`));
        set.add(`cm:${r.outputId}`);
      }
    } else if (hoveredFlowId.startsWith('cm:')) {
      const mid = hoveredFlowId.slice(3);
      for (const rid of visible.reactionIds) {
        const r = crn.reactions[rid];
        if (r && (r.inputIds.includes(mid) || r.outputId === mid)) {
          set.add(`cr:${rid}`);
          r.inputIds.forEach((id) => set.add(`cm:${id}`));
          set.add(`cm:${r.outputId}`);
        }
      }
    }
    return set;
  }, [hoveredFlowId, crn, visible.reactionIds]);

  const actionsRef = useRef({ onExpandMol, onSimulateFail, onTogglePick });
  actionsRef.current = { onExpandMol, onSimulateFail, onTogglePick };
  const stableExpand = useCallback((id: string) => actionsRef.current.onExpandMol(id), []);
  const stableFail = useCallback((id: string) => actionsRef.current.onSimulateFail(id), []);
  const stablePick = useCallback((id: string) => actionsRef.current.onTogglePick(id), []);

  const { nodes: computedNodes, edges } = useMemo(() => {
    const planBRxnSet = new Set(planB?.escapeReactionIds ?? []);
    const planBMolSet = new Set(planB?.escapeMoleculeIds ?? []);
    const pickedSet = new Set(pickedIds);
    const hasFailure = Boolean(failedRxnId);

    const layoutInputs: { id: string; width: number; height: number; priority?: number }[] = [];
    const layoutEdges: { source: string; target: string }[] = [];
    const rawNodes: AnyCrnNode[] = [];
    const flowEdges: Edge[] = [];

    for (const mid of visible.moleculeIds) {
      const m = crn.molecules[mid];
      if (!m) continue;
      const width = m.isHub || m.isTarget ? 236 : 220;
      const height = 208;
      const nid = `cm:${mid}`;
      layoutInputs.push({ id: nid, width, height, priority: m.isTarget ? 3 : m.isHub ? 2 : 1 });
      rawNodes.push({
        id: nid,
        type: 'crnMolecule',
        position: { x: 0, y: 0 },
        data: {
          molecule: m,
          hiddenNeighbors: visible.hiddenNeighborCount[mid] ?? 0,
          isEscapeHub: planB?.escapeHubId === mid,
          isPlanB: planBMolSet.has(mid),
          hasFailure,
          onExpand: stableExpand,
        },
      });
    }

    for (const rid of visible.reactionIds) {
      const r = crn.reactions[rid];
      if (!r) continue;
      const nid = `cr:${rid}`;
      const isFailed = failedRxnId === rid;
      const isPlanB = planBRxnSet.has(rid);
      const isPicked = pickedSet.has(rid);
      const failDimmed = hasFailure && !isFailed && !isPlanB;

      layoutInputs.push({ id: nid, width: 196, height: 96, priority: 1 });
      rawNodes.push({
        id: nid,
        type: 'crnReaction',
        position: { x: 0, y: 0 },
        selected: selectedRxnId === rid,
        data: {
          reaction: r,
          isFailed,
          isPlanB,
          isPicked,
          hasFailure,
          onSimulateFail: stableFail,
          onTogglePick: stablePick,
        },
      });

      const tone = isFailed ? '#ff6b8d' : isPlanB ? '#2be4ce' : isPicked ? '#9784ff' : '#7a94c4';

      for (const inp of r.inputIds) {
        if (!visible.moleculeIds.has(inp)) continue;
        const src = `cm:${inp}`;
        layoutEdges.push({ source: src, target: nid });
        flowEdges.push({
          id: `${src}->${nid}`,
          source: src,
          target: nid,
          type: 'crnFlow',
          data: { tone, dashed: isFailed, trace: isPlanB || isPicked, failDimmed },
          markerEnd: { type: MarkerType.ArrowClosed, color: tone, width: 14, height: 14 },
        });
      }
      if (visible.moleculeIds.has(r.outputId)) {
        const dst = `cm:${r.outputId}`;
        layoutEdges.push({ source: nid, target: dst });
        flowEdges.push({
          id: `${nid}->${dst}`,
          source: nid,
          target: dst,
          type: 'crnFlow',
          data: { tone, dashed: isFailed, trace: isPlanB || isPicked, failDimmed },
          markerEnd: { type: MarkerType.ArrowClosed, color: tone, width: 14, height: 14 },
        });
      }
    }

    const posMap = computeBipartitePositions({
      nodes: layoutInputs,
      edges: layoutEdges,
      direction: 'LR',
      ranksep: 120,
      nodesep: 64,
      minGap: 34,
    });

    const positioned = rawNodes.map((node) => ({
      ...node,
      position: posMap.get(node.id) ?? { x: 0, y: 0 },
    }));
    return { nodes: positioned, edges: flowEdges };
  }, [crn, visible, planB, failedRxnId, pickedIds, selectedRxnId, stableExpand, stableFail, stablePick]);

  const [flowNodes, setFlowNodes, onNodesChange] = useNodesState<AnyCrnNode>(computedNodes);

  const topoKey = useMemo(
    () =>
      [
        scope,
        showAll,
        [...visible.moleculeIds].sort().join(','),
        [...visible.reactionIds].sort().join(','),
      ].join('|'),
    [scope, showAll, visible.moleculeIds, visible.reactionIds],
  );
  const lastTopoRef = useRef(topoKey);

  useEffect(() => {
    const topoChanged = lastTopoRef.current !== topoKey;
    lastTopoRef.current = topoKey;
    if (topoChanged) {
      setFlowNodes(computedNodes);
    } else {
      setFlowNodes((prev) => {
        const prevMap = new Map(prev.map((n) => [n.id, n]));
        return computedNodes.map((next) => {
          const old = prevMap.get(next.id);
          return old ? ({ ...old, data: next.data, selected: next.selected } as AnyCrnNode) : next;
        });
      });
    }
  }, [computedNodes, topoKey, setFlowNodes]);

  return (
    <CrnSpotlightContext.Provider value={spotlightSet}>
      <ReactFlowProvider>
        <ReactFlow
          nodes={flowNodes}
          edges={edges}
          nodeTypes={crnNodeTypes}
          edgeTypes={crnEdgeTypes}
          onNodesChange={onNodesChange}
          minZoom={0.2}
          maxZoom={1.75}
          nodesDraggable
          nodesConnectable={false}
          onPaneClick={() => onSelectRxn(null)}
          onNodeMouseEnter={(_, node) => setHoveredFlowId(node.id)}
          onNodeMouseLeave={() => setHoveredFlowId(null)}
          onNodeClick={(_, node) => {
            if (node.id.startsWith('cr:')) onSelectRxn(node.id.slice(3));
            else onSelectRxn(null);
          }}
          onNodeContextMenu={(event, node) => {
            if (!node.id.startsWith('cr:')) return;
            event.preventDefault();
            const rid = node.id.slice(3);
            onSelectRxn(rid);
            onSimulateFail(rid);
          }}
        >
          <AutoFitViewport trigger={`${topoKey}|${expanded}`} />
          <Background variant={BackgroundVariant.Dots} gap={22} size={1} color="var(--line)" />
          <MiniMap
            className="wb-minimap"
            position="bottom-right"
            pannable
            zoomable
            nodeBorderRadius={5}
            nodeStrokeWidth={2}
            nodeColor={(n) => {
              if (n.type === 'crnReaction') return 'rgba(56, 228, 207, 0.34)';
              const d = n.data as CrnMolNodeData;
              if (d?.molecule?.isTarget) return 'rgba(139, 123, 244, 0.54)';
              if (d?.molecule?.isHub) return 'rgba(255, 184, 98, 0.5)';
              return 'rgba(98, 164, 255, 0.38)';
            }}
            nodeStrokeColor={(n) => {
              if (n.type === 'crnReaction') return '#38e4cf';
              const d = n.data as CrnMolNodeData;
              if (d?.molecule?.isTarget) return '#a78bfa';
              if (d?.molecule?.isHub) return '#ffb862';
              return '#62a4ff';
            }}
            maskColor="rgba(10, 14, 28, 0.44)"
          />
          <Crn2DZoomBar expanded={expanded} onToggleExpand={onToggleExpand} />
        </ReactFlow>
      </ReactFlowProvider>
    </CrnSpotlightContext.Provider>
  );
}

/* ==================== Scientific 3D Bipartite Reaction Network Stage ==================== */

function Crn3DCanvas({
  crn,
  targets,
  visibleMoleculeIds,
  visibleReactionIds,
  hiddenNeighborCount,
  planB,
  failedRxnId,
  pickedIds,
  selectedMolId,
  selectedRxnId,
  spotlightHubId,
  camPreset,
  expanded,
  onChangePreset,
  onToggleExpand,
  onSelectMol,
  onSelectRxn,
  onSpotlightHub,
  onSimulateFail,
  onTogglePick,
  onExpandMol,
  onFallback2D,
}: {
  crn: CrnGraph;
  targets: Target[];
  visibleMoleculeIds: Set<string>;
  visibleReactionIds: Set<string>;
  hiddenNeighborCount: Record<string, number>;
  planB: PlanBResult | null;
  failedRxnId: string | null;
  pickedIds: string[];
  selectedMolId: string | null;
  selectedRxnId: string | null;
  spotlightHubId: string | null;
  camPreset: Crn3DCameraPreset;
  expanded: boolean;
  onChangePreset: (preset: Crn3DCameraPreset) => void;
  onToggleExpand: () => void;
  onSelectMol: (id: string | null) => void;
  onSelectRxn: (id: string | null) => void;
  onSpotlightHub: (id: string | null) => void;
  onSimulateFail: (id: string) => void;
  onTogglePick: (id: string) => void;
  onExpandMol: (id: string) => void;
  onFallback2D: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<Crn3DController | null>(null);
  const markerEls = useRef(new Map<string, HTMLDivElement>());
  const [stageReady, setStageReady] = useState(0);
  const [autoSpin, setAutoSpin] = useState(false);
  const [hovered, setHovered] = useState<{ kind: 'molecule' | 'reaction'; id: string } | null>(null);

  const stateRef = useRef({
    crn,
    planB,
    failedRxnId,
    selectedMolId,
    selectedRxnId,
    spotlightHubId,
    hovered,
  });
  stateRef.current = {
    crn,
    planB,
    failedRxnId,
    selectedMolId,
    selectedRxnId,
    spotlightHubId,
    hovered,
  };

  const onProject = useCallback((markers: ProjectedCrnMarker[]) => {
    const canvas = canvasRef.current;
    const cw = canvas ? canvas.clientWidth : 900;
    const ch = canvas ? canvas.clientHeight : 540;
    const st = stateRef.current;

    // Score each candidate marker by chemical & interaction priority so labels never collide
    const candidates = markers
      .map((m) => {
        const key = `${m.kind}:${m.id}`;
        const el = markerEls.current.get(key);
        if (!el) return null;
        if (!m.visible) {
          delete el.dataset.projected;
          return null;
        }
        const isHov = st.hovered?.kind === m.kind && st.hovered?.id === m.id;
        const isSel =
          (m.kind === 'molecule' && (st.selectedMolId === m.id || st.spotlightHubId === m.id)) ||
          (m.kind === 'reaction' && st.selectedRxnId === m.id);

        let priority = 1;
        let labelLen = 4;
        if (m.kind === 'molecule') {
          const mol = st.crn.molecules[m.id];
          labelLen = (mol?.name.length ?? 4) + (mol?.isHub ? 3 : 0);
          if (isSel || isHov) priority = 6;
          else if (mol?.isTarget || st.planB?.escapeHubId === m.id) priority = 5;
          else if (mol?.isHub) priority = 4;
          else priority = 2;
        } else {
          const rxn = st.crn.reactions[m.id];
          labelLen = rxn?.name.length ?? 4;
          if (isSel || isHov || st.failedRxnId === m.id) priority = 5;
          else priority = 3;
        }

        const measuredHalfW = el.offsetWidth > 4 ? Math.ceil(el.offsetWidth * 0.5) : 0;
        const estHalfW =
          measuredHalfW || Math.min(72, Math.max(26, Math.round(labelLen * 5.6 + 9)));
        return { m, el, priority, estHalfW, forceShow: isSel || isHov };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x))
      .sort((a, b) => b.priority - a.priority || a.m.depth - b.m.depth);

    const placed: { l: number; t: number; r: number; b: number }[] = [
      // Reserve bottom-left camera bar zone
      { l: 0, t: ch - 50, r: 204, b: ch },
    ];

    for (const item of candidates) {
      const { m, el, estHalfW, forceShow } = item;
      const cx = Math.max(estHalfW + 8, Math.min(cw - estHalfW - 8, Math.round(m.x)));
      const baseCy =
        m.kind === 'molecule'
          ? Math.max(14, Math.min(ch - 26, Math.round(m.y)))
          : Math.max(26, Math.min(ch - 16, Math.round(m.y)));

      // Try default anchor below molecule first, then gentle vertical nudges (or above-node slot) before hiding
      const offsets = m.kind === 'molecule' ? [0, 15, -58, -14, 28] : [0, -14, 16];
      let chosenCy: number | null = null;
      let chosenBox: { l: number; t: number; r: number; b: number } | null = null;

      for (const dy of offsets) {
        const cy = baseCy + dy;
        if (cy < 10 || cy > ch - 24) continue;
        const box =
          m.kind === 'molecule'
            ? { l: cx - estHalfW, t: cy, r: cx + estHalfW, b: cy + 21 }
            : { l: cx - estHalfW, t: cy - 21, r: cx + estHalfW, b: cy };

        const hit = placed.some(
          (p) => !(box.r + 3 < p.l || box.l - 3 > p.r || box.b + 2 < p.t || box.t - 2 > p.b),
        );
        if (!hit) {
          chosenCy = cy;
          chosenBox = box;
          break;
        }
      }

      if (!chosenBox && forceShow) {
        chosenCy = baseCy;
        chosenBox =
          m.kind === 'molecule'
            ? { l: cx - estHalfW, t: baseCy, r: cx + estHalfW, b: baseCy + 21 }
            : { l: cx - estHalfW, t: baseCy - 21, r: cx + estHalfW, b: baseCy };
      }

      if (chosenCy === null || !chosenBox) {
        delete el.dataset.projected;
      } else {
        placed.push(chosenBox);
        el.dataset.projected = '1';
        el.style.transform =
          m.kind === 'molecule'
            ? `translate3d(${cx}px, ${chosenCy}px, 0) translate(-50%, 0)`
            : `translate3d(${cx}px, ${chosenCy}px, 0) translate(-50%, -100%)`;
        el.style.zIndex = String(forceShow ? 140 : Math.round((1 - m.depth) * 90));
      }
    }
  }, []);

  const callbacksRef = useRef<Crn3DCallbacks>({
    onProject,
    onHover: setHovered,
    onSelectMolecule: (mid) => {
      onSelectMol(mid);
      if (mid && crn.molecules[mid]?.isHub) onSpotlightHub(mid);
      else onSpotlightHub(null);
    },
    onSelectReaction: (rid) => {
      onSpotlightHub(null);
      onSelectRxn(rid);
    },
    onContextReaction: (rid) => {
      onSpotlightHub(null);
      onSelectRxn(rid);
      onSimulateFail(rid);
    },
    onFailed: onFallback2D,
  });
  callbacksRef.current = {
    onProject,
    onHover: setHovered,
    onSelectMolecule: (mid) => {
      onSelectMol(mid);
      if (mid && crn.molecules[mid]?.isHub) onSpotlightHub(mid);
      else onSpotlightHub(null);
    },
    onSelectReaction: (rid) => {
      onSpotlightHub(null);
      onSelectRxn(rid);
    },
    onContextReaction: (rid) => {
      onSpotlightHub(null);
      onSelectRxn(rid);
      onSimulateFail(rid);
    },
    onFailed: onFallback2D,
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctrl = mountCrn3DStage(canvas, callbacksRef);
    stageRef.current = ctrl;
    setStageReady((n) => n + 1);

    const observer = new MutationObserver(() => {
      ctrl.setTheme(document.documentElement.dataset.theme !== 'light');
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

    return () => {
      observer.disconnect();
      ctrl.dispose();
      stageRef.current = null;
    };
  }, []);

  const topoSig = useMemo(
    () =>
      [...visibleMoleculeIds].sort().join(',') + '|' + [...visibleReactionIds].sort().join(','),
    [visibleMoleculeIds, visibleReactionIds],
  );

  useEffect(() => {
    stageRef.current?.setTopology({
      crn,
      visibleMoleculeIds,
      visibleReactionIds,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [crn, topoSig]);

  useEffect(() => {
    stageRef.current?.setHighlights({
      planB,
      failedReactionId: failedRxnId,
      pickedReactionIds: new Set(pickedIds),
      selectedReactionId: selectedRxnId,
      selectedMoleculeId: selectedMolId,
      spotlightHubId,
    });
  }, [planB, failedRxnId, pickedIds, selectedRxnId, selectedMolId, spotlightHubId]);

  useEffect(() => {
    stageRef.current?.setAutoSpin(autoSpin);
  }, [autoSpin]);

  useEffect(() => {
    stageRef.current?.setCameraPreset(camPreset);
  }, [camPreset]);

  useEffect(() => {
    if (planB?.hasPlanB && planB.escapeHubId) {
      stageRef.current?.focusNode(planB.escapeHubId);
    } else if (failedRxnId) {
      stageRef.current?.triggerPulseAt(failedRxnId, 0xff5a82);
    }
  }, [planB, failedRxnId]);

  useEffect(() => {
    if (spotlightHubId) {
      stageRef.current?.focusNode(spotlightHubId);
    } else if (!selectedMolId && !selectedRxnId) {
      stageRef.current?.resetCamera();
    }
  }, [spotlightHubId, selectedMolId, selectedRxnId]);

  const conformerList = useMemo(() => {
    return [...visibleMoleculeIds]
      .map((id) => crn.molecules[id])
      .filter((m): m is CrnMolecule => Boolean(m))
      .sort(
        (a, b) =>
          Number(b.isTarget) - Number(a.isTarget) ||
          Number(b.isHub) - Number(a.isHub) ||
          b.degree - a.degree,
      );
  }, [crn, visibleMoleculeIds]);

  const planBMolSet = useMemo(() => new Set(planB?.escapeMoleculeIds ?? []), [planB]);
  const planBRxnSet = useMemo(() => new Set(planB?.escapeReactionIds ?? []), [planB]);
  const pickedSet = useMemo(() => new Set(pickedIds), [pickedIds]);
  const hasFailure = Boolean(failedRxnId);
  const selectedRxn = selectedRxnId ? crn.reactions[selectedRxnId] : null;
  const selectedMol = selectedMolId ? crn.molecules[selectedMolId] : null;
  const activeHub = spotlightHubId ? crn.molecules[spotlightHubId] : null;
  const hoveredMol = hovered?.kind === 'molecule' ? crn.molecules[hovered.id] : null;
  const hoveredRxn = hovered?.kind === 'reaction' ? crn.reactions[hovered.id] : null;

  const targetNameById = useMemo(
    () => Object.fromEntries(targets.map((t) => [t.id, t.name])),
    [targets],
  );

  // All visible molecules receive clean non-overlapping captions; reactions show captions only when active/hovered
  const hudMoleculeIds = useMemo(() => [...visibleMoleculeIds], [visibleMoleculeIds]);

  const hudReactionIds = useMemo(() => {
    return [...visibleReactionIds].filter(
      (rid) =>
        failedRxnId === rid ||
        planBRxnSet.has(rid) ||
        pickedSet.has(rid) ||
        selectedRxnId === rid ||
        (hovered?.kind === 'reaction' && hovered.id === rid),
    );
  }, [visibleReactionIds, failedRxnId, planBRxnSet, pickedSet, selectedRxnId, hovered]);

  const formatReactionEquation = useCallback(
    (r: CrnReaction) => {
      const lhs = r.inputIds.map((id) => crn.molecules[id]?.name ?? id).join(' + ');
      const rhs = crn.molecules[r.outputId]?.name ?? r.outputId;
      return `${lhs} → ${rhs}`;
    },
    [crn],
  );

  const inspectRxn = selectedRxn ?? hoveredRxn;
  const inspectMol = !inspectRxn ? (activeHub ?? selectedMol ?? hoveredMol) : null;

  return (
    <div className="wb-crn3d-stage">
      <canvas ref={canvasRef} className="wb-crn3d-canvas" aria-label="三维二分化学反应网络" />

      {conformerList.map((m) => (
        <ConformerFeeder
          key={m.id}
          molId={m.id}
          smiles={m.smiles}
          stageRef={stageRef}
          stageReady={stageReady}
        />
      ))}

      {/* Clean Projected Scientific Micro-Annotations (Screen-Space Collision Resolved) */}
      <div className="wb-crn3d-hud" aria-hidden="false">
        {hudMoleculeIds.map((mid) => {
          const m = crn.molecules[mid];
          if (!m) return null;
          const hidden = hiddenNeighborCount[mid] ?? 0;
          const isPlanB = planBMolSet.has(mid);
          const isEscapeHub = planB?.escapeHubId === mid;
          const isHubFocus = spotlightHubId === mid;
          const dimmed = hasFailure && !isPlanB && !isEscapeHub;
          const active = selectedMolId === mid || isHubFocus;

          return (
            <div
              key={mid}
              ref={(el) => {
                if (el) markerEls.current.set(`molecule:${mid}`, el);
                else markerEls.current.delete(`molecule:${mid}`);
              }}
              className={[
                'wb-3d-tag',
                'is-mol',
                m.isTarget && 'is-target',
                m.isHub && 'is-hub',
                isEscapeHub && 'is-escape',
                active && 'is-selected',
                dimmed && 'is-dimmed',
              ]
                .filter(Boolean)
                .join(' ')}
            >
              <button
                type="button"
                className="wb-3d-tag-btn"
                onClick={() => {
                  onSelectMol(mid);
                  onSelectRxn(null);
                  if (m.isHub) onSpotlightHub(mid);
                  else onSpotlightHub(null);
                  stageRef.current?.focusNode(mid);
                }}
              >
                {m.isTarget && <i className="dot target" />}
                {!m.isTarget && m.isHub && <i className="dot hub" />}
                <span>{m.name}</span>
                {m.isHub && <em>枢纽</em>}
              </button>
              {hidden > 0 && (
                <button
                  type="button"
                  className="wb-3d-tag-plus"
                  title={`展开 ${hidden} 条备选反应`}
                  onClick={() => onExpandMol(mid)}
                >
                  +{hidden}
                </button>
              )}
            </div>
          );
        })}

        {hudReactionIds.map((rid) => {
          const r = crn.reactions[rid];
          if (!r) return null;
          const isFailed = failedRxnId === rid;
          const isPlanB = planBRxnSet.has(rid);
          const isPicked = pickedSet.has(rid);
          const active = selectedRxnId === rid;
          const dimmed = hasFailure && !isFailed && !isPlanB;

          return (
            <div
              key={rid}
              ref={(el) => {
                if (el) markerEls.current.set(`reaction:${rid}`, el);
                else markerEls.current.delete(`reaction:${rid}`);
              }}
              className={[
                'wb-3d-tag',
                'is-rxn',
                isFailed && 'is-failed',
                isPlanB && 'is-planb',
                isPicked && 'is-picked',
                active && 'is-selected',
                dimmed && 'is-dimmed',
              ]
                .filter(Boolean)
                .join(' ')}
            >
              <button
                type="button"
                className="wb-3d-tag-btn"
                onClick={() => {
                  onSpotlightHub(null);
                  onSelectRxn(rid);
                  onSelectMol(null);
                  stageRef.current?.focusNode(rid);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  onSpotlightHub(null);
                  onSelectRxn(rid);
                  onSimulateFail(rid);
                }}
              >
                <span>{isFailed ? `✕ ${r.name}` : `▸ ${r.name}`}</span>
              </button>
            </div>
          );
        })}
      </div>

      {/* Minimal Bottom-Left Instrument Camera Controls */}
      <div className="wb-zoom-bar" role="toolbar" aria-label="三维反应网络镜头控制">
        <button type="button" title="缩小视图" onClick={() => stageRef.current?.zoomBy(1.16)}>
          <Minus size={14} />
        </button>
        <button type="button" title="放大视图" onClick={() => stageRef.current?.zoomBy(0.86)}>
          <Plus size={14} />
        </button>
        <i className="wb-zoom-sep" />
        <button
          type="button"
          title={autoSpin ? '停止缓慢环绕' : '开启缓慢环绕'}
          aria-pressed={autoSpin}
          onClick={() => setAutoSpin((v) => !v)}
        >
          {autoSpin ? <Pause size={14} /> : <Play size={14} />}
        </button>
        <button
          type="button"
          title="复位默认视角"
          onClick={() => {
            onChangePreset('oblique');
            onSpotlightHub(null);
            onSelectMol(null);
            onSelectRxn(null);
            stageRef.current?.resetCamera();
          }}
        >
          <RotateCcw size={14} />
        </button>
        <button
          type="button"
          title={expanded ? '退出全屏' : '全屏查看三维反应网络'}
          aria-pressed={expanded}
          onClick={onToggleExpand}
        >
          {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
        </button>
      </div>

      {/* Single Compact Scientific Bottom Inspector (Only visible on hover or selection) */}
      {(inspectRxn || inspectMol) && (
        <div
          className={`wb-crn3d-dock ${activeHub && !inspectRxn ? 'is-hub-dock' : ''}`}
          role="status"
        >
          {inspectRxn ? (
            <>
              <div className="wb-crn3d-dock-meta">
                <strong>
                  反应超边 · {inspectRxn.name}
                  <code className="wb-eq-pill">{formatReactionEquation(inspectRxn)}</code>
                </strong>
                <small>
                  涉及 {inspectRxn.routeRefs.length} 条候选路线（
                  {inspectRxn.routeRefs
                    .map((x) => x.routeName)
                    .slice(0, 2)
                    .join(' / ')}
                  ）{!selectedRxn ? ' · 单击锁定操作，右键直接模拟断链' : ''}
                </small>
              </div>
              <div className="wb-crn3d-dock-btns">
                <button
                  type="button"
                  className="sim-btn primary"
                  onClick={() => {
                    onSelectRxn(inspectRxn.id);
                    onSimulateFail(inspectRxn.id);
                  }}
                >
                  <ShieldAlert size={13} />
                  假设此步失败（Plan-B）
                </button>
                <button
                  type="button"
                  className="sim-btn"
                  onClick={() => {
                    onSelectRxn(inspectRxn.id);
                    onTogglePick(inspectRxn.id);
                  }}
                >
                  <CheckSquare size={13} />
                  {pickedSet.has(inspectRxn.id) ? '移出提取' : '加入提取'}
                </button>
              </div>
            </>
          ) : inspectMol ? (
            <>
              <div className="wb-crn3d-dock-meta">
                <strong>
                  {inspectMol.name}
                  <code className="wb-eq-pill">
                    {molecularFormula(inspectMol.smiles) ?? ''} · MW{' '}
                    {molecularWeight(inspectMol.smiles)?.toFixed(1) ?? '—'}
                  </code>
                </strong>
                <small>
                  {inspectMol.isTarget
                    ? `目标产物 · 入度 ${inspectMol.inDegree}`
                    : inspectMol.isHub
                      ? `共用拓扑枢纽（入度 ${inspectMol.inDegree} / 出度 ${inspectMol.outDegree}）· 支撑 ${inspectMol.targetIds.map((tid) => targetNameById[tid] ?? tid).join('、')} 共 ${inspectMol.routeCount} 条路线`
                      : `起始前体 / 中间体（入度 ${inspectMol.inDegree} / 出度 ${inspectMol.outDegree}）· 涉及 ${inspectMol.routeCount} 条路线`}
                </small>
              </div>
              <div className="wb-crn3d-dock-btns">
                {(hiddenNeighborCount[inspectMol.id] ?? 0) > 0 && (
                  <button
                    type="button"
                    className="sim-btn primary"
                    onClick={() => onExpandMol(inspectMol.id)}
                  >
                    <Plus size={13} />
                    展开 {hiddenNeighborCount[inspectMol.id]} 条备选
                  </button>
                )}
                {(selectedMol || activeHub) && (
                  <button
                    type="button"
                    className="sim-btn"
                    onClick={() => {
                      onSpotlightHub(null);
                      onSelectMol(null);
                      stageRef.current?.resetCamera();
                    }}
                  >
                    取消聚焦
                  </button>
                )}
              </div>
            </>
          ) : null}
        </div>
      )}
    </div>
  );
}

/* ==================== Unified CRN View ==================== */

interface CrnViewProps {
  targets: Target[];
  activeTargetId: string;
  onExtractBranch: (targetId: string, graph: WorkbenchGraph, branchName: string) => void;
}

export function CrnView({ targets, activeTargetId, onExtractBranch }: CrnViewProps) {
  const crn = useMemo(() => buildCrn(targets), [targets]);
  const [renderMode, setRenderMode] = useState<'3d' | '2d'>('3d');
  const [use2DThumbs3D, setUse2DThumbs3D] = useState(true);
  // Default to the active target's complete multi-route DAG for scientific clarity; 1-click merges all targets
  const [scope, setScope] = useState<'active' | 'all'>('active');
  const [showAll, setShowAll] = useState(() => Object.keys(crn.reactions).length <= 24);
  const [camPreset, setCamPreset] = useState<Crn3DCameraPreset>('oblique');
  const [expanded, setExpanded] = useState(false);
  const [expandedIds, setExpandedIds] = useState<string[]>([]);
  const [selectedMolId, setSelectedMolId] = useState<string | null>(null);
  const [selectedRxnId, setSelectedRxnId] = useState<string | null>(null);
  const [spotlightHubId, setSpotlightHubId] = useState<string | null>(null);
  const [failedRxnId, setFailedRxnId] = useState<string | null>(null);
  const [drillCursor, setDrillCursor] = useState(0);
  const [pickedIds, setPickedIds] = useState<string[]>([]);
  const [notice, setNotice] = useState('');

  // Reset transient node selections cleanly when switching active target in single-target scope
  useEffect(() => {
    if (scope === 'active') {
      setSelectedMolId(null);
      setSelectedRxnId(null);
      setSpotlightHubId(null);
      setFailedRxnId(null);
    }
  }, [activeTargetId, scope]);

  // Pick best target for Plan-B simulation
  const planBTargetId = useMemo(() => {
    if (!failedRxnId) return activeTargetId;
    const rxn = crn.reactions[failedRxnId];
    if (!rxn) return activeTargetId;
    if (rxn.routeRefs.some((r) => r.targetId === activeTargetId)) return activeTargetId;
    return rxn.routeRefs[0]?.targetId ?? activeTargetId;
  }, [crn, failedRxnId, activeTargetId]);

  const planB: PlanBResult | null = useMemo(
    () => (failedRxnId ? simulateFailurePlanB(crn, planBTargetId, failedRxnId) : null),
    [crn, planBTargetId, failedRxnId],
  );

  const visible = useMemo(() => {
    const extra = new Set<string>();
    if (failedRxnId) extra.add(failedRxnId);
    if (planB?.hasPlanB) {
      for (const rid of planB.escapeReactionIds) extra.add(rid);
    }
    return projectCrnVisible(crn, {
      scopeTargetId: scope === 'all' ? 'all' : activeTargetId,
      expandedMoleculeIds: new Set(expandedIds),
      showAll,
      extraReactionIds: extra,
    });
  }, [crn, scope, activeTargetId, expandedIds, showAll, failedRxnId, planB]);

  const visibleHubs = useMemo(
    () =>
      [...visible.moleculeIds]
        .map((id) => crn.molecules[id])
        .filter((m): m is CrnMolecule => Boolean(m && m.isHub && !m.isTarget))
        .sort(
          (a, b) =>
            b.targetIds.length - a.targetIds.length ||
            b.degree - a.degree ||
            b.routeCount - a.routeCount,
        ),
    [crn, visible.moleculeIds],
  );
  const topHub = visibleHubs[0] ?? null;

  const activeTarget = targets.find((t) => t.id === activeTargetId) ?? targets[0];
  const planBTarget = targets.find((t) => t.id === planBTargetId) ?? activeTarget;

  const handleExpandMol = useCallback((mid: string) => {
    setExpandedIds((prev) => (prev.includes(mid) ? prev : [...prev, mid]));
  }, []);
  const handleSimulateFail = useCallback((rid: string) => {
    setSpotlightHubId(null);
    setFailedRxnId(rid);
  }, []);
  const handleTogglePick = useCallback((rid: string) => {
    setPickedIds((prev) => (prev.includes(rid) ? prev.filter((x) => x !== rid) : [...prev, rid]));
  }, []);
  const handleFallback2D = useCallback(() => setRenderMode('2d'), []);
  const handleToggleExpand = useCallback(() => setExpanded((v) => !v), []);

  // Scoped Plan-B Resilience Simulation: tests visible reactions first, prioritizing steps with surviving Plan-B detours
  const handleRunAutoDrill = useCallback(() => {
    setSpotlightHubId(null);
    const scopedPool = [...visible.reactionIds]
      .map((id) => crn.reactions[id])
      .filter((r): r is CrnReaction => Boolean(r));
    const basePool = scopedPool.length > 0 ? scopedPool : Object.values(crn.reactions);
    const withPlanB = basePool.filter((r) => {
      const tid = r.routeRefs.some((ref) => ref.targetId === activeTargetId)
        ? activeTargetId
        : r.routeRefs[0]?.targetId;
      return tid ? simulateFailurePlanB(crn, tid, r.id).hasPlanB : false;
    });
    const pool = withPlanB.length > 0 ? withPlanB : basePool;
    if (!pool.length) return;
    const picked = pool[drillCursor % pool.length];
    setDrillCursor((c) => c + 1);
    setSelectedMolId(null);
    setSelectedRxnId(picked.id);
    setFailedRxnId(picked.id);
  }, [crn, visible.reactionIds, activeTargetId, drillCursor]);

  function triggerExtract(targetIdForExtract: string, reactionIds: string[], label: string) {
    setNotice('');
    try {
      const graph = extractCrnPathToGraph(crn, targetIdForExtract, reactionIds);
      onExtractBranch(targetIdForExtract, graph, label);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : '提取路径失败。');
    }
  }

  return (
    <Crn3DContext.Provider value={use2DThumbs3D}>
      <div className={`wb-crn-shell wb-view-enter ${expanded ? 'is-expanded' : ''}`}>
        <div className="wb-canvas-topbar">
          <div className="wb-crn-controls">
            <div className="sim-segment wb-dim-toggle" role="tablist" aria-label="CRN 空间视图">
              <button
                type="button"
                role="tab"
                aria-selected={renderMode === '3d'}
                aria-pressed={renderMode === '3d'}
                onClick={() => setRenderMode('3d')}
              >
                <Orbit size={13} />
                3D 反应网络
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={renderMode === '2d'}
                aria-pressed={renderMode === '2d'}
                onClick={() => setRenderMode('2d')}
              >
                <Network size={13} />
                2D 拓扑
              </button>
            </div>

            <div className="sim-segment">
              <button
                type="button"
                aria-pressed={scope === 'active'}
                onClick={() => setScope('active')}
              >
                {activeTarget?.name}（{activeTarget?.routes.length ?? 1} 路线）
              </button>
              {targets.length > 1 && (
                <button
                  type="button"
                  aria-pressed={scope === 'all'}
                  onClick={() => setScope('all')}
                >
                  <Layers3 size={13} />
                  跨目标合图 ({targets.length})
                </button>
              )}
            </div>
            <button
              type="button"
              className="sim-btn"
              title={showAll ? '折叠备选路线，仅展示首条主干' : '展开全部候选合成路径'}
              onClick={() => setShowAll((v) => !v)}
            >
              {showAll ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
              {showAll ? '仅看主干' : '全部路线'}
            </button>
            {expandedIds.length > 0 && !showAll && (
              <button type="button" className="sim-btn" onClick={() => setExpandedIds([])}>
                <RotateCcw size={13} />
                收起
              </button>
            )}
          </div>

          <div className="wb-crn-stats">
            {renderMode === '2d' && (
              <div className="sim-segment wb-dim-toggle">
                <button
                  type="button"
                  aria-pressed={use2DThumbs3D}
                  onClick={() => setUse2DThumbs3D(true)}
                >
                  <Box size={12} /> 3D
                </button>
                <button
                  type="button"
                  aria-pressed={!use2DThumbs3D}
                  onClick={() => setUse2DThumbs3D(false)}
                >
                  <Atom size={12} /> 2D
                </button>
              </div>
            )}
            <span>
              {visible.moleculeIds.size} 分子 · {visible.reactionIds.size} 反应 · {visibleHubs.length} 枢纽
            </span>
            {pickedIds.length > 0 && (
              <button
                type="button"
                className="sim-btn primary"
                onClick={() =>
                  triggerExtract(
                    activeTargetId,
                    pickedIds,
                    `CRN 自选路径 (${pickedIds.length} 步)`,
                  )
                }
              >
                <GitBranchPlus size={13} />
                提取所选 ({pickedIds.length})
              </button>
            )}
          </div>
        </div>

        {/* Non-Occluding Scientific Coordinate Legend & Quick Lens Sub-Bar */}
        <div className="wb-crn-subbar" role="toolbar" aria-label="反应网络坐标图例与分析透镜">
          <div className="wb-crn-legend-inline">
            <span className="wb-crn-axis-tag">
              {renderMode === '3d' ? 'X 合成步序（左→右） · Z 并行候选路线' : '二分有向无环图（左→右）'}
            </span>
            <span className="wb-crn-key">
              <i className="k-dot feed" />
              前体
            </span>
            <span className="wb-crn-key">
              <i className="k-dot hub" />
              共用枢纽
            </span>
            <span className="wb-crn-key">
              <i className="k-dot target" />
              目标产物
            </span>
            <span className="wb-crn-key">
              <i className="k-chev" />
              反应超边
            </span>
          </div>

          <div className="wb-crn-subactions">
            {renderMode === '3d' && (
              <div className="sim-segment wb-dim-toggle" role="group" aria-label="三维投影视角">
                <button
                  type="button"
                  aria-pressed={camPreset === 'oblique'}
                  title="立体路线分层视角"
                  onClick={() => setCamPreset('oblique')}
                >
                  <Compass size={11} />
                  立体
                </button>
                <button
                  type="button"
                  aria-pressed={camPreset === 'front'}
                  title="正视合成反应式平面 (X-Y)"
                  onClick={() => setCamPreset('front')}
                >
                  正视
                </button>
                <button
                  type="button"
                  aria-pressed={camPreset === 'top'}
                  title="俯视并行候选路线层 (X-Z)"
                  onClick={() => setCamPreset('top')}
                >
                  俯视
                </button>
              </div>
            )}

            {renderMode === '3d' && topHub && (
              <button
                type="button"
                className={`wb-lens-chip hub ${spotlightHubId === topHub.id ? 'is-active' : ''}`}
                onClick={() => {
                  if (spotlightHubId === topHub.id) {
                    setSpotlightHubId(null);
                    setSelectedMolId(null);
                  } else {
                    setSelectedRxnId(null);
                    setSelectedMolId(topHub.id);
                    setSpotlightHubId(topHub.id);
                  }
                }}
              >
                <Sparkles size={11} />
                {spotlightHubId === topHub.id ? '取消枢纽聚焦' : `枢纽聚焦 (${topHub.name})`}
              </button>
            )}

            <button
              type="button"
              className={`wb-lens-chip drill ${failedRxnId ? 'is-active' : ''}`}
              title="模拟单步反应断链并自动检索上游枢纽绕行 Plan-B"
              onClick={handleRunAutoDrill}
            >
              <Zap size={11} />
              {failedRxnId ? '切换断链步' : '断链容错推演'}
            </button>
          </div>
        </div>

        {planB && (
          <div className={`wb-planb-banner ${planB.hasPlanB ? 'ok' : 'none'}`} role="status">
            <Flame size={15} />
            <div>
              {planB.hasPlanB ? (
                <>
                  <strong>
                    断链容错推演（{planBTarget?.name}）· 已切出 Plan-B 绕行路线「{planB.planBRouteName}」
                  </strong>
                  <p>
                    假设步骤「{crn.reactions[planB.failedReactionId]?.name}」受阻，可经由共用节点「
                    {planB.escapeHubId ? crn.molecules[planB.escapeHubId]?.name : '起始原料'}」切换至替代通路（{planB.escapeReactionIds.length} 步）。
                  </p>
                </>
              ) : (
                <>
                  <strong>断链容错推演（{planBTarget?.name}）· 单点必经步骤预警</strong>
                  <p>
                    步骤「{crn.reactions[planB.failedReactionId]?.name}」为当前候选路线共同依赖的必经转化，无现成绕行路线，建议回沙盘增补替代前体。
                  </p>
                </>
              )}
            </div>
            <div className="wb-planb-actions">
              {planB.hasPlanB && (
                <button
                  type="button"
                  className="sim-btn primary"
                  onClick={() =>
                    triggerExtract(
                      planBTargetId,
                      planB.escapeReactionIds,
                      `Plan-B · ${planB.planBRouteName}`,
                    )
                  }
                >
                  <Sparkles size={13} />
                  提取 Plan-B 为分支
                </button>
              )}
              <button
                type="button"
                className="sim-btn"
                onClick={() => {
                  setFailedRxnId(null);
                  setSelectedRxnId(null);
                }}
              >
                退出推演
              </button>
            </div>
          </div>
        )}

        {notice && (
          <p className="wb-field-err wb-crn-notice" role="alert">
            {notice}
          </p>
        )}

        <div className="wb-flow-host">
          {renderMode === '3d' ? (
            <Crn3DCanvas
              crn={crn}
              targets={targets}
              visibleMoleculeIds={visible.moleculeIds}
              visibleReactionIds={visible.reactionIds}
              hiddenNeighborCount={visible.hiddenNeighborCount}
              planB={planB}
              failedRxnId={failedRxnId}
              pickedIds={pickedIds}
              selectedMolId={selectedMolId}
              selectedRxnId={selectedRxnId}
              spotlightHubId={spotlightHubId}
              camPreset={camPreset}
              expanded={expanded}
              onChangePreset={setCamPreset}
              onToggleExpand={handleToggleExpand}
              onSelectMol={setSelectedMolId}
              onSelectRxn={setSelectedRxnId}
              onSpotlightHub={setSpotlightHubId}
              onSimulateFail={handleSimulateFail}
              onTogglePick={handleTogglePick}
              onExpandMol={handleExpandMol}
              onFallback2D={handleFallback2D}
            />
          ) : (
            <Crn2DCanvas
              crn={crn}
              visible={visible}
              planB={planB}
              failedRxnId={failedRxnId}
              pickedIds={pickedIds}
              selectedRxnId={selectedRxnId}
              expanded={expanded}
              scope={scope}
              showAll={showAll}
              onSelectRxn={setSelectedRxnId}
              onExpandMol={handleExpandMol}
              onSimulateFail={handleSimulateFail}
              onTogglePick={handleTogglePick}
              onToggleExpand={handleToggleExpand}
            />
          )}
        </div>

        <footer className="wb-canvas-footer">
          <span className="wb-foot-hint">
            {renderMode === '3d'
              ? '左键拖拽旋转 · 右键拖拽（或 Shift+拖拽）平移 · 滚轮缩放 · 单击分子或反应超边检视化学计量与度分布，右键反应超边模拟断链'
              : '零重叠二分排布 · 悬停聚光上下游链路 · 点击「+ 展开备选」渐进扩展 · 右键反应触发 Plan-B'}
          </span>
        </footer>
      </div>
    </Crn3DContext.Provider>
  );
}
