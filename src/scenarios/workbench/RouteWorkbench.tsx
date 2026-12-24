import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Database,
  Download,
  Flame,
  GitBranch,
  GitCompareArrows,
  HardDrive,
  Network,
  Orbit,
  Scale,
  Sparkles,
} from 'lucide-react';
import type { SynthesisRoute } from '../../types';
import type { Target } from '../engine';
import type { StepEvidence } from '../../evidence/types';
import type { WorkflowRouteLink } from '../../workflow/types';
import { normalizePatentConditionForAdoption } from './chemical-lexicon';
import {
  addBlacklistItem,
  commitBranchEdit,
  convertBrokenToManual,
  createBranchFromGraph,
  createWorkspaceFromTargets,
  decideBranchCritique,
  deleteBranch,
  forkBranch,
  graftFallbackPrecursor,
  insertReaction,
  markAsStarting,
  pruneMolecule,
  redoBranch,
  removeBlacklistItem,
  renameBranch,
  replaceMolecule,
  setBranchCritiques,
  setReactionManual,
  setWorkspaceScale,
  stitchBridgePath,
  undoBranch,
  updateReactionCondition,
} from './surgery';
import { computeLedger, diffLedgers } from './metrics';
import { evaluateScaleAssessment, SCALE_TIERS } from './scale-rules';
import { diffBranches, formatWorkbenchMarkdown } from './diff';
import { toSynthesisRoute } from './adapter';
import {
  deleteFavoriteReaction,
  fetchWorkbenchEvidence,
  listFavoriteReactions,
  loadLocalWorkspace,
  persistWorkspace,
  requestWorkbenchCritique,
  runBatchCommand,
  runWorkbenchPrecheck,
  saveFavoriteReaction,
} from './client';
import type {
  BatchCommandResult,
  BatchSuggestion,
  FavoriteReaction,
  PrecheckResult,
  ReactionCondition,
  WorkbenchWorkspace,
} from './types';
import { WorkbenchCanvas, type CanvasSelection } from './WorkbenchCanvas';
import { BranchTreePanel } from './BranchTreePanel';
import { LedgerAsidePanel, type RightTab } from './LedgerAsidePanel';
import { DiffCompareView } from './DiffCompareView';
import { CrnView } from './CrnView';
import {
  BrokenLinkModal,
  InsertReactionModal,
  MoleculeEditModal,
  ReactionConditionModal,
} from './WorkbenchModals';
import './workbench.css';

interface RouteWorkbenchProps {
  targets: Target[];
  preferredRoutes?: Record<string, string>;
  initialBlacklist?: { smiles: string; label: string }[];
  initialActiveTargetId?: string;
  portfolioSyncNonce?: number;
  onPreviewTarget?: (target: Target, routeId: string) => void;
  onAdoptToWorkflow?: (routeLink: WorkflowRouteLink) => Promise<string | null> | string | null;
  onPublishBranchToPortfolio?: (targetId: string, route: SynthesisRoute) => void;
}

type WorkbenchModal =
  | { kind: 'edit-mol'; molId: string }
  | { kind: 'insert-rxn'; molId: string; position: 'before' | 'after' }
  | { kind: 'edit-rxn'; rxnId: string }
  | { kind: 'resolve-broken'; brokenId: string }
  | null;

export default function RouteWorkbench({
  targets,
  preferredRoutes,
  initialBlacklist,
  initialActiveTargetId,
  portfolioSyncNonce = 0,
  onAdoptToWorkflow,
  onPublishBranchToPortfolio,
}: RouteWorkbenchProps) {
  const [workspace, setWorkspace] = useState<WorkbenchWorkspace>(() => {
    const saved = loadLocalWorkspace();
    const targetIds = targets.map((t) => t.id).join(',');
    let ws: WorkbenchWorkspace;
    if (saved && saved.targets.map((t) => t.id).join(',') === targetIds && portfolioSyncNonce === 0) {
      ws = saved;
    } else {
      ws = createWorkspaceFromTargets(targets, preferredRoutes);
    }
    if (initialBlacklist?.length) {
      for (const item of initialBlacklist) {
        try {
          ws = addBlacklistItem(ws, item.smiles, item.label);
        } catch {
          // skip unparseable
        }
      }
    }
    if (initialActiveTargetId) {
      const targetBranch = Object.values(ws.branches).find((b) => b.targetId === initialActiveTargetId);
      if (targetBranch) {
        ws = { ...ws, activeTargetId: initialActiveTargetId, activeBranchId: targetBranch.id };
      }
    }
    return ws;
  });

  const lastSyncNonceRef = useRef(portfolioSyncNonce);
  useEffect(() => {
    if (portfolioSyncNonce === 0 || portfolioSyncNonce === lastSyncNonceRef.current) return;
    lastSyncNonceRef.current = portfolioSyncNonce;
    setWorkspace((prev) => {
      let next = createWorkspaceFromTargets(targets, preferredRoutes);
      // Preserve user's previously forked custom branches from prev workspace
      for (const br of Object.values(prev.branches)) {
        if (!br.isBaseline && next.targets.some((t) => t.id === br.targetId)) {
          next.branches[br.id] = br;
        }
      }
      if (initialBlacklist?.length) {
        for (const item of initialBlacklist) {
          try {
            next = addBlacklistItem(next, item.smiles, item.label);
          } catch {
            // ignore
          }
        }
      }
      if (initialActiveTargetId) {
        const chosen = Object.values(next.branches).find(
          (b) => b.targetId === initialActiveTargetId && b.isBaseline,
        );
        if (chosen) {
          next = { ...next, activeTargetId: initialActiveTargetId, activeBranchId: chosen.id };
        }
      }
      return next;
    });
    setSelection(null);
    setToast('已同步组合推演胜出方案与排除黑名单至路线沙盘。');
  }, [portfolioSyncNonce, targets, preferredRoutes, initialBlacklist, initialActiveTargetId]);

  const [mode, setMode] = useState<'edit' | 'crn' | 'diff'>('edit');
  const [rightTab, setRightTab] = useState<RightTab>('ledger');
  const [selection, setSelection] = useState<CanvasSelection>(null);
  const [modal, setModal] = useState<WorkbenchModal>(null);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [favorites, setFavorites] = useState<FavoriteReaction[]>([]);
  const [precheck, setPrecheck] = useState<PrecheckResult | null>(null);
  const [precheckBusy, setPrecheckBusy] = useState(false);
  const [evidenceByRxnId, setEvidenceByRxnId] = useState<Record<string, StepEvidence>>({});
  const [evidenceBusy, setEvidenceBusy] = useState(false);
  const [critiqueBusy, setCritiqueBusy] = useState(false);
  const [critiqueNotice, setCritiqueNotice] = useState('');
  const [batchResult, setBatchResult] = useState<BatchCommandResult | null>(null);
  const [batchBusy, setBatchBusy] = useState(false);
  const [storageState, setStorageState] = useState<'sqlite' | 'local' | 'saving'>('local');
  const [toast, setToast] = useState('');
  const saveTimer = useRef<ReturnType<typeof setTimeout>>();

  const activeBranch = workspace.branches[workspace.activeBranchId] ?? Object.values(workspace.branches)[0];
  const targetBranches = useMemo(
    () => Object.values(workspace.branches).filter((b) => b.targetId === activeBranch.targetId),
    [workspace.branches, activeBranch.targetId],
  );
  const baselineBranch = useMemo(
    () => targetBranches.find((b) => b.isBaseline) ?? activeBranch,
    [targetBranches, activeBranch],
  );

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(''), 3600);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    void listFavoriteReactions().then(setFavorites);
  }, []);

  useEffect(() => {
    setStorageState('saving');
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      void persistWorkspace(workspace, `同步分支：${activeBranch.name}`).then((driver) => {
        setStorageState(driver);
      });
    }, 450);
    return () => clearTimeout(saveTimer.current);
  }, [workspace, activeBranch.name]);

  useEffect(() => {
    const ctrl = new AbortController();
    setPrecheckBusy(true);
    const timer = setTimeout(() => {
      void runWorkbenchPrecheck(activeBranch.graph, workspace.blacklist, ctrl.signal)
        .then((res) => {
          if (!ctrl.signal.aborted) {
            setPrecheck(res);
            setPrecheckBusy(false);
          }
        })
        .catch(() => {
          if (!ctrl.signal.aborted) setPrecheckBusy(false);
        });
    }, 100);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [activeBranch.graph, workspace.blacklist]);

  useEffect(() => {
    const ctrl = new AbortController();
    setEvidenceBusy(true);
    const timer = setTimeout(() => {
      void fetchWorkbenchEvidence(workspace.id, activeBranch.id, activeBranch.graph, ctrl.signal)
        .then((ev) => {
          if (!ctrl.signal.aborted) {
            setEvidenceByRxnId(ev);
            setEvidenceBusy(false);
          }
        })
        .catch(() => {
          if (!ctrl.signal.aborted) setEvidenceBusy(false);
        });
    }, 80);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [workspace.id, activeBranch.id, activeBranch.graph]);

  const pgReactionIds = useMemo(() => new Set(precheck?.pgReactionIds ?? []), [precheck]);
  const stockMoleculeIds = useMemo(
    () => new Set(precheck?.stockMoleculeIds ?? []),
    [precheck],
  );
  const stockCatalogSize = precheck?.stockCatalogSize ?? 0;

  const ledger = useMemo(
    () => computeLedger(activeBranch.graph, pgReactionIds),
    [activeBranch.graph, pgReactionIds],
  );
  const baselineLedger = useMemo(
    () => computeLedger(baselineBranch.graph),
    [baselineBranch.graph],
  );
  const ledgerDelta = useMemo(
    () => diffLedgers(baselineLedger, ledger),
    [baselineLedger, ledger],
  );
  const scaleAssessment = useMemo(
    () =>
      evaluateScaleAssessment(activeBranch.graph, workspace.scale, {
        precheck,
        evidenceByRxnId,
      }),
    [activeBranch.graph, workspace.scale, precheck, evidenceByRxnId],
  );
  const scaleAlerts = scaleAssessment.alerts;

  const stockVerifiedStarters = useMemo(() => {
    if (!stockCatalogSize) return null;
    const starters = Object.values(activeBranch.graph.molecules).filter(
      (m) => m.role === 'starting',
    );
    const hits = starters.filter((m) => stockMoleculeIds.has(m.id)).length;
    return { hits, total: starters.length };
  }, [activeBranch.graph.molecules, stockCatalogSize, stockMoleculeIds]);

  function applySurgicalEdit(
    editFn: (graph: typeof activeBranch.graph) => { graph: typeof activeBranch.graph; summary: string },
  ) {
    try {
      setWorkspace((prev) => {
        let ws = prev;
        let branchId = ws.activeBranchId;
        const current = ws.branches[branchId];
        if (!current) return ws;
        if (current.isBaseline) {
          const forked = forkBranch(ws, current.id);
          ws = forked.workspace;
          branchId = forked.branch.id;
          setToast(`Baseline 保持只读，已自动派生「${forked.branch.name}」并应用修改。`);
        }
        const edit = editFn(ws.branches[branchId].graph);
        return commitBranchEdit(ws, branchId, edit);
      });
    } catch (err) {
      setToast(err instanceof Error ? err.message : '操作未能完成。');
    }
  }

  function handleQuickScaleDemo() {
    setMode('edit');
    setRightTab('diagnostics');
    const firstRxn = Object.values(activeBranch.graph.reactions)[0];
    if (!firstRxn) {
      setWorkspace((ws) => setWorkspaceScale(ws, 'kg'));
      return;
    }
    const c = firstRxn.conditions;
    const isBlank =
      !c.purification && c.temperatureC === null && !c.solvent && !c.catalyst;
    if (isBlank) {
      // Populate typical lab-research conditions on a forked branch so first-time users immediately see scale-up bottlenecks in action
      setWorkspace((prev) => {
        let ws = setWorkspaceScale(prev, 'kg');
        let branchId = ws.activeBranchId;
        const current = ws.branches[branchId];
        if (!current) return ws;
        if (current.isBaseline) {
          const forked = forkBranch(ws, current.id, '公斤级压测预演');
          ws = forked.workspace;
          branchId = forked.branch.id;
        }
        const edit = updateReactionCondition(ws.branches[branchId].graph, firstRxn.id, {
          conditions: {
            purification: '柱层析',
            temperatureC: -78,
            solvent: 'DCM',
            catalyst: 'Pd(OAc)2',
          },
        });
        return commitBranchEdit(ws, branchId, edit);
      });
      setSelection({ kind: 'reaction', id: firstRxn.id });
      setToast('已自动派生「公斤级压测预演」分支，演示小试条件在公斤级触发的放大硬瓶颈。');
    } else {
      setWorkspace((ws) => setWorkspaceScale(ws, 'kg'));
      setSelection({ kind: 'reaction', id: firstRxn.id });
    }
  }

  function handleQuickPatchReaction(rxnId: string, patch: Partial<ReactionCondition>) {
    applySurgicalEdit((g) => updateReactionCondition(g, rxnId, { conditions: patch }));
  }

  function handleAdoptPatentEvidence(rxnId: string) {
    const ev = evidenceByRxnId[rxnId];
    const rxn = activeBranch.graph.reactions[rxnId];
    if (!ev || !rxn) return;

    const patch: Partial<ReactionCondition> = {};
    const citations: string[] = [];

    for (const role of ['solvent', 'catalyst', 'reagent'] as const) {
      const voted = ev.predictions.find((p) => p.role === role);
      const topPatent = ev.patents.find(
        (p) => (p.match === 'exact' || p.similarity >= 0.5) && Boolean(p.conditions[role]?.trim()),
      );
      const raw = voted?.value || topPatent?.conditions[role] || '';
      if (!raw) continue;
      const normalized = normalizePatentConditionForAdoption(role, raw);
      if (!normalized) continue;

      if (role === 'solvent') patch.solvent = normalized;
      else if (role === 'catalyst') patch.catalyst = normalized;
      else if (role === 'reagent') patch.reagents = normalized;

      const srcId = voted?.sources[0] ?? topPatent?.id;
      if (srcId && !citations.includes(srcId)) citations.push(srcId);
    }

    if (!Object.keys(patch).length) {
      setToast('当前专利记录未包含可直接结构化提取的溶剂或催化剂字段。');
      return;
    }

    const citeNote = citations.length
      ? `USPTO 专利循证条件（${citations.slice(0, 3).join(', ')}）`
      : 'USPTO 专利循证条件';
    patch.notes = rxn.conditions.notes
      ? `${rxn.conditions.notes}；${citeNote}`
      : citeNote;

    applySurgicalEdit((g) => updateReactionCondition(g, rxnId, { conditions: patch }));
    setToast(`已将 USPTO 专利先例条件回填至「${rxn.name}」（仍需核定温度与纯化方式）。`);
  }

  function handleExportMarkdown() {
    const diff = diffBranches(baselineBranch.graph, activeBranch.graph);
    const md = formatWorkbenchMarkdown({
      workspace,
      branch: activeBranch,
      baseline: baselineBranch,
      ledger,
      baselineLedger,
      diff,
      scaleAlerts,
      precheck,
    });
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `synapse-workbench-${activeBranch.name.replace(/[^\w\u4e00-\u9fa5-]+/g, '_')}.md`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setToast('已导出沙盘评审报告（Markdown）。');
  }

  async function handleRunBatchCommand(instruction: string) {
    setBatchBusy(true);
    try {
      const res = await runBatchCommand({
        instruction,
        scale: workspace.scale,
        graph: activeBranch.graph,
        issues: precheck?.issues ?? [],
        scaleAlerts,
      });
      setBatchResult(res);
      setMode('edit');
      setToast(res.summary);
    } catch (err) {
      setToast(err instanceof Error ? err.message : '批量指令执行失败。');
    } finally {
      setBatchBusy(false);
    }
  }

  function handleApplyBatchSuggestion(sug: BatchSuggestion) {
    if (!sug.targetReactionId || !sug.patchConditions) return;
    const rxnId = sug.targetReactionId;
    const patch = sug.patchConditions;
    applySurgicalEdit((g) => updateReactionCondition(g, rxnId, { conditions: patch }));
    setToast(`已将建议条件应用至「${sug.title}」。`);
  }

  async function handleSaveFavorite(rxnId: string) {
    const rxn = activeBranch.graph.reactions[rxnId];
    if (!rxn) return;
    const outMol = activeBranch.graph.molecules[rxn.outputId];
    const item: FavoriteReaction = {
      id: `fav-${Date.now().toString(36)}`,
      name: rxn.name,
      category: 'reaction',
      createdAt: new Date().toISOString(),
      conditions: structuredClone(rxn.conditions),
      sampleSmiles: outMol?.smiles,
      notes: rxn.description || rxn.manualNotes,
    };
    const updated = await saveFavoriteReaction(item);
    setFavorites(updated);
    setToast(`已收藏反应步「${rxn.name}」至团队反应库。`);
  }

  async function handleRunCritique(focusTopic?: string) {
    const targetMeta = workspace.targets.find((t) => t.id === activeBranch.targetId);
    setCritiqueBusy(true);
    setCritiqueNotice('');
    try {
      const res = await requestWorkbenchCritique({
        targetName: targetMeta?.name ?? activeBranch.name,
        scale: workspace.scale,
        ledger,
        graph: activeBranch.graph,
        issues: precheck?.issues ?? [],
        scaleAlerts,
        focusTopic,
      });
      setWorkspace((ws) =>
        setBranchCritiques(ws, activeBranch.id, res.critiques, {
          engine: res.engine,
          model: res.model,
        }),
      );
      if (res.fallbackReason) setCritiqueNotice(res.fallbackReason);
      setToast(`AI 挑刺团完成审查，生成 ${res.critiques.length} 条纯化学建议。`);
    } catch (err) {
      setToast(err instanceof Error ? err.message : 'AI 化学挑刺团调用失败。');
    } finally {
      setCritiqueBusy(false);
    }
  }

  async function handleAdoptBranch() {
    if (!ledger.canAdopt) {
      setToast(`仍有 ${ledger.brokenCount} 处未闭合断链，请先处理断链后再采纳。`);
      return;
    }
    try {
      const synthesized = toSynthesisRoute(activeBranch.graph, {
        id: `${activeBranch.id}`,
        name: activeBranch.name,
        requireClosed: true,
      });
      const targetMol = activeBranch.graph.molecules[activeBranch.graph.targetId];
      const targetMeta = workspace.targets.find((t) => t.id === activeBranch.targetId);
      const manualSteps = Object.values(activeBranch.graph.reactions)
        .filter((r) => r.status === 'manual')
        .map((r) => ({
          reactionId: r.id,
          name: r.name,
          estimatedSteps: r.estimatedSteps,
          notes: r.manualNotes || r.description || '',
        }));
      const acceptedCritiques = (activeBranch.critiques ?? [])
        .filter((c) => c.decision === 'accepted')
        .map((c) => ({
          dimension: c.dimension,
          title: c.title,
          suggestion: c.suggestion,
        }));

      const routeLink: WorkflowRouteLink = {
        routeId: synthesized.id,
        routeName: synthesized.name,
        target: {
          name: targetMol?.name ?? targetMeta?.name ?? '目标分子',
          smiles: targetMol?.smiles ?? targetMeta?.smiles ?? '',
        },
        reactions: synthesized.reactions.map(({ id, name }) => ({ id, name })),
        scenarioBranch: {
          workspaceId: workspace.id,
          branchId: activeBranch.id,
          branchName: activeBranch.name,
          targetScale: workspace.scale,
          totalSteps: ledger.totalSteps,
          lls: ledger.lls,
          manualSteps,
          scaleAlerts: scaleAlerts.map((a) => ({
            title: a.title,
            detail: a.detail,
            severity: a.severity,
          })),
          acceptedCritiques,
        },
      };

      if (onAdoptToWorkflow) {
        const err = await onAdoptToWorkflow(routeLink);
        if (err) {
          setToast(err);
          return;
        }
        return;
      }
      setToast(`分支「${synthesized.name}」已通过闭合校验（${synthesized.steps} 步）。`);
    } catch (err) {
      setToast(err instanceof Error ? err.message : '采纳校验未通过。');
    }
  }

  const selectedReaction =
    selection?.kind === 'reaction' ? (activeBranch.graph.reactions[selection.id] ?? null) : null;
  const focusMolecule =
    selection?.kind === 'molecule'
      ? (activeBranch.graph.molecules[selection.id] ?? null)
      : (activeBranch.graph.molecules[activeBranch.graph.targetId] ?? null);

  const highlightedNodeIds = useMemo(
    () => (batchResult ? new Set(batchResult.matchedMoleculeIds) : undefined),
    [batchResult],
  );
  const highlightedRxnIds = useMemo(
    () => (batchResult ? new Set(batchResult.matchedReactionIds) : undefined),
    [batchResult],
  );

  const hardBottlenecks =
    scaleAlerts.filter((a) => a.severity === 'error').length +
    (precheck?.issues.filter((i) => i.severity === 'error').length ?? 0);
  const totalDiag = scaleAlerts.length + (precheck?.issues.length ?? 0);

  const diffLeftId = compareIds[0] && workspace.branches[compareIds[0]] ? compareIds[0] : baselineBranch.id;
  const diffRightId =
    compareIds[1] && workspace.branches[compareIds[1]]
      ? compareIds[1]
      : activeBranch.id !== diffLeftId
        ? activeBranch.id
        : (targetBranches.find((b) => b.id !== diffLeftId)?.id ?? activeBranch.id);

  return (
    <div className="wb-shell">
      {/* Top 4-KPI glass bar mirroring ScenarioStudio .sim-totals */}
      <div className="sim-totals wb-totals" aria-live="polite">
        <div>
          <span>总步数 / 最长线性 (LLS)</span>
          <strong>
            {ledger.totalSteps}
            <small> / LLS {ledger.lls}</small>
            {!activeBranch.isBaseline && ledgerDelta.totalSteps !== 0 && (
              <span className={`wb-delta ${ledgerDelta.totalSteps < 0 ? 'good' : 'bad'}`}>
                {ledgerDelta.totalSteps > 0 ? `+${ledgerDelta.totalSteps}` : ledgerDelta.totalSteps}
              </span>
            )}
          </strong>
        </div>
        <div
          title={
            stockVerifiedStarters
              ? `已对照 PaRoutes v2 商业起始物参考库（${stockCatalogSize.toLocaleString('zh-CN')} 种结构）：命中 ${stockVerifiedStarters.hits}/${stockVerifiedStarters.total} 种起点`
              : '外购起点数量与路线收敛度'
          }
        >
          <span>外购原料 / 参考库核验</span>
          <strong>
            {ledger.startingCount}
            <small>
              {stockVerifiedStarters
                ? ` 种 · 库命中 ${stockVerifiedStarters.hits}/${stockVerifiedStarters.total}`
                : ` 种 · 收敛 ${ledger.convergenceIndex}`}
            </small>
          </strong>
        </div>
        <div title={ledger.atomEconomyNote}>
          <span>估算原子经济性 / 保护基</span>
          <strong>
            {ledger.estimatedAtomEconomy !== null
              ? `${ledger.estimatedAtomEconomy}%`
              : ledger.brokenCount > 0 || ledger.manualCount > 0
                ? '待配平'
                : '—'}
            <small> · PG {ledger.pgRatio}%</small>
          </strong>
        </div>
        <div title={scaleAssessment.summary}>
          <button
            type="button"
            className="sim-shortcut"
            onClick={() => setRightTab('diagnostics')}
          >
            规则与放大诊断
          </button>
          <strong
            className={
              hardBottlenecks > 0
                ? 'sim-bad'
                : scaleAssessment.status === 'warn'
                  ? 'wb-kpi-warn'
                  : scaleAssessment.status === 'incomplete'
                    ? 'wb-kpi-incomplete'
                    : 'sim-good'
            }
          >
            {hardBottlenecks > 0
              ? `${hardBottlenecks} 瓶颈`
              : scaleAssessment.status === 'warn'
                ? `${scaleAssessment.warnCount} 预警`
                : totalDiag > 0
                  ? `${totalDiag} 提醒`
                  : scaleAssessment.status === 'incomplete'
                    ? '待补条件'
                    : '循证通过'}
            <small>
              {ledger.brokenCount > 0
                ? ` · ${ledger.brokenCount} 断链`
                : ` · ${SCALE_TIERS.find((t) => t.id === workspace.scale)?.label}`}
            </small>
          </strong>
        </div>
        <div className="sim-save">
          {onPublishBranchToPortfolio && !activeBranch.isBaseline && (
            <button
              type="button"
              className="sim-btn"
              disabled={!ledger.canAdopt}
              title={
                ledger.canAdopt
                  ? '将该闭合沙盘分支回注到「组合推演」作为新增候选路线参与多目标全局重算'
                  : '请先闭合全部断链后再回注组合推演'
              }
              onClick={() => {
                try {
                  const built = toSynthesisRoute(activeBranch.graph, {
                    id: `wb-${activeBranch.id}`,
                    name: `[沙盘] ${activeBranch.name}`,
                    requireClosed: true,
                  });
                  onPublishBranchToPortfolio(activeBranch.targetId, built);
                  setToast(`已将分支「${activeBranch.name}」回注至组合推演候选池。`);
                } catch (err) {
                  setToast(err instanceof Error ? err.message : '回注组合推演失败。');
                }
              }}
            >
              <Network size={14} />
              回注组合推演
            </button>
          )}
          <button type="button" className="sim-btn" onClick={handleExportMarkdown}>
            <Download size={14} />
            导出评审
          </button>
          <button
            type="button"
            className="sim-btn primary"
            disabled={!ledger.canAdopt}
            title={
              ledger.canAdopt
                ? '采纳当前闭合分支并携带目标规模与工艺注意点进入实验编排'
                : `当前分支尚有 ${ledger.brokenCount} 处未闭合断链，暂不可采纳`
            }
            onClick={() => void handleAdoptBranch()}
          >
            <CheckCircle2 size={14} />
            采纳进入实验
          </button>
        </div>
      </div>

      {/* Slim control ribbon: Modes + Scale Lens Slider + Persistence status */}
      <div className="wb-ribbon sim-pane">
        <div className="sim-segment wb-topbar-modes" role="tablist" aria-label="沙盘工作模式">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'edit'}
            aria-pressed={mode === 'edit'}
            onClick={() => setMode('edit')}
          >
            <GitBranch size={14} />
            路线编辑
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'crn'}
            aria-pressed={mode === 'crn'}
            onClick={() => setMode('crn')}
          >
            <Network size={14} />
            反应网络
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'diff'}
            aria-pressed={mode === 'diff'}
            onClick={() => setMode('diff')}
          >
            <GitCompareArrows size={14} />
            分支对比
          </button>
        </div>

        <div
          className="wb-scale-lens"
          aria-label="放大压力透镜"
          data-scale={workspace.scale}
          title={scaleAssessment.summary}
        >
          <div className="wb-scale-head">
            <span className="wb-scale-label">
              <Scale size={14} />
              放大压力透镜
            </span>
            <em className={`wb-scale-badge state-${scaleAssessment.status}`}>
              {scaleAssessment.badgeLabel}
            </em>
          </div>
          <div className="wb-scale-slider-wrap">
            {(() => {
              const idx = Math.max(
                0,
                SCALE_TIERS.findIndex((t) => t.id === workspace.scale),
              );
              const pct = (idx / (SCALE_TIERS.length - 1)) * 100;
              return (
                <>
                  <input
                    type="range"
                    className="wb-scale-range"
                    aria-label="放大规模滑块"
                    min={0}
                    max={SCALE_TIERS.length - 1}
                    step={1}
                    value={idx}
                    style={{ '--pct': `${pct}%` } as React.CSSProperties}
                    onChange={(e) => {
                      const next = SCALE_TIERS[Number(e.target.value)];
                      if (next) setWorkspace((ws) => setWorkspaceScale(ws, next.id));
                    }}
                  />
                  <div className="wb-scale-stops">
                    {SCALE_TIERS.map((tier) => (
                      <button
                        key={tier.id}
                        type="button"
                        data-tier={tier.id}
                        aria-pressed={workspace.scale === tier.id}
                        data-hot={workspace.scale === tier.id && hardBottlenecks > 0}
                        title={`${tier.label}（${tier.range}）`}
                        onClick={() => setWorkspace((ws) => setWorkspaceScale(ws, tier.id))}
                      >
                        {tier.label}
                      </button>
                    ))}
                  </div>
                </>
              );
            })()}
          </div>
        </div>

        <div className="wb-quick-scenarios" role="toolbar" aria-label="一键场景预演">
          <button
            type="button"
            className="wb-quick-pill warn"
            title="一键体验小试条件在公斤级放大时的实时硬瓶颈预警"
            onClick={handleQuickScaleDemo}
          >
            <Flame size={12} />
            放大压测预演
          </button>
          <button
            type="button"
            className="wb-quick-pill violet"
            title="从收敛性、副反应、保护基、后处理四维度挑刺当前路线"
            onClick={() => {
              setRightTab('ai');
              void handleRunCritique();
            }}
          >
            <Sparkles size={12} />
            AI 挑刺评审
          </button>
          <button
            type="button"
            className="wb-quick-pill teal"
            title="进入三维二分反应网络查看共用枢纽与断链 Plan-B 容错绕行"
            onClick={() => setMode('crn')}
          >
            <Orbit size={12} />
            3D 枢纽与容错
          </button>
        </div>

        <span className="wb-storage-pill" title="工作区自动持久化状态">
          {storageState === 'sqlite' ? <Database size={12} /> : <HardDrive size={12} />}
          {storageState === 'saving'
            ? '保存中…'
            : storageState === 'sqlite'
              ? 'SQLite 已同步'
              : '本地已保存'}
        </span>
      </div>

      <div className="wb-grid">
        <BranchTreePanel
          workspace={workspace}
          favorites={favorites}
          onSelectTarget={(targetId) => {
            const first =
              Object.values(workspace.branches).find((b) => b.targetId === targetId && !b.isBaseline) ??
              Object.values(workspace.branches).find((b) => b.targetId === targetId);
            if (!first) return;
            setSelection(null);
            setCompareIds([]);
            setWorkspace((ws) => ({ ...ws, activeTargetId: targetId, activeBranchId: first.id }));
          }}
          onSelectBranch={(branchId) => {
            setSelection(null);
            setWorkspace((ws) => ({ ...ws, activeBranchId: branchId }));
          }}
          onForkBranch={(sourceId) => {
            const { workspace: next, branch } = forkBranch(workspace, sourceId);
            setSelection(null);
            setWorkspace(next);
            setToast(`已派生独立分支「${branch.name}」。`);
          }}
          onRenameBranch={(branchId, nextName) => {
            setWorkspace((ws) => renameBranch(ws, branchId, nextName));
          }}
          onDeleteBranch={(branchId) => {
            setSelection(null);
            setCompareIds((ids) => ids.filter((id) => id !== branchId));
            setWorkspace((ws) => deleteBranch(ws, branchId));
            setToast('已删除分支。');
          }}
          onCompareWithBaseline={(branchId) => {
            setCompareIds([baselineBranch.id, branchId]);
            setMode('diff');
          }}
          onAddBlacklist={(smiles, label) => {
            try {
              setWorkspace((ws) => addBlacklistItem(ws, smiles, label));
              return '';
            } catch (e) {
              return e instanceof Error ? e.message : 'SMILES 无法识别。';
            }
          }}
          onRemoveBlacklist={(id) => {
            setWorkspace((ws) => removeBlacklistItem(ws, id));
          }}
          onDeleteFavorite={(id) => {
            void deleteFavoriteReaction(id).then(setFavorites);
          }}
        />

        <main className="wb-center-pane sim-pane">
          {mode === 'edit' ? (
            <WorkbenchCanvas
              branchName={activeBranch.name}
              graph={activeBranch.graph}
              isBaseline={activeBranch.isBaseline}
              canUndo={activeBranch.past.length > 0}
              canRedo={activeBranch.future.length > 0}
              issues={precheck?.issues ?? []}
              scaleAlerts={scaleAlerts}
              pgReactionIds={pgReactionIds}
              stockMoleculeIds={stockCatalogSize > 0 ? stockMoleculeIds : undefined}
              evidenceByRxnId={evidenceByRxnId}
              highlightedNodeIds={highlightedNodeIds}
              highlightedRxnIds={highlightedRxnIds}
              selection={selection}
              onSelect={setSelection}
              onUndo={() => {
                setSelection(null);
                setWorkspace((ws) => undoBranch(ws, activeBranch.id));
              }}
              onRedo={() => {
                setSelection(null);
                setWorkspace((ws) => redoBranch(ws, activeBranch.id));
              }}
              onForkFromBaseline={() => {
                const { workspace: next, branch } = forkBranch(workspace, activeBranch.id);
                setWorkspace(next);
                setToast(`已派生「${branch.name}」，现在可以自由手术改图。`);
              }}
              onEditMolecule={(molId) => setModal({ kind: 'edit-mol', molId })}
              onPruneMolecule={(molId) => {
                setSelection(null);
                applySurgicalEdit((g) => pruneMolecule(g, molId));
              }}
              onMarkStarting={(molId) => {
                setSelection(null);
                applySurgicalEdit((g) => markAsStarting(g, molId));
              }}
              onInsertReaction={(molId, position) =>
                setModal({ kind: 'insert-rxn', molId, position })
              }
              onBlacklistMolecule={(molId) => {
                const mol = activeBranch.graph.molecules[molId];
                if (!mol) return;
                setWorkspace((ws) => addBlacklistItem(ws, mol.smiles, mol.name));
                setToast(`已将「${mol.name}」加入全局黑名单。`);
              }}
              onEditReaction={(rxnId) => setModal({ kind: 'edit-rxn', rxnId })}
              onToggleManual={(rxnId) => {
                const rxn = activeBranch.graph.reactions[rxnId];
                if (!rxn) return;
                applySurgicalEdit((g) =>
                  setReactionManual(g, rxnId, {
                    manual: rxn.status !== 'manual',
                    estimatedSteps: rxn.estimatedSteps || 1,
                    notes: rxn.manualNotes || rxn.description || '人工经验步骤',
                  }),
                );
              }}
              onSaveFavorite={(rxnId) => void handleSaveFavorite(rxnId)}
              onResolveBroken={(brokenId) => setModal({ kind: 'resolve-broken', brokenId })}
            />
          ) : mode === 'crn' ? (
            <CrnView
              targets={targets}
              activeTargetId={workspace.activeTargetId}
              onExtractBranch={(targetId, extractedGraph, branchName) => {
                const { workspace: next, branch } = createBranchFromGraph(
                  workspace,
                  targetId,
                  extractedGraph,
                  branchName,
                );
                setWorkspace(next);
                setSelection(null);
                setMode('edit');
                setToast(`已从反应网络提取独立分支「${branch.name}」并切入路线编辑。`);
              }}
            />
          ) : (
            <DiffCompareView
              branches={targetBranches}
              leftId={diffLeftId}
              rightId={diffRightId}
              onChangeLeft={(id) => setCompareIds([id, diffRightId])}
              onChangeRight={(id) => setCompareIds([diffLeftId, id])}
            />
          )}
        </main>

        <LedgerAsidePanel
          activeTab={rightTab}
          onChangeTab={setRightTab}
          focusMolecule={focusMolecule}
          isFocusSelected={selection?.kind === 'molecule'}
          selectedReaction={selectedReaction}
          selectedReactionEvidence={
            selectedReaction ? (evidenceByRxnId[selectedReaction.id] ?? null) : null
          }
          evidenceByRxnId={evidenceByRxnId}
          evidenceBusy={evidenceBusy}
          stockMoleculeIds={stockCatalogSize > 0 ? stockMoleculeIds : undefined}
          stockCatalogSize={stockCatalogSize}
          onAdoptPatentEvidence={handleAdoptPatentEvidence}
          onQuickPatchReaction={handleQuickPatchReaction}
          onOpenFullReactionModal={(rxnId) => setModal({ kind: 'edit-rxn', rxnId })}
          onEditMolecule={(molId) => setModal({ kind: 'edit-mol', molId })}
          onMarkStarting={(molId) => {
            setSelection(null);
            applySurgicalEdit((g) => markAsStarting(g, molId));
          }}
          onPruneMolecule={(molId) => {
            setSelection(null);
            applySurgicalEdit((g) => pruneMolecule(g, molId));
          }}
          onInsertBefore={(molId) => setModal({ kind: 'insert-rxn', molId, position: 'before' })}
          ledger={ledger}
          baselineLedger={baselineLedger}
          isBaseline={activeBranch.isBaseline}
          scale={workspace.scale}
          scaleAssessment={scaleAssessment}
          scaleAlerts={scaleAlerts}
          precheck={precheck}
          precheckBusy={precheckBusy}
          critiques={activeBranch.critiques ?? []}
          critiqueEngine={activeBranch.critiqueEngine}
          critiqueModel={activeBranch.critiqueModel}
          critiqueNotice={critiqueNotice}
          critiqueBusy={critiqueBusy}
          batchResult={batchResult}
          batchBusy={batchBusy}
          onRunCritique={(topic) => void handleRunCritique(topic)}
          onDecideCritique={(id, decision, reason) =>
            setWorkspace((ws) => decideBranchCritique(ws, activeBranch.id, id, decision, reason))
          }
          onRunBatchCommand={(cmd) => void handleRunBatchCommand(cmd)}
          onClearBatch={() => setBatchResult(null)}
          onApplyBatchSuggestion={handleApplyBatchSuggestion}
          onFocusCanvas={(sel) => {
            setMode('edit');
            setSelection(sel);
          }}
        />
      </div>

      {modal?.kind === 'edit-mol' && activeBranch.graph.molecules[modal.molId] && (
        <MoleculeEditModal
          molecule={activeBranch.graph.molecules[modal.molId]}
          onClose={() => setModal(null)}
          onSave={(smiles, name) => {
            const molId = modal.molId;
            setModal(null);
            applySurgicalEdit((g) => replaceMolecule(g, molId, smiles, name));
          }}
        />
      )}

      {modal?.kind === 'insert-rxn' && activeBranch.graph.molecules[modal.molId] && (
        <InsertReactionModal
          anchor={activeBranch.graph.molecules[modal.molId]}
          position={modal.position}
          favorites={favorites}
          onClose={() => setModal(null)}
          onSave={(input) => {
            const { molId, position } = modal;
            setModal(null);
            setSelection(null);
            applySurgicalEdit((g) =>
              insertReaction(g, {
                position,
                anchorMoleculeId: molId,
                reactionName: input.reactionName,
                intermediateSmiles: input.intermediateSmiles,
                intermediateName: input.intermediateName,
                leaveBroken: input.leaveBroken,
                conditions: input.conditions,
              }),
            );
          }}
        />
      )}

      {modal?.kind === 'edit-rxn' && activeBranch.graph.reactions[modal.rxnId] && (
        <ReactionConditionModal
          reaction={activeBranch.graph.reactions[modal.rxnId]}
          favorites={favorites}
          onClose={() => setModal(null)}
          onSave={(name, conditions) => {
            const rxnId = modal.rxnId;
            setModal(null);
            applySurgicalEdit((g) => updateReactionCondition(g, rxnId, { name, conditions }));
          }}
        />
      )}

      {modal?.kind === 'resolve-broken' && activeBranch.graph.brokenLinks[modal.brokenId] && (
        <BrokenLinkModal
          link={activeBranch.graph.brokenLinks[modal.brokenId]}
          graph={activeBranch.graph}
          blacklist={workspace.blacklist}
          onClose={() => setModal(null)}
          onStitchBridge={(steps) => {
            const brokenId = modal.brokenId;
            setModal(null);
            setSelection(null);
            applySurgicalEdit((g) => stitchBridgePath(g, brokenId, steps));
          }}
          onGraftFallback={(candidate) => {
            const brokenId = modal.brokenId;
            setModal(null);
            setSelection(null);
            applySurgicalEdit((g) => graftFallbackPrecursor(g, brokenId, candidate));
          }}
          onConvertManual={(input) => {
            const brokenId = modal.brokenId;
            setModal(null);
            setSelection(null);
            applySurgicalEdit((g) => convertBrokenToManual(g, brokenId, input));
          }}
        />
      )}

      {toast && (
        <div role="status" className="sim-toast">
          {toast}
        </div>
      )}
    </div>
  );
}
