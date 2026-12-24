import type { PropertySchema, WorkflowDocument, WorkflowNode, WorkflowOperation } from './types';
import userWorkflow from '../data/user-workflow.json';
import { readRouteProvenance, readScenarioBranch } from './route-link';
import { MAX_FIELDS_PER_GROUP, withEditableMaterialFields } from './material-fields';
import { cleanAccs, nativeGraph, readAccsInfo, readEdgeOrigin, readNodeOrigin } from './accs-graph';

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown, fallback = '') => typeof value === 'string' ? value : fallback;
const safeKey = (key: string) => !['__proto__', 'constructor', 'prototype'].includes(key);
function fail(message: string): never { throw new Error(`模板格式错误：${message}`); }
const clone = <T,>(value: T): T => structuredClone(value);

// A review is a logical parent/child pair. Never allow equipment operations to
// be assigned to its id or review operations to a physical platform.
export const REVIEW_PLATFORM_ID = 9;
export const REVIEW_PLATFORM_CODE = 'REVIEW-ROUTE';
export const REVIEW_OPERATION_CODE = 'REVIEW-REACTION';

function validPlatform(kind: string, code: unknown, id: number): boolean {
  if (id === REVIEW_PLATFORM_ID || code === REVIEW_PLATFORM_CODE || code === REVIEW_OPERATION_CODE)
    return id === REVIEW_PLATFORM_ID && ((kind === 'platform' && code === REVIEW_PLATFORM_CODE) ||
      (kind === 'operation' && code === REVIEW_OPERATION_CODE));
  if (kind === 'start' || kind === 'end') return id === 0;
  return Number.isInteger(id) && id >= 2 && id <= 8;
}

export function readFields(groups: unknown, depth = 0): PropertySchema[] {
  if (depth > 8 || !Array.isArray(groups) || groups.length > MAX_FIELDS_PER_GROUP) fail('参数定义过深、过多或不完整。');
  const fields: PropertySchema[] = [];
  for (const value of groups) {
    if (!record(value)) fail('参数定义必须为对象。');
    if (Array.isArray(value.properties)) { fields.push(...readFields(value.properties, depth + 1)); continue; }
    if (typeof value.key !== 'string' || !value.key || !safeKey(value.key) || typeof value.category !== 'string') fail('参数缺少有效 key 或 category。');
    if (value.required != null && typeof value.required !== 'boolean') fail('required 必须是布尔值。');
    if (value.meta_data != null && !record(value.meta_data)) fail('meta_data 必须是对象。');
    const field = clone(value) as unknown as PropertySchema;
    if (field.required == null) delete field.required;
    if (field.meta_data == null) delete field.meta_data;
    if (field.meta_data?.schema) field.meta_data.schema = readFields(field.meta_data.schema, depth + 1);
    if (field.meta_data?.options && (!Array.isArray(field.meta_data.options) || field.meta_data.options.some((option) => !record(option) || typeof option.label !== 'string' || !['string', 'number'].includes(typeof option.value)))) fail('枚举选项格式无效。');
    fields.push(field);
  }
  if (new Set(fields.map((field) => field.key)).size !== fields.length) fail('同一参数层级包含重复字段。');
  return fields;
}

export function operationFromRaw(raw: unknown): WorkflowOperation {
  return parseOperation(raw,false);
}

function parseOperation(raw: unknown, native: boolean): WorkflowOperation {
  if (!record(raw) || !record(raw.data)) fail('原始节点缺少 data。');
  const data = cleanAccs(raw.data);
  const module = record(data.module_node) ? data.module_node : undefined;
  const ids = [module?.id, data.moduleNodeId, data.module_node_id, raw.moduleNodeId].filter((id) => id !== undefined && id !== null);
  const platformId = Number(ids[0]);
  if (!ids.length || ids.some((id) => Number(id) !== platformId) || !validPlatform('operation', data.code, platformId)) fail('节点的平台关联不存在或互相冲突。');
  if (!record(data.preset) || !Array.isArray(data.preset.properties)) fail('操作缺少 preset.properties。');
  const fields = readFields(data.preset.properties);
  const defaults = Object.fromEntries(fields.filter(field=>!native || Object.hasOwn(field,'value')).map((field) =>
    [field.key, Object.hasOwn(field,'value') ? clone(field.value) : (field.category === 'OBJECT' ? {} : '')]));
  if (typeof data.code !== 'string' || !data.code) fail('操作缺少 code。');
  const editable = native ? {fields,parameters:defaults} : withEditableMaterialFields(data.code, fields, defaults);
  return { code: data.code, name: text(data.name, text(data.label, data.code)), platformId, fields: editable.fields, defaults: editable.parameters, sourceData: clone(data) };
}

export function emptyWorkflow(name = '未命名实验流程'): WorkflowDocument {
  return { schemaVersion: 2, id: `workflow-${crypto.randomUUID()}`, name, description: '', nodes: [], edges: [], notices: [], updatedAt: new Date().toISOString() };
}

const MAX_WORKFLOW_NODES = 500;
const MAX_WORKFLOW_EDGES = 1500;

export function assertWorkflowCapacity(nodes: readonly unknown[], edges: readonly unknown[]): void {
  if (nodes.length > MAX_WORKFLOW_NODES || edges.length > MAX_WORKFLOW_EDGES) {
    fail(`最多支持 ${MAX_WORKFLOW_NODES} 节点 / ${MAX_WORKFLOW_EDGES} 连线。`);
  }
}

export function importWorkflow(value: unknown): WorkflowDocument {
  if (record(value) && value.schemaVersion === undefined) {
    const raw = record(value.data) && !('nodes' in value) ? value.data : value;
    const graph = record(raw.graph) && !('nodes' in raw) ? raw.graph : raw;
    if ('nodes' in graph) {
      const imported = nativeGraph({ ...raw, nodes: graph.nodes, edges: graph.edges }, emptyWorkflow(),
        item => parseOperation(item,true), assertWorkflowCapacity);
      return importWorkflow(imported);
    }
  }
  if (record(value) && value.schemaVersion !== undefined && ![1, 2].includes(Number(value.schemaVersion))) fail('不支持该 schemaVersion，请使用版本 1 或 2。');
  if (record(value) && [1, 2].includes(Number(value.schemaVersion))) {
    if (!Array.isArray(value.nodes) || !Array.isArray(value.edges)) fail('节点或连线列表无效。');
    assertWorkflowCapacity(value.nodes, value.edges);
    const base = emptyWorkflow(text(value.name, '导入的实验流程'));
    const nodes: WorkflowNode[] = value.nodes.map((raw) => {
      if (!record(raw) || !record(raw.data) || typeof raw.id !== 'string' || !raw.id || !record(raw.position)) fail('节点结构不完整。');
      const origin = readNodeOrigin(raw.accsNode);
      const data = origin ? cleanAccs(raw.data) : raw.data;
      const platformId = Number(data.platformId);
      if (!['platform', 'operation', 'start', 'end'].includes(String(data.kind)) || !validPlatform(String(data.kind), data.operationCode, platformId)) fail('节点类型或平台无效。');
      if (typeof raw.position.x !== 'number' || typeof raw.position.y !== 'number' || !Number.isFinite(raw.position.x) || !Number.isFinite(raw.position.y)) fail('节点坐标无效。');
      if (!record(data.parameters) || typeof data.operationCode !== 'string' || typeof data.operationName !== 'string') fail('节点缺少操作名称或参数。');
      const knownOperation = userWorkflow.data.find((item) => item.data.code === data.operationCode);
      if (data.kind === 'operation' && knownOperation && knownOperation.data.module_node.id !== platformId) fail('操作与所属平台不匹配。');
      const fields = readFields(data.fields);
      const editable = data.kind === 'operation' && !origin ? withEditableMaterialFields(data.operationCode, fields, clone(data.parameters)) : { fields, parameters: clone(data.parameters) };
      const width = typeof raw.width === 'number' && Number.isFinite(raw.width) ? Math.max(280, Math.min(5000, raw.width)) : 320;
      const height = typeof raw.height === 'number' && Number.isFinite(raw.height) ? Math.max(220, Math.min(10000, raw.height)) : 260;
      return { id: raw.id, type: 'workflow', position: { x: raw.position.x, y: raw.position.y },
        ...(origin && { accsNode:origin }),
        ...(typeof raw.parentId === 'string' ? { parentId: raw.parentId, extent: 'parent' as const } : {}),
        ...(data.kind === 'platform' ? { width, height, style: { width, height } } : {}), data: {
        kind: data.kind as WorkflowNode['data']['kind'], platformId, operationCode: data.operationCode,
        operationName: data.operationName, ...editable, note: text(data.note),
        ...(typeof data.reactionId === 'string' ? { reactionId: data.reactionId } : {}),
        // Native metadata was filtered above. In a review, "role" is a
        // required reaction-condition field, not an ACCS account role.
        ...(record(data.sourceData) ? { sourceData: clone(data.sourceData) } : {}),
      } };
    });
    const ids = new Set(nodes.map((node) => node.id));
    if (ids.size !== nodes.length) fail('节点 id 重复。');
    const edges = value.edges.map((raw) => {
      if (!record(raw) || typeof raw.id !== 'string' || !raw.id || typeof raw.source !== 'string' || typeof raw.target !== 'string' || !ids.has(raw.source) || !ids.has(raw.target)) fail('连线引用了不存在的节点。');
      const accsEdge = readEdgeOrigin(raw.accsEdge);
      return { id: raw.id, source: raw.source, target: raw.target, ...(accsEdge && { accsEdge }) };
    });
    if (new Set(edges.map((edge) => edge.id)).size !== edges.length) fail('连线 id 重复。');
    let route: WorkflowDocument['route'];
    if (value.route !== undefined) {
      const raw = value.route;
      if (!record(raw) || typeof raw.routeId !== 'string' || typeof raw.routeName !== 'string' || !record(raw.target) || typeof raw.target.name !== 'string' || typeof raw.target.smiles !== 'string' || !Array.isArray(raw.reactions)) fail('路线关联格式不完整。');
      const reactions = raw.reactions.map((reaction) => {
        if (!record(reaction) || typeof reaction.id !== 'string' || typeof reaction.name !== 'string') fail('反应关联格式错误。');
        return { id: reaction.id, name: reaction.name };
      });
      route = {
        routeId: raw.routeId, routeName: raw.routeName, target: { name: raw.target.name, smiles: raw.target.smiles }, reactions,
        ...(raw.provenance === undefined ? {} : { provenance: readRouteProvenance(raw.provenance, raw.target.smiles) }),
        ...(raw.scenarioBranch === undefined ? {} : { scenarioBranch: readScenarioBranch(raw.scenarioBranch) }),
      };
    }
    const accs = readAccsInfo(value.accs);
    return normalizeHierarchy({ ...base, id: text(value.id, base.id), description: text(value.description), nodes, edges, route,
      ...(accs && { accs }),
      notices: Array.isArray(value.notices) ? value.notices.filter((notice): notice is string => typeof notice === 'string') : [],
      updatedAt: text(value.updatedAt, base.updatedAt) }, value.schemaVersion === 1);
  }
  const rawNodes = Array.isArray(value) ? value : record(value) && Array.isArray(value.data) ? value.data : null;
  if (!rawNodes) fail('请选择版本 1 / 2 模板，或包含 data 数组的原始节点文件。');
  assertWorkflowCapacity(rawNodes, []);
  if (record(value) && value.edges !== undefined && (!Array.isArray(value.edges) || value.edges.length)) fail('原始格式的连线协议尚未定义，请转换为版本 2 模板以免丢失连线。');
  const result = emptyWorkflow('导入的子操作 · '+rawNodes.length+' 项');
  result.nodes = rawNodes.map((raw, index) => {
    const operation = operationFromRaw(raw);
    const rawRecord = raw as Record<string, unknown>;
    const position = record(rawRecord.computedPosition) ? rawRecord.computedPosition : record(rawRecord.position) ? rawRecord.position : {};
    return { id: text(rawRecord.id, `imported-${index}`), type: 'workflow', ...(typeof rawRecord.parentNode === 'string' ? { parentId: rawRecord.parentNode, extent: 'parent' as const } : {}), position: {
      x: typeof position.x === 'number' && Number.isFinite(position.x) ? position.x : index * 280,
      y: typeof position.y === 'number' && Number.isFinite(position.y) ? position.y : 120,
    }, data: { kind: 'operation', platformId: operation.platformId, operationCode: operation.code, operationName: operation.name,
      fields: operation.fields, parameters: operation.defaults, note: '', sourceData: operation.sourceData } };
  });
  if (new Set(result.nodes.map((node) => node.id)).size !== result.nodes.length) fail('节点 id 重复。');
  if (result.nodes.length && result.nodes.every(node => node.data.platformId === REVIEW_PLATFORM_ID)) {
    result.name = '模型路线评审 · 待核对';
    result.notices = ['仅导入了评审子操作。原始反应编号保留在来源记录，未恢复路线关联和连线。'];
    return normalizeHierarchy(result, true);
  }
  result.notices = ['原始文件只包含子操作节点，没有提供连线和开始/结束节点；已按原 parentNode 与平台归属重建容器，保留参数。请补充起止节点并自行连接操作。'];
  return normalizeHierarchy(result, true);
}

const platformNames: Record<number, [string, string]> = {
  2: ['NOD-CPP', '过柱纯化平台'], 3: ['NOD-SLP', '固液提纯平台'], 4: ['NOD-REP', '旋蒸预留平台'],
  5: ['NOD-FRP', '四釜反应平台'], 6: ['NOD-HTRP', '高通量反应平台'], 7: ['NOD-DP', '精馏平台'], 8: ['NOD-VSP', '西林瓶配液平台'],
  [REVIEW_PLATFORM_ID]: [REVIEW_PLATFORM_CODE, '路线评审'],
};

/** Migrate flat v1 documents; v2 must explicitly contain valid matching parents. */
function normalizeHierarchy(document: WorkflowDocument, legacy: boolean): WorkflowDocument {
  const nodes = document.nodes;
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const groups = nodes.filter((node) => node.data.kind === 'platform');
  for (const node of nodes) {
    if (node.data.kind !== 'operation') {
      if (node.parentId) fail('平台容器和起止节点不能嵌套。');
      continue;
    }
    let parent = node.parentId ? byId.get(node.parentId) : undefined;
    const oldPosition = { ...node.position };
    let newlyAssigned = false;
    if (!parent && legacy) {
      if (!node.parentId) parent = groups.find((group) => group.data.platformId === node.data.platformId);
      if (!parent) {
        const [code, name] = platformNames[node.data.platformId];
        const id = node.parentId || `platform-migrated-${node.data.platformId}`;
        if (byId.has(id)) fail('父容器 ID 与其他节点冲突。');
        parent = { id, type: 'workflow', position: { x: oldPosition.x - 36, y: oldPosition.y - 70 }, width: 320, height: 260, style: { width: 320, height: 260 },
          data: { kind: 'platform', platformId: node.data.platformId, operationCode: code, operationName: name, fields: [], parameters: {}, note: '由原始平台归属恢复的容器' } };
        groups.push(parent); byId.set(id, parent);
      }
      newlyAssigned = true;
    }
    if (!parent || parent.data.kind !== 'platform' || parent.data.platformId !== node.data.platformId) fail('操作必须归属于匹配平台的容器。');
    node.parentId = parent.id; node.extent = 'parent';
    if (newlyAssigned || legacy) {
      const siblings = nodes.filter((other) => other !== node && other.parentId === parent!.id && nodes.indexOf(other) < nodes.indexOf(node));
      node.position = { x: 36, y: 70 + siblings.length * 160 };
    } else node.position = { x: Math.max(16, node.position.x), y: Math.max(58, node.position.y) };
    parent.width = Math.max(parent.width ?? 320, node.position.x + 248);
    parent.height = Math.max(parent.height ?? 260, node.position.y + 148);
    parent.style = { width: parent.width, height: parent.height };
  }
  const normalized = [...groups, ...nodes.filter((node) => node.data.kind !== 'platform')];
  assertWorkflowCapacity(normalized, document.edges);
  return { ...document, schemaVersion: 2, nodes: normalized };
}

export function serializeWorkflow(document: WorkflowDocument): string {
  const result = clone(document);
  for (const node of result.nodes) {
    const sync = (groups: unknown): void => {
      if (!Array.isArray(groups)) return;
      for (const field of groups) {
        if (!record(field)) continue;
        if (Array.isArray(field.properties)) sync(field.properties);
        else if (typeof field.key === 'string' && Object.hasOwn(node.data.parameters, field.key)) field.value = clone(node.data.parameters[field.key]);
      }
    };
    sync(node.data.fields);
    const source = node.data.sourceData;
    if (source && record(source.preset)) sync(source.preset.properties);
  }
  return JSON.stringify(result, null, 2);
}
