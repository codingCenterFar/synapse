import { Molecule } from 'openchemlib';
import type { InferenceResult, SynthesisRoute } from '../../types';
import type { WorkflowDocument } from '../../workflow/types';
import { scopes } from '../../scenarios/engine';
import { REVIEW_OPERATION_CODE } from '../../workflow/adapter';
import {
  analyze,
  availabilityLabel,
  hasReference,
  type Ranked,
  type Audit,
  type Constraint,
} from './analysis';
import { preferenceNames, scopeNames } from './engine';
import type { Goal } from './intent';
import type { ConditionRole, EvidenceBundle, Patent, StepEvidence } from '../../evidence/types';
import { readEvidence, validateBundle } from '../../evidence/record';

/** The controller supplies a single revision. No transcript, storage or workspace access. */
export interface Evidence {
  goal: Goal;
  result?: InferenceResult;
  ranking?: Ranked;
  draft?: WorkflowDocument;
  audit?: Audit;
  progress: string;
  focus?: { name: string; smiles: string; formula?: string };
  bundle?: EvidenceBundle;
  error?: string;
  preferred?: number;
  agentPick?: number;
  exploration?: number;
  selectedOperation?: string;
  measurement?: string;
  revision: number;
}

const predicted = (e: Evidence) => (e.result ? e.result.source === 'api' : !!e.goal.real);

// Never carry a demo template, or an audit of another choice, into a live
// prediction summary while the new review is still being assembled.
function currentReview(e: Evidence): Evidence {
  if (!predicted(e) || (!e.draft && !e.audit)) return e;
  const { draft, ranking, result, audit } = e;
  if (!draft || !result || !ranking?.chosen || draft.route?.routeId !== ranking.chosen.id)
    return { ...e, draft: undefined, audit: undefined };
  const operations = draft.nodes.filter((n) => n.data.kind === 'operation');
  const linked =
    operations.length > 0 &&
    operations.every(
      (node) =>
        node.data.operationCode === REVIEW_OPERATION_CODE &&
        node.data.sourceData?.resultId === result.id &&
        node.data.sourceData.routeId === ranking.chosen!.id,
    );
  if (!linked) return { ...e, draft: undefined, audit: undefined };
  if (
    audit &&
    (audit.operations.length !== operations.length ||
      audit.operations.some((op, i) => op.id !== operations[i].id))
  )
    return { ...e, audit: undefined };
  return e;
}

const routePending = (e: Evidence) =>
  e.goal.scope === 'structure'
    ? '本轮只观察分子结构，未检索路线。'
    : !e.result
      ? '当前还没有候选结果。'
      : !e.result.routes.length
        ? '本次没有返回候选路线。'
        : !e.ranking
          ? '已取得 ' + e.result.routes.length + ' 条候选，尚未完成筛选。'
          : '没有符合当前限制的路线。';
const labPending = (e: Evidence) =>
  e.goal.scope !== 'full'
    ? '本轮任务不包含实验编排。'
    : e.draft
      ? (predicted(e) ? '路线评审草稿' : '参考草稿') + '已生成，尚未完成核对。'
      : e.ranking && !e.ranking.chosen
        ? '没有符合条件的路线，未生成实验草稿。'
        : '尚未生成实验草稿。';
function source(e: Evidence) {
  const input = e.goal.target.id === 'custom' ? '用户输入的分子结构' : '内置示例分子';
  if (!e.result) return input;
  if (e.result.source === 'demo') return '内置演示候选';
  const model = e.result.model;
  return (
    (e.goal.target.id === 'custom' ? input + ' · ' : '') +
    ((e.result.routeProvider ?? e.goal.routeSource) === 'intranet' ? '内网路线服务 · ' : '') +
    (model ? '模型预测 · ' + model.name + ' ' + model.version : '逆合成接口候选')
  );
}
const method = (e: Evidence) => {
  const m = e.result?.source === 'api' ? e.result.model : undefined;
  return m ? '数据集 ' + m.dataset + ' · 参考库 ' + m.stock + ' · 推理耗时 ' + m.elapsedMs + ' ms' : '';
};
const boundary = '评分与可得性只用于比较当前候选，不能推断实验成功率或实际库存。';
const structureBoundary = '三维构象由本地计算生成，未核验实验结构。';
function caveat(e: Evidence) {
  if (e.goal.scope === 'structure') return structureBoundary;
  if (!predicted(e)) return boundary;
  return (
    '模型预测未经实验验证，评分不能解释为成功率。' +
    (hasReference(e.result)
      ? '命中率只表示起始结构在参考库中的覆盖比例。未命中的起始节点仍待展开或核查来源。'
      : '未提供参考库命中记录。') +
    '实际库存未知。'
  );
}
function coverage(e: Evidence, r: SynthesisRoute) {
  if (!hasReference(e.result) || !r.model) return r.availability + '%';
  return r.availability + '%（' + r.model.matched + '/' + r.model.total + '）';
}
function missing(e: Evidence) {
  const r = e.ranking?.chosen;
  if (!hasReference(e.result) || !r?.model || r.model.solved) return '';
  const unresolved = r.nodes.filter(
    (n) => n.kind === 'starting' && 'referenceStock' in n && n.referenceStock === false,
  );
  const count = r.model.total - r.model.matched;
  const names = unresolved.length === count ? '（' + unresolved.map((n) => n.name).join('、') + '）' : '';
  return '选定路线有 ' + count + ' 个起始结构未命中' + names + '，仍待展开或核查来源。';
}
function attribution(e: Evidence) {
  const r = e.ranking?.chosen;
  const hit = hasReference(e.result) && r ? '选定路线的参考库命中率为 ' + coverage(e, r) + '。' : '';
  return [source(e), method(e)].filter(Boolean).join(' · ') + '。' + hit + missing(e) + caveat(e);
}

function moleculeLabel(item: NonNullable<Evidence['focus']>) {
  let formula = item.formula;
  if (!formula && item.smiles) {
    try {
      formula = Molecule.fromSmiles(item.smiles).getMolecularFormula().formula;
    } catch {
      // Preserve the displayed name and SMILES without guessing a formula.
    }
  }
  return [item.name, formula, item.smiles].filter(Boolean).join(' · ');
}

function priority(e: Evidence) {
  const preferred =
    e.agentPick !== undefined
      ? '智能体选定原始第 ' + e.agentPick + ' 条，'
      : e.preferred !== undefined
        ? '指定原始第 ' + e.preferred + ' 条，'
        : e.exploration !== undefined
          ? '自动探索原始第 ' + e.exploration + ' 条，'
          : '';
  return (
    preferred +
    (e.goal.scope === 'structure' ? settings(e.goal) : '优先' + preference(e) + '，' + limits(e.goal))
  );
}
const preference = (e: Evidence) =>
  e.goal.preference === 'available' && predicted(e)
    ? availabilityLabel(e.result)
    : preferenceNames[e.goal.preference];
const limits = (goal: Goal) =>
  [
    goal.limit === undefined ? '未额外限制步数' : '最多 ' + goal.limit + ' 步',
    goal.constraint ? '「' + goal.constraint.name + '」' + scopes[goal.constraint.mode] : '未限制前体',
  ].join('，');
const settings = (g: Goal) => '只观察结构' + (g.element ? '，高亮 ' + g.element : '');

// The conversational ordinal never refers to a position after ranking or filtering.
function name(e: Evidence, route: SynthesisRoute) {
  const n = e.result?.routes.findIndex((r) => r.id === route.id) ?? -1;
  return (n < 0 ? '' : '第 ' + (n + 1) + ' 条') + '「' + route.name + '」';
}

function status(e: Evidence, r: SynthesisRoute) {
  if (!e.ranking) return '待筛选';
  if (e.ranking.chosen?.id === r.id) return '本轮选定';
  if (e.ranking.ranked.some((x) => x.id === r.id)) return '符合条件';
  return e.ranking.comparisons.find((c) => c.route.id === r.id)?.note ?? '受阻';
}

const metrics = (e: Evidence, r: SynthesisRoute) =>
  r.steps + ' 步 · ' + r.score + ' 分 · ' + availabilityLabel(e.result) + ' ' + coverage(e, r);
const detail = (e: Evidence, r: SynthesisRoute) => name(e, r) + ' · ' + metrics(e, r) + ' · ' + status(e, r);
const alternative = (e: Evidence) => e.ranking?.ranked.find((r) => r.id !== e.ranking?.chosen?.id);

function decision(e: Evidence) {
  const { result, ranking, preferred } = e;
  const r = ranking?.chosen;
  if (!result || !r) return e.error || ranking?.explanation || routePending(e);
  const basis = name(e, r) + '，' + metrics(e, r) + '。' + ranking.explanation;
  const top = ranking.ranked[0];
  if (!top) return basis;
  if (top.id === r.id) {
    return (
      basis + (preferred && result.routes[preferred - 1]?.id === r.id ? '你的指定与默认排序首选一致。' : '')
    );
  }
  const position = ranking.ranked.findIndex((item) => item.id === r.id) + 1;
  return (
    basis +
    '按默认排序，' +
    name(e, top) +
    (e.exploration ? '排在首位，自动探索的路线排第 ' : '排在首位，当前指定路线排第 ') +
    position +
    ' 位。' +
    difference(e, top, r)
  );
}

function obstruction(e: Evidence) {
  const { result, goal, preferred, error } = e;
  const lines: string[] = error ? [error] : [];
  let ranking = e.ranking;
  // A failed manual override can prevent the controller from publishing a
  // ranking. Recheck eligibility without making a replacement selection.
  if (!ranking && result && preferred && error) {
    try {
      ranking = analyze(result, goal.preference, goal.constraint, undefined, goal.limit);
    } catch {
      return error;
    }
  }
  if (!ranking || !result) return error || routePending(e);
  if (!ranking.blocked.length)
    return error || (ranking.ranked.length ? '当前没有因限制而受阻的路线。' : routePending(e));
  lines.push('共 ' + ranking.blocked.length + ' 条受阻，' + ranking.ranked.length + ' 条符合条件。');
  const blocked = new Set(ranking.blocked.map((route) => route.id));
  const notes = new Map(ranking.comparisons.map((item) => [item.route.id, item.note]));
  result.routes.forEach((route, index) => {
    if (!blocked.has(route.id)) return;
    const prefix = preferred === index + 1 ? '指定的' : '';
    lines.push(prefix + name(e, route) + ' · ' + (notes.get(route.id) ?? '不符合当前限制'));
  });
  return lines.join('\n');
}

function difference(e: Evidence, a: SynthesisRoute, b: SynthesisRoute) {
  const delta = (value: number, unit: string) =>
    value === 0
      ? '相同'
      : (value > 0 ? '增加 ' : '减少 ') + Number(Math.abs(value).toPrecision(12)) + ' ' + unit;
  return (
    '从' +
    name(e, a) +
    '换到' +
    name(e, b) +
    '，步数' +
    delta(b.steps - a.steps, '步') +
    '，评分' +
    delta(b.score - a.score, '分') +
    '，' +
    availabilityLabel(e.result) +
    delta(b.availability - a.availability, '个百分点') +
    '。'
  );
}

// Goals use 1–12 for step limits and the demo set currently has three candidates.
// Reject malformed tokens in full rather than reducing, for example, “1001” to “1”.
function count(token: string) {
  if (/^\d+$/.test(token)) return Number(token);
  const digits = '零一二三四五六七八九';
  const parts = /^(?:([一二三四五六七八九])?(十))?([一二三四五六七八九])?$/.exec(token.replace('两', '二'));
  if (!parts) return NaN;
  return (parts[2] ? 10 * digits.indexOf(parts[1] || '一') : 0) + digits.indexOf(parts[3] || '零');
}

function compare(e: Evidence, q: string) {
  if (!e.result?.routes.length) return routePending(e);
  const list = e.result.routes;
  const ordinals = [...q.matchAll(/第([+负.\d零一二两三四五六七八九十百千-]+)/g)].map(([, token]) =>
    count(token),
  );
  if (ordinals.some((n) => !list[n - 1])) return '请使用原始候选编号 1 到 ' + list.length + '。';
  if (ordinals.length > 2) return '请指定要比较的两条原始候选编号。';
  const [first, second] = ordinals.map((n) => list[n - 1]);
  const swap = /换|改用|另一条|其他路线|备选/.test(q);
  const comparison = /比较|对比|差别|区别|差异|相比|相差/.test(q);
  if (first && !second && !comparison && !swap) {
    if (/为什么|为何|理由|依据|原因/.test(q) && first.id === e.ranking?.chosen?.id) return decision(e);
    return detail(e, first) + '。';
  }
  const a = second ? first : (e.ranking?.chosen ?? (swap ? undefined : list[0]));
  if (!a) return routePending(e);
  const b = second ?? first ?? alternative(e) ?? (!e.ranking && !swap ? list[1] : undefined);
  if (!b)
    return '目前没有另一条符合条件的路线。' + (e.ranking?.blocked.length ? '其余候选均受当前条件限制。' : '');
  if (a.id === b.id) return '两个编号指向同一条路线。' + detail(e, a) + '。';
  return [detail(e, a), detail(e, b), difference(e, a, b) + '仅作比较，未切换路线。'].join('\n');
}

function simulate(e: Evidence, q: string) {
  const buy = /不能外购|不能采购|不可外购|不外购|不采购|无法采购|无法外购|断供|缺货|买不到/;
  const exclude = /全程排除|完全排除|排除|禁用|禁止使用/;
  const limit = q.match(
    /(?:上限(?:改为|设为|为)?|最多|不超过|限制在|至多)([+负.\d零一二两三四五六七八九十百千-]+)步/,
  );
  if (!buy.test(q) && !exclude.test(q) && !limit) return null;
  if (!e.result?.routes.length) return routePending(e);
  if (buy.test(q) && exclude.test(q)) return '每次可试算一种前体限制。请分别询问不能外购或全程排除。';
  let constraint: Constraint | undefined = e.goal.constraint;
  let stepLimit = e.goal.limit;
  if (limit) {
    stepLimit = count(limit[1]);
    if (!Number.isInteger(stepLimit) || stepLimit < 1 || stepLimit > 12)
      return '步数上限请使用 1 到 12 的整数。';
  }
  if (buy.test(q) || exclude.test(q)) {
    // Isolate the full name. A substring could point at a different precursor.
    const token = q
      .replace(limit?.[0] ?? '', '')
      .replace(buy, '')
      .replace(exclude, '')
      .replace(/^(?:那|如果|假设|假如|要是|若|把|让|将|当|前体|原料|改成|改为)+/, '')
      .replace(
        /(?:会怎样|会怎么样|怎么办|会如何|如何|有什么影响|还能选哪条|(?:还剩|会剩|还剩下)(?:几|多少)条(?:路线|候选|路)?|呢|了|的话|[？?！!。,.，])+$/,
        '',
      )
      .replace(/[「」“”]/g, '');
    const subject = /^(它|该前体|这个前体)$/.test(token) ? e.goal.constraint?.name : token;
    if (!subject) return '请说明要试算的前体名称。';
    constraint = { name: subject, mode: buy.test(q) ? 'buy' : 'exclude' };
  }
  try {
    const trial = analyze(e.result, e.goal.preference, constraint, undefined, stepLimit);
    const replacement =
      e.goal.constraint && e.goal.constraint.name !== constraint?.name ? '替换原前体限制，' : '';
    const count = e.ranking
      ? '符合条件的路线由 ' + e.ranking.ranked.length + ' 条变为 '
      : '符合条件的路线有 ';
    const pick = trial.chosen ? '按偏好排序，首选' + name(e, trial.chosen) + '。' : '本批次无解。';
    return (
      '仅试算，' +
      replacement +
      limits({ ...e.goal, constraint, limit: stepLimit }) +
      '。' +
      count +
      trial.ranked.length +
      ' 条。' +
      pick +
      '当前任务未更改。'
    );
  } catch (error) {
    return error instanceof Error ? error.message : '试算未完成，请核对条件。';
  }
}

function risks(e: Evidence, count: number) {
  if (!e.ranking?.ranked.length) return routePending(e);
  if (!e.ranking.risks.length) return '当前候选没有可供扫描的前体依赖。';
  return (
    '分别全程排除下列前体，减少的候选数不能相加。\n' +
    e.ranking.risks
      .slice(0, count)
      .map(
        (r) =>
          r.name +
          ' · 减少 ' +
          r.lost +
          ' 条' +
          (r.lost === e.ranking!.ranked.length ? '，将无可选路线' : ''),
      )
      .join('\n')
  );
}

function equipment(e: Evidence) {
  if (!e.draft) return labPending(e);
  const items = e.draft.nodes.filter((n) => n.data.kind === 'operation');
  const selected =
    items.find((n) => n.id === e.selectedOperation) ??
    items.find(
      (n) => n.data.operationCode === e.selectedOperation || n.data.operationName === e.selectedOperation,
    );
  if (predicted(e)) {
    const selectedReview = selected
      ? '当前聚焦「' + selected.data.operationName + '」，对应模型反应 ' + selected.data.reactionId + '。'
      : '当前共有 ' + items.length + ' 个路线评审节点。';
    return selectedReview + '这里只核对模型预测的结构关系。未分配设备，反应条件、用量与库存均待核实。';
  }
  if (!selected) return '当前未定位具体设备。参考流程有 ' + items.length + ' 项操作，未连接实体设备。';
  const parent = e.draft.nodes.find((n) => n.id === selected.parentId && n.data.kind === 'platform');
  return (
    '当前聚焦「' +
    selected.data.operationName +
    '」' +
    (parent ? '，归属「' + parent.data.operationName + '」' : '') +
    '。设备画面用于示意，未读取真实运行状态。'
  );
}

const auditSummary = (a: Audit) =>
  a.operations.length +
  (a.operations.some((op) => op.data.operationCode === REVIEW_OPERATION_CODE)
    ? ' 项路线评审，'
    : ' 项操作，') +
  a.errors +
  ' 个错误，' +
  a.warnings +
  ' 个提醒，' +
  a.materials.length +
  ' 项物料需求。';
const materials = (a: Audit) =>
  a.materials.map((m) => [m.name, m.code, m.demand, m.status].filter(Boolean).join(' · '));
const measurement = (e: Evidence) =>
  e.measurement ? '本轮选择为 ' + e.measurement + '，数值仅对应当前计算构象。' : '当前尚未记录原子测距。';

const roleNames: Record<ConditionRole, string> = { solvent: '溶剂', catalyst: '催化剂', reagent: '试剂' };
const modelState = { ok: '已返回预测', weak: '弱证据', empty: '未找到可用邻例', unavailable: '模型不可用' };
const tableSource = 'USPTO_Condition train.csv';
const rowIndex = '数据行从 1 开始，不含表头。';
const evidenceLimit =
  '专利条目与模型预测均须人工审核。温度、用量、时间、收率和适用性均未核实，不能据此直接开展实验。';

function experimentEvidence(e: Evidence): EvidenceBundle | undefined {
  const route = e.ranking?.chosen;
  if (e.result?.source !== 'api' || !route || !e.result.routes.some((r) => r.id === route.id)) return;
  const bundle = e.bundle ?? (e.draft && readEvidence(e.draft));
  if (!bundle) return;
  try {
    return validateBundle(
      bundle,
      e.result.id,
      route.id,
      route.reactions.map((r) => r.id),
    );
  } catch {
    return;
  }
}

function gaps(step: StepEvidence) {
  const notes: string[] = [];
  const exact = step.patents.filter((p) => p.match === 'exact');
  if (!exact.length) notes.push(step.patents.length ? '仅有类似专利，未找到精确匹配' : '未取得专利依据');
  else if (exact.every((p) => !Object.keys(p.conditions).length)) notes.push('精确匹配记录中未列条件组分');
  if (step.state !== 'ok') notes.push('条件模型 · ' + modelState[step.state]);
  if (!step.predictions.length) notes.push('未提供预测组分');
  return notes;
}

function patentLabel(p: Patent, markdown: boolean) {
  const id = markdown ? '[' + p.id + '](https://patents.google.com/patent/' + p.id + '/en)' : p.id;
  const kind = p.match === 'exact' ? '精确匹配专利' : '结构类似专利';
  const fields = (Object.keys(roleNames) as ConditionRole[])
    .filter((role) => p.conditions[role])
    .map((role) => roleNames[role] + ' ' + (markdown ? md(p.conditions[role]!) : p.conditions[role]));
  const score = p.match === 'analog' ? ' · 相似度 ' + Number((p.similarity * 100).toFixed(1)) + '%' : '';
  return (
    kind +
    ' ' +
    id +
    ' · ' +
    tableSource +
    ' 第 ' +
    p.row +
    ' 行' +
    score +
    ' · ' +
    (fields.join('，') || '未列条件组分')
  );
}

function evidenceLines(step: StepEvidence, markdown = false) {
  const escape = (s: string) => (markdown ? md(s) : s);
  const rows: string[] = [];
  for (const p of [...step.patents].sort((a, b) => Number(b.match === 'exact') - Number(a.match === 'exact')))
    rows.push(patentLabel(p, markdown));
  if (!step.patents.length) rows.push('专利记录 · 暂无可用条目');
  rows.push(
    '条件模型 · ' +
      escape(step.model) +
      ' · ' +
      modelState[step.state] +
      ' · ' +
      step.neighbors +
      ' 个独立专利邻例',
  );
  for (const p of step.predictions)
    rows.push(
      '模型预测 · ' +
        roleNames[p.role] +
        ' ' +
        escape(p.value) +
        ' · ' +
        p.support +
        ' 项专利支持（' +
        p.sources.join('、') +
        '）',
    );
  if (!step.predictions.length) rows.push('模型预测 · 暂无结果');
  if (step.papers.length) {
    rows.push('主题相关论文 · 仅提供题录，不能作为操作证据');
    for (const p of step.papers)
      rows.push(escape(p.title) + ' · DOI ' + (markdown ? '\u0060' + p.doi + '\u0060' : p.doi));
  } else
    rows.push(step.literature === 'offline' ? '本地论文题录暂不可用。' : '本地题录中未检索到主题相关论文。');
  const missing = gaps(step);
  rows.push(
    '数据缺口 · ' + (missing.length ? missing.join('，') + '。' : '仍需核对专利原文、结构匹配和实验条件。'),
  );
  return rows;
}

function answerStep(e: Evidence, q: string): string | null {
  if (
    !/实验依据|实验方案|评审方案|预测条件|条件预测|专利|论文|文献|题录|DOI|USPTO|证据|类似反应|匹配记录|条件.*(?:来源|哪里)|哪些步骤.*(?:缺|不足)|第.+步.*(?:依据|条件)/i.test(
      q,
    )
  )
    return null;
  if (!predicted(e)) return '本轮没有模型实验依据。演示候选不能用作专利记录或条件预测的来源。';
  const bundle = experimentEvidence(e);
  if (!bundle) return '当前路线尚未取得与各步反应匹配的实验依据，暂不能引用专利、论文或预测条件。';
  return stepReply(bundle, q, e.ranking!.chosen!.reactions, e.draft, e.selectedOperation);
}

export function answerDraftEvidence(doc: WorkflowDocument, q: string, selectedId?: string | null) {
  if (
    !/实验依据|实验方案|评审方案|预测条件|条件预测|专利|论文|文献|题录|DOI|USPTO|证据|类似反应|匹配记录|条件.*(?:来源|哪里)|第.+步.*(?:依据|条件)/i.test(
      q,
    )
  )
    return null;
  const bundle = readEvidence(doc);
  if (!bundle || !doc.route) return '当前草稿没有与所选路线匹配的检索记录，不能从其它草稿借用条件或来源。';
  return stepReply(
    bundle,
    q.normalize('NFKC').replace(/\s+/g, ''),
    doc.route.reactions,
    doc,
    selectedId ?? undefined,
  );
}

function stepReply(
  bundle: EvidenceBundle,
  q: string,
  reactions: { name: string }[],
  draft?: WorkflowDocument,
  selectedId?: string,
) {
  if (/第[\d一二三四五六七八九十]+条/.test(q)) return '实验依据仅对应本轮选定路线，请按反应步骤编号提问。';
  const requests = [
    ...q.matchAll(
      /(?:第([+负.\d零一二两三四五六七八九十百千-]+)步|步骤([+负.\d零一二两三四五六七八九十百千-]+))/g,
    ),
  ];
  if (requests.length > 1) return '请指定单个步骤，或询问各步实验依据。';
  const index = requests[0]?.[1] ?? requests[0]?.[2];
  const selected = draft?.nodes.find(
    (n) => n.data.kind === 'operation' && (n.id === selectedId || n.data.operationName === selectedId),
  );
  const focus = /这一步|当前步骤|这步|所选步骤|选中.*反应/.test(q);
  const number = index
    ? count(index)
    : focus
      ? bundle.steps.findIndex((step) => step.reactionId === selected?.data.reactionId) + 1
      : undefined;
  if (number !== undefined && !bundle.steps[number - 1])
    return '请指定当前路线中的步骤编号，范围是 1 到 ' + bundle.steps.length + '。';
  const lines: string[] = [];
  const shortage = /证据不足|依据不足|缺口|证据薄弱|缺少.*(?:依据|证据)|证据弱/.test(q);
  bundle.steps.forEach((step, i) => {
    if (number !== undefined && number !== i + 1) return;
    const heading = '第 ' + (i + 1) + ' 步 · ' + reactions[i].name;
    if (shortage) {
      const issues = gaps(step);
      if (issues.length) lines.push(heading + ' · ' + issues.join('，'));
    } else if (number === undefined && bundle.steps.length > 1 && !/每步|各步|所有|逐步/.test(q)) {
      const exact = step.patents.filter((p) => p.match === 'exact').length;
      const sources = step.patents
        .map((p) => (p.match === 'exact' ? '精确 ' : '类似 ') + p.id + '（第 ' + p.row + ' 行）')
        .join('、');
      lines.push(
        heading +
          ' · 精确匹配 ' +
          exact +
          ' 项，结构类似 ' +
          (step.patents.length - exact) +
          ' 项。' +
          (sources || '暂无专利记录。') +
          ' · 条件模型 ' +
          step.model +
          '（' +
          modelState[step.state] +
          '）',
      );
      if (/预测条件|条件预测/.test(q))
        lines.push(
          ...step.predictions.map(
            (p) => roleNames[p.role] + '候选 ' + p.value + ' · 支持来源 ' + p.sources.join('、'),
          ),
        );
      if (/论文|文献|题录|DOI/i.test(q)) lines.push(...step.papers.map((p) => p.title + ' · DOI ' + p.doi));
    } else lines.push(heading, ...evidenceLines(step));
  });
  if (!lines.length)
    lines.push((number === undefined ? '各步均' : '该步') + '有直接匹配及模型记录，仍需复核原始资料。');
  if (!shortage) lines.push(tableSource + ' · ' + rowIndex + '论文仅作主题线索，预测源自专利邻例。');
  lines.push(evidenceLimit);
  return lines.join('\n');
}

function evidenceReport(e: Evidence): string[] {
  if (e.result?.source !== 'api' || !e.ranking?.chosen) return [];
  const bundle = experimentEvidence(e);
  if (!bundle)
    return e.goal.scope === 'full'
      ? ['', '## 实验评审方案', '', '本轮未取得完整且与各步骤匹配的依据，不能据此判断实验条件。']
      : [];
  const lines = [
    '',
    '## 实验评审方案',
    '',
    '专利条目来自 ' + tableSource + '。' + rowIndex + '精确匹配和结构类似分开列示，模型预测仅汇总邻例支持。',
    '',
    '> ' + evidenceLimit,
  ];
  bundle.steps.forEach((step, i) => {
    const reaction = e.ranking!.chosen!.reactions[i];
    lines.push(
      '',
      '### 第 ' + (i + 1) + ' 步 · ' + md(reaction.name),
      '',
      '反应记录 ' + md(step.reactionId) + ' · 检索时间 ' + md(step.retrievedAt),
      '',
      ...evidenceLines(step, true).map((line) => '- ' + line),
    );
  });
  return lines;
}

/** Only answer read requests that are grounded in this revision. Commands belong to the controller. */
export function answerEvidence(e: Evidence, q: string): string | null {
  e = currentReview(e);
  q = q.trim().normalize('NFKC').replace(/\s+/g, '');
  const question =
    /如果|假设|假如|要是|会怎样|会如何|为什么|为何|什么|哪个|哪些|哪条|如何|怎么|几条|吗|呢|[?？]/.test(q);
  if (!q || /导出|下载|暂停|继续执行|停止|重跑|保留到|重新开始/.test(q)) return null;
  const evidence = answerStep(e, q);
  if (evidence) return evidence;
  // A briefing should preserve the actual selection, even after a manual
  // override or undo. Never infer feasibility from a ranking score.
  if (/介绍|概括|总结|汇报|简述/.test(q) && /当前研究|当前的研究|本次|本轮|任务|这次|这轮|研究结果/.test(q)) {
    const target = e.goal.target.name;
    const pick = e.ranking?.chosen;
    if (e.goal.scope === 'structure')
      return '本轮使用' + source(e) + '观察' + target + '的结构，分子式为 ' + e.goal.target.formula + '。';
    if (!pick || !e.result) return '本轮研究的目标是' + target + '。' + routePending(e);
    const why = e.agentPick
      ? '按分支策略复核后'
      : e.preferred
        ? '按你的指定'
        : '按' +
          preference(e) +
          '优先的规则' +
          (e.exploration ? '，在主指标相同的候选中优先探索不同结构' : '');
    return (
      '本轮用' +
      source(e) +
      '比较了' +
      target +
      '的 ' +
      e.result.routes.length +
      ' 条路线，' +
      why +
      '选定' +
      name(e, pick) +
      (e.draft ? (predicted(e) ? '并生成待核对的路线评审草稿' : '并生成参考草稿') : '') +
      '，实际实验可行性尚未验证。'
    );
  }
  if (
    !question &&
    /改用|采用|更换|换成|切换|改成|调整|选择|改为|取消|解除|高亮|选第|开始研究|全程排除|不能外购/.test(q)
  )
    return null;
  if (
    /受阻|卡住|哪里出错|为什么失败|哪一步失败|为什么无解|中断原因|为什么.*被排除|哪些.*被排除/.test(q) &&
    !/如果|假如|假设|要是|会怎样|会如何/.test(q)
  )
    return obstruction(e);
  if (question) {
    const trial = simulate(e, q);
    if (trial) return trial;
  }
  if (/进度|做到哪|做到了哪|到哪一步|进行到|现在在做|当前阶段|当前步骤|什么阶段/.test(q))
    return '第 ' + e.revision + ' 版 · ' + e.goal.target.name + ' · ' + e.progress + '。';
  if (/默认排序|默认首选|手动指定|为什么.*指定|指定.*依据/.test(q)) return decision(e);
  if (
    /数据来源|真实数据|演示数据|成功率|分子来源|结构来源|什么模型|哪个模型|参考库|覆盖率|命中率|未命中|没命中|训练数据|数据集|推理耗时/.test(
      q,
    )
  )
    return attribution(e);
  if (/当前限制|当前条件|限制条件|约束|什么限制|哪些限制|步数上限|当前偏好|筛选条件|排序规则/.test(q))
    return priority(e) + '。';
  if (/当前目标|研究目标|研究对象|目标分子/.test(q)) return moleculeLabel(e.goal.target);
  if (/当前分子|这个分子|选中.*分子|当前节点|当前结构|分子式是什么|查看结构/.test(q))
    return moleculeLabel(e.focus ?? e.goal.target);
  if (/测距|当前距离|所选原子|选中的原子/.test(q)) return measurement(e);
  if (/当前设备|哪个设备|哪台设备|当前操作|所选操作|选中.*设备|当前平台|当前评审|评审节点/.test(q))
    return equipment(e);
  if (/物料|材料记录|待核对|库存|缺货|补料|缺口/.test(q)) {
    if (!e.audit) return labPending(e);
    if (!e.audit.materials.length) return '当前草稿尚无明确的物料需求记录。';
    return (
      (predicted(e) ? '物料来自选定预测路线的起始结构。结构标识仅用于本草稿。' : '核对结果来自参考草稿。') +
      '库存未知，不能推算缺口。\n' +
      materials(e.audit).join('\n')
    );
  }
  if (/草稿|缺失参数|参数检查|校验结果|几个错误|核对结果|反应映射/.test(q))
    return e.audit ? [auditSummary(e.audit), ...e.audit.notes.slice(0, 5)].join('\n') : labPending(e);
  if (
    /风险在哪里|风险最高|什么风险|哪些风险|最大风险|依赖|瓶颈|关键前体|最关键|断供风险|风险点|主要风险/.test(
      q,
    )
  )
    return risks(e, 5);
  if (
    /比较|对比|差别|区别|差异|换另|换一条|另一条|其他路线|备选路线|第.{1,10}条/.test(q) &&
    /第|这两条|候选|路线|换另|换一条|另一条/.test(q)
  )
    return compare(e, q);
  if (
    /为什么.*选|为何.*选|选.*原因|选择依据|选了哪|推荐理由|推荐哪|为什么.*这条|当前路线|选中路线|为什么.*推荐|为何.*推荐|为什么无解|研究结论/.test(
      q,
    )
  )
    return decision(e);
  if (/几条路线|多少条|候选列表|有哪些路线|哪些候选|哪些路线|候选有哪些/.test(q))
    return e.result?.routes.length
      ? [
          '原始候选共 ' + e.result.routes.length + ' 条。',
          ...e.result.routes.slice(0, 8).map((r) => detail(e, r)),
        ].join('\n')
      : routePending(e);
  return null;
}

/** Model input is deliberately assembled from an allow-list instead of serialized task state. */
export function evidenceText(e: Evidence): string {
  e = currentReview(e);
  const { target } = e.goal;
  const bundle = experimentEvidence(e);
  const rows = [
    '仅限当前研究任务第 ' + e.revision + ' 版。' + e.progress,
    attribution(e),
    ...(bundle
      ? [
          '本轮实验评审有 ' +
            bundle.steps.length +
            ' 个步骤，其中 ' +
            bundle.steps.filter((s) => gaps(s).length).length +
            ' 步存在证据缺口。主题论文不作为操作证据。' +
            evidenceLimit,
        ]
      : []),
    priority(e) + '。',
    '研究目标 · ' + moleculeLabel(target) + ' · ' + scopeNames[e.goal.scope],
    ...(e.focus ? ['当前分子 · ' + moleculeLabel(e.focus)] : []),
    ...(e.error || e.ranking?.blocked.length ? [obstruction(e)] : []),
    decision(e),
    measurement(e),
    equipment(e),
    e.audit ? auditSummary(e.audit) : labPending(e),
    ...(e.audit ? materials(e.audit).slice(0, 5) : []),
    ...(e.result?.routes ?? []).slice(0, 6).map((r) => detail(e, r)),
    ...(e.ranking ? [risks(e, 3)] : []),
  ];
  return [...new Set(rows)].join('\n').slice(0, 1600);
}

function md(value: string) {
  return value.replace(/[\r\n\t]+/g, ' ').replace(/([\\`*_[\]<>#|!])/g, '\\$1');
}

/** Current-revision Markdown, with conclusions before supporting data and explicit gaps. */
export function report(e: Evidence): string {
  e = currentReview(e);
  const { goal, result, ranking, audit } = e;
  const { target } = goal;
  // Never attribute a measurement on a precursor to the research target.
  const onTarget = !e.focus || e.focus.smiles === target.smiles;
  const lines = [
    '# ' + md(target.name) + ' · 研究报告',
    '',
    'Synapse Studio · 第 ' + e.revision + ' 版 · ' + scopeNames[goal.scope] + ' · ' + md(e.progress),
    '',
    '## 研究结论',
    '',
    md(
      goal.scope === 'structure'
        ? target.name + ' 的分子式为 ' + target.formula + '。' + (onTarget ? measurement(e) : '')
        : decision(e),
    ),
  ];
  const backup = alternative(e);
  if (ranking?.chosen && backup && ranking.ranked[0]?.id === ranking.chosen.id)
    lines.push('', md(difference(e, ranking.chosen, backup)));
  if (audit) lines.push('', md(auditSummary(audit)));
  lines.push(
    '',
    '## 目标与范围',
    '',
    '- ' + md(target.name) + ' · ' + md(target.formula),
    '- SMILES · ' + md(target.smiles),
    '- ' + md(priority(e)),
    '- 来源 · ' + md(source(e)) + (result ? ' · ' + md(result.id) + ' · ' + md(result.createdAt) : ''),
  );
  if (method(e)) lines.push('- ' + md(method(e)));
  if (missing(e)) lines.push('- ' + md(missing(e)));
  if (goal.scope !== 'structure' && onTarget && e.measurement) lines.push('- ' + md(measurement(e)));
  if (result?.routes.length) {
    lines.push(
      '',
      '## 路线比较',
      '',
      '编号沿用原始候选列表，筛选和排序不会改变编号。',
      '',
      '| 编号 | 路线 | 步数 | 评分 | ' + availabilityLabel(result) + ' | 判断 |',
      '| ---: | --- | ---: | ---: | ---: | --- |',
    );
    result.routes.forEach((r, i) =>
      lines.push(
        '| ' +
          (i + 1) +
          ' | ' +
          md(r.name) +
          ' | ' +
          r.steps +
          ' | ' +
          r.score +
          ' | ' +
          coverage(e, r) +
          ' | ' +
          md(status(e, r)) +
          ' |',
      ),
    );
    if (ranking?.risks.length) {
      lines.push('', '## 单点依赖', '');
      risks(e, 5)
        .split('\n')
        .forEach((text, i) => lines.push((i ? '- ' : '') + md(text)));
    }
  }
  lines.push(...evidenceReport(e));
  if (goal.scope === 'full') {
    lines.push('', predicted(e) ? '## 路线评审与物料核对' : '## 实验与物料核对', '');
    if (!audit) lines.push(md(labPending(e)));
    else {
      lines.push(
        predicted(e)
          ? '评审节点与模型反应逐一关联，连线只记录结构依赖。未分配设备，反应条件和用量待核实。'
          : '参考草稿中的操作记录不代表已验证的反应步骤。',
      );
      if (audit.operations.length)
        lines.push(
          '',
          ...audit.operations.map(
            (op) =>
              '- ' +
              md(op.data.operationName) +
              ' · ' +
              (op.data.reactionId
                ? predicted(e)
                  ? '反应 ' +
                    md(op.data.reactionId) +
                    ' · ' +
                    (op.data.parameters.reviewStatus === 'checked' ? '记录已核对' : '待核对')
                  : '有反应关联记录'
                : '未关联具体反应'),
          ),
        );
      if (audit.materials.length) {
        lines.push(
          '',
          predicted(e) ? '| 起始物料 | 结构标识 | 需求 | 状态 |' : '| 物料 | 编码 | 需求 | 状态 |',
          '| --- | --- | --- | --- |',
        );
        for (const m of audit.materials)
          lines.push('| ' + [m.name, m.code || '未填写', m.demand, m.status].map(md).join(' | ') + ' |');
      }
      if (audit.notes.length) lines.push('', '### 待复核事项', '', ...audit.notes.map((n) => '- ' + md(n)));
    }
  }
  lines.push(
    '',
    '---',
    '',
    '> ' +
      (goal.scope === 'structure'
        ? structureBoundary
        : caveat(e) + '未验证实验可行性，未连接设备或下发实验任务。'),
    '',
  );
  return lines.join('\n');
}
