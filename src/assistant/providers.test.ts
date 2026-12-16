import { afterEach, describe, expect, it, vi } from 'vitest';
import { EXAMPLES } from '../data/examples';
import { DEMO_ROUTES } from '../data/routes';
import { intranetRouteEndpoint } from '../services/network';
import { advance, begin, execute, sameGoal, type Run } from './mission/engine';
import { planGoal, steerGoal, type Goal } from './mission/intent';
import { modelLabel, predictionSource, replyLabel, researchSource } from './providers';
import { emptyThread, readThreads, storeThreads } from './threads';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const example = EXAMPLES[0];
function configure() {
  vi.stubGlobal('document', {
    documentElement: { dataset: { synapseNetwork: 'offline', synapseRouteProvider: 'configured' } },
  });
  vi.stubEnv('VITE_RETRO_API_URL', 'https://example.invalid/retro');
}
const instruction = '研究阿司匹林，优先原料可得性，完成实验规划';
const current = '研究当前分子，完成实验规划';
function goal(text = instruction) {
  const result = planGoal(text, example.smiles, true);
  if (!result || 'error' in result) throw new Error(result?.error ?? 'missing goal');
  return result;
}
const work = (run: Run) => execute(run, new AbortController().signal);

describe('research provider selection', () => {
  it('prefers a configured intranet for a sample or a canvas and accepts a route response without stock metadata', async () => {
    configure();
    const request = vi.fn(async (_url: string, _options: RequestInit) =>
      Response.json({
        id: 'sample-response',
        source: 'api',
        createdAt: new Date().toISOString(),
        routes: [{ ...DEMO_ROUTES.aspirin[0], id: 'custom-route', name: '候选 A' }],
      }),
    );
    vi.stubGlobal('fetch', request);
    expect(researchSource(goal(current))).toBe('intranet');
    const run = begin(goal());
    expect(run.plan).toContain('evidence');
    const searched = await work(advance(await work(run)));
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][0]).toBe(intranetRouteEndpoint);
    expect(JSON.parse(request.mock.calls[0][1].body as string).input.smiles).toBe(example.smiles);
    expect(searched.result?.source).toBe('api');
    expect(searched.result?.routeProvider).toBe('intranet');
    expect(predictionSource(searched.result?.routeProvider)).toBe('内网路线服务');
    expect(predictionSource(undefined)).toBe('模型接口');
    expect(searched.logs.search).toContain('内网模型');
    expect(searched.logs.search).not.toMatch(/本机|PaRoutes|参考库|undefined/);
    const ranked = await work(advance(searched));
    expect(ranked.ranking?.chosen?.id).toBe('custom-route');
    const evidence = await work(advance(ranked));
    const review = await work(advance(evidence));
    expect(review.draft?.route?.routeId).toBe('custom-route');
    expect(review.draft?.nodes.some((n) => n.data.operationCode === 'REVIEW-REACTION')).toBe(true);
    const changed = steerGoal('改用本机模型', ranked.goal, ranked.result);
    expect(changed).toMatchObject({ goal: { routeSource: 'local' } });
    if (!changed || 'error' in changed) throw new Error('missing source change');
    expect(sameGoal(changed.goal, ranked.goal)).toBe(false);
    expect(begin(changed.goal, ranked).result).toBeUndefined();
  });

  it('does not retry using a different provider when intranet prediction fails', async () => {
    configure();
    const request = vi.fn(async () => new Response('sensitive gateway message', { status: 503 }));
    vi.stubGlobal('fetch', request);
    const planned = goal();
    await expect(work(advance(await work(begin(planned))))).rejects.toThrow(/内网/);
    expect(request).toHaveBeenCalledTimes(1);
    delete document.documentElement.dataset.synapseRouteProvider;
    await expect(work(advance(await work(begin(planned))))).rejects.toThrow(/内网/);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('honors explicit choices without treating arbitrary developer URLs as enterprise services', () => {
    vi.stubEnv('VITE_RETRO_API_URL', 'https://example.invalid/retro');
    expect(researchSource(goal())).toBe('demo');
    expect(researchSource(goal(current))).toBe('local');
    expect(planGoal('研究阿司匹林，使用内网模型')).toHaveProperty('error');
    configure();
    const demo = planGoal(current, example.smiles, true, 'demo') as Goal;
    expect(researchSource(demo)).toBe('demo');
    expect(planGoal(current, 'CCO', true, 'demo')).toHaveProperty('error');
    expect(planGoal(current, example.smiles, true, 'local')).toMatchObject({
      real: true,
      routeSource: 'local',
    });
    expect(planGoal('研究当前分子，调用内网模型', example.smiles, true, 'local')).toMatchObject({
      routeSource: 'intranet',
    });
  });
});

it('retains the actual response provider in history and never guesses a provider for older transcripts', () => {
  const session = new Map<string, string>();
  vi.stubGlobal('sessionStorage', {
    setItem: (key: string, value: string) => session.set(key, value),
    getItem: (key: string) => session.get(key),
  });
  const thread = emptyThread();
  thread.turns.push({
    id: 't1',
    question: '问题',
    source: '结构',
    kind: 'model',
    provider: 'deepseek',
    answer: { title: '', text: '回答' },
  });
  expect(storeThreads([thread])).toBe(true);
  expect(replyLabel(readThreads()[0].turns[0].provider)).toBe('DeepSeek · 内网生成');
  expect(modelLabel({ provider: 'deepseek', available: true, model: 'DeepSeek' })).toBe('DeepSeek · 内网');
  expect(replyLabel(undefined)).toBe('模型生成');
  expect(replyLabel('local')).toBe('Qwen3 · 本机生成');
});
