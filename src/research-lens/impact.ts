import { validateBundle } from '../evidence/record';
import type { EvidenceBundle, StepEvidence } from '../evidence/types';
import { moleculeIdentity } from '../lib/chemistry';
import { buildSpace } from '../research-space/data';
import type { InferenceBatch } from '../store/inference-history';
import type { ReactionStep, SynthesisNode, SynthesisRoute } from '../types';
import { REVIEW_OPERATION_CODE } from '../workflow/adapter';
import type { ExperimentRecord } from '../workflow/experiment';

export type ImpactSide = 'base' | 'candidate';
export type Selection = { side: ImpactSide; id: string };
export type ImpactMark = 'linked' | 'review' | 'missing';
type Marks = Record<string, ImpactMark>;
export type ImpactOperation = {
  draftId: string;
  draftName: string;
  nodeId: string;
  name: string;
  review: boolean;
  index: number;
};
type Draft = { side: ImpactSide; id: string; name: string; count: number };
export type ImpactSource = {
  origin: 'snapshot' | 'lookup' | 'version';
  draftId?: string;
  draftName?: string;
  step: StepEvidence;
};
export type ImpactStep = {
  side: ImpactSide;
  index: number;
  reaction: ReactionStep;
  inputs: SynthesisNode[];
  output: SynthesisNode;
  operations: ImpactOperation[];
  sources: ImpactSource[];
};
export type ImpactRow = {
  key: string;
  kind: 'shared' | 'changed' | 'removed' | 'added' | 'ambiguous';
  reason: string;
  affected: boolean;
  base?: ImpactStep;
  candidate?: ImpactStep;
};
type AnalysisInput = {
  batch: InferenceBatch;
  base: SynthesisRoute;
  candidate: SynthesisRoute;
  drafts: readonly ExperimentRecord[];
  evidence?: readonly EvidenceBundle[];
  retained?: readonly EvidenceBundle[];
};
export type Impact = {
  base: SynthesisRoute;
  candidate: SynthesisRoute;
  single: boolean;
  demo: boolean;
  rows: ImpactRow[];
  drafts: Draft[];
  unmapped: (ImpactOperation & { side: ImpactSide })[];
  labMarks: Marks;
  evidenceMarks: Marks;
  summary: string;
  stats: Record<ImpactRow['kind'], number> & {
    affectedDrafts: number;
    affectedOperations: number;
    affectedPapers: number;
    affectedPatents: number;
    unmapped: number;
    missingEvidence: number;
    missingExperiments: number;
    upstream: number;
  };
};

export const impactLabels = {
  changed: '反应改变',
  shared: '结构相同',
  removed: '仅参照',
  added: '仅对照',
  ambiguous: '待辨认',
};

function stepsFor(route: SynthesisRoute, side: ImpactSide) {
  const nodes = new Map(route.nodes.map((n) => [n.id, n]));
  return route.reactions.map(
    (reaction, i): ImpactStep => ({
      side,
      index: i + 1,
      reaction,
      inputs: reaction.inputs.map((id) => nodes.get(id)!),
      output: nodes.get(reaction.output)!,
      operations: [],
      sources: [],
    }),
  );
}

// The usual route ID and reaction IDs are only unique within their own
// result. Reuse the same batch, target and review checks as the 3D space.
function associate(input: AnalysisInput, steps: ImpactStep[], single: boolean) {
  const { batch, base, candidate, drafts, evidence = [], retained = [] } = input;
  const result = batch.result;
  const mapped: Draft[] = [];
  const unmapped: Impact['unmapped'] = [];
  if (!result || batch.status !== 'succeeded') return { mapped, unmapped };
  const routes = (single ? [base] : [base, candidate]).filter((route) =>
    result.routes.some(
      (actual) =>
        actual === route || (actual.id === route.id && JSON.stringify(actual) === JSON.stringify(route)),
    ),
  );
  const ids = new Set(routes.map((r) => r.id));
  const relevant = drafts.filter(
    ({ document: { route } }) =>
      route &&
      ids.has(route.routeId) &&
      route.provenance?.batchId === batch.id &&
      route.provenance?.resultId === result.id,
  );
  const graph = relevant.length
    ? buildSpace({ history: [{ ...batch, result: { ...result, routes } }] }, { drafts: relevant })
    : undefined;
  const byStep = {
    base: new Map<string, ImpactStep>(),
    candidate: new Map<string, ImpactStep>(),
  };
  for (const step of steps) byStep[step.side].set(step.reaction.id, step);
  for (const n of graph?.nodes ?? []) {
    if (n.snapshot || n.batchId !== batch.id || !n.document || !n.routeId || !ids.has(n.routeId)) continue;
    const side = n.routeId === base.id ? 'base' : 'candidate';
    const doc = n.document;
    if (n.kind === 'experiment') {
      mapped.push({
        side,
        id: doc.id,
        name: n.label,
        count: doc.nodes.filter((m) => m.data.kind === 'operation').length,
      });
    }
    if (n.kind !== 'operation' || !n.operation) continue;
    const review = n.operation.data.operationCode === REVIEW_OPERATION_CODE;
    const op: ImpactOperation = {
      draftId: doc.id,
      draftName: doc.name || '未命名实验',
      nodeId: n.operation.id,
      name: n.operation.data.operationName,
      review,
      index: n.ordinal ?? 0,
    };
    const step = n.reactionId ? byStep[side].get(n.reactionId) : undefined;
    const prediction = n.operation.data.sourceData?.prediction as { template?: unknown } | undefined;
    if (
      !step ||
      (review &&
        prediction?.template !== undefined &&
        prediction.template !== step.reaction.prediction?.template)
    ) {
      unmapped.push({ ...op, side });
      continue;
    }
    step.operations.push(op);
    if (n.evidence)
      step.sources.push({ origin: 'snapshot', draftId: doc.id, draftName: op.draftName, step: n.evidence });
  }
  if (result.source === 'api')
    for (const bundle of new Set([...evidence, ...retained])) {
      const route = routes.find((r) => r.id === bundle.routeId);
      if (!route) continue;
      const side = route.id === base.id ? 'base' : 'candidate';
      try {
        const safe = validateBundle(
          bundle,
          result.id,
          route.id,
          route.reactions.map((r) => r.id),
        );
        for (const step of safe.steps)
          byStep[side]
            .get(step.reactionId)
            ?.sources.push({ origin: retained.includes(bundle) ? 'version' : 'lookup', step });
      } catch {
        // A late or partially restored response cannot fill a gap in a different comparison.
      }
    }
  return { mapped, unmapped };
}

// The immutable model results can be revisited many times while scrubbing
// between candidates. Reuse canonical identities for point selection as well.
const structureCache = new WeakMap<SynthesisNode, { smiles: string; key: string }>();
function identity(node: SynthesisNode) {
  const cached = structureCache.get(node);
  if (cached?.smiles === node.smiles) return cached.key;
  const key = moleculeIdentity(node.smiles);
  structureCache.set(node, { smiles: node.smiles, key });
  return key;
}

function rowsFor(base: ImpactStep[], candidate: ImpactStep[], single: boolean) {
  const rows: ImpactRow[] = [];
  function add(
    a: ImpactStep | undefined,
    b: ImpactStep | undefined,
    kind: ImpactRow['kind'],
    reason: string,
    affected = kind !== 'shared',
  ) {
    const key = JSON.stringify([a?.reaction.id, b?.reaction.id]);
    rows.push({ key, kind, reason, base: a, candidate: b, affected });
  }
  if (single) {
    for (const a of base) add(a, undefined, 'shared', '本路线反应');
    return rows;
  }
  const groups = (steps: ImpactStep[]) => {
    const map = new Map<string, ImpactStep[]>();
    for (const step of steps) {
      const key = identity(step.output);
      const group = map.get(key) ?? [];
      group.push(step);
      map.set(key, group);
    }
    return map;
  };
  const aGroups = groups(base),
    bGroups = groups(candidate);
  // Sorting makes the traversal order irrelevant. Preserve repeated input
  // structures and their roles; never merge them as a set.
  const signature = (step: ImpactStep, roles = false) =>
    JSON.stringify(
      step.inputs.map((n) => (roles ? JSON.stringify([identity(n), n.kind]) : identity(n))).sort(),
    );
  for (const key of new Set([...aGroups.keys(), ...bGroups.keys()])) {
    const left = aGroups.get(key) ?? [],
      right = bGroups.get(key) ?? [];
    if (!left.length) {
      for (const b of right) add(undefined, b, 'added', '对照路线新增的反应');
      continue;
    }
    if (!right.length) {
      for (const a of left) add(a, undefined, 'removed', '对照路线不含此反应');
      continue;
    }
    if (left.length > 1 || right.length > 1) {
      for (const a of left) add(a, undefined, 'ambiguous', '同一产物有多个步骤，无法唯一配对');
      for (const b of right) add(undefined, b, 'ambiguous', '同一产物有多个步骤，无法唯一配对');
      continue;
    }
    const a = left[0],
      b = right[0];
    const at = a.reaction.prediction?.template,
      bt = b.reaction.prediction?.template;
    if (signature(a) !== signature(b)) add(a, b, 'changed', '产物结构相同，输入结构或数量不同');
    else if ((at === undefined) !== (bt === undefined))
      add(a, b, 'ambiguous', '仅一侧有模板编号，需人工核对');
    else if (at !== bt) add(a, b, 'changed', '输入和产物一致，反应模板不同');
    else if (signature(a, true) !== signature(b, true)) {
      const roles = { starting: '起始原料', intermediate: '中间体', target: '目标' };
      const changes = a.inputs.flatMap((n) => {
        const from = a.inputs.filter((m) => identity(m) === identity(n));
        const to = b.inputs.filter((m) => identity(m) === identity(n));
        if (from.length !== 1 || to.length !== 1 || n.kind === to[0].kind) return [];
        return [n.name + '从' + roles[n.kind] + '变为' + roles[to[0].kind]];
      });
      add(
        a,
        b,
        'shared',
        (changes.length ? changes.slice(0, 2).join('、') : '同结构输入的角色分布发生变化') + '，需复核来源',
        true,
      );
    } else if (a.reaction.name !== b.reaction.name && at === undefined)
      add(a, b, 'ambiguous', '结构一致，反应名称不同且缺少模板，需核对');
    else add(a, b, 'shared', at === undefined ? '输入和产物结构一致' : '输入、产物结构及模板编号一致');
  }
  // A reaction can retain its own signature while a predecessor changed.
  // Follow actual graph edges on each side rather than the display ordering.
  for (const side of ['base', 'candidate'] as const) {
    const consumers = new Map<string, ImpactRow[]>();
    const pending: string[] = [];
    for (const row of rows) {
      const step = row[side];
      if (!step) continue;
      if (row.affected) pending.push(step.output.id);
      for (const n of step.inputs) {
        const list = consumers.get(n.id) ?? [];
        list.push(row);
        consumers.set(n.id, list);
      }
    }
    for (let i = 0; i < pending.length; i++) {
      for (const row of consumers.get(pending[i]) ?? []) {
        if (row.affected) continue;
        row.affected = true;
        row.reason = '上游步骤改变，需复核此处的衔接';
        pending.push(row[side]!.output.id);
      }
    }
  }
  return rows;
}

export function stepsOf(row: ImpactRow) {
  return [row.base, row.candidate].filter((step): step is ImpactStep => !!step);
}

export function papersOf(steps: ImpactStep[]) {
  return [
    ...new Map(
      steps.flatMap((step) =>
        step.sources.flatMap((s) => s.step.papers.map((p) => [p.doi.toLowerCase(), p] as const)),
      ),
    ).values(),
  ];
}
export function patentsOf(steps: ImpactStep[]) {
  return [
    ...new Map(
      steps.flatMap((step) => step.sources.flatMap((s) => s.step.patents.map((p) => [p.id, p] as const))),
    ).values(),
  ];
}
export const hasSources = (step: ImpactStep) =>
  step.sources.some((s) => s.step.papers.length || s.step.patents.length);

function markRows(rows: ImpactRow[], type: 'lab' | 'evidence', single: boolean) {
  const marks: Marks = {};
  for (const row of rows) {
    for (const step of stepsOf(row)) {
      const found = type === 'lab' ? step.operations.length : hasSources(step);
      const flag: ImpactMark = !found
        ? 'missing'
        : row.affected && step.side === 'base'
          ? 'review'
          : 'linked';
      for (const node of [...step.inputs, step.output]) {
        const id = step.side + ':' + node.id;
        // A structure can be the product of one transformation and input to
        // another. Partial coverage must not look like a full match.
        const prior = marks[id];
        marks[id] = prior && prior !== flag ? 'review' : flag;
        if (single) marks['candidate:' + node.id] = marks[id];
      }
    }
  }
  return marks;
}

export function analyzeImpact(input: AnalysisInput): Impact {
  const { batch, base, candidate } = input;
  const single = base.id === candidate.id;
  const left = stepsFor(base, 'base'),
    right = single ? [] : stepsFor(candidate, 'candidate');
  const { mapped: drafts, unmapped } = associate(input, [...left, ...right], single);
  const rows = rowsFor(left, right, single);
  const paired = single ? left : right;
  const requireReview = rows.filter((row) => row.affected && row.base).map((row) => row.base!);
  const stats = {
    shared: 0,
    changed: 0,
    removed: 0,
    added: 0,
    ambiguous: 0,
    affectedDrafts: new Set(requireReview.flatMap((s) => s.operations.map((o) => o.draftId))).size,
    affectedOperations: requireReview.reduce((n, s) => n + s.operations.length, 0),
    affectedPapers: papersOf(requireReview).length,
    affectedPatents: patentsOf(requireReview).length,
    unmapped: unmapped.length,
    missingEvidence: paired.filter((step) => !hasSources(step)).length,
    missingExperiments: paired.filter((step) => !step.operations.length).length,
    upstream: rows.filter((r) => r.affected && r.kind === 'shared').length,
  };
  for (const row of rows) stats[row.kind]++;
  const summary = single
    ? '当前路线共 ' + left.length + ' 步，关联 ' + drafts.length + ' 份实验。'
    : [
        '改变 ' + stats.changed + ' 步',
        '新增 ' + stats.added + ' 步',
        '移除 ' + stats.removed + ' 步',
        stats.upstream ? '上游或角色变化 ' + stats.upstream + ' 步' : '',
        stats.ambiguous ? '待辨认 ' + stats.ambiguous + ' 项' : '',
      ]
        .filter(Boolean)
        .join('，') +
      '。' +
      '需复核 ' +
      stats.affectedDrafts +
      ' 份实验、' +
      stats.affectedOperations +
      ' 个操作或评审、' +
      stats.affectedPapers +
      ' 篇主题论文和 ' +
      stats.affectedPatents +
      ' 件专利。';
  return {
    base,
    candidate,
    single,
    demo: batch.source === 'demo',
    rows,
    drafts,
    unmapped,
    stats,
    summary,
    labMarks: markRows(rows, 'lab', single),
    evidenceMarks: markRows(rows, 'evidence', single),
  };
}

export function selectedRows(impact: Impact, selection?: Selection) {
  if (!selection) return impact.rows;
  const side = impact.single ? 'base' : selection.side;
  const node = impact[side].nodes.find((n) => n.id === selection.id);
  if (!node) return [];
  const ids: Partial<Record<ImpactSide, string>> = { [side]: node.id };
  // For a shared starting material which becomes an intermediate, include
  // the new producing step as well as the neighbour in the original route.
  if (!impact.single) {
    const other = side === 'base' ? 'candidate' : 'base';
    const key = identity(node);
    const find = (s: ImpactSide) => impact[s].nodes.filter((n) => identity(n) === key);
    const otherMatches = find(other);
    if (otherMatches.length === 1 && find(side).length === 1) ids[other] = otherMatches[0].id;
  }
  return impact.rows.filter((row) =>
    stepsOf(row).some(
      (step) => step.output.id === ids[step.side] || step.inputs.some((n) => n.id === ids[step.side]),
    ),
  );
}

function excerpt(text: string, max = 46) {
  return text.length <= max ? text : text.slice(0, max - 1) + '…';
}

function firstFew<T>(items: T[], max: number, describe: (item: T) => string) {
  const result = items.slice(0, max).map(describe).join('、');
  return items.length > max ? result + '等（共 ' + items.length + ' 项）' : result;
}

/** Cite only the records in the selected scope. A question about missing
 * documents should point at the exact reaction labels instead of listing
 * every article on the route again. */
export function describeImpact(impact: Impact, selected?: Selection, question = '') {
  const { single, base, candidate, unmapped } = impact;
  const node = selected && impact[selected.side].nodes.find((n) => n.id === selected.id);
  const rows = [...selectedRows(impact, selected)].sort((a, b) => Number(b.affected) - Number(a.affected));
  const steps = rows.flatMap(stepsOf);
  const ref = (step: ImpactStep) => (step.side === 'base' ? 'A' : 'B') + String(step.index).padStart(2, '0');
  const reviewSteps = new Set(rows.filter((row) => row.affected && row.base).map((r) => r.base));
  const preview = single
    ? excerpt(base.name)
    : 'A · ' + excerpt(base.name, 27) + ' → B · ' + excerpt(candidate.name, 27);
  const context = node ? '「' + excerpt(node.name) + '」关联 ' + rows.length + ' 组反应。' : preview;

  const asksSource = /论文|文献|专利|证据|依据|出处/.test(question);
  const asksLab = /实验|操作|映射|评审/.test(question);
  const asksGap = /缺|未关联|未映射|尚无|没有|待补/.test(question);
  const scarce = steps.filter((s) => !hasSources(s));
  const unlinked = steps.filter((s) => !s.operations.length);
  const gapList = (items: ImpactStep[], label: string) =>
    items.length
      ? label + '的步骤有 ' + firstFew(items, 5, (s) => ref(s) + ' ' + excerpt(s.reaction.name)) + '。'
      : '';
  const gaps = gapList(scarce, '未见可追溯出处');
  const unmappedNote = unmapped.length
    ? '全路线另有 ' +
      unmapped.length +
      ' 项未映射，包括 ' +
      firstFew(unmapped, 2, (op) => '「' + excerpt(op.draftName, 25) + '」' + excerpt(op.name, 22)) +
      '，影响未知。'
    : '';
  const sourceNote = impact.demo ? '演示数据不提供模型文献检索。' : '题录与专利仅供人工复核。';
  if (asksGap) {
    const missing = question.includes('专利')
      ? steps.filter((s) => !patentsOf([s]).length)
      : /论文|题录/.test(question)
        ? steps.filter((s) => !papersOf([s]).length)
        : scarce;
    const label = question.includes('专利')
      ? '无专利记录'
      : /论文|题录/.test(question)
        ? '无论文题录'
        : '未见可追溯出处';
    return [
      context,
      asksSource || !asksLab ? gapList(missing, label) || '各步骤均可查到对应来源记录。' : '',
      asksLab || !asksSource ? gapList(unlinked, '未关联实验') || '各步骤均已有操作映射。' : '',
      asksLab || !asksSource ? unmappedNote : '',
      asksSource || !asksLab ? sourceNote : '',
    ]
      .filter(Boolean)
      .join('\n');
  }

  const ops = steps.flatMap((step) => step.operations.map((op) => ({ step, op })));
  const name = (item: (typeof ops)[number]) =>
    ref(item.step) +
    '「' +
    excerpt(item.op.draftName, 28) +
    '」' +
    excerpt(item.op.name, 28) +
    (reviewSteps.has(item.step) ? '（需复核）' : '');
  const operations = ops.length ? '关联 ' + firstFew(ops, 4, name) + '。' : '未找到明确关联的实验操作。';
  const emptyDrafts = impact.drafts.filter((d) => !d.count);
  const noOperations =
    !node && emptyDrafts.length
      ? '尚未添加操作的实验有 ' + firstFew(emptyDrafts, 3, (d) => excerpt(d.name, 27)) + '。'
      : '';
  const origin = (matches: (step: ImpactStep) => boolean) =>
    firstFew(steps.filter(matches), 3, (s) => ref(s) + (reviewSteps.has(s) ? ' 待复核' : ''));
  const papers = papersOf(steps),
    patents = patentsOf(steps);
  const paperSummary = papers.length
    ? '论文包括 ' +
      firstFew(
        papers,
        3,
        (p) =>
          excerpt(p.title, 60) +
          '（DOI ' +
          p.doi +
          ' · ' +
          origin((s) =>
            s.sources.some((src) => src.step.papers.some((a) => a.doi.toLowerCase() === p.doi.toLowerCase())),
          ) +
          '）',
      ) +
      '。'
    : '';
  const patentSummary = patents.length
    ? '专利包括 ' +
      firstFew(
        patents,
        4,
        (p) =>
          p.id +
          '（' +
          origin((s) => s.sources.some((src) => src.step.patents.some((a) => a.id === p.id))) +
          '）',
      ) +
      '。'
    : '';
  const explanation = rows.slice(0, question ? 2 : 5).map(
    (row) =>
      stepsOf(row)
        .map((s) => ref(s) + ' ' + excerpt(s.reaction.name, 22))
        .join(' → ') +
      ' · ' +
      excerpt(row.reason, 90) +
      '。',
  );
  if (asksLab && !asksSource) {
    const affected = ops.filter((item) => reviewSteps.has(item.step));
    const shortSources = [papers[0] ? 'DOI ' + papers[0].doi : '', patents[0]?.id].filter(Boolean).join('、');
    return [
      context,
      affected.length ? '关联操作有 ' + firstFew(affected, 4, name) + '。' : operations,
      noOperations,
      unmappedNote,
      explanation[0],
      shortSources ? '资料线索包括 ' + shortSources + '。' : '',
      '预览不会改写原实验。',
    ]
      .filter(Boolean)
      .join('\n');
  }
  if (asksSource && !asksLab)
    return [context, paperSummary, patentSummary, gaps, sourceNote].filter(Boolean).join('\n');
  return [
    context,
    node ? '' : impact.summary,
    ...explanation,
    operations,
    noOperations,
    unmappedNote,
    paperSummary,
    patentSummary,
    gaps,
    sourceNote,
    '仅预览，不改写原实验或转移证据。',
  ]
    .filter(Boolean)
    .join('\n');
}
