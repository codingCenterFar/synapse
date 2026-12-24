import {
  condition,
  scopes,
  solve,
  type Atlas,
  type Mode,
  type Plan,
  type PortfolioChemistryIntel,
  type Result,
  type Rules,
  type Substance,
} from './engine';

export type QuestionPriority = 'critical' | 'high' | 'low';

export interface RouteShift {
  targetId: string;
  targetName: string;
  beforeRouteId: string;
  beforeRouteName: string;
  afterRouteId: string | null;
  afterRouteName: string | null;
}

export interface CheckQuestion {
  id: string;
  substance: Substance;
  mode: Mode;
  question: string;
  priority: QuestionPriority;
  lostTargets: number;
  lostTargetNames: string[];
  lostRoutes: number;
  combinationsBefore: number;
  combinationsAfter: number;
  planChanged: boolean;
  changedRoutes: RouteShift[];
  stepsBefore: number | null;
  stepsAfter: number | null;
  stepDelta: number | null;
  nextRules: Rules;
  baselinePlan: Plan | null;
  altPlan: Plan | null;
  /** null = stock catalog unavailable; true/false = PaRoutes v2 commercial stock verification */
  stockVerified?: boolean | null;
}

export interface CheckQuestionsReport {
  questions: CheckQuestion[];
  evaluated: number;
  truncated: boolean;
}

export interface DoubleDisruption {
  id: string;
  a: Substance;
  b: Substance;
  mode: Mode;
  newlyBlockedTargets: { id: string; name: string }[];
  breaksPortfolio: boolean;
  singleA: { lostRoutes: number; lostTargets: number };
  singleB: { lostRoutes: number; lostTargets: number };
  combinedLostRoutes: number;
  combinedLostTargets: number;
  nextRules: Rules;
}

export interface DoubleDisruptionReport {
  pairs: DoubleDisruption[];
  evaluatedPairs: number;
  candidateSubstances: number;
  truncated: boolean;
}

function diffPlans(atlas: Atlas, before: Plan | null, after: Plan | null): RouteShift[] {
  if (!before) return [];
  const shifts: RouteShift[] = [];
  for (let i = 0; i < atlas.groups.length; i++) {
    const target = atlas.groups[i].target;
    const prev = before.routes[i];
    const next = after?.routes[i];
    if (!prev) continue;
    if (!next || prev.route.id !== next.route.id) {
      shifts.push({
        targetId: target.id,
        targetName: target.name,
        beforeRouteId: prev.route.id,
        beforeRouteName: prev.route.name,
        afterRouteId: next?.route.id ?? null,
        afterRouteName: next?.route.name ?? null,
      });
    }
  }
  return shifts;
}

function priorityRank(p: QuestionPriority): number {
  return p === 'critical' ? 3 : p === 'high' ? 2 : 1;
}

/**
 * Evaluate each remaining unrestricted precursor assumption ("still available" vs
 * "restricted") and rank questions by whether the answer actually changes the
 * portfolio choice or breaks target coverage.
 */
export function rankCheckQuestions(
  atlas: Atlas,
  rules: Rules,
  baseline: Result = solve(atlas, rules),
  {
    maxSubstances = 24,
    intel,
  }: { maxSubstances?: number; intel?: PortfolioChemistryIntel | null } = {},
): CheckQuestionsReport {
  const existing = new Map(rules.conditions.map((c) => [c.key, c.mode]));
  const activeCounts = new Map<string, { buy: number; exclude: number }>();

  for (const group of baseline.groups) {
    for (const opt of group.passing) {
      for (const k of opt.starting) {
        const cur = activeCounts.get(k) ?? { buy: 0, exclude: 0 };
        cur.buy++;
        activeCounts.set(k, cur);
      }
      for (const k of opt.uses) {
        const cur = activeCounts.get(k) ?? { buy: 0, exclude: 0 };
        cur.exclude++;
        activeCounts.set(k, cur);
      }
    }
  }

  const rankedSubstances = atlas.substances
    .filter((s) => (activeCounts.get(s.key)?.exclude ?? 0) > 0)
    .sort((a, b) => {
      const ca = activeCounts.get(a.key)!;
      const cb = activeCounts.get(b.key)!;
      return cb.exclude - ca.exclude || cb.buy - ca.buy || b.targets - a.targets;
    });

  const pool = rankedSubstances.slice(0, maxSubstances);
  const truncated = rankedSubstances.length > pool.length;
  const questions: CheckQuestion[] = [];
  let evaluated = 0;

  for (const substance of pool) {
    const counts = activeCounts.get(substance.key)!;
    const currentMode = existing.get(substance.key);
    const modesToTest: Mode[] = [];
    if ((!currentMode || currentMode === 'stock') && counts.buy > 0) modesToTest.push('buy');
    if (currentMode !== 'exclude' && counts.exclude > 0) {
      // Only test 'exclude' separately if it actually touches routes beyond 'buy'
      // (i.e. appears as intermediate or 'buy' is already set).
      if (currentMode === 'buy' || counts.exclude > counts.buy || counts.buy === 0) {
        modesToTest.push('exclude');
      }
    }

    for (const mode of modesToTest) {
      evaluated++;
      const nextRules = condition(rules, substance.key, mode);
      const alt = solve(atlas, nextRules, intel);
      const lostRoutes = baseline.remaining - alt.remaining;
      if (lostRoutes <= 0) continue;

      const lostTargetNames: string[] = [];
      for (let i = 0; i < baseline.groups.length; i++) {
        if (baseline.groups[i].passing.length > 0 && alt.groups[i].passing.length === 0) {
          lostTargetNames.push(baseline.groups[i].target.name);
        }
      }
      const lostTargets = lostTargetNames.length;
      const changedRoutes = diffPlans(atlas, baseline.plan, alt.plan);
      const planChanged =
        (baseline.plan !== null && alt.plan === null) ||
        changedRoutes.length > 0;
      const stepsBefore = baseline.plan?.steps ?? null;
      const stepsAfter = alt.plan?.steps ?? null;
      const stepDelta = stepsBefore !== null && stepsAfter !== null ? stepsAfter - stepsBefore : null;

      const priority: QuestionPriority =
        lostTargets > 0 || (baseline.combinations > 0 && alt.combinations === 0)
          ? 'critical'
          : planChanged
            ? 'high'
            : 'low';

      const stockVerified =
        intel && intel.stockCatalogSize > 0
          ? intel.stockVerifiedKeys.has(substance.key)
          : null;

      const question =
        mode === 'buy'
          ? stockVerified === false
            ? `「${substance.name}」（未命中 PaRoutes 库）能否真实外购？`
            : `「${substance.name}」能否直接外购？`
          : `「${substance.name}」是否允许作为路线前体或中间体？`;

      questions.push({
        id: `${substance.key}:${mode}`,
        substance,
        mode,
        question,
        priority,
        lostTargets,
        lostTargetNames,
        lostRoutes,
        combinationsBefore: baseline.combinations,
        combinationsAfter: alt.combinations,
        planChanged,
        changedRoutes,
        stepsBefore,
        stepsAfter,
        stepDelta,
        nextRules,
        baselinePlan: baseline.plan,
        altPlan: alt.plan,
        stockVerified,
      });
    }
  }

  questions.sort(
    (a, b) =>
      priorityRank(b.priority) - priorityRank(a.priority) ||
      b.lostTargets - a.lostTargets ||
      Number(b.stockVerified === false && b.mode === 'buy') -
        Number(a.stockVerified === false && a.mode === 'buy') ||
      Number(b.planChanged) - Number(a.planChanged) ||
      b.changedRoutes.length - a.changedRoutes.length ||
      (b.stepDelta ?? Number.MAX_SAFE_INTEGER) - (a.stepDelta ?? Number.MAX_SAFE_INTEGER) ||
      b.lostRoutes - a.lostRoutes ||
      Number(a.mode === 'exclude') - Number(b.mode === 'exclude'),
  );

  return { questions, evaluated, truncated };
}

/**
 * Scan unordered pairs of precursors to uncover coupled double-disruptions:
 * pairs where restricting either precursor alone still leaves alternatives for a
 * target, but restricting both simultaneously eliminates every passing route for
 * at least one target. Redundant pairs (where a single precursor already causes
 * the same target loss) are strictly excluded.
 */
export function scanDoubleDisruptions(
  atlas: Atlas,
  rules: Rules,
  mode: Mode,
  baseline: Result = solve(atlas, rules),
  { maxSubstances = 32, maxPairs = 496 }: { maxSubstances?: number; maxPairs?: number } = {},
): DoubleDisruptionReport {
  const activeGroups = baseline.groups.filter((g) => g.passing.length > 0);
  if (!activeGroups.length) {
    return { pairs: [], evaluatedPairs: 0, candidateSubstances: 0, truncated: false };
  }

  // Index per-substance active route hit bitmasks / sets over currently passing groups.
  const substanceHits = new Map<
    string,
    {
      substance: Substance;
      lostRoutes: number;
      blockedGroups: Set<number>;
      groupHits: Map<number, Set<number>>;
    }
  >();

  for (const s of atlas.substances) {
    substanceHits.set(s.key, {
      substance: s,
      lostRoutes: 0,
      blockedGroups: new Set(),
      groupHits: new Map(),
    });
  }

  for (let gi = 0; gi < activeGroups.length; gi++) {
    const passing = activeGroups[gi].passing;
    for (let oi = 0; oi < passing.length; oi++) {
      const opt = passing[oi];
      const keys = mode === 'buy' ? opt.starting : opt.uses;
      for (const key of keys) {
        const entry = substanceHits.get(key);
        if (!entry) continue;
        let set = entry.groupHits.get(gi);
        if (!set) {
          set = new Set();
          entry.groupHits.set(gi, set);
        }
        set.add(oi);
      }
    }
  }

  for (const entry of substanceHits.values()) {
    for (const [gi, set] of entry.groupHits) {
      entry.lostRoutes += set.size;
      if (set.size === activeGroups[gi].passing.length) {
        entry.blockedGroups.add(gi);
      }
    }
  }

  // Only substances touching at least 1 passing route can contribute to a double disruption.
  // Substances that already touch every passing route of every group they appear in can
  // still combine on OTHER targets where they only block part of the routes, so keep all
  // substances that have at least one partially affected target.
  const eligible = [...substanceHits.values()]
    .filter((entry) => {
      for (const [gi, set] of entry.groupHits) {
        if (set.size > 0 && set.size < activeGroups[gi].passing.length) return true;
      }
      return false;
    })
    .sort((a, b) => b.lostRoutes - a.lostRoutes || b.groupHits.size - a.groupHits.size);

  const bounded = eligible.slice(0, maxSubstances);
  let truncated = eligible.length > bounded.length;
  let evaluatedPairs = 0;
  const pairs: DoubleDisruption[] = [];
  const hadPortfolio = baseline.combinations > 0;

  outer: for (let i = 0; i < bounded.length; i++) {
    const first = bounded[i];
    for (let j = i + 1; j < bounded.length; j++) {
      if (evaluatedPairs >= maxPairs) {
        truncated = true;
        break outer;
      }
      evaluatedPairs++;
      const second = bounded[j];

      const newlyBlockedTargets: { id: string; name: string }[] = [];
      let combinedLostRoutes = 0;
      let combinedLostTargets = 0;

      for (let gi = 0; gi < activeGroups.length; gi++) {
        const totalPassing = activeGroups[gi].passing.length;
        const hitsA = first.groupHits.get(gi);
        const hitsB = second.groupHits.get(gi);
        if (!hitsA && !hitsB) continue;

        let unionSize = 0;
        if (!hitsA) {
          unionSize = hitsB!.size;
        } else if (!hitsB) {
          unionSize = hitsA.size;
        } else {
          unionSize = hitsA.size;
          for (const oi of hitsB) {
            if (!hitsA.has(oi)) unionSize++;
          }
        }
        combinedLostRoutes += unionSize;
        if (unionSize === totalPassing) {
          combinedLostTargets++;
          if (!first.blockedGroups.has(gi) && !second.blockedGroups.has(gi)) {
            newlyBlockedTargets.push({
              id: activeGroups[gi].target.id,
              name: activeGroups[gi].target.name,
            });
          }
        }
      }

      // Strictly exclude redundant pairs that add zero newly blocked targets.
      if (!newlyBlockedTargets.length) continue;

      const breaksPortfolio =
        hadPortfolio && first.blockedGroups.size === 0 && second.blockedGroups.size === 0;
      const nextRules = condition(condition(rules, first.substance.key, mode), second.substance.key, mode);

      pairs.push({
        id: `${first.substance.key}+${second.substance.key}:${mode}`,
        a: first.substance,
        b: second.substance,
        mode,
        newlyBlockedTargets,
        breaksPortfolio,
        singleA: { lostRoutes: first.lostRoutes, lostTargets: first.blockedGroups.size },
        singleB: { lostRoutes: second.lostRoutes, lostTargets: second.blockedGroups.size },
        combinedLostRoutes,
        combinedLostTargets,
        nextRules,
      });
    }
  }

  pairs.sort(
    (x, y) =>
      Number(y.breaksPortfolio) - Number(x.breaksPortfolio) ||
      y.newlyBlockedTargets.length - x.newlyBlockedTargets.length ||
      y.combinedLostTargets - x.combinedLostTargets ||
      y.combinedLostRoutes - x.combinedLostRoutes,
  );

  return {
    pairs,
    evaluatedPairs,
    candidateSubstances: eligible.length,
    truncated,
  };
}

export function formatSensitivitySummary(
  atlas: Atlas,
  rules: Rules,
  result: Result,
  escapeText: (value: string) => string = (value) => value,
): string[] {
  const lines: string[] = [];
  const checkReport = rankCheckQuestions(atlas, rules, result);
  const topQuestions = checkReport.questions.filter((q) => q.priority !== 'low').slice(0, 5);
  if (topQuestions.length) {
    lines.push('', '## 待查证优先级', '');
    for (const q of topQuestions) {
      const tag = q.priority === 'critical' ? '必查' : '改选';
      const impact =
        q.lostTargets > 0
          ? `将令 ${q.lostTargetNames.map(escapeText).join('、')} 失去全部候选（组合 ${q.combinationsBefore} → ${q.combinationsAfter}）`
          : `将改变 ${q.changedRoutes.length} 个目标的组合路线（步数 ${q.stepsBefore ?? '—'} → ${q.stepsAfter ?? '—'}，组合 ${q.combinationsBefore} → ${q.combinationsAfter}）`;
      lines.push(`- [${tag}] ${escapeText(q.question)} 若${scopes[q.mode]}，${impact}。`);
    }
  }
  const doubleBuy = scanDoubleDisruptions(atlas, rules, 'buy', result);
  const doubleExclude = scanDoubleDisruptions(atlas, rules, 'exclude', result);
  const topPairs = [...doubleBuy.pairs.slice(0, 3), ...doubleExclude.pairs.slice(0, 3)];
  if (topPairs.length) {
    lines.push('', '## 双重中断风险', '');
    for (const p of topPairs) {
      lines.push(
        `- ${escapeText(p.a.name)} + ${escapeText(p.b.name)}（同时${scopes[p.mode]}）：单受限时各自仍有备选，同时受限将令 ${p.newlyBlockedTargets.map((t) => escapeText(t.name)).join('、')} 失去全部候选。`,
      );
    }
  }
  return lines;
}
