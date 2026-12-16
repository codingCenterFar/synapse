import { productSmiles } from '../../lib/chemistry';
import { queryRoutes, type RouteSort } from '../../routes/graph-utils';
import { blankRules, buildAtlas, condition, scanImpact, scopes, solve, type Mode } from '../../scenarios/engine';
import type { InferenceResult, SynthesisRoute } from '../../types';
import { hasExperimentName } from '../../workflow/experiment';
import { assessMaterial, collectMaterialDemands, demandLabel } from '../../workflow/materials';
import type { WorkflowDocument, WorkflowNode } from '../../workflow/types';
import { validateWorkflow } from '../../workflow/validation';

export type Preference = 'shortest' | 'available' | 'score';
export type Constraint = { name: string; mode: Mode };
export type Comparison = { route: SynthesisRoute; note: string };
export type Risk = { name: string; lost: number };
export interface Ranked {
  ranked: SynthesisRoute[];
  chosen?: SynthesisRoute;
  blocked: SynthesisRoute[];
  explanation: string;
  comparisons: Comparison[];
  /** Additional losses if each precursor were excluded from all stages, one at a time. */
  risks: Risk[];
}

const preferences: Record<Preference, { sort: RouteSort; rule: string }> = {
  shortest: { sort: 'steps', rule: '优先步数少，其次评分高，仍相同则保留原顺序' },
  available: { sort: 'availability', rule: '优先原料可得性高，其次评分高，仍相同则保留原顺序' },
  score: { sort: 'score', rule: '优先综合评分高，同分保留原顺序' },
};

export const hasReference = (result?: InferenceResult) => result?.source === 'api' && !!result.model?.stock;
export const availabilityLabel = (result?: InferenceResult) =>
  hasReference(result) ? '参考库命中率' : result?.source === 'api' ? '可得性（接口指标）' : '可得性';

/** Evaluate a single inference batch. Only an explicit, eligible route may override the top rank. */
export function analyze(
  result: InferenceResult,
  preference: Preference,
  constraint?: Constraint,
  preferredId?: string,
  limit?: number,
): Ranked {
  if (!Object.hasOwn(preferences, preference)) throw new Error('请选择有效的路线排序方式。');
  if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1)) throw new Error('步数上限应为正整数。');
  const atlas = buildAtlas([
    {
      id: 'batch:' + result.id,
      resultId: result.id,
      origin: result.source,
      name: result.input.name || '当前目标',
      smiles: productSmiles(result.input),
      routes: result.routes,
    },
  ]);
  let rules = { ...blankRules(), limit: limit ?? null };
  const restrictions: string[] = [];
  if (constraint) {
    const name = constraint.name.trim();
    if (!name || !Object.hasOwn(scopes, constraint.mode)) throw new Error('请输入前体名称并选择有效的限制方式。');
    const matches = atlas.substances.filter((s) => [s.name, ...s.aliases].some((alias) => alias.trim() === name));
    if (!matches.length) throw new Error('本批次未找到前体「' + name + '」，请核对名称。');
    if (matches.length > 1) throw new Error('前体「' + name + '」对应多个结构，请改用唯一的别名。');
    rules = condition(rules, matches[0].key, constraint.mode);
    restrictions.push('「' + name + '」' + scopes[constraint.mode]);
  }
  if (limit !== undefined) restrictions.push('最多 ' + limit + ' 步');
  const { groups } = solve(atlas, rules);
  const { passing, verdicts } = groups[0];
  const { sort } = preferences[preference];
  const rule =
    preference === 'available' && result.source === 'api'
      ? '优先' + availabilityLabel(result) + '高，其次评分高，仍相同则保留原顺序'
      : preferences[preference].rule;
  // Match the ordering and tie breaks already visible in the route browser.
  const ranked = queryRoutes(
    passing.map((candidate) => candidate.route),
    {
      query: '',
      filter: 'all',
      sort,
      page: 1,
      pageSize: passing.length,
    },
  ).items;
  const rejected = verdicts.filter((v) => v.conflicts.length > 0);
  const blocked = rejected.map((v) => v.candidate.route);
  const chosen = preferredId === undefined ? ranked[0] : ranked.find((route) => route.id === preferredId);
  if (preferredId !== undefined && !chosen) {
    if (blocked.some((route) => route.id === preferredId)) throw new Error('指定路线受当前限制阻挡，请重新选择。');
    throw new Error('本批次中没有这条指定路线。');
  }
  const summary =
    (restrictions.length ? restrictions.join('、') + '。' : '') +
    (result.source === 'demo' ? '演示' : result.model ? '模型预测' : '接口') +
    '候选共 ' +
    atlas.total +
    ' 条，符合条件 ' +
    ranked.length +
    ' 条。';
  const explanation =
    summary +
    (chosen
      ? rule + '。' + (preferredId === undefined ? '首选' : '已按你的选择指定') + '「' + chosen.name + '」。'
      : atlas.total
        ? '没有满足全部条件的路线。'
        : '本次没有返回候选。');
  const comparisons: Comparison[] = ranked.map((route, index) => ({
    route,
    note:
      '第 ' +
      (index + 1) +
      ' 位 · ' +
      route.steps +
      ' 步 · ' +
      route.score +
      ' 分 · ' +
      availabilityLabel(result) +
      ' ' +
      route.availability +
      '%',
  }));
  for (const { candidate, conflicts } of rejected) {
    comparisons.push({ route: candidate.route, note: '受阻 · ' + conflicts.map((c) => c.text).join('、') });
  }
  const risks = scanImpact(atlas, groups, 'exclude')
    .filter((hit) => hit.lostRoutes > 0)
    .map((hit) => ({ name: hit.substance.name, lost: hit.lostRoutes }));
  return { ranked, chosen, blocked, explanation, comparisons, risks };
}

export type Material = { name: string; code: string; demand: string; status: string };
export interface Audit {
  operations: WorkflowNode[];
  materials: Material[];
  errors: number;
  warnings: number;
  notes: string[];
}

/** A document contains demands but no stock records. Preserve unknowns and any existing reaction links. */
export function audit(document: WorkflowDocument): Audit {
  const operations = document.nodes.filter((node) => node.data.kind === 'operation');
  const issues = validateWorkflow(document);
  const missingName = !hasExperimentName(document.name);
  const warnings = issues.filter((issue) => issue.severity === 'warning').length;
  const errors = issues.length - warnings + Number(missingName);
  const notes: string[] = missingName ? ['实验名称尚未完成，请在基本信息中填写明确名称。'] : [];
  const names = new Map(document.nodes.map((node) => [node.id, node.data.operationName]));
  for (const issue of issues) {
    const name = issue.nodeId && names.get(issue.nodeId);
    notes.push(name ? name + ' · ' + issue.message : issue.message);
  }
  const materials = collectMaterialDemands(document).map((demand) => ({
    name: demand.name,
    code: demand.code,
    demand: demandLabel(demand),
    status: assessMaterial(demand).label,
  }));
  if (materials.length) notes.push('仅核对草稿中的物料需求，库存需另行核对。');
  if (document.route) {
    const unmapped = operations.filter((node) => !node.data.reactionId).length;
    if (unmapped) notes.push('有 ' + unmapped + ' 个操作尚未关联具体反应。');
  }
  return { operations, materials, errors, warnings, notes };
}
