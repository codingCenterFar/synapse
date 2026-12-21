import type { InferenceResult, SynthesisRoute } from '../types';
import { serviceFetch, canUseService } from '../services/network';
import { validateBundle } from './record';
import type { EvidenceBundle } from './types';

export async function retrieveEvidence(
  result: InferenceResult,
  route: SynthesisRoute,
  signal: AbortSignal,
): Promise<EvidenceBundle> {
  if (result.source !== 'api' || !result.routes.includes(route)) throw new Error('检索请求与当前候选不符。');
  signal.throwIfAborted();
  const ids = route.reactions.map((r) => r.id);
  const index = new Map(route.nodes.map((n) => [n.id, n.smiles]));
  const steps = route.reactions.map((r) => ({
    reactionId: r.id,
    inputs: r.inputs.map((id) => index.get(id)),
    output: index.get(r.output),
  }));
  const id = { version: 1 as const, resultId: result.id, routeId: route.id };
  const fallback: EvidenceBundle = {
    ...id,
    steps: ids.map((reactionId) => ({
      reactionId,
      topic: 'organic reaction conditions',
      model: 'USPTO_Condition · RxnKNN 1.0',
      retrievedAt: new Date().toISOString(),
      neighbors: 0,
      patents: [],
      papers: [],
      predictions: [],
      state: 'unavailable',
      literature: 'offline',
    })),
  };
  if (!canUseService()) return fallback;
  const active = new AbortController();
  const cancel = () => active.abort();
  signal.addEventListener('abort', cancel, { once: true });
  const timeout = setTimeout(cancel, 28000);
  try {
    const response = await serviceFetch('/__synapse/evidence', {
      method: 'POST',
      signal: active.signal,
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...id, steps }),
    });
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) return fallback;
    const payload = await response.json();
    signal.throwIfAborted();
    return validateBundle(payload, result.id, route.id, ids);
  } catch {
    signal.throwIfAborted();
    return fallback;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', cancel);
  }
}

export function summary(bundle: EvidenceBundle) {
  const steps = bundle.steps;
  const good = steps.filter((s) => s.state !== 'unavailable').length;
  const exact = steps.filter((s) => s.patents.some((p) => p.match === 'exact')).length;
  const predictions = steps.filter((s) => s.predictions.length > 0).length;
  const patents = new Set(steps.flatMap((s) => s.patents.map((p) => p.id))).size;
  const papers = new Set(steps.flatMap((s) => s.papers.map((p) => p.doi))).size;
  if (!good) return '条件索引暂不可用，已保留反应关系。所有条件均待人工核查。';
  return (
    '核对 ' +
    good +
    '/' +
    steps.length +
    ' 步 · 专利 ' +
    patents +
    ' 件 · 主题论文 ' +
    papers +
    ' 篇。' +
    (exact ? exact + ' 步有相同结构记录。' : '没有相同结构记录。') +
    (predictions ? predictions + ' 步有候选条件。' : '证据不足，未给出候选条件。') +
    (steps.some((s) => s.literature === 'offline') ? '论文题录库不可用。' : '') +
    (good < steps.length ? '部分步骤检索未完成。' : '')
  );
}
