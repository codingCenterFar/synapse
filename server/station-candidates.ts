// Server-owned route exploration. A candidate is an independently restorable
// review of a model response, never a synthetic ACCS watch or an execution.
import { services } from './station-access';
import { normalizeSeed, submission } from './station-kernel';
import { planGoal, type Goal } from '../src/assistant/mission/intent';
import { advance, begin, execute } from '../src/assistant/mission/engine';
import { moleculeIdentity } from '../src/lib/chemistry';
import { inferRoutes } from '../src/services/inference';
import { compact } from '../src/parallel/loop-archive';
import { makeEvidence, pathKey } from '../src/parallel/loop-research';
import { directions, type Direction, type LoopSeed } from '../src/parallel/loop-types';
import type { InferenceOptions, InferenceResult, MoleculeExample, SynthesisRoute } from '../src/types';

type Bound = NonNullable<ReturnType<typeof services.getStore>>;
type Strategy = InferenceOptions['strategy'];
type Source = 'local' | 'intranet';
type Exploration = {
  target: MoleculeExample;
  source: Source;
  directions: Direction[];
  exclude: string[];
  limit: number;
  round: number;
  parents?: ReturnType<typeof compact>[];
};
type Candidate = {
  direction: Direction;
  path: string;
  score: number;
  steps: number;
  exact: number;
  title: string;
  plan: ReturnType<typeof compact>;
  seed: LoopSeed;
  shared?: number;
};
type Trial = {
  direction: Direction;
  path: string;
  route: SynthesisRoute;
  options: InferenceOptions;
  result: InferenceResult;
};

export function campaignTarget(smiles: string): MoleculeExample {
  // Parse the entire token, including ring/valence checks from the editor.
  // Never accept a name, an example ID or metadata as a structure.
  const invalid = () => Error('请输入有效的单分子 SMILES。');
  if (typeof smiles !== 'string' || !smiles.trim() || smiles.length > 4096) throw invalid();
  const token = smiles.trim();
  if (!/^[A-Za-z0-9@+#%=()[\]\\/:-]+$/.test(token) || token.includes('((')) throw invalid();
  const goal = planGoal('SMILES ' + token, undefined, true, 'local');
  if (!goal || 'error' in goal || moleculeIdentity(goal.target.smiles) !== moleculeIdentity(token))
    throw invalid();
  return { ...goal.target };
}

const strategy: Record<Direction, Strategy> = {
  Evidence: 'balanced',
  Steps: 'shortest',
  Materials: 'available',
  Alternate: 'balanced',
};
const defaults: Direction[] = ['Evidence', 'Materials', 'Steps'];

// The local inference and evidence adapters each have two worker slots.
// Preserve input order regardless of the order in which requests finish.
async function lanes<T, U>(items: T[], signal: AbortSignal, work: (item: T) => Promise<U>) {
  const out: U[] = [];
  let next = 0;
  async function take() {
    while (next < items.length) {
      signal.throwIfAborted();
      const i = next++;
      out[i] = await work(items[i]);
    }
  }
  await Promise.all([take(), take()]);
  signal.throwIfAborted();
  return out;
}

function preference(a: SynthesisRoute, b: SynthesisRoute, direction: Direction) {
  const full = Number(!!b.model?.solved) - Number(!!a.model?.solved);
  const principal =
    direction === 'Steps'
      ? a.steps - b.steps
      : direction === 'Materials'
        ? b.availability - a.availability
        : 0;
  return full || principal || b.score - a.score || a.steps - b.steps;
}

// Give each requested policy a turn before considering its next best route.
// Different response IDs, ordering, or equivalent SMILES are not new paths.
function uniqueTrials(
  requested: Direction[],
  batches: Map<Strategy, { result: InferenceResult; options: InferenceOptions }>,
  excluded: string[],
) {
  const seen = new Set(excluded);
  const queues = requested.map((direction) => {
    const batch = batches.get(strategy[direction]);
    if (!batch) return [];
    return batch.result.routes
      .slice()
      .sort((a, b) => preference(a, b, direction))
      .map((route) => ({
        direction,
        route,
        ...batch,
      }));
  });
  const trials: Trial[] = [];
  while (queues.some((q) => q.length)) {
    for (const q of queues) {
      while (q.length) {
        const entry = q.shift()!;
        const path = pathKey(entry.route);
        if (!path || seen.has(path)) continue;
        seen.add(path);
        trials.push({ ...entry, path });
        break;
      }
    }
  }
  return trials;
}

async function review(trial: Trial, target: MoleculeExample, source: Source, signal: AbortSignal) {
  const { path, route, direction, result, options } = trial;
  const goal: Goal = {
    text: '自主研究候选评审',
    target,
    routeSource: source,
    real: true,
    scope: 'full',
    preference: direction === 'Steps' ? 'shortest' : direction === 'Materials' ? 'available' : 'score',
  };
  // Reuse this exact validated batch. The common executor checks the
  // selected route, retrieves evidence by reaction ID and audits the DAG.
  let run = begin(goal);
  run.result = result;
  run.stage = 'rank';
  run.agentPick = result.routes.indexOf(route) + 1;
  while (run.status === 'running') {
    signal.throwIfAborted();
    run = advance(await execute(run, signal, options));
    if (run.bundle?.steps.some((s) => !s.patents.length && !s.papers.length)) {
      if (run.bundle.steps.some((s) => s.state === 'unavailable' || s.literature === 'offline'))
        throw Error('无法核对依据。');
      return;
    }
  }
  signal.throwIfAborted();
  if (
    run.status !== 'complete' ||
    !run.audit ||
    run.audit.errors ||
    !run.bundle ||
    run.ranking?.chosen !== route
  )
    return;
  const id = crypto.randomUUID();
  const reference = makeEvidence(id, 'A', run);
  if (!reference || reference.total !== route.steps || reference.covered !== reference.total) return;
  const seed = normalizeSeed({ target: reference, goal, path });
  const plan = compact({ id, run, options, at: Date.now(), target: reference, direction });
  const document = submission(plan, seed);
  if (document.steps.some((s) => !s.sources.length)) return;
  const { score, steps, exact } = reference;
  return {
    direction,
    path,
    score,
    steps,
    exact,
    title: directions[direction] + ' · 候选 ' + reference.candidate + ' · ' + steps + ' 步',
    plan,
    seed,
  };
}

// Compare the internal and starting structures of the selected plans. The
// common target itself would give all alternatives an artificial match.
function intermediateSet(plan: ReturnType<typeof compact>) {
  const route = plan.result?.routes[plan.selected - 1];
  if (!route) throw Error('缺少衍生来源路线。');
  return new Set(route.nodes.filter((n) => n.kind !== 'target').map((n) => moleculeIdentity(n.smiles)));
}
function allocate(viable: Candidate[], parents: ReturnType<typeof compact>[], limit: number) {
  const remaining = viable.slice(),
    picks: Candidate[] = [];
  while (remaining.length && picks.length < limit) {
    const parent = parents[picks.length];
    const old = parent && intermediateSet(parent);
    const options = remaining.map((item) => {
      const nodes = intermediateSet(item.plan);
      const shared = old ? [...nodes].filter((n) => old.has(n)).length : 0;
      const fraction = old ? shared / Math.max(1, old.size + nodes.size - shared) : 0;
      return { item, shared, similarity: item.direction === 'Alternate' ? -fraction : fraction };
    });
    options.sort(
      (a, b) => b.item.exact / b.item.steps - a.item.exact / a.item.steps || b.similarity - a.similarity,
    );
    const pick = options[0];
    if (old) pick.item.shared = pick.shared;
    picks.push(pick.item);
    remaining.splice(remaining.indexOf(pick.item), 1);
  }
  return picks;
}
export async function exploreCampaign(
  input: Exploration,
  signal: AbortSignal,
  progress: (text: string) => void,
  bound: Bound,
): Promise<Candidate[]> {
  signal.throwIfAborted();
  const { source, directions: requested, exclude, limit, round } = input;
  const target = campaignTarget(input.target.smiles);
  if (source !== 'local' && source !== 'intranet') throw Error('仅支持本机或内网路线推理。');
  if (source === 'intranet' && !bound.intranet) throw Error('内网路线服务尚未配置。');
  if (
    !Array.isArray(requested) ||
    !requested.every((d) => typeof d === 'string' && Object.hasOwn(directions, d)) ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 12 ||
    !Number.isSafeInteger(round) ||
    round < 0 ||
    !Array.isArray(exclude) ||
    !exclude.every((p) => typeof p === 'string' && /^[0-9a-f]{16}$/.test(p))
  )
    throw Error('候选探索范围或已用结构记录无效。');
  const order = [...new Set(requested.length ? requested : defaults)];
  const searches = [...new Set(order.map((d) => strategy[d]))];
  return services.run(bound, async () => {
    progress(
      (round > 0 ? '第 ' + round + ' 轮 · ' : '') +
        '并行探索 · ' +
        order.map((d) => directions[d]).join('、'),
    );
    const results = await lanes(searches, signal, async (s) => {
      const options: InferenceOptions = { strategy: s, maxRoutes: 12, maxSteps: 12 };
      try {
        const result = await inferRoutes(
          { name: target.name, smiles: target.smiles, mode: 'molecule' },
          options,
          { source: source === 'intranet' ? 'remote' : 'local', signal },
        );
        if (
          result.source !== 'api' ||
          result.routeProvider !== source ||
          result.routes.length > options.maxRoutes ||
          result.routes.some((r) => r.steps > options.maxSteps)
        )
          return;
        return { options, result };
      } catch {
        signal.throwIfAborted();
        // A failed strategy must never fall back to demo data.
        return;
      }
    });
    const batches = new Map<Strategy, { result: InferenceResult; options: InferenceOptions }>();
    for (const item of results) if (item) batches.set(item.options.strategy, item);
    if (!batches.size) throw Error('所有路线推理请求均未取得有效响应，请检查模型服务。');
    const trials = uniqueTrials(order, batches, exclude);
    progress('结构去重 · ' + trials.length + ' 条新候选，逐步核对文献依据');
    const viable: Candidate[] = [];
    let failed = 0,
      exact = 0;
    // A lower scoring route can have stronger structural evidence. Stop
    // only when every requested place has a full match or the actual
    // candidates are exhausted. No data is invented for unfilled places.
    for (let i = 0; i < trials.length && exact < limit; i += 2) {
      const wave = await lanes(trials.slice(i, i + 2), signal, async (trial) => {
        try {
          return await review(trial, target, source, signal);
        } catch {
          signal.throwIfAborted();
          failed++;
          return;
        }
      });
      for (const item of wave)
        if (item) {
          viable.push(item);
          if (item.exact === item.steps) exact++;
        }
      progress(
        '已核查 ' +
          Math.min(i + 2, trials.length) +
          ' 条结构 · ' +
          viable.length +
          ' 条具备逐步来源，' +
          exact +
          ' 条逐步精确匹配',
      );
    }
    if (!viable.length && failed && failed === trials.length)
      throw Error('候选依据或评审校验暂不可用，请检查证据服务。');
    signal.throwIfAborted();
    // Stable ties keep the strategy rotation and provider ranking above.
    return allocate(viable, input.parents ?? [], limit);
  });
}
