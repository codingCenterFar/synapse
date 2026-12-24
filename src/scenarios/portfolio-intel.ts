/**
 * Live Portfolio Chemistry Intelligence Service.
 *
 * Bridges multi-target portfolio optimization (`ScenarioStudio`) directly to the
 * three real local scientific engines:
 *   1. `PaRoutes v2` (20,342 commercial building blocks) via warm RDKit daemon
 *   2. RDKit Intrinsic Reaction Mechanism Scale-Up Risk Scanner (`/__synapse/workbench/precheck`)
 *   3. `USPTO_Condition` 537,714-patent reaction condition KNN (`/__synapse/evidence`)
 *
 * Zero synthetic scores or fabricated yields — every tag and coverage figure is
 * computed directly from canonical molecular graphs and local patent records.
 */
import type { StepEvidence } from '../evidence/types';
import { moleculeIdentity } from '../lib/chemistry';
import {
  routeProfileKey,
  type Atlas,
  type PortfolioChemistryIntel,
  type RouteChemistryProfile,
} from './engine';
import { fromSynthesisRoute } from './workbench/adapter';
import { evaluateScaleAssessment } from './workbench/scale-rules';
import type { PrecheckMechanismRisk, PrecheckResult } from './workbench/types';

const SHORT_RISK_TAG: Record<string, string> = {
  'toxic-gas-co': '高压剧毒 CO',
  'pressurized-gas-co2': 'CO₂ 高压羧化',
  'exotherm-nitration': '强放热硝化',
  'exotherm-hydrogenation': '硝基加氢放热',
  'high-efactor-acylation': '傅克 AlCl₃ 固废',
  'extreme-temp-dehydrogenation': '>400℃ 脱氢',
  'high-temp-decarboxylation': '高温脱羧放气',
  'solvent-class': '受限溶剂先例',
  'precious-metal': '贵金属催化先例',
  'hazardous-reagent': '高危试剂先例',
  'runaway-incompatibility': '严禁配伍红线',
};

const patentSigCache = new Map<string, StepEvidence>();

function rxnSignature(inputs: string[], output: string): string {
  return `${[...inputs].sort().join('.')}>>${output}`;
}

interface ExtractedStep {
  localId: string;
  sig: string;
  name: string;
  inputs: string[];
  output: string;
}

function extractRouteSteps(
  target: Atlas['groups'][number]['target'],
  route: Atlas['groups'][number]['options'][number]['route'],
): ExtractedStep[] {
  const byId = new Map(route.nodes.map((n) => [n.id, n.smiles.trim()]));
  const rawSteps =
    route.reactions.length > 0
      ? route.reactions.map((r) => ({
          id: r.id,
          name: r.name || '合成转化',
          inputs: r.inputs.map((i) => byId.get(i) ?? '').filter(Boolean),
          output: byId.get(r.output) ?? '',
        }))
      : (() => {
          const grouped = new Map<string, { inputs: string[]; name: string }>();
          for (const e of route.edges) {
            const out = byId.get(e.target);
            const inp = byId.get(e.source);
            if (!out || !inp) continue;
            const cur = grouped.get(e.target) ?? { inputs: [], name: e.label || '合成转化' };
            if (!cur.inputs.includes(inp)) cur.inputs.push(inp);
            grouped.set(e.target, cur);
          }
          return [...grouped.entries()].map(([outId, entry], idx) => ({
            id: `${route.id}-e${idx + 1}`,
            name: entry.name,
            inputs: entry.inputs,
            output: byId.get(outId) ?? '',
          }));
        })();

  return rawSteps
    .filter((s) => s.inputs.length > 0 && Boolean(s.output))
    .map((s) => ({
      localId: `${target.id}::${route.id}::${s.id}`,
      sig: rxnSignature(s.inputs, s.output),
      name: s.name,
      inputs: s.inputs,
      output: s.output,
    }));
}

function assembleIntel(
  atlas: Atlas,
  params: {
    engine: PortfolioChemistryIntel['engine'];
    stockCatalogSize: number;
    stockVerifiedKeys: Set<string>;
    mechBySig: Map<string, PrecheckMechanismRisk[]>;
    evidenceBySig: Map<string, StepEvidence>;
    ready: boolean;
  },
): PortfolioChemistryIntel {
  const { engine, stockCatalogSize, stockVerifiedKeys, mechBySig, evidenceBySig, ready } = params;
  const routeProfiles: Record<string, RouteChemistryProfile> = {};

  for (const group of atlas.groups) {
    const t = group.target;
    for (const candidate of group.options) {
      const rKey = routeProfileKey(t.id, candidate.route.id);
      const graph = fromSynthesisRoute(candidate.route, t);
      const steps = extractRouteSteps(t, candidate.route);

      const mechRisks: PrecheckMechanismRisk[] = [];
      const evidenceByRxnId: Record<string, StepEvidence> = {};
      let patentStepsCovered = 0;
      let exactPatentSteps = 0;
      let simSum = 0;
      const topPatentIds: string[] = [];

      // Align graph reactions to deduplicated signatures
      for (const rxn of Object.values(graph.reactions)) {
        const outSmi = graph.molecules[rxn.outputId]?.smiles?.trim() ?? '';
        const inSmis = rxn.inputIds
          .map((id) => graph.molecules[id]?.smiles?.trim() ?? '')
          .filter(Boolean);
        if (!outSmi || !inSmis.length) continue;
        const sig = rxnSignature(inSmis, outSmi);

        for (const mr of mechBySig.get(sig) ?? []) {
          mechRisks.push({ ...mr, id: `${mr.rule}:${rxn.id}`, reactionId: rxn.id });
        }

        const ev = evidenceBySig.get(sig);
        if (ev) {
          evidenceByRxnId[rxn.id] = { ...ev, reactionId: rxn.id };
          if (ev.patents.length > 0) {
            patentStepsCovered++;
            const top = ev.patents[0];
            simSum += top.similarity;
            if (top.match === 'exact') exactPatentSteps++;
            if (top.id && !topPatentIds.includes(top.id)) topPatentIds.push(top.id);
          }
        }
      }

      const precheckForRoute: PrecheckResult | null =
        engine !== 'client-fallback'
          ? {
              engine: 'rdkit',
              elapsedMs: 1,
              issues: [],
              pgReactionIds: [],
              mechanismRisks: mechRisks,
              stockCatalogSize,
            }
          : null;

      // Evaluate at benchmark pilot/kg scale so industrial process bottlenecks surface cleanly
      const assessment = evaluateScaleAssessment(graph, 'kg', {
        precheck: precheckForRoute,
        evidenceByRxnId,
      });

      const riskTags: string[] = [];
      const riskDetails: string[] = [];
      for (const alert of assessment.alerts) {
        const tag = SHORT_RISK_TAG[alert.rule] ?? alert.rule;
        if (!riskTags.includes(tag)) riskTags.push(tag);
        riskDetails.push(alert.title);
      }

      const unverifiedStartingKeys: string[] = [];
      let stockHits = 0;
      for (const key of candidate.starting) {
        if (stockCatalogSize > 0) {
          if (stockVerifiedKeys.has(key)) stockHits++;
          else unverifiedStartingKeys.push(key);
        }
      }

      const totalSteps = Math.max(steps.length, Object.keys(graph.reactions).length);
      routeProfiles[rKey] = {
        routeKey: rKey,
        hardBottlenecks: assessment.errorCount,
        warnings: assessment.warnCount,
        riskTags,
        riskDetails,
        stockHits,
        stockTotal: candidate.starting.size,
        unverifiedStartingKeys,
        patentStepsCovered,
        totalSteps,
        patentCoverage:
          totalSteps > 0 ? Math.round((patentStepsCovered / totalSteps) * 100) : 0,
        avgPatentSimilarity:
          patentStepsCovered > 0 ? Math.round((simSum / patentStepsCovered) * 1000) / 1000 : 0,
        exactPatentSteps,
        topPatentIds: topPatentIds.slice(0, 3),
      };
    }
  }

  return {
    ready,
    engine,
    stockCatalogSize,
    stockVerifiedKeys,
    routeProfiles,
  };
}

/**
 * Instant synchronous chemistry intel (<1ms) so intrinsic mechanism bottlenecks
 * (CO gas, nitration, >400°C dehydrogenation) appear immediately before async fetches settle.
 */
export function buildInstantPortfolioIntel(atlas: Atlas): PortfolioChemistryIntel {
  return assembleIntel(atlas, {
    engine: 'client-fallback',
    stockCatalogSize: 0,
    stockVerifiedKeys: new Set(),
    mechBySig: new Map(),
    evidenceBySig: new Map(),
    ready: false,
  });
}

/**
 * Fetch real PaRoutes v2 commercial stock hits, RDKit intrinsic mechanism hazards,
 * and USPTO 537,714-patent precedent coverage across the entire multi-target `Atlas`.
 */
export async function fetchPortfolioChemistryIntel(
  atlas: Atlas,
  signal?: AbortSignal,
): Promise<PortfolioChemistryIntel> {
  // 1. Collect all unique molecules (keyed by chemical identity) and unique reactions (by sig)
  const molByKey = new Map<string, { id: string; key: string; name: string; smiles: string }>();
  const keyBySmiles = new Map<string, string>();
  const registerMol = (smiles: string, name: string) => {
    const clean = smiles.trim();
    let key = keyBySmiles.get(clean);
    if (!key) {
      try {
        key = moleculeIdentity(clean);
      } catch {
        key = 'raw:' + clean;
      }
      keyBySmiles.set(clean, key);
    }
    if (!molByKey.has(key)) {
      molByKey.set(key, { id: `pm_${molByKey.size + 1}`, key, name: name || clean, smiles: clean });
    }
    return molByKey.get(key)!;
  };

  for (const s of atlas.substances) {
    molByKey.set(s.key, { id: `pm_${molByKey.size + 1}`, key: s.key, name: s.name, smiles: s.smiles });
    keyBySmiles.set(s.smiles.trim(), s.key);
  }
  for (const g of atlas.groups) {
    registerMol(g.target.smiles, g.target.name);
  }

  const uniqueRxns = new Map<
    string,
    { id: string; sig: string; name: string; inputIds: string[]; outputId: string; inputs: string[]; output: string }
  >();

  for (const group of atlas.groups) {
    for (const opt of group.options) {
      const steps = extractRouteSteps(group.target, opt.route);
      for (const s of steps) {
        if (uniqueRxns.has(s.sig)) continue;
        const inIds = s.inputs.map((smi) => registerMol(smi, smi).id);
        const outId = registerMol(s.output, s.output).id;
        uniqueRxns.set(s.sig, {
          id: `pr_${uniqueRxns.size + 1}`,
          sig: s.sig,
          name: s.name,
          inputIds: inIds,
          outputId: outId,
          inputs: s.inputs,
          output: s.output,
        });
      }
    }
  }

  const molList = [...molByKey.values()];
  const rxnList = [...uniqueRxns.values()];
  const idToMolKey = new Map(molList.map((m) => [m.id, m.key]));
  const idToRxnSig = new Map(rxnList.map((r) => [r.id, r.sig]));

  // 2. Run RDKit precheck (stock + mechanism risks) AND USPTO 537k evidence in parallel
  const precheckPromise = (async (): Promise<PrecheckResult | null> => {
    try {
      const res = await fetch('/__synapse/workbench/precheck', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({
          molecules: molList.map((m) => ({ id: m.id, name: m.name, smiles: m.smiles })),
          reactions: rxnList.map((r) => ({
            id: r.id,
            name: r.name,
            inputIds: r.inputIds,
            outputId: r.outputId,
            status: 'valid',
            conditions: {},
          })),
          blacklist: [],
        }),
      });
      if (!res.ok) return null;
      return (await res.json()) as PrecheckResult;
    } catch (err) {
      if (signal?.aborted) throw err;
      return null;
    }
  })();

  const evidencePromise = (async (): Promise<{ map: Map<string, StepEvidence>; ok: boolean }> => {
    const map = new Map<string, StepEvidence>();
    const missing: typeof rxnList = [];
    for (const r of rxnList) {
      const cached = patentSigCache.get(r.sig);
      if (cached) map.set(r.sig, cached);
      else if (r.inputs.every((s) => !/[\s>]/.test(s)) && !/[\s>]/.test(r.output)) {
        missing.push(r);
      }
    }
    let anyLive = map.size > 0;
    for (let offset = 0; offset < missing.length; offset += 12) {
      const chunk = missing.slice(offset, offset + 12);
      try {
        const res = await fetch('/__synapse/evidence', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal,
          body: JSON.stringify({
            resultId: 'portfolio-intel',
            routeId: `batch-${offset}`,
            steps: chunk.map((c) => ({
              reactionId: c.id,
              inputs: c.inputs,
              output: c.output,
            })),
          }),
        });
        if (!res.ok) continue;
        const payload = (await res.json()) as { steps?: StepEvidence[] };
        if (!Array.isArray(payload?.steps)) continue;
        anyLive = true;
        for (const step of payload.steps) {
          const sig = idToRxnSig.get(step.reactionId);
          if (sig) {
            patentSigCache.set(sig, step);
            map.set(sig, step);
          }
        }
      } catch (err) {
        if (signal?.aborted) throw err;
      }
    }
    return { map, ok: anyLive };
  })();

  const [precheckRes, evidenceRes] = await Promise.all([precheckPromise, evidencePromise]);

  const stockVerifiedKeys = new Set<string>();
  const mechBySig = new Map<string, PrecheckMechanismRisk[]>();
  let stockCatalogSize = 0;

  if (precheckRes && precheckRes.engine === 'rdkit') {
    stockCatalogSize = precheckRes.stockCatalogSize ?? 0;
    for (const mid of precheckRes.stockMoleculeIds ?? []) {
      const k = idToMolKey.get(mid);
      if (k) stockVerifiedKeys.add(k);
    }
    for (const mr of precheckRes.mechanismRisks ?? []) {
      const sig = idToRxnSig.get(mr.reactionId);
      if (!sig) continue;
      const arr = mechBySig.get(sig) ?? [];
      arr.push(mr);
      mechBySig.set(sig, arr);
    }
  }

  const engine: PortfolioChemistryIntel['engine'] =
    precheckRes?.engine === 'rdkit'
      ? evidenceRes.ok
        ? 'rdkit+uspto'
        : 'rdkit'
      : 'client-fallback';

  return assembleIntel(atlas, {
    engine,
    stockCatalogSize,
    stockVerifiedKeys,
    mechBySig,
    evidenceBySig: evidenceRes.map,
    ready: true,
  });
}
