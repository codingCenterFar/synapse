import { challenges } from './ability-questions';
import { commitAssessment } from './pool-learning';
import type { AbilityProfile, PoolRef } from './pool-types';
import { poolSeat } from './pool-registry';
import { selectAction, type SelectAction } from './study-model';
export const BENCHMARK_COUNT = challenges.length;
const running = new Set<string>();
export async function benchmarkModel(
  entry: PoolRef,
  signal: AbortSignal,
  onProgress: (done: number, total: number) => void,
  select: SelectAction = selectAction,
): Promise<AbilityProfile> {
  const key = entry.profileId ?? entry.deployment;
  if (running.has(key)) throw Error('该部署已经在评测。');
  running.add(key);
  const results: AbilityProfile['results'] = [];
  const seat = poolSeat({ ...entry, enabled: true, skills: [] });
  const times: number[] = [];
  try {
    onProgress(0, BENCHMARK_COUNT);
    for (const item of challenges) {
      signal.throwIfAborted();
      const order = [0, 1, 2, 3];
      for (let i = 3; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
      }
      const choices = order.map((n, i) => ({ id: 'ABCD'[i], label: item.options[n] }));
      const start = performance.now();
      const result = await select(
        { phase: 'benchmark', question: item.question, summary: item.summary, choices },
        signal,
        { ...seat, seat },
      );
      signal.throwIfAborted();
      const answer = order[choices.findIndex((x) => x.id === result.choice)];
      if (answer === undefined || result.model !== seat.model || result.provider !== seat.provider)
        throw Error('答卷与部署不匹配。');
      times.push(performance.now() - start);
      results.push({ id: item.id, answer: String(answer), correct: answer === item.expected });
      onProgress(results.length, BENCHMARK_COUNT);
    }
    signal.throwIfAborted();
    times.sort((a, b) => a - b);
    return commitAssessment(entry, results, (times[8] + times[9]) / 2);
  } finally {
    running.delete(key);
  }
}
