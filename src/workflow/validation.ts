import type { PropertySchema, WorkflowDocument, WorkflowIssue } from './types';
import { isEmptyParameter, isIntegerField, isNumericField } from './material-fields';
import { REVIEW_OPERATION_CODE } from './adapter';
import { integerArray, materialField, numericBounds, optionIndex, visibleFields } from './parameter-schema';

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

type ValidationGraph = Pick<WorkflowDocument, 'nodes' | 'edges' | 'route'>;

export function validateWorkflow(document: ValidationGraph): WorkflowIssue[] {
  const issues: WorkflowIssue[] = [];
  if (!document.nodes.length) return [{ severity: 'warning', code: 'empty', message: '流程为空；可以保存草稿，添加操作后再进行校验。' }];
  const nodesById = new Map(document.nodes.map((node) => [node.id, node]));
  const occupiedPlatforms = new Set(document.nodes.map((node) => node.parentId));
  const reactionIds = new Set(document.route?.reactions.map(({ id }) => id));
  const add = (nodeId: string, field: string, message: string, code = 'parameter') => issues.push({ severity: 'error', code, nodeId, field, message });
  function checkGroup(fields: PropertySchema[], values: Record<string,unknown>, nodeId:string, prefix='') {
    const active=visibleFields(fields,values);
    for (const field of active) {
      const path = prefix + field.key;
      const value = values[field.key];
      const link = field.meta_data?.quantity_for;
      if (link && !active.some(other =>
        (other.key===link || prefix+other.key===link) && materialField(other,fields,prefix+other.key))) {
        issues.push({ severity:'warning', code:'material-link', nodeId, field:path,
          message:(field.name || field.key)+'关联的物料未启用或未定义，未计入需求。' });
      }
      checkField(field, value, nodeId, path);
    }
  }
  function checkField(field: PropertySchema, value: unknown, nodeId: string, path: string) {
    const label = field.name || field.key;
    const isMaterialQuantity = !!field.meta_data?.quantity_for;
    const numericIssue = isMaterialQuantity ? 'material-quantity' : 'parameter';
    if (isEmptyParameter(value)) {
      if (field.required) add(nodeId, path, '请填写'+label+'。', numericIssue);
      return;
    }
    if (isNumericField(field)) {
      const {min,max}=numericBounds(field);
      if (typeof value !== 'number' || !Number.isFinite(value) || (isIntegerField(field) && !Number.isInteger(value))) {
        add(nodeId, path, label+'必须是有效'+(isIntegerField(field) ? '整数' : '数值')+'。', numericIssue);
        return;
      }
      if (min !== undefined && value < min) add(nodeId, path, label+'必须大于或等于 '+min+'。', numericIssue);
      if (max !== undefined && value > max) add(nodeId, path, label+'不得大于 '+max+'。', numericIssue);
    } else if (field.category === 'OBJECT') {
      if (!record(value)) { add(nodeId, path, label+'必须是结构化对象。'); return; }
      checkGroup(field.meta_data?.schema??[],value,nodeId,path+'.');
    } else if (integerArray(field)) {
      if (!Array.isArray(value) || value.some(item=>!Number.isSafeInteger(item)))
        add(nodeId,path,label+'的每一项都必须是整数。');
      else if (field.required && !value.length) add(nodeId,path,'请至少填写一项'+label+'。');
    } else if (['STRING', 'TEXT'].includes(field.category)) {
      if (typeof value !== 'string') add(nodeId, path, '请填写有效的'+label+'。');
      else if (field.meta_data?.max_length && value.length > field.meta_data.max_length)
        add(nodeId, path, label+'超过 '+field.meta_data.max_length+' 字符。');
    } else if (field.category === 'BOOLEAN') {
      if (typeof value !== 'boolean') add(nodeId, path, label+'必须是布尔值。');
    } else if (field.category !== 'ENUM') issues.push({ severity: 'warning', code: 'unsupported', nodeId, field: path, message: label+'使用未支持的字段类型 '+field.category+'，已保留原值。' });
    if ((field.category === 'ENUM' || field.meta_data?.options?.length) && optionIndex(field, value)<0)
      add(nodeId, path, label+'不在允许的选项中。', numericIssue);
  }
  for (const node of document.nodes) {
    if (node.data.kind === 'platform' && !occupiedPlatforms.has(node.id)) issues.push({ severity: 'warning', code: 'placeholder', nodeId: node.id, message: `${node.data.operationName}是空平台容器，请添加内部操作。` });
    if (node.data.kind === 'operation') {
      const parent = nodesById.get(node.parentId ?? '');
      if (!parent || parent.data.kind !== 'platform' || parent.data.platformId !== node.data.platformId) issues.push({ severity: 'error', code: 'parent', nodeId: node.id, message: '操作必须归属于匹配的平台容器。' });
      if (node.data.operationCode === REVIEW_OPERATION_CODE) {
        const origin = node.data.sourceData;
        if (!node.data.reactionId || !document.route || origin?.reactionId !== node.data.reactionId ||
            origin?.routeId !== document.route.routeId ||
            (document.route.provenance && origin?.resultId !== document.route.provenance.resultId)) {
          issues.push({severity:'warning',code:'review-link',nodeId:node.id,message:'当前反应关联与模型来源不一致，请重新核对。'});
        }
        if (node.data.parameters.reviewStatus !== 'checked') {
          issues.push({severity:'warning',code:'review-pending',nodeId:node.id,field:'reviewStatus',message:'模型预测待核对，尚未完成结构与反应关系评审。'});
        } else if (isEmptyParameter(node.data.parameters.confirmation)) {
          add(node.id, 'confirmation', '标记为已核对时，请记录复核依据。', 'review-evidence');
        }
      }
    }
    checkGroup(node.data.fields, node.data.parameters, node.id);
    if (node.data.reactionId && !reactionIds.has(node.data.reactionId)) issues.push({ severity: 'error', code: 'reaction', nodeId: node.id, message: '关联的反应已不存在，请重新选择。' });
  }
  const execution = document.nodes.filter((node) => node.data.kind !== 'platform');
  if (!execution.some((node) => node.data.kind === 'operation')) issues.push({ severity: 'warning', code: 'no-operations', message: '尚未添加真实实验操作，当前仅为流程框架。' });
  const starts = execution.filter((node) => node.data.kind === 'start');
  const ends = execution.filter((node) => node.data.kind === 'end');
  if (starts.length !== 1) issues.push({ severity: 'error', code: 'start-count', message: '流程需要且仅能包含一个开始节点。' });
  if (ends.length !== 1) issues.push({ severity: 'error', code: 'end-count', message: '流程需要且仅能包含一个结束节点。' });
  const execIds = new Set(execution.map((node) => node.id));
  const outgoing = new Map(execution.map((node) => [node.id, [] as string[]]));
  const incoming = new Map(execution.map((node) => [node.id, [] as string[]]));
  const indegree = new Map(execution.map((node) => [node.id, 0]));
  const pairs = new Set<string>();
  for (const edge of document.edges) {
    if (!nodesById.has(edge.source) || !nodesById.has(edge.target)) { issues.push({ severity: 'error', code: 'edge', message: '连线引用了不存在的节点。' }); continue; }
    if (!execIds.has(edge.source) || !execIds.has(edge.target)) { issues.push({ severity: 'error', code: 'container-edge', message: '平台是容器，请将连线连接到内部操作，而不是平台本身。' }); continue; }
    const pair = JSON.stringify([edge.source, edge.target]);
    if (pairs.has(pair)) issues.push({ severity: 'error', code: 'duplicate-edge', message: '存在重复连接。', nodeId: edge.source });
    pairs.add(pair);
    outgoing.get(edge.source)!.push(edge.target); incoming.get(edge.target)!.push(edge.source);
    indegree.set(edge.target, indegree.get(edge.target)! + 1);
    if (nodesById.get(edge.target)?.data.kind === 'start' || nodesById.get(edge.source)?.data.kind === 'end') issues.push({ severity: 'error', code: 'boundary-edge', message: '开始节点不能接收入边，结束节点不能产生出边。' });
  }
  const queue = [...execIds].filter((id) => indegree.get(id) === 0);
  for (let index = 0; index < queue.length; index++) {
    for (const next of outgoing.get(queue[index])!) {
      const degree = indegree.get(next)! - 1;
      indegree.set(next, degree);
      if (degree === 0) queue.push(next);
    }
  }
  if (queue.length !== execIds.size) issues.push({ severity: 'error', code: 'cycle', message: '存在循环连接；实验流程需要明确的先后顺序。' });
  const reachable = (seed: string, links: Map<string, string[]>) => { const visited = new Set<string>(); const stack = [seed]; while (stack.length) { const id = stack.pop()!; if (visited.has(id)) continue; visited.add(id); stack.push(...(links.get(id) ?? [])); } return visited; };
  if (starts.length === 1 && ends.length === 1) {
    const fromStart = reachable(starts[0].id, outgoing), toEnd = reachable(ends[0].id, incoming);
    for (const node of execution) if (!fromStart.has(node.id) || !toEnd.has(node.id)) issues.push({ severity: 'warning', code: 'disconnected', nodeId: node.id, message: `${node.data.operationName}尚未处于开始到结束的完整路径上。` });
  } else if (execution.length > 1 && !document.edges.length) issues.push({ severity: 'warning', code: 'disconnected', message: '操作尚未连接；请补充起止节点并建立完整流程。' });
  return issues;
}

export function connectionError(document: Pick<WorkflowDocument, 'nodes' | 'edges'>, source: string, target: string): string | null {
  if (source === target) return '不能把操作连接到自身。';
  const from = document.nodes.find((node) => node.id === source), to = document.nodes.find((node) => node.id === target);
  if (from?.data.kind === 'platform' || to?.data.kind === 'platform') return '平台是容器，请连接内部操作。';
  if (from?.data.kind === 'end') return '结束节点不能连接到其他节点。';
  if (to?.data.kind === 'start') return '不能向开始节点建立连接。';
  if (!from || !to) return '连接节点不存在。';
  const outgoing = new Map<string, string[]>();
  for (const edge of document.edges) {
    if (edge.source === source && edge.target === target) return '这两个操作已经连接。';
    const links = outgoing.get(edge.source) ?? [];
    links.push(edge.target);
    outgoing.set(edge.source, links);
  }
  const visited = new Set<string>(); const stack = [target];
  while (stack.length) { const id = stack.pop()!; if (id === source) return '该连接会形成循环，请调整流程顺序。'; if (visited.has(id)) continue; visited.add(id); stack.push(...(outgoing.get(id) ?? [])); }
  return null;
}
