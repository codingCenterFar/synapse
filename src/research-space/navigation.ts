import type { SpaceLevel, SpaceTarget } from '../assistant/bridge';
import { REVIEW_OPERATION_CODE } from '../workflow/adapter';
import { labProjection } from '../lab/workbench';
import { gallery } from '../lab/Gallery';
import type { WorkflowNode } from '../workflow/types';
import type { ResearchSpace, SpaceNode } from './data';
import type { SpaceEntry } from './context';
import type { Specimen, Wire } from './layout';

export interface Cursor {
  level: SpaceLevel;
  project: string;
  batch?: string;
  route?: string;
  draft?: string;
  reaction?: string;
  node?: string;
  op?: string;
  atom?: number;
}
export const catalog = 'catalog:';
const deviceCard = (n: WorkflowNode): SpaceNode => ({
  id: catalog + n.id,
  label: n.data.operationName,
  kind: 'experiment',
  detail: '设备库 · 三维示意',
  operation: n,
  active: false,
});
export function subjects(graph: ResearchSpace) {
  const projects = graph.nodes.filter((n) => n.kind === 'target' || n.kind === 'experiment');
  const examples = ['ACT-CPP-Parameters', 'ACT-REP-TASK', 'ACT-FRP-GeneralReact']
    .map((k) => gallery.find((g) => g.id === k))
    .filter((n): n is WorkflowNode => !!n);
  const devices = examples.map(deviceCard);
  if (!projects.length) return devices;
  if (projects.length === 1) return [devices[0], projects[0], devices[1]];
  if (projects.length === 2) return [projects[0], projects[1], devices[1]];
  return projects;
}
export function cursorFor(node: SpaceNode, level: SpaceLevel): Cursor {
  return {
    level,
    project: node.experimentKey ?? node.targetId ?? node.id,
    route: node.routeKey,
    batch: node.batchKey,
    draft: node.experimentKey,
    op: node.nodeId ?? node.operation?.id,
    reaction: node.reactionId,
  };
}
export function entrance(graph: ResearchSpace, entry: SpaceEntry): Cursor {
  const nodes = graph.nodes;
  const existing =
    entry.from === 'workflow'
      ? (nodes.find((n) => n.active && n.kind === 'operation') ??
        nodes.find((n) => n.current && n.kind === 'experiment'))
      : entry.from === 'routes'
        ? (nodes.find(
            (n) => n.kind === 'route' && n.batchId === entry.batchId && n.routeId === entry.routeId,
          ) ?? nodes.find((n) => n.kind === 'route' && n.active))
        : entry.from === 'strategy'
          ? nodes.find((n) => n.kind === 'batch' && 'batch:' + n.batchId === entry.strategyId)
          : entry.from === 'editor'
            ? nodes.find((n) => n.editor)
            : undefined;
  if (existing)
    return cursorFor(
      existing,
      existing.kind === 'operation' || existing.kind === 'experiment'
        ? 'lab'
        : existing.kind === 'route' || existing.kind === 'batch'
          ? 'routes'
          : 'overview',
    );
  const match = graph.focusId && graph.byId.get(graph.focusId);
  const initial = match || nodes.find((n) => n.editor) || subjects(graph)[0];
  return cursorFor(initial, 'overview');
}
export function missionCursor(graph: ResearchSpace, target: SpaceTarget) {
  const record = graph.nodes.find(
    (n) =>
      (target.draftId ? n.kind === 'experiment' && n.draftId === target.draftId : n.kind === 'route') &&
      n.batchId === target.batchId &&
      n.resultId === target.resultId &&
      n.routeId === target.routeId,
  );
  return record ? cursorFor(record, target.draftId ? 'lab' : 'routes') : undefined;
}

export function resolve(graph: ResearchSpace, c: Cursor) {
  const projects = subjects(graph);
  // A direct equipment-library link must keep working after real projects
  // have displaced the sample cards from the overview.
  const libraryItem = c.project.startsWith(catalog)
    ? gallery.find((n) => catalog + n.id === c.project)
    : undefined;
  const project =
    projects.find((n) => n.id === c.project) ??
    graph.byId.get(c.project) ??
    (libraryItem && deviceCard(libraryItem));
  const fromLibrary = !!libraryItem;
  const target = project?.targetId ? graph.byId.get(project.targetId) : undefined;
  const owner = project?.kind === 'experiment' && project.document ? project : undefined;
  const routeKey = owner?.routeKey ?? c.route;
  const selected = graph.byId.get(routeKey ?? '');
  const requested = selected?.kind === 'route' && selected.targetId === target?.id ? selected : undefined;
  // An imported snapshot can share a target and the same upstream ids with a live
  // result. A snapshot is a separate graph branch, even when another batch is active.
  const batches = graph.nodes.filter((n) => n.kind === 'batch' && !!target && n.targetId === target.id);
  const batchKey = owner?.batchKey ?? c.batch ?? requested?.batchKey ?? project?.batchKey;
  const snapshot = owner?.snapshot || requested?.snapshot;
  const batch = snapshot
    ? undefined
    : batchKey
      ? batches.find((n) => n.id === batchKey)
      : (batches.find((n) => n.current) ?? batches.find((n) => n.result) ?? batches[0]);
  const routes =
    batchKey && !batch && !snapshot
      ? []
      : graph.nodes.filter(
          (n) => n.kind === 'route' && !!target && n.targetId === target.id && n.batchKey === batch?.id,
        );
  // An explicit deep link which has gone stale must not select another
  // record just because that record is currently active.
  const route = routeKey
    ? routes.find((n) => n.id === requested?.id)
    : (routes.find((n) => n.adopted) ?? routes[0]);
  const result = route?.result ?? batch?.result;
  const drafts = graph.nodes.filter((n) => n.kind === 'experiment' && !!route && n.routeKey === route.id);
  const draft =
    owner ?? (c.draft ? drafts.find((n) => n.id === c.draft) : (drafts.find((n) => n.current) ?? drafts[0]));
  const doc = draft?.document;
  const operations = fromLibrary ? gallery : doc ? labProjection(doc.nodes).stations : [];
  const operationsById = new Map<string, SpaceNode>();
  if (doc)
    for (const item of graph.nodes) {
      if (item.kind === 'operation' && item.draftId === doc.id && item.nodeId)
        operationsById.set(item.nodeId, item);
    }
  const reactions = graph.nodes.filter((n) => n.kind === 'reaction' && n.routeKey === route?.id);
  const inLab = c.level === 'equipment' || c.level === 'lab' || (c.level === 'evidence' && !!c.op && !c.node);
  // In synthesis order the first reaction often produces an intermediate.
  // Keep the research target in view on entry, unless the user has already
  // followed a specific reaction or molecule.
  const targetNode =
    !inLab && !c.reaction && c.level !== 'evidence'
      ? route?.route?.nodes.find((n) => n.kind === 'target')
      : undefined;
  const nodeId = c.node ?? targetNode?.id;
  const member = route?.route?.nodes.find((n) => n.id === nodeId);
  const requestedReaction = nodeId
    ? reactions.find((n) => !!member && n.reaction?.output === member.id)
    : c.reaction
      ? reactions.find((n) => n.reactionId === c.reaction)
      : undefined;
  const opId = c.op ?? project?.operation?.id;
  const op = opId
    ? operations.find((n) => n.id === opId)
    : ((requestedReaction &&
        operations.find((n) => operationsById.get(n.id)?.reactionKey === requestedReaction.id)) ??
      operations[0]);
  const linked = op && operationsById.get(op.id);
  const reaction = inLab
    ? reactions.find((n) => n.id === linked?.reactionKey)
    : nodeId || c.reaction
      ? requestedReaction
      : reactions[0];
  // Never borrow a different draft's evidence when this one is stale or incomplete.
  const evidenceSource = reaction ? draft?.bundle : undefined;
  const available: SpaceLevel[] = ['overview'];
  if (target?.smiles) available.push('molecule');
  if (route) available.push('routes');
  if (doc || fromLibrary) available.push('lab');
  if (op) available.push('equipment');
  if (reaction || (inLab && op)) available.push('evidence');
  return {
    projects,
    project,
    fromLibrary,
    target,
    batch,
    batches,
    routes,
    route,
    result,
    drafts,
    draft,
    doc,
    operations,
    operationsById,
    op,
    linked,
    reactions,
    reaction,
    member,
    evidenceSource,
    available,
  };
}
export type SpaceContext = ReturnType<typeof resolve>;

const station = (op: WorkflowNode, i: number, s: SpaceContext): Specimen => {
  const linked = s.operationsById.get(op.id);
  const step = s.reactions.find((n) => n.id === linked?.reactionKey);
  const stored = op.data.sourceData?.output as { smiles?: string } | undefined;
  const review = op.data.operationCode === REVIEW_OPERATION_CODE;
  const smiles = review
    ? (linked?.smiles ?? (typeof stored?.smiles === 'string' ? stored.smiles : undefined))
    : undefined;
  return {
    id: op.id,
    title: op.data.operationName,
    caption: step?.label ?? (s.fromLibrary ? '设备库' : review ? '原始快照 · 待核对关联' : '实验操作'),
    index: i + 1,
    identity: 'instrument:' + (s.doc?.id ?? catalog) + ':' + op.id,
    smiles,
    code: op.data.operationCode,
    platform: op.data.platformId,
  };
};

export function present(s: SpaceContext, c: Cursor, limit = 9) {
  let items: Specimen[] = [],
    wires: Wire[] = [],
    selected = '';
  const mol = s.target?.smiles;
  if (c.level === 'overview') {
    selected = c.project;
    items = s.projects.map((n, i) => {
      const first =
        n.operation ??
        n.document?.nodes.find(
          (x) => x.data.kind === 'operation' && x.data.operationCode !== REVIEW_OPERATION_CODE,
        );
      const smiles = first ? undefined : n.smiles;
      return {
        id: n.id,
        index: i + 1,
        title: n.label,
        caption: n.detail,
        smiles,
        code: first?.data.operationCode,
        platform: first?.data.platformId,
        identity: smiles ? n.id : 'instrument:' + (n.draftId ?? catalog) + ':' + (first?.id ?? n.id),
      };
    });
  } else if (c.level === 'routes' && s.route?.route) {
    const r = s.route.route;
    items = r.nodes.map((m, i) => ({
      id: m.id,
      index: i + 1,
      title: m.name,
      caption: { target: '目标', intermediate: '中间体', starting: '原料' }[m.kind],
      smiles: m.smiles,
      identity: m.kind === 'target' ? s.target!.id : 'mol:' + s.route!.id + ':' + m.id,
    }));
    selected =
      s.member?.id ?? s.reaction?.reaction?.output ?? r.nodes.find((n) => n.kind === 'target')?.id ?? '';
    wires = r.edges;
  } else if (c.level === 'lab' || c.level === 'equipment' || (c.level === 'evidence' && c.op && !c.node)) {
    selected = s.op?.id ?? '';
    items = s.operations.map((n, i) => station(n, i, s));
    if (c.level !== 'lab') items = items.filter((n) => n.id === selected);
    else if (s.doc) wires = s.doc.edges;
  } else if (mol) {
    const output = c.level === 'evidence' || c.reaction ? s.reaction?.reaction?.output : undefined;
    const molecule = s.member ?? s.route?.route?.nodes.find((n) => n.id === output);
    const smiles = molecule?.smiles ?? mol;
    selected = molecule?.id ?? s.target!.id;
    items = [
      {
        id: selected,
        index: 1,
        title: molecule?.name ?? s.target!.label,
        caption: '分子结构',
        smiles,
        identity:
          !molecule || molecule.kind === 'target' ? s.target!.id : 'mol:' + s.route!.id + ':' + molecule.id,
      },
    ];
  }
  if (!items.some((n) => n.id === selected)) selected = items[0]?.id ?? '';
  // Long graphs can be traversed in full without allocating a mesh per record.
  const pageSize = Math.min(c.level === 'overview' ? 5 : 9, Math.max(1, limit));
  const offset =
    Math.floor(
      Math.max(
        0,
        items.findIndex((n) => n.id === selected),
      ) / pageSize,
    ) * pageSize;
  const visible = items.slice(offset, offset + pageSize);
  const ids = new Set(visible.map((n) => n.id));
  return {
    all: items,
    items: visible,
    selected,
    wires: wires.filter((w) => w.source !== w.target && ids.has(w.source) && ids.has(w.target)),
    offset,
  };
}
