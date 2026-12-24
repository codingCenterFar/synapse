import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { openLens } from '../research-lens/launch';
import { useLibrary } from '../enterprise/launch';
import {
  AlertCircle,
  ArrowLeft,
  Atom,
  Check,
  CheckCircle2,
  ClipboardList,
  Copy,
  Download,
  FileText,
  Search,
  X,
  ChevronDown,
  ChevronRight,
  Info,
  ListChecks,
  History,
  Package,
  ShieldCheck,
  UserRound,
  Workflow,
} from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { copyText } from '../lib/http-compat';
import { useWorkflow } from '../workflow/store';
import { entryStep, useWorkflowPosition, workspacePosition } from '../workflow/session';
import { useContinuity } from '../assistant/continuity';
import { useWorkspace } from '../store/useWorkspace';
import { useAssistantPage } from '../assistant/bridge';
import { AskHere, FormTrigger } from '../assistant/Trigger';
import { builtinTemplate } from '../workflow/catalog';
import { REVIEW_OPERATION_CODE } from '../workflow/adapter';
import { hasExperimentName } from '../workflow/experiment';
import { serializeExperimentPackage } from '../workflow/experiment-package';
import { validateWorkflow } from '../workflow/validation';
import {
  assessMaterial,
  collectMaterialDemands,
  demandLabel,
  type ManualStockEntry,
  type MaterialAssessment,
  type MaterialDemand,
} from '../workflow/materials';
import WorkflowDesigner, { type ParameterTarget } from './WorkflowDesigner';
import { ExperimentBasics } from './ExperimentBasics';
import { ExperimentDraftControls } from './ExperimentDraftControls';
import { EnterpriseSource } from '../enterprise/Source';
import { RouteProvenance } from './RouteHandoff';
import './experiment-wizard.css';

const steps = [
  { id: 1, title: '实验基本信息', icon: FileText },
  { id: 2, title: '设置实验参数', icon: Workflow },
  { id: 3, title: '物料核对与补料建议', icon: ListChecks },
] as const;
type ExperimentStep = (typeof steps)[number]['id'];

const materialFilters = [
  { id: 'all', label: '全部物料', icon: Package, tone: '' },
  { id: 'unresolved', label: '待确认 / 核对', icon: ClipboardList, tone: 'is-pending' },
  { id: 'shortage', label: '需补料', icon: AlertCircle, tone: 'is-warning' },
  { id: 'sufficient', label: '数量满足', icon: CheckCircle2, tone: 'is-success' },
] as const;
type MaterialFilter = (typeof materialFilters)[number]['id'];
type StockPatch = Partial<Pick<ManualStockEntry, 'available' | 'unit' | 'sourceNote'>>;
const stockTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});

function defaultStock(demand: MaterialDemand): ManualStockEntry {
  return {
    available: '',
    unit: demand.quantities.length === 1 ? demand.quantities[0].unit : '',
    source: 'manual',
    sourceNote: '',
    updatedAt: '',
  };
}

function updateStock(demand: MaterialDemand, patch: StockPatch) {
  const store = useWorkflow.getState();
  const current = store.stocks[demand.id] ?? defaultStock(demand);
  store.setManualStock(demand.id, { ...current, ...patch, updatedAt: new Date().toISOString() });
}

export function ExperimentWizard({
  onBack: navigateBack,
  returnToSpace,
}: {
  onBack: (preview?: string) => void;
  returnToSpace?: () => void;
}) {
  const [step, setStep] = useState<ExperimentStep>(() => entryStep(useWorkflow.getState().document.id));
  const [scene, setScene] = useState(true);
  const [gallery, setGallery] = useState(false);
  const { id, route, nodeCount, operationCount, metadata, storageMessage } = useWorkflow(
    useShallow((state) => ({
      id: state.document.id,
      route: state.document.route,
      nodeCount: state.document.nodes.length,
      operationCount: state.document.nodes.filter(({ data }) => data.kind === 'operation').length,
      metadata: state.metadata,
      storageMessage: state.storageMessage,
    })),
  );
  useWorkflowPosition(id, step);
  const [toast, setToast] = useState('');
  const onBack = () => {
    if (!route) {
      navigateBack();
      return;
    }
    const state = useWorkspace.getState();
    const source = route.provenance;
    const batch = state.history.find(
      (item) => item.id === source?.batchId && item.result?.id === source?.resultId,
    );
    if (!batch?.result?.routes.some((candidate) => candidate.id === route.routeId)) {
      setToast('当前浏览器没有这条路线的完整推理记录，可展开上方来源查看摘要。');
      return;
    }
    if (state.activeBatchId !== batch.id) state.openBatch(batch.id);
    navigateBack(route.routeId);
  };
  const [parameterTarget, setParameterTarget] = useState<ParameterTarget>();
  const stepNav = useRef<HTMLElement>(null);

  useEffect(() => {
    setParameterTarget(undefined);
  }, [id]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(''), 3500);
    return () => clearTimeout(timer);
  }, [toast]);

  const showStep = useCallback((nextStep: ExperimentStep) => {
    setParameterTarget(undefined);
    setStep(nextStep);
    requestAnimationFrame(() => {
      const currentTab = stepNav.current?.querySelector<HTMLButtonElement>('[aria-current="step"]');
      currentTab?.scrollIntoView({ block: 'nearest' });
      currentTab?.focus({ preventScroll: true });
    });
  }, []);
  const openParameter = useCallback(
    (nodeId?: string, field?: string) => {
      if (!nodeId) {
        showStep(2);
        return;
      }
      useWorkflow.getState().select(nodeId);
      setParameterTarget({ nodeId, field });
      setStep(2);
    },
    [showStep],
  );
  const onDraftSwitch = useCallback(() => {
    showStep(2);
  }, [showStep]);
  const selection = useWorkflow((s) => s.selectedNodeId);
  const liveDoc = useWorkflow((s) => s.document);
  const carried = useContinuity((s) => (s.handoff?.document.id === id ? s.handoff : undefined));
  const manualEdit = !!carried && step === 2 && selection === carried.nodeId;
  const previewLayout = useWorkflow((s) => s.previewLayout);
  useLayoutEffect(() => {
    useLibrary.setState({ previewTheme: previewLayout?.theme });
    if (!previewLayout) {
      const url = new URL(window.location.href);
      if (url.searchParams.has('lab')) {
        url.searchParams.delete('lab');
        window.history.replaceState(window.history.state, '', url);
      }
    }
    return () => useLibrary.setState({ previewTheme: undefined });
  }, [previewLayout]);
  const liveStocks = useWorkflow((s) => s.stocks);
  const reviewCount = liveDoc.nodes.filter((n) => n.data.operationCode === REVIEW_OPERATION_CODE).length;
  const reviewOnly = reviewCount > 0 && reviewCount === operationCount;
  useAssistantPage({
    view: 'workflow',
    name: liveDoc.name || '未命名实验',
    document: liveDoc,
    stocks: liveStocks,
    form: manualEdit
      ? undefined
      : { metadata, gallery: step === 2 && gallery, submit: useWorkflow.getState().submitReviewed },
    step,
    scene,
    showLab: (nodeId) => {
      setParameterTarget(undefined);
      if (nodeId) useWorkflow.getState().select(nodeId);
      setStep(2);
      setScene(Boolean(nodeId));
    },
    selected: selection,
    gotoStep: showStep,
    locate: openParameter,
    back: onBack,
    apply: () => {
      const store = useWorkflow.getState();
      if (store.document.id !== liveDoc.id || store.document.nodes.length)
        return '草稿已经变化，需要空白草稿才能载入。';
      const error = store.applyTemplate(builtinTemplate('reference'));
      if (!error) showStep(2);
      return error;
    },
  });

  function exportSummary() {
    try {
      const data = serializeExperimentPackage(useWorkflow.getState());
      const url = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
      const anchor = window.document.createElement('a');
      anchor.href = url;
      anchor.download = `${(metadata.name.trim() || '实验草稿').replace(/[\\/:*?"<>|]/g, '_')}-实验草稿.json`;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setToast('实验草稿已导出，包含流程与物料核对记录');
    } catch (error) {
      setToast(error instanceof Error ? error.message : '实验草稿导出失败。');
    }
  }

  async function copySummary() {
    try {
      await copyText(serializeExperimentPackage(useWorkflow.getState()));
      setToast('实验草稿 JSON 已复制');
    } catch {
      setToast('无法复制实验草稿，请使用导出按钮');
    }
  }

  return (
    <section className="exp-wizard" data-step={step} aria-label="实验创建向导">
      <div className="experiment-heading">
        <ExperimentDraftControls onSwitch={onDraftSwitch} />
        <div className="exp-stage-nav">
          <nav aria-label="实验创建步骤" ref={stepNav}>
            {steps.map(({ id: nextStep, title, icon: Icon }) => (
              <button
                type="button"
                key={nextStep}
                className={`exp-step ${step === nextStep ? 'is-active' : ''}`}
                onClick={() => showStep(nextStep)}
                aria-current={step === nextStep ? 'step' : undefined}
              >
                <span aria-hidden="true" className="step-badge">
                  0{nextStep}
                </span>
                <strong>{reviewOnly && nextStep === 2 ? '结构与反应评审' : title}</strong>
              </button>
            ))}
          </nav>
        </div>
      </div>
      {(liveDoc.accs || liveDoc.nodes.some((n) => n.accsNode)) && (
        <EnterpriseSource key={'accs-' + id} doc={liveDoc} />
      )}
      {route && <RouteProvenance key={'route-' + id} route={route} />}
      {step !== 2 && carried && (
        <div className="exp-carry-return" role="status">
          <Info size={16} />
          <span>科研空间还有未保存的操作修改，当前草稿尚未包含这些值。</span>
          <button className="exp-button" onClick={() => openParameter(carried.nodeId)}>
            返回核对 <ChevronRight size={15} />
          </button>
        </div>
      )}
      {step !== 2 && storageMessage && (
        <div className="exp-storage-error" role="alert">
          <AlertCircle size={17} />
          <span>{storageMessage}</span>
          <button className="exp-button" onClick={exportSummary}>
            <Download size={16} />
            导出副本
          </button>
        </div>
      )}

      {step === 1 && (
        <ExperimentBasics
          key={id}
          metadata={metadata}
          reviewOnly={reviewOnly}
          onOpen={openParameter}
          onSaved={() => setToast('基本信息已保存')}
          onNext={() => showStep(2)}
          onBack={onBack}
        />
      )}

      <div className={step === 2 ? 'exp-designer-stage' : 'exp-stage-hidden'} aria-hidden={step !== 2}>
        <WorkflowDesigner
          scene={scene}
          setScene={setScene}
          onBack={onBack}
          focusRequest={parameterTarget}
          active={step === 2}
          onGallery={setGallery}
          returnToSpace={returnToSpace}
        />
        <div className="exp-stage-footer exp-designer-footer">
          <div>
            <ClipboardList size={18} />
            <strong>
              {nodeCount} 个节点{reviewCount > 0 && ' · ' + reviewCount + ' 项评审'}
              {!reviewOnly && ' · ' + (operationCount - reviewCount) + ' 个操作'}
            </strong>
          </div>
          <button
            className="exp-button"
            onClick={() =>
              openLens({
                timeline: true,
                draftId: id,
                batchId: route?.provenance?.batchId,
                baseId: route?.routeId,
              })
            }
          >
            <History size={15} />
            科研时间轴
          </button>
          <button className="exp-button" onClick={() => showStep(1)}>
            编辑基本信息
          </button>
          <button className="exp-button exp-primary" onClick={() => showStep(3)}>
            <Package size={17} />
            下一步：物料核对
          </button>
        </div>
      </div>

      {step === 3 && (
        <MaterialReview
          key={id}
          basicValid={hasExperimentName(metadata.name)}
          openBasic={() => {
            showStep(1);
            requestAnimationFrame(() => document.getElementById('experiment-name')?.focus());
          }}
          openParameter={openParameter}
          exportSummary={exportSummary}
          copySummary={copySummary}
        />
      )}
      {toast && (
        <div className="exp-toast" role="status">
          <Info size={16} />
          {toast}
        </div>
      )}
    </section>
  );
}

function MaterialReview({
  basicValid,
  openBasic,
  openParameter,
  exportSummary,
  copySummary,
}: {
  basicValid: boolean;
  openBasic: () => void;
  openParameter: (nodeId?: string, field?: string) => void;
  exportSummary: () => void;
  copySummary: () => Promise<void>;
}) {
  const { document, stocks } = useWorkflow(
    useShallow((state) => ({ document: state.document, stocks: state.stocks })),
  );
  const memory = workspacePosition(document.id).materials;
  const [query, setQuery] = useState(() => memory.query);
  const search = useRef<HTMLInputElement>(null);
  const validation = useRef<HTMLElement>(null);
  const [filter, setFilter] = useState<MaterialFilter>(() => memory.filter);
  useLayoutEffect(() => {
    memory.query = query;
    memory.filter = filter;
  }, [memory, query, filter]);
  const [focusedMaterial, setFocusedMaterial] = useState<string | null>(null);
  const demands = useMemo(() => collectMaterialDemands(document), [document.nodes]);
  const reviews = useMemo(
    () =>
      new Set(document.nodes.filter((n) => n.data.operationCode === REVIEW_OPERATION_CODE).map((n) => n.id)),
    [document.nodes],
  );
  const hasReviews = reviews.size > 0;
  const issues = useMemo(() => validateWorkflow(document), [document.nodes, document.edges, document.route]);
  const materials = useMemo(
    () =>
      demands.map((demand) => ({
        demand,
        entry: stocks[demand.id],
        assessment: assessMaterial(demand, stocks[demand.id]),
      })),
    [demands, stocks],
  );
  const term = query.trim().toLowerCase();
  const matches = term
    ? materials.filter(({ demand }) =>
        [demand.name, demand.code, ...demand.names].some((value) => value.toLowerCase().includes(term)),
      )
    : materials;
  const reviewed = materials.filter((item) =>
    ['shortage', 'sufficient'].includes(item.assessment.status),
  ).length;
  const counts = { all: matches.length, unresolved: 0, shortage: 0, sufficient: 0 };
  const visible = matches.filter(({ demand, assessment }) => {
    const category =
      assessment.status === 'shortage' || assessment.status === 'sufficient'
        ? assessment.status
        : 'unresolved';
    counts[category]++;
    return filter === 'all' || filter === category || demand.id === focusedMaterial;
  });
  const warningCount = issues.filter(({ severity }) => severity === 'warning').length;
  const errorCount = issues.length - warningCount + (basicValid ? 0 : 1);
  const hasIssues = Boolean(errorCount || warningCount);

  return (
    <div className="exp-review">
      <div className="exp-review-heading">
        <h2>
          <span className="exp-heading-icon">
            <Package size={21} />
          </span>
          物料核对与补料建议
        </h2>
        <div className="exp-review-actions">
          {!!materials.length && <FormTrigger label="智能核料" />}
          <button className="exp-button" onClick={() => void copySummary()}>
            <Copy size={16} />
            复制 JSON
          </button>
          <button className="exp-button exp-primary" onClick={exportSummary}>
            <Download size={16} />
            导出实验草稿
          </button>
        </div>
      </div>
      {hasReviews && (
        <div className="wf-review-note">
          <Atom size={17} />
          <div>
            <strong>模型路线评审</strong>
            <span>
              起始结构按 SMILES 归并，模型命中仅表示参考库收录。实际用量、单位和可用库存需手工核对。
            </span>
          </div>
        </div>
      )}
      <div className="exp-review-layout">
        <section className="exp-material-section" aria-label="实验物料核对">
          <div className="exp-material-heading">
            <h3>
              物料需求清单 <span aria-live="polite">{visible.length}</span>
            </h3>
            {materials.length > 0 && (
              <div className="exp-material-search">
                <Search size={16} />
                <input
                  type="search"
                  ref={search}
                  aria-label="搜索物料名称或编码"
                  placeholder="搜索物料名称或编码"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
                {query && (
                  <button
                    aria-label="清空物料搜索"
                    type="button"
                    onClick={() => {
                      setQuery('');
                      search.current?.focus();
                    }}
                  >
                    <X size={15} />
                  </button>
                )}
              </div>
            )}
          </div>
          <div className="exp-review-overview" role="group" aria-label="筛选物料">
            {materialFilters.map(({ id, label, icon: Icon, tone }) => (
              <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)}>
                <Icon size={16} aria-hidden="true" className={tone} />
                <span>{label}</span>
                <strong>{counts[id]}</strong>
              </button>
            ))}
          </div>
          {visible.length ? (
            <div className="exp-material-list">
              {visible.map((item) => (
                <MaterialCard
                  key={item.demand.id}
                  {...item}
                  review={hasReviews && item.demand.references.every((ref) => reviews.has(ref.nodeId))}
                  openParameter={openParameter}
                  onFocusChange={setFocusedMaterial}
                />
              ))}
            </div>
          ) : (
            <div className="exp-empty-materials exp-panel">
              {term ? <Search size={26} /> : <Package size={26} />}
              <h3>
                {term ? '未找到匹配的物料' : materials.length ? '此分类没有物料' : '尚未识别到物料需求'}
              </h3>
              <button
                className="exp-button"
                onClick={() => {
                  if (!materials.length) openParameter();
                  else {
                    setFilter('all');
                    setQuery('');
                  }
                }}
              >
                {materials.length ? '查看全部物料' : '前往配置物料'}
              </button>
            </div>
          )}
        </section>
        <aside className="exp-review-aside">
          <section className="exp-panel exp-progress">
            <div className="exp-progress-head">
              <svg viewBox="0 0 60 60" aria-hidden="true">
                <circle r="25" cx="30" cy="30" />
                <circle
                  r="25"
                  cx="30"
                  cy="30"
                  transform="rotate(-90 30 30)"
                  pathLength="100"
                  strokeDasharray="100"
                  strokeDashoffset={100 - (100 * reviewed) / Math.max(1, materials.length)}
                />
              </svg>
              <ListChecks size={23} />
              <div>
                <h3>物料核对进度</h3>
                <p>
                  <strong>{reviewed}</strong> / {materials.length} 项已核对
                </p>
              </div>
            </div>
            {hasIssues && (
              <button
                type="button"
                className="exp-issue-jump"
                onClick={() => {
                  validation.current?.scrollIntoView({ block: 'center' });
                  validation.current
                    ?.querySelector<HTMLButtonElement>('.exp-issue')
                    ?.focus({ preventScroll: true });
                }}
              >
                查看 {errorCount + warningCount} 项流程提示 <ChevronRight size={14} />
              </button>
            )}
            <div className="exp-inventory-note">
              <Info size={15} />
              <span>
                <strong>尚未连接实时库存</strong>。请手动填写可用量，单位一致后计算差额。
              </span>
            </div>
          </section>
          <section
            className="exp-validation-panel exp-panel"
            tabIndex={-1}
            ref={validation}
            aria-label="流程结构与参数检查"
          >
            <div className="exp-validation-heading">
              <ShieldCheck size={18} />
              <div>
                <h3>流程结构与参数检查</h3>
                <p>
                  {hasIssues
                    ? `${errorCount} 项错误 · ${warningCount} 项提醒`
                    : '本次检查未发现结构或参数问题'}
                </p>
              </div>
            </div>
            {hasIssues && (
              <div className="exp-issues">
                {!basicValid && (
                  <button className="exp-issue is-error" onClick={openBasic}>
                    <AlertCircle size={15} />
                    <span>实验名称尚未完成，返回基本信息填写明确名称。</span>
                    <ChevronRight size={15} />
                  </button>
                )}
                {issues.map((issue, index) => (
                  <button
                    className={`exp-issue ${issue.severity === 'error' ? 'is-error' : ''}`}
                    key={`${issue.code}-${issue.nodeId}-${index}`}
                    onClick={() => openParameter(issue.nodeId, issue.field)}
                  >
                    <AlertCircle size={15} />
                    <span>{issue.message}</span>
                    <ChevronRight size={15} />
                  </button>
                ))}
              </div>
            )}
            <div className="exp-validation-caption">
              仅检查流程结构和参数格式。实验可行性与设备适配需另行确认。
            </div>
          </section>
          <button className="exp-button exp-review-back" onClick={() => openParameter()}>
            <ArrowLeft size={16} />
            返回设置参数
          </button>
        </aside>
      </div>
    </div>
  );
}

const MaterialCard = memo(
  function MaterialCard({
    demand,
    entry,
    assessment,
    review,
    openParameter,
    onFocusChange,
  }: {
    review: boolean;
    demand: MaterialDemand;
    entry?: ManualStockEntry;
    assessment: MaterialAssessment;
    openParameter: (nodeId: string, field?: string) => void;
    onFocusChange: (id: string | null) => void;
  }) {
    const draftId = useWorkflow((s) => s.document.id);
    const expanded = workspacePosition(draftId).materials.expanded;
    const stock = entry ?? defaultStock(demand);
    const suffix = demand.code || demand.references[0]?.fieldKey || demand.id;
    // SMILES-based material identifiers can contain spaces, which split ARIA references.
    const fieldId = useId();
    const stockId = 'stock-' + fieldId;
    const feedbackId = `${stockId}-feedback`;
    const timestamp = Date.parse(stock.updatedAt);
    const fix =
      demand.references.find((reference) => reference.quantityState !== 'specified') ??
      (['incomplete-demand', 'unit-conflict'].includes(assessment.status) ? demand.references[0] : undefined);
    const StatusIcon =
      assessment.status === 'sufficient' ? Check : assessment.status === 'shortage' ? AlertCircle : Info;

    const coverage =
      assessment.deficit !== null &&
      assessment.available !== null &&
      assessment.required !== null &&
      assessment.required > 0
        ? Math.min(100, (assessment.available / assessment.required) * 100)
        : null;
    return (
      <article
        className={`exp-material-card exp-panel status-${assessment.status}`}
        data-demand={demand.id}
        onFocus={() => onFocusChange(demand.id)}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) onFocusChange(null);
        }}
      >
        <div className="exp-material-top">
          <span className="exp-material-avatar">{review ? <Atom size={16} /> : <Package size={16} />}</span>
          <div>
            <h4>{demand.name}</h4>
            <code>{demand.code || '物料编码待填写'}</code>
          </div>
          <AskHere
            label="问这项物料"
            question={'核对物料 ' + (demand.code || demand.name) + ' 的需求和库存'}
          />
          <span className={`exp-material-status ${assessment.status}`}>
            <StatusIcon size={13} /> {assessment.label}
          </span>
        </div>
        <div className="exp-material-content">
          <div className="exp-material-demand">
            <span className="exp-data-label">流程需求量</span>
            <strong>{demandLabel(demand)}</strong>
            <span className="exp-material-refs">
              来自 {new Set(demand.references.map((reference) => reference.nodeId)).size}{' '}
              {review ? '项评审' : '个操作'}
            </span>
          </div>
          <div className="exp-stock-field">
            <label htmlFor={stockId}>已核对可用量</label>
            <input
              id={stockId}
              type="number"
              min="0"
              step="any"
              inputMode="decimal"
              aria-label={`可用量：${suffix}`}
              aria-invalid={assessment.status === 'invalid-stock' || undefined}
              aria-describedby={assessment.status === 'invalid-stock' ? feedbackId : undefined}
              placeholder="尚未核对"
              value={stock.available}
              onChange={(event) => updateStock(demand, { available: event.target.value })}
            />
          </div>
          <div className="exp-stock-field exp-unit-field">
            <label htmlFor={`unit-${fieldId}`}>可用量单位</label>
            <input
              id={`unit-${fieldId}`}
              aria-label={`可用量单位：${suffix}`}
              placeholder="填写单位"
              maxLength={30}
              aria-invalid={assessment.status === 'unit-mismatch' || undefined}
              aria-describedby={assessment.status === 'unit-mismatch' ? feedbackId : undefined}
              value={stock.unit}
              onChange={(event) => updateStock(demand, { unit: event.target.value })}
            />
          </div>
          <div className="exp-stock-source">
            <span className="exp-data-label">数据来源</span>
            <strong>
              <UserRound size={14} />
              手动核对
            </strong>
            <span>{Number.isFinite(timestamp) ? stockTime.format(timestamp) : '尚无核对记录'}</span>
          </div>
        </div>
        {coverage !== null && (
          <div className="stock-coverage" aria-label="已核对数量占需求比例">
            <div>
              <i style={{ transform: 'scaleX(' + coverage / 100 + ')' }} />
            </div>
            <span>手动核对覆盖 {coverage < 100 ? Math.floor(coverage * 10) / 10 : 100}%</span>
          </div>
        )}
        <div className="exp-material-result" role="status">
          <span className={`exp-result-icon ${assessment.status}`}>
            <StatusIcon size={15} />
          </span>
          <p id={feedbackId}>{assessment.message}</p>
          {fix && (
            <button className="exp-button" onClick={() => openParameter(fix.nodeId, fix.parameterKey)}>
              修改需求参数
            </button>
          )}
        </div>
        <details
          className="exp-material-details"
          open={expanded.has(demand.id)}
          onToggle={(e) => {
            if (e.currentTarget.open) expanded.add(demand.id);
            else expanded.delete(demand.id);
          }}
        >
          <summary>
            <ChevronDown size={15} />
            查看需求来源与核对备注{stock.sourceNote.trim() && <Check aria-label="已有备注" size={14} />}
          </summary>
          {!!demand.notes.length && (
            <ul className="exp-material-notes">
              {demand.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          )}
          <div className="exp-reference-list">
            {demand.references.map((reference, index) => (
              <button
                key={`${reference.nodeId}-${reference.fieldKey}-${index}`}
                onClick={() => openParameter(reference.nodeId, reference.parameterKey)}
              >
                <Workflow size={14} />
                <span>
                  {reference.nodeName} / {reference.fieldLabel}
                </span>
                <code>
                  {reference.quantity === null
                    ? '用量未明确'
                    : `${reference.quantity} ${reference.unit || '单位未明确'}`}
                </code>
              </button>
            ))}
          </div>
          <label htmlFor={`source-${fieldId}`}>
            核对来源说明 <span>选填，如库位、单据或核对人员</span>
          </label>
          <input
            id={`source-${fieldId}`}
            aria-label={`核对来源说明：${suffix}`}
            maxLength={200}
            value={stock.sourceNote}
            onChange={(event) => updateStock(demand, { sourceNote: event.target.value })}
            placeholder="填写本次手动核对的依据"
          />
        </details>
      </article>
    );
  },
  (previous, next) =>
    previous.demand === next.demand &&
    previous.entry === next.entry &&
    previous.review === next.review &&
    previous.openParameter === next.openParameter &&
    previous.onFocusChange === next.onFocusChange,
);

export default ExperimentWizard;
