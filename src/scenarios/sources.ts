import { EXAMPLES } from '../data/examples';
import { DEMO_ROUTES } from '../data/routes';
import type { InferenceBatch } from '../store/inference-history';
import { moleculeIdentity, productSmiles } from '../lib/chemistry';
import { buildAtlas, type Target, type Rules, type Origin } from './engine';

export const sourceNames: Record<Origin, string> = { examples: '内置演示', demo: '演示历史', api: '模型历史' };
export const examples: Target[] = EXAMPLES.map((ex) => ({
  id: 'preset:' + ex.id,
  resultId: 'v1-' + ex.id,
  origin: 'examples',
  name: ex.name,
  smiles: ex.smiles,
  routes: DEMO_ROUTES[ex.id],
}));
export interface Session {
  ids: string[];
  rules?: Rules;
  focus?: string;
  target?: string;
  title?: string;
  note?: string;
}
export function getTargets(history: InferenceBatch[]) {
  const targets = examples.slice();
  for (const batch of history) {
    if (batch.status !== 'succeeded' || !batch.result) continue;
    const result = batch.result,
      product = result.routes[0]?.nodes.find((n) => n.kind === 'target');
    targets.push({
      id: 'batch:' + batch.id,
      resultId: result.id,
      origin: result.source,
      at: batch.finishedAt ?? batch.startedAt,
      smiles: productSmiles(batch.input),
      name: batch.input.name || product?.name || '自定义目标',
      routes: result.routes,
      adopted: batch.adoptedRouteId,
    });
  }
  return targets;
}

export function chooseTargets(library: Target[], ids: string[]) {
  const chosen = ids.map((id) => library.find((t) => t.id === id));
  if (!chosen.length || !chosen.every((t): t is Target => !!t))
    throw new Error('该批次已不在本机历史中，请重新选择目标。');
  return chosen;
}

// Yield between batches of unique structures for long histories. No remote lookup.
export async function prepareAtlas(
  targets: Target[],
  signal: AbortSignal,
  options: { allowMixedOrigins?: boolean } = {},
) {
  const seen = new Map<string, string>();
  let last = performance.now();
  for (const target of targets)
    for (const route of target.routes)
      for (const node of route.nodes) {
        if (seen.has(node.smiles)) continue;
        seen.set(node.smiles, moleculeIdentity(node.smiles));
        if (performance.now() - last > 12) {
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
          if (signal.aborted) return null;
          last = performance.now();
        }
      }
  if (signal.aborted) return null;
  return buildAtlas(targets, seen, options);
}
