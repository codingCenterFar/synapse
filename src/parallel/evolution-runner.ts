import { create } from 'zustand';
import type { EvolutionBook, EvolutionTask, LabOutcome, RecordedStudy, TestReceipt } from './evolution-types';
import { applyOutcome, compileTasks, mergeStudy, saveBook, useEvolution, type Mark } from './evolution-book';
import { identity, studyEvidence } from './evolution-evidence';
import { semanticKey } from './evolution-challenges';
import { authorQuery } from './evolution-author';
import type { PoolEntry, PoolSkill } from './pool-types';
import { poolSeat } from './pool-registry';
import { profileFor, useLearningStatus } from './pool-learning';
import type { ParallelProject } from './types';
import { selectAction, type SelectAction } from './study-model';

type Progress = {
  busy: boolean;
  round?: string;
  done: number;
  total: number;
  message: string;
  error: boolean;
};
const idle: Progress = { busy: false, done: 0, total: 0, message: '', error: false };
export const useTrial = create<Progress>(() => idle);
let controller: AbortController | undefined;
const detail = (e: unknown) => (e instanceof Error ? e.message : '测评暂时不可用。');
export function stopTrial(message = '已停止，本批次没有计分。') {
  if (!controller) return;
  controller.abort();
  controller = undefined;
  useTrial.setState({ ...idle, message });
}
export function activeModels(study: RecordedStudy, entries: PoolEntry[], measuredOnly = true) {
  return entries.filter(
    (e) =>
      e.enabled &&
      (!measuredOnly || profileFor(e)) &&
      study.participants.some((m) => m.active && m.id === identity(e) && m.model === e.model),
  );
}
export function unseen(task: EvolutionTask, e: PoolEntry, marks: Mark[]) {
  return !marks.some((m) => m.profile === identity(e) && semanticKey(m.task) === semanticKey(task));
}
function priority(marks: Mark[], key: PoolSkill) {
  const previous = marks.filter((m) => m.task.skill === key).slice(-18);
  // Invite rarely tested directions first, then revisit error-prone skills.
  return (previous.filter((m) => !m.correct).length + 1) / (previous.length + 2) + 1 / (previous.length + 2);
}
export function chooseSet(tasks: EvolutionTask[], models: PoolEntry[], marks: Mark[], outcomeId?: string) {
  const ranked = tasks
    .filter(
      (t) => (!outcomeId || t.outcomeIds.includes(outcomeId)) && models.some((e) => unseen(t, e, marks)),
    )
    .sort((a, b) => priority(marks, b.skill) - priority(marks, a.skill));
  const batch: EvolutionTask[] = [];
  const take = (fn: (t: EvolutionTask) => boolean) => {
    const item = ranked.find((t) => fn(t) && !batch.some((x) => semanticKey(t) === semanticKey(x)));
    if (item) batch.push(item);
  };
  take((t) => t.trigger === 'outcome');
  take((t) => t.id.startsWith('retry-'));
  take((t) => t.trigger === 'dispute');
  take((t) => t.id.startsWith('mix-'));
  while (batch.length < 3) {
    const count = batch.length;
    take((t) => !batch.some((x) => x.skill === t.skill));
    if (batch.length === count) break;
  }
  return batch.slice(0, 3);
}

export async function challengeAnswer(
  t: EvolutionTask,
  entry: PoolEntry,
  signal: AbortSignal,
  select: SelectAction,
) {
  const seat = poolSeat(entry);
  const indices = [0, 1, 2, 3];
  for (let i = 3; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [indices[i], indices[j]] = [indices[j], indices[i]];
  }
  const choices = indices.map((k, i) => ({ id: 'ABCD'[i], label: t.options[k] }));
  const result = await select(
    { phase: 'benchmark', question: t.question, summary: t.summary, choices },
    signal,
    { ...seat, seat },
  );
  signal.throwIfAborted();
  const answer = indices[choices.findIndex((c) => c.id === result.choice)];
  if (answer === undefined || entry.provider !== result.provider || entry.model !== result.model)
    throw Error(entry.id + ' 的评测回答与部署不符。');
  return answer;
}
type Request = {
  studyId: string;
  entries: PoolEntry[];
  taskId?: string;
  outcomeId?: string;
  manual?: boolean;
};
export async function runTrial(
  { studyId, entries, taskId, outcomeId, manual }: Request,
  select: SelectAction = selectAction,
) {
  if (controller) return;
  const state = useEvolution.getState();
  const base = state.book;
  let round = base.rounds.find((r) => r.id === studyId);
  if (!round || !useLearningStatus.getState().enabled || (!manual && !state.auto)) return;
  const participants = activeModels(round, entries, !manual);
  if (!participants.length) {
    if (manual)
      useTrial.setState({
        ...idle,
        message: '本轮模型尚未重新连接，请先在模型池中启用原部署。',
        error: true,
      });
    return;
  }
  const task = new AbortController(),
    signal = task.signal;
  controller = task;
  const check = () => {
    signal.throwIfAborted();
    if (useEvolution.getState().book !== base) throw Error('研究依据发生变化，已丢弃旧答卷。');
  };
  try {
    let note = '';
    useTrial.setState({ ...idle, round: studyId, busy: true, message: '正在分析本轮难点与分歧' });
    if (!round.plan && !taskId && !outcomeId) {
      const lead = participants.find((e) => identity(e) === round!.chair) ?? participants[0];
      const seat = poolSeat(lead);
      const weak = state.marks
        .filter((m) => !m.correct)
        .slice(-8)
        .map((m) => m.task.skill);
      const query = authorQuery(round, weak);
      if (query) {
        try {
          const response = await select(query, signal, { ...seat, seat });
          check();
          if (
            response.model !== seat.model ||
            response.provider !== seat.provider ||
            !query.choices.some((c) => c.id === response.choice)
          )
            throw Error();
          round = { ...round, plan: response.choice };
        } catch {
          check();
          note = '主持出题不可用，已采用本地验算题。';
        }
      }
    }
    const tasks = [
      ...compileTasks(round, base.outcomes),
      ...state.tasks.filter((t) => t.studyId === studyId && t.id.startsWith('retry-')),
    ];
    const selected = taskId
      ? tasks.filter((t) => t.id === taskId)
      : chooseSet(tasks, participants, state.marks, outcomeId);
    const jobs = selected.flatMap((t) =>
      participants.filter((e) => unseen(t, e, state.marks)).map((e) => ({ entry: e, t })),
    );
    if (!jobs.length) {
      useTrial.setState({ ...idle, message: '本轮暂无新题，相同材料和问题不重复计分。' });
      return;
    }
    const receipts: TestReceipt[] = [];
    for (const { entry, t } of jobs) {
      check();
      useTrial.setState({ message: entry.id + ' · ' + t.title, total: jobs.length, done: receipts.length });
      const answer = await challengeAnswer(t, entry, signal, select);
      check();
      receipts.push({ taskId: t.id, studyId, profile: identity(entry), at: Date.now(), answer });
    }
    check();
    const next: EvolutionBook = {
      ...base,
      rounds: base.rounds.map((r) => (r.id === studyId ? round! : r)),
      receipts: [...base.receipts, ...receipts],
    };
    const label = selected.length + ' 道研究挑战 · ' + receipts.length + ' 份答卷';
    saveBook(next, round, 'evaluation', label, new Set(receipts.map((r) => r.profile)));
    useTrial.setState({ ...idle, message: note + '完成 ' + label, round: studyId });
  } catch (e) {
    if (!signal.aborted)
      useTrial.setState({ ...idle, error: true, message: '本批不计分。' + detail(e), round: studyId });
  } finally {
    if (controller === task) controller = undefined;
  }
}
export function observeEvolution(p: ParallelProject, previous?: ParallelProject) {
  const c = p.council;
  if (p.id !== previous?.id) useTrial.setState(idle);
  if (p.id !== previous?.id || p.director?.phase !== 'complete')
    stopTrial('研究已切换，已取消未完成的答卷。');
  if (
    !c?.pool ||
    !useLearningStatus.getState().enabled ||
    p.director?.phase !== 'complete' ||
    c.pool.pending ||
    c.agenda.length ||
    c.speaking
  )
    return;
  if (
    previous?.id === p.id &&
    previous.council?.ballot === c.ballot &&
    previous.council?.pool?.phase === 'complete'
  )
    return;
  try {
    const s = studyEvidence(p);
    if (!s) return;
    const { book } = useEvolution.getState();
    const updated = mergeStudy(book, s);
    if (updated === book) return;
    stopTrial();
    const round = updated.rounds.find((r) => r.id === s.id)!;
    saveBook(
      updated,
      round,
      s.ruled ? 'ruling' : 'study',
      s.ruled ? '人工裁决 · ' + s.ruled : '第 ' + s.cycle + ' 轮 · ' + s.challenges + ' 次质疑',
    );
    // Refresh may restore the local evidence, but it never initiates calls.
    if (previous?.id === p.id && c.ballot && ['ruled', 'unanimous'].includes(c.ballot.phase))
      void runTrial({ studyId: round.id, entries: c.pool.entries });
  } catch (e) {
    useEvolution.setState({ warning: '未保存研究挑战。' + detail(e) });
  }
}
export function recordOutcome(record: LabOutcome, entries: PoolEntry[]) {
  stopTrial('实测记录已更新，未完成的答卷已撤回。');
  const round = applyOutcome(record);
  void runTrial({ studyId: round.id, outcomeId: record.id, entries });
  return round.id;
}
const unlearn = useLearningStatus.subscribe((s) => {
  if (!s.enabled) stopTrial('学习已暂停。');
});
const unauto = useEvolution.subscribe((s, before) => {
  if (!s.auto && before.auto) stopTrial('自动测评已关闭。');
});
if (import.meta.hot)
  import.meta.hot.dispose(() => {
    unlearn();
    unauto();
    stopTrial();
  });
