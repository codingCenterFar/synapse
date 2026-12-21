import type { Answer } from './logic';
import { isProvider, type Kind, type ModelProvider } from './client';

export type Turn = {
  id: string;
  question: string;
  source: string;
  answer?: Answer;
  kind?: Kind;
  provider?: ModelProvider;
  key?: string;
  sceneId?: number;
  progress?: string;
  chunk?: string;
  problem?: string;
  receipt?: string;
  /** Form discussions live only in this window. Do not persist or forward them. */
  privateReview?: boolean;
};
export interface Thread {
  id: string;
  turns: Turn[];
}
export const emptyThread = (): Thread => ({ id: crypto.randomUUID(), turns: [] });
const key = 'synapse.assistant.tab.v1';
const limit = 10;
export const textOf = (answer: Answer) =>
  [
    answer.title,
    answer.text,
    answer.reference?.url,
    ...(answer.facts ?? []).map((pair) => pair.join(' · ')),
    ...(answer.rows ?? []).map((pair) => pair.join(' · ')),
  ]
    .filter(Boolean)
    .join('\n');

// Persist only display text in the current tab. Never restore action handles or identity guards.
export function storeThreads(threads: Thread[]) {
  try {
    const data = threads.slice(0, limit).map((thread) =>
      thread.turns
        .filter((t) => !t.privateReview && (t.answer || t.problem))
        .slice(-40)
        .map((t) => ({
          question: t.question,
          source: t.source,
          text: t.answer ? textOf(t.answer).slice(0, 5000) : t.problem,
          kind: t.kind ?? 'help',
          provider: t.provider,
          receipt: t.receipt ?? '',
        })),
    );
    sessionStorage.setItem(key, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}
export function readThreads(): Thread[] {
  try {
    const raw: unknown = JSON.parse(sessionStorage.getItem(key) ?? '[]');
    if (!Array.isArray(raw) || !raw.length) return [emptyThread()];
    return raw.slice(0, limit).map((turns) => {
      if (!Array.isArray(turns)) throw new Error();
      return {
        id: crypto.randomUUID(),
        turns: turns.slice(-40).map((t) => {
          if (
            !t ||
            ![t.question, t.text, t.source, t.receipt].every((v) => typeof v === 'string') ||
            !['model', 'routed', 'tool', 'help'].includes(t.kind)
          )
            throw new Error();
          return {
            id: crypto.randomUUID(),
            question: t.question,
            source: t.source,
            kind: t.kind,
            provider: isProvider(t.provider) ? t.provider : undefined,
            answer: { title: '', text: t.text },
            receipt: t.receipt,
          };
        }),
      };
    });
  } catch {
    return [emptyThread()];
  }
}
export function remember(threads: Thread[], turns: Turn[]) {
  return [{ ...threads[0], turns: turns.slice(-40) }, ...threads.slice(1, limit)];
}
export function memoryOf(turns: Turn[]) {
  return turns
    .filter((t) => !t.privateReview && t.answer)
    .slice(-5)
    .map((t) =>
      [t.source, '用户 ' + t.question, '助理 ' + textOf(t.answer!).slice(0, 600), t.receipt ?? ''].join('\n'),
    )
    .join('\n')
    .slice(-1800);
}
