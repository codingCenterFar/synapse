import { moleculeIdentity, productSmiles, validateInput } from '../lib/chemistry';
import type { InferenceBatch } from '../store/inference-history';
import type { MoleculeInput, SynthesisRoute } from '../types';
import type { WorkflowDocument, WorkflowRouteLink, WorkflowRouteProvenance } from './types';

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
