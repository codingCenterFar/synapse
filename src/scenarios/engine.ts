import { moleculeIdentity } from '../lib/chemistry';
import type { SynthesisRoute } from '../types';

export type Origin = 'examples' | 'demo' | 'api';
export interface Target {
  id: string;
  origin: Origin;
  resultId: string;
  name: string;
  smiles: string;
  routes: SynthesisRoute[];
  adopted?: string | null;
  at?: string;
}
export interface Substance {
  key: string;
  smiles: string;
  name: string;
  aliases: string[];
  uses: number;
  starts: number;
  targets: number;
  essential: number;
}
export interface Candidate {
  target: string;
  route: SynthesisRoute;
  starting: Set<string>;
  intermediates: Set<string>;
  uses: Set<string>;
}
export interface Group {
  target: Target;
  options: Candidate[];
}
export interface Atlas {
  groups: Group[];
  substances: Substance[];
  total: number;
  maxSteps: number;
}

/**
 * - `buy`: cannot purchase as starting material (still allowed as intermediate)
 * - `exclude`: banned throughout the route (both starting material and intermediate)
 * - `stock`: already in lab/warehouse inventory (positive preference bonus, never excludes)
 */
export type Mode = 'buy' | 'exclude' | 'stock';

export type Objective = 'steps' | 'variety' | 'consolidate' | 'independent' | 'cmc' | 'supply';

export interface ProcessFilterFlags {
  /** Exclude routes containing RDKit intrinsic scale-up hard bottlenecks (CO gas, runaway nitration, >400°C dehydrogenation) */
  excludeHardBottlenecks?: boolean;
  /** Exclude routes containing starting precursors that miss the PaRoutes v2 commercial stock catalog */
  requireReferenceStock?: boolean;
  /** Exclude routes where any step has zero USPTO 537k patent neighbor support */
  requirePatentPrecedent?: boolean;
}

export interface Rules {
  limit: number | null;
  conditions: { key: string; mode: Mode }[];
  pins: { target: string; route: string }[];
  objective: Objective;
  processFilters?: ProcessFilterFlags;
}

export interface RouteChemistryProfile {
  routeKey: string;
  hardBottlenecks: number;
  warnings: number;
  riskTags: string[];
  riskDetails: string[];
  stockHits: number;
  stockTotal: number;
  unverifiedStartingKeys: string[];
  patentStepsCovered: number;
  totalSteps: number;
  patentCoverage: number; // 0..100
  avgPatentSimilarity: number; // 0..1
  exactPatentSteps: number;
  topPatentIds: string[];
}

export interface PortfolioChemistryIntel {
  ready: boolean;
  engine: 'rdkit+uspto' | 'rdkit' | 'client-fallback';
  stockCatalogSize: number;
  /** Substance identity keys verified in PaRoutes v2 (20,342) commercial building-block catalog */
  stockVerifiedKeys: Set<string>;
  /** Keyed by `${targetId}::${routeId}` */
  routeProfiles: Record<string, RouteChemistryProfile>;
}

export const objectives: Record<Objective, string> = {
  steps: '总步数少',
  variety: '原料种类少',
  consolidate: '集约共用',
  independent: '分散依赖',
  cmc: '工艺稳健',
  supply: '可得性高',
};
export const scopes: Record<Mode, string> = {
  buy: '不能外购',
  exclude: '全程排除',
  stock: '已备货优先',
};
export const blankRules = (): Rules => ({ limit: null, conditions: [], pins: [], objective: 'steps' });
export const MAX_TARGETS = 4;

export function routeProfileKey(targetId: string, routeId: string): string {
  return `${targetId}::${routeId}`;
}

export function activeProcessFilterCount(filters?: ProcessFilterFlags): number {
  if (!filters) return 0;
  return (
    Number(Boolean(filters.excludeHardBottlenecks)) +
    Number(Boolean(filters.requireReferenceStock)) +
    Number(Boolean(filters.requirePatentPrecedent))
  );
}

// Count a structure at most once per candidate. Preserve both roles in a DAG
// where two distinct occurrences have different upstream relationships.
export function buildAtlas(
  targets: Target[],
  ids = new Map<string, string>(),
  options: { allowMixedOrigins?: boolean } = {},
): Atlas {
  if (!targets.length || targets.length > MAX_TARGETS) throw new Error('请选择 1 至 4 个目标。');
  const identity = (smiles: string) => {
    const id = ids.get(smiles) ?? moleculeIdentity(smiles);
    ids.set(smiles, id);
    return id;
  };
  if (!options.allowMixedOrigins && new Set(targets.map((t) => t.origin)).size !== 1) {
    throw new Error('请使用同一类数据来源。');
  }
  if (
    new Set(targets.map((t) => t.id)).size !== targets.length ||
    new Set(targets.map((t) => identity(t.smiles))).size !== targets.length
  )
    throw new Error('同一个目标只能选取一个批次。');
  const index = new Map<string, Substance>();
  let total = 0,
    maxSteps = 0;
  const groups = targets.map((target) => {
    const count = new Map<string, number>();
    const optionsList = target.routes.map((route) => {
      const starting = new Set<string>(),
        intermediates = new Set<string>(),
        uses = new Set<string>();
      total++;
      maxSteps = Math.max(maxSteps, route.steps);
      for (const node of route.nodes) {
        const key = identity(node.smiles);
        if (node.kind === 'target') {
          if (key !== identity(target.smiles)) throw new Error('路线与选择的目标不一致。');
          continue;
        }
        let sub = index.get(key);
        if (!sub) {
          sub = {
            key,
            smiles: node.smiles,
            name: node.name,
            aliases: [],
            uses: 0,
            starts: 0,
            targets: 0,
            essential: 0,
          };
          index.set(key, sub);
        }
        if (sub.name !== node.name && !sub.aliases.includes(node.name)) sub.aliases.push(node.name);
        uses.add(key);
        (node.kind === 'starting' ? starting : intermediates).add(key);
      }
      for (const id of uses) {
        const s = index.get(id)!;
        s.uses++;
        if (starting.has(id)) s.starts++;
        count.set(id, (count.get(id) ?? 0) + 1);
      }
      return { target: target.id, route, starting, intermediates, uses };
    });
    for (const [key, n] of count) {
      const s = index.get(key)!;
      s.targets++;
      if (n === optionsList.length) s.essential++;
    }
    return { target, options: optionsList };
  });
  const substances = [...index.values()].sort(
    (a, b) => b.targets - a.targets || b.uses - a.uses || b.essential - a.essential,
  );
  return { groups, substances, total, maxSteps };
}

export function condition(rules: Rules, key: string, mode: Mode | null): Rules {
  const kept = rules.conditions.filter((rule) => rule.key !== key);
  return { ...rules, conditions: mode ? [...kept, { key, mode }] : kept };
}
export function pin(rules: Rules, target: string, route: string | null): Rules {
  const kept = rules.pins.filter((p) => p.target !== target);
  return { ...rules, pins: route ? [...kept, { target, route }] : kept };
}
export function setProcessFilter(
  rules: Rules,
  flag: keyof ProcessFilterFlags,
  enabled: boolean,
): Rules {
  const next: ProcessFilterFlags = { ...(rules.processFilters ?? {}), [flag]: enabled };
  if (!next.excludeHardBottlenecks) delete next.excludeHardBottlenecks;
  if (!next.requireReferenceStock) delete next.requireReferenceStock;
  if (!next.requirePatentPrecedent) delete next.requirePatentPrecedent;
  if (Object.keys(next).length === 0) {
    const { processFilters: _drop, ...rest } = rules;
    return rest;
  }
  return { ...rules, processFilters: next };
}

export interface Conflict {
  text: string;
  action: string;
  apply: (rules: Rules) => Rules;
}
export interface Verdict {
  candidate: Candidate;
  conflicts: Conflict[];
}
export interface Evaluated extends Group {
  verdicts: Verdict[];
  passing: Candidate[];
}
export function filterGroups(
  atlas: Atlas,
  rules: Rules,
  intel?: PortfolioChemistryIntel | null,
): Evaluated[] {
  const names = new Map(atlas.substances.map((s) => [s.key, s.name]));
  const pf = rules.processFilters;
  return atlas.groups.map((group) => {
    const lock = rules.pins.find((p) => p.target === group.target.id);
    const verdicts = group.options.map((candidate) => {
      const { route, starting, uses } = candidate;
      const conflicts: Conflict[] = [];
      if (lock && lock.route !== route.id)
        conflicts.push({
          text: '已锁定其他候选',
          action: '解除本目标锁定',
          apply: (r) => pin(r, group.target.id, null),
        });
      if (rules.limit !== null && route.steps > rules.limit)
        conflicts.push({
          text: '超过 ' + rules.limit + ' 步',
          action: '上限改为 ' + route.steps + ' 步',
          apply: (r) => ({ ...r, limit: route.steps }),
        });
      for (const { key, mode } of rules.conditions) {
        if (mode === 'stock') continue; // positive preference, never excludes
        const need = starting.has(key);
        if (!uses.has(key) || (!need && mode === 'buy')) continue;
        const name = names.get(key);
        conflicts.push({
          text: name + (need ? '是起始原料' : '是中间体'),
          action: need ? '解除「' + name + '」限制' : '「' + name + '」改为不能外购',
          apply: (r) => condition(r, key, need ? null : 'buy'),
        });
      }

      if (pf && intel) {
        const prof = intel.routeProfiles[routeProfileKey(group.target.id, route.id)];
        if (prof) {
          if (pf.excludeHardBottlenecks && prof.hardBottlenecks > 0) {
            const tag = prof.riskTags[0] ? `（${prof.riskTags[0]}）` : '';
            conflicts.push({
              text: `含 ${prof.hardBottlenecks} 项放大硬瓶颈${tag}`,
              action: '取消「排除放大硬瓶颈」限制',
              apply: (r) => setProcessFilter(r, 'excludeHardBottlenecks', false),
            });
          }
          if (
            pf.requireReferenceStock &&
            intel.stockCatalogSize > 0 &&
            prof.unverifiedStartingKeys.length > 0
          ) {
            const missNames = prof.unverifiedStartingKeys
              .map((k) => names.get(k) ?? '未知前体')
              .slice(0, 2)
              .join('、');
            conflicts.push({
              text: `起点未命中 PaRoutes 标准库（${missNames}）`,
              action: '取消「仅限 PaRoutes 标准库」限制',
              apply: (r) => setProcessFilter(r, 'requireReferenceStock', false),
            });
          }
          if (
            pf.requirePatentPrecedent &&
            intel.engine === 'rdkit+uspto' &&
            prof.totalSteps > 0 &&
            prof.patentStepsCovered < prof.totalSteps
          ) {
            conflicts.push({
              text: `USPTO 专利先例覆盖不足（${prof.patentStepsCovered}/${prof.totalSteps} 步）`,
              action: '取消「需 USPTO 专利支撑」限制',
              apply: (r) => setProcessFilter(r, 'requirePatentPrecedent', false),
            });
          }
        }
      }

      return { candidate, conflicts };
    });
    return { ...group, verdicts, passing: verdicts.filter((v) => !v.conflicts.length).map((v) => v.candidate) };
  });
}

export interface Plan {
  routes: Candidate[];
  steps: number;
  distinct: number;
  sharedPairs: number;
  availability: number;
  stockedHits: number;
  hardBottlenecks: number;
  warnings: number;
  unverifiedStarters: number;
  stockCoverage: number;
  patentCoverage: number;
}

export function summarize(
  routes: Candidate[],
  stockedKeys?: Set<string>,
  intel?: PortfolioChemistryIntel | null,
): Plan {
  const inventory = new Map<string, number>();
  let steps = 0,
    sharedPairs = 0,
    availability = 0,
    stockedHits = 0,
    hardBottlenecks = 0,
    warnings = 0,
    patentSteps = 0,
    totalProfileSteps = 0;

  for (const c of routes) {
    steps += c.route.steps;
    availability += c.route.availability;
    for (const key of c.starting) {
      const n = inventory.get(key) ?? 0;
      sharedPairs += n; // count unordered pairs of targets using the same starting structure
      inventory.set(key, n + 1);
      if (stockedKeys?.has(key)) stockedHits++;
    }
    const prof = intel?.routeProfiles[routeProfileKey(c.target, c.route.id)];
    if (prof) {
      hardBottlenecks += prof.hardBottlenecks;
      warnings += prof.warnings;
      patentSteps += prof.patentStepsCovered;
      totalProfileSteps += prof.totalSteps;
    }
  }

  let unverifiedStarters = 0;
  let stockCoverage = routes.length ? availability / routes.length : 0;
  if (intel && intel.stockCatalogSize > 0 && inventory.size > 0) {
    let verified = 0;
    for (const key of inventory.keys()) {
      if (intel.stockVerifiedKeys.has(key)) verified++;
      else unverifiedStarters++;
    }
    stockCoverage = Math.round((verified / inventory.size) * 1000) / 10;
  }

  const patentCoverage =
    totalProfileSteps > 0 ? Math.round((patentSteps / totalProfileSteps) * 1000) / 10 : 0;

  return {
    routes,
    steps,
    distinct: inventory.size,
    sharedPairs,
    availability: routes.length ? availability / routes.length : 0,
    stockedHits,
    hardBottlenecks,
    warnings,
    unverifiedStarters,
    stockCoverage,
    patentCoverage,
  };
}

function ranking(a: Plan, b: Plan, objective: Objective) {
  const step = a.steps - b.steps,
    diversity = a.distinct - b.distinct,
    risk = a.sharedPairs - b.sharedPairs,
    consolidate = b.sharedPairs - a.sharedPairs,
    stocked = b.stockedHits - a.stockedHits,
    bottleneck = a.hardBottlenecks - b.hardBottlenecks,
    unverified = a.unverifiedStarters - b.unverifiedStarters,
    patent = b.patentCoverage - a.patentCoverage,
    warn = a.warnings - b.warnings,
    supply = b.availability - a.availability;

  if (objective === 'independent') return risk || stocked || step || diversity || supply;
  if (objective === 'consolidate') return consolidate || stocked || diversity || step || supply;
  if (objective === 'variety') return diversity || stocked || step || risk || supply;
  if (objective === 'cmc') return bottleneck || unverified || warn || patent || step || diversity;
  if (objective === 'supply') return supply || unverified || stocked || step || risk || diversity;
  return step || stocked || risk || diversity || supply;
}

export interface Result {
  groups: Evaluated[];
  remaining: number;
  covered: number;
  combinations: number;
  tested: number;
  exact: boolean;
  plan: Plan | null;
  choices: Record<Objective, Plan> | null;
}

// Exhaust small portfolios exactly. For larger results use deterministic coordinate
// descent from two seeds; never present a sampled plan as an optimal solution.
export function solve(
  atlas: Atlas,
  rules: Rules,
  intel?: PortfolioChemistryIntel | null,
): Result {
  const groups = filterGroups(atlas, rules, intel);
  const remaining = groups.reduce((n, g) => n + g.passing.length, 0);
  const covered = groups.filter((g) => g.passing.length).length;
  const combinations = groups.reduce((n, g) => n * g.passing.length, 1);
  const basic = { groups, remaining, covered, combinations };
  if (!combinations) return { ...basic, tested: 0, plan: null, choices: null, exact: true };

  const stockedKeys = new Set(
    rules.conditions.filter((c) => c.mode === 'stock').map((c) => c.key),
  );
  const pools = groups.map((g) => g.passing);
  const objectivesList = Object.keys(objectives) as Objective[];
  const choices = {} as Record<Objective, Plan>;
  let tested = 0;
  const visit = (set: Candidate[]) => {
    tested++;
    const plan = summarize(set, stockedKeys, intel);
    for (const key of objectivesList)
      if (!choices[key] || ranking(plan, choices[key], key) < 0) choices[key] = plan;
    return plan;
  };
  const perSet = pools.reduce((sum, p) => sum + Math.max(...p.map((c) => c.starting.size)), 0);
  const exact = combinations <= 60000 && combinations * Math.max(1, perSet) <= 1000000;
  if (exact) {
    const walk = (prefix: Candidate[]) => {
      if (prefix.length === pools.length) {
        visit(prefix);
        return;
      }
      for (const option of pools[prefix.length]) walk([...prefix, option]);
    };
    walk([]);
  } else {
    for (const criterion of ['steps', 'cmc', 'supply'] as const) {
      const seed = pools.map(
        (pool) =>
          [...pool].sort((a, b) =>
            ranking(summarize([a], stockedKeys, intel), summarize([b], stockedKeys, intel), criterion),
          )[0],
      );
      visit(seed);
      for (const key of objectivesList) {
        let best = choices[key];
        for (let round = 0; round < 2; round++)
          for (let i = 0; i < pools.length; i++) {
            for (const option of pools[i]) {
              const trial = best.routes.slice();
              trial[i] = option;
              const plan = visit(trial);
              if (ranking(plan, best, key) < 0) best = plan;
            }
          }
      }
    }
  }
  return { ...basic, exact, tested, choices, plan: choices[rules.objective] };
}

// Re-evaluate a hypothetical restriction independently for every precursor
// over the still eligible routes. Counting is linear in the indexed occurrences.
export function scanImpact(atlas: Atlas, groups: Evaluated[], mode: Mode) {
  const index = new Map(atlas.substances.map((s) => [s.key, { substance: s, lostRoutes: 0, lostTargets: 0 }]));
  if (mode === 'stock') {
    return [...index.values()];
  }
  for (const { passing } of groups) {
    const hit = new Map<string, number>();
    for (const option of passing)
      for (const key of mode === 'buy' ? option.starting : option.uses) hit.set(key, (hit.get(key) ?? 0) + 1);
    for (const [key, n] of hit) {
      const item = index.get(key)!;
      item.lostRoutes += n;
      if (n === passing.length) item.lostTargets++;
    }
  }
  return [...index.values()].sort((a, b) => b.lostTargets - a.lostTargets || b.lostRoutes - a.lostRoutes);
}

export function relief(group: Evaluated, rules: Rules) {
  if (group.passing.length || !group.verdicts.length) return null;
  // Prefer fewer rule edits, and prefer keeping a sourcing constraint to dropping it.
  const weight = (v: Verdict) =>
    rules.conditions.filter((c) => c.mode === 'exclude' && v.candidate.starting.has(c.key)).length;
  const best = [...group.verdicts].sort(
    (a, b) =>
      a.conflicts.length - b.conflicts.length ||
      weight(a) - weight(b) ||
      a.candidate.route.steps - b.candidate.route.steps,
  )[0];
  return {
    candidate: best.candidate,
    actions: best.conflicts.map((c) => c.action),
    next: best.conflicts.reduce((r, c) => c.apply(r), rules),
  };
}
