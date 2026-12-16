import { importWorkflow, emptyWorkflow } from '../workflow/adapter';
import { emptyExperiment, assertExperimentCapacity } from '../workflow/experiment';
import type { WorkflowDocument, WorkflowRouteLink } from '../workflow/types';
import { MAX_EXPERIMENT_IMPORT_BYTES } from '../workflow/experiment-package';
import { canUseService } from '../services/network';
import { cleanAccs } from '../workflow/accs-graph';

type Obj = Record<string, unknown>;
const object = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const numberId = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) > 0;
const array = (v: unknown) => (Array.isArray(v) ? v.filter(object) : []);
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
export interface Summary {
  id: number;
  name: string;
  code: string;
  status: string;
  version: number;
  category?: string;
  tags: string[];
  platforms: string[];
}
export interface Preview {
  doc: WorkflowDocument;
  verifiedSteps?: number;
  files?: number;
  statuses?: number;
  warnings: string[];
  partial?: boolean;
}
export interface Library {
  list: Summary[];
  total: number;
  previews: Map<number, Preview>;
}

function summary(row: unknown): Summary {
  if (!object(row) || !numberId(row.id) || !text(row.code) || !text(row.name))
    throw Error('实验摘要缺少编号或名称，请检查所选文件。');
  return {
    id: row.id,
    code: text(row.code),
    name: text(row.name),
    version: Number(row.current_version) || 1,
    status: text(row.status),
    category: object(row.category) ? text(row.category.name) : undefined,
    tags: array(row.tags)
      .map((t) => text(t.label))
      .filter(Boolean),
    platforms: array(row.module_nodes)
      .map((m) => text(m.name))
      .filter(Boolean),
  };
}

export function parsePage(value: unknown) {
  if (
    !object(value) ||
    value.success !== true ||
    !Array.isArray(value.data) ||
    !Number.isSafeInteger(value.total) ||
    Number(value.total) < value.data.length
  )
    throw Error('无法识别 ACCS 实验列表。');
  return { list: value.data.map(summary), total: Number(value.total) };
}

// Node IDs distinguish repeated operations. A traversal can list independent
// branches in either order, but must respect every dependency in the graph.
const stable = (value: unknown) =>
  JSON.stringify(value, (_, v) =>
    object(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  );
export function verifyTraversal(doc: WorkflowDocument, traversal: unknown): number {
  if (!object(traversal) || traversal.success === false || !Array.isArray(traversal.data))
    throw Error('步骤遍历响应无效。');
  const operations = new Map(doc.nodes.filter((n) => n.data.kind === 'operation').map((n) => [n.id, n]));
  const ranks = new Map<string, number>();
  for (const row of traversal.data) {
    const node = object(row) && typeof row.id === 'string' ? operations.get(row.id) : undefined;
    if (
      !node ||
      ranks.has(node.id) ||
      !object(row.data) ||
      node.data.operationCode !== row.data.code ||
      row.parentNode !== node.parentId
    )
      throw Error('步骤编号、操作或所属平台与实验详情不一致。');
    if (node.accsNode && stable(node.data.sourceData?.preset) !== stable(cleanAccs(row.data.preset)))
      throw Error('步骤参数与详情不同，请重新获取同一版本的实验数据。');
    ranks.set(node.id, ranks.size);
  }
  if (ranks.size !== operations.size) throw Error('步骤遍历与实验详情的操作数量不同。');
  for (const e of doc.edges) {
    const from = ranks.get(e.source),
      to = ranks.get(e.target);
    if (from !== undefined && to !== undefined && from >= to) throw Error('步骤顺序与画布连线冲突。');
  }
  return ranks.size;
}

function reconcile(preview: Preview, steps: unknown) {
  preview.verifiedSteps = verifyTraversal(preview.doc, steps);
  const index = new Map(preview.doc.nodes.map((n) => [n.id, n]));
  const ordered = (steps as { data: { id: string }[] }).data.map((item) => index.get(item.id)!);
  let position = 0;
  preview.doc.nodes = preview.doc.nodes.map((n) => (n.data.kind === 'operation' ? ordered[position++] : n));
}

export function readLibrary(values: unknown[]): Library {
  const previews = new Map<number, Preview>();
  const rows = new Map<number, Summary>();
  const traversals: Obj[] = [];
  let total = 0;
  let temporary = 0;
  for (const value of values) {
    if (!object(value) || value.success === false)
      throw Error('请选择 ACCS 实验详情、实验列表或步骤遍历响应。');
    if (Array.isArray(value.nodes) && Array.isArray(value.edges) && value.schemaVersion === undefined) {
      const doc = importWorkflow(value);
      const id = doc.accs?.id ?? --temporary;
      if (previews.has(id)) throw Error('有多个同编号的实验详情，请只保留一个版本。');
      const entry = doc.accs
        ? summary(value)
        : { id, name: doc.name, code: '流程图', status: '', version: 0, tags: [], platforms: [] };
      rows.set(id, entry);
      previews.set(id, { doc, warnings: [] });
    } else if (Array.isArray(value.data) && value.data.length && value.data[0]?.type === 'child') {
      traversals.push(value);
    } else {
      const page = parsePage(value);
      for (const row of page.list) if (!rows.has(row.id)) rows.set(row.id, row);
      total = Math.max(total, page.total);
    }
  }
  for (const steps of traversals) {
    const ids = new Set(array(steps.data).map((n) => n.id));
    const matches = [...previews.values()].filter(
      (p) => !p.partial && p.doc.nodes.some((n) => n.data.kind === 'operation' && ids.has(n.id)),
    );
    if (matches.length > 1) throw Error('多份实验复用了相同步骤编号，请分别导入核对。');
    if (matches.length === 1) {
      const p = matches[0];
      reconcile(p, steps);
    } else {
      const doc = importWorkflow(steps);
      const id = --temporary;
      doc.name = '步骤遍历 · 待补连线';
      rows.set(id, { id, name: doc.name, code: '仅步骤', status: '', version: 0, tags: [], platforms: [] });
      previews.set(id, { doc, partial: true, warnings: ['仅含操作和所属平台，缺少原始起止节点与连线。'] });
    }
  }
  if (!rows.size) throw Error('文件中没有可预览的实验。');
  return { list: [...rows.values()], total: Math.max(total, rows.size), previews };
}

export async function readFiles(files: File[]) {
  if (files.length > 40 || files.reduce((n, f) => n + f.size, 0) > MAX_EXPERIMENT_IMPORT_BYTES)
    throw Error('请分批导入，每批最多 40 个文件、16 MB。');
  const data = await Promise.all(
    files.map(async (file) => {
      const raw = await file.text();
      try {
        return JSON.parse(raw.replace(/^\ufeff/, ''));
      } catch {
        throw Error('文件包含无效 JSON，请提供完整响应正文。');
      }
    }),
  );
  return readLibrary(data);
}

export function createLinkedCopy(
  doc: WorkflowDocument,
  route: WorkflowRouteLink | undefined,
  mappings: Map<string, string>,
) {
  const link = route && structuredClone(route);
  const operations = new Set(doc.nodes.filter((n) => n.data.kind === 'operation').map((n) => n.id));
  for (const [id, reactionId] of mappings)
    if (!operations.has(id) || !link?.reactions.some((r) => r.id === reactionId))
      throw Error('反应或操作已经变化，请重新关联。');
  const { id, updatedAt } = emptyWorkflow();
  const copy = structuredClone(doc);
  for (const n of copy.nodes) {
    delete n.data.reactionId;
    const reactionId = mappings.get(n.id);
    if (reactionId) n.data.reactionId = reactionId;
  }
  const record = emptyExperiment({ ...copy, id, updatedAt, route: link });
  assertExperimentCapacity(record);
  return record;
}

const root = '/__synapse/accs';
async function request(path: string, signal: AbortSignal, body?: unknown): Promise<unknown> {
  if (!canUseService()) throw Error('请通过工作台服务连接企业实验库。');
  const res = await fetch(root + path, {
    method: body ? 'POST' : 'GET',
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    signal,
    ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  if (!res.headers.get('content-type')?.includes('application/json'))
    throw Error('当前工作台未启用 ACCS 网关。');
  const data: unknown = await res.json();
  if (!res.ok) throw Error((object(data) && text(data.error)) || '企业实验库请求失败。');
  return data;
}
export async function configured(signal: AbortSignal) {
  const value = await request('', signal);
  return object(value) && value.configured === true;
}
export async function getPage(current: number, signal: AbortSignal) {
  return parsePage(await request('/experiments?current=' + current + '&pageSize=10', signal));
}
export async function dictionaries(signal: AbortSignal) {
  const groups = await Promise.allSettled(
    ['modules', 'categories', 'tags'].map((key) => request('/' + key, signal)),
  );
  signal.throwIfAborted();
  return groups.map((result) =>
    result.status === 'fulfilled' && object(result.value)
      ? array(result.value.data)
          .map((row) => text(row.name ?? row.label))
          .filter(Boolean)
      : [],
  );
}
export async function getDetail(id: number, signal: AbortSignal): Promise<Preview> {
  if (!numberId(id)) throw Error('请输入有效的实验 ID。');
  const url = '/experiments/' + id;
  const raw = await request(url, signal);
  if (!object(raw) || raw.id !== id || !Array.isArray(raw.nodes) || !Array.isArray(raw.edges))
    throw Error('返回的实验编号不一致，或详情缺少流程图。');
  const doc = importWorkflow(raw);
  const preview: Preview = { doc, warnings: [] };
  const [steps, files, statuses] = await Promise.allSettled(
    ['steps', 'files', 'status'].map((key) => request(url + '/' + key, signal)),
  );
  signal.throwIfAborted();
  if (steps.status === 'fulfilled') reconcile(preview, steps.value);
  else preview.warnings.push('未能读取步骤遍历，仅按详情还原。');
  for (const [key, result] of [
    ['files', files],
    ['statuses', statuses],
  ] as const) {
    if (result.status === 'fulfilled' && object(result.value) && Number.isSafeInteger(result.value.total))
      preview[key] = Number(result.value.total);
    else preview.warnings.push(key === 'files' ? '附件数量未知。' : '步骤状态数量未知。');
  }
  return preview;
}
export async function validateRemote(graph: unknown, signal: AbortSignal) {
  const value = await request('/validate', signal, graph);
  if (!object(value) || typeof value.valid !== 'boolean' || !text(value.message))
    throw Error('无法识别 ACCS 校验结果。');
  return { valid: value.valid, message: text(value.message) };
}
