import type { Answer } from './logic';
import { assessMaterial, collectMaterialDemands } from '../workflow/materials';
import { localFields, reviewForm, type FormSession, type Review, type Values } from './form-plan';

export type Proposal = { values: Values; origins: Record<string, string>; excluded: string[] };
export type FormBuffer = {
  text: string;
  issue: string;
  proposal?: Proposal;
  next: boolean;
  expired?: boolean;
  showFields?: boolean;
  query?: string;
};
export const problemText = (e: unknown) => (e instanceof Error ? e.message : '识别未完成，请重试。');

export function included(proposal: Proposal) {
  return Object.fromEntries(
    Object.entries(proposal.values).filter(([id]) => !proposal.excluded.includes(id)),
  );
}

export function combine(
  session: FormSession,
  changes: Values,
  origin: string,
  previous?: Proposal,
): Proposal {
  const values = { ...previous?.values, ...changes };
  const origins = { ...previous?.origins };
  for (const id of Object.keys(changes)) origins[id] = origin;
  const excluded = previous?.excluded.filter((id) => !Object.hasOwn(changes, id)) ?? [];
  const proposal = { values, origins, excluded };
  reviewForm(session, included(proposal));
  return proposal;
}

// A follow-up can update an existing proposal. Keep any separate, unfinished
// text the user was typing in the form. A save request still needs a click.
export function stageInstruction(session: FormSession, previous?: FormBuffer): FormBuffer {
  const raw = session.instruction;
  const current = previous ?? { text: '', issue: '', next: false };
  if (!raw) return current;
  try {
    const changes = localFields(session, raw);
    const derived = /^(?:帮我|请)?(?:根据|按|依据)/.test(raw);
    const proposal = combine(session, changes, derived ? '实验概览' : '你的输入', current.proposal);
    return {
      ...current,
      issue: '',
      text: current.issue && !current.proposal ? '' : current.text,
      next: current.next || /下[一1]步[。！!\s]*$/.test(raw),
      proposal,
    };
  } catch (e) {
    return { ...current, text: [current.text, raw].filter(Boolean).join('\n'), issue: problemText(e) };
  }
}

export const impactPrompt = '这些修改会影响什么？';
export function questionAboutForm(q: string, session: FormSession) {
  const field = session.fields.some((f) =>
    [f.label, ...(f.aliases ?? [])].some((label) => label.length > 1 && q.includes(label)),
  );
  const about =
    /修改|变更|改动|提议|预览|待确认|建议|勾选|本次|当前方案|这次|这些|这几项|改了|会写入|会覆盖|会提交|改前|改后|新值|旧值|原值/.test(
      q,
    );
  const asks =
    /[?？]|多少|什么|为什么|是否|吗$|哪些|哪[个里]|如何|解释|帮我看|确认后|会不会|有没有|还缺|有何|影响|区别|比较|列出/.test(
      q,
    );
  return asks && (field || about || /影响|写到哪里|会下发|还差什么|哪些没填/.test(q));
}

function impact(session: FormSession, review: Review) {
  const { document, stocks } = session.record;
  const edit = review.edit;
  if (edit.kind === 'basic') return '只更新实验基本信息。操作参数、物料记录与已关联的路线保持不变。';
  if (edit.kind === 'stocks') return '只保存手工核对记录并重新计算缺口，不修改需求或企业库存。';
  if (edit.kind === 'save') return '当前没有选中与草稿不同的内容。';
  const next = {
    ...document,
    nodes: document.nodes.map((n) =>
      n.id === edit.nodeId ? { ...n, data: { ...n.data, parameters: edit.parameters } } : n,
    ),
  };
  const before = collectMaterialDemands(document);
  const after = collectMaterialDemands(next);
  const demandSummary = (d: (typeof before)[number]) =>
    JSON.stringify([d.name, d.quantities, d.unknownQuantityCount]);
  const ids = new Map(before.map((d) => [d.id, demandSummary(d)]));
  let changed = 0;
  for (const d of after) {
    if (ids.get(d.id) !== demandSummary(d)) changed++;
    ids.delete(d.id);
  }
  changed += ids.size;
  const shortages = after.filter((d) => assessMaterial(d, stocks[d.id]).status === 'shortage').length;
  return (
    '仅修改当前操作，可一次撤销。' +
    (changed
      ? '有 ' + changed + ' 项物料需求会变化，修改后全流程可判定需补料的共 ' + shortages + ' 项。'
      : '物料需求与流程连接保持不变。') +
    ' 这里仅检查表单，不能据此判断实验结果。'
  );
}

export function previewAnswer(session: FormSession, review: Review | undefined, failure?: string): Answer {
  const blocked = review?.problem || failure;
  const changes = review?.changes ?? [];
  const parts = [blocked, review && impact(session, review), review?.note];
  if (changes.length > 8) parts.push('下方仅列出前 8 项，全部改动可在预览中核对。');
  return {
    title: session.title + ' · ' + (changes.length ? changes.length + ' 项待确认' : '未写入'),
    text: [...parts.filter(Boolean), '只有确认后才写入本地草稿，不下发设备。'].join('\n'),
    rows: changes.slice(0, 8).map((c) => [c.label, (c.before || '未填写') + ' → ' + (c.after || '未填写')]),
  };
}
