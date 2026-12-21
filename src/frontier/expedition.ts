import type { Design, Finding, Marks } from './types';
import type { Review } from './book';

// Compare first-generation proposals across directions before following
// their children. Only an explicit model-solved route permits expansion.
export function nextBranch(
  finding: Finding,
  marks: Marks,
  reviews: Review[],
  attempted: Set<string>,
  generation: number,
) {
  return finding.designs
    .filter(
      (d) =>
        !attempted.has(d.id) &&
        (d.generation ?? 1) === generation &&
        !finding.designs.some((child) => child.derivedFrom === d.id) &&
        !reviews.some((r) => r.id === d.id && r.smiles === d.smiles && !r.solved),
    )
    .sort(
      (a, b) =>
        Number(marks[b.id] === 'pin') - Number(marks[a.id] === 'pin') ||
        b.score - a.score ||
        b.sourceIds.length - a.sourceIds.length,
    )[0];
}
export async function reviewDesign(item: Design, signal: AbortSignal): Promise<Review> {
  const { inferRoutes } = await import('../services/inference');
  const r = await inferRoutes(
    { mode: 'molecule', name: '候选结构', smiles: item.smiles },
    { maxSteps: 8, maxRoutes: 5, strategy: 'balanced' },
    { signal, source: 'local' },
  );
  if (r.source !== 'api' || r.routeProvider !== 'local' || !r.model) throw Error('模型结果不完整。');
  return {
    id: item.id,
    smiles: item.smiles,
    routes: r.routes.length,
    solved: r.routes.filter((x) => x.model?.solved).length,
    model: r.model.name,
    at: Date.now(),
  };
}
