import { decision, type Run } from '../assistant/mission/engine';
import { retrieveEvidence } from '../evidence/client';
import type { EvidenceBundle } from '../evidence/types';
import { moleculeIdentity } from '../lib/chemistry';
import type { SynthesisRoute } from '../types';
import { samePath } from './metrics';
import type { ParallelBranch } from './types';

const structures = (route: SynthesisRoute) =>
  new Set(route.nodes.filter((n) => n.kind !== 'target').map((n) => moleculeIdentity(n.smiles)));
function distance(route: SynthesisRoute, others: SynthesisRoute[]) {
  const a = structures(route);
  return Math.min(
    ...others.map((r) => {
      const b = structures(r);
      return 1 - [...a].filter((s) => b.has(s)).length / Math.max(new Set([...a, ...b]).size, 1);
    }),
  );
}
function support(bundle: EvidenceBundle) {
  const n = Math.max(1, bundle.steps.length);
  return [
    bundle.steps.filter((s) => s.patents.length || s.papers.length).length / n,
    bundle.steps.filter((s) => s.patents.some((p) => p.match === 'exact')).length / n,
    bundle.steps.filter((s) => s.papers.length).length / n,
    bundle.steps.filter((s) => s.state === 'ok').length / n,
  ];
}
function bySupport(a: number[], b: number[]) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return b[i] - a[i];
  return 0;
}
export function extendedPolicy(b: ParallelBranch) {
  return (
    b.run.stage === 'rank' &&
    !b.run.preferred &&
    !b.run.agentPick &&
    (b.strategy === 'diverse' || b.strategy === 'evidence')
  );
}
// Both policies run only inside the validated candidates of this exact batch.
// The selected evidence is consumed directly. Never attach an alternative's bundle.
export async function resolvePolicy(
  b: ParallelBranch,
  peers: ParallelBranch[],
  signal: AbortSignal,
  lookup = retrieveEvidence,
): Promise<{ run: Run; bundle?: EvidenceBundle }> {
  const { run } = b;
  const result = run.result!;
  const { ranked } = decision(run);
  if (!ranked.length) return { run };
  if (b.strategy === 'diverse') {
    const routes = peers
      .filter((p) => p.id !== b.id && !p.disposition && p.run.status !== 'stopped')
      .flatMap((p) => (p.run.ranking?.chosen ? [p.run.ranking.chosen] : []));
    const refs = routes.length ? routes : [ranked[0]];
    const scores = ranked
      .map((route) => ({ route, novel: !refs.some((r) => samePath(r, route)), dist: distance(route, refs) }))
      .sort((a, b) => Number(b.novel) - Number(a.novel) || b.dist - a.dist);
    const { route, dist } = scores[0];
    return {
      run: {
        ...run,
        agentPick: result.routes.indexOf(route) + 1,
        selectionNote:
          '与' +
          (routes.length ? '已选路径' : '评分首选') +
          '比较非目标结构集合，优先探索不同转化。最小结构差异 ' +
          Math.round(dist * 100) +
          '%（Jaccard 距离）。',
      },
    };
  }
  const records = [];
  for (const route of ranked) {
    signal.throwIfAborted();
    const bundle = await lookup(result, route, signal);
    signal.throwIfAborted();
    records.push({ route, bundle, metrics: support(bundle) });
  }
  records.sort((a, b) => bySupport(a.metrics, b.metrics));
  const { route, bundle } = records[0];
  const n = bundle.steps.filter((s) => s.patents.some((p) => p.match === 'exact')).length;
  return {
    bundle,
    run: {
      ...run,
      agentPick: result.routes.indexOf(route) + 1,
      selectionNote:
        '逐步检索 ' +
        records.length +
        ' 条可行候选，按有出处、结构匹配、论文题录和条件支持的步骤占比排序。选中路径 ' +
        n +
        '/' +
        bundle.steps.length +
        ' 步有结构匹配专利。',
    },
  };
}
