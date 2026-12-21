import { useLoopSignal } from './LoopSignal';
import { stateLabel } from './loop-policy';
import { create } from 'zustand';
import { acceptMonitor, bindWatch, comparisonOf, event, readingKey } from './loop-policy';
import { fetchMonitor, validateWatch, manualForecastAllowed, bindingProblem } from './watch-binding';
import { readWatches, persistWatches } from './loop-archive';
import {
  directions,
  type LoopWatch,
  type WatchRequest,
  type MonitorSnapshot,
  type Direction,
  type LoopSeed,
  type LoopPlan,
} from './loop-types';
import { prepareLoopPlan, reviewDeviation, pathKey } from './loop-research';
import { identity, shortId } from './evolution-evidence';
import { applyOutcome, useEvolution, mergeStudy, saveBook } from './evolution-book';
import { currentOutcome } from './outcome-data';
import { stopTrial, runTrial, useTrial } from './evolution-runner';
import type { LabOutcome, RecordedStudy } from './evolution-types';
import { loadPool } from './pool-registry';
import { useLearningStatus } from './pool-learning';

export interface LoopState {
  items: LoopWatch[];
  selected?: string;
  fetching: string[];
  warning?: string;
  bind: (request: WatchRequest, seed: LoopSeed, parent?: string) => string;
  choose: (id: string) => void;
  refresh: (id: string) => Promise<void>;
  pause: (id: string) => void;
  resume: (id: string) => void;
  detach: (id: string) => void;
  configure: (id: string, auto: boolean) => void;
  review: (id: string, direction?: Direction | 'Auto') => Promise<void>;
  sync: (id: string, confirm?: boolean) => void;
  approve: (id: string, retainedId: string) => void;
  dispose: () => void;
}
interface Tools {
  monitor: typeof fetchMonitor;
  review: typeof reviewDeviation;
  prepare: typeof prepareLoopPlan;
  pool: typeof loadPool;
  history: typeof readWatches;
  persist: typeof persistWatches;
}
const defaults: Tools = {
  monitor: fetchMonitor,
  review: reviewDeviation,
  prepare: prepareLoopPlan,
  pool: loadPool,
  history: readWatches,
  persist: persistWatches,
};
const message = (e: unknown) => (e instanceof Error ? e.message : '请求暂时不可用。');
export function seedFromPlan(plan: LoopPlan): LoopSeed {
  return { target: plan.target, goal: plan.run.goal, path: pathKey(plan.run.ranking!.chosen!) };
}
function registerChild(w: LoopWatch, plan: LoopPlan) {
  if (!useLearningStatus.getState().enabled || !w.team.length) return;
  const { book } = useEvolution.getState();
  const round: RecordedStudy = {
    id: 's-' + shortId(plan.id),
    projectId: plan.id,
    cycle: 1,
    at: plan.at,
    chair: w.team[0].profile,
    branches: [plan.target],
    participants: w.team.map((m) => ({
      id: m.profile,
      model: m.model,
      role: m.role,
      slot: m.id,
      active: true,
    })),
    links: [],
    votes: [],
    gaps: plan.target.total - plan.target.exact,
    conflicts: 0,
    challenges: 0,
  };
  const updated = mergeStudy(book, round);
  if (updated !== book) saveBook(updated, round, 'study', '实验反馈 · 下一轮评审方案');
}
export function createLoopStore(extra: Partial<Tools> = {}) {
  const deps = { ...defaults, ...extra };
  let restored: LoopWatch[] = [],
    error: string | undefined;
  try {
    restored = deps.history();
  } catch {
    error = '上次跟踪记录无法完整恢复，请重新核对绑定。';
  }
  return create<LoopState>((set, get) => {
    const timers = new Map<string, ReturnType<typeof setTimeout>>(),
      polling = new Map<string, AbortController>(),
      working = new Map<string, AbortController>();
    const retries = new Map<string, number>();
    const interrupted = new Set<string>();
    let disposed = false;
    const find = (id: string) => get().items.find((w) => w.id === id);
    function save(items: LoopWatch[]) {
      set({ items });
      try {
        deps.persist(items);
        set({ warning: undefined });
      } catch {
        set({ warning: '本次进度暂存在内存，请检查标签页存储空间。' });
      }
    }
    function change(id: string, update: (w: LoopWatch) => LoopWatch) {
      if (!disposed && find(id)) save(get().items.map((w) => (w.id === id ? update(w) : w)));
    }
    function cancelWork(id: string) {
      working.get(id)?.abort();
      working.delete(id);
    }
    function clear(id: string) {
      clearTimeout(timers.get(id));
      timers.delete(id);
      polling.get(id)?.abort();
      polling.delete(id);
      cancelWork(id);
      set({ fetching: [...polling.keys()] });
    }
    function schedule(w: LoopWatch) {
      clearTimeout(timers.get(w.id));
      if (disposed || w.paused || polling.has(w.id)) return;
      const delay = Math.min(600, w.binding.interval * 2 ** Math.min(4, retries.get(w.id) ?? 0));
      timers.set(
        w.id,
        setTimeout(() => void refresh(w.id), delay * 1000),
      );
    }
    const accessible = (w: LoopWatch) =>
      deps.pool().filter((e) => e.enabled && w.approvedProfiles?.includes(identity(e)));
    function sync(id: string, confirm = false) {
      const w = find(id);
      if (!w?.reading || !w.binding.goal || w.problem) return;
      const targetId = w.binding.targetId;
      const { book } = useEvolution.getState();
      const round = book.rounds
        .slice()
        .reverse()
        .find((r) => r.branches.some((b) => b.id === targetId));
      const issue = (text: string) => change(id, (x) => ({ ...x, syncProblem: text }));
      if (!useLearningStatus.getState().enabled) return issue('本机学习已暂停，未同步到题库。');
      if (!round) return issue('当前分支未建立团队记录，实测仅用于本轮复盘。');
      const reading = w.reading;
      const sourceId = readingKey(w.latest, reading);
      const token = sourceId + '-' + shortId(targetId);
      const current = currentOutcome(targetId, reading.metric, book.outcomes);
      if (current?.id === token) {
        change(id, (x) => ({ ...x, outcomeId: token, syncProblem: undefined }));
        return;
      }
      if (current && current.id !== w.outcomeId && !confirm)
        return issue('该指标已有其他来源的记录。核对来源后可手动确认替代。');
      if (book.outcomes.some((o) => o.id === token)) return issue('该修订已经处理并被替代，已阻止旧值覆盖。');
      const row: LabOutcome = {
        id: token,
        at: Date.now(),
        targetId,
        metric: reading.metric,
        value: reading.value,
        unit: reading.unit,
        operator: w.binding.goal.operator,
        threshold: w.binding.goal.value,
        source: 'ACCS-' + w.latest.experimentId + '-' + sourceId.slice(5),
        observedAt: reading.observedAt,
        origin: 'accs',
        ...(current ? { replaces: current.id } : {}),
      };
      try {
        if (useTrial.getState().busy && useTrial.getState().round === round.id)
          stopTrial('实测依据更新，已撤回未完成的答卷。');
        applyOutcome(row);
        change(id, (x) =>
          event(
            { ...x, outcomeId: token, syncProblem: undefined },
            x.phase,
            '实测已并入团队进化，已按目标重算相关题目。',
          ),
        );
      } catch (e) {
        issue(message(e));
      }
    }
    function evaluate(w: LoopWatch) {
      if (
        w.paused ||
        !w.auto ||
        !w.outcomeId ||
        w.syncProblem ||
        !useEvolution.getState().auto ||
        useTrial.getState().busy
      )
        return;
      const round = useEvolution
        .getState()
        .book.rounds.slice()
        .reverse()
        .find((r) => r.branches.some((b) => b.id === w.binding.targetId));
      if (round) void runTrial({ studyId: round.id, outcomeId: w.outcomeId, entries: accessible(w) });
    }
    async function review(id: string, mode: Direction | 'Auto' = 'Auto') {
      const start = find(id);
      if (
        !start?.reading ||
        start.paused ||
        start.problem ||
        !start.seed ||
        (!Object.hasOwn(directions, mode) && mode !== 'Auto')
      )
        return;
      cancelWork(id);
      const ctrl = new AbortController(),
        signal = ctrl.signal;
      working.set(id, ctrl);
      const key = readingKey(start.latest, start.reading);
      const valid = () => {
        const now = find(id);
        return (
          !disposed &&
          !signal.aborted &&
          working.get(id) === ctrl &&
          now?.reading &&
          !now.paused &&
          !now.problem &&
          readingKey(now.latest, now.reading) === key
        );
      };
      const update = (fn: (w: LoopWatch) => LoopWatch) => {
        if (valid()) change(id, fn);
      };
      const pool = accessible(start);
      let selected = mode === 'Auto' ? undefined : mode;
      update((w) =>
        event(
          {
            ...w,
            mode,
            plan: undefined,
            summary: undefined,
            reason: undefined,
            decision: selected,
            progress: undefined,
            team: selected ? w.team.filter((m) => m.state === 'done') : [],
          },
          selected ? 'planning' : 'reviewing',
          selected ? '研究者指定 · ' + directions[selected] : '实测偏差触发独立复盘与重新分工',
        ),
      );
      try {
        if (!selected) {
          const round = useEvolution
            .getState()
            .book.rounds.find((r) => r.branches.some((b) => b.id === start.binding.targetId));
          const prior = round?.participants.filter((m) => m.active).map((m) => m.id) ?? [];
          const answer = await deps.review(start, start.seed, pool, prior, signal, (team, progress) =>
            update((w) => ({ ...w, team, progress })),
          );
          if (!valid()) return;
          selected = answer.direction;
          update((w) =>
            event(
              { ...w, decision: answer.direction, team: answer.team, summary: answer.summary },
              'planning',
              '复盘方向 · ' + directions[answer.direction],
            ),
          );
        }
        const plan = await deps.prepare(start.seed, selected, signal, (progress) =>
          update((w) => ({ ...w, progress })),
        );
        update((w) =>
          event({ ...w, plan, progress: undefined }, 'draft', '已取得新候选并核对草稿，等待人工评审。'),
        );
      } catch (e) {
        update((w) =>
          event({ ...w, reason: message(e), progress: undefined }, 'blocked', '复盘中断，未采用新路线。'),
        );
      } finally {
        if (valid()) evaluate(find(id)!);
        if (working.get(id) === ctrl) working.delete(id);
      }
    }
    function receive(id: string, s: MonitorSnapshot) {
      const before = find(id);
      if (!before || before.paused) return;
      const updated = acceptMonitor(before, s);
      const continueReview = interrupted.delete(id);
      if (!updated.reading || updated.reading === before.reading) {
        change(id, () => updated);
        if (
          continueReview &&
          updated.reading &&
          updated.auto &&
          !updated.plan &&
          comparisonOf(updated).deviation
        )
          void review(id, updated.mode);
        return;
      }
      cancelWork(id);
      change(id, () => updated);
      sync(id);
      const w = find(id)!;
      if (w.auto && comparisonOf(w).deviation) void review(id);
      else evaluate(w);
    }
    async function refresh(id: string) {
      const watch = find(id);
      if (!watch || watch.paused || disposed || polling.has(id)) return;
      clearTimeout(timers.get(id));
      const ctrl = new AbortController();
      polling.set(id, ctrl);
      set({ fetching: [...polling.keys()] });
      try {
        const result = await deps.monitor(watch.binding.snapshot.experimentId, ctrl.signal);
        ctrl.signal.throwIfAborted();
        retries.delete(id);
        try {
          receive(id, result);
        } catch (e) {
          cancelWork(id);
          change(id, (w) =>
            event(
              { ...w, paused: true, problem: message(e), plan: undefined, progress: undefined },
              'blocked',
              message(e),
            ),
          );
        }
      } catch (e) {
        if (ctrl.signal.aborted) return;
        retries.set(id, (retries.get(id) ?? 0) + 1);
        cancelWork(id);
        change(id, (w) => ({
          ...w,
          problem: message(e),
          ...(w.phase === 'reviewing' || w.phase === 'planning'
            ? { phase: 'blocked' as const, reason: '联网状态变化，请恢复后重新复盘。', progress: undefined }
            : {}),
        }));
      } finally {
        if (polling.get(id) === ctrl) {
          polling.delete(id);
          set({ fetching: [...polling.keys()] });
          const current = find(id);
          if (current) schedule(current);
        }
      }
    }
    function bind(input: WatchRequest, seed: LoopSeed, parent?: string) {
      const request = validateWatch(input),
        snapshot = request.snapshot;
      if (bindingProblem(snapshot) || request.targetId !== seed.target.id)
        throw Error('待关联路线或实验版本已经改变。');
      if (seed.target.errors || seed.target.conflict) throw Error('该版本有来源冲突或草稿错误，请先核对。');
      if (
        request.forecast &&
        !manualForecastAllowed(
          snapshot,
          request.metric,
          request.targetId,
          useEvolution.getState().book.outcomes,
        )
      )
        throw Error('已有实测记录，不能事后补录预测。');
      if (get().items.length >= 30) throw Error('本标签页最多跟踪 30 项，请先解除不再使用的绑定。');
      const dupe = get().items.find(
        (w) =>
          w.latest.experimentId === snapshot.experimentId &&
          w.binding.metric === request.metric &&
          w.latest.version === snapshot.version &&
          (w.batch === null || snapshot.batchId === null || w.batch === snapshot.batchId),
      );
      if (dupe) throw Error('这个实验版本和指标已经关联，请先检查原绑定。');
      const profiles = deps
        .pool()
        .filter((e) => e.enabled)
        .map(identity);
      const w = { ...bindWatch(request, parent), seed, approvedProfiles: profiles };
      const next = acceptMonitor(w, snapshot);
      if (parent) {
        const source = find(parent);
        if (!source?.plan || source.plan.target.id !== seed.target.id || source.problem || source.paused)
          throw Error('上轮草稿已失效，请先核对上一轮。');
        registerChild(source, source.plan);
      }
      const items = [next, ...get().items];
      deps.persist(items);
      set({ items, selected: w.id, warning: undefined });
      if (next.reading) {
        sync(w.id);
        if (next.auto && comparisonOf(next).deviation) void review(w.id);
        else evaluate(find(w.id)!);
      }
      schedule(find(w.id)!);
      return w.id;
    }
    return {
      items: restored,
      warning: error,
      fetching: [],
      selected: restored[0]?.id,
      refresh,
      bind,
      sync,
      choose: (id) => {
        if (find(id)) set({ selected: id });
      },
      pause(id) {
        if (working.has(id)) interrupted.add(id);
        clear(id);
        change(id, (w) =>
          event(
            {
              ...w,
              paused: true,
              progress: undefined,
              team: w.team.map((m) => (m.state === 'active' ? { ...m, state: 'waiting' } : m)),
            },
            w.phase === 'reviewing' || w.phase === 'planning' ? 'deviation' : w.phase,
            '已暂停读取和当前复盘。',
          ),
        );
      },
      resume(id) {
        change(id, (w) => event({ ...w, paused: false }, w.phase, '已恢复跟踪，正在核对最新状态。'));
        void refresh(id);
      },
      detach(id) {
        clear(id);
        retries.delete(id);
        interrupted.delete(id);
        const items = get().items.filter((w) => w.id !== id);
        save(items);
        set({ selected: items[0]?.id });
      },
      configure(id, auto) {
        if (!auto) {
          cancelWork(id);
          interrupted.delete(id);
        }
        change(id, (w) =>
          event(
            {
              ...w,
              auto,
              progress: undefined,
              approvedProfiles: auto
                ? deps
                    .pool()
                    .filter((e) => e.enabled)
                    .map(identity)
                : w.approvedProfiles,
            },
            !auto && ['reviewing', 'planning'].includes(w.phase) ? 'deviation' : w.phase,
            auto ? '已开启自动复盘。' : '已关闭自动复盘，仅跟踪新结果。',
          ),
        );
        const w = find(id);
        if (w?.auto && !w.paused && w.reading && comparisonOf(w).deviation && !w.plan) void review(id);
      },
      review,
      approve(id, retainedId) {
        change(id, (w) =>
          w.plan
            ? event({ ...w, plan: { ...w.plan, retainedId } }, 'draft', '已人工保留为独立实验草稿。')
            : w,
        );
      },
      dispose() {
        disposed = true;
        for (const w of get().items) clear(w.id);
      },
    };
  });
}
export const useLoops = createLoopStore();
// Polling is owned by this tab, independent of the current page or visible 3D view.
// Restored watches re-read the gateway. Replaying the same result cannot replay a decision.
if (typeof window !== 'undefined') {
  for (const w of useLoops.getState().items) if (!w.paused) void useLoops.getState().refresh(w.id);
  if (import.meta.hot) import.meta.hot.dispose(() => useLoops.getState().dispose());
}

function publish() {
  const all = useLoops.getState();
  const w = all.items.find((x) => x.id === all.selected) ?? all.items[0];
  const alert = all.items.find(
    (x) =>
      x.problem ||
      x.phase === 'blocked' ||
      x.phase === 'deviation' ||
      (x.phase === 'draft' && !x.plan?.retainedId),
  );
  const selected = alert ?? w;
  const label = selected
    ? 'ACCS #' +
      selected.latest.experimentId +
      ' · ' +
      (selected.paused ? '已暂停' : selected.problem ? '连接待核对' : stateLabel[selected.phase])
    : '';
  useLoopSignal.setState({ id: selected?.id, label, attention: !!alert });
}
const unsubscribe = useLoops.subscribe(publish);
publish();
if (import.meta.hot) import.meta.hot.dispose(unsubscribe);
