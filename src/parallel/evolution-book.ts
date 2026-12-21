import { followUps } from './evolution-transfer';
import { create } from 'zustand';
import type {
  EvolutionBook,
  EvolutionFrame,
  RecordedStudy,
  LabOutcome,
  TestReceipt,
  EvolutionTask,
} from './evolution-types';
import { frameFor, isKey, safe, targets, validRound } from './evolution-evidence';
import { generateChallenges, semanticKey } from './evolution-challenges';
import { compilePlan } from './evolution-author';
import { validateOutcome } from './outcome-data';
import { dimensions, replaceSignals, type ChallengeSignal } from './pool-learning';

const storageKey = 'synapse.evolution.v1';
const policyKey = 'synapse.evolution.auto.v1';
const empty = (): EvolutionBook => ({ rounds: [], frames: [], outcomes: [], receipts: [] });
export interface Mark extends TestReceipt {
  task: EvolutionTask;
  correct: boolean;
}
export function compileTasks(round: RecordedStudy, outcomes: LabOutcome[]) {
  const generated = generateChallenges(round, outcomes);
  const program = compilePlan(round);
  return program ? [program, ...generated] : generated;
}
export function validTasks(book: EvolutionBook) {
  return book.rounds.flatMap((s) => compileTasks(s, book.outcomes));
}
// Regenerate the answer key from the surviving observations. Never load a
// saved prompt, model-authored answer or correctness flag as ground truth.
export function gradeBook(book: EvolutionBook, tasks = validTasks(book)): Mark[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const seen = new Set<string>();
  const marks: Mark[] = [];
  for (const r of book.receipts) {
    const task = byId.get(r.taskId);
    if (
      !task ||
      task.studyId !== r.studyId ||
      !book.rounds
        .find((s) => s.id === r.studyId)
        ?.participants.some((m) => m.id === r.profile && m.active) ||
      !isKey(r.profile) ||
      !Number.isSafeInteger(r.answer) ||
      !task.options[r.answer] ||
      !Number.isSafeInteger(r.at)
    )
      continue;
    const tag = semanticKey(task) + r.profile;
    if (seen.has(tag)) continue;
    seen.add(tag);
    marks.push({ ...r, task, correct: r.answer === task.expected });
  }
  return marks;
}
export function installMarks(marks: Mark[]) {
  const totals = new Map<string, { attempts: number; correct: number }>();
  const signals: ChallengeSignal[] = [];
  for (const m of marks) {
    const record = totals.get(m.profile) ?? { attempts: 0, correct: 0 };
    record.attempts++;
    record.correct += Number(m.correct);
    totals.set(m.profile, record);
    signals.push({ profile: m.profile, at: m.at, skill: m.task.skill, correct: m.correct });
  }
  replaceSignals(signals);
  return totals;
}
function validFrame(f: EvolutionFrame) {
  return (
    safe(f.id) &&
    Number.isSafeInteger(f.at) &&
    safe(f.label) &&
    ['study', 'ruling', 'result', 'evaluation', 'correction'].includes(f.kind) &&
    Array.isArray(f.nodes) &&
    f.nodes.length <= 8 &&
    f.nodes.every(
      (n) =>
        isKey(n.id) &&
        safe(n.model) &&
        safe(n.role) &&
        /^P[1-8]$/.test(n.slot) &&
        typeof n.active === 'boolean' &&
        [n.runs, n.attempts, n.correct].every((x) => Number.isSafeInteger(x) && x >= 0) &&
        n.correct <= n.attempts &&
        (!n.scores ||
          dimensions.every((k) => Number.isFinite(n.scores![k]) && n.scores![k] >= 0 && n.scores![k] <= 100)),
    ) &&
    Array.isArray(f.links) &&
    f.links.length <= 160 &&
    f.links.every(
      (l) =>
        isKey(l.from) &&
        isKey(l.to) &&
        ['challenge', 'verify', 'agree', 'dissent'].includes(l.kind) &&
        Number.isSafeInteger(l.count) &&
        l.count >= 0,
    )
  );
}
export function readBook(text: string): EvolutionBook {
  const { rounds, receipts, frames, outcomes } = JSON.parse(text) as EvolutionBook;
  if (
    !Array.isArray(rounds) ||
    rounds.length > 256 ||
    !rounds.every(validRound) ||
    !Array.isArray(receipts) ||
    receipts.length > 4096 ||
    !Array.isArray(outcomes) ||
    outcomes.length > 2048 ||
    !Array.isArray(frames) ||
    frames.length > 128 ||
    !frames.every(validFrame)
  )
    throw Error('无法核对研究历史。');
  const history: LabOutcome[] = [],
    options = targets(rounds);
  for (const row of outcomes) history.push(validateOutcome(row, options, history));
  return {
    rounds,
    receipts: receipts.map(({ at, answer, taskId, studyId, profile }) => ({
      at,
      answer,
      taskId,
      studyId,
      profile,
    })),
    frames,
    outcomes: history,
  };
}
function derived(book: EvolutionBook) {
  const originals = validTasks(book),
    primary = gradeBook(book, originals);
  const tasks = [...originals, ...followUps(primary)],
    marks = gradeBook(book, tasks);
  return { book, tasks, marks };
}
interface State {
  book: EvolutionBook;
  tasks: EvolutionTask[];
  marks: Mark[];
  warning: string;
  auto: boolean;
}
let lastRaw: string | null = null;
function load(): State {
  try {
    lastRaw = localStorage.getItem(storageKey);
    const state = derived(lastRaw ? readBook(lastRaw) : empty());
    installMarks(state.marks);
    return { ...state, auto: localStorage.getItem(policyKey) !== 'off', warning: '' };
  } catch {
    return { ...derived(empty()), auto: false, warning: '本机进化记录不可用。请检查站点存储。' };
  }
}
export const useEvolution = create<State>(() => load());
export function setAutomatic(auto: boolean) {
  try {
    localStorage.setItem(policyKey, auto ? 'on' : 'off');
  } catch {
    useEvolution.setState({ warning: '自动测评偏好仅在本页面生效。' });
  }
  useEvolution.setState({ auto });
}
export function saveBook(
  input: EvolutionBook,
  round: RecordedStudy,
  kind: EvolutionFrame['kind'],
  label: string,
  active?: Set<string>,
) {
  const state = useEvolution.getState();
  if (input.rounds.length > 256 || input.outcomes.length > 2048 || input.receipts.length > 4096)
    throw Error('本机记录容量已满，请先导出历史。');
  if (!validRound(round)) throw Error('分支版本或证据快照无法核对。');
  const next = derived(input);
  const totals = installMarks(next.marks);
  const frame = frameFor(input, round, kind, label, totals, active);
  const book = { ...input, frames: [...input.frames, frame].slice(-128) };
  try {
    const text = JSON.stringify(book);
    if (localStorage.getItem(storageKey) !== lastRaw) throw Error('记录已在其他标签页更新，请刷新重试。');
    if (state.warning && state.book.rounds.length === 0 && lastRaw)
      throw Error('历史记录无法读取，未覆盖旧记录。');
    localStorage.setItem(storageKey, text);
    lastRaw = text;
  } catch (error) {
    installMarks(state.marks);
    throw Error(
      error instanceof Error && error.message.includes('记录')
        ? error.message
        : '无法写入本机记录。请检查站点存储权限和剩余空间。',
    );
  }
  useEvolution.setState({ ...next, book, warning: '' });
}
export function mergeStudy(book: EvolutionBook, next: RecordedStudy): EvolutionBook {
  const before = book.rounds.find((s) => s.id === next.id);
  const round = before ? { ...next, at: before.at, plan: before.plan } : next;
  if (
    before &&
    JSON.stringify({ ...before, plan: undefined }) === JSON.stringify({ ...round, plan: undefined })
  )
    return book;
  return {
    ...book,
    rounds: before ? book.rounds.map((r) => (r.id === next.id ? round : r)) : [...book.rounds, round],
  };
}
export function applyOutcome(raw: LabOutcome) {
  const { book } = useEvolution.getState();
  const result = validateOutcome(raw, targets(book.rounds), book.outcomes);
  const round = book.rounds
    .slice()
    .reverse()
    .find((r) => r.branches.some((b) => b.id === result.targetId))!;
  const next = { ...book, outcomes: [...book.outcomes, result] };
  const b = round.branches.find((b) => b.id === result.targetId)!;
  saveBook(
    next,
    round,
    result.replaces ? 'correction' : 'result',
    b.branch + ' · 第 ' + b.revision + ' 版 · ' + (result.replaces ? '更正实测记录' : '确认实测记录'),
  );
  return round;
}
if (typeof window !== 'undefined') {
  const sync = (e: StorageEvent) => {
    if (e.key === policyKey) {
      useEvolution.setState({ auto: e.newValue !== 'off' });
      return;
    }
    if (e.key !== storageKey && e.key !== null) return;
    const latest = load();
    useEvolution.setState(latest);
  };
  window.addEventListener('storage', sync);
  if (import.meta.hot) import.meta.hot.dispose(() => window.removeEventListener('storage', sync));
}
