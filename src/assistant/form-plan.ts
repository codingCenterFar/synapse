import type { Scope, ToolPage } from './bridge';
import type { FormInput } from './form-types';
import {
  hasExperimentName,
  metadataLimits,
  type ExperimentMetadata,
  type ExperimentRecord,
  type ReviewedEdit,
} from '../workflow/experiment';
import { assessMaterial, collectMaterialDemands } from '../workflow/materials';
import type { WorkflowNode } from '../workflow/types';
import { validateWorkflow } from '../workflow/validation';
import { looksLikeAssignment, parseAssignments } from './form-parse';
import { parameterInputs, prepareParameters } from './form-parameters';
import { stockInputs, prepareStocks } from './form-stocks';

type WorkflowPage = Extract<ToolPage, { view: 'workflow' }>;
type EditablePage = WorkflowPage & { form: NonNullable<WorkflowPage['form']> };

/** A catalog specimen or an inactive experiment is never an editing capability. */
export function formPage(page?: ToolPage): EditablePage | undefined {
  const target = page?.view === 'space' ? page.formPage : page;
  if (target?.view !== 'workflow' || !target.form) return;
  if (
    page?.view === 'space' &&
    (page.level !== 'equipment' ||
      page.document !== target.document ||
      !page.operationId ||
      page.operationId !== target.selected ||
      target.step !== 2 ||
      target.form.gallery ||
      page.projectId?.startsWith('catalog:') ||
      !target.document.nodes.some((n) => n.id === page.operationId && n.data.kind === 'operation'))
  )
    return;
  return target as EditablePage;
}
export type Values = Record<string, string>;
export interface FormSession {
  record: ExperimentRecord;
  step: number;
  selected?: string | null;
  gallery: boolean;
  node?: WorkflowNode;
  kind: 'basic' | 'parameters' | 'stocks';
  title: string;
  fields: FormInput[];
  instruction: string;
  galleryNote?: boolean;
}
export interface Review {
  changes: { id: string; label: string; before: string; after: string; path?: string }[];
  edit: ReviewedEdit;
  problem?: string;
  note?: string;
}

function basicFields(metadata: ExperimentMetadata): FormInput[] {
  return [
    {
      id: 'name',
      label: '实验名称',
      aliases: ['实验名', '实验标题'],
      required: true,
      value: hasExperimentName(metadata.name) ? metadata.name : '',
    },
    { id: 'owner', label: '负责人', aliases: ['实验负责人', '负责人员'], value: metadata.owner },
    { id: 'project', label: '所属项目', aliases: ['项目名称', '项目编号'], value: metadata.project },
    { id: 'purpose', label: '实验目的', aliases: ['研究目的'], value: metadata.purpose },
    { id: 'notes', label: '补充备注', aliases: ['实验备注', '说明备注'], value: metadata.notes },
  ];
}

const draftRequest =
  /^(?:帮我|请)?(?:根据|按|依据)(?:当前)?(?:实验|路线|流程|草稿)(?:内容)?(?:起草|生成|补全|填写)(?:实验)?(?:基本信息|名称和目的)$/;
const formOnly =
  /^(?:请|帮我|麻烦|给我|智能|自动|直接|一下|填写|填好|填表|填|提交|保存|核对|检查|预览|当前|这个|的|并|然后|进入|下[一1]步|吧|表单|基本信息|实验信息|实验草稿|草稿|参数表|参数|物料表|核料|[，。！!、,\s])+$/;
const saveIntent = /(保存|提交)/;
export function saveOnly(text: string) {
  return formOnly.test(text) && saveIntent.test(text);
}

/** Captures references, not just timestamps. Nothing here mutates or serializes the live draft. */
export function formSession(scope: Scope, instruction = '', force = false): FormSession | undefined {
  const p = formPage(scope.page);
  if (!p || scope.loading) return;
  const record = { document: p.document, metadata: p.form.metadata, stocks: p.stocks };
  const basic = basicFields(record.metadata);
  const basicRequest =
    scope.view !== 'space' &&
    (draftRequest.test(instruction) ||
      /实验名称|实验名|负责人|所属项目|项目编号|补充备注|实验备注|实验目的|基本信息/.test(instruction));
  const selected = p.document.nodes.find((n) => n.id === p.selected && n.data.kind === 'operation');
  const node = p.step === 2 && !p.form.gallery && !basicRequest ? selected : undefined;
  const kind = node ? 'parameters' : p.step === 3 && !basicRequest ? 'stocks' : 'basic';
  const fields = node ? parameterInputs(node) : kind === 'stocks' ? stockInputs(p.document, p.stocks) : basic;
  const command = formOnly.test(instruction) && /填|提交|保存|核料|预览.*表单/.test(instruction);
  const suggest = draftRequest.test(instruction);
  if (!force && !command && !suggest && !looksLikeAssignment(instruction, fields)) return;
  const title = node ? node.data.operationName + ' · 参数' : kind === 'stocks' ? '物料核对' : '实验基本信息';
  return {
    record,
    galleryNote: p.step === 2 && p.form.gallery && !basicRequest,
    step: p.step,
    selected: p.selected,
    gallery: p.form.gallery,
    node,
    kind,
    title,
    fields,
    instruction:
      command && (!saveIntent.test(instruction) || (p.form.gallery && !basicRequest)) ? '' : instruction,
  };
}

export function matchesForm(form: FormSession, source?: ToolPage): boolean {
  const page = formPage(source);
  return (
    !!page &&
    (source?.view !== 'space' || form.kind === 'parameters') &&
    page.document === form.record.document &&
    page.stocks === form.record.stocks &&
    page.form.metadata === form.record.metadata &&
    page.step === form.step &&
    page.selected === form.selected &&
    page.form.gallery === form.gallery
  );
}

// A suggestion is a description of the existing record, never experimental evidence.
export function suggestBasic(session: FormSession): Values {
  if (session.kind !== 'basic') return {};
  const { document: doc, metadata } = session.record;
  const operations = doc.nodes.filter((n) => n.data.kind === 'operation');
  const target = doc.route?.target.name;
  const subject = target || metadata.project.trim() || operations[0]?.data.operationName || '实验流程';
  const patch: Values = {};
  if (!hasExperimentName(metadata.name))
    patch.name = subject.slice(0, 64) + (target ? ' · 路线评审' : ' · 编排复核');
  if (!metadata.purpose.trim())
    patch.purpose = doc.route
      ? '核对「' + doc.route.routeName.slice(0, 350) + '」的反应关联、待补充的实验依据及物料记录。'
      : operations.length
        ? '核对当前 ' + operations.length + ' 项操作的参数、流程衔接与物料记录。'
        : '梳理实验流程，记录待核对的参数与物料。';
  return patch;
}

export function localFields(session: FormSession, text: string): Values {
  if (saveOnly(text)) return {};
  if (session.kind === 'basic' && draftRequest.test(text)) return suggestBasic(session);
  const values = parseAssignments(text, session.fields);
  if (!Object.keys(values).length) throw Error('请写明要填写的字段和内容，或点下方字段名再补充。');
  return values;
}

export const displayValue = (field: FormInput) =>
  field.value ? [field.value, field.unit].filter(Boolean).join(' ') : '';

function basicPatch(values: Values) {
  const patch: Values = {};
  for (const [id, raw] of Object.entries(values)) {
    if (!Object.hasOwn(metadataLimits, id)) throw Error('基本信息里没有这个字段。');
    const value = raw.trim();
    const max = metadataLimits[id as keyof typeof metadataLimits];
    if (
      !value ||
      value.length > max ||
      /[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(value) ||
      (['name', 'owner', 'project'].includes(id) && /[\n\t]/.test(value))
    )
      throw Error('请提供有效的字段值，长度不能超过 ' + max + ' 字。');
    patch[id] = value;
  }
  return patch;
}

export function reviewForm(session: FormSession, values: Values): Review {
  const {
    fields,
    kind,
    node,
    record: { document, stocks, metadata },
  } = session;
  const edits = Object.keys(values);
  if (edits.some((id) => !fields.some((f) => f.id === id) || typeof values[id] !== 'string'))
    throw Error('字段与当前表单不匹配，请重新识别。');
  let updated: FormInput[];
  let edit: ReviewedEdit, problem: string | undefined, note: string | undefined;
  if (kind === 'basic') {
    const patch = basicPatch(values);
    const name = (patch.name ?? metadata.name).trim();
    if (!hasExperimentName(name)) problem = '还缺实验名称，请补充一个具体的名称。';
    else if (name !== metadata.name) patch.name = name;
    updated = basicFields({ ...metadata, ...patch });
    edit = { kind, patch };
  } else if (kind === 'parameters' && node) {
    const parameters = prepareParameters(node, values);
    const next = { ...node, data: { ...node.data, parameters } };
    updated = parameterInputs(next);
    const issues = validateWorkflow({
      ...document,
      nodes: document.nodes.map((n) => (n === node ? next : n)),
    }).filter((issue) => issue.nodeId === node.id && issue.severity === 'error');
    const previous = validateWorkflow(document).filter(
      (issue) => issue.nodeId === node.id && issue.severity === 'error',
    ).length;
    if (issues.length || previous)
      note =
        '本操作待核对 ' +
        previous +
        ' → ' +
        issues.length +
        ' 项。' +
        (issues[0]?.message ?? '当前字段校验通过。');
    edit = { kind, nodeId: node.id, parameters };
  } else if (kind === 'stocks') {
    const result = prepareStocks(document, stocks, values);
    updated = stockInputs(document, result);
    const demands = collectMaterialDemands(document);
    const assessed = demands.map((d) => assessMaterial(d, result[d.id]));
    const short = assessed.filter((a) => a.status === 'shortage').length;
    const done = short + assessed.filter((a) => a.status === 'sufficient').length;
    note = '核对后可判断 ' + done + ' / ' + demands.length + ' 项，其中 ' + short + ' 项需补料。';
    edit = { kind, stocks: result };
  } else throw Error('请选择要填写的操作。');
  const changes: Review['changes'] = [];
  for (const field of fields) {
    const now = updated.find((f) => f.id === field.id);
    if (!now) continue;
    const before = displayValue(field),
      after = displayValue(now);
    if (before !== after) changes.push({ id: field.id, label: field.label, path: field.path, before, after });
  }
  return { edit: changes.length ? edit : { kind: 'save' }, changes, problem, note };
}
