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
  AlertTriangle,
  Atom,
  Ban,
  Box,
  ChevronLeft,
  ChevronRight,
  Edit3,
  Expand,
  Flame,
  FlaskConical,
  GitBranchPlus,
  LayoutGrid,
  Lock,
  Map as MapIcon,
  Maximize2,
  Minimize2,
  Minus,
  MoveHorizontal,
  MoveVertical,
  Pause,
  Play,
  Plus,
  Redo2,
  Scissors,
  ShieldAlert,
  ShoppingCart,
  SlidersHorizontal,
  Sparkles,
  Star,
  Thermometer,
  Undo2,
  Wrench,
} from 'lucide-react';
import type { StepEvidence } from '../../evidence/types';
import { MoleculeView } from '../../components/MoleculeView';
import { InspectMolecule } from '../../spatial/InspectMolecule';
import { formatConditionSummary } from './adapter';
import { humanizePatentCondition } from './chemical-lexicon';
import { computeBipartitePositions } from './layout-engine';
import { molecularFormula, molecularWeight } from './metrics';
import type {
  BrokenLink,
  DiagnosticSeverity,
  MoleculeNode as WbMolecule,
  PrecheckIssue,
  ReactionNode as WbReaction,
  ScaleAlert,
  WorkbenchGraph,
} from './types';

const Thumbnail = lazy(() => import('../../spatial/Thumbnail'));
const Use3DContext = createContext(true);
const SpotlightContext = createContext<Set<string> | null>(null);

export type CanvasSelection =
  | { kind: 'molecule'; id: string }
  | { kind: 'reaction'; id: string }
  | { kind: 'broken'; id: string }
  | null;

interface MolActions {
  onEdit: (id: string) => void;
  onPrune: (id: string) => void;
  onMarkStarting: (id: string) => void;
  onInsertBefore: (id: string) => void;
  onInsertAfter: (id: string) => void;
  onBlacklist: (id: string) => void;
}

interface RxnActions {
  onEdit: (id: string) => void;
  onToggleManual: (id: string) => void;
  onSaveFavorite: (id: string) => void;
}

interface MolFlowData extends Record<string, unknown> {
  molecule: WbMolecule;
  direction: 'LR' | 'TB';
  severity: DiagnosticSeverity | null;
  issueCount: number;
  blacklisted: boolean;
  batchHit: boolean;
  stockVerified: boolean | null;
  actions: MolActions;
}

interface RxnFlowData extends Record<string, unknown> {
  reaction: WbReaction;
  direction: 'LR' | 'TB';
  severity: DiagnosticSeverity | null;
  alertCount: number;
  isPg: boolean;
  batchHit: boolean;
  alertPing: boolean;
  evidence: StepEvidence | null;
  actions: RxnActions;
}

interface BrokenFlowData extends Record<string, unknown> {
  link: BrokenLink;
  direction: 'LR' | 'TB';
  onResolve: (id: string) => void;
}

type WbMolFlowNode = Node<MolFlowData, 'wbMolecule'>;
type WbRxnFlowNode = Node<RxnFlowData, 'wbReaction'>;
type WbBrokenFlowNode = Node<BrokenFlowData, 'wbBroken'>;
type AnyFlowNode = WbMolFlowNode | WbRxnFlowNode | WbBrokenFlowNode;

const ROLE_LABELS = { target: '目标分子', intermediate: '关键中间体', starting: '外购起点' };

/** Runs fitView ONLY after ReactFlow v12 confirms all nodes are measured (zero vanishing!). */
function AutoFitCanvas({ trigger }: { trigger: string }) {
  const nodesInitialized = useNodesInitialized();
  const { fitView } = useReactFlow();
  const lastFitted = useRef('');

  useEffect(() => {
    if (!nodesInitialized || lastFitted.current === trigger) return;
    lastFitted.current = trigger;
    const id = requestAnimationFrame(() => {
      void fitView({ padding: 0.16, duration: 280 });
    });
    return () => cancelAnimationFrame(id);
  }, [nodesInitialized, trigger, fitView]);

  return null;
}

const StructureVisual = memo(function StructureVisual({ smiles }: { smiles: string }) {
  const use3d = useContext(Use3DContext);
  if (use3d) {
    return (
      <Suspense fallback={<MoleculeView smiles={smiles} width={182} height={96} suppressChiralText />}>
        <div className="wb-3d-thumb-wrap">
          <Thumbnail smiles={smiles} />
        </div>
      </Suspense>
    );
  }
  return <MoleculeView smiles={smiles} width={182} height={96} suppressChiralText />;
});

/** Dual-layer energy edge reading SpotlightContext directly (ZERO node state churn on hover!). */
function EnergyFlowEdge(props: EdgeProps) {
  const spotlight = useContext(SpotlightContext);
  const [path] = getSmoothStepPath({ ...props, borderRadius: 16 });
  const { id, source, target, markerEnd, style, data } = props;
  const tone = (data?.tone as string) || '#38e4cf';
  const dashed = Boolean(data?.dashed);
  const trace = data?.trace !== false;
  const isSpot = Boolean(spotlight && spotlight.has(source) && spotlight.has(target));
  const dimmed = Boolean(spotlight) && !isSpot;

  return (
    <g
      className={`wb-energy-edge ${isSpot ? 'is-spotlight' : ''}`}
      style={{ color: tone, opacity: dimmed ? 0.22 : 1 }}
    >
      {!dimmed && <path d={path} className="wb-edge-halo" fill="none" stroke={tone} />}
      <BaseEdge
        id={id}
        path={path}
        markerEnd={markerEnd}
        style={{
          stroke: tone,
          strokeWidth: isSpot ? 2.85 : 2.1,
          ...(dashed ? { strokeDasharray: '6 4' } : {}),
          ...style,
        }}
      />
      {trace && !dimmed && (
        <g className="wb-edge-particles" aria-hidden="true" pointerEvents="none">
          {[0, 1, 2].map((i) => (
            <circle
              key={i}
              r={(isSpot ? 4.1 : 3.2) - i * 0.7}
              fill={tone}
              style={{
                offsetPath: `path("${path}")`,
                animationDelay: `${i * 0.12}s`,
                animationDuration: isSpot ? '1.65s' : '2.9s',
                fillOpacity: 1 - i * 0.26,
              }}
            />
          ))}
        </g>
      )}
    </g>
  );
}

const edgeTypes = { energy: EnergyFlowEdge };

const BipartiteMoleculeNode = memo(function BipartiteMoleculeNode({
  id,
  data,
  selected,
}: NodeProps<WbMolFlowNode>) {
  const spotlight = useContext(SpotlightContext);
  const { molecule, direction, severity, issueCount, blacklisted, batchHit, stockVerified, actions } = data;
  const vertical = direction === 'TB';
  const formula = useMemo(() => molecularFormula(molecule.smiles), [molecule.smiles]);
  const mw = useMemo(() => molecularWeight(molecule.smiles), [molecule.smiles]);
  const isSpot = Boolean(spotlight?.has(id));
  const dimmed = Boolean(spotlight) && !isSpot;

  const cls = [
    'wb-node-mol',
    `role-${molecule.role}`,
    selected && 'is-selected',
    isSpot && 'is-spotlight',
    dimmed && 'is-dimmed',
    severity && `sev-${severity}`,
    blacklisted && 'is-blacklisted',
    batchHit && 'is-batch-hit',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={cls}>
      <NodeToolbar
        isVisible={Boolean(selected)}
        position={Position.Top}
        align={
          molecule.role === 'starting' ? 'start' : molecule.role === 'target' ? 'end' : 'center'
        }
        offset={10}
      >
        <div className="wb-float-bar" role="toolbar" aria-label="分子快捷操作">
          <button
            type="button"
            title="替换分子结构（支持 SMILES 与 Ketcher，双击节点也可打开）"
            onClick={(e) => {
              e.stopPropagation();
              actions.onEdit(molecule.id);
            }}
          >
            <Edit3 size={12} />
            改结构
          </button>
          {molecule.role === 'intermediate' && (
            <button
              type="button"
              title="设为直接外购起点并折叠上游合成步"
              onClick={(e) => {
                e.stopPropagation();
                actions.onMarkStarting(molecule.id);
              }}
            >
              <ShoppingCart size={12} />
              设外购
            </button>
          )}
          {molecule.role !== 'target' && (
            <button
              type="button"
              title="删除此节点并在上下游生成待桥接断链（快捷键 Delete）"
              onClick={(e) => {
                e.stopPropagation();
                actions.onPrune(molecule.id);
              }}
            >
              <Scissors size={12} />
              剪枝
            </button>
          )}
          <button
            type="button"
            title="在该分子上游插入新步骤或留空断链"
            onClick={(e) => {
              e.stopPropagation();
              actions.onInsertBefore(molecule.id);
            }}
          >
            <Plus size={12} />
            前插
          </button>
          {molecule.role !== 'target' && (
            <button
              type="button"
              title="在该分子下游插入新步骤或留空断链"
              onClick={(e) => {
                e.stopPropagation();
                actions.onInsertAfter(molecule.id);
              }}
            >
              <Plus size={12} />
              后插
            </button>
          )}
          <button
            type="button"
            className="danger"
            title="加入全局排除黑名单"
            onClick={(e) => {
              e.stopPropagation();
              actions.onBlacklist(molecule.id);
            }}
          >
            <Ban size={12} />
          </button>
        </div>
      </NodeToolbar>

      <Handle
        type="target"
        position={vertical ? Position.Top : Position.Left}
        isConnectable={false}
        className={molecule.role === 'starting' ? 'wb-handle-hidden' : 'wb-handle'}
      />
      <div className="wb-node-mol-head">
        <span className="wb-role-dot-label">
          <i className="wb-role-dot" />
          {ROLE_LABELS[molecule.role]}
        </span>
        {blacklisted ? (
          <em className="wb-node-tag danger">
            <Ban size={10} />
            黑名单
          </em>
        ) : issueCount > 0 ? (
          <em className={`wb-node-tag ${severity === 'error' ? 'danger' : 'warn'}`}>
            <AlertTriangle size={10} />
            {issueCount}
          </em>
        ) : molecule.role === 'starting' && stockVerified !== null ? (
          <em
            className={`wb-stock-pill ${stockVerified ? 'hit' : 'miss'}`}
            title={
              stockVerified
                ? '命中本机 PaRoutes v2 (n1+n5) 商业起始物参考库'
                : '未命中本机 PaRoutes v2 商业起始物参考库，建议核实供应商或继续向前逆推'
            }
          >
            {stockVerified ? 'PaRoutes 命中' : '非标起点'}
          </em>
        ) : formula ? (
          <code className="wb-formula-pill">{formula}</code>
        ) : null}
      </div>
      <div className="wb-node-mol-svg">
        <StructureVisual smiles={molecule.smiles} />
      </div>
      <div className="wb-node-mol-foot">
        <strong title={`${molecule.name} · ${molecule.smiles}`}>{molecule.name}</strong>
        {mw !== null && <span className="wb-mw-badge">MW {mw.toFixed(1)}</span>}
      </div>
      <Handle
        type="source"
        position={vertical ? Position.Bottom : Position.Right}
        isConnectable={false}
        className={molecule.role === 'target' ? 'wb-handle-hidden' : 'wb-handle'}
      />
    </div>
  );
});

const BipartiteReactionNode = memo(function BipartiteReactionNode({
  id,
  data,
  selected,
}: NodeProps<WbRxnFlowNode>) {
  const spotlight = useContext(SpotlightContext);
  const { reaction, direction, severity, alertCount, isPg, batchHit, alertPing, evidence, actions } = data;
  const vertical = direction === 'TB';
  const isManual = reaction.status === 'manual';
  const c = reaction.conditions;
  const isSpot = Boolean(spotlight?.has(id));
  const dimmed = Boolean(spotlight) && !isSpot;
  const hasExplicitCond =
    Boolean(c.catalyst.trim()) ||
    Boolean(c.solvent.trim()) ||
    c.temperatureC !== null ||
    Boolean(c.purification.trim());

  const patentPreview = useMemo(() => {
    if (!evidence || isManual) return null;
    const topPat = evidence.patents[0];
    const voted = evidence.predictions
      .map((p) => humanizePatentCondition(p.value))
      .filter(Boolean)
      .slice(0, 2);
    if (!topPat && !voted.length) return null;
    return {
      patentId: topPat?.id ?? evidence.predictions[0]?.sources[0] ?? 'USPTO',
      exact: topPat?.match === 'exact',
      simPct: topPat ? Math.round(topPat.similarity * 100) : 0,
      summary: voted.join(' · '),
      count: evidence.neighbors,
    };
  }, [evidence, isManual]);

  const cls = [
    'wb-node-rxn',
    isManual ? 'is-manual' : 'is-valid',
    selected && 'is-selected',
    isSpot && 'is-spotlight',
    dimmed && 'is-dimmed',
    severity && `sev-${severity}`,
    batchHit && 'is-batch-hit',
    alertPing && 'is-alert-ping',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={cls}>
      <NodeToolbar isVisible={Boolean(selected)} position={Position.Top} align="center" offset={10}>
        <div className="wb-float-bar" role="toolbar" aria-label="反应快捷操作">
          <button
            type="button"
            title="打开完整反应条件与修改历史（双击反应节点也可打开）"
            onClick={(e) => {
              e.stopPropagation();
              actions.onEdit(reaction.id);
            }}
          >
            <SlidersHorizontal size={12} />
            完整条件
          </button>
          <button
            type="button"
            title={isManual ? '恢复为标准化学步骤' : '标为蓝虚线人工经验步'}
            onClick={(e) => {
              e.stopPropagation();
              actions.onToggleManual(reaction.id);
            }}
          >
            <Wrench size={12} />
            {isManual ? '恢复标准' : '人工步'}
          </button>
          <button
            type="button"
            title="收藏到团队反应库供后续复用"
            onClick={(e) => {
              e.stopPropagation();
              actions.onSaveFavorite(reaction.id);
            }}
          >
            <Star size={12} />
            收藏
          </button>
        </div>
      </NodeToolbar>

      <Handle
        type="target"
        position={vertical ? Position.Top : Position.Left}
        isConnectable={false}
        className="wb-handle"
      />
      <div className="wb-node-rxn-head">
        <span className="wb-rxn-pill">
          <FlaskConical size={10} />
          {isManual ? `人工 · ${reaction.estimatedSteps}步` : '合成转化'}
        </span>
        {isPg && <span className="wb-rxn-pg">保护基</span>}
        {alertCount > 0 && (
          <span className={`wb-node-tag ${severity === 'error' ? 'danger' : 'warn'}`}>
            <ShieldAlert size={10} />
            {alertCount}
          </span>
        )}
      </div>
      <strong title={reaction.name}>{reaction.name}</strong>
      <div className="wb-node-rxn-chips">
        {c.catalyst && <span className="chip-cat">{c.catalyst}</span>}
        {c.solvent && <span className="chip-solv">{c.solvent}</span>}
        {c.temperatureC !== null && Number.isFinite(c.temperatureC) && (
          <span
            className={`chip-temp ${c.temperatureC <= -20 ? 'cryo' : c.temperatureC >= 120 ? 'hot' : ''}`}
          >
            <Thermometer size={9} />
            {c.temperatureC}℃
          </span>
        )}
        {c.purification && (
          <span className={`chip-pur ${/柱层析/.test(c.purification) ? 'warn' : ''}`}>
            {c.purification}
          </span>
        )}
        {!hasExplicitCond && (
          patentPreview ? (
            <span
              className="wb-rxn-patent-chip"
              title={`本机 USPTO 53.7万专利库命中 ${patentPreview.count} 篇近邻（首篇 ${patentPreview.patentId}，${patentPreview.exact ? '同结构记录' : `相似度 ${patentPreview.simPct}%`}）。单击节点可在右侧一键采纳并补全温度/纯化。`}
            >
              专利 {patentPreview.patentId}
              {patentPreview.summary ? ` · ${patentPreview.summary}` : ''}
            </span>
          ) : (
            <small className="wb-rxn-placeholder">
              {isManual ? reaction.manualNotes || '人工经验步' : '条件待补全 · 单击调参'}
            </small>
          )
        )}
        {!isManual && (!c.solvent.trim() || c.temperatureC === null || !c.purification.trim()) && hasExplicitCond && (
          <span className="wb-rxn-incomplete-chip" title="尚缺溶剂、反应温度或纯化方式中的至少一项">
            待补齐参数
          </span>
        )}
      </div>
      <i className="wb-rxn-meter" aria-hidden="true" />
      <Handle
        type="source"
        position={vertical ? Position.Bottom : Position.Right}
        isConnectable={false}
        className="wb-handle"
      />
    </div>
  );
});

const BipartiteBrokenNode = memo(function BipartiteBrokenNode({
  id,
  data,
  selected,
}: NodeProps<WbBrokenFlowNode>) {
  const spotlight = useContext(SpotlightContext);
  const vertical = data.direction === 'TB';
  const isSpot = Boolean(spotlight?.has(id));
  const dimmed = Boolean(spotlight) && !isSpot;
  return (
    <div
      className={[
        'wb-node-broken',
        selected && 'is-selected',
        isSpot && 'is-spotlight',
        dimmed && 'is-dimmed',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <NodeToolbar isVisible={Boolean(selected)} position={Position.Top} align="center" offset={10}>
        <div className="wb-float-bar" role="toolbar" aria-label="断链快捷操作">
          <button
            type="button"
            className="primary"
            onClick={(e) => {
              e.stopPropagation();
              data.onResolve(data.link.id);
            }}
          >
            <Sparkles size={12} />
            AI 局部桥接 / 人工经验步
          </button>
        </div>
      </NodeToolbar>

      <Handle
        type="target"
        position={vertical ? Position.Top : Position.Left}
        isConnectable={false}
        className="wb-handle danger"
      />
      <div className="wb-node-broken-head">
        <Flame size={13} />
        <strong>待桥接化学断链</strong>
      </div>
      <small title={data.link.reason}>{data.link.reason}</small>
      <em>双击启动 AI 定向桥接</em>
      <Handle
        type="source"
        position={vertical ? Position.Bottom : Position.Right}
        isConnectable={false}
        className="wb-handle danger"
      />
    </div>
  );
});

const nodeTypes = {
  wbMolecule: BipartiteMoleculeNode,
  wbReaction: BipartiteReactionNode,
  wbBroken: BipartiteBrokenNode,
};

function highestSeverity(list: DiagnosticSeverity[]): DiagnosticSeverity | null {
  if (list.includes('error')) return 'error';
  if (list.includes('warn')) return 'warn';
  if (list.includes('info')) return 'info';
  return null;
}

function layoutBipartite(params: {
  graph: WorkbenchGraph;
  direction: 'LR' | 'TB';
  issues: PrecheckIssue[];
  scaleAlerts: ScaleAlert[];
  pgReactionIds: Set<string>;
  stockMoleculeIds?: Set<string>;
  evidenceByRxnId?: Record<string, StepEvidence>;
  selection: CanvasSelection;
  pingedRxnIds: Set<string>;
  molActions: MolActions;
  rxnActions: RxnActions;
  onResolveBroken: (id: string) => void;
  highlightedNodeIds?: Set<string>;
  highlightedRxnIds?: Set<string>;
}): { nodes: AnyFlowNode[]; edges: Edge[] } {
  const {
    graph,
    direction,
    issues,
    scaleAlerts,
    pgReactionIds,
    stockMoleculeIds,
    evidenceByRxnId,
    selection,
    pingedRxnIds,
    molActions,
    rxnActions,
    onResolveBroken,
    highlightedNodeIds,
    highlightedRxnIds,
  } = params;

  const molSeverity = new Map<string, DiagnosticSeverity[]>();
  const molBlacklisted = new Set<string>();
  const rxnSeverity = new Map<string, DiagnosticSeverity[]>();

  for (const issue of issues) {
    if (issue.nodeId) {
      const arr = molSeverity.get(issue.nodeId) ?? [];
      arr.push(issue.severity);
      molSeverity.set(issue.nodeId, arr);
      if (issue.category === 'blacklist') molBlacklisted.add(issue.nodeId);
    }
    if (issue.reactionId) {
      const arr = rxnSeverity.get(issue.reactionId) ?? [];
      arr.push(issue.severity);
      rxnSeverity.set(issue.reactionId, arr);
    }
  }
  for (const alert of scaleAlerts) {
    if (alert.reactionId) {
      const arr = rxnSeverity.get(alert.reactionId) ?? [];
      arr.push(alert.severity);
      rxnSeverity.set(alert.reactionId, arr);
    }
  }

  const layoutInputs: { id: string; width: number; height: number; priority?: number }[] = [];
  const layoutEdges: { source: string; target: string }[] = [];
  const rawNodes: AnyFlowNode[] = [];
  const edges: Edge[] = [];

  for (const mol of Object.values(graph.molecules)) {
    const nid = `mol:${mol.id}`;
    const sevs = molSeverity.get(mol.id) ?? [];
    const width = mol.role === 'target' ? 236 : 222;
    const height = 192;

    layoutInputs.push({ id: nid, width, height, priority: mol.role === 'target' ? 3 : 1 });
    rawNodes.push({
      id: nid,
      type: 'wbMolecule',
      position: { x: 0, y: 0 },
      selected: selection?.kind === 'molecule' && selection.id === mol.id,
      data: {
        molecule: mol,
        direction,
        severity: highestSeverity(sevs),
        issueCount: sevs.length,
        blacklisted: molBlacklisted.has(mol.id),
        batchHit: Boolean(highlightedNodeIds?.has(mol.id)),
        stockVerified: stockMoleculeIds ? stockMoleculeIds.has(mol.id) : null,
        actions: molActions,
      },
    });
  }

  for (const rxn of Object.values(graph.reactions)) {
    const rid = `rxn:${rxn.id}`;
    const sevs = rxnSeverity.get(rxn.id) ?? [];
    const sev = highestSeverity(sevs);

    layoutInputs.push({ id: rid, width: 214, height: 126, priority: 1 });
    rawNodes.push({
      id: rid,
      type: 'wbReaction',
      position: { x: 0, y: 0 },
      selected: selection?.kind === 'reaction' && selection.id === rxn.id,
      data: {
        reaction: rxn,
        direction,
        severity: sev,
        alertCount: sevs.length,
        isPg:
          rxn.conditions.isProtectingGroup === true ||
          (rxn.conditions.isProtectingGroup === null && pgReactionIds.has(rxn.id)),
        batchHit: Boolean(highlightedRxnIds?.has(rxn.id)),
        alertPing: pingedRxnIds.has(rxn.id),
        evidence: evidenceByRxnId?.[rxn.id] ?? null,
        actions: rxnActions,
      },
    });

    const isManual = rxn.status === 'manual';
    const tone = isManual
      ? '#62a4ff'
      : sev === 'error'
        ? '#ff6b8d'
        : sev === 'warn'
          ? '#ffb862'
          : '#38e4cf';

    for (const inp of rxn.inputIds) {
      if (!graph.molecules[inp]) continue;
      const src = `mol:${inp}`;
      layoutEdges.push({ source: src, target: rid });
      edges.push({
        id: `${src}->${rid}`,
        source: src,
        target: rid,
        type: 'energy',
        data: { tone, dashed: isManual, trace: true },
        markerEnd: { type: MarkerType.ArrowClosed, color: tone, width: 14, height: 14 },
      });
    }
    if (graph.molecules[rxn.outputId]) {
      const dst = `mol:${rxn.outputId}`;
      layoutEdges.push({ source: rid, target: dst });
      edges.push({
        id: `${rid}->${dst}`,
        source: rid,
        target: dst,
        type: 'energy',
        data: { tone, dashed: isManual, trace: true },
        markerEnd: { type: MarkerType.ArrowClosed, color: tone, width: 14, height: 14 },
      });
    }
  }

  for (const link of Object.values(graph.brokenLinks)) {
    const bid = `brk:${link.id}`;
    layoutInputs.push({ id: bid, width: 204, height: 108, priority: 1 });
    rawNodes.push({
      id: bid,
      type: 'wbBroken',
      position: { x: 0, y: 0 },
      selected: selection?.kind === 'broken' && selection.id === link.id,
      data: { link, direction, onResolve: onResolveBroken },
    });
    for (const up of link.upstreamIds) {
      if (!graph.molecules[up]) continue;
      const src = `mol:${up}`;
      layoutEdges.push({ source: src, target: bid });
      edges.push({
        id: `${src}->${bid}`,
        source: src,
        target: bid,
        type: 'energy',
        data: { tone: '#ff6b8d', dashed: true, trace: true },
        markerEnd: { type: MarkerType.ArrowClosed, color: '#ff6b8d', width: 14, height: 14 },
      });
    }
    if (graph.molecules[link.downstreamId]) {
      const dst = `mol:${link.downstreamId}`;
      layoutEdges.push({ source: bid, target: dst });
      edges.push({
        id: `${bid}->${dst}`,
        source: bid,
        target: dst,
        type: 'energy',
        data: { tone: '#ff6b8d', dashed: true, trace: true },
        markerEnd: { type: MarkerType.ArrowClosed, color: '#ff6b8d', width: 14, height: 14 },
      });
    }
  }

  const posMap = computeBipartitePositions({
    nodes: layoutInputs,
    edges: layoutEdges,
    direction,
    ranksep: direction === 'LR' ? 118 : 108,
    nodesep: 62,
    minGap: 32,
  });

  const nodes = rawNodes.map((node) => ({
    ...node,
    position: posMap.get(node.id) ?? { x: 0, y: 0 },
  }));

  return { nodes, edges };
}

function OrbitalBackdrop() {
  return (
    <div className="wb-orbital-backdrop" aria-hidden="true">
      <svg viewBox="0 0 560 560" fill="none">
        <circle cx="280" cy="280" r="258" stroke="currentColor" strokeDasharray="1 10" strokeWidth="1" />
        <circle cx="280" cy="280" r="216" stroke="currentColor" opacity="0.45" strokeWidth="0.8" />
        <circle
          cx="280"
          cy="280"
          r="238"
          stroke="currentColor"
          strokeDasharray="28 158"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
        <g opacity="0.45">
          {Array.from({ length: 72 }, (_, i) => (
            <path
              key={i}
              transform={`rotate(${i * 5} 280 280)`}
              d={i % 6 === 0 ? 'M280 40v14' : 'M280 46v5'}
              stroke="currentColor"
            />
          ))}
        </g>
      </svg>
    </div>
  );
}

function CustomZoomControls({
  expanded,
  showMap,
  direction,
  onToggleExpand,
  onToggleMap,
  onToggleDirection,
  onResetLayout,
}: {
  expanded: boolean;
  showMap: boolean;
  direction: 'LR' | 'TB';
  onToggleExpand: () => void;
  onToggleMap: () => void;
  onToggleDirection: () => void;
  onResetLayout: () => void;
}) {
  const { zoomIn, zoomOut, fitView } = useReactFlow();
  const zoom = useStore((s) => Math.round(s.transform[2] * 100));

  return (
    <div className="wb-zoom-bar" role="toolbar" aria-label="画布视图控制">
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
        title={direction === 'LR' ? '切换为纵向拓扑' : '切换为横向拓扑'}
        onClick={onToggleDirection}
      >
        {direction === 'LR' ? <MoveVertical size={14} /> : <MoveHorizontal size={14} />}
      </button>
      <button type="button" title="一键重排无重叠布局" onClick={onResetLayout}>
        <LayoutGrid size={14} />
      </button>
      <button type="button" title="导航小地图" aria-pressed={showMap} onClick={onToggleMap}>
        <MapIcon size={14} />
      </button>
      <button
        type="button"
        title={expanded ? '退出全屏（Esc）' : '全屏展开画布'}
        aria-pressed={expanded}
        onClick={onToggleExpand}
      >
        {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
      </button>
    </div>
  );
}

const minimapColor = (node: Node) => {
  if (node.type === 'wbBroken') return 'rgba(255, 107, 141, 0.55)';
  if (node.type === 'wbReaction') return 'rgba(56, 228, 207, 0.34)';
  const role = (node.data as MolFlowData)?.molecule?.role;
  if (role === 'target') return 'rgba(139, 123, 244, 0.58)';
  if (role === 'starting') return 'rgba(76, 212, 192, 0.38)';
  return 'rgba(165, 148, 249, 0.42)';
};

const minimapStroke = (node: Node) => {
  if (node.type === 'wbBroken') return '#ff6b8d';
  if (node.type === 'wbReaction') return '#38e4cf';
  const role = (node.data as MolFlowData)?.molecule?.role;
  if (role === 'target') return '#a78bfa';
  if (role === 'starting') return '#38e4cf';
  return '#8b7bf4';
};

interface WorkbenchCanvasProps {
  branchName: string;
  graph: WorkbenchGraph;
  isBaseline: boolean;
  canUndo: boolean;
  canRedo: boolean;
  issues: PrecheckIssue[];
  scaleAlerts: ScaleAlert[];
  pgReactionIds: Set<string>;
  stockMoleculeIds?: Set<string>;
  evidenceByRxnId?: Record<string, StepEvidence>;
  highlightedNodeIds?: Set<string>;
  highlightedRxnIds?: Set<string>;
  selection: CanvasSelection;
  onSelect: (sel: CanvasSelection) => void;
  onUndo: () => void;
  onRedo: () => void;
  onForkFromBaseline: () => void;
  onEditMolecule: (molId: string) => void;
  onPruneMolecule: (molId: string) => void;
  onMarkStarting: (molId: string) => void;
  onInsertReaction: (molId: string, position: 'before' | 'after') => void;
  onBlacklistMolecule: (molId: string) => void;
  onEditReaction: (rxnId: string) => void;
  onToggleManual: (rxnId: string) => void;
  onSaveFavorite: (rxnId: string) => void;
  onResolveBroken: (brokenId: string) => void;
}

type ContextMenuState = {
  x: number;
  y: number;
  target: NonNullable<CanvasSelection>;
} | null;

function InnerCanvas(props: WorkbenchCanvasProps) {
  const {
    branchName,
    graph,
    isBaseline,
    canUndo,
    canRedo,
    issues,
    scaleAlerts,
    pgReactionIds,
    stockMoleculeIds,
    evidenceByRxnId,
    highlightedNodeIds,
    highlightedRxnIds,
    selection,
    onSelect,
    onUndo,
    onRedo,
    onForkFromBaseline,
    onEditMolecule,
    onPruneMolecule,
    onMarkStarting,
    onInsertReaction,
    onBlacklistMolecule,
    onEditReaction,
    onToggleManual,
    onSaveFavorite,
    onResolveBroken,
  } = props;

  const [use3d, setUse3d] = useState(true);
  const [direction, setDirection] = useState<'LR' | 'TB'>('LR');
  const [showMap, setShowMap] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [contextMenu, setContextMenu] = useState<ContextMenuState>(null);
  const [layoutNonce, setLayoutNonce] = useState(0);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [tourPlaying, setTourPlaying] = useState(false);
  const [tourIndex, setTourIndex] = useState(0);
  const [pingedRxnIds, setPingedRxnIds] = useState<Set<string>>(() => new Set());

  const hostRef = useRef<HTMLDivElement>(null);
  const prevAlertIdsRef = useRef<Set<string>>(new Set());
  const { fitView } = useReactFlow();

  // Keep latest callbacks in ref so ReactFlow nodes NEVER rebuild when parent re-renders
  const propsRef = useRef(props);
  propsRef.current = props;

  const molActions = useMemo<MolActions>(
    () => ({
      onEdit: (id) => propsRef.current.onEditMolecule(id),
      onPrune: (id) => propsRef.current.onPruneMolecule(id),
      onMarkStarting: (id) => propsRef.current.onMarkStarting(id),
      onInsertBefore: (id) => propsRef.current.onInsertReaction(id, 'before'),
      onInsertAfter: (id) => propsRef.current.onInsertReaction(id, 'after'),
      onBlacklist: (id) => propsRef.current.onBlacklistMolecule(id),
    }),
    [],
  );

  const rxnActions = useMemo<RxnActions>(
    () => ({
      onEdit: (id) => propsRef.current.onEditReaction(id),
      onToggleManual: (id) => propsRef.current.onToggleManual(id),
      onSaveFavorite: (id) => propsRef.current.onSaveFavorite(id),
    }),
    [],
  );

  const stableResolveBroken = useCallback((id: string) => propsRef.current.onResolveBroken(id), []);

  useEffect(() => {
    const current = new Set(
      scaleAlerts.map((a) => a.reactionId).filter((id): id is string => Boolean(id)),
    );
    const newlyAdded = [...current].filter((id) => !prevAlertIdsRef.current.has(id));
    prevAlertIdsRef.current = current;
    if (newlyAdded.length) {
      setPingedRxnIds(new Set(newlyAdded));
      const t = setTimeout(() => setPingedRxnIds(new Set()), 950);
      return () => clearTimeout(t);
    }
  }, [scaleAlerts]);

  const timelineSteps = useMemo(() => {
    const rxnSev = new Map<string, DiagnosticSeverity>();
    for (const a of scaleAlerts) {
      if (a.reactionId && (a.severity === 'error' || !rxnSev.has(a.reactionId))) {
        rxnSev.set(a.reactionId, a.severity);
      }
    }
    for (const i of issues) {
      if (i.reactionId && (i.severity === 'error' || !rxnSev.has(i.reactionId))) {
        rxnSev.set(i.reactionId, i.severity);
      }
    }

    const distFromTarget = new Map<string, number>();
    const q: string[] = [graph.targetId];
    distFromTarget.set(graph.targetId, 0);
    while (q.length) {
      const mid = q.shift()!;
      const d = distFromTarget.get(mid) ?? 0;
      for (const r of Object.values(graph.reactions)) {
        if (r.outputId !== mid) continue;
        for (const inp of r.inputIds) {
          if (!distFromTarget.has(inp) || (distFromTarget.get(inp) ?? 0) < d + 1) {
            distFromTarget.set(inp, d + 1);
            q.push(inp);
          }
        }
      }
    }

    const ordered: {
      kind: 'reaction' | 'broken';
      id: string;
      label: string;
      status: 'valid' | 'warn' | 'error' | 'manual' | 'broken';
      summary: string;
    }[] = [];

    const rxnList = Object.values(graph.reactions).sort(
      (a, b) =>
        (distFromTarget.get(b.outputId) ?? 0) - (distFromTarget.get(a.outputId) ?? 0) ||
        a.id.localeCompare(b.id),
    );

    rxnList.forEach((r) => {
      const sev = rxnSev.get(r.id);
      ordered.push({
        kind: 'reaction',
        id: r.id,
        label: r.name,
        summary: formatConditionSummary(r.conditions),
        status:
          r.status === 'manual'
            ? 'manual'
            : sev === 'error'
              ? 'error'
              : sev === 'warn'
                ? 'warn'
                : 'valid',
      });
    });
    Object.values(graph.brokenLinks).forEach((b) => {
      ordered.push({
        kind: 'broken',
        id: b.id,
        label: '待桥接断链',
        summary: b.reason,
        status: 'broken',
      });
    });
    return ordered;
  }, [graph, scaleAlerts, issues]);

  const activeTourStep =
    tourPlaying && timelineSteps.length > 0
      ? timelineSteps[tourIndex % timelineSteps.length]
      : null;

  // Neighborhood spotlight passed via Context (ZERO flowNodes mutation on hover!)
  const spotlightSet = useMemo(() => {
    const focusId = activeTourStep
      ? activeTourStep.kind === 'broken'
        ? `brk:${activeTourStep.id}`
        : `rxn:${activeTourStep.id}`
      : hoveredNodeId;
    if (!focusId) return null;

    const set = new Set<string>([focusId]);
    if (focusId.startsWith('rxn:')) {
      const r = graph.reactions[focusId.slice(4)];
      if (r) {
        r.inputIds.forEach((id) => set.add(`mol:${id}`));
        set.add(`mol:${r.outputId}`);
      }
    } else if (focusId.startsWith('brk:')) {
      const b = graph.brokenLinks[focusId.slice(4)];
      if (b) {
        b.upstreamIds.forEach((id) => set.add(`mol:${id}`));
        set.add(`mol:${b.downstreamId}`);
      }
    } else if (focusId.startsWith('mol:')) {
      const mid = focusId.slice(4);
      for (const r of Object.values(graph.reactions)) {
        if (r.inputIds.includes(mid) || r.outputId === mid) {
          set.add(`rxn:${r.id}`);
          r.inputIds.forEach((id) => set.add(`mol:${id}`));
          set.add(`mol:${r.outputId}`);
        }
      }
      for (const b of Object.values(graph.brokenLinks)) {
        if (b.upstreamIds.includes(mid) || b.downstreamId === mid) {
          set.add(`brk:${b.id}`);
          b.upstreamIds.forEach((id) => set.add(`mol:${id}`));
          set.add(`mol:${b.downstreamId}`);
        }
      }
    }
    return set;
  }, [activeTourStep, hoveredNodeId, graph]);

  const { nodes: computedNodes, edges } = useMemo(
    () =>
      layoutBipartite({
        graph,
        direction,
        issues,
        scaleAlerts,
        pgReactionIds,
        stockMoleculeIds,
        evidenceByRxnId,
        selection,
        pingedRxnIds,
        molActions,
        rxnActions,
        onResolveBroken: stableResolveBroken,
        highlightedNodeIds,
        highlightedRxnIds,
      }),
    [
      graph,
      direction,
      issues,
      scaleAlerts,
      pgReactionIds,
      stockMoleculeIds,
      evidenceByRxnId,
      selection,
      pingedRxnIds,
      molActions,
      rxnActions,
      stableResolveBroken,
      highlightedNodeIds,
      highlightedRxnIds,
    ],
  );

  const [flowNodes, setFlowNodes, onNodesChange] = useNodesState<AnyFlowNode>(computedNodes);

  const topologyKey = useMemo(
    () =>
      [
        direction,
        Object.keys(graph.molecules).sort().join(','),
        Object.keys(graph.reactions).sort().join(','),
        Object.keys(graph.brokenLinks).sort().join(','),
        layoutNonce,
      ].join('|'),
    [graph, direction, layoutNonce],
  );

  const lastTopologyRef = useRef(topologyKey);

  useEffect(() => {
    const topologyChanged = lastTopologyRef.current !== topologyKey;
    lastTopologyRef.current = topologyKey;
    if (topologyChanged) {
      setFlowNodes(computedNodes);
    } else {
      setFlowNodes((prev) => {
        const prevMap = new Map(prev.map((n) => [n.id, n]));
        return computedNodes.map((next) => {
          const old = prevMap.get(next.id);
          // Preserve ReactFlow v12 `measured` & `position` (zero flicker/re-measure!)
          return old ? ({ ...old, data: next.data, selected: next.selected } as AnyFlowNode) : next;
        });
      });
    }
  }, [computedNodes, topologyKey, setFlowNodes]);

  const focusStepCluster = useCallback(
    (step: (typeof timelineSteps)[number]) => {
      const ids: { id: string }[] = [];
      if (step.kind === 'reaction') {
        const r = graph.reactions[step.id];
        ids.push({ id: `rxn:${step.id}` });
        if (r) {
          r.inputIds.forEach((m) => ids.push({ id: `mol:${m}` }));
          ids.push({ id: `mol:${r.outputId}` });
        }
      } else {
        const b = graph.brokenLinks[step.id];
        ids.push({ id: `brk:${step.id}` });
        if (b) {
          b.upstreamIds.forEach((m) => ids.push({ id: `mol:${m}` }));
          ids.push({ id: `mol:${b.downstreamId}` });
        }
      }
      void fitView({ nodes: ids, padding: 0.34, maxZoom: 1.22, duration: 380 });
    },
    [graph, fitView],
  );

  useEffect(() => {
    if (!tourPlaying || !timelineSteps.length) return;
    const step = timelineSteps[tourIndex % timelineSteps.length];
    onSelect(
      step.kind === 'broken' ? { kind: 'broken', id: step.id } : { kind: 'reaction', id: step.id },
    );
    focusStepCluster(step);

    const timer = setTimeout(() => {
      setTourIndex((i) => (i + 1) % timelineSteps.length);
    }, 2600);
    return () => clearTimeout(timer);
  }, [tourPlaying, tourIndex, timelineSteps, onSelect, focusStepCluster]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const el = document.activeElement;
      const typing =
        el instanceof HTMLInputElement ||
        el instanceof HTMLTextAreaElement ||
        el instanceof HTMLSelectElement ||
        (el instanceof HTMLElement && el.isContentEditable);
      if (typing) return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          if (canRedo) onRedo();
        } else if (canUndo) {
          onUndo();
        }
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y' && canRedo) {
        e.preventDefault();
        onRedo();
        return;
      }
      if (e.key === 'Escape') {
        if (tourPlaying) setTourPlaying(false);
        else if (contextMenu) setContextMenu(null);
        else if (expanded) setExpanded(false);
        else if (selection) onSelect(null);
        return;
      }
      if (
        (e.key === 'Delete' || e.key === 'Backspace') &&
        selection?.kind === 'molecule' &&
        selection.id !== graph.targetId
      ) {
        e.preventDefault();
        onPruneMolecule(selection.id);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    canUndo,
    canRedo,
    onUndo,
    onRedo,
    tourPlaying,
    contextMenu,
    expanded,
    selection,
    onSelect,
    graph.targetId,
    onPruneMolecule,
  ]);

  const parseNodeId = useCallback((id: string): CanvasSelection => {
    if (id.startsWith('mol:')) return { kind: 'molecule', id: id.slice(4) };
    if (id.startsWith('rxn:')) return { kind: 'reaction', id: id.slice(4) };
    if (id.startsWith('brk:')) return { kind: 'broken', id: id.slice(4) };
    return null;
  }, []);

  const selectedMol = selection?.kind === 'molecule' ? graph.molecules[selection.id] : null;
  const selectedRxn = selection?.kind === 'reaction' ? graph.reactions[selection.id] : null;
  const ctxMol =
    contextMenu?.target.kind === 'molecule' ? graph.molecules[contextMenu.target.id] : null;
  const ctxRxn =
    contextMenu?.target.kind === 'reaction' ? graph.reactions[contextMenu.target.id] : null;
  const ctxBroken =
    contextMenu?.target.kind === 'broken' ? graph.brokenLinks[contextMenu.target.id] : null;

  return (
    <Use3DContext.Provider value={use3d}>
      <SpotlightContext.Provider value={spotlightSet}>
        <div
          ref={hostRef}
          className={`wb-canvas-shell wb-view-enter ${expanded ? 'is-expanded' : ''}`}
          onClick={() => contextMenu && setContextMenu(null)}
        >
          <div className="wb-canvas-topbar">
            <div className="wb-canvas-title">
              <span className="sim-live" />
              <strong>{branchName}</strong>
              {isBaseline && (
                <span className="wb-readonly-chip" title="任意编辑操作将自动克隆为新分支，绝不破坏 Baseline">
                  <Lock size={11} />
                  只读基准
                </span>
              )}
            </div>

            <div className="wb-canvas-legend">
              <span>
                <i className="leg valid" />
                合法
              </span>
              <span>
                <i className="leg warn" />
                警告
              </span>
              <span>
                <i className="leg broken" />
                断链
              </span>
              <span>
                <i className="leg manual" />
                人工步
              </span>
            </div>

            <div className="wb-canvas-tools">
              <div className="sim-segment wb-dim-toggle" role="group" aria-label="分子渲染模式">
                <button
                  type="button"
                  aria-pressed={use3d}
                  title="三维球棍构象渲染"
                  onClick={() => setUse3d(true)}
                >
                  <Box size={13} />
                  3D
                </button>
                <button
                  type="button"
                  aria-pressed={!use3d}
                  title="二维结构键线渲染"
                  onClick={() => setUse3d(false)}
                >
                  <Atom size={13} />
                  2D
                </button>
              </div>
              {isBaseline ? (
                <button type="button" className="sim-btn primary" onClick={onForkFromBaseline}>
                  <GitBranchPlus size={14} />
                  派生分支
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="sim-btn"
                    disabled={!canUndo}
                    onClick={onUndo}
                    title="撤销（⌘/Ctrl + Z）"
                  >
                    <Undo2 size={14} />
                  </button>
                  <button
                    type="button"
                    className="sim-btn"
                    disabled={!canRedo}
                    onClick={onRedo}
                    title="重做（⌘/Ctrl + Shift + Z）"
                  >
                    <Redo2 size={14} />
                  </button>
                </>
              )}
            </div>
          </div>

          {activeTourStep && (
            <div className="wb-tour-banner" key={`${tourIndex}:${activeTourStep.id}`}>
              <span className="wb-tour-badge">
                步骤 {(tourIndex % timelineSteps.length) + 1} / {timelineSteps.length}
              </span>
              <strong>{activeTourStep.label}</strong>
              <span className="wb-tour-summary">{activeTourStep.summary}</span>
              <i className="wb-tour-progress" aria-hidden="true" />
            </div>
          )}

          <div className="wb-flow-host">
            <OrbitalBackdrop />
            <ReactFlow
              nodes={flowNodes}
              edges={edges}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              onNodesChange={onNodesChange}
              minZoom={0.25}
              maxZoom={1.85}
              nodesDraggable
              nodesConnectable={false}
              onPaneClick={() => {
                setTourPlaying(false);
                setContextMenu(null);
                onSelect(null);
              }}
              onMoveStart={() => setContextMenu(null)}
              onNodeMouseEnter={(_, node) => setHoveredNodeId(node.id)}
              onNodeMouseLeave={() => setHoveredNodeId(null)}
              onNodeClick={(_, node) => {
                setTourPlaying(false);
                setContextMenu(null);
                onSelect(parseNodeId(node.id));
              }}
              onNodeDoubleClick={(_, node) => {
                setTourPlaying(false);
                setContextMenu(null);
                const target = parseNodeId(node.id);
                if (!target) return;
                onSelect(target);
                if (target.kind === 'molecule') onEditMolecule(target.id);
                else if (target.kind === 'reaction') onEditReaction(target.id);
                else if (target.kind === 'broken') onResolveBroken(target.id);
              }}
              onNodeContextMenu={(event, node) => {
                event.preventDefault();
                setTourPlaying(false);
                const target = parseNodeId(node.id);
                if (!target || !hostRef.current) return;
                onSelect(target);
                const rect = hostRef.current.getBoundingClientRect();
                const x = Math.min(rect.width - 196, Math.max(12, event.clientX - rect.left));
                const y = Math.min(rect.height - 210, Math.max(48, event.clientY - rect.top));
                setContextMenu({ x, y, target });
              }}
            >
              <AutoFitCanvas trigger={`${topologyKey}|${expanded}`} />
              <Background variant={BackgroundVariant.Dots} gap={22} size={1} color="var(--line)" />
              {showMap && (
                <MiniMap
                  className="wb-minimap"
                  position="bottom-right"
                  pannable
                  zoomable
                  nodeBorderRadius={5}
                  nodeStrokeWidth={2}
                  nodeColor={minimapColor}
                  nodeStrokeColor={minimapStroke}
                  maskColor="rgba(10, 14, 28, 0.48)"
                />
              )}
              <CustomZoomControls
                expanded={expanded}
                showMap={showMap}
                direction={direction}
                onToggleExpand={() => setExpanded((v) => !v)}
                onToggleMap={() => setShowMap((v) => !v)}
                onToggleDirection={() => setDirection((d) => (d === 'LR' ? 'TB' : 'LR'))}
                onResetLayout={() => setLayoutNonce((n) => n + 1)}
              />
            </ReactFlow>

            {contextMenu && (
              <div
                className="wb-context-menu"
                style={{ left: contextMenu.x, top: contextMenu.y }}
                role="menu"
                onClick={(e) => e.stopPropagation()}
              >
                {ctxMol && (
                  <>
                    <div className="wb-ctx-title">{ctxMol.name}</div>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setContextMenu(null);
                        onEditMolecule(ctxMol.id);
                      }}
                    >
                      <Edit3 size={13} /> 替换分子结构
                    </button>
                    {ctxMol.role === 'intermediate' && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setContextMenu(null);
                          onMarkStarting(ctxMol.id);
                        }}
                      >
                        <ShoppingCart size={13} /> 设为直接外购（折叠上游）
                      </button>
                    )}
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setContextMenu(null);
                        onInsertReaction(ctxMol.id, 'before');
                      }}
                    >
                      <Plus size={13} /> 前置插入反应步
                    </button>
                    {ctxMol.role !== 'target' && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setContextMenu(null);
                          onInsertReaction(ctxMol.id, 'after');
                        }}
                      >
                        <Plus size={13} /> 后置插入反应步
                      </button>
                    )}
                    {ctxMol.role !== 'target' && (
                      <button
                        type="button"
                        role="menuitem"
                        className="danger"
                        onClick={() => {
                          setContextMenu(null);
                          onPruneMolecule(ctxMol.id);
                        }}
                      >
                        <Scissors size={13} /> 剪枝并生成断链 <em>Del</em>
                      </button>
                    )}
                    <button
                      type="button"
                      role="menuitem"
                      className="danger"
                      onClick={() => {
                        setContextMenu(null);
                        onBlacklistMolecule(ctxMol.id);
                      }}
                    >
                      <Ban size={13} /> 加入全局黑名单
                    </button>
                  </>
                )}

                {ctxRxn && (
                  <>
                    <div className="wb-ctx-title">{ctxRxn.name}</div>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setContextMenu(null);
                        onEditReaction(ctxRxn.id);
                      }}
                    >
                      <SlidersHorizontal size={13} /> 编辑完整反应条件
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setContextMenu(null);
                        onToggleManual(ctxRxn.id);
                      }}
                    >
                      <Wrench size={13} />{' '}
                      {ctxRxn.status === 'manual' ? '恢复为标准步骤' : '转为人工经验步'}
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setContextMenu(null);
                        onSaveFavorite(ctxRxn.id);
                      }}
                    >
                      <Star size={13} /> 收藏到团队反应库
                    </button>
                  </>
                )}

                {ctxBroken && (
                  <>
                    <div className="wb-ctx-title">未闭合化学断链</div>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setContextMenu(null);
                        onResolveBroken(ctxBroken.id);
                      }}
                    >
                      <Sparkles size={13} /> 启动 AI 局部桥接 / 人工步
                    </button>
                  </>
                )}
              </div>
            )}
          </div>

          {timelineSteps.length > 0 && (
            <div className="wb-step-strip" role="navigation" aria-label="合成步骤快速定位与步进演示">
              <div className="wb-tour-controls">
                <button
                  type="button"
                  className={`wb-tour-btn ${tourPlaying ? 'is-playing' : ''}`}
                  aria-pressed={tourPlaying}
                  title={tourPlaying ? '暂停自动步进演示' : '按合成顺序逐步演示与高亮'}
                  onClick={() => setTourPlaying((v) => !v)}
                >
                  {tourPlaying ? <Pause size={12} /> : <Play size={12} />}
                  {tourPlaying ? '暂停' : '步进演示'}
                </button>
                <button
                  type="button"
                  className="wb-tour-arrow"
                  title="上一步"
                  onClick={() => {
                    setTourPlaying(false);
                    const next = (tourIndex - 1 + timelineSteps.length) % timelineSteps.length;
                    setTourIndex(next);
                    const step = timelineSteps[next];
                    onSelect(
                      step.kind === 'broken'
                        ? { kind: 'broken', id: step.id }
                        : { kind: 'reaction', id: step.id },
                    );
                    focusStepCluster(step);
                  }}
                >
                  <ChevronLeft size={13} />
                </button>
                <button
                  type="button"
                  className="wb-tour-arrow"
                  title="下一步"
                  onClick={() => {
                    setTourPlaying(false);
                    const next = (tourIndex + 1) % timelineSteps.length;
                    setTourIndex(next);
                    const step = timelineSteps[next];
                    onSelect(
                      step.kind === 'broken'
                        ? { kind: 'broken', id: step.id }
                        : { kind: 'reaction', id: step.id },
                    );
                    focusStepCluster(step);
                  }}
                >
                  <ChevronRight size={13} />
                </button>
              </div>

              <div className="wb-step-pills">
                {timelineSteps.map((step, idx) => {
                  const active = selection?.kind === step.kind && selection.id === step.id;
                  return (
                    <button
                      key={`${step.kind}:${step.id}`}
                      type="button"
                      className={`wb-step-pill status-${step.status}`}
                      aria-pressed={active}
                      title={step.label}
                      onClick={() => {
                        setTourPlaying(false);
                        setTourIndex(idx);
                        const nextSel: NonNullable<CanvasSelection> =
                          step.kind === 'broken'
                            ? { kind: 'broken', id: step.id }
                            : { kind: 'reaction', id: step.id };
                        onSelect(nextSel);
                        focusStepCluster(step);
                      }}
                    >
                      <i className="wb-step-dot" />
                      <em>S{idx + 1}</em>
                      <span>{step.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <footer className="wb-canvas-footer">
            {selectedMol ? (
              <>
                <span className="wb-foot-info">
                  <strong>{selectedMol.name}</strong>
                  <code>{selectedMol.smiles}</code>
                </span>
                <InspectMolecule name={selectedMol.name} smiles={selectedMol.smiles} label="全屏 3D 观察" />
              </>
            ) : selectedRxn ? (
              <span className="wb-foot-info">
                <strong>{selectedRxn.name}</strong>
                <span>{formatConditionSummary(selectedRxn.conditions)} · 可在右侧栏免弹窗即时调参</span>
              </span>
            ) : (
              <span className="wb-foot-hint">
                悬停节点聚光上下游链路 · 点击「步进演示」自动巡航 · 双击编辑 · 右键手术菜单 · ⌘/Ctrl+Z 撤销
              </span>
            )}
          </footer>
        </div>
      </SpotlightContext.Provider>
    </Use3DContext.Provider>
  );
}

export function WorkbenchCanvas(props: WorkbenchCanvasProps) {
  return (
    <ReactFlowProvider>
      <InnerCanvas {...props} />
    </ReactFlowProvider>
  );
}
