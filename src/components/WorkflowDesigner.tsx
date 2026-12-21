import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from 'react';
import { Background, BackgroundVariant, Controls, Handle, MarkerType, MiniMap, NodeResizer, Position, ReactFlow, ReactFlowProvider, useNodesInitialized, useNodesState, useReactFlow, type Node, type NodeProps } from '@xyflow/react';
import { useShallow } from 'zustand/react/shallow';
import { Focus, Layers3, AlertCircle, ArrowLeft, Atom, Beaker, Check, CheckCircle2, ChevronDown, ChevronRight, Copy, Download, FileJson, FlaskConical, FolderOpen, GitBranch, GripVertical, LayoutGrid, Link2, LoaderCircle, PanelRightClose, Plus, Redo2, Save, Search, Settings2, ShieldCheck, Trash2, Undo2, Upload, X } from 'lucide-react';
import { Trace } from '../enterprise/Trace';
import {SavedEvidence} from '../evidence/Desk';
import { useWorkflow } from '../workflow/store';
import { useContinuity } from '../assistant/continuity';
import { workspacePosition } from '../workflow/session';
import { CarryReview, FocusBar, useEquipmentEditing } from './WorkflowContinuity';
import { BUILTIN_TEMPLATES, OPERATIONS, PLATFORMS, builtinTemplate, platformById } from '../workflow/catalog';
import { REVIEW_PLATFORM_ID, REVIEW_OPERATION_CODE, serializeWorkflow } from '../workflow/adapter';
import { readExperimentImport } from '../workflow/experiment-package';
import { WorkflowParameters, parameterId } from './WorkflowParameters';
import { connectionError, validateWorkflow } from '../workflow/validation';
import type { WorkflowDocument, WorkflowIssue, WorkflowNode, WorkflowNodeData } from '../workflow/types';
import { FieldCaption } from './ui/FieldCaption';
import { SelectField } from './ui/SelectField';
import { Modal } from './ui/Modal';
import { WorkflowOperationList } from './WorkflowOperationList';
import { InspectMolecule } from '../spatial/InspectMolecule';
import {AskHere,FormTrigger} from '../assistant/Trigger';
import { LabView } from '../lab/LabView';
import { LabLinks } from '../lab/LabLinks';
import { GalleryIndex, LabStart, LabGuide } from '../lab/Gallery';
import { labProjection, positionFromLab, readLabView, rememberLabView } from '../lab/workbench';
import PlatformSpace,{Apparatus} from './PlatformSpace';
import { arrangeWorkflow } from './workflow-layout';
import '@xyflow/react/dist/style.css';
import './workflow.css';
import './workflow-glass.css';

type FlowNode = Node<WorkflowNodeData, 'workflow'> & { sourceNode?: WorkflowNode };
const dragMime = 'application/synapse-workflow';
const fitOptions = { padding: 0.18, maxZoom: 1 };
type PlatformChildren = { count: number; width: number; height: number };
const emptyPlatform = { count: 0, width: 280, height: 220 };
const platformCache = new WeakMap<WorkflowNode[], Map<string, PlatformChildren>>();

function platformChildren(nodes: WorkflowNode[]) {
  const cached = platformCache.get(nodes);
  if (cached) return cached;
  const groups = new Map<string, PlatformChildren>();
  for (const node of nodes) {
    if (!node.parentId) continue;
    const group = groups.get(node.parentId) ?? { ...emptyPlatform };
    group.count++;
    group.width = Math.max(group.width, node.position.x + 248);
    group.height = Math.max(group.height, node.position.y + 148);
    groups.set(node.parentId, group);
  }
  platformCache.set(nodes, groups);
  return groups;
}

function WorkflowPlatformCard({ id, data, selected }: Pick<NodeProps<FlowNode>, 'id' | 'data' | 'selected'>) {
  const { count, width, height } = useWorkflow(useShallow((state) => platformChildren(state.document.nodes).get(id) ?? emptyPlatform));
  const review = data.platformId === REVIEW_PLATFORM_ID;
  return <div className={`wf-group-node tone-${data.platformId} ${selected ? 'is-selected' : ''}`}>
    <NodeResizer isVisible={selected} minWidth={width} minHeight={height} onResizeEnd={(_, size) => useWorkflow.getState().resizePlatform(id, size)}/>
    <div className="wf-group-title"><span>{review?<Atom size={16}/>:<FlaskConical size={16}/>}<strong>{data.operationName}</strong></span><small>{count} {review?'项评审':'个操作'}</small></div>
    {!count && (review ? <div className="wf-group-empty"><Atom size={23}/>暂无评审节点</div> :
      <div className="wf-group-empty"><Plus size={23}/><span>添加此平台的操作</span><small>{OPERATIONS.some((operation) => operation.platformId === data.platformId) ? '从操作库拖入，或在配置面板添加' : '等待操作定义'}</small></div>)}
    <div className="wf-group-label">{data.operationCode}</div>
  </div>;
}

const nodeTypes = { workflow: memo(function WorkflowNodeCard({ id, data, selected }: NodeProps<FlowNode>) {
  if (data.kind === 'platform') return <WorkflowPlatformCard id={id} data={data} selected={selected}/>;
  if (data.kind === 'start' || data.kind === 'end') return <div className={`wf-boundary wf-boundary--${data.kind} ${selected ? 'is-selected' : ''}`}>
    {data.kind === 'end' && <Handle type="target" position={Position.Top} aria-label="结束节点输入"/>}
    <span className="wf-boundary-dot"/><strong>{data.operationName}</strong>
    {data.kind === 'start' && <Handle type="source" position={Position.Bottom} aria-label="开始节点输出"/>}
  </div>;
  const review = data.operationCode === REVIEW_OPERATION_CODE;
  const status = data.parameters.reviewStatus;
  const checked = typeof data.parameters.confirmation === 'string' && data.parameters.confirmation.trim();
  const reviewState = status === 'checked' ? (checked ? '记录已核对' : '待补依据') : status === 'revise' ? '需补充资料' : '待核对';
  return <div className={`wf-node ${selected ? 'is-selected' : ''}`} data-review={review || undefined}>
    <Handle type="target" position={Position.Top} isConnectable aria-label="输入连接点"/>
    <div className="wf-node-platform"><span>{review?<Atom size={12}/>:<FlaskConical size={12}/>}{platformById(data.platformId)?.shortName ?? '未知平台'}</span><span className="wf-node-dot"/></div>
    <div className="wf-node-title"><span className="wf-node-icon">{review?<GitBranch size={18}/>:<Apparatus small code={data.operationCode}/>}</span><strong title={data.operationName}>{data.operationName}</strong></div>
    <div className="wf-node-meta"><span>{review ? reviewState : data.fields.length+' 项参数'}</span>{data.reactionId && <span><Link2 size={12}/>已关联反应</span>}</div>
    <Handle type="source" position={Position.Bottom} isConnectable aria-label="输出连接点"/>
  </div>;
}) };

export interface ParameterTarget { nodeId: string; field?: string; }
export interface WorkflowDesignerProps { returnToSpace?:()=>void; onGallery?:(open:boolean)=>void; scene: boolean; setScene:(scene:boolean)=>void; onBack: () => void; focusRequest?: ParameterTarget; active?: boolean; }


function focusParameter(target: ParameterTarget, heading: HTMLHeadingElement | null) {
  const field = target.field ? document.getElementById(parameterId(target.nodeId, target.field)) : null;
  const control = field ?? heading;
  control?.scrollIntoView({ block: field ? 'nearest' : 'start' });
  control?.focus({ preventScroll: true });
}

export const WorkflowDesigner = memo(function WorkflowDesigner(props: WorkflowDesignerProps) {
  return <ReactFlowProvider><WorkflowWorkspace {...props}/></ReactFlowProvider>;
});

function WorkflowWorkspace({ returnToSpace, onGallery, onBack, scene, setScene, focusRequest, active = true }: WorkflowDesignerProps) {
  const snapshot = useWorkflow(useShallow((state) => ({
    id: state.document.id, name: state.document.name, nodes: state.document.nodes, edges: state.document.edges,
    route: state.document.route, notices: state.document.notices, selectedNodeId: state.selectedNodeId, selectedEdgeId: state.selectedEdgeId,
    storageMessage: state.storageMessage, saved: !!state.lastSavedAt, unsaved: state.hasUnsavedChanges,
    canUndo: !!state.past.length, canRedo: !!state.future.length, templates: state.templates,
  })));
  const store = useWorkflow.getState();
  const doc = snapshot;
  const reviewDocument=useWorkflow(state=>state.document);
  const previewLayout=useWorkflow(state=>state.previewLayout);
  const { selectedNodeId, selectedEdgeId } = snapshot;
  const { screenToFlowPosition, fitView, setCenter, deleteElements, getNodes, getEdges } = useReactFlow<FlowNode>();
  const nodesReady = useNodesInitialized();
  const [flowNodes, setFlowNodes, onNodesChange] = useNodesState<FlowNode>(doc.nodes);
  const position = workspacePosition(doc.id);
  const [previewCode,setPreviewCode]=useState(()=>position.previewCode ?? OPERATIONS[0].code);
  const [pendingValues,setPendingValues]=useState(position.galleryValues);
  const [choosing,setChoosing]=useState(!!position.gallery && !useContinuity.getState().destination);
  const [split,setSplit]=useState(true);
  const {stations,emptyCount}=useMemo(()=>labProjection(doc.nodes),[doc.nodes]);
  const equipment = useMemo(() => doc.nodes.filter(n => n.data.platformId !== REVIEW_PLATFORM_ID), [doc.nodes]);
  const hasReviews = doc.nodes.some(n=>n.data.operationCode===REVIEW_OPERATION_CODE);
  const reviewOnly = hasReviews && !equipment.some(n=>n.data.kind==='operation'||n.data.kind==='platform');
  const sceneActive = scene;
  const showGallery = sceneActive && (choosing || stations.length===0);
  useLayoutEffect(() => onGallery?.(showGallery),[showGallery,onGallery]);
  const [fitQueued, setFitQueued] = useState(false);
  const [libraryTab, setLibraryTab] = useState<'platforms' | 'templates'>('platforms');
  const [catalogMode,setCatalogMode]=useState(false);
  const showTrace=!catalogMode && (showGallery||stations.length>0);
  const lastFocus=useRef<string|null>(null);
  const toggleSplit=()=>setSplit(old=>!old);
  function pickPreview(code:string){
    setPreviewCode(code);
    setLibraryOpen(false);
    if(canvasRef.current && canvasRef.current.clientWidth<530)canvasRef.current.scrollIntoView({block:'nearest'});
  }
  function selectStation(id:string) {
    lastFocus.current=id;
    store.select(id);
  }
  function locateStep(node:WorkflowNode) {
    selectStation(node.id);
    setLibraryOpen(false);
    if(!sceneActive){
      const parent=doc.nodes.find(n=>n.id===node.parentId);
      void setCenter((parent?.position.x??0)+node.position.x+112,(parent?.position.y??0)+node.position.y+65,
        {zoom:1,duration:matchMedia('(prefers-reduced-motion: reduce)').matches?0:280});
    }
  }
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [toast, setToast] = useState('');
  const [validationOpen, setValidationOpen] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const [templateError,setTemplateError]=useState('');
  const [templateName, setTemplateName] = useState('');
  const [pendingLoad, setPendingLoad] = useState<WorkflowDocument | null>(null);
  const [loadingImport, setLoadingImport] = useState(false);
  const [connectTarget, setConnectTarget] = useState('');
  const [dismissNotice, setDismissNotice] = useState('');
  const importRef = useRef<HTMLInputElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const inspectorHeading = useRef<HTMLHeadingElement>(null);
  const inspectorContent = useRef<HTMLDivElement>(null);
  const validationResults = useRef<HTMLDivElement>(null);
  const libraryControl = useRef<HTMLButtonElement>(null);
  const original = doc.nodes.find((node) => node.id === selectedNodeId);
  const editing = useEquipmentEditing(reviewDocument,original,active,showGallery,sceneActive,inspectorContent);
  const handoff = editing.carried;
  const staged = handoff && original && handoff.document.nodes.find(n=>n.id===original.id)?.data===original.data &&
    handoff.document.route===doc.route ? handoff : undefined;
  const selected = original && staged ? { ...original, data:{ ...original.data,parameters:staged.parameters,
    ...(doc.route && original.data.operationCode!==REVIEW_OPERATION_CODE ? {reactionId:staged.reactionId} : {})
  }} : original;
  const updateParameter=(key:string,value:unknown)=>{
    if(!selected) return;
    if(staged) useContinuity.getState().stash(staged.document,selected.id,{ ...staged.parameters,[key]:value },staged.reactionId);
    else store.setParameter(selected.id,key,value);
  };
  const reviewing = selected?.data.platformId === REVIEW_PLATFORM_ID;
  const linkedReactions = useMemo(()=>new Set(doc.nodes.flatMap(node=>node.data.kind==='operation' && node.data.reactionId ? [node.data.reactionId] : [])),[doc.nodes]);
  const selectedEdge = doc.edges.find((edge) => edge.id === selectedEdgeId);
  const issues = useMemo(() => validateWorkflow({ nodes: doc.nodes, edges: doc.edges, route: doc.route }), [doc.nodes, doc.edges, doc.route]);
  const parameterIssues = useMemo(() => {
    const messages = new Map<string, string[]>();
    for (const issue of issues) {
      if (issue.nodeId !== selectedNodeId || !issue.field) continue;
      const fieldTargeted = focusRequest?.nodeId === selectedNodeId && focusRequest.field === issue.field;
      if (!validationOpen && issue.code !== 'material-quantity' && !fieldTargeted) continue;
      const existing = messages.get(issue.field) ?? [];
      existing.push(issue.message);
      messages.set(issue.field, existing);
    }
    return messages;
  }, [issues, selectedNodeId, validationOpen, focusRequest]);
  const errors = issues.filter((issue) => issue.severity === 'error');
  const warnings = issues.filter((issue) => issue.severity === 'warning');
  const unresolved = doc.nodes.filter((node) => node.data.kind === 'platform' && !platformChildren(doc.nodes).has(node.id)).length;
  const edges = useMemo(() => doc.edges.map((edge) => ({ ...edge, type: 'smoothstep', selected: edge.id === selectedEdgeId,
    markerEnd: { type: MarkerType.ArrowClosed, color: edge.id === selectedEdgeId ? '#6258e8' : '#b2adc9' },
    style: { stroke: edge.id === selectedEdgeId ? '#6258e8' : '#b2adc9', strokeWidth: edge.id === selectedEdgeId ? 2.5 : 1.8 },
  })), [doc.edges, selectedEdgeId]);

  useEffect(() => {
    setFlowNodes((current) => {
      const previous = new Map(current.map((node) => [node.id, node]));
      const next = doc.nodes.map((node) => {
        const before = previous.get(node.id);
        const selected = node.id === selectedNodeId;
        if (before?.sourceNode === node && before.selected === selected) return before;
        return { ...before, ...node, sourceNode: node, selected, parentId: node.parentId, extent: node.extent,
          dragHandle: node.data.kind === 'platform' ? '.wf-group-title' : undefined };
      });
      return next.length === current.length && next.every((node, index) => node === current[index]) ? current : next;
    });
  }, [doc.nodes, selectedNodeId, setFlowNodes]);
  // Every origin uses the same station selection, camera controls and view
  // preferences. A change of draft must not inherit the last draft's focus.
  const [viewOwner,setViewOwner]=useState('');
  useLayoutEffect(() => {
    const saved=readLabView(doc.id);
    const preview=previewLayout?.documentId===doc.id ? previewLayout : undefined;
    const focus=stations.find(n=>n.id===selectedNodeId) ?? stations.find(n=>n.id===saved.node) ?? stations[0];
    lastFocus.current=focus?.id??null;
    const destination=useContinuity.getState().destination;
    const targeted = destination?.draftId===doc.id;
    const startIn3D=targeted || !!preview || saved.scene;
    setScene(startIn3D);
    setSplit(preview?.split??saved.split);
    if(startIn3D && focus && focus.id!==selectedNodeId)store.select(focus.id);
    setViewOwner(doc.id);
    setPreviewCode(position.previewCode ?? OPERATIONS[0].code);
    setPendingValues(position.galleryValues);
    setChoosing(!targeted && !!position.gallery);
    setCatalogMode(false);
    setLibraryOpen(false);
    setLibraryTab('platforms');
    setQuery('');
    setFitQueued(true);
    setValidationOpen(false);
    setDismissNotice('');
  }, [doc.id]);
  useLayoutEffect(()=>{
    if(viewOwner!==doc.id)return;
    const selectedStation=stations.find(n=>n.id===selectedNodeId);
    if (selectedStation) lastFocus.current=selectedStation.id;
    if(scene && !showGallery && !selectedStation){
      const next=stations.find(n=>n.id===lastFocus.current)??stations[0];
      if(next)selectStation(next.id);
    }
  },[viewOwner,doc.id,stations,selectedNodeId,scene,showGallery]);
  useEffect(()=>{
    if(viewOwner!==doc.id || !store.lastSavedAt)return;
    rememberLabView(doc.id,{scene,split,node:lastFocus.current});
  },[doc.id,viewOwner,scene,split,selectedNodeId,store.lastSavedAt]);
  function changeLabView(next:boolean) {
    setChoosing(false);
    setScene(next);
    if(!next && !stations.length)setCatalogMode(true);
    if(next && !stations.length)setCatalogMode(false);
    if(next && stations.length){
      const focus=stations.find(n=>n.id===selectedNodeId)??stations.find(n=>n.parentId===selectedNodeId && !!selectedNodeId)
        ??stations.find(n=>n.id===lastFocus.current)??stations[0];
      selectStation(focus.id);
    }
  }
  useLayoutEffect(()=>{
    if(viewOwner!==doc.id)return;
    position.galleryValues=pendingValues;
    position.previewCode=previewCode;
    position.gallery=choosing;
  },[viewOwner,doc.id,position,pendingValues,previewCode,choosing]);
  useEffect(()=>{if(!scene || focusRequest) setChoosing(false);},[scene,focusRequest]);
  useEffect(() => {
    if (!active || sceneActive || !fitQueued || !nodesReady || !flowNodes.length) return;
    const frame = requestAnimationFrame(() => {
      void fitView({ ...fitOptions, duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 180 });
      setFitQueued(false);
    });
    return () => cancelAnimationFrame(frame);
  }, [active, sceneActive, fitQueued, fitView, flowNodes, nodesReady]);
  useEffect(() => { setConnectTarget(''); }, [selectedNodeId]);
  useLayoutEffect(() => {
    const el=inspectorContent.current;
    if (!el || !active) return;
    const nodeId=showGallery ? 'gallery:'+previewCode : selectedNodeId??selectedEdgeId??'';
    el.scrollTop = position.inspector.nodeId===nodeId ? position.inspector.top : 0;
    const save=()=>{position.inspector={nodeId,top:el.scrollTop};};
    el.addEventListener('scroll',save,{passive:true});
    return ()=>el.removeEventListener('scroll',save);
  }, [position,active,selectedNodeId, selectedEdgeId, showGallery, previewCode]);
  useEffect(() => {
    if (!active || !focusRequest) return;
    const frame = requestAnimationFrame(() => focusParameter(focusRequest, inspectorHeading.current));
    return () => cancelAnimationFrame(frame);
  }, [active, focusRequest]);
  useEffect(() => { if (!toast) return; const timer = setTimeout(() => setToast(''), 4500); return () => clearTimeout(timer); }, [toast]);
  const saveDraft = () => {
    if (editing.incoming) {setToast('请先在操作配置中核对从科研空间带入的修改。');return;}
    if (!useWorkflow.getState().saveDraft()) setToast('草稿已保存到此浏览器。');
  };
  const handleKeys = (event: KeyboardEvent<HTMLElement>) => {
    const target = event.target;
    if (!active || event.defaultPrevented || !(target instanceof Element) || !event.currentTarget.contains(target)) return;
    const command = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (command && key === 's') {
      event.preventDefault();
      saveDraft();
      return;
    }
    if (target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
    if (command && ['z', 'y'].includes(key)) {
      event.preventDefault();
      if (key === 'y' || event.shiftKey) useWorkflow.getState().redo();
      else useWorkflow.getState().undo();
    }
    if (sceneActive || !target.closest('.wf-canvas')) return;
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      void deleteElements({
        nodes: getNodes().filter((node) => node.selected),
        edges: getEdges().filter((edge) => edge.selected),
      });
    } else if (event.key === 'Enter' || event.key === ' ') {
      const nodeId = target.closest<HTMLElement>('.react-flow__node')?.dataset.id;
      if (nodeId) useWorkflow.getState().select(nodeId);
    }
  };

  const selectOperationFromList = useCallback((id: string) => {
    useWorkflow.getState().select(id);
    requestAnimationFrame(() => {
      inspectorHeading.current?.scrollIntoView({ block: 'start' });
      inspectorHeading.current?.focus({ preventScroll: true });
    });
  }, []);
  const selectIssue = (issue: WorkflowIssue) => {
    if (!issue.nodeId) return;
    const target = { nodeId: issue.nodeId, field: issue.field };
    setChoosing(false);
    if (!stations.some(n=>n.id===target.nodeId)) changeLabView(false);
    store.select(target.nodeId);
    requestAnimationFrame(() => focusParameter(target, inspectorHeading.current));
  };
  const showValidation = () => {
    setValidationOpen(true);
    requestAnimationFrame(() => {
      validationResults.current?.scrollIntoView({ block: 'nearest' });
      validationResults.current?.focus({ preventScroll: true });
    });
  };
  const add = (type: 'operation' | 'platform' | 'start' | 'end', code: string, position?: { x: number; y: number }) => {
    const bounds = canvasRef.current?.getBoundingClientRect();
    const center = bounds ? screenToFlowPosition({ x: bounds.left + bounds.width / 2 - 110, y: bounds.top + bounds.height / 2 - 60 }) : { x: 160, y: 140 };
    const offset = (doc.nodes.length % 5) * 24;
    const point=sceneActive?positionFromLab(doc.nodes,code):position??{x:center.x+offset,y:center.y+offset};
    try {
      store.add(type,code,point,type==='operation' && showGallery ? pendingValues[code] : undefined);
      const updated=useWorkflow.getState();
      if(updated.document===reviewDocument)return;
      if(type==='operation')setPendingValues(values=>{
        const next={...values};delete next[code];return next;
      });
      setValidationOpen(false);
      setChoosing(false);
      if (type==='start'||type==='end') changeLabView(false);
      if (sceneActive){
        setFitQueued(true);
        setLibraryOpen(false);
        setCatalogMode(false);
        setQuery('');
      }
    }catch(error){setToast(error instanceof Error?error.message:'添加失败');}
  };
  const startDrag = (event: DragEvent, type: 'operation' | 'platform' | 'start' | 'end', code: string) => {
    event.dataTransfer.setData(dragMime, JSON.stringify({ type, code })); event.dataTransfer.effectAllowed = 'copy';
  };
  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault(); const value = event.dataTransfer.getData(dragMime); if (!value) return;
    try { const item = JSON.parse(value); if (['operation', 'platform', 'start', 'end'].includes(item.type) && typeof item.code === 'string') add(item.type, item.code, screenToFlowPosition({ x: event.clientX - 110, y: event.clientY - 55 })); } catch { setToast('无法识别拖入的操作。'); }
  };
  const openLibrary = (tab: 'platforms' | 'templates') => { setLibraryTab(tab); setLibraryOpen(true); };
  const browseTemplates = () => {
    openLibrary('templates');
    requestAnimationFrame(() => libraryControl.current?.focus());
  };
  const afterLoad = () => {
    setScene(true);
    setChoosing(false);
    setSplit(true);
    setCatalogMode(false);
    setLibraryTab('platforms');
    setQuery('');
    setPendingValues({});
    const current=useWorkflow.getState();
    const next=labProjection(current.document.nodes).stations;
    const first=next.find(n=>n.data.operationCode===previewCode)??next[0];
    if(first)current.select(first.id);
    setPendingLoad(null);
    setValidationOpen(false);
    setDismissNotice('');
    setLibraryOpen(false);
    setFitQueued(true);
  };
  const applyTemplate = (template: WorkflowDocument, independent = false) => {
    const before = useWorkflow.getState().document;
    const error = independent ? store.newFromTemplate(template) : store.applyTemplate(template);
    if (error) setToast(error);
    if (!error || (!independent && useWorkflow.getState().document !== before)) afterLoad();
  };
  const requestLoad = (next: WorkflowDocument) => setPendingLoad(next);
  const autoLayout = () => {
    changeLabView(false);
    const positions = arrangeWorkflow(doc, canvasRef.current?.clientWidth ?? 0);
    if (!positions) { setToast('请先移除循环连接，再进行自动布局。'); return; }
    store.setPositions(positions);
    setFitQueued(true);
  };
  const exportDocument = () => {
    const blob = new Blob([serializeWorkflow(useWorkflow.getState().document)], { type: 'application/json' }); const url = URL.createObjectURL(blob);
    const anchor = window.document.createElement('a'); anchor.href = url; anchor.download = `${doc.name.trim() || '实验流程'}.json`; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); setToast('流程已导出，包含节点参数、连线与路线关联。');
  };
  const importFile = async (file?: File) => {
    if (!file) return;
    setValidationOpen(false);
    setToast('');
    setLoadingImport(true);
    try {
      const { format, record } = await readExperimentImport(file);
      const error = store.importExperiment(record);
      if (error) throw new Error(error);
      afterLoad();
      setToast(format === 'experiment' ? '已恢复完整实验草稿。' : '已导入流程，保存为独立实验草稿。');
    }
    catch (error) { setToast(error instanceof Error ? error.message : '导入失败。'); }
    finally { setLoadingImport(false); if (importRef.current) importRef.current.value = ''; }
  };
  const connect = (source: string, target: string) => { const error = store.connect(source, target); if (error) setToast(error); else setToast('已连接操作。'); };
  const notice = doc.notices.join(' ');

  return <section className="wf-designer" aria-label="实验流程设计器" data-focus={editing.focused} data-detail={editing.detail} onKeyDown={handleKeys}>
    {editing.focused && selected && <FocusBar editing={editing} node={selected} returnToSpace={returnToSpace}/>}
    <div className="wf-command-row" hidden={editing.focused}><div className="wf-topline"><div className="wf-title-block"><button className="wf-back" onClick={onBack} aria-label="返回合成路线"><ArrowLeft size={18}/></button><h1>{reviewOnly?'模型路线评审':'实验流程设计'}</h1></div><div className="wf-top-actions"><span className={`wf-save-status ${store.hasUnsavedChanges ? 'is-warning' : ''}`}><span/>{editing.incoming ? '有修改待保存' : editing.changes?.length ? '有建议待确认' : store.hasUnsavedChanges ? '有未保存的更改' : store.lastSavedAt ? '已保存' : '本地草稿'}</span><button className="wf-button" onClick={saveDraft}><Save size={15}/>保存草稿</button><button className="wf-button wf-primary" onClick={() => { setTemplateError('');setTemplateName(doc.name === '未命名实验流程' ? '' : doc.name); setSaveOpen(true); }}><Plus size={16}/>保存为模板</button></div></div>
    <div className="wf-document-bar"><div className="wf-name-field"><FileJson size={17}/><input aria-label="流程名称" value={doc.name} onChange={(event) => store.rename(event.target.value)} placeholder="未命名实验流程" maxLength={80}/></div><div className="wf-document-tools"><button className="wf-icon-button" disabled={!store.past.length} onClick={store.undo} aria-label="撤销" title="撤销 · ⌘Z"><Undo2 size={17}/></button><button className="wf-icon-button" disabled={!store.future.length} onClick={store.redo} aria-label="重做" title="重做 · ⌘⇧Z"><Redo2 size={17}/></button><i/><button className="wf-tool-button" onClick={autoLayout} disabled={!doc.nodes.length}><LayoutGrid size={15}/>自动布局</button><button className="wf-tool-button" onClick={() => importRef.current?.click()} disabled={loadingImport}>{loadingImport ? <LoaderCircle className="wf-spin" size={15}/> : <Upload size={15}/>}导入</button><button className="wf-tool-button" onClick={exportDocument}><Download size={15}/>导出</button><input ref={importRef} type="file" accept=".json,.txt,application/json,text/plain" className="wf-hidden" onChange={(event) => void importFile(event.target.files?.[0])}/></div></div>
    </div>
    {store.storageMessage && <div className="wf-storage-warning" role="alert"><AlertCircle size={15}/>{store.storageMessage}</div>}
    <div className="wf-workspace" data-unstarted={!doc.nodes.length}>
      {editing.focused && <div className="wf-sequence">
        <span aria-hidden="true"><Layers3 size={16}/></span>
        <Trace nodes={doc.nodes} stations={stations} selected={selectedNodeId} query="" onSelect={locateStep} onReset={()=>changeLabView(false)}/>
      </div>}
      {!editing.focused && <aside className="wf-library" data-open={libraryOpen}>
        <div className="wf-library-tabs">
          <button ref={libraryTab === 'platforms' ? libraryControl : null}
            className={libraryTab === 'platforms' ? 'active' : ''} aria-pressed={libraryTab === 'platforms'}
            aria-controls="workflow-library-content" onClick={() => openLibrary('platforms')}><LayoutGrid size={15}/>平台与操作</button>
          <button ref={libraryTab === 'templates' ? libraryControl : null}
            className={libraryTab === 'templates' ? 'active' : ''} aria-pressed={libraryTab === 'templates'}
            aria-controls="workflow-library-content" onClick={() => openLibrary('templates')}><FolderOpen size={15}/>流程模板</button>
          <button className="wf-library-close" aria-label="收起流程库" onClick={() => { setLibraryOpen(false); libraryControl.current?.focus(); }}><X size={16}/></button>
        </div>
        <div id="workflow-library-content" className="wf-library-content">
        {libraryTab === 'platforms' ? <><div className="wf-search"><Search size={16}/><input aria-label="搜索平台或操作" placeholder="搜索平台或操作" value={query} onChange={(event) => setQuery(event.target.value)}/>{query && <button aria-label="清空搜索" onClick={() => setQuery('')}><X size={13}/></button>}</div><div className="wf-library-scroll">
        {(showGallery||stations.length>0) && <div className="ac-switch">
          <button type="button" aria-pressed={showTrace} onClick={()=>{setCatalogMode(false);setQuery('');}}>{showGallery?'设备预览':'当前流程'}</button>
          <button type="button" aria-pressed={catalogMode} onClick={()=>{setCatalogMode(true);setQuery('');}}>添加节点</button>
        </div>}
        {showTrace && showGallery ? <GalleryIndex code={previewCode} query={query} preview={pickPreview}/> :
         showTrace ? <Trace nodes={doc.nodes} stations={stations} selected={selectedNodeId} query={query} onSelect={locateStep}
          onReset={()=>{changeLabView(false);store.select(null);setFitQueued(true);}}/> : <><div className="wf-basic-library"><h3>基础节点</h3>{(['start', 'end'] as const).map((kind) => <button key={kind} className={`wf-basic-item wf-basic-item--${kind}`} draggable onDragStart={(event) => startDrag(event, kind, kind)} onClick={() => add(kind, kind)}><span/><strong>{kind === 'start' ? '开始节点' : '结束节点'}</strong><Plus size={14}/></button>)}</div>{['分离与纯化', '反应与配液'].map((group) => <div className="wf-platform-group" key={group}><h3>{group}<span>{PLATFORMS.filter((platform) => platform.group === group).length}</span></h3>{PLATFORMS.filter((platform) => platform.group === group).map((platform) => {
          const operations = OPERATIONS.filter((operation) => operation.platformId === platform.id);
          const search = query.trim().toLowerCase();
          if (search && !`${platform.name} ${platform.code} ${operations.map((operation) => operation.name).join(' ')}`.toLowerCase().includes(search)) return null;
          return <details className="wf-platform" key={platform.id} open={!!query || !!operations.length}><summary><span className={`wf-platform-icon tone-${platform.id}`}><FlaskConical size={16}/></span><span><strong>{platform.shortName}</strong><small>{platform.code}</small></span><ChevronDown size={14}/></summary><div className="wf-platform-operations"><button className="wf-add-container" draggable onDragStart={(event) => startDrag(event, 'platform', String(platform.id))} onClick={() => add('platform', String(platform.id))}><Plus size={14}/>添加平台容器</button>{operations.length ? operations.filter((operation) => !search || `${platform.name} ${platform.code} ${operation.name}`.toLowerCase().includes(search)).map((operation) => <button key={operation.code} className="wf-operation-item" draggable onDragStart={(event) => startDrag(event, 'operation', operation.code)} onClick={() => add('operation', operation.code)} title={`添加${operation.name}`}><GripVertical size={14}/><span>{operation.name}</span><small>{operation.fields.length} 参数</small><Plus size={13}/></button>) : <button className="wf-platform-placeholder" draggable onDragStart={(event) => startDrag(event, 'platform', String(platform.id))} onClick={() => add('platform', String(platform.id))}><Plus size={13}/><span>{platform.reserved ? '预留平台容器' : '操作定义待补充'}</span><small>待定义</small></button>}</div></details>;
        })}</div>)}{query && !PLATFORMS.some((platform) => `${platform.name} ${platform.code} ${OPERATIONS.filter((operation) => operation.platformId === platform.id).map((operation) => operation.name).join(' ')}`.toLowerCase().includes(query.trim().toLowerCase())) && <div className="wf-no-search"><Search size={22}/><p>未找到匹配的操作</p></div>}</>}</div></> : <div className="wf-template-library"><div className="wf-library-section-title">内置模板</div>{BUILTIN_TEMPLATES.map((template) => <button className="wf-template-card" key={template.id} onClick={() => requestLoad(builtinTemplate(template.id))}><strong>{template.name}<ChevronRight size={14} aria-hidden="true"/></strong><p>{template.description}</p></button>)}<div className="wf-library-section-title">我的模板 <span>{store.templates.length}</span></div>{store.templates.length ? store.templates.map((template) => <div className="wf-saved-template" key={template.id}><button onClick={() => requestLoad(template.document)}><FileJson size={17}/><span><strong>{template.name}</strong><small>{template.document.nodes.length} 个节点 · {new Date(template.savedAt).toLocaleDateString('zh-CN')}</small></span></button><button aria-label={`删除模板${template.name}`} onClick={() => store.deleteTemplate(template.id)}><Trash2 size={14}/></button></div>) : <div className="wf-template-empty">保存常用流程，下次直接复用。</div>}</div>}
        </div>
      </aside>}

      <WorkflowOperationList nodes={doc.nodes} selectedNodeId={selectedNodeId} onSelect={sceneActive ? id => {
        setChoosing(false);
        store.select(id);
        requestAnimationFrame(() => canvasRef.current?.scrollIntoView({block:'nearest'}));
      } : selectOperationFromList}/>
      <div className="wf-canvas-column"><div className="wf-canvas-meta">
        <div className="lab-modes">
          <button aria-pressed={!sceneActive} onClick={()=>changeLabView(false)}><GitBranch size={14}/>流程图</button>
          <button aria-pressed={sceneActive} onClick={()=>changeLabView(true)}>
            {hasReviews?<><Atom size={14}/>{reviewOnly?'三维结构':'三维联动'}</>:<><Beaker size={14}/>三维实验台</>}
          </button>
        </div>
        {sceneActive && editing.device && !editing.focused && <button className="lab-launch wf-enter-detail" type="button" aria-label="专注编辑" title="专注编辑" onClick={editing.toggle}><Focus size={15}/><span>专注</span></button>}
        {sceneActive && !showGallery && <button className="lab-launch lab-choose" onClick={()=>{
          setChoosing(true);setCatalogMode(false);setLibraryTab('platforms');setQuery('');setValidationOpen(false);
        }}><Plus size={15}/>选设备</button>}
        {equipment.some(n=>n.data.kind==='platform'||n.data.kind==='operation') &&
          <PlatformSpace key={doc.id} nodes={equipment} edges={doc.edges} current={selectedNodeId} onSelect={selectOperationFromList}/>}
        <AskHere label="问当前实验" question={selected?.data.kind==='operation'?'说明所选操作':'检查流程和缺失参数'}/>
        <div><span>{doc.nodes.length} 节点</span><i/><span>{doc.edges.length} 连线</span></div></div>
        {doc.route && <div className="wf-route-context">
          <GitBranch size={15}/><strong>{doc.route.target.name}</strong><span>{doc.route.routeName}</span>
          <span className="mapping-count">已关联 {doc.route.reactions.filter(r=>linkedReactions.has(r.id)).length} / {doc.route.reactions.length} 个反应</span>
          {hasReviews&&<SavedEvidence document={reviewDocument}/>}
          <InspectMolecule name={doc.route.target.name} smiles={doc.route.target.smiles} label="目标 3D"/>
        </div>}
        {!editing.focused && notice && dismissNotice !== notice && <div className="wf-inline-notice"><AlertCircle size={16}/><span>{notice}</span><button aria-label="收起导入说明" onClick={() => setDismissNotice(notice)}><X size={14}/></button></div>}
        <div className="wf-canvas" data-scene={sceneActive} ref={canvasRef} onDrop={onDrop} onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; }}>
          <ReactFlow<FlowNode> nodes={flowNodes} edges={edges} nodeTypes={nodeTypes} onNodesChange={onNodesChange}
            onNodeClick={(_, node) => store.select(node.id)} onEdgeClick={(_, edge) => store.select(null, edge.id)} onPaneClick={() => store.select(null)}
            onNodeDragStop={(_, node, nodes) => store.setPositions(Object.fromEntries((nodes.length ? nodes : [node]).map((item) => [item.id, item.position])))} onDelete={({ nodes, edges: removedEdges }) => store.remove(nodes.map(({ id }) => id), removedEdges.map(({ id }) => id))}
            onConnect={(connection) => { if (connection.source && connection.target) connect(connection.source, connection.target); }}
            isValidConnection={(connection) => !!connection.source && !!connection.target && !connectionError(doc, connection.source, connection.target)}
            fitView fitViewOptions={fitOptions} minZoom={0.15} maxZoom={1.8} deleteKeyCode={null} zoomOnScroll={false} preventScrolling={false} edgesReconnectable={false} connectionLineStyle={{ stroke: '#6258e8', strokeWidth: 2 }} aria-label="实验流程画布">
            <Background variant={BackgroundVariant.Dots} gap={22} size={1.1} color="var(--wf-dot-color)"/>
            <Controls position="bottom-left" showInteractive={false} fitViewOptions={fitOptions}/>
            {doc.nodes.length > 6 && <MiniMap pannable zoomable position="bottom-right" style={{ width: 132, height: 88 }} nodeColor={(node) => node.data.kind === 'operation' ? 'var(--accent-text)' : 'var(--line)'} maskColor="var(--wf-map-mask)" nodeBorderRadius={5}/ >}
          </ReactFlow>
          {active && showGallery && <LabStart code={previewCode} preview={pickPreview}
            split={split} toggleSplit={toggleSplit} add={()=>add('operation',previewCode)}
            onReturn={stations.length?()=>setChoosing(false):undefined}/>}
          {active && sceneActive && !showGallery &&
            <LabView key={doc.id} draftId={doc.id} detail={editing.detail} onDetailChange={editing.changeDetail}
              onLocate={editing.point} nodes={stations} edges={doc.edges} route={doc.route}
              choice={selectedNodeId} split={split} toggleSplit={toggleSplit} onSelect={selectStation}/>}
        </div><div className="wf-canvas-foot" hidden={showGallery}>{showGallery?null:sceneActive?<><span>{reviewing||reviewOnly?'仅供结构评审 · 未分配设备' :emptyCount?'空平台仅展示归属 · 不控制设备':'仅展示操作和已有关联 · 不控制设备'}</span>{active&&selected?.data.kind==='operation'&&!reviewing&&
          <LabLinks key={doc.id} doc={reviewDocument} current={selected} select={selectStation} connect={connect}/>}
        {selected && <button type="button" onClick={()=>selectOperationFromList(selected.id)}>{reviewing?'前往评审':'前往参数'}</button>}</>:<><span><GripVertical size={13}/>拖动编排</span><span><Link2 size={13}/>{reviewOnly?'连线表示评审依赖':'连接节点上下圆点'}</span><span>使用缩放控件查看全图</span></>}</div>
      </div>

      <aside className="wf-inspector" aria-label="流程属性"><div className="wf-inspector-title"><Settings2 size={17}/><h2 ref={inspectorHeading} tabIndex={-1}>{showGallery?'设备详情':reviewing ? '路线评审' : selected ? '操作配置' : selectedEdge ? '连线配置' :'流程概览'}</h2><button className="wf-button wf-primary" aria-expanded={validationOpen} aria-controls={validationOpen ? 'workflow-validation-results' : undefined} onClick={showValidation}><ShieldCheck size={16}/>校验流程</button>{selected && !sceneActive && <button className="wf-icon-button" aria-label="取消选择节点" onClick={() => store.select(null)}><PanelRightClose size={16}/></button>}</div><div className="wf-inspector-scroll" ref={inspectorContent}>
        {editing.incoming && !showGallery && <CarryReview key={editing.incoming.nodeId} item={editing.incoming} doc={reviewDocument} onSelect={id=>{setChoosing(false);store.select(id);}} onSaved={()=>setToast('已保存科研空间的修改，可撤销。')}/>}
        {showGallery?<LabGuide code={previewCode} browse={browseTemplates} blank={!doc.nodes.length}
          values={pendingValues[previewCode]}
          update={(key,value)=>setPendingValues(draft=>({...draft,[previewCode]:{...draft[previewCode],[key]:value}}))}
          load={id=>applyTemplate(builtinTemplate(id))}/>:selected ? <><div className="wf-selected-hero" key={selected.id}>
          {selected.data.kind === 'operation' && !reviewing && <span className="wf-station-number" aria-hidden="true">{String(stations.findIndex(node => node.id === selected.id) + 1).padStart(2, '0')}</span>}
          <h3>{selected.data.operationName}</h3>
          {!handoff && selected.data.kind==='operation' && !!selected.data.fields.length && <FormTrigger label="智能填参"/>}
          <p><code>{selected.data.operationCode}</code>{selected.data.kind === 'operation' && <> · {platformById(selected.data.platformId)?.name}</>}</p>
        </div>
          {reviewing && <div className="wf-review-note">
            <Atom size={17}/><div><strong>{selected.data.kind==='platform'?'评审分组':'模型预测 · 人工评审'}</strong>
            <span>{selected.data.kind==='platform'?'分组记录反应之间的依赖。该分组不连接设备。':'这里只记录结构核对结果和依据。没有生成设备指令或实验条件。'}</span>
            {issues.some(issue => issue.nodeId === selected.id && issue.code === 'review-link') &&
              <span className="wf-review-link-warning">当前关联与原始预测有差异，请核对来源。</span>}
            {selected.data.kind==='operation' && !sceneActive && <button className="wf-button" onClick={()=>{
              setScene(true);
              requestAnimationFrame(()=>canvasRef.current?.scrollIntoView({block:'nearest'}));
            }}><Atom size={14}/>查看反应结构</button>}
            </div>
          </div>}
          {selected.data.kind === 'platform' ? reviewing ? null : <div className="wf-placeholder-note"><LayoutGrid size={20}/><strong>平台容器 · {doc.nodes.filter((node) => node.parentId === selected.id).length} 个操作</strong><p>拖动标题移动整个平台；选中后拖动边框控制点调整尺寸。连线连接内部操作，平台本身不重复执行。</p><span>{Math.round(selected.width ?? 320)} × {Math.round(selected.height ?? 260)}</span>{OPERATIONS.some((operation) => operation.platformId === selected.data.platformId) ? <><span>向此平台添加操作</span>{OPERATIONS.filter((operation) => operation.platformId === selected.data.platformId).map((operation) => <button className="wf-button" key={operation.code} onClick={() => add('operation', operation.code)}>添加{operation.name}</button>)}</> : <p>尚无真实操作 schema，仅保留平台容器。</p>}</div> : selected.data.fields.length > 0 && <div className="wf-parameters"><WorkflowParameters nodeId={selected.id} fields={selected.data.fields} values={selected.data.parameters} onChange={updateParameter} suggestions={editing.indicators} onPoint={editing.point} issues={parameterIssues}/></div>}
          {selected.data.kind === 'operation' && !reviewing && selected.data.fields.length > 0 && <h4 className="wf-association-title">关联与备注</h4>}
          {selected.data.kind === 'operation' && !reviewing && <div className="wf-field"><label htmlFor="wf-platform-parent">所属平台容器</label><SelectField id="wf-platform-parent" ariaLabel="所属平台容器" value={selected.parentId ?? ''} onChange={(value) => { const error = store.reparent(selected.id, value); if (error) setToast(error); }} options={doc.nodes.filter((node) => node.data.kind === 'platform' && node.data.platformId === selected.data.platformId).map((node, index) => ({ value: node.id, label: `${node.data.operationName} · ${index + 1}` }))}/></div>}
          {doc.route && selected.data.kind === 'operation' && <div className="wf-field"><label htmlFor="wf-reaction-link">关联反应</label><SelectField id="wf-reaction-link" ariaLabel="关联反应" value={selected.data.reactionId ?? ''} onChange={(value) => staged ? useContinuity.getState().stash(staged.document,selected.id,staged.parameters,value||undefined) : store.patchNode(selected.id, { reactionId: value || undefined })} options={[{ value: '', label: '暂不关联' }, ...doc.route.reactions.map((reaction, index) => ({ value: reaction.id, label: `${index + 1}. ${reaction.name}` }))]}/><small>{reviewing?'修改关联不会改写预测时保存的结构。':'仅建立来源关系，不填充实验条件。'}</small></div>}
          <div className="wf-field"><label htmlFor="wf-note">{reviewing?'评审备注':'操作备注'}</label><textarea id="wf-note" rows={reviewing ? 3 : 2} value={selected.data.note} onChange={(event) => store.patchNode(selected.id, { note: event.target.value })} placeholder={reviewing?'补充评审要点…':'补充当前操作的说明…'}/></div>
          {doc.nodes.length > 1 && !['platform', 'end'].includes(selected.data.kind) && <div className="wf-field"><label htmlFor="wf-connect-target">连接到下一操作</label><div className="wf-connect-row"><SelectField id="wf-connect-target" ariaLabel="连接到下一操作" value={connectTarget} onChange={setConnectTarget} options={[{ value: '', label: '选择目标节点' }, ...doc.nodes.filter((node) => node.id !== selected.id && !['platform', 'start'].includes(node.data.kind)).map((node) => ({ value: node.id, label: `${node.data.operationName} · ${doc.nodes.indexOf(node) + 1}` }))]}/><button className="wf-icon-button" disabled={!connectTarget} title="连接操作" aria-label="连接操作" onClick={() => { connect(selected.id, connectTarget); setConnectTarget(''); }}><Link2 size={17}/></button></div></div>}
          <div className="wf-node-actions">{!['start', 'end'].includes(selected.data.kind) && <button className="wf-button" onClick={() => store.duplicate(selected.id)}><Copy size={15}/>{reviewing?'复制评审':selected.data.kind === 'platform' ? '复制平台' : '复制操作'}</button>}<button className="wf-button wf-danger" onClick={() => store.remove([selected.id])}><Trash2 size={15}/>删除</button></div>
        </> : selectedEdge ? <><div className="wf-edge-preview"><Link2 size={29}/><strong>{doc.nodes.find((node) => node.id === selectedEdge.source)?.data.operationName}</strong><span>连接至</span><strong>{doc.nodes.find((node) => node.id === selectedEdge.target)?.data.operationName}</strong></div><button className="wf-button wf-danger" onClick={() => store.remove([], [selectedEdge.id])}><Trash2 size={15}/>删除连线</button></> : <><p className="wf-overview-copy">{hasReviews?'选择评审节点核对模型结构、填写依据。评审节点不连接设备。':'选择节点后可编辑参数、连线和备注。'}</p><div className="wf-overview-stats"><div><strong>{doc.nodes.filter((node) => node.data.kind === 'operation').length}</strong><span>{reviewOnly?'评审节点':hasReviews?'评审与操作':'已定义操作'}</span></div><div><strong>{unresolved}</strong><span>空平台</span></div><div><strong>{doc.edges.length}</strong><span>流程连线</span></div></div></>}
        {validationOpen && <div id="workflow-validation-results" ref={validationResults} className="wf-validation-results" role="status" tabIndex={-1}><div><strong>校验结果</strong><button aria-label="收起校验结果" onClick={() => setValidationOpen(false)}><X size={14}/></button></div>{issues.length ? issues.map((issue, index) => <button className={`wf-issue ${issue.severity}`} key={`${issue.code}-${index}`} onClick={() => selectIssue(issue)}><AlertCircle size={15}/><span>{issue.nodeId && <strong>{doc.nodes.find((node) => node.id === issue.nodeId)?.data.operationName}</strong>}{issue.message}</span></button>) : <p className="wf-validation-pass"><CheckCircle2 size={17}/>结构与参数格式校验通过。</p>}<small>校验不验证化学可行性或设备可执行性。</small></div>}
      </div><div className="wf-inspector-footer"><div className="wf-validation-summary"><span className={errors.length ? 'has-errors' : ''}><span/>{errors.length ? `${errors.length} 项待修正` : warnings.length ? `${warnings.length} 项待确认` : '格式检查就绪'}</span></div></div></aside>
    </div>
    {toast && <div className="wf-toast" role="status"><CheckCircle2 size={17}/><span>{toast}</span><button aria-label="关闭提示" onClick={() => setToast('')}><X size={14}/></button></div>}
    {saveOpen && <WorkflowModal title="保存为流程模板" onClose={() => setSaveOpen(false)}>
      <form className="record-form" onSubmit={event=>{
        event.preventDefault();
        if(!templateName.trim())return;
        const error=store.saveTemplate(templateName);
        if(error)setTemplateError(error);
        else {setSaveOpen(false);openLibrary('templates');setToast('模板已保存到此浏览器。')}
      }}>
        <div className="record-summary"><GitBranch size={18}/><div>
          <strong>{doc.nodes.length} 个节点 · {doc.edges.length} 条连线</strong>
          <p>{doc.nodes.length?'保留节点、参数和连线。关联路线不会写入模板。':'当前是空白草稿，保存后仍需添加操作。'}</p>
        </div></div>
        <div className="record-field">
          <FieldCaption id="wf-template-name" label="模板名称" required value={templateName} limit={80}/>
          <input autoFocus required id="wf-template-name" maxLength={80} value={templateName} placeholder="例如 纯化流程草稿"
            onChange={event=>{setTemplateName(event.target.value);setTemplateError('')}}/>
        </div>
        {templateError && <p role="alert">{templateError}</p>}
        <div className="record-actions">
          <button type="button" className="wf-button" onClick={() => setSaveOpen(false)}>取消</button>
          <button type="submit" className="wf-button wf-primary" disabled={!templateName.trim()}><Save size={15}/>保存模板</button>
        </div>
      </form>
    </WorkflowModal>}
    {pendingLoad && <WorkflowModal title="使用流程模板" onClose={() => setPendingLoad(null)}>
      <p>应用「{pendingLoad.name}」会替换当前流程的节点和连线，保留实验名称、基本信息、关联路线和手工库存记录。从模板新建会建立一份独立实验。</p>
      {store.storageMessage && <p role="alert">{store.storageMessage}</p>}
      <div className="wf-modal-actions">
        <button className="wf-button" onClick={() => setPendingLoad(null)}>取消</button>
        <button className="wf-button" onClick={() => applyTemplate(pendingLoad, true)}>从模板新建</button>
        <button className="wf-button wf-primary" onClick={() => applyTemplate(pendingLoad)}>应用模板</button>
      </div>
    </WorkflowModal>}
  </section>;
}


function WorkflowModal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return <Modal open title={title} onClose={onClose} className="wf-modal wf-designer">{children}</Modal>;
}
export default WorkflowDesigner;
