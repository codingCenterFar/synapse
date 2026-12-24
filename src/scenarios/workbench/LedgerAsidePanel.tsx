import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  Cpu,
  Crosshair,
  Edit3,
  FileCheck2,
  LoaderCircle,
  Orbit,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Scale,
  Scissors,
  Send,
  ShieldAlert,
  ShoppingCart,
  SlidersHorizontal,
  Sparkles,
  Terminal,
  Wand2,
  X,
} from 'lucide-react';
import type { StepEvidence } from '../../evidence/types';
import { MoleculeView } from '../../components/MoleculeView';
import { InspectMolecule } from '../../spatial/InspectMolecule';
import { useConformer } from '../../spatial/preview';
import { humanizePatentCondition } from './chemical-lexicon';
import { mountHeroTurntable, type HeroTurntableController } from './hero-3d-stage';
import { diffLedgers, molecularFormula, molecularWeight, type ProcessLedger } from './metrics';
import { SCALE_TIERS } from './scale-rules';
import type {
  BatchCommandResult,
  BatchSuggestion,
  CritiqueCard,
  CritiqueDecision,
  CritiqueDimension,
  MoleculeNode,
  PrecheckResult,
  ReactionCondition,
  ReactionNode,
  ScaleAlert,
  ScaleAssessment,
  ScaleTier,
} from './types';
import type { CanvasSelection } from './WorkbenchCanvas';

const Thumbnail = lazy(() => import('../../spatial/Thumbnail'));

export type RightTab = 'ledger' | 'diagnostics' | 'ai';

interface LedgerAsidePanelProps {
  activeTab: RightTab;
  onChangeTab: (tab: RightTab) => void;
  focusMolecule: MoleculeNode | null;
  isFocusSelected: boolean;
  selectedReaction: ReactionNode | null;
  selectedReactionEvidence?: StepEvidence | null;
  evidenceByRxnId?: Record<string, StepEvidence>;
  evidenceBusy?: boolean;
  stockMoleculeIds?: Set<string>;
  stockCatalogSize?: number;
  onAdoptPatentEvidence?: (rxnId: string) => void;
  onQuickPatchReaction: (rxnId: string, patch: Partial<ReactionCondition>) => void;
  onOpenFullReactionModal: (rxnId: string) => void;
  onEditMolecule: (molId: string) => void;
  onMarkStarting: (molId: string) => void;
  onPruneMolecule: (molId: string) => void;
  onInsertBefore: (molId: string) => void;
  ledger: ProcessLedger;
  baselineLedger: ProcessLedger;
  isBaseline: boolean;
  scale: ScaleTier;
  scaleAssessment: ScaleAssessment;
  scaleAlerts: ScaleAlert[];
  precheck: PrecheckResult | null;
  precheckBusy: boolean;
  critiques: CritiqueCard[];
  critiqueEngine?: 'llm' | 'heuristic-fallback';
  critiqueModel?: string;
  critiqueNotice?: string;
  critiqueBusy: boolean;
  batchResult: BatchCommandResult | null;
  batchBusy: boolean;
  onRunCritique: (focusTopic?: string) => void;
  onDecideCritique: (id: string, decision: CritiqueDecision, dismissReason?: string) => void;
  onRunBatchCommand: (instruction: string) => void;
  onClearBatch: () => void;
  onApplyBatchSuggestion: (suggestion: BatchSuggestion) => void;
  onFocusCanvas: (sel: CanvasSelection) => void;
}

const DIM_LABELS: Record<CritiqueDimension, string> = {
  convergence: '收敛性',
  selectivity: '选择性与副反应',
  protecting_groups: '保护基冗余',
  workup: '后处理难度',
};

const QUICK_PURIFICATIONS = ['重结晶', '打浆', '萃取分液', '减压蒸馏', '柱层析'];
const QUICK_TEMPS = [-78, -20, 0, 25, 80, 120];
const QUICK_SOLVENTS = ['H₂O', 'EtOH', 'EtOAc', '2-MeTHF', 'THF', 'DCM', 'DMF'];
const ROLE_CN = { solvent: '溶剂', catalyst: '催化', reagent: '试剂' } as const;

function DeltaPill({
  value,
  suffix = '',
  lowerIsBetter = true,
}: {
  value: number | null;
  suffix?: string;
  lowerIsBetter?: boolean;
}) {
  if (value === null || value === 0) return <span className="wb-delta flat">持平</span>;
  const good = lowerIsBetter ? value < 0 : value > 0;
  return (
    <span className={`wb-delta ${good ? 'good' : 'bad'}`}>
      {value > 0 ? `+${value}` : value}
      {suffix}
    </span>
  );
}

function InstantReactionTuner({
  reaction,
  evidence,
  evidenceBusy,
  onAdoptPatent,
  onPatch,
  onOpenFull,
}: {
  reaction: ReactionNode;
  evidence?: StepEvidence | null;
  evidenceBusy?: boolean;
  onAdoptPatent?: (rxnId: string) => void;
  onPatch: (rxnId: string, patch: Partial<ReactionCondition>) => void;
  onOpenFull: (rxnId: string) => void;
}) {
  const c = reaction.conditions;
  const [catDraft, setCatDraft] = useState(c.catalyst);

  useEffect(() => {
    setCatDraft(c.catalyst);
  }, [reaction.id, c.catalyst]);

  const hasSolvent = Boolean(c.solvent.trim());
  const hasTemp = c.temperatureC !== null && Number.isFinite(c.temperatureC);
  const hasPur = Boolean(c.purification.trim());
  const topPat = evidence?.patents[0] ?? null;

  return (
    <section className="wb-tuner-card" aria-label="反应条件免弹窗快编与专利循证">
      <div className="wb-tuner-head">
        <strong title={reaction.name}>
          <SlidersHorizontal size={12} /> 快编 · {reaction.name}
        </strong>
        <button type="button" onClick={() => onOpenFull(reaction.id)}>
          完整条件与历史 →
        </button>
      </div>

      {/* Parameter Completeness Checklist for CMC Readiness Gate */}
      {reaction.status !== 'manual' && (
        <div className="wb-completeness-row" aria-label="工艺核心参数完备度">
          <span className={hasSolvent ? 'done' : 'todo'}>
            {hasSolvent ? <Check size={10} /> : '○'} 溶剂
          </span>
          <span className={hasTemp ? 'done' : 'todo'}>
            {hasTemp ? <Check size={10} /> : '○'} 温度
          </span>
          <span className={hasPur ? 'done' : 'todo'}>
            {hasPur ? <Check size={10} /> : '○'} 纯化后处理
          </span>
        </div>
      )}

      {/* Real USPTO 537,714-Patent Evidence Box */}
      {reaction.status !== 'manual' && (
        <div className="wb-patent-box" aria-label="USPTO 专利循证记录">
          {evidenceBusy && !evidence ? (
            <span className="wb-patent-loading">
              <LoaderCircle size={12} className="spin" /> 检索本机 53.7 万条 USPTO 专利反应库…
            </span>
          ) : evidence && evidence.patents.length > 0 ? (
            <>
              <div className="wb-patent-head">
                <span>
                  <FileCheck2 size={12} />
                  <b>USPTO 专利循证</b> · 命中 {evidence.neighbors} 篇（
                  {topPat?.match === 'exact'
                    ? '100% 同结构记录'
                    : `最高相似 ${Math.round((topPat?.similarity ?? 0) * 100)}%`}
                  ）
                </span>
                {onAdoptPatent && (
                  <button
                    type="button"
                    className="wb-patent-adopt-btn"
                    onClick={() => onAdoptPatent(reaction.id)}
                  >
                    一键填入先例
                  </button>
                )}
              </div>
              {evidence.predictions.length > 0 ? (
                <div className="wb-patent-votes">
                  {evidence.predictions.map((pred) => (
                    <span key={pred.role} className="wb-patent-vote-pill">
                      <em>{ROLE_CN[pred.role]}</em>
                      <b>{humanizePatentCondition(pred.value)}</b>
                      <small>{pred.support}篇投票</small>
                    </span>
                  ))}
                </div>
              ) : topPat ? (
                <div className="wb-patent-votes">
                  {(['solvent', 'catalyst', 'reagent'] as const).map((r) =>
                    topPat.conditions[r] ? (
                      <span key={r} className="wb-patent-vote-pill">
                        <em>{ROLE_CN[r]}</em>
                        <b>{humanizePatentCondition(topPat.conditions[r]!)}</b>
                      </span>
                    ) : null,
                  )}
                </div>
              ) : null}
              <div className="wb-patent-ids">
                {evidence.patents.slice(0, 4).map((p) => (
                  <code key={p.id} title={`行号 #${p.row} · ${p.match === 'exact' ? '完全一致结构' : `相似度 ${(p.similarity * 100).toFixed(1)}%`}`}>
                    {p.id}
                    {p.match === 'exact' ? ' ★' : ` ${Math.round(p.similarity * 100)}%`}
                  </code>
                ))}
                {evidence.papers.length > 0 && (
                  <span className="wb-paper-tag" title={evidence.papers.map((x) => `${x.title} (${x.doi})`).join('\n')}>
                    <BookOpen size={10} /> {evidence.papers.length} 篇主题文献
                  </span>
                )}
              </div>
            </>
          ) : (
            <span className="wb-patent-empty">
              USPTO 反应近邻库未检索到强相似先例，请人工指定溶剂、温度与纯化方案。
            </span>
          )}
        </div>
      )}

      <div className="wb-tuner-group">
        <span>纯化方式（点击立即联动放大评估）</span>
        <div className="wb-tuner-chips">
          {QUICK_PURIFICATIONS.map((p) => (
            <button
              key={p}
              type="button"
              className={`wb-tuner-chip ${p === '柱层析' ? 'warn-chip' : ''}`}
              aria-pressed={c.purification === p}
              onClick={() => onPatch(reaction.id, { purification: c.purification === p ? '' : p })}
            >
              {p}
            </button>
          ))}
        </div>
      </div>

      <div className="wb-tuner-group">
        <span>反应温度</span>
        <div className="wb-tuner-chips">
          {QUICK_TEMPS.map((t) => (
            <button
              key={t}
              type="button"
              className={`wb-tuner-chip ${t <= -20 ? 'warn-chip' : ''}`}
              aria-pressed={c.temperatureC === t}
              onClick={() => onPatch(reaction.id, { temperatureC: c.temperatureC === t ? null : t })}
            >
              {t}℃
            </button>
          ))}
        </div>
      </div>

      <div className="wb-tuner-group">
        <span>主溶剂</span>
        <div className="wb-tuner-chips">
          {QUICK_SOLVENTS.map((s) => (
            <button
              key={s}
              type="button"
              className={`wb-tuner-chip ${s === 'DCM' || s === 'DMF' ? 'warn-chip' : ''}`}
              aria-pressed={c.solvent === s}
              onClick={() => onPatch(reaction.id, { solvent: c.solvent === s ? '' : s })}
            >
              {s}
            </button>
          ))}
        </div>
      </div>

      <div className="wb-tuner-group">
        <span>催化剂 / 保护基标记</span>
        <div className="wb-tuner-row">
          <input
            value={catDraft}
            placeholder="输入催化剂，回车应用（如 Pd(OAc)2 / NiCl2）"
            onChange={(e) => setCatDraft(e.target.value)}
            onBlur={() => {
              if (catDraft.trim() !== c.catalyst) onPatch(reaction.id, { catalyst: catDraft.trim() });
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && catDraft.trim() !== c.catalyst) {
                onPatch(reaction.id, { catalyst: catDraft.trim() });
              }
            }}
          />
          <button
            type="button"
            className="wb-tuner-chip"
            aria-pressed={c.isProtectingGroup === true}
            onClick={() =>
              onPatch(reaction.id, {
                isProtectingGroup: c.isProtectingGroup === true ? false : true,
              })
            }
          >
            保护基步
          </button>
        </div>
      </div>
    </section>
  );
}

const ROLE_ACCENT_HEX = {
  target: 0x8d7bff,
  starting: 0x38e4cf,
  intermediate: 0x62a4ff,
} as const;

function Molecule3DPod({
  molecule,
  isSelected,
  stockVerified,
  stockCatalogSize,
  onEditMolecule,
  onMarkStarting,
  onPruneMolecule,
  onInsertBefore,
}: {
  molecule: MoleculeNode;
  isSelected: boolean;
  stockVerified: boolean | null;
  stockCatalogSize?: number;
  onEditMolecule: (id: string) => void;
  onMarkStarting: (id: string) => void;
  onPruneMolecule: (id: string) => void;
  onInsertBefore: (id: string) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HeroTurntableController | null>(null);
  const [webglFailed, setWebglFailed] = useState(false);
  const [spinning, setSpinning] = useState(true);
  const { model, error: conformerError } = useConformer(molecule.smiles, false);
  const formula = molecularFormula(molecule.smiles);
  const mw = molecularWeight(molecule.smiles);
  const roleLabel =
    molecule.role === 'target' ? '目标分子' : molecule.role === 'starting' ? '外购起点' : '关键中间体';

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || webglFailed) return;
    const ctrl = mountHeroTurntable(canvas, () => setWebglFailed(true));
    stageRef.current = ctrl;
    return () => {
      ctrl.dispose();
      stageRef.current = null;
    };
  }, [webglFailed]);

  useEffect(() => {
    stageRef.current?.setModel(model, ROLE_ACCENT_HEX[molecule.role]);
  }, [model, molecule.role]);

  useEffect(() => {
    stageRef.current?.setSpin(spinning);
  }, [spinning]);

  return (
    <section className={`wb-3d-pod role-${molecule.role}`} aria-label="3D 分子实时检视舱">
      <div className="wb-3d-pod-head">
        <div className="wb-3d-pod-title">
          <span className="wb-3d-pod-role">
            <Orbit size={11} />
            3D · {roleLabel}
          </span>
          <strong title={molecule.name}>
            {molecule.name}
            {isSelected && <em className="wb-3d-sel-badge">当前</em>}
          </strong>
        </div>
        <div className="wb-3d-pod-actions">
          {!webglFailed && (
            <>
              <button
                type="button"
                className="wb-pod-icon-btn"
                title={spinning ? '暂停旋转' : '继续旋转'}
                aria-pressed={spinning}
                onClick={() => setSpinning((v) => !v)}
              >
                {spinning ? <Pause size={12} /> : <Play size={12} />}
              </button>
              <button
                type="button"
                className="wb-pod-icon-btn"
                title="重置视角"
                onClick={() => stageRef.current?.reset()}
              >
                <RotateCcw size={12} />
              </button>
            </>
          )}
          <InspectMolecule name={molecule.name} smiles={molecule.smiles} label="全屏" className="wb-pod-btn" />
        </div>
      </div>

      {webglFailed ? (
        <div className="wb-3d-orbit-stage">
          <Suspense fallback={<MoleculeView smiles={molecule.smiles} width={174} height={100} />}>
            <div className="wb-3d-pod-model">
              <Thumbnail smiles={molecule.smiles} />
            </div>
          </Suspense>
        </div>
      ) : (
        <div className="wb-hero-stage">
          <canvas
            ref={canvasRef}
            className="wb-hero-canvas"
            aria-label={`${molecule.name} 三维构象旋转台`}
          />
          {!model && !conformerError && (
            <div className="wb-hero-loading">
              <LoaderCircle size={16} className="spin" />
              <span>生成 3D 构象…</span>
            </div>
          )}
          <span className="wb-hero-hint">拖拽 360° 观察 · 滚轮缩放</span>
        </div>
      )}

      <div className="wb-3d-pod-meta">
        <span>{formula ?? '—'}</span>
        <span>{mw !== null ? `MW ${mw.toFixed(2)} Da` : 'MW —'}</span>
        {molecule.role !== 'target' && stockVerified !== null && (
          <em
            className={`wb-stock-pill ${stockVerified ? 'hit' : 'miss'}`}
            title={`本机 PaRoutes v2 标准商业起始物参考集（共 ${(stockCatalogSize ?? 20342).toLocaleString('zh-CN')} 种结构）`}
          >
            {stockVerified ? 'PaRoutes 库命中' : '未命中标准库'}
          </em>
        )}
        <code title={molecule.smiles}>{molecule.smiles}</code>
      </div>

      <div className="wb-mol-quickbar" role="toolbar" aria-label="快捷分子手术">
        <button type="button" onClick={() => onEditMolecule(molecule.id)}>
          <Edit3 size={11} /> 改结构
        </button>
        {molecule.role === 'intermediate' && (
          <button type="button" onClick={() => onMarkStarting(molecule.id)}>
            <ShoppingCart size={11} /> 设外购
          </button>
        )}
        <button type="button" onClick={() => onInsertBefore(molecule.id)}>
          <Plus size={11} /> 前插步
        </button>
        {molecule.role !== 'target' && (
          <button type="button" className="danger" onClick={() => onPruneMolecule(molecule.id)}>
            <Scissors size={11} /> 剪枝
          </button>
        )}
      </div>
    </section>
  );
}

export function LedgerAsidePanel({
  activeTab,
  onChangeTab,
  focusMolecule,
  isFocusSelected,
  selectedReaction,
  selectedReactionEvidence,
  evidenceByRxnId,
  evidenceBusy,
  stockMoleculeIds,
  stockCatalogSize,
  onAdoptPatentEvidence,
  onQuickPatchReaction,
  onOpenFullReactionModal,
  onEditMolecule,
  onMarkStarting,
  onPruneMolecule,
  onInsertBefore,
  ledger,
  baselineLedger,
  isBaseline,
  scale,
  scaleAssessment,
  scaleAlerts,
  precheck,
  precheckBusy,
  critiques,
  critiqueEngine,
  critiqueModel,
  critiqueNotice,
  critiqueBusy,
  batchResult,
  batchBusy,
  onRunCritique,
  onDecideCritique,
  onRunBatchCommand,
  onClearBatch,
  onApplyBatchSuggestion,
  onFocusCanvas,
}: LedgerAsidePanelProps) {
  const [aiSubTab, setAiSubTab] = useState<'critique' | 'batch'>('critique');
  const [batchInput, setBatchInput] = useState('');
  const [dimFilter, setDimFilter] = useState<'all' | CritiqueDimension>('all');
  const [dismissingId, setDismissingId] = useState<string | null>(null);
  const [dismissDraft, setDismissDraft] = useState('');

  const delta = diffLedgers(baselineLedger, ledger);
  const scaleMeta = SCALE_TIERS.find((s) => s.id === scale);
  const totalIssues = scaleAlerts.length + (precheck?.issues.length ?? 0);
  const pendingCritiques = critiques.filter((c) => c.decision === 'pending').length;

  const visibleCritiques =
    dimFilter === 'all' ? critiques : critiques.filter((c) => c.dimension === dimFilter);

  return (
    <aside className="wb-right-pane sim-pane">
      <div className="sim-segment wb-right-tabs" role="tablist" aria-label="右侧分析面板">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'ledger'}
          aria-pressed={activeTab === 'ledger'}
          onClick={() => onChangeTab('ledger')}
        >
          <Activity size={13} />
          工艺账本
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'diagnostics'}
          aria-pressed={activeTab === 'diagnostics'}
          onClick={() => onChangeTab('diagnostics')}
        >
          <ShieldAlert size={13} />
          诊断 {totalIssues > 0 && <em className="wb-tab-count">{totalIssues}</em>}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'ai'}
          aria-pressed={activeTab === 'ai'}
          onClick={() => onChangeTab('ai')}
        >
          <Sparkles size={13} />
          AI 助理 {pendingCritiques > 0 && <em className="wb-tab-count">{pendingCritiques}</em>}
        </button>
      </div>

      <div className="wb-right-scroll">
        {selectedReaction && activeTab !== 'ai' && (
          <InstantReactionTuner
            reaction={selectedReaction}
            evidence={selectedReactionEvidence}
            evidenceBusy={evidenceBusy}
            onAdoptPatent={onAdoptPatentEvidence}
            onPatch={onQuickPatchReaction}
            onOpenFull={onOpenFullReactionModal}
          />
        )}

        {!selectedReaction && focusMolecule && activeTab === 'ledger' && (
          <Molecule3DPod
            molecule={focusMolecule}
            isSelected={isFocusSelected}
            stockVerified={stockMoleculeIds ? stockMoleculeIds.has(focusMolecule.id) : null}
            stockCatalogSize={stockCatalogSize}
            onEditMolecule={onEditMolecule}
            onMarkStarting={onMarkStarting}
            onPruneMolecule={onPruneMolecule}
            onInsertBefore={onInsertBefore}
          />
        )}

        {activeTab === 'ledger' && (
          <>
            <div className="wb-gate-card" data-ready={ledger.canAdopt}>
              {ledger.canAdopt ? (
                <>
                  <CheckCircle2 size={16} />
                  <div>
                    <strong>拓扑闭合 · 可采纳进入实验编排</strong>
                    <p>
                      {ledger.manualCount > 0
                        ? `含 ${ledger.manualCount} 个蓝虚线人工经验步，已计入全局账本并透传备注。`
                        : '当前分支无未闭合断链，可直接采纳流转。'}
                    </p>
                  </div>
                </>
              ) : (
                <>
                  <AlertTriangle size={16} />
                  <div>
                    <strong>存在 {ledger.brokenCount} 处未闭合断链</strong>
                    <p>点击画布红虚线断链，可用 AI 局部桥接缝合或转为人工经验步后再采纳。</p>
                  </div>
                </>
              )}
            </div>

            <div className="wb-kpi-grid">
              <div className="wb-kpi">
                <span>总步数</span>
                <strong>{ledger.totalSteps}</strong>
                {!isBaseline && <DeltaPill value={delta.totalSteps} lowerIsBetter />}
              </div>
              <div className="wb-kpi">
                <span>最长线性步 (LLS)</span>
                <strong>{ledger.lls}</strong>
                {!isBaseline && <DeltaPill value={delta.lls} lowerIsBetter />}
              </div>
              <div className="wb-kpi">
                <span>收敛度 (总/LLS)</span>
                <strong>{ledger.convergenceIndex}</strong>
                <span className="wb-kpi-track">
                  <i style={{ width: `${Math.min(100, Math.round((ledger.convergenceIndex / 2.5) * 100))}%` }} />
                </span>
                {!isBaseline && <DeltaPill value={delta.convergenceIndex} lowerIsBetter={false} />}
              </div>
              <div className="wb-kpi">
                <span>外购原料数</span>
                <strong>{ledger.startingCount}</strong>
                {!isBaseline && <DeltaPill value={delta.startingCount} lowerIsBetter />}
              </div>
              <div className="wb-kpi">
                <span>保护基占比</span>
                <strong>{ledger.pgRatio}%</strong>
                <span className="wb-kpi-track warn">
                  <i style={{ width: `${Math.min(100, ledger.pgRatio)}%` }} />
                </span>
                <small>{ledger.pgSteps} 步</small>
                {!isBaseline && <DeltaPill value={delta.pgRatio} suffix="%" lowerIsBetter />}
              </div>
              <div className="wb-kpi" title={ledger.atomEconomyNote}>
                <span>估算原子经济性</span>
                <strong>
                  {ledger.estimatedAtomEconomy !== null
                    ? `${ledger.estimatedAtomEconomy}%`
                    : ledger.brokenCount > 0 || ledger.manualCount > 0
                      ? '待配平'
                      : '—'}
                </strong>
                <span className="wb-kpi-track teal">
                  <i style={{ width: `${Math.min(100, Math.max(0, ledger.estimatedAtomEconomy ?? 0))}%` }} />
                </span>
                {!isBaseline && (
                  <DeltaPill value={delta.estimatedAtomEconomy} suffix="%" lowerIsBetter={false} />
                )}
              </div>
            </div>

            <p className="sim-hint wb-ledger-note">
              {ledger.atomEconomyNote}。单击任意反应节点可在上方免弹窗即时调参并观察放大压力变化。
            </p>
          </>
        )}

        {activeTab === 'diagnostics' && (
          <>
            <div className="wb-engine-strip">
              <span>
                <Cpu size={13} />
                {precheckBusy
                  ? 'RDKit 机理扫描中…'
                  : precheck?.engine === 'rdkit'
                    ? `RDKit 机理+SMARTS · ${precheck.elapsedMs}ms`
                    : `快速预检 · ${precheck?.elapsedMs ?? 0}ms`}
              </span>
              <span>
                <FileCheck2 size={13} />
                {evidenceBusy
                  ? '检索 USPTO 库…'
                  : `USPTO 专利循证 ${Object.keys(evidenceByRxnId ?? {}).length} 步`}
              </span>
            </div>

            <div className={`wb-cmc-verdict state-${scaleAssessment.status}`} role="status">
              <div className="wb-cmc-verdict-head">
                <strong>
                  {scaleMeta?.label}（{scaleMeta?.range}）· {scaleAssessment.badgeLabel}
                </strong>
              </div>
              <p>{scaleAssessment.summary}</p>
            </div>

            <div className="wb-diag-group">
              <h3>双层放大压力评估（反应机理固有风险 + ICH Q3C/Q3D/CHEM21）</h3>
              {!scaleAlerts.length && (
                <p className="wb-diag-ok">
                  {scaleAssessment.status === 'verified-pass'
                    ? '当前规模下所有反应机理与设定条件均通过 ICH / CHEM21 规则核验。'
                    : '未检出结构固有高危放大红线；点击画布反应节点补齐溶剂、温度与纯化方式后即可完成循证放行。'}
                </p>
              )}
              {scaleAlerts.map((alert) => (
                <div key={alert.id} className={`wb-diag-card sev-${alert.severity}`}>
                  <button
                    type="button"
                    className="wb-diag-card-body"
                    onClick={() => {
                      if (alert.reactionId) onFocusCanvas({ kind: 'reaction', id: alert.reactionId });
                      else if (alert.brokenLinkId)
                        onFocusCanvas({ kind: 'broken', id: alert.brokenLinkId });
                    }}
                  >
                    <div className="wb-diag-badges">
                      {alert.source === 'mechanism' && (
                        <span className="wb-src-pill mech">RDKit 反应机理</span>
                      )}
                      {alert.source === 'patent-precedent' && (
                        <span className="wb-src-pill patent">
                          专利先例{alert.patentRef ? ` · ${alert.patentRef}` : ''}
                        </span>
                      )}
                      {alert.standard && <span className="wb-std-pill">{alert.standard}</span>}
                    </div>
                    <strong>{alert.title}</strong>
                    <p>{alert.detail}</p>
                  </button>
                  {alert.rule !== 'broken-link' && (
                    <button
                      type="button"
                      className="wb-ask-alt-btn"
                      onClick={() => {
                        onChangeTab('ai');
                        setAiSubTab('critique');
                        onRunCritique(`解决放大瓶颈：${alert.title}`);
                      }}
                    >
                      <Sparkles size={11} />
                      按需获取 AI 替代建议
                    </button>
                  )}
                </div>
              ))}
            </div>

            <div className="wb-diag-group">
              <h3>化学规则预检（原子守恒 / 官能团 / 高危）</h3>
              {!(precheck?.issues.length ?? 0) && (
                <p className="wb-diag-ok">未发现结构解析、黑名单、原子缺口或官能团冲突问题。</p>
              )}
              {(precheck?.issues ?? []).map((issue) => (
                <button
                  key={issue.id}
                  type="button"
                  className={`wb-diag-card sev-${issue.severity}`}
                  onClick={() => {
                    if (issue.nodeId) onFocusCanvas({ kind: 'molecule', id: issue.nodeId });
                    else if (issue.reactionId) onFocusCanvas({ kind: 'reaction', id: issue.reactionId });
                    else if (issue.brokenLinkId)
                      onFocusCanvas({ kind: 'broken', id: issue.brokenLinkId });
                  }}
                >
                  <strong>{issue.title}</strong>
                  <p>{issue.detail}</p>
                </button>
              ))}
            </div>
          </>
        )}

        {activeTab === 'ai' && (
          <>
            <div className="sim-segment wb-ai-subtabs">
              <button
                type="button"
                aria-pressed={aiSubTab === 'critique'}
                onClick={() => setAiSubTab('critique')}
              >
                <Sparkles size={12} />
                AI 挑刺团
              </button>
              <button
                type="button"
                aria-pressed={aiSubTab === 'batch'}
                onClick={() => setAiSubTab('batch')}
              >
                <Terminal size={12} />
                全局批量指令
              </button>
            </div>

            {aiSubTab === 'batch' ? (
              <div className="wb-batch-panel">
                <form
                  className="wb-batch-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (batchInput.trim()) onRunBatchCommand(batchInput.trim());
                  }}
                >
                  <textarea
                    rows={2}
                    value={batchInput}
                    placeholder="例如：标出所有含钯催化步骤并给无钯替代建议"
                    aria-label="全局批量诊断指令"
                    onChange={(e) => setBatchInput(e.target.value)}
                  />
                  <div className="wb-batch-form-actions">
                    <button
                      type="submit"
                      className="sim-btn primary"
                      disabled={batchBusy || !batchInput.trim()}
                    >
                      {batchBusy ? <LoaderCircle size={13} className="spin" /> : <Send size={13} />}
                      {batchBusy ? '分析中…' : '执行批量指令'}
                    </button>
                    {batchResult && (
                      <button type="button" className="sim-btn" onClick={onClearBatch}>
                        清除高亮
                      </button>
                    )}
                  </div>
                </form>

                <div className="wb-preset-chips">
                  {[
                    '标出所有含钯/贵金属催化步骤并给无钯替代建议',
                    '筛选所有柱层析或低温放大瓶颈步骤',
                    '列出所有保护基与人工经验步',
                    '标出受限溶剂并推荐绿色替代',
                  ].map((cmd) => (
                    <button
                      key={cmd}
                      type="button"
                      className="wb-preset-chip"
                      onClick={() => {
                        setBatchInput(cmd);
                        onRunBatchCommand(cmd);
                      }}
                    >
                      {cmd}
                    </button>
                  ))}
                </div>

                {batchResult && (
                  <>
                    <div className="wb-critique-notice">
                      <strong>{batchResult.summary}</strong>{' '}
                      <span>
                        （{batchResult.engine === 'llm' ? `LLM · ${batchResult.model || '企业模型'}` : '规则引擎精准匹配'}）
                      </span>
                    </div>
                    <div className="wb-critique-list">
                      {batchResult.suggestions.map((sug) => (
                        <article key={sug.id} className="wb-critique-card">
                          <header>
                            <span className="wb-critique-dim">批量命中</span>
                            {(sug.targetReactionId || sug.targetNodeId) && (
                              <button
                                type="button"
                                className="wb-locate-btn"
                                onClick={() => {
                                  if (sug.targetReactionId) {
                                    onFocusCanvas({ kind: 'reaction', id: sug.targetReactionId });
                                  } else if (sug.targetNodeId) {
                                    onFocusCanvas({ kind: 'molecule', id: sug.targetNodeId });
                                  }
                                }}
                              >
                                <Crosshair size={11} />
                                定位
                              </button>
                            )}
                          </header>
                          <strong>{sug.title}</strong>
                          <p className="wb-critique-rat">{sug.currentSummary}</p>
                          <p className="wb-critique-sug">建议：{sug.alternativeSuggestion}</p>
                          {sug.targetReactionId && sug.patchConditions && (
                            <div className="wb-critique-actions">
                              <button
                                type="button"
                                className="wb-act-btn accept"
                                onClick={() => onApplyBatchSuggestion(sug)}
                              >
                                <Wand2 size={12} />
                                应用建议条件到此步
                              </button>
                            </div>
                          )}
                        </article>
                      ))}
                    </div>
                  </>
                )}
              </div>
            ) : (
              <>
                <div className="wb-critique-head">
                  <button
                    type="button"
                    className="sim-btn primary"
                    disabled={critiqueBusy}
                    onClick={() => onRunCritique()}
                  >
                    {critiqueBusy ? <LoaderCircle size={14} className="spin" /> : <Sparkles size={14} />}
                    {critiqueBusy
                      ? 'AI 挑刺团审查中…'
                      : critiques.length
                        ? '重新触发 AI 挑刺团'
                        : '启动 AI 化学挑刺团'}
                  </button>
                  {critiqueEngine && (
                    <span className="wb-critique-engine">
                      {critiqueEngine === 'llm' ? `LLM · ${critiqueModel || '企业模型'}` : '规则辅助挑刺'}
                    </span>
                  )}
                </div>

                {critiqueNotice && <p className="wb-critique-notice">{critiqueNotice}</p>}

                {critiques.length > 0 && (
                  <div className="wb-dim-filters">
                    {(['all', 'convergence', 'selectivity', 'protecting_groups', 'workup'] as const).map(
                      (dim) => (
                        <button
                          key={dim}
                          type="button"
                          aria-pressed={dimFilter === dim}
                          onClick={() => setDimFilter(dim)}
                        >
                          {dim === 'all' ? `全部 (${critiques.length})` : DIM_LABELS[dim]}
                        </button>
                      ),
                    )}
                  </div>
                )}

                {!critiques.length && !critiqueBusy && (
                  <div className="wb-roadmap-card">
                    <Sparkles size={18} />
                    <strong>按需触发四维度纯化学挑刺</strong>
                    <p>
                      从路线收敛性、选择性与副反应、保护基冗余度、后处理难度 4 个纯化学视角输出挑刺卡片。每条支持「采纳」或「忽略并填理由」，决策自动归档至评审报告与下游实验备注。
                    </p>
                  </div>
                )}

                <div className="wb-critique-list">
                  {visibleCritiques.map((card) => (
                    <article
                      key={card.id}
                      className={`wb-critique-card sev-${card.severity} dec-${card.decision}`}
                    >
                      <header>
                        <span className="wb-critique-dim">{DIM_LABELS[card.dimension]}</span>
                        <span className={`wb-critique-state dec-${card.decision}`}>
                          {card.decision === 'accepted'
                            ? '已采纳'
                            : card.decision === 'dismissed'
                              ? '已忽略'
                              : '待决定'}
                        </span>
                        {(card.targetNodeId || card.targetReactionId) && (
                          <button
                            type="button"
                            className="wb-locate-btn"
                            onClick={() => {
                              if (card.targetReactionId) {
                                onFocusCanvas({ kind: 'reaction', id: card.targetReactionId });
                              } else if (card.targetNodeId) {
                                onFocusCanvas({ kind: 'molecule', id: card.targetNodeId });
                              }
                            }}
                          >
                            <Crosshair size={11} />
                            定位
                          </button>
                        )}
                      </header>
                      <strong>{card.title}</strong>
                      <p className="wb-critique-rat">{card.rationale}</p>
                      <p className="wb-critique-sug">建议：{card.suggestion}</p>
                      {card.decision === 'dismissed' && card.dismissReason && (
                        <small className="wb-dismiss-note">忽略理由：{card.dismissReason}</small>
                      )}

                      {dismissingId === card.id ? (
                        <form
                          className="wb-dismiss-form"
                          onSubmit={(e) => {
                            e.preventDefault();
                            onDecideCritique(card.id, 'dismissed', dismissDraft || '化学家评估可接受');
                            setDismissingId(null);
                            setDismissDraft('');
                          }}
                        >
                          <input
                            value={dismissDraft}
                            autoFocus
                            placeholder="填写忽略理由（写入评审报告）"
                            onChange={(e) => setDismissDraft(e.target.value)}
                          />
                          <div className="wb-dismiss-actions">
                            <button type="submit" className="sim-btn primary">
                              确认忽略
                            </button>
                            <button
                              type="button"
                              className="sim-btn"
                              onClick={() => {
                                setDismissingId(null);
                                setDismissDraft('');
                              }}
                            >
                              取消
                            </button>
                          </div>
                        </form>
                      ) : (
                        <div className="wb-critique-actions">
                          <button
                            type="button"
                            className="wb-act-btn accept"
                            aria-pressed={card.decision === 'accepted'}
                            onClick={() => onDecideCritique(card.id, 'accepted')}
                          >
                            <Check size={12} />
                            采纳
                          </button>
                          <button
                            type="button"
                            className="wb-act-btn dismiss"
                            aria-pressed={card.decision === 'dismissed'}
                            onClick={() => {
                              setDismissingId(card.id);
                              setDismissDraft(card.dismissReason ?? '');
                            }}
                          >
                            <X size={12} />
                            忽略并填理由
                          </button>
                        </div>
                      )}
                    </article>
                  ))}
                </div>
              </>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
