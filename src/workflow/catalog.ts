import userWorkflow from '../data/user-workflow.json';
import { emptyWorkflow, importWorkflow, REVIEW_PLATFORM_CODE, REVIEW_PLATFORM_ID } from './adapter';
import { manualOperations } from './operation-definitions';
import type { WorkflowDocument, WorkflowNode, WorkflowOperation, WorkflowPlatform } from './types';

export const PLATFORMS: WorkflowPlatform[] = [
  { id: 2, code: 'NOD-CPP', name: '过柱纯化平台', shortName: '过柱纯化', group: '分离与纯化', description: '已接入过柱操作定义' },
  { id: 3, code: 'NOD-SLP', name: '固液提纯平台', shortName: '固液提纯', group: '分离与纯化', description: '支持过滤、干燥、淬灭与萃取' },
  { id: 4, code: 'NOD-REP', name: '旋蒸平台', shortName: '旋蒸', group: '分离与纯化', description: '支持旋蒸任务' },
  { id: 5, code: 'NOD-FRP', name: '四釜反应平台', shortName: '四釜反应', group: '反应与配液', description: '支持液体加料、固体加料与反应' },
  { id: 6, code: 'NOD-HTRP', name: '高通量反应平台', shortName: '高通量反应', group: '反应与配液', description: '平台占位，等待操作定义' },
  { id: 7, code: 'NOD-DP', name: '精馏平台', shortName: '精馏', group: '分离与纯化', description: '平台占位，等待操作定义' },
  { id: 8, code: 'NOD-VSP', name: '西林瓶配液平台', shortName: '西林瓶配液', group: '反应与配液', description: '平台占位，等待操作定义' },
];
export const OPERATIONS: WorkflowOperation[] = manualOperations;
// A route review can be opened by id but is not equipment in the library.
const review: WorkflowPlatform = {
  id: REVIEW_PLATFORM_ID, code: REVIEW_PLATFORM_CODE, name: '路线评审', shortName: '路线评审',
  group: '研究记录', description: '用于核对模型预测的结构与反应关系，不连接设备。',
};
export const platformById = (id: number) => id === REVIEW_PLATFORM_ID ? review : PLATFORMS.find((item) => item.id === id)!;

export function createOperationNode(code: string, position: { x: number; y: number }): WorkflowNode {
  const operation = OPERATIONS.find((item) => item.code === code);
  if (!operation) throw new Error('操作定义不存在。');
  return { id: `operation-${crypto.randomUUID()}`, type: 'workflow', position, data: {
    kind: 'operation', platformId: operation.platformId, operationCode: operation.code, operationName: operation.name,
    fields: structuredClone(operation.fields), parameters: structuredClone(operation.defaults), note: '', sourceData: structuredClone(operation.sourceData),
  } };
}
export function createPlatformNode(platformId: number, position: { x: number; y: number }): WorkflowNode {
  const platform = platformById(platformId);
  if (!platform) throw new Error('平台不存在。');
  return { id: `platform-${crypto.randomUUID()}`, type: 'workflow', position, width: 320, height: 260, style: { width: 320, height: 260 }, data: {
    kind: 'platform', platformId, operationCode: platform.code, operationName: platform.name,
    fields: [], parameters: {}, note: '',
  } };
}
export function createBoundaryNode(kind: 'start' | 'end', position: { x: number; y: number }): WorkflowNode {
  return { id: `${kind}-${crypto.randomUUID()}`, type: 'workflow', position, data: {
    kind, platformId: 0, operationCode: kind === 'start' ? 'BASE-START' : 'BASE-END', operationName: kind === 'start' ? '开始节点' : '结束节点', fields: [], parameters: {}, note: '',
  } };
}
export const BUILTIN_TEMPLATES = [
  { id: 'blank', name: '空白工作流', description: '从一个节点开始，自由构建', badge: 'BLANK' },
  { id: 'reference', name: '参考图 · 纯化流程', description: '开始 → 过柱 → 过滤 → 干燥 → 结束，按参考图组织的可编辑草稿', badge: 'REFERENCE' },
  { id: 'user', name: '用户子操作示例', description: '3 个真实操作 · 保留原始参数 · 无连线', badge: 'YOUR DATA' },
  { id: 'basic', name: '基本实验框架', description: '平台规划草图 · 未配置操作与条件', badge: 'FRAMEWORK' },
];
export function builtinTemplate(id: string): WorkflowDocument {
  if (id === 'reference') {
    const doc = importWorkflow(userWorkflow);
    doc.name = '参考图 · 纯化流程';
    for (const group of doc.nodes.filter((node) => node.data.kind === 'platform')) {
      group.position = { x: 200, y: group.data.platformId === 2 ? 150 : 500 };
      const children = doc.nodes.filter((node) => node.parentId === group.id);
      children.forEach((node, index) => { node.position = { x: 48, y: 80 + index * 160 }; });
      group.width = 320; group.height = children.length === 1 ? 260 : 410;
      group.style = { width: group.width, height: group.height };
    }
    const start = createBoundaryNode('start', { x: 285, y: 30 });
    const end = createBoundaryNode('end', { x: 285, y: 1000 });
    const chain = [start, ...['ACT-CPP-Parameters', 'ACT-SLP-Filter', 'ACT-SLP-Drying'].map((code) => doc.nodes.find((node) => node.data.operationCode === code)!), end];
    doc.nodes.push(start, end);
    doc.edges = chain.slice(0, -1).map((node, index) => ({ id: `reference-edge-${index}`, source: node.id, target: chain[index + 1].id }));
    doc.notices = ['本模板按你提供的参考图组织开始、平台内部操作与结束，参数沿用附件样例。这里的连线属于参考流程预设，原始附件导入仍不补造连线；使用前需评估实际实验与设备条件。'];
    return doc;
  }
  if (id === 'user') {
    const doc = importWorkflow(userWorkflow);
    return doc;
  }
  if (id === 'basic') {
    const doc = emptyWorkflow('基本实验框架');
    doc.nodes = [createBoundaryNode('start', { x: 275, y: 30 }), ...[8, 5, 3, 2].map((platform, index) => createPlatformNode(platform, { x: 200, y: 150 + index * 320 })), createBoundaryNode('end', { x: 275, y: 1460 })];
    doc.notices = ['本框架只包含开始、结束和平台容器，没有操作或连线。请添加真实操作后连接完整流程；未生成实验条件。'];
    return doc;
  }
  return emptyWorkflow();
}
