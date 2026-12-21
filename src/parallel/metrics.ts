import type { Run } from '../assistant/mission/engine';
import type { SynthesisRoute } from '../types';
import { moleculeIdentity } from '../lib/chemistry';
import type { ParallelBranch, ParallelProject } from './types';

const signatures = new WeakMap<SynthesisRoute, string>();
/** Compare the actual transformations, including repeated inputs. Model template IDs,
 * route IDs and node ordering are not structural changes. */
export function fingerprint(route: SynthesisRoute) {
  const stored = signatures.get(route);
  if (stored) return stored;
  try {
    const labels = new Map(
      route.nodes.map((node) => [node.id, JSON.stringify([node.kind, moleculeIdentity(node.smiles)])]),
    );
    function key(id: string) {
      const value = labels.get(id);
      if (!value) throw Error('无此结构');
      return value;
    }
    const rxns = route.reactions.map((r) => JSON.stringify([key(r.output), r.inputs.map(key).sort()])).sort();
    const value = JSON.stringify([[...labels.values()].sort(), rxns]);
    signatures.set(route, value);
    return value;
  } catch {
    return undefined;
  }
}
export function samePath(a: SynthesisRoute, b: SynthesisRoute) {
  if (a === b) return true;
  const key = fingerprint(a);
  return !!key && key === fingerprint(b);
}
export function coverage(run: Run) {
  const chosen = run.ranking?.chosen,
    bundle = run.bundle;
  const valid =
    bundle &&
    chosen &&
    run.result?.source === 'api' &&
    bundle.resultId === run.result.id &&
    bundle.routeId === chosen.id;
  const ids = new Set(chosen?.reactions.map((r) => r.id));
  const steps = valid ? bundle.steps.filter((s) => ids.has(s.reactionId)) : [];
  const papers = new Set(steps.flatMap((s) => s.papers.map((p) => p.doi.toLowerCase())));
  const patents = new Set(steps.flatMap((s) => s.patents.map((p) => p.id)));
  const covered = new Set(steps.filter((s) => s.patents.length || s.papers.length).map((s) => s.reactionId));
  const exact = new Set(
    steps.filter((s) => s.patents.some((p) => p.match === 'exact')).map((s) => s.reactionId),
  ).size;
  const offline = steps.some((s) => s.literature === 'offline' || s.state === 'unavailable');
  return {
    covered: covered.size,
    total: ids.size,
    papers: papers.size,
    patents: patents.size,
    exact,
    offline,
  };
}
export const finished = (b: ParallelBranch) =>
  b.run.status === 'complete' && !!b.run.ranking?.chosen && !!b.run.draft;
export const statusNames = {
  running: '执行中',
  paused: '已暂停',
  stopped: '已停止',
  complete: '已完成',
  error: '需重试',
  blocked: '受限',
};
export function branchStatus(b: ParallelBranch) {
  if (b.disposition) return b.disposition === 'merged' ? '并入 ' + b.mergedInto : '已淘汰';
  return !b.startedAt
    ? '待启动'
    : b.queued && b.run.status === 'running'
      ? '等待资源'
      : statusNames[b.run.status];
}
export function comparableGroups(branches: ParallelBranch[]) {
  const groups: ParallelBranch[][] = [];
  for (const b of branches) {
    const candidate = b.run.ranking?.chosen;
    if (!candidate) continue;
    const found = groups.find((list) => samePath(list[0].run.ranking!.chosen!, candidate));
    if (found) found.push(b);
    else groups.push([b]);
  }
  return groups;
}
const identifiers = (list: ParallelBranch[]) => list.map((b) => b.id).join('、');
function advantages(list: ParallelBranch[], key: 'score' | 'availability' | 'steps') {
  if (key === 'availability' && new Set(list.map((b) => b.run.result?.model?.stock)).size > 1) return '';
  if (
    key === 'score' &&
    new Set(list.map((b) => JSON.stringify([b.run.result?.model?.name, b.run.result?.model?.version]))).size >
      1
  )
    return '';
  const vals = list.map((b) => b.run.ranking!.chosen![key]);
  if (new Set(vals).size < 2) return '';
  const best = key === 'steps' ? Math.min(...vals) : Math.max(...vals);
  const group = list.filter((b) => b.run.ranking!.chosen![key] === best);
  const label =
    key === 'score'
      ? '评分较高'
      : key === 'steps'
        ? '步骤较少'
        : list.every((b) => b.run.result?.model?.stock)
          ? '参考库命中率较高'
          : '可得性指标较高';
  return (
    identifiers(group) +
    ' ' +
    label +
    '（' +
    best +
    (key === 'steps' ? ' 步' : key === 'availability' ? '%' : ' 分') +
    '）'
  );
}

export const contested = (p: ParallelProject, b: ParallelBranch) =>
  p.council?.pool?.reviews.some(
    (r) => r.branch === b.id && r.revision === b.run.revision && r.verification === 'conflict',
  ) ||
  p.council?.messages
    .slice()
    .reverse()
    .find((m) => m.branch === b.id && m.revision === b.run.revision && m.verification)?.verification ===
    'conflict';
export function comparison(project: ParallelProject) {
  const pool = project.branches.filter((b) => !b.disposition && b.run.status !== 'stopped');
  const done = pool.filter(finished);
  const paths = comparableGroups(done);
  const pending = pool.length - done.length;
  const overlap = paths.filter((group) => group.length > 1).map((g) => identifiers(g) + ' 选中同一路线');
  const points = (['steps', 'score', 'availability'] as const)
    .map((key) => advantages(done, key))
    .filter(Boolean);
  const withBundle = done.filter((b) => b.run.bundle && !coverage(b.run).offline);
  const unavailable = done.filter((b) => b.run.bundle && coverage(b.run).offline);
  const ratios = withBundle.map((b) => {
    const c = coverage(b.run);
    return c.total ? c.covered / c.total : 0;
  });
  if (new Set(ratios).size > 1) {
    const best = Math.max(...ratios);
    points.push(identifiers(withBundle.filter((_, i) => ratios[i] === best)) + ' 有出处的步骤占比较高');
  }
  if (withBundle.length > 1) {
    const matched = withBundle.filter((b) => coverage(b.run).exact > 0);
    const cited = withBundle.filter((b) => coverage(b.run).papers > 0);
    if (matched.length && matched.length !== withBundle.length)
      points.push(identifiers(matched) + ' 有结构匹配专利');
    if (cited.length && cited.length !== withBundle.length)
      points.push(identifiers(cited) + ' 有相关论文题录');
  }
  if (unavailable.length) points.push(identifiers(unavailable) + ' 检索不完整，需补查');
  const text = !done.length
    ? '完成分支后，将按路线步数、评分、原料与依据覆盖情况对照。'
    : [
        ...(done.length === 1 && !pending ? ['当前有一条完成的路线，暂缺其他分支对照'] : []),
        ...overlap,
        ...points,
        done.length > 1 && !points.length ? '未见明确优势，请核对反应和文献适用性' : '',
        pending ? '还有 ' + pending + ' 条分支尚未完成' : '',
      ]
        .filter(Boolean)
        .join('。') + '。';
  const flagged = pool.filter((b) => contested(project, b));
  const notice = flagged.length ? identifiers(flagged) + ' 的复核记录冲突，不参与自动推荐。' : '';
  return { text: notice + text, paths, points, done, pending, overlap };
}

export function compareText(project: ParallelProject) {
  const { text } = comparison(project);
  return (
    text +
    '\n' +
    project.branches
      .map((b) => {
        const run = b.run,
          route = run.ranking?.chosen,
          c = coverage(run);
        const numbers = route
          ? [
              route.name,
              route.steps + ' 步',
              route.score + ' 分',
              (run.result?.model?.stock ? '参考库命中率 ' : '可得性指标 ') + route.availability + '%',
              run.bundle
                ? '有出处 ' +
                  c.covered +
                  '/' +
                  c.total +
                  ' 步，论文 ' +
                  c.papers +
                  ' 篇，专利 ' +
                  c.patents +
                  ' 件，其中 ' +
                  c.exact +
                  ' 步有结构匹配专利' +
                  (c.offline ? '（检索不完整）' : '')
                : run.result?.source === 'demo'
                  ? '演示无检索'
                  : '尚未取证',
            ].join(' · ')
          : (run.error ?? run.logs[run.stage] ?? '暂无候选');
        return b.id + ' · ' + b.name + '（' + branchStatus(b) + '） ' + numbers;
      })
      .join('\n') +
    '\n仅比较模型或示例中的指标。命中率不能证明实时库存，题录数量也不能证明路线可行。'
  );
}
