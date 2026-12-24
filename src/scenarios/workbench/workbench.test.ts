import { describe, expect, it } from 'vitest';
import { examples } from '../sources';
import { fromSynthesisRoute, toSynthesisRoute } from './adapter';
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
  renameBranch,
  replaceMolecule,
  setBranchCritiques,
  stitchBridgePath,
  undoBranch,
  updateReactionCondition,
} from './surgery';
import {
  buildCrn,
  extractCrnPathToGraph,
  projectCrnVisible,
  simulateFailurePlanB,
} from './crn';
import { computeBipartitePositions } from './layout-engine';
import { computeScientificCrn3DLayout } from './crn-3d-scene';
import { createWorkflowStore } from '../../workflow/store';
import { importWorkflow, serializeWorkflow } from '../../workflow/adapter';
import type { WorkflowRouteLink } from '../../workflow/types';
import { computeLedger } from './metrics';
import {
  evaluateScaleAssessment,
  evaluateScaleRules,
  runClientFallbackPrecheck,
} from './scale-rules';
import {
  humanizePatentCondition,
  normalizePatentConditionForAdoption,
} from './chemical-lexicon';
import { diffBranches, formatWorkbenchMarkdown } from './diff';

describe('Route Workbench Milestone 1 — Bipartite IR, Surgery, Ledger, Scale Rules & Diff', () => {
  const sampleTargets = examples.slice(0, 2);

  it('enforces read-only Baseline and independent per-branch undo/redo stacks (F1.1–F1.4)', () => {
    const ws0 = createWorkspaceFromTargets(sampleTargets);
    const baselineId = ws0.activeBranchId;
    expect(ws0.branches[baselineId].isBaseline).toBe(true);

    // Editing Baseline directly must throw
    const baseGraph = ws0.branches[baselineId].graph;
    const firstRxnId = Object.keys(baseGraph.reactions)[0];
    expect(() =>
      commitBranchEdit(
        ws0,
        baselineId,
        updateReactionCondition(baseGraph, firstRxnId, { conditions: { solvent: 'DMSO' } }),
      ),
    ).toThrow(/Baseline/);

    // Fork two independent branches
    const { workspace: ws1, branch: brA } = forkBranch(ws0, baselineId, '分支A');
    const { workspace: ws2, branch: brB } = forkBranch(ws1, baselineId, '分支B');

    const ws3 = commitBranchEdit(
      ws2,
      brA.id,
      updateReactionCondition(ws2.branches[brA.id].graph, firstRxnId, {
        conditions: { solvent: 'DMSO', catalyst: 'NiCl2' },
      }),
    );
    expect(ws3.branches[brA.id].graph.reactions[firstRxnId].conditions.solvent).toBe('DMSO');
    expect(ws3.branches[brB.id].graph.reactions[firstRxnId].conditions.solvent).toBe('');
    expect(ws3.branches[baselineId].graph.reactions[firstRxnId].conditions.solvent).toBe('');

    // Undo / Redo only affects brA
    const wsUndo = undoBranch(ws3, brA.id);
    expect(wsUndo.branches[brA.id].graph.reactions[firstRxnId].conditions.solvent).toBe('');
    expect(wsUndo.branches[brA.id].future.length).toBe(1);

    const wsRedo = redoBranch(wsUndo, brA.id);
    expect(wsRedo.branches[brA.id].graph.reactions[firstRxnId].conditions.solvent).toBe('DMSO');

    // Rename & Delete non-baseline branch
    const wsRenamed = renameBranch(wsRedo, brB.id, '无钯尝试');
    expect(wsRenamed.branches[brB.id].name).toBe('无钯尝试');
    const wsDeleted = deleteBranch(wsRenamed, brB.id);
    expect(wsDeleted.branches[brB.id]).toBeUndefined();
  });

  it('supports full route surgery, broken-link state machine, manual steps, and adoption gate (F2.1–F2.6)', () => {
    // Pick a multi-step route from examples so it has at least one intermediate
    const multiTarget = examples.find((t) => t.routes.some((r) => r.steps >= 2))!;
    const multiRoute = multiTarget.routes.find((r) => r.steps >= 2)!;
    const baseGraph = fromSynthesisRoute(multiRoute, multiTarget);

    const intermediate = Object.values(baseGraph.molecules).find((m) => m.role === 'intermediate')!;
    expect(intermediate).toBeDefined();

    // F2.1: Replace molecule structure
    const replaced = replaceMolecule(baseGraph, intermediate.id, 'c1ccc(O)cc1', '苯酚替代中间体');
    expect(replaced.graph.molecules[intermediate.id].name).toBe('苯酚替代中间体');

    // F2.3: Mark intermediate as starting folds its upstream subtree cleanly
    const folded = markAsStarting(baseGraph, intermediate.id);
    expect(folded.graph.molecules[intermediate.id].role).toBe('starting');
    expect(Object.keys(folded.graph.reactions).length).toBeLessThan(
      Object.keys(baseGraph.reactions).length,
    );

    // F2.2: Prune intermediate generates red dashed BrokenLink & blocks adoption gate
    const pruned = pruneMolecule(baseGraph, intermediate.id);
    const brokenIds = Object.keys(pruned.graph.brokenLinks);
    expect(brokenIds.length).toBeGreaterThan(0);
    expect(pruned.graph.molecules[intermediate.id]).toBeUndefined();
    expect(computeLedger(pruned.graph).canAdopt).toBe(false);
    expect(() => toSynthesisRoute(pruned.graph, { requireClosed: true })).toThrow(/未闭合断链/);

    // F2.6: Convert BrokenLink to blue dashed manual experience step -> closes graph & unlocks adoption
    const closed = convertBrokenToManual(pruned.graph, brokenIds[0], {
      name: '一锅法缩合经验步',
      estimatedSteps: 2,
      notes: '文献报道两步串联无需分离中间体',
    });
    expect(Object.keys(closed.graph.brokenLinks).length).toBe(0);
    const closedLedger = computeLedger(closed.graph);
    expect(closedLedger.canAdopt).toBe(true);
    expect(closedLedger.manualCount).toBe(1);
    expect(closedLedger.totalSteps).toBeGreaterThanOrEqual(2);
    const exportedRoute = toSynthesisRoute(closed.graph, { requireClosed: true });
    expect(exportedRoute.reactions.some((r) => r.description.includes('人工经验步'))).toBe(true);

    // Conservation-of-mass guard: pruning a primary substrate leaving only CO (MW 28) -> Ibuprofen (MW 206) must mark atom economy as null ('待配平'), never >100%
    const ibuTarget = examples.find((t) => t.smiles.includes('Cc1ccc(C(C)C(=O)O)cc1')) ?? examples[examples.length - 1];
    const ibuGraph = fromSynthesisRoute(ibuTarget.routes[0], ibuTarget);
    const heavyStarter = Object.values(ibuGraph.molecules)
      .filter((m) => m.role !== 'target')
      .sort((a, b) => b.smiles.length - a.smiles.length)[0];
    const ibuPruned = pruneMolecule(ibuGraph, heavyStarter.id);
    const ibuBrkId = Object.keys(ibuPruned.graph.brokenLinks)[0];
    expect(computeLedger(ibuPruned.graph).estimatedAtomEconomy).toBeNull();
    const ibuClosed = convertBrokenToManual(ibuPruned.graph, ibuBrkId, {
      name: '一锅法连续合成',
      estimatedSteps: 1,
      notes: '跳过主底物显式拆分',
    });
    const ibuLedger = computeLedger(ibuClosed.graph);
    expect(ibuLedger.estimatedAtomEconomy).toBeNull();
    expect(ibuLedger.atomEconomyNote).toContain('待配平');

    // F2.4: Insert upstream reaction with real intermediate
    const starter = Object.values(baseGraph.molecules).find((m) => m.role === 'starting')!;
    const inserted = insertReaction(baseGraph, {
      position: 'before',
      anchorMoleculeId: starter.id,
      reactionName: '硝基还原',
      intermediateSmiles: 'O=[N+]([O-])c1ccccc1',
      intermediateName: '硝基苯',
    });
    expect(inserted.graph.molecules[starter.id].role).toBe('intermediate');
    expect(Object.keys(inserted.graph.reactions).length).toBe(
      Object.keys(baseGraph.reactions).length + 1,
    );
  });

  it('evaluates scale-up bottlenecks deterministically and computes process ledger & condition diff (F5.1, F6.1–F6.3)', () => {
    const ws0 = createWorkspaceFromTargets([examples[0]]);
    const baseId = ws0.activeBranchId;
    const { workspace: ws1, branch } = forkBranch(ws0, baseId, '放大试算');
    const rxnId = Object.keys(ws1.branches[branch.id].graph.reactions)[0];

    const edited = updateReactionCondition(ws1.branches[branch.id].graph, rxnId, {
      conditions: {
        catalyst: 'Pd(OAc)2',
        solvent: 'DCM',
        temperatureC: -78,
        concentrationM: 0.03,
        purification: '柱层析',
        isProtectingGroup: true,
      },
    });
    const ws2 = commitBranchEdit(ws1, branch.id, edited);
    const ws3 = addBlacklistItem(ws2, ws2.branches[branch.id].graph.molecules[ws2.branches[branch.id].graph.targetId].smiles, '测试黑名单');

    // Scale rules escalate cleanly from mg -> kg -> ton
    const mgAlerts = evaluateScaleRules(ws3.branches[branch.id].graph, 'mg');
    const kgAlerts = evaluateScaleRules(ws3.branches[branch.id].graph, 'kg');
    expect(mgAlerts.length).toBe(0);
    expect(kgAlerts.some((a) => a.rule === 'chromatography' && a.severity === 'error')).toBe(true);
    expect(kgAlerts.some((a) => a.rule === 'cryogenic' && a.severity === 'error')).toBe(true);
    expect(kgAlerts.some((a) => a.rule === 'high-dilution' && a.severity === 'error')).toBe(true);
    expect(kgAlerts.some((a) => a.rule === 'solvent-class')).toBe(true);
    expect(kgAlerts.some((a) => a.rule === 'precious-metal')).toBe(true);

    // Client fallback precheck catches blacklist hit
    const precheck = runClientFallbackPrecheck(ws3.branches[branch.id].graph, ws3.blacklist);
    expect(precheck.issues.some((i) => i.category === 'blacklist')).toBe(true);

    // Ledger computes exact MW-based atom economy & explicit PG override
    const baseLedger = computeLedger(ws3.branches[baseId].graph);
    const branchLedger = computeLedger(ws3.branches[branch.id].graph);
    expect(branchLedger.pgRatio).toBeGreaterThan(0);
    expect(branchLedger.estimatedAtomEconomy).not.toBeNull();
    expect(branchLedger.atomEconomyNote).toContain('主底物估算');

    // Bipartite Diff produces condition-level badges & clean Markdown report
    const diff = diffBranches(ws3.branches[baseId].graph, ws3.branches[branch.id].graph);
    expect(diff.summary.modifiedReactions).toBe(1);
    const mod = diff.reactions.find((r) => r.status === 'modified')!;
    expect(mod.conditionDiffs.some((d) => d.label === '溶剂' && d.after === 'DCM')).toBe(true);
    expect(mod.conditionDiffs.some((d) => d.label === '纯化' && d.after === '柱层析')).toBe(true);

    const md = formatWorkbenchMarkdown({
      workspace: ws3,
      branch: ws3.branches[branch.id],
      baseline: ws3.branches[baseId],
      ledger: branchLedger,
      baselineLedger: baseLedger,
      diff,
      scaleAlerts: kgAlerts,
      precheck,
    });
    expect(md).toContain('## 一、工艺账本对比');
    expect(md).toContain('## 二、分支二分图差异');
    expect(md).toContain('## 三、放大压力风险点');
    expect(md).not.toContain('undefined');
  });

  it('stitches AI exact bridge, grafts Tanimoto fallback, archives critique decisions, and hands off to NL2Workflow (F3.1, F5.2–F5.3, F6.5)', () => {
    const multiTarget = examples.find((t) => t.routes.some((r) => r.steps >= 2))!;
    const multiRoute = multiTarget.routes.find((r) => r.steps >= 2)!;
    const baseGraph = fromSynthesisRoute(multiRoute, multiTarget);
    const inter = Object.values(baseGraph.molecules).find((m) => m.role === 'intermediate')!;

    // Prune intermediate to create a BrokenLink
    const pruned = pruneMolecule(baseGraph, inter.id);
    const brokenId = Object.keys(pruned.graph.brokenLinks)[0];
    const link = pruned.graph.brokenLinks[brokenId];
    const downSmiles = pruned.graph.molecules[link.downstreamId].smiles;
    const upSmiles = link.upstreamIds.map((id) => pruned.graph.molecules[id].smiles);

    // 1. Exact bridge stitching closes BrokenLink and reuses upstream/downstream nodes
    const stitched = stitchBridgePath(pruned.graph, brokenId, [
      { output: downSmiles, inputs: upSmiles.length ? upSmiles : ['CC(=O)O'], template: 40152, prior: 0.72, filtered: 0.99 },
    ]);
    expect(Object.keys(stitched.graph.brokenLinks).length).toBe(0);
    expect(computeLedger(stitched.graph).canAdopt).toBe(true);

    // 2. Fallback precursor grafting adds transition step and keeps a shortened BrokenLink
    const grafted = graftFallbackPrecursor(pruned.graph, brokenId, {
      smiles: 'O=C(O)c1ccccc1O',
      formula: 'C7H6O3',
      tanimoto: 0.642,
      bestUpstream: upSmiles[0] ?? 'c1ccccc1',
      stepsFromDownstream: [
        { output: downSmiles, inputs: ['O=C(O)c1ccccc1O', 'CC(=O)Cl'], template: 248 },
      ],
    });
    expect(Object.values(grafted.graph.molecules).some((m) => m.smiles === 'O=C(O)c1ccccc1O')).toBe(true);
    if (link.upstreamIds.length > 0) {
      expect(Object.keys(grafted.graph.brokenLinks).length).toBe(1);
    }

    // 3. Critique accept / dismiss archive + Markdown report inclusion
    const ws0 = createWorkspaceFromTargets([multiTarget]);
    const baseId = ws0.activeBranchId;
    const { workspace: ws1, branch } = forkBranch(ws0, baseId, '挑刺归档验证');
    const ws2 = setBranchCritiques(
      ws1,
      branch.id,
      [
        {
          id: 'c1',
          dimension: 'workup',
          severity: 'warn',
          title: '避免公斤级柱层析',
          rationale: '柱层析放大溶剂消耗大',
          suggestion: '改用乙醇重结晶',
          decision: 'pending',
        },
        {
          id: 'c2',
          dimension: 'convergence',
          severity: 'info',
          title: '路线偏线性',
          rationale: '当前为线性序列',
          suggestion: '拆分片段汇合',
          decision: 'pending',
        },
      ],
      { engine: 'llm', model: 'deepseek-chat' },
    );
    const ws3 = decideBranchCritique(ws2, branch.id, 'c1', 'accepted');
    const ws4 = decideBranchCritique(ws3, branch.id, 'c2', 'dismissed', '2步极短无需拆分');
    const finalBranch = ws4.branches[branch.id];
    const md = formatWorkbenchMarkdown({
      workspace: ws4,
      branch: finalBranch,
      baseline: ws4.branches[baseId],
      ledger: computeLedger(finalBranch.graph),
      baselineLedger: computeLedger(ws4.branches[baseId].graph),
      diff: diffBranches(ws4.branches[baseId].graph, finalBranch.graph),
      scaleAlerts: [],
      precheck: null,
    });
    expect(md).toContain('## 六、AI 化学挑刺处理记录');
    expect(md).toContain('[已采纳][后处理难度]');
    expect(md).toContain('忽略理由：2步极短无需拆分');

    // 4. F6.5 NL2Workflow handoff preserves scenarioBranch across draft creation & JSON round-trip
    const mem = new Map<string, string>();
    const wfStore = createWorkflowStore({
      getItem: (k) => mem.get(k) ?? null,
      setItem: (k, v) => {
        mem.set(k, v);
      },
    });
    const handoffLink: WorkflowRouteLink = {
      routeId: finalBranch.id,
      routeName: finalBranch.name,
      target: { name: multiTarget.name, smiles: multiTarget.smiles },
      reactions: [{ id: 'r1', name: '乙酰化' }],
      scenarioBranch: {
        workspaceId: ws4.id,
        branchId: finalBranch.id,
        branchName: finalBranch.name,
        targetScale: 'kg',
        totalSteps: 2,
        lls: 2,
        manualSteps: [{ reactionId: 'rm1', name: '人工缩合', estimatedSteps: 1, notes: '文献一锅法' }],
        scaleAlerts: [{ title: '柱层析瓶颈', detail: '建议重结晶', severity: 'error' }],
        acceptedCritiques: [{ dimension: 'workup', title: '避免公斤级柱层析', suggestion: '改用乙醇重结晶' }],
      },
    };
    const err = wfStore.getState().createDraft(handoffLink);
    expect(err).toBeNull();
    const state = wfStore.getState();
    expect(state.metadata.purpose).toContain('公斤级');
    expect(state.metadata.notes).toContain('文献一锅法');
    expect(state.metadata.notes).toContain('改用乙醇重结晶');
    expect(state.document.notices.length).toBeGreaterThan(0);

    // Round-trip through serializeWorkflow -> importWorkflow
    const roundTripped = importWorkflow(JSON.parse(serializeWorkflow(state.document)));
    expect(roundTripped.route?.scenarioBranch?.branchName).toBe('挑刺归档验证');
    expect(roundTripped.route?.scenarioBranch?.targetScale).toBe('kg');
    expect(roundTripped.route?.scenarioBranch?.acceptedCritiques.length).toBe(1);
  });

  it('merges multi-target CRN hypergraph, highlights hubs, progressively expands, simulates Plan-B escape, and extracts branch (F4.1–F4.4)', () => {
    const crn = buildCrn(examples);
    const totalMols = Object.keys(crn.molecules).length;
    const totalRxns = Object.keys(crn.reactions).length;
    expect(totalMols).toBeGreaterThan(0);
    expect(totalRxns).toBeGreaterThan(examples.length);

    // F4.2: Multi-target shared precursors / intermediates detected as Hubs
    const hubs = Object.values(crn.molecules).filter((m) => m.isHub);
    expect(hubs.length).toBeGreaterThan(0);

    // F4.4: Progressive disclosure shows primary backbone first, expands 1-hop on demand
    const primaryTarget = examples[0];
    const backbone = projectCrnVisible(crn, {
      scopeTargetId: primaryTarget.id,
      expandedMoleculeIds: new Set(),
      showAll: false,
    });
    const fullTarget = projectCrnVisible(crn, {
      scopeTargetId: primaryTarget.id,
      expandedMoleculeIds: new Set(),
      showAll: true,
    });
    expect(backbone.reactionIds.size).toBeLessThan(fullTarget.reactionIds.size);

    const expandableMolId = Object.entries(backbone.hiddenNeighborCount).find(([, n]) => n > 0)?.[0];
    expect(expandableMolId).toBeDefined();
    const expanded = projectCrnVisible(crn, {
      scopeTargetId: primaryTarget.id,
      expandedMoleculeIds: new Set([expandableMolId!]),
      showAll: false,
    });
    expect(expanded.reactionIds.size).toBeGreaterThan(backbone.reactionIds.size);

    // F4.3: Failure simulation detects both true single-point bottlenecks AND surviving Plan-B detours
    const bottleneckRxnId = crn.primaryReactionIds[primaryTarget.id][0];
    expect(bottleneckRxnId).toBeDefined();
    // Aspirin's 3 demo routes all share the final acetylation step -> correctly reports no Plan-B
    expect(simulateFailurePlanB(crn, primaryTarget.id, bottleneckRxnId).hasPlanB).toBe(false);

    // Find a route-specific reaction where another candidate route survives for that target
    const altCandidate = examples
      .flatMap((t) =>
        Object.values(crn.reactions)
          .filter((r) => {
            const refs = r.routeRefs.filter((ref) => ref.targetId === t.id);
            return refs.length > 0 && refs.length < t.routes.length;
          })
          .map((r) => ({ target: t, rxnId: r.id })),
      )[0];
    expect(altCandidate).toBeDefined();
    const planB = simulateFailurePlanB(crn, altCandidate.target.id, altCandidate.rxnId);
    expect(planB.hasPlanB).toBe(true);
    expect(planB.escapeReactionIds.length).toBeGreaterThan(0);
    expect(planB.escapeReactionIds).not.toContain(altCandidate.rxnId);

    const extractedGraph = extractCrnPathToGraph(
      crn,
      altCandidate.target.id,
      planB.escapeReactionIds,
    );
    expect(computeLedger(extractedGraph).canAdopt).toBe(true);

    const ws = createWorkspaceFromTargets(examples);
    const { workspace: nextWs, branch } = createBranchFromGraph(
      ws,
      altCandidate.target.id,
      extractedGraph,
      'Plan-B 提取验证',
    );
    expect(nextWs.branches[branch.id].isBaseline).toBe(false);
    expect(nextWs.activeBranchId).toBe(branch.id);
  });

  it('guarantees zero AABB node overlaps on dense multi-target CRN layouts in both LR and TB directions', () => {
    const crn = buildCrn(examples);
    const nodes = [
      ...Object.values(crn.molecules).map((m) => ({
        id: `cm:${m.id}`,
        width: m.isHub || m.isTarget ? 236 : 220,
        height: 208,
      })),
      ...Object.values(crn.reactions).map((r) => ({
        id: `cr:${r.id}`,
        width: 196,
        height: 96,
      })),
    ];
    const edges = Object.values(crn.reactions).flatMap((r) => [
      ...r.inputIds.map((inp) => ({ source: `cm:${inp}`, target: `cr:${r.id}` })),
      { source: `cr:${r.id}`, target: `cm:${r.outputId}` },
    ]);

    for (const direction of ['LR', 'TB'] as const) {
      const posMap = computeBipartitePositions({ nodes, edges, direction, minGap: 24 });
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const a = nodes[i];
          const b = nodes[j];
          const pa = posMap.get(a.id)!;
          const pb = posMap.get(b.id)!;
          const sepX = pa.x + a.width <= pb.x || pb.x + b.width <= pa.x;
          const sepY = pa.y + a.height <= pb.y || pb.y + b.height <= pa.y;
          expect(sepX || sepY).toBe(true);
        }
      }
    }
  });

  it('enforces strict Left-to-Right causal monotonicity, zero 3D collisions, and excludes degree-1 leaves from Hubs in 3D CRN', () => {
    const crn = buildCrn(examples);

    // Leaf co-reagents of degree 1 (such as CO or CO2) must never be misclassified as topological Hubs
    for (const m of Object.values(crn.molecules)) {
      if (m.degree < 2) {
        expect(m.isHub).toBe(false);
      }
    }

    // Verify 3D bipartite DAG layout on both full 4-target merged CRN and each individual target CRN
    const scopes = ['all', ...examples.map((t) => t.id)] as const;
    for (const scopeId of scopes) {
      const vis = projectCrnVisible(crn, {
        scopeTargetId: scopeId,
        expandedMoleculeIds: new Set(),
        showAll: true,
      });
      const layout = computeScientificCrn3DLayout(
        crn,
        [...vis.moleculeIds],
        [...vis.reactionIds],
      );

      // 1. Strict Left -> Right causal monotonicity: x(reactant) < x(reaction) < x(product)
      for (const rid of vis.reactionIds) {
        const r = crn.reactions[rid];
        const rx = layout.rxnPos.get(rid)!;
        const outP = layout.molPos.get(r.outputId)!;
        expect(rx.x).toBeLessThan(outP.x);
        for (const inp of r.inputIds) {
          if (!vis.moleculeIds.has(inp)) continue;
          const inP = layout.molPos.get(inp)!;
          expect(inP.x).toBeLessThan(rx.x);
        }
      }

      // 2. Minimum 3D spatial separation across all node pairs
      const allPts = [...layout.molPos.values(), ...layout.rxnPos.values()];
      for (let i = 0; i < allPts.length; i++) {
        for (let j = i + 1; j < allPts.length; j++) {
          expect(allPts[i].distanceTo(allPts[j])).toBeGreaterThanOrEqual(2.1);
        }
      }
    }
  });

  it('enforces CMC 4-state evidence gate, intrinsic mechanism detection, USPTO patent precedent decoding, and NaH+DMF runaway block', () => {
    // 1. Blank Aspirin route must NEVER claim verified-pass ("工艺通过") before parameters are complete
    const aspTarget = examples.find((t) => t.id.includes('aspirin'))!;
    const aspGraph = fromSynthesisRoute(aspTarget.routes[0], aspTarget);
    const aspBlankKg = evaluateScaleAssessment(aspGraph, 'kg');
    expect(aspBlankKg.status).toBe('incomplete');
    expect(aspBlankKg.incompleteReactionIds.length).toBe(1);

    // 2. Attaching real USPTO patent precedent with DCM + Pyridine / [Pd] surfaces patent-precedent scale warnings at kg
    const aspRxnId = Object.keys(aspGraph.reactions)[0];
    expect(humanizePatentCondition('ClCCl')).toBe('DCM');
    expect(humanizePatentCondition('CN(C)CCN(C)C + [Li]CCCC')).toContain('TMEDA');
    expect(normalizePatentConditionForAdoption('solvent', 'CCOC(C)=O')).toBe('EtOAc');

    const withDcmPatent = evaluateScaleAssessment(aspGraph, 'kg', {
      evidenceByRxnId: {
        [aspRxnId]: {
          reactionId: aspRxnId,
          topic: 'acetylation',
          retrievedAt: '2026-12-24T00:00:00Z',
          model: 'USPTO_Condition · RxnKNN 1.0',
          neighbors: 1,
          literature: 'offline',
          papers: [],
          state: 'ok',
          patents: [
            {
              id: 'US20090221583A1',
              row: 474104,
              match: 'exact',
              similarity: 1,
              conditions: { solvent: 'ClCCl', catalyst: '[Pd]', reagent: 'c1ccncc1' },
            },
          ],
          predictions: [
            { role: 'solvent', value: 'ClCCl', support: 3, sources: ['US20090221583A1'] },
            { role: 'catalyst', value: '[Pd]', support: 3, sources: ['US20090221583A1'] },
          ],
        },
      },
    });
    expect(withDcmPatent.status).toBe('warn');
    expect(withDcmPatent.alerts.some((a) => a.source === 'patent-precedent' && a.rule === 'solvent-class')).toBe(true);
    expect(withDcmPatent.alerts.some((a) => a.source === 'patent-precedent' && a.rule === 'precious-metal')).toBe(true);

    // 3. Completing clean ICH Class 3 parameters (EtOAc + 80℃ + 重结晶) transitions genuinely to verified-pass!
    const completed = updateReactionCondition(aspGraph, aspRxnId, {
      conditions: { solvent: 'EtOAc', temperatureC: 80, purification: '重结晶' },
    }).graph;
    const verifiedKg = evaluateScaleAssessment(completed, 'kg');
    expect(verifiedKg.status).toBe('verified-pass');
    expect(verifiedKg.badgeLabel).toBe('循证通过');

    // 4. Ibuprofen CO carbonylation triggers intrinsic high-pressure toxic CO gas bottleneck at kg even with blank conditions
    const ibuTarget = examples.find((t) => t.id.includes('ibuprofen'))!;
    const ibuGraph = fromSynthesisRoute(ibuTarget.routes[0], ibuTarget);
    const ibuKg = evaluateScaleAssessment(ibuGraph, 'kg');
    expect(ibuKg.status).toBe('bottleneck');
    expect(ibuKg.alerts.some((a) => a.rule === 'toxic-gas-co' && a.severity === 'error')).toBe(true);

    // 5. NaH + DMF runaway thermal incompatibility triggers immediate error at g/kg
    const nahDmf = updateReactionCondition(aspGraph, aspRxnId, {
      conditions: { solvent: 'DMF', reagents: 'NaH', temperatureC: 25, purification: '重结晶' },
    }).graph;
    const runaway = evaluateScaleAssessment(nahDmf, 'g');
    expect(runaway.status).toBe('bottleneck');
    expect(runaway.alerts.some((a) => a.rule === 'runaway-incompatibility')).toBe(true);
  });
});
