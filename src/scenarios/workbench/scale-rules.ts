import type { StepEvidence } from '../../evidence/types';
import { moleculeIdentity } from '../../lib/chemistry';
import {
  analyzeCatalystMetals,
  analyzeReagentHazards,
  analyzeSolvents,
  detectIncompatibleThermalPair,
  humanizePatentCondition,
} from './chemical-lexicon';
import { elementCounts } from './metrics';
import type {
  BlacklistItem,
  DiagnosticSeverity,
  PrecheckIssue,
  PrecheckMechanismRisk,
  PrecheckResult,
  ScaleAlert,
  ScaleAssessment,
  ScaleGateStatus,
  ScaleTier,
  WorkbenchGraph,
} from './types';

export const SCALE_TIERS: { id: ScaleTier; label: string; range: string }[] = [
  { id: 'mg', label: '毫克级', range: '10 mg – 500 mg' },
  { id: 'g', label: '克级', range: '1 g – 500 g' },
  { id: 'kg', label: '公斤级', range: '1 kg – 50 kg' },
  { id: 'ton', label: '吨级', range: '100 kg – 1 t+' },
];

const SCALE_RANK: Record<ScaleTier, number> = { mg: 0, g: 1, kg: 2, ton: 3 };

const CHROMATOGRAPHY_RE = /柱层析|硅胶柱|过柱|prep-?hplc|flash\s*chromatograph|column/i;

export interface ScaleEvalContext {
  precheck?: PrecheckResult | null;
  evidenceByRxnId?: Record<string, StepEvidence>;
}

/**
 * Pure-JS intrinsic transformation fallback when Python RDKit precheck has not resolved yet.
 * Ensures pressurized/toxic gases (CO, CO2), nitration, and dehydrogenation are never missed offline.
 */
function inferFallbackMechanismRisks(graph: WorkbenchGraph): PrecheckMechanismRisk[] {
  const risks: PrecheckMechanismRisk[] = [];
  const nitroRe = /N\(=O\)=O|\[N\+\]\(=O\)\[O-\]/;

  for (const rxn of Object.values(graph.reactions)) {
    if (rxn.status === 'manual') continue;
    const outMol = graph.molecules[rxn.outputId];
    if (!outMol) continue;
    const inMols = rxn.inputIds.map((id) => graph.molecules[id]).filter(Boolean);
    if (!inMols.length) continue;

    const inSmiles = inMols.map((m) => m.smiles.trim());
    const outSmiles = outMol.smiles.trim();

    if (inSmiles.some((s) => s === '[C-]#[O+]' || s === '[C-]#[O+]')) {
      risks.push({
        id: `mech:co-gas:${rxn.id}`,
        reactionId: rxn.id,
        rule: 'toxic-gas-co',
        minScale: 'g',
        gSeverity: 'warn',
        kgSeverity: 'error',
        tonSeverity: 'error',
        standard: 'EHS 高压剧毒气体工程 · 羰基化安全规范',
        title: `「${rxn.name}」涉及高压剧毒一氧化碳气体（CO）`,
        detail:
          '底物含一氧化碳（CO，剧毒且爆炸极限 12.5%–74%），公斤/吨级需 3–5 MPa 高压羰基化反应釜、CO 在线监测联锁与尾气破坏装置。',
      });
    }

    if (inSmiles.includes('O=C=O') && /C\(=O\)O|OC\(=O\)/.test(outSmiles)) {
      risks.push({
        id: `mech:co2-press:${rxn.id}`,
        reactionId: rxn.id,
        rule: 'pressurized-gas-co2',
        minScale: 'kg',
        gSeverity: 'info',
        kgSeverity: 'warn',
        tonSeverity: 'error',
        standard: '气液/气固加压传质工程规范',
        title: `「${rxn.name}」为二氧化碳羧化转化（加压气液/气固传质）`,
        detail:
          '芳环或碳负离子 CO₂ 羧化（如 Kolbe-Schmitt 反应）在中试/生产级通常需无水条件与 4–7 MPa 高压釜（125–180 ℃）。',
      });
    }

    if (nitroRe.test(outSmiles) && !inSmiles.some((s) => nitroRe.test(s))) {
      risks.push({
        id: `mech:nitration:${rxn.id}`,
        reactionId: rxn.id,
        rule: 'exotherm-nitration',
        minScale: 'g',
        gSeverity: 'warn',
        kgSeverity: 'error',
        tonSeverity: 'error',
        standard: 'Stoessel 热失控分级 · 强放热硝化反应 (ΔH ≈ -135 kJ/mol)',
        title: `「${rxn.name}」属强放热硝化反应（热失控高危机理）`,
        detail:
          '硝化反应绝热温升大且硝基中间体高温分解风险高，公斤/吨级釜式放大存在热失控硬瓶颈，必须完成 RC1/DSC/ARC 量热或改用微通道连续硝化。',
      });
    }

    if (inSmiles.some((s) => nitroRe.test(s)) && !nitroRe.test(outSmiles)) {
      risks.push({
        id: `mech:nitro-red:${rxn.id}`,
        reactionId: rxn.id,
        rule: 'exotherm-hydrogenation',
        minScale: 'kg',
        gSeverity: 'info',
        kgSeverity: 'warn',
        tonSeverity: 'warn',
        standard: '催化加氢安全规范 (ΔH ≈ -490 kJ/mol)',
        title: `「${rxn.name}」为硝基还原转化（强放热与羟胺中间体累积风险）`,
        detail:
          '芳香硝基还原摩尔放热量极高（约 -490 kJ/mol），放大需严控换热速率并防止羟胺中间体累积失控。',
      });
    }

    const inHasArom = inSmiles.some((s) => /[cnos]1/.test(s));
    const outHasArom = /[cnos]1/.test(outSmiles);
    if (!inHasArom && outHasArom) {
      risks.push({
        id: `mech:dehydro-arom:${rxn.id}`,
        reactionId: rxn.id,
        rule: 'extreme-temp-dehydrogenation',
        minScale: 'g',
        gSeverity: 'warn',
        kgSeverity: 'error',
        tonSeverity: 'error',
        standard: '设备温区限制 · 高温催化重整脱氢 (>400 ℃)',
        title: `「${rxn.name}」为脂环脱氢芳构化（超出常规医药反应釜温区）`,
        detail:
          '饱和/环烯烃催化脱氢芳构化通常需 >400 ℃ 高温固定床并伴随大量 H₂ 释放，常规医药多功能反应釜无法直接实施。',
      });
    }
  }

  return risks;
}

function selectPatentConditionCandidate(
  ev: StepEvidence | undefined,
  role: 'solvent' | 'catalyst' | 'reagent',
): { raw: string; refLabel: string; patentId: string } | null {
  if (!ev) return null;
  const voted = ev.predictions.find((p) => p.role === role);
  if (voted && voted.value.trim()) {
    const firstId = voted.sources[0] ?? ev.patents[0]?.id ?? 'USPTO';
    const refLabel =
      voted.support > 1 ? `${firstId} 等 ${voted.support} 篇专利投票` : `${firstId}`;
    return { raw: voted.value, refLabel, patentId: firstId };
  }
  // Fallback to exact structure match patent if available (similarity === 1.0) or strong analog >= 0.75
  const top = ev.patents.find(
    (p) => (p.match === 'exact' || p.similarity >= 0.75) && Boolean(p.conditions[role]?.trim()),
  );
  if (top && top.conditions[role]) {
    const tag =
      top.match === 'exact'
        ? `${top.id} 同结构专利`
        : `${top.id} (${Math.round(top.similarity * 100)}% 相似专利)`;
    return { raw: top.conditions[role]!, refLabel: tag, patentId: top.id };
  }
  return null;
}

/**
 * F5.1 (CMC Upgraded): Dual-layer scale-up assessment combining:
 *   1. RDKit intrinsic reaction transformation mechanism risks (`Reactants >> Product`),
 *   2. Regulatory ICH Q3C (solvents), CHEM21, ICH Q3D (elemental impurities), and PSM reagent rules
 *      evaluated across both chemist-specified conditions and USPTO 537k patent precedents,
 *   3. Strict 4-state parameter & evidence completeness gate (never claiming green "通过" on blank conditions).
 */
export function evaluateScaleAssessment(
  graph: WorkbenchGraph,
  scale: ScaleTier,
  context: ScaleEvalContext = {},
): ScaleAssessment {
  const rank = SCALE_RANK[scale];
  const alerts: ScaleAlert[] = [];
  const seenAlertKeys = new Set<string>();

  const pushAlert = (alert: ScaleAlert) => {
    const dedupKey = `${alert.reactionId ?? alert.brokenLinkId ?? 'g'}::${alert.rule}::${alert.title}`;
    if (seenAlertKeys.has(dedupKey)) return;
    seenAlertKeys.add(dedupKey);
    alerts.push(alert);
  };

  // 1. Unresolved broken links
  for (const link of Object.values(graph.brokenLinks)) {
    pushAlert({
      id: `scale-broken:${link.id}`,
      severity: 'error',
      brokenLinkId: link.id,
      rule: 'broken-link',
      title: '存在未闭合化学断链',
      detail: link.reason,
      scale,
      standard: '路线拓扑闭合门禁',
      source: 'condition',
    });
  }

  // 2. Layer 1 — RDKit Intrinsic Reaction Mechanism Risks (works even when condition fields are blank)
  const mechRisks =
    context.precheck?.engine === 'rdkit' && Array.isArray(context.precheck.mechanismRisks)
      ? context.precheck.mechanismRisks
      : inferFallbackMechanismRisks(graph);

  for (const mr of mechRisks) {
    if (!graph.reactions[mr.reactionId] || graph.reactions[mr.reactionId].status === 'manual') {
      continue;
    }
    const minRank = SCALE_RANK[mr.minScale] ?? 1;
    if (rank < minRank) continue;
    const severity: DiagnosticSeverity =
      scale === 'ton' ? mr.tonSeverity : scale === 'kg' ? mr.kgSeverity : mr.gSeverity;
    if (severity === 'info' && rank < SCALE_RANK.kg) continue;

    pushAlert({
      id: mr.id,
      severity,
      reactionId: mr.reactionId,
      rule: mr.rule,
      title: mr.title,
      detail: mr.detail,
      scale,
      standard: mr.standard,
      source: 'mechanism',
    });
  }

  const incompleteReactionIds: string[] = [];
  const patentBackedReactionIds: string[] = [];
  let validReactionCount = 0;

  // 3. Layer 2 — Regulatory Condition & USPTO Patent Precedent Evaluation
  for (const rxn of Object.values(graph.reactions)) {
    const c = rxn.conditions;
    const ev = context.evidenceByRxnId?.[rxn.id];
    if (ev && (ev.patents.length > 0 || ev.predictions.length > 0)) {
      patentBackedReactionIds.push(rxn.id);
    }

    if (rxn.status !== 'manual') {
      validReactionCount++;
      const hasSolvent = Boolean(c.solvent.trim());
      const hasTemp = c.temperatureC !== null && Number.isFinite(c.temperatureC);
      const hasPurification = Boolean(c.purification.trim());
      if (!hasSolvent || !hasTemp || !hasPurification) {
        incompleteReactionIds.push(rxn.id);
      }
    }

    const combinedText = [
      rxn.name,
      rxn.description,
      c.catalyst,
      c.ligand,
      c.solvent,
      c.reagents,
      c.purification,
      c.notes,
      rxn.manualNotes ?? '',
    ].join(' ');

    // 3a. Column chromatography bottleneck
    if (CHROMATOGRAPHY_RE.test(c.purification || combinedText)) {
      if (rank >= SCALE_RANK.kg) {
        pushAlert({
          id: `scale-col:${rxn.id}`,
          severity: 'error',
          reactionId: rxn.id,
          rule: 'chromatography',
          title: `「${rxn.name}」依赖柱层析纯化`,
          detail:
            '公斤/吨级放大严禁常规硅胶柱层析（洗脱溶剂 PMI 极高且生产力受限），建议开发重结晶、成盐打浆或减压精馏工艺。',
          scale,
          standard: 'CMC 后处理纯化规范 · 避免硅胶柱层析',
          source: 'condition',
        });
      } else if (rank === SCALE_RANK.g) {
        pushAlert({
          id: `scale-col:${rxn.id}`,
          severity: 'warn',
          reactionId: rxn.id,
          rule: 'chromatography',
          title: `「${rxn.name}」使用柱层析（百克级纯化耗时提醒）`,
          detail: '百克级以上柱层析溶剂消耗与耗时显著上升，建议在克级阶段提前筛选结晶/重结晶溶剂体系。',
          scale,
          standard: 'CMC 结晶纯化早期开发建议',
          source: 'condition',
        });
      }
    }

    // 3b. Cryogenic / high temperature bottlenecks + DMSO thermal runaway
    if (c.temperatureC !== null && Number.isFinite(c.temperatureC)) {
      if (c.temperatureC <= -60 && rank >= SCALE_RANK.g) {
        pushAlert({
          id: `scale-cryo:${rxn.id}`,
          severity: rank >= SCALE_RANK.kg ? 'error' : 'warn',
          reactionId: rxn.id,
          rule: 'cryogenic',
          title: `「${rxn.name}」需深冷超低温（${c.temperatureC}℃）`,
          detail:
            '低于 -60℃ 需液氮深冷机组及特种低温反应釜，釜壁传热面积比随体积放大急剧下降，建议考察 -20~0℃ 耐受性或连续流微反应器。',
          scale,
          standard: '化学工程传热与深冷设备规范',
          source: 'condition',
        });
      } else if (c.temperatureC <= -20 && rank >= SCALE_RANK.kg) {
        pushAlert({
          id: `scale-lowt:${rxn.id}`,
          severity: 'error',
          reactionId: rxn.id,
          rule: 'low-temp',
          title: `「${rxn.name}」低温传热瓶颈（${c.temperatureC}℃）`,
          detail: '公斤级以上低于 -20℃ 会显著放大制冷能耗与滴加局部过热副反应，建议优化滴加速率控温或替换温和试剂。',
          scale,
          standard: '中试放大制冷温区控制',
          source: 'condition',
        });
      } else if (c.temperatureC >= 160 && rank >= SCALE_RANK.kg) {
        pushAlert({
          id: `scale-hight:${rxn.id}`,
          severity: 'warn',
          reactionId: rxn.id,
          rule: 'high-temp',
          title: `「${rxn.name}」高温操作条件（${c.temperatureC}℃）`,
          detail: '高温釜式放大需核查导热油温区、溶剂饱和蒸汽压及反应液 DSC/ARC 热分解起始温度（Td24）。',
          scale,
          standard: 'Stoessel 热安全裕度规范',
          source: 'condition',
        });
      }
    }

    // 3c. High dilution (PMI / Vessel volume bottleneck)
    if (c.concentrationM !== null && Number.isFinite(c.concentrationM)) {
      if (c.concentrationM < 0.05 && rank >= SCALE_RANK.kg) {
        pushAlert({
          id: `scale-dil:${rxn.id}`,
          severity: 'error',
          reactionId: rxn.id,
          rule: 'high-dilution',
          title: `「${rxn.name}」极高稀释度（${c.concentrationM} M）`,
          detail:
            '浓度低于 0.05 M 将导致 PMI（过程质量强度）> 200 kg/kg 且单批反应釜时空产率极低，建议改为双股缓慢并流滴加模拟高稀条件。',
          scale,
          standard: 'ACS GCI · PMI 时空产率控制',
          source: 'condition',
        });
      } else if (c.concentrationM < 0.1 && rank >= SCALE_RANK.kg) {
        pushAlert({
          id: `scale-dil:${rxn.id}`,
          severity: 'warn',
          reactionId: rxn.id,
          rule: 'dilution',
          title: `「${rxn.name}」偏稀反应浓度（${c.concentrationM} M）`,
          detail: '建议在放大前考察 0.2–0.5 M（约 5–10 V 溶剂体积）下的杂质谱与搅拌传质表现。',
          scale,
          standard: 'ACS GCI · 溶剂体积比 (V/m) 优化',
          source: 'condition',
        });
      }
    }

    // 3d. Solvents (ICH Q3C + CHEM21) — Chemist explicit condition OR USPTO patent precedent
    const patentSolvent = !c.solvent.trim() ? selectPatentConditionCandidate(ev, 'solvent') : null;
    const activeSolventRaw = c.solvent.trim() || patentSolvent?.raw || '';
    const solventSource = c.solvent.trim() ? 'condition' : 'patent-precedent';
    const solventProfiles = analyzeSolvents(activeSolventRaw);

    for (const sp of solventProfiles) {
      const prefix =
        solventSource === 'patent-precedent'
          ? `「${rxn.name}」USPTO 专利先例溶剂 ${sp.label}`
          : `「${rxn.name}」溶剂 ${sp.label}`;
      const pdeTag = sp.pdeMgPerDay ? ` · PDE ${sp.pdeMgPerDay} mg/day` : '';
      const std = `ICH Q3C ${sp.ichClass}${pdeTag} / CHEM21`;

      if (sp.ichClass === 'Class 1' && rank >= SCALE_RANK.g) {
        pushAlert({
          id: `scale-solv:${rxn.id}:${sp.code}`,
          severity: 'error',
          reactionId: rxn.id,
          rule: 'solvent-class',
          title: `${prefix} 属 ICH Q3C 一类严禁致癌溶剂`,
          detail: `${sp.scaleNote} ${sp.replacementHint}。`,
          scale,
          standard: std,
          source: solventSource,
          ...(patentSolvent && { patentRef: patentSolvent.refLabel }),
        });
      } else if (sp.chem21 === 'banned' && rank >= SCALE_RANK.g) {
        pushAlert({
          id: `scale-solv:${rxn.id}:${sp.code}`,
          severity: rank >= SCALE_RANK.kg ? 'error' : 'warn',
          reactionId: rxn.id,
          rule: 'solvent-class',
          title: `${prefix} 列入 CHEM21 严禁放大溶剂`,
          detail: `${sp.scaleNote} ${sp.replacementHint}。`,
          scale,
          standard: std,
          source: solventSource,
          ...(patentSolvent && { patentRef: patentSolvent.refLabel }),
        });
      } else if (sp.chem21 === 'restricted' && rank >= SCALE_RANK.kg) {
        pushAlert({
          id: `scale-solv:${rxn.id}:${sp.code}`,
          severity: rank >= SCALE_RANK.ton ? 'error' : 'warn',
          reactionId: rxn.id,
          rule: 'solvent-class',
          title: `${prefix} 放大受限`,
          detail: `${sp.scaleNote} ${sp.replacementHint}。`,
          scale,
          standard: std,
          source: solventSource,
          ...(patentSolvent && { patentRef: patentSolvent.refLabel }),
        });
      } else if (sp.code === 'DMSO' && c.temperatureC !== null && c.temperatureC >= 125 && rank >= SCALE_RANK.g) {
        pushAlert({
          id: `scale-dmso-hot:${rxn.id}`,
          severity: 'error',
          reactionId: rxn.id,
          rule: 'solvent-thermal',
          title: `「${rxn.name}」DMSO 在 ${c.temperatureC}℃ 下存在自加速热分解风险`,
          detail: sp.scaleNote,
          scale,
          standard: 'PSM 溶剂热稳定性红线 (DMSO < 120 ℃)',
          source: 'condition',
        });
      } else if (sp.code === 'THF' && rank >= SCALE_RANK.ton) {
        pushAlert({
          id: `scale-solv:${rxn.id}:THF`,
          severity: 'warn',
          reactionId: rxn.id,
          rule: 'solvent-class',
          title: `${prefix} 吨级水相分液与过氧化物提醒`,
          detail: `${sp.scaleNote} ${sp.replacementHint}。`,
          scale,
          standard: std,
          source: solventSource,
          ...(patentSolvent && { patentRef: patentSolvent.refLabel }),
        });
      }
    }

    // 3e. Catalyst Elemental Impurities (ICH Q3D) — Chemist condition OR USPTO patent precedent
    const patentCatalyst = !c.catalyst.trim() ? selectPatentConditionCandidate(ev, 'catalyst') : null;
    const activeCatalystRaw = c.catalyst.trim()
      ? `${c.catalyst} ${c.reagents}`
      : `${patentCatalyst?.raw ?? ''} ${c.reagents}`;
    const catSource = c.catalyst.trim() ? 'condition' : 'patent-precedent';
    const metals = analyzeCatalystMetals(activeCatalystRaw);

    for (const mp of metals) {
      if (mp.tier === 'precious-pgm' && rank >= SCALE_RANK.kg) {
        const prefix =
          catSource === 'patent-precedent'
            ? `「${rxn.name}」USPTO 专利先例采用贵金属 ${mp.label}`
            : `「${rxn.name}」含贵金属催化 ${mp.label}`;
        pushAlert({
          id: `scale-metal:${rxn.id}:${mp.symbol}`,
          severity: rank >= SCALE_RANK.ton ? 'error' : 'warn',
          reactionId: rxn.id,
          rule: 'precious-metal',
          title: prefix,
          detail: mp.scaleNote,
          scale,
          standard: `ICH Q3D ${mp.ichQ3DClass} · 口服 PDE ${mp.oralPdeUgPerDay} µg/day`,
          source: catSource,
          ...(patentCatalyst && catSource === 'patent-precedent' && { patentRef: patentCatalyst.refLabel }),
        });
      } else if (mp.tier === 'heavy-regulated' && rank >= SCALE_RANK.kg) {
        pushAlert({
          id: `scale-metal:${rxn.id}:${mp.symbol}`,
          severity: 'warn',
          reactionId: rxn.id,
          rule: 'elemental-impurity',
          title: `「${rxn.name}」含二类受控金属 ${mp.label}`,
          detail: mp.scaleNote,
          scale,
          standard: `ICH Q3D ${mp.ichQ3DClass} · 口服 PDE ${mp.oralPdeUgPerDay} µg/day`,
          source: catSource,
          ...(patentCatalyst && catSource === 'patent-precedent' && { patentRef: patentCatalyst.refLabel }),
        });
      }
    }

    // 3f. Reagent Hazards & Runaway Solvent-Reagent Incompatibility (e.g. NaH + DMF/DMSO)
    const patentReagent = !c.reagents.trim() ? selectPatentConditionCandidate(ev, 'reagent') : null;
    const activeReagentRaw = c.reagents.trim()
      ? `${c.reagents} ${c.catalyst} ${c.notes}`
      : `${patentReagent?.raw ?? ''} ${c.catalyst} ${c.notes}`;
    const regSource = c.reagents.trim() ? 'condition' : 'patent-precedent';

    const incompatible = detectIncompatibleThermalPair(activeSolventRaw, activeReagentRaw);
    if (incompatible && rank >= SCALE_RANK.g) {
      pushAlert({
        id: `scale-incompat:${rxn.id}`,
        severity: 'error',
        reactionId: rxn.id,
        rule: 'runaway-incompatibility',
        title: `「${rxn.name}」${incompatible.title}`,
        detail: incompatible.detail,
        scale,
        standard: incompatible.standard,
        source: c.reagents.trim() || c.solvent.trim() ? 'condition' : 'patent-precedent',
      });
    }

    for (const rh of analyzeReagentHazards(activeReagentRaw)) {
      if (rank < SCALE_RANK[rh.minScale]) continue;
      const sev: DiagnosticSeverity =
        scale === 'ton' ? rh.tonSeverity : scale === 'kg' ? rh.kgSeverity : 'warn';
      const humanRaw =
        regSource === 'patent-precedent' && patentReagent
          ? `（专利先例：${humanizePatentCondition(patentReagent.raw)}）`
          : '';
      pushAlert({
        id: `scale-reag:${rxn.id}:${rh.code}`,
        severity: sev,
        reactionId: rxn.id,
        rule: 'hazardous-reagent',
        title: `「${rxn.name}」涉及${rh.label}${humanRaw}`,
        detail: rh.detail,
        scale,
        standard: rh.standard,
        source: regSource,
        ...(patentReagent && regSource === 'patent-precedent' && { patentRef: patentReagent.refLabel }),
      });
    }

    // Also inspect if patent reagent is pyridine (c1ccncc1) when not already caught as solvent
    if (
      rank >= SCALE_RANK.kg &&
      /\bc1ccncc1\b|pyridine|吡啶/i.test(activeReagentRaw) &&
      !solventProfiles.some((s) => s.code === 'Pyridine')
    ) {
      pushAlert({
        id: `scale-reag-py:${rxn.id}`,
        severity: rank >= SCALE_RANK.ton ? 'error' : 'warn',
        reactionId: rxn.id,
        rule: 'solvent-class',
        title:
          regSource === 'patent-precedent'
            ? `「${rxn.name}」专利先例使用受限碱吡啶 (Pyridine)`
            : `「${rxn.name}」使用受限碱吡啶 (Pyridine)`,
        detail:
          '吡啶属 ICH Q3C Class 2 严格限度物质（PDE 仅 2.0 mg/day，200 ppm）且恶臭难回收，放大建议改用 Et₃N、K₂CO₃ 或催化量 DMAP。',
        scale,
        standard: 'ICH Q3C Class 2 · PDE 2.0 mg/day',
        source: regSource,
        ...(patentReagent && regSource === 'patent-precedent' && { patentRef: patentReagent.refLabel }),
      });
    }

    // 3g. Manual step unverified reminder at scale
    if (rxn.status === 'manual' && rank >= SCALE_RANK.kg) {
      pushAlert({
        id: `scale-manual:${rxn.id}`,
        severity: 'warn',
        reactionId: rxn.id,
        rule: 'manual-step',
        title: `「${rxn.name}」为人工经验步（约 ${rxn.estimatedSteps} 步）`,
        detail: '人工经验步跳过结构预检，进入中试放大前需补全中间体结构与量热/杂质参数验证。',
        scale,
        standard: 'CMC 路线完整性要求',
        source: 'condition',
      });
    }
  }

  alerts.sort((a, b) => {
    const sev = (s: ScaleAlert['severity']) => (s === 'error' ? 3 : s === 'warn' ? 2 : 1);
    return sev(b.severity) - sev(a.severity);
  });

  const errorCount = alerts.filter((a) => a.severity === 'error').length;
  const warnCount = alerts.filter((a) => a.severity === 'warn').length;

  let status: ScaleGateStatus;
  let badgeLabel: string;
  let summary: string;

  if (errorCount > 0) {
    status = 'bottleneck';
    badgeLabel = `${errorCount} 项硬瓶颈`;
    summary = `识别到 ${errorCount} 项放大硬瓶颈${warnCount > 0 ? `与 ${warnCount} 项工艺预警` : ''}，需调整路线或替换条件后再放大。`;
  } else if (warnCount > 0) {
    status = 'warn';
    badgeLabel = `${warnCount} 项预警`;
    summary = `未触发一票否决硬瓶颈，但存在 ${warnCount} 项中试/放大预警（需核查量热、除重金属或溶剂替代）。`;
  } else if (validReactionCount === 0 || incompleteReactionIds.length > 0) {
    status = 'incomplete';
    badgeLabel =
      validReactionCount === 0
        ? '仅人工步'
        : `待补条件 (${incompleteReactionIds.length}/${validReactionCount}步)`;
    summary =
      '结构转化本身未见高压毒气或强放热红线，但部分步骤尚未指定完整溶剂、反应温度与纯化方式，在补全参数前不判定为工艺通过。';
  } else {
    status = 'verified-pass';
    badgeLabel = '循证通过';
    summary = '全部步骤已具备明确溶剂、温度与纯化参数，且通过机理热安全与 ICH Q3C / Q3D / CHEM21 规则核验。';
  }

  return {
    status,
    badgeLabel,
    summary,
    alerts,
    errorCount,
    warnCount,
    incompleteReactionIds,
    patentBackedReactionIds,
  };
}

/**
 * Backward-compatible alert array helper used by existing callers and unit tests.
 */
export function evaluateScaleRules(
  graph: WorkbenchGraph,
  scale: ScaleTier,
  context: ScaleEvalContext = {},
): ScaleAlert[] {
  return evaluateScaleAssessment(graph, scale, context).alerts;
}

const TRACKED_HETEROATOMS = ['N', 'S', 'P', 'F', 'Cl', 'Br', 'I', 'B', 'Si'];

/**
 * Pure-JS fallback precheck used offline or while RDKit daemon is unavailable.
 * Validates SMILES, flags blacklist hits, broken links, unaccounted heteroatoms,
 * and intrinsic transformation scale risks.
 */
export function runClientFallbackPrecheck(
  graph: WorkbenchGraph,
  blacklist: BlacklistItem[] = [],
): PrecheckResult {
  const start = performance.now();
  const issues: PrecheckIssue[] = [];
  const blacklisted = new Set(blacklist.map((b) => b.identity));

  for (const mol of Object.values(graph.molecules)) {
    try {
      const id = moleculeIdentity(mol.smiles);
      if (blacklisted.has(id)) {
        issues.push({
          id: `blk:${mol.id}`,
          severity: 'error',
          category: 'blacklist',
          nodeId: mol.id,
          title: `命中全局黑名单：${mol.name}`,
          detail: `分子 ${mol.smiles} 在全局排除清单中，建议替换或剪枝改道。`,
        });
      }
    } catch {
      issues.push({
        id: `smiles:${mol.id}`,
        severity: 'error',
        category: 'invalid-smiles',
        nodeId: mol.id,
        title: `结构解析失败：${mol.name}`,
        detail: `SMILES「${mol.smiles}」无法解析，请核对价态与括号闭合。`,
      });
    }
  }

  for (const link of Object.values(graph.brokenLinks)) {
    issues.push({
      id: `broken:${link.id}`,
      severity: 'error',
      category: 'broken',
      brokenLinkId: link.id,
      title: '未闭合断链',
      detail: link.reason,
    });
  }

  for (const rxn of Object.values(graph.reactions)) {
    if (rxn.status === 'manual') continue;
    const outMol = graph.molecules[rxn.outputId];
    if (!outMol) continue;
    const outCounts = elementCounts(outMol.smiles);
    if (!outCounts) continue;

    const inTotals: Record<string, number> = {};
    let validInputs = rxn.inputIds.length > 0;
    for (const inpId of rxn.inputIds) {
      const inpMol = graph.molecules[inpId];
      const counts = inpMol ? elementCounts(inpMol.smiles) : null;
      if (!counts) {
        validInputs = false;
        break;
      }
      for (const [el, n] of Object.entries(counts)) {
        inTotals[el] = (inTotals[el] ?? 0) + n;
      }
    }
    if (!validInputs) continue;

    const missing: string[] = [];
    for (const el of TRACKED_HETEROATOMS) {
      const diff = (outCounts[el] ?? 0) - (inTotals[el] ?? 0);
      if (diff > 0) missing.push(`${el}(+${diff})`);
    }
    if (missing.length > 0) {
      issues.push({
        id: `atom:${rxn.id}`,
        severity: 'warn',
        category: 'atom-balance',
        reactionId: rxn.id,
        title: `「${rxn.name}」杂原子来源未体现在底物中`,
        detail: `产物新增 ${missing.join('、')}，请确认是否由反应试剂引入或遗漏了共反应物。`,
      });
    }
  }

  return {
    engine: 'client-fallback',
    elapsedMs: Math.max(1, Math.round(performance.now() - start)),
    issues,
    pgReactionIds: [],
    mechanismRisks: inferFallbackMechanismRisks(graph),
    stockMoleculeIds: [],
    stockCatalogSize: 0,
  };
}
