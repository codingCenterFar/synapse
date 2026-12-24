import { moleculeIdentity, productSmiles, validateInput } from '../lib/chemistry';
import type { InferenceBatch } from '../store/inference-history';
import type { MoleculeInput, SynthesisRoute } from '../types';
import type { WorkflowDocument, WorkflowRouteLink, WorkflowRouteProvenance, WorkflowScenarioBranch } from './types';

export function routeLinkFor(route: SynthesisRoute, batch: InferenceBatch): WorkflowRouteLink | null {
  const target = route.nodes.find((node) => node.kind === 'target');
  if (!target || !batch.result || !batch.adoptedAt || batch.adoptedRouteId !== route.id) return null;
  return {
    routeId: route.id,
    routeName: route.name,
    target: { name: target.name, smiles: target.smiles },
    reactions: route.reactions.map(({ id, name }) => ({ id, name })),
    provenance: {
      batchId: batch.id,
      resultId: batch.result.id,
      source: batch.result.source,
      ...(batch.result.routeProvider && {routeProvider:batch.result.routeProvider}),
      createdAt: batch.result.createdAt,
      adoptedAt: batch.adoptedAt,
      options: batch.options,
      input: batch.result.input,
    },
  };
}

export function routeLinksMatch(current: WorkflowRouteLink | undefined, next: WorkflowRouteLink): boolean {
  return !!current && current.routeId === next.routeId &&
    current.provenance?.batchId === next.provenance?.batchId && current.target.smiles === next.target.smiles;
}

export function affectedRouteMappings(document: WorkflowDocument) {
  const reactions = new Map(document.route?.reactions.map(({ id, name }) => [id, name]));
  return document.nodes.flatMap(({ id, data }) => data.reactionId ? [{
    nodeId: id,
    nodeName: data.operationName,
    reactionName: reactions.get(data.reactionId) ?? data.reactionId,
  }] : []);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonempty(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim();
}

function isDate(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

function within(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

export function readRouteProvenance(value: unknown, targetSmiles: string): WorkflowRouteProvenance {
  if (!isRecord(value) || !nonempty(value.batchId) || !nonempty(value.resultId) ||
      !isDate(value.createdAt) || !isDate(value.adoptedAt) || (value.source !== 'demo' && value.source !== 'api')) {
    throw new Error('路线追溯记录缺少有效的批次、来源或时间。');
  }
  const { options, input } = value;
  const channel=value.routeProvider;
  if(channel!==undefined && (value.source!=='api'||(channel!=='local'&&channel!=='intranet'&&channel!=='remote')))
    throw Error('推理服务来源无效。');
  if (!isRecord(options) || !within(options.maxRoutes, 1, 200) || !within(options.maxSteps, 1, 20) ||
      (options.strategy !== 'balanced' && options.strategy !== 'shortest' && options.strategy !== 'available')) {
    throw new Error('路线追溯记录的推理设置无效。');
  }
  if (!isRecord(input) || !nonempty(input.smiles) || (input.mode !== 'molecule' && input.mode !== 'reaction') ||
      (input.targetSmiles !== undefined && typeof input.targetSmiles !== 'string') ||
      (input.name !== undefined && typeof input.name !== 'string') || (input.molfile !== undefined && typeof input.molfile !== 'string')) {
    throw new Error('路线追溯记录的推理目标无效。');
  }
  const recordedInput: MoleculeInput = { smiles: input.smiles, mode: input.mode, name: input.name, molfile: input.molfile,
    ...(typeof input.targetSmiles === 'string' ? { targetSmiles: input.targetSmiles } : {}) };
  let targetsMatch = false;
  try {
    if (recordedInput.targetSmiles !== undefined) validateInput(recordedInput);
    targetsMatch = moleculeIdentity(productSmiles(recordedInput)) === moleculeIdentity(targetSmiles);
  }
  catch { /* Report the same integrity error for invalid and inconsistent structures. */ }
  if (!targetsMatch) throw new Error('路线目标与推理记录中的目标不一致。');
  return {
    batchId: value.batchId, resultId: value.resultId, source: value.source, createdAt: value.createdAt, adoptedAt: value.adoptedAt,
    ...(channel && {routeProvider:channel}),
    options: { maxRoutes: options.maxRoutes, maxSteps: options.maxSteps, strategy: options.strategy },
    input: recordedInput,
  };
}

const VALID_SCALES = new Set(['mg', 'g', 'kg', 'ton']);
const VALID_SEVERITIES = new Set(['error', 'warn', 'info']);

export function readScenarioBranch(value: unknown): WorkflowScenarioBranch {
  if (
    !isRecord(value) ||
    !nonempty(value.workspaceId) ||
    !nonempty(value.branchId) ||
    !nonempty(value.branchName) ||
    typeof value.targetScale !== 'string' ||
    !VALID_SCALES.has(value.targetScale) ||
    !within(value.totalSteps, 0, 200) ||
    !within(value.lls, 0, 200) ||
    !Array.isArray(value.manualSteps) ||
    !Array.isArray(value.scaleAlerts) ||
    !Array.isArray(value.acceptedCritiques)
  ) {
    throw new Error('推演分支追溯信息格式无效。');
  }
  const manualSteps = value.manualSteps.slice(0, 40).map((item) => {
    if (!isRecord(item) || !nonempty(item.reactionId) || !nonempty(item.name) || !within(item.estimatedSteps, 1, 20)) {
      throw new Error('推演分支中的人工经验步记录无效。');
    }
    return {
      reactionId: item.reactionId,
      name: item.name,
      estimatedSteps: item.estimatedSteps,
      notes: typeof item.notes === 'string' ? item.notes.slice(0, 600) : '',
    };
  });
  const scaleAlerts = value.scaleAlerts.slice(0, 40).map((item) => {
    if (!isRecord(item) || !nonempty(item.title) || typeof item.severity !== 'string' || !VALID_SEVERITIES.has(item.severity)) {
      throw new Error('推演分支中的放大风险记录无效。');
    }
    return {
      title: item.title.slice(0, 160),
      detail: typeof item.detail === 'string' ? item.detail.slice(0, 400) : '',
      severity: item.severity as 'error' | 'warn' | 'info',
    };
  });
  const acceptedCritiques = value.acceptedCritiques.slice(0, 40).map((item) => {
    if (!isRecord(item) || !nonempty(item.title)) {
      throw new Error('推演分支中的挑刺建议记录无效。');
    }
    return {
      dimension: typeof item.dimension === 'string' ? item.dimension.slice(0, 40) : 'selectivity',
      title: item.title.slice(0, 160),
      suggestion: typeof item.suggestion === 'string' ? item.suggestion.slice(0, 400) : '',
    };
  });
  return {
    workspaceId: value.workspaceId.slice(0, 100),
    branchId: value.branchId.slice(0, 100),
    branchName: value.branchName.slice(0, 120),
    targetScale: value.targetScale as WorkflowScenarioBranch['targetScale'],
    totalSteps: value.totalSteps,
    lls: value.lls,
    manualSteps,
    scaleAlerts,
    acceptedCritiques,
  };
}

const SCALE_LABELS: Record<WorkflowScenarioBranch['targetScale'], string> = {
  mg: '毫克级（10–500 mg）',
  g: '克级（1–500 g）',
  kg: '公斤级（1–50 kg）',
  ton: '吨级（100 kg–1 t+）',
};

export function formatScenarioHandoffNotes(branch: WorkflowScenarioBranch): {
  purpose: string;
  notes: string;
  notices: string[];
} {
  const scaleLabel = SCALE_LABELS[branch.targetScale];
  const purpose = `来自路线沙盘分支「${branch.branchName}」· 目标规模：${scaleLabel}（总 ${branch.totalSteps} 步 / LLS ${branch.lls} 步）`;
  const sections: string[] = [purpose];
  const notices: string[] = [];

  if (branch.manualSteps.length) {
    sections.push(
      '【人工经验步】\n' +
        branch.manualSteps
          .map((m) => `- ${m.name}（约 ${m.estimatedSteps} 步）：${m.notes || '待补充工艺细节'}`)
          .join('\n'),
    );
    notices.push(`沙盘路线含 ${branch.manualSteps.length} 个蓝虚线人工经验步，编排实验前请核对具体投料与中间体控制点。`);
  }
  if (branch.scaleAlerts.length) {
    sections.push(
      `【${scaleLabel}放大注意点】\n` +
        branch.scaleAlerts.map((a) => `- [${a.severity === 'error' ? '瓶颈' : '提醒'}] ${a.title}：${a.detail}`).join('\n'),
    );
    const errors = branch.scaleAlerts.filter((a) => a.severity === 'error').length;
    if (errors > 0) {
      notices.push(`当前目标规模（${scaleLabel}）存在 ${errors} 项放大硬瓶颈提示，已在实验备注中透传。`);
    }
  }
  if (branch.acceptedCritiques.length) {
    sections.push(
      '【已采纳 AI 化学挑刺建议】\n' +
        branch.acceptedCritiques.map((c) => `- ${c.title}：${c.suggestion}`).join('\n'),
    );
  }
  return {
    purpose: purpose.slice(0, 2000),
    notes: sections.join('\n\n').slice(0, 4000),
    notices,
  };
}
