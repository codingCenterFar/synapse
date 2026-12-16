import type { AccsExperiment, WorkflowDocument, WorkflowNode, WorkflowOperation } from './types';

type Raw = Record<string, unknown>;
type Point = { x: number; y: number };
export type AccsNode = Raw & { id: string; type: string; data: Raw; position: Point };
export type AccsEdge = Raw & {
  id: string;
  source: string;
  target: string;
  sourceNode: AccsNode;
  targetNode: AccsNode;
};
export interface AccsGraph {
  nodes: AccsNode[];
  edges: AccsEdge[];
}

const record = (x: unknown): x is Raw => !!x && typeof x === 'object' && !Array.isArray(x);
const string = (x: unknown, fallback = '') => (typeof x === 'string' ? x : fallback);
const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
function check(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new Error('ACCS 图谱错误：' + reason);
}
function identifier(raw: unknown, name: string) {
  check(typeof raw === 'string' && raw.trim() && raw.length <= 512, name + ' 缺少有效编号。');
  return raw;
}

// Native nodes can repeat account information inside modules, object fields
// and cached endpoint snapshots. Never retain the snapshots or account data.
const privateKey =
  /^(?:(?:created|updated|executed|deleted|approved|modified|assigned|reviewed|submitted|completed)by(?:id)?|(?:account|profile|user|owner|creator|author|operator|modifier|person|assignee|role|permission)(?:s|id|name|info)?|e?mail|phone(?:number)?|mobile|realname|avatar|password|passwd|secret|credentials?|cookie|session|token|accesstoken|refreshtoken|apikey|authorization|lastlogin|sourcenode|targetnode)$/i;
export function cleanAccs<T>(value: T, depth = 0): T {
  check(depth < 48, '原始字段嵌套过深。');
  if (Array.isArray(value))
    return value
      .filter(
        (item) =>
          !(record(item) && typeof item.key === 'string' && privateKey.test(item.key.replace(/[_-]/g, ''))),
      )
      .map((item) => cleanAccs(item, depth + 1)) as T;
  if (!record(value)) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(
        ([key]) =>
          !['__proto__', 'constructor', 'prototype'].includes(key) &&
          !privateKey.test(key.replace(/[_-]/g, '')),
      )
      .map(([key, item]) => [key, cleanAccs(item, depth + 1)]),
  ) as T;
}

const pick = (obj: Raw, keys: string[]) =>
  cleanAccs(Object.fromEntries(keys.filter((key) => Object.hasOwn(obj, key)).map((key) => [key, obj[key]])));
const nodeKeys = [
  'id',
  'type',
  'label',
  'parentNode',
  'expandParent',
  'moduleNodeId',
  'position',
  'dimensions',
  'computedPosition',
  'style',
  'className',
  'isParent',
  'draggable',
  'resizing',
  'initialized',
  'dragging',
  'selected',
  'handleBounds',
  'sourcePosition',
  'targetPosition',
  'events',
];
const edgeKeys = [
  'id',
  'type',
  'label',
  'source',
  'target',
  'sourceHandle',
  'targetHandle',
  'animated',
  'data',
  'events',
];
const dataKeys = [
  'id',
  'code',
  'name',
  'type',
  'label',
  'color',
  'style',
  'category',
  'module_node',
  'moduleNodeId',
  'module_node_id',
  'parentNode',
  'hasChildren',
  'expandParent',
  'attributes',
  'loading',
  'expanded',
  'children',
  'preset',
  'created_at',
  'is_deleted',
];

export function readAccsInfo(raw: unknown): AccsExperiment | undefined {
  if (raw == null) return;
  check(record(raw) && Number.isSafeInteger(raw.id) && Number(raw.id) > 0, '实验编号无效。');
  const version = raw.current_version ?? raw.version ?? raw.template_version ?? 0;
  const category = raw.categoryId ?? raw.category_id;
  check(Number.isSafeInteger(version) && Number(version) >= 0, '实验版本无效。');
  check(category == null || Number.isSafeInteger(category), '实验分类编号无效。');
  check(raw.tags == null || Array.isArray(raw.tags), '实验标签列表无效。');
  const tags = (raw.tags ?? [])
    .map((tag) => (record(tag) ? string(tag.label, string(tag.name)) : string(tag)))
    .filter(Boolean);
  return {
    id: Number(raw.id),
    code: string(raw.code),
    version: Number(version),
    status: string(raw.status),
    ...(category == null ? {} : { categoryId: Number(category) }),
    tags,
  };
}

export function readNodeOrigin(raw: unknown): WorkflowNode['accsNode'] {
  if (raw == null) return;
  check(
    record(raw) &&
      record(raw.envelope) &&
      record(raw.layout) &&
      Number.isSafeInteger(raw.order) &&
      Number(raw.order) >= 0 &&
      finite(raw.layout.x) &&
      finite(raw.layout.y),
    '原始节点记录无效。',
  );
  const { x, y, width, height } = raw.layout;
  return {
    order: Number(raw.order),
    envelope: pick(raw.envelope, nodeKeys),
    layout: { x, y, ...(finite(width) && { width }), ...(finite(height) && { height }) },
  };
}
export function readEdgeOrigin(raw: unknown) {
  if (raw == null) return;
  check(record(raw), '原始连线记录无效。');
  return pick(raw, edgeKeys);
}

function point(x: unknown): Point | undefined {
  if (x == null) return;
  check(record(x) && finite(x.x) && finite(x.y), '原始坐标无效。');
  return { x: x.x, y: x.y };
}
const pixels = (x: unknown) => {
  const n = typeof x === 'string' ? Number(x.replace(/px$/, '')) : x;
  return finite(n) && n > 0 && n <= 10000 ? n : undefined;
};
const layout = (n: WorkflowNode) => ({
  ...n.position,
  ...(n.data.kind === 'platform' ? { width: n.width, height: n.height } : {}),
});
const box = (n: WorkflowNode) => ({ ...n.position, w: n.width ?? 164, h: n.height ?? 55 });

/** React Flow cards include a title, status and ports. Reflow by visual order,
 * keeping native positions separately so an unedited round-trip is lossless. */
function fitCards(nodes: WorkflowNode[]) {
  const groups = nodes.filter((n) => n.data.kind === 'platform');
  const compare = (a: WorkflowNode, b: WorkflowNode) =>
    a.position.y - b.position.y || a.position.x - b.position.x;
  for (const parent of groups) {
    const children = nodes.filter((n) => n.parentId === parent.id).sort(compare);
    const placed: Point[] = [];
    for (const child of children) {
      const dims = child.accsNode!.envelope.dimensions;
      const width = record(dims) ? (pixels(dims.width) ?? 150) : 150;
      const x = Math.max(24, child.position.x + (width - 224) / 2);
      let y = Math.max(72, child.position.y);
      for (const other of placed) {
        if (Math.abs(other.x - x) < 248) y = Math.max(y, other.y + 160);
      }
      child.position = { x, y };
      placed.push(child.position);
      parent.width = Math.max(parent.width!, x + 248);
      parent.height = Math.max(parent.height!, y + 156);
    }
    parent.style = { width: parent.width!, height: parent.height! };
  }
  const placed: ReturnType<typeof box>[] = [];
  for (const n of nodes.filter((n) => !n.parentId).sort(compare)) {
    const b = box(n);
    for (const other of placed) {
      if (b.x < other.x + other.w + 20 && other.x < b.x + b.w + 20)
        b.y = Math.max(b.y, other.y + other.h + 40);
    }
    n.position.y = b.y;
    placed.push(b);
  }
  for (const n of nodes) n.accsNode!.layout = layout(n);
}

function role(type: string) {
  return type === 'child' ? 'operation' : type === 'start' || type === 'end' ? type : 'platform';
}

export function nativeGraph(
  value: Raw,
  base: WorkflowDocument,
  readOperation: (raw: unknown) => WorkflowOperation,
  capacity: (nodes: unknown[], edges: unknown[]) => void,
): WorkflowDocument {
  const rawNodes = value.nodes,
    rawEdges = value.edges ?? [];
  check(Array.isArray(rawNodes) && Array.isArray(rawEdges), '节点或连线列表无效。');
  capacity(rawNodes, rawEdges);
  const nodes: WorkflowNode[] = rawNodes.map((raw, order) => {
    check(record(raw) && record(raw.data), '节点缺少数据。');
    const id = identifier(raw.id, '节点');
    const type = identifier(raw.type, '节点类型');
    const kind = role(type);
    const data = pick(raw.data, dataKeys);
    const parentNode = raw.parentNode ?? data.parentNode;
    check(parentNode == null || kind === 'operation', '平台和起止节点不能嵌套。');
    check(
      raw.parentNode == null || data.parentNode == null || data.parentNode === raw.parentNode,
      '原始父容器记录互相冲突。',
    );
    const origin = point(raw.position) ?? point(raw.computedPosition) ?? { x: order * 360, y: 0 };
    const accsNode = { order, envelope: pick(raw, nodeKeys), layout: origin };
    const common = { id, type: 'workflow' as const, position: origin, accsNode };
    if (kind === 'operation') {
      const operation = readOperation({ ...raw, data });
      check(operation.platformId !== 9, '仅支持原始 ACCS 平台操作。');
      return {
        ...common,
        parentId: identifier(parentNode, '子节点父容器'),
        extent: 'parent',
        data: {
          kind,
          operationCode: operation.code,
          operationName: operation.name,
          platformId: operation.platformId,
          fields: operation.fields,
          parameters: operation.defaults,
          note: '',
          sourceData: operation.sourceData,
        },
      };
    }
    if (kind !== 'platform')
      return {
        ...common,
        data: {
          kind,
          platformId: 0,
          operationCode: 'BASE-' + kind.toUpperCase(),
          operationName: string(data.name, string(raw.label, kind === 'start' ? '开始节点' : '结束节点')),
          fields: [],
          parameters: {},
          note: '',
          sourceData: data,
        },
      };
    const ids = [raw.moduleNodeId, data.moduleNodeId, data.module_node_id, data.id].filter((v) => v != null);
    const platformId = Number(ids[0]);
    check(
      Number.isInteger(platformId) &&
        platformId >= 2 &&
        platformId <= 8 &&
        ids.every((v) => Number(v) === platformId),
      '平台编号缺失或互相冲突。',
    );
    const dims = record(raw.dimensions) ? raw.dimensions : {};
    const style = record(raw.style) ? raw.style : {};
    const width = Math.max(320, pixels(dims.width) ?? pixels(style.width) ?? 320);
    const height = Math.max(260, pixels(dims.height) ?? pixels(style.height) ?? 260);
    const code = identifier(data.code, '平台代码');
    if (code.startsWith('NOD-') && type !== 'module' && type !== 'platform')
      check(code === 'NOD-' + type, '平台类型与代码不一致。');
    return {
      ...common,
      width,
      height,
      data: {
        kind,
        platformId,
        operationCode: code,
        operationName: string(data.name, string(raw.label, type)),
        fields: [],
        parameters: {},
        note: '',
        sourceData: data,
      },
    };
  });
  const byId = new Map(nodes.map((n) => [n.id, n]));
  check(byId.size === nodes.length, '节点 id 重复。');
  for (const node of nodes) {
    if (node.data.kind !== 'operation') continue;
    const parent = byId.get(node.parentId!);
    check(
      parent?.data.kind === 'platform' && parent.data.platformId === node.data.platformId,
      '子节点与上级平台不匹配。',
    );
    const module = node.data.sourceData?.module_node;
    if (record(module) && module.code != null)
      check(module.code === parent.data.operationCode, '子节点与平台代码不匹配。');
    const raw = node.accsNode!.envelope;
    if (!raw.position && raw.computedPosition) {
      node.position = { x: node.position.x - parent.position.x, y: node.position.y - parent.position.y };
    }
  }
  fitCards(nodes);
  const edges = rawEdges.map((e) => {
    check(record(e), '连线结构无效。');
    const source = identifier(e.source, '连线起点'),
      target = identifier(e.target, '连线终点');
    check(byId.has(source) && byId.has(target), '连线引用了不存在的节点。');
    return { id: identifier(e.id, '连线'), source, target, accsEdge: pick(e, edgeKeys) };
  });
  const accs = value.id == null ? undefined : readAccsInfo(value);
  return {
    ...base,
    name: string(value.name, 'ACCS 实验流程'),
    description: string(value.description),
    ...(accs && { accs }),
    nodes,
    edges,
  };
}

function sync(groups: unknown, values: Raw) {
  check(Array.isArray(groups), '节点缺少原始参数分组。');
  for (const field of groups) {
    check(record(field), '原始字段无效。');
    if (Array.isArray(field.properties)) sync(field.properties, values);
    else if (typeof field.key === 'string' && Object.hasOwn(values, field.key)) {
      field.value = cleanAccs(values[field.key]);
      if (record(field.value) && record(field.meta_data) && Array.isArray(field.meta_data.schema)) {
        const existing = field.meta_data.schema.filter(
          (item) => record(item) && Object.hasOwn(item, 'value'),
        );
        sync(existing, field.value);
      }
    }
  }
}

/** Build only a validation payload, never an experiment update or execution request. */
export function accsGraph(document: WorkflowDocument): AccsGraph {
  const ordered = [...document.nodes];
  check(
    ordered.length > 0 &&
      ordered.every((n) => n.accsNode && n.accsNode.envelope.id === n.id && n.data.sourceData),
    '存在新增或缺少 ACCS 来源的节点，请加载完整原始流程后再校验。',
  );
  ordered.sort((a, b) => a.accsNode!.order - b.accsNode!.order);
  const index = new Map(ordered.map((n) => [n.id, n]));
  check(index.size === ordered.length, '节点 id 重复。');
  const moved = ordered.some((n) => {
    const before = n.accsNode!.layout;
    return (
      n.position.x !== before.x ||
      n.position.y !== before.y ||
      n.width !== before.width ||
      n.height !== before.height ||
      (n.accsNode!.envelope.parentNode ?? undefined) !== n.parentId
    );
  });
  const nodes: AccsNode[] = ordered.map((n) => {
    const env = pick(n.accsNode!.envelope, nodeKeys);
    const type = identifier(env.type, '原始节点类型');
    const data = pick(n.data.sourceData!, dataKeys);
    check(role(type) === n.data.kind, '节点类型与来源不一致。');
    const parent = n.parentId ? index.get(n.parentId) : undefined;
    if (type === 'child') {
      check(
        parent?.data.kind === 'platform' &&
          parent.data.platformId === n.data.platformId &&
          n.data.operationCode === data.code &&
          record(data.preset),
        '操作与原始平台或参数定义不一致。',
      );
      env.parentNode = parent.id;
      if (Object.hasOwn(data, 'parentNode')) data.parentNode = parent.id;
      sync(data.preset.properties, n.data.parameters);
    } else check(!n.parentId, '平台和起止节点不能嵌套。');
    const position = (!moved && point(env.position)) || { ...n.position };
    if (moved) {
      env.computedPosition = {
        ...(record(env.computedPosition) ? env.computedPosition : {}),
        x: n.position.x + (parent?.position.x ?? 0),
        y: n.position.y + (parent?.position.y ?? 0),
      };
      if (n.data.kind === 'platform') {
        env.dimensions = { width: n.width, height: n.height };
        if (record(env.style)) env.style = { ...env.style, width: n.width + 'px', height: n.height + 'px' };
      }
    }
    return { ...env, id: n.id, type, position, data };
  });
  const byId = new Map(nodes.map((n) => [n.id, n]));
  // Embedded nodes are repeated per edge in JSON. Stop before a large fan-out
  // can create an unbounded serialization in the browser.
  const encoder = new TextEncoder();
  const sizes = new Map(nodes.map((n) => [n.id, encoder.encode(JSON.stringify(n)).length]));
  let bytes = [...sizes.values()].reduce((sum, size) => sum + size, 0);
  const edges = document.edges.map((e) => {
    const sourceNode = byId.get(e.source),
      targetNode = byId.get(e.target);
    check(sourceNode && targetNode, '连线端点已不存在。');
    const raw = pick(e.accsEdge ?? {}, edgeKeys);
    bytes += sizes.get(e.source)! + sizes.get(e.target)! + encoder.encode(JSON.stringify(raw)).length;
    check(bytes <= 2 * 1024 * 1024, '原生流程超过 2 MB，无法发送校验。');
    return {
      ...raw,
      id: e.id,
      source: e.source,
      target: e.target,
      data: {
        ...(record(raw.data) ? raw.data : {}),
        sourceType: sourceNode.type,
        targetType: targetNode.type,
      },
      sourceNode,
      targetNode,
    };
  });
  return { nodes, edges };
}
