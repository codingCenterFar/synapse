import { EXAMPLES } from '../data/examples';
import { DEMO_ROUTES } from '../data/routes';
import { moleculeIdentity, productSmiles, validateInput } from '../lib/chemistry';
import type { InferenceOptions, InferenceResult, MoleculeInput, SynthesisRoute } from '../types';

export { validateInput } from '../lib/chemistry';
// Keep the local preview cancellable without simulating a long server round trip.
export const DEMO_DELAY_MS = 1200;
export const INFERENCE_TIMEOUT_MS = 120000;
export const isDemoMode = () => !import.meta.env.VITE_RETRO_API_URL?.trim();

const abortError = () => new DOMException('推理已取消。', 'AbortError');

function delay(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(abortError());
    const onAbort = () => { clearTimeout(timer); reject(abortError()); };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export function validateOptions(options: InferenceOptions) {
  if (!Number.isInteger(options.maxRoutes) || options.maxRoutes < 1 || options.maxRoutes > 200 ||
      !Number.isInteger(options.maxSteps) || options.maxSteps < 1 || options.maxSteps > 20 ||
      !['balanced', 'shortest', 'available'].includes(options.strategy)) {
    throw new Error('推理参数无效，请重新选择路线数量、最大步数和推荐偏好。');
  }
}

function sortAndFilter(routes: SynthesisRoute[], options: InferenceOptions) {
  return routes.filter((route) => route.steps <= options.maxSteps).sort((a, b) => {
    if (options.strategy === 'shortest') return a.steps - b.steps || b.score - a.score;
    if (options.strategy === 'available') return b.availability - a.availability || b.score - a.score;
    return b.score - a.score;
  }).slice(0, options.maxRoutes);
}

function invalidResponse(): never { throw new Error('模型返回的数据格式不完整，请检查接口响应后重试。'); }
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const nonempty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const percentage = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100;

/** Validate the full graph before letting an external response reach the renderer. */
export function validateResult(value: unknown, input: MoleculeInput): InferenceResult {
  if (!isRecord(value) || !nonempty(value.id) || !Array.isArray(value.routes) ||
      value.routes.length > 200 || !nonempty(value.createdAt) || !Number.isFinite(Date.parse(value.createdAt))) invalidResponse();
  const routeIds = new Set<string>();
  const expectedTarget = moleculeIdentity(productSmiles(input));
  for (const route of value.routes) {
    if (!isRecord(route) || !nonempty(route.id) || routeIds.has(route.id) || !nonempty(route.name) ||
        typeof route.description !== 'string' || !percentage(route.score) || !percentage(route.availability) ||
        !nonempty(route.duration) || !Number.isInteger(route.steps) || (route.steps as number) < 1 ||
        !Array.isArray(route.nodes) || !route.nodes.length || route.nodes.length > 1000 ||
        !Array.isArray(route.edges) || route.edges.length > 5000 || !Array.isArray(route.reactions) || route.reactions.length !== route.steps) invalidResponse();
    routeIds.add(route.id);
    const ids = new Set<string>();
    const targets: string[] = [];
    for (const node of route.nodes) {
      if (!isRecord(node) || !nonempty(node.id) || ids.has(node.id) || !nonempty(node.name) ||
          !nonempty(node.smiles) || !['target', 'intermediate', 'starting'].includes(String(node.kind))) invalidResponse();
      ids.add(node.id);
      try {
        const identity = moleculeIdentity(node.smiles);
        if (node.kind === 'target') {
          if (identity !== expectedTarget) invalidResponse();
          targets.push(node.id);
        }
      } catch { invalidResponse(); }
    }
    if (targets.length !== 1) invalidResponse();
    const outgoing = new Map<string, string[]>();
    const incoming = new Map<string, number>();
    const reverse = new Map<string, string[]>();
    ids.forEach((id) => { outgoing.set(id, []); incoming.set(id, 0); reverse.set(id, []); });
    const edgeIds = new Set<string>();
    const graphConnections = new Set<string>();
    for (const edge of route.edges) {
      if (!isRecord(edge) || !nonempty(edge.id) || edgeIds.has(edge.id) || !nonempty(edge.source) ||
          !nonempty(edge.target) || !ids.has(edge.source) || !ids.has(edge.target) || typeof edge.label !== 'string') invalidResponse();
      edgeIds.add(edge.id);
      graphConnections.add(JSON.stringify([edge.source, edge.target]));
      outgoing.get(edge.source)!.push(edge.target);
      reverse.get(edge.target)!.push(edge.source);
      incoming.set(edge.target, incoming.get(edge.target)! + 1);
    }
    // A route is a DAG with every displayed molecule contributing to its target.
    const queue = [...ids].filter((id) => incoming.get(id) === 0);
    let visited = 0;
    while (queue.length) {
      const id = queue.shift()!;
      visited++;
      for (const next of outgoing.get(id)!) {
        incoming.set(next, incoming.get(next)! - 1);
        if (incoming.get(next) === 0) queue.push(next);
      }
    }
    if (visited !== ids.size || outgoing.get(targets[0])!.length) invalidResponse();
    const contributing = new Set<string>();
    const backwards = [...targets];
    while (backwards.length) {
      const id = backwards.pop()!;
      if (contributing.has(id)) continue;
      contributing.add(id);
      backwards.push(...reverse.get(id)!);
    }
    if (contributing.size !== ids.size) invalidResponse();
    const reactionIds = new Set<string>();
    const reactionConnections = new Set<string>();
    for (const reaction of route.reactions) {
      if (!isRecord(reaction) || !nonempty(reaction.id) || reactionIds.has(reaction.id) || !nonempty(reaction.name) ||
          typeof reaction.description !== 'string' || !Array.isArray(reaction.inputs) || !reaction.inputs.length ||
          !reaction.inputs.every((id: unknown) => typeof id === 'string' && ids.has(id)) ||
          !nonempty(reaction.output) || !ids.has(reaction.output)) invalidResponse();
      reactionIds.add(reaction.id);
      if (new Set(reaction.inputs).size !== reaction.inputs.length) invalidResponse();
      for (const source of reaction.inputs) {
        const connection = JSON.stringify([source, reaction.output]);
        if (!graphConnections.has(connection)) invalidResponse();
        reactionConnections.add(connection);
      }
    }
    // The step list and canvas must tell the same story.
    if (reactionConnections.size !== graphConnections.size) invalidResponse();
  }
  return {
    id: value.id,
    input,
    routes: value.routes as SynthesisRoute[],
    source: 'api',
    createdAt: value.createdAt,
    ...(typeof value.notice === 'string' ? { notice: value.notice } : {}),
  };
}

export async function inferRoutes(
  rawInput: MoleculeInput,
  options: InferenceOptions,
  { signal }: { signal?: AbortSignal } = {},
): Promise<InferenceResult> {
  if (signal?.aborted) throw abortError();
  const input = validateInput(rawInput);
  validateOptions(options);
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  let timedOut = false;
  const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, INFERENCE_TIMEOUT_MS);
  try {
    const endpoint = import.meta.env.VITE_RETRO_API_URL?.trim();
    if (endpoint) {
      const submittedInput = input.targetSmiles ? {
        smiles: [...input.smiles.split('>').slice(0, 2), input.targetSmiles].join('>'),
        mode: input.mode,
        name: input.name,
      } : input;
      const response = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input: submittedInput, options }), signal: controller.signal,
      });
      if (!response.ok) throw new Error(`模型服务暂时不可用（HTTP ${response.status}），请稍后重试。`);
      const result = validateResult(await response.json(), input);
      if (controller.signal.aborted) throw abortError();
      return { ...result, routes: sortAndFilter(result.routes, options) };
    }
    const identity = moleculeIdentity(productSmiles(input));
    const example = EXAMPLES.find((item) => moleculeIdentity(item.smiles) === identity);
    if (!example) {
      throw new Error('当前为演示模式，支持阿司匹林、苯、对乙酰氨基酚和布洛芬。请载入示例，或连接真实模型后推理自定义结构。');
    }
    await delay(DEMO_DELAY_MS, controller.signal);
    if (controller.signal.aborted) throw abortError();
    return {
      id: `demo-${crypto.randomUUID()}`,
      input: { ...input, name: example.name },
      routes: sortAndFilter(structuredClone(DEMO_ROUTES[example.id] ?? []), options),
      source: 'demo', createdAt: new Date().toISOString(),
      notice: '预置路线仅用于演示交互。评分与原料可得性均为示例值，未调用真实模型，也未验证实验可行性。',
    };
  } catch (error) {
    if (timedOut) throw new Error('模型响应超过 120 秒，请稍后重试或检查模型服务。');
    if (controller.signal.aborted) throw abortError();
    if (error instanceof TypeError) throw new Error('无法连接模型服务，请检查网络、接口地址与跨域设置。');
    if (error instanceof SyntaxError) throw new Error('模型返回了无效 JSON，请检查接口响应后重试。');
    throw error;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', onAbort);
  }
}
