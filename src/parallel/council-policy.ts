import { decision, type Run } from '../assistant/mission/engine';
import { retrieveEvidence } from '../evidence/client';
import type { EvidenceBundle } from '../evidence/types';
import { moleculeIdentity } from '../lib/chemistry';
import type { SynthesisRoute } from '../types';
import { samePath } from './metrics';
import { measures, type Metric, type Member } from './council-types';
import type { ParallelBranch, Strategy, ParallelProject } from './types';

import type { Consult } from './study-model';
import { memberRequest } from './multi';
import { redact } from './council';

export const basis = (m: Member): Strategy =>
  m.primary === 'steps' ? 'shortest' : m.primary === 'stock' ? 'available' : 'score';
export const formula = (m: Member) =>
  measures[m.primary] + ' ' + m.weight + '% + ' + measures[m.secondary] + ' ' + (100 - m.weight) + '%';
export const needsIndex = (m: Member) =>
  [m.primary, m.secondary].some((k) => ['coverage', 'papers', 'support', 'exact'].includes(k));
const structures = (r: SynthesisRoute, starting = false) =>
  new Set(
    r.nodes
      .filter((n) => (starting ? n.kind === 'starting' : n.kind !== 'target'))
      .map((n) => moleculeIdentity(n.smiles)),
  );
function novelty(route: SynthesisRoute, refs: SynthesisRoute[]) {
  if (!refs.length) return 0;
  const inputs = structures(route);
  return Math.min(
    ...refs.map((other) => {
      const next = structures(other);
      return (
        1 - [...inputs].filter((x) => next.has(x)).length / Math.max(1, new Set([...inputs, ...next]).size)
      );
    }),
  );
}
const percent = (n: number) => Math.round(n * 1000) / 10 + '%';
export function scores(
  r: SynthesisRoute,
  bundle: EvidenceBundle | undefined,
  refs: SynthesisRoute[],
): Record<Metric, number> {
  const steps = bundle?.steps ?? [];
  const count = Math.max(1, r.reactions.length);
  return {
    score: r.score / 100,
    stock: r.availability / 100,
    steps: 1 / Math.max(1, r.steps),
    coverage: steps.filter((s) => s.patents.length || s.papers.length).length / count,
    exact: steps.filter((s) => s.patents.some((p) => p.match === 'exact')).length / count,
    papers: steps.filter((s) => s.papers.length).length / count,
    support: steps.filter((s) => s.state === 'ok').length / count,
    simplicity: 1 / Math.max(1, structures(r, true).size),
    diversity: novelty(r, refs),
  };
}
export function weighted(values: Record<Metric, number>, m: Member) {
  return (values[m.primary] * m.weight + values[m.secondary] * (100 - m.weight)) / 100;
}
export function useRecipe(b: ParallelBranch, m?: Member) {
  return !!m && b.run.stage === 'rank' && b.run.preferred === undefined && b.run.agentPick === undefined;
}
// Weights never bypass hard constraints. At most five queries, on one index
// slot, and only the winning route's bundle is attached to the review draft.
export async function rankRecipe(
  branch: ParallelBranch,
  m: Member,
  peers: ParallelBranch[],
  signal: AbortSignal,
  lookup = retrieveEvidence,
  independent?: { project: ParallelProject; consult: Consult },
  eligible?: (route: SynthesisRoute, bundle?: EvidenceBundle) => boolean,
): Promise<{ run: Run; bundle?: EvidenceBundle; independent?: ParallelBranch['independent'] }> {
  const { run } = branch;
  const { ranked } = decision(run),
    result = run.result!;
  if (!ranked.length) return { run };
  const others = peers.flatMap((b) =>
    b.id !== branch.id && !b.disposition && b.run.status !== 'stopped' && b.run.ranking?.chosen
      ? [b.run.ranking.chosen]
      : [],
  );
  const refs = independent || !others.length ? [ranked[0]] : others;
  const candidates = branch.parentId
    ? ranked.filter((r) => !others.some((prev) => samePath(prev, r)))
    : ranked;
  const pool = candidates.length ? candidates : ranked;
  const items = [];
  for (const route of pool) {
    signal.throwIfAborted();
    const bundle = needsIndex(m) ? await lookup(result, route, signal) : undefined;
    signal.throwIfAborted();
    const values = scores(route, bundle, refs);
    items.push({ route, bundle, values, value: weighted(values, m) });
  }
  items.sort((a, b) => b.value - a.value || b.route.score - a.route.score);
  let selection = (eligible && items.find((item) => eligible(item.route, item.bundle))) || items[0],
    note: ParallelBranch['independent'];
  if (independent) {
    const { project, consult } = independent;
    const choices = items.map((item) => {
      const index = result.routes.indexOf(item.route) + 1;
      const r = item.route,
        steps = item.bundle?.steps;
      const sources = steps
        ? '，有出处 ' +
          steps.filter((s) => s.patents.length || s.papers.length).length +
          '/' +
          steps.length +
          ' 步，结构匹配专利覆盖 ' +
          steps.filter((s) => s.patents.some((x) => x.match === 'exact')).length +
          '/' +
          steps.length +
          ' 步，论文题录 ' +
          new Set(steps.flatMap((s) => s.papers.map((p) => p.doi))).size +
          ' 篇'
        : '，选路后检索来源';
      return {
        id: 'Path' + index,
        label:
          '候选 ' +
          index +
          ' · ' +
          r.steps +
          ' 步，评分 ' +
          r.score +
          ' 分，原料可得性 ' +
          r.availability +
          '%' +
          sources +
          '，' +
          measures[m.primary] +
          ' ' +
          percent(item.values[m.primary]) +
          '，' +
          measures[m.secondary] +
          ' ' +
          percent(item.values[m.secondary]) +
          '，加权 ' +
          percent(item.value),
      };
    });
    const opinion = await memberRequest(
      project,
      m,
      {
        phase: 'independent',
        question: redact(project.director?.instruction ?? project.goal.text, project).slice(0, 1800),
        summary:
          '目标 ' +
          run.goal.target.name +
          '。你的职责是' +
          m.role +
          '，' +
          m.brief +
          '。本次按「' +
          m.strategy +
          '」评估，' +
          formula(m) +
          '。仅使用本批次已满足硬性限制的候选。不能假定库存或实验成功。',
        choices,
      },
      consult,
      signal,
    );
    selection = items[choices.findIndex((x) => x.id === opinion.choice)];
    note = {
      model: opinion.model,
      text: opinion.text,
      withheld: opinion.withheld,
      index: result.routes.indexOf(selection.route) + 1,
    };
  }
  const { route, bundle, values, value } = selection;
  const message =
    [
      note ? '由 ' + note.model + ' 独立评估并选择候选 ' + note.index : '',
      formula(m),
      pool.length +
        ' 条候选，所选两项归一值分别为 ' +
        percent(values[m.primary]) +
        '、' +
        percent(values[m.secondary]),
      '加权值 ' + percent(value) + '，不表示成功率',
      pool.length < ranked.length ? '衍生分支已排除其他分支的相同路径' : '',
      items.some((x) => x.bundle?.steps.some((s) => s.state === 'unavailable' || s.literature === 'offline'))
        ? '部分检索不可用，缺失项未加分'
        : '',
    ]
      .filter(Boolean)
      .join('。') + '。';
  return {
    independent: note,
    run: { ...run, agentPick: result.routes.indexOf(route) + 1, selectionNote: message },
    bundle,
  };
}
