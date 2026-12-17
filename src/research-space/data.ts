import type { EvidenceBundle, StepEvidence } from '../evidence/types';
import { readEvidence } from '../evidence/record';
import { moleculeIdentity, productSmiles, validateInput } from '../lib/chemistry';
import { REVIEW_OPERATION_CODE } from '../workflow/adapter';
import { hasExperimentName } from '../workflow/experiment';
import type { InferenceBatch } from '../store/inference-history';
import type { WorkspaceState } from '../store/useWorkspace';
import type { InferenceResult, MoleculeInput, ReactionStep, SynthesisRoute } from '../types';
import type { ExperimentRecord } from '../workflow/experiment';
import type { WorkflowDocument, WorkflowNode, WorkflowRouteLink } from '../workflow/types';

export const spaceKinds = [
  'target',
  'batch',
  'route',
  'reaction',
  'experiment',
  'operation',
  'evidence',
] as const;
export type SpaceKind = (typeof spaceKinds)[number];
export interface SpaceNode {
  /** Stable graph identifier. Use the original ids below for workspace navigation. */
  id: string;
  kind: SpaceKind;
  label: string;
  detail: string;
  active: boolean;
  current?: boolean;
  adopted?: boolean;
  snapshot?: boolean;
  unsaved?: boolean;
  missing?: boolean;
  unmapped?: boolean;
  ordinal?: number;
  smiles?: string;
  targetId?: string;
  batchId?: string;
  resultId?: string;
  routeId?: string;
  reactionId?: string;
  draftId?: string;
  nodeId?: string;
  source?: InferenceResult['source'];
  input?: MoleculeInput;
  batch?: InferenceBatch;
  result?: InferenceResult;
  route?: SynthesisRoute;
  reaction?: ReactionStep;
  link?: WorkflowRouteLink;
  document?: WorkflowDocument;
  operation?: WorkflowNode;
  evidence?: StepEvidence;
  bundle?: EvidenceBundle;
  /** Exact graph ids, useful for reverse navigation when ids repeat in another batch. */
  batchKey?: string;
  routeKey?: string;
  reactionKey?: string;
  experimentKey?: string;
  operationKey?: string;
  editor?: boolean;
}

export interface SpaceLink {
  source: string;
  target: string;
  kind: Exclude<SpaceKind, 'target'> | 'mapping';
}

export interface ResearchSpace {
  nodes: SpaceNode[];
  links: SpaceLink[];
  byId: Map<string, SpaceNode>;
  neighbors: Map<string, SpaceNode[]>;
  counts: Record<SpaceKind, number>;
  stats: { papers: number; patents: number; missing: number; unmapped: number };
  focusId?: string;
}

export type WorkspaceInput = Partial<Pick<WorkspaceState, 'activeBatchId' | 'result' | 'selectedRouteId'>> & {
  history?: readonly InferenceBatch[];
};
export type WorkflowInput = {
  drafts?: readonly ExperimentRecord[];
  document?: WorkflowDocument;
  hasUnsavedChanges?: boolean;
  selectedNodeId?: string | null;
};

const statusLabels: Record<InferenceBatch['status'], string> = {
  running: '推理中',
  cancelled: '已取消',
  failed: '推理失败',
  unavailable: '结果不可用',
  interrupted: '推理中断',
  succeeded: '推理完成',
};

// A route or operation id is only unique inside its owning record. Avoid
// delimiter collisions even when the upstream service uses compound ids.
const key = (kind: SpaceKind, ...parts: (string | number | null)[]) =>
  kind + ':' + encodeURIComponent(JSON.stringify(parts));

type Branch = {
  route: SpaceNode;
  reactions: Map<string, SpaceNode>;
  structures: Map<string, SynthesisRoute['nodes'][number]>;
};

function trackedDraft(workflow: WorkflowInput) {
  const current = workflow.document;
  const docs = new Map<string, WorkflowDocument>();
  for (const entry of workflow.drafts ?? []) docs.set(entry.document.id, entry.document);
  // Skip only the pristine, transient editor placeholder. A saved blank draft
  // and an unsaved change both have an identity worth showing.
  if (
    current &&
    (docs.has(current.id) ||
      workflow.hasUnsavedChanges ||
      current.accs ||
      current.route ||
      current.nodes.length ||
      current.edges.length ||
      current.description.trim() ||
      hasExperimentName(current.name))
  )
    docs.set(current.id, current);
  return docs;
}

function lookupSmiles() {
  const cache = new Map<string, string | undefined>();
  return (smiles?: string) => {
    if (!smiles || smiles.length > 50000) return;
    if (!cache.has(smiles)) {
      try {
        cache.set(smiles, moleculeIdentity(smiles));
      } catch {
        cache.set(smiles, undefined);
      }
    }
    return cache.get(smiles);
  };
}

function sameTime(a: string, b: string) {
  return a === b || Date.parse(a) === Date.parse(b);
}

// The explicit provenance is the only bridge to a live route. The user's
// current selection, a matching display name or a reused route id is insufficient.
function matches(link: WorkflowRouteLink, branch: Branch, identity: ReturnType<typeof lookupSmiles>) {
  const p = link.provenance;
  const { batch, result, route } = branch.route;
  if (
    !p ||
    !batch ||
    !result ||
    !route ||
    batch.status !== 'succeeded' ||
    batch.id !== p.batchId ||
    p.resultId !== result.id ||
    link.routeId !== route.id ||
    batch.source !== p.source ||
    result.source !== p.source ||
    (p.routeProvider && result.routeProvider && p.routeProvider !== result.routeProvider) ||
    !sameTime(result.createdAt, p.createdAt)
  )
    return false;
  const target = identity(link.target.smiles);
  return (
    !!target &&
    identity(productSmiles(p.input)) === target &&
    identity(productSmiles(result.input)) === target &&
    identity(productSmiles(batch.input)) === target &&
    identity(route.nodes.find((n) => n.kind === 'target')?.smiles) === target &&
    link.reactions.length === branch.reactions.size &&
    link.reactions.every((r) => branch.reactions.has(r.id)) &&
    new Set(link.reactions.map((r) => r.id)).size === link.reactions.length
  );
}

// A review stores its own reaction snapshot. Reject mismatched copies even
// when the manually selected reaction happens to share the same display label.
function reviewMatches(
  op: WorkflowNode,
  branch: Branch | undefined,
  identity: ReturnType<typeof lookupSmiles>,
) {
  const raw = op.data.sourceData;
  const reactionId = op.data.reactionId;
  if (
    !branch ||
    !reactionId ||
    raw?.source !== 'api' ||
    branch.route.source !== 'api' ||
    raw.routeId !== branch.route.routeId ||
    raw.reactionId !== reactionId ||
    !branch.route.resultId ||
    raw.resultId !== branch.route.resultId
  )
    return false;
  const linked = branch.reactions.get(reactionId);
  if (!linked) return false;
  // Older evidence bundles may only have immutable ids and no structure copies.
  const { reaction } = linked;
  function matchesNode(value: unknown, id?: string) {
    if (!value || typeof value !== 'object') return false;
    const node = value as { id?: unknown; smiles?: unknown; kind?: unknown };
    if (typeof node.smiles !== 'string') return false;
    const signature = identity(node.smiles);
    if (!signature) return false;
    if (id) return node.id === id && signature === identity(branch?.structures.get(id)?.smiles);
    return node.kind !== 'target' || signature === identity(branch?.route.smiles);
  }
  if (raw.output != null && !matchesNode(raw.output, reaction?.output)) return false;
  if (
    raw.inputs != null &&
    (!Array.isArray(raw.inputs) ||
      (reaction && raw.inputs.length !== reaction.inputs.length) ||
      !raw.inputs.every((n, i) => matchesNode(n, reaction?.inputs[i])))
  )
    return false;
  return true;
}

/** Projection only. No writes, generated records, remote lookups or automatic adoption. */
export function buildSpace(
  workspace: WorkspaceInput = {},
  workflow: WorkflowInput = {},
  options: { editor?: MoleculeInput } = {},
): ResearchSpace {
  const graph: ResearchSpace = {
    nodes: [],
    links: [],
    byId: new Map(),
    neighbors: new Map(),
    counts: { target: 0, batch: 0, route: 0, reaction: 0, experiment: 0, operation: 0, evidence: 0 },
    stats: { papers: 0, patents: 0, missing: 0, unmapped: 0 },
  };
  const identity = lookupSmiles();
  const papers = new Set<string>(),
    patents = new Set<string>();
  const targets = new Map<string, SpaceNode>();
  const routes = new Map<string, Branch>();
  function add(node: SpaceNode) {
    const existing = graph.byId.get(node.id);
    if (existing) return existing;
    graph.nodes.push(node);
    graph.byId.set(node.id, node);
    graph.neighbors.set(node.id, []);
    graph.counts[node.kind]++;
    return node;
  }
  function connect(parent: SpaceNode, child: SpaceNode, kind: SpaceLink['kind']) {
    graph.links.push({ source: parent.id, target: child.id, kind });
    graph.neighbors.get(parent.id)!.push(child);
    graph.neighbors.get(child.id)!.push(parent);
  }
  function targetFor(smiles: string, name: string | undefined, owner: string, input?: MoleculeInput) {
    const signature = identity(smiles);
    const id = signature ? key('target', signature) : key('target', null, owner);
    let target = targets.get(id);
    if (!target) {
      target = add({
        id,
        targetId: id,
        kind: 'target',
        label: name?.trim() || (signature ? '自定义目标' : '待核对目标'),
        detail: signature ? smiles : '结构信息不完整',
        active: false,
        smiles: signature ? smiles : undefined,
        input,
      });
      targets.set(id, target);
    } else if (target.label === '自定义目标' && name?.trim()) {
      target.label = name.trim();
    }
    return target;
  }

  let selectedOperation: SpaceNode | undefined, selectedDraft: SpaceNode | undefined;
  let selectedRoute: SpaceNode | undefined,
    selectedBatch: SpaceNode | undefined,
    editor: SpaceNode | undefined;
  if (options.editor) {
    try {
      const input = validateInput(options.editor);
      editor = targetFor(productSmiles(input), input.name, 'editor', options.editor);
      editor.active = editor.editor = true;
    } catch {
      /* A half-drawn structure or a multi-product reaction has no single target yet. */
    }
  }

  function addRoute(
    parent: SpaceNode,
    context: Partial<SpaceNode>,
    routeId: string,
    name: string,
    reactions: WorkflowRouteLink['reactions'],
    ordinal?: number,
  ) {
    const routeKey = key('route', parent.id, context.snapshot ? (context.draftId ?? null) : null, routeId);
    const active = !!context.active;
    const route = add({
      ...context,
      id: routeKey,
      routeKey,
      routeId,
      kind: 'route',
      label: name,
      ordinal,
      active,
      detail: [
        context.snapshot ? '来源快照' : context.adopted ? '已采用' : '候选',
        reactions.length + ' 个反应',
      ].join(' · '),
    });
    connect(parent, route, 'route');
    const indexed = new Map<string, SpaceNode>();
    const outputs = new Map(context.route?.nodes.map((n) => [n.id, n]));
    const duplicate = new Set<string>();
    reactions.forEach((item, i) => {
      if (indexed.has(item.id)) {
        duplicate.add(item.id);
        return;
      }
      const reaction = context.route?.reactions[i];
      const reactionKey = key('reaction', routeKey, item.id);
      const output = reaction && outputs.get(reaction.output);
      const node = add({
        ...context,
        id: reactionKey,
        kind: 'reaction',
        routeKey,
        routeId,
        reactionKey,
        reactionId: item.id,
        label: item.name,
        detail: '反应 ' + (i + 1) + ' · ' + (output?.name ?? name),
        ordinal: i + 1,
        active: false,
        reaction,
        smiles: output?.smiles,
        missing: context.source === 'api',
      });
      indexed.set(item.id, node);
      connect(route, node, 'reaction');
    });
    for (const id of duplicate) indexed.delete(id);
    return { route, reactions: indexed, structures: outputs };
  }

  const history = workspace.history ?? [];
  const live = workspace.result;
  function isLive(batch: InferenceBatch) {
    const stored = batch.result;
    if (!live || !stored) return false;
    if (live === stored) return true;
    return (
      live.id === stored.id &&
      live.source === stored.source &&
      live.routeProvider === stored.routeProvider &&
      sameTime(live.createdAt, stored.createdAt) &&
      identity(productSmiles(live.input)) === identity(productSmiles(stored.input))
    );
  }
  const candidates = workspace.activeBatchId
    ? history.filter((b) => b.id === workspace.activeBatchId)
    : history.filter(isLive);
  const activeBatch = candidates.length === 1 ? candidates[0] : candidates.find((b) => b.result === live);
  const liveBelongs = !!activeBatch && isLive(activeBatch);
  function addBatch(
    batch: InferenceBatch | undefined,
    result: InferenceResult | undefined,
    current: boolean,
  ) {
    const input = result?.input ?? batch?.input;
    if (!input) return;
    const batchId = batch?.id ?? (!activeBatch ? (workspace.activeBatchId ?? undefined) : undefined);
    const batchKey = key('batch', batchId ?? null, result?.id ?? null);
    if (graph.byId.has(batchKey)) return;
    const smiles = productSmiles(input);
    const name = input.name || result?.routes[0]?.nodes.find((n) => n.kind === 'target')?.name;
    const target = targetFor(smiles, name, batchKey, input);
    if (current) target.active = true;
    const source = result?.source ?? batch?.source;
    const channel =
      source === 'demo'
        ? '演示'
        : (result?.model?.name ?? (result?.routeProvider === 'intranet' ? '内网模型' : '模型接口'));
    const summary = result ? result.routes.length + ' 条路线' : statusLabels[batch!.status];
    const context = {
      batch,
      batchKey,
      batchId,
      result,
      resultId: result?.id,
      source,
      input,
      smiles,
      targetId: target.id,
      current,
    };
    const b = add({
      ...context,
      id: batchKey,
      kind: 'batch',
      label: '批次 ' + (batchId ?? result!.id).slice(0, 8),
      detail: channel + ' · ' + summary,
      active: current,
    });
    connect(target, b, 'batch');
    if (current) selectedBatch = b;
    result?.routes.forEach((route, i) => {
      const adopted =
        batch?.adoptedRouteId === route.id || (!batch && current && workspace.selectedRouteId === route.id);
      const active = current && (workspace.selectedRouteId ?? batch?.adoptedRouteId) === route.id;
      const branch = addRoute(
        b,
        { ...context, route, active, adopted },
        route.id,
        route.name,
        route.reactions,
        i + 1,
      );
      if (batch) routes.set(key('route', batch.id, result.id, route.id), branch);
      if (active) selectedRoute = branch.route;
    });
  }
  for (const batch of history) {
    const current = batch === activeBatch && (!live || liveBelongs);
    addBatch(batch, current && live ? live : (batch.result ?? undefined), current);
  }
  if (live && !liveBelongs) addBatch(undefined, live, true);

  for (const doc of trackedDraft(workflow).values()) {
    const id = key('experiment', doc.id);
    const current = doc === workflow.document;
    const unsaved = current && !!workflow.hasUnsavedChanges;
    const link = doc.route,
      p = link?.provenance;
    const ops = doc.nodes.filter((n) => n.data.kind === 'operation');
    const reviews = ops.filter((n) => n.data.operationCode === REVIEW_OPERATION_CODE);
    const reviewId = reviews[0]?.data.sourceData?.resultId;
    const snapshotResult =
      typeof reviewId === 'string' &&
      reviewId &&
      reviews.every(
        (n) =>
          n.data.sourceData?.source === 'api' &&
          n.data.sourceData.resultId === reviewId &&
          n.data.sourceData.routeId === link?.routeId,
      )
        ? reviewId
        : undefined;
    const candidate = p && link ? routes.get(key('route', p.batchId, p.resultId, link.routeId)) : undefined;
    let branch = link && candidate && matches(link, candidate, identity) ? candidate : undefined;
    if (link && !branch) {
      const target = targetFor(link.target.smiles, link.target.name, id, p?.input);
      branch = addRoute(
        target,
        {
          snapshot: true,
          document: doc,
          draftId: doc.id,
          link,
          source: p?.source ?? (snapshotResult ? 'api' : undefined),
          targetId: target.id,
          resultId: p?.resultId ?? snapshotResult,
          input: p?.input,
          smiles: link.target.smiles,
        },
        link.routeId,
        link.routeName,
        link.reactions,
      );
    }
    const invalid = new Set(reviews.filter((n) => !reviewMatches(n, branch, identity)));
    const bundle = reviews.length && !invalid.size ? readEvidence(doc) : undefined;
    const r = branch?.route;
    const context = {
      draftId: doc.id,
      document: doc,
      experimentKey: id,
      current,
      unsaved,
      link,
      targetId: r?.targetId,
      batchKey: r?.batchKey,
      batchId: r?.batchId,
      batch: r?.batch,
      result: r?.result,
      resultId: r?.resultId,
      route: r?.route,
      routeId: r?.routeId,
      routeKey: r?.routeKey,
      input: r?.input,
      snapshot: r?.snapshot,
      source: r?.source,
    };
    const experiment = add({
      ...context,
      id,
      kind: 'experiment',
      active: current,
      label: doc.name || '未命名实验',
      detail: [
        unsaved ? '未保存' : undefined,
        doc.accs ? 'ACCS' : undefined,
        r?.snapshot ? '仅来源快照' : r ? '关联路线' : '独立实验',
        ops.length + ' 个操作',
      ]
        .filter(Boolean)
        .join(' · '),
      smiles: link?.target.smiles,
      bundle,
    });
    if (r) connect(r, experiment, 'experiment');
    if (current) selectedDraft = experiment;
    const ids = new Set(link?.reactions.map((n) => n.id));
    const evidence = new Map(bundle?.steps.map((step) => [step.reactionId, step]));
    ops.forEach((op, i) => {
      const d = op.data;
      const raw = d.sourceData;
      const review = d.operationCode === REVIEW_OPERATION_CODE;
      const requested = d.reactionId;
      const reaction =
        requested && !invalid.has(op) && ids.has(requested) ? branch?.reactions.get(requested) : undefined;
      const step = review && reaction && requested ? evidence.get(requested) : undefined;
      const supported = step && !!(step.patents.length || step.papers.length);
      const active = current && workflow.selectedNodeId === op.id;
      const operationKey = key('operation', doc.id, op.id);
      const output = raw?.output as { smiles?: unknown } | undefined;
      const storedOutput =
        review && reaction && typeof output?.smiles === 'string' ? output.smiles : undefined;
      const assignment = {
        ...context,
        nodeId: op.id,
        operation: op,
        operationKey,
        ordinal: i + 1,
        smiles: reaction?.smiles ?? storedOutput,
        bundle: step ? bundle : undefined,
        reactionId: reaction?.reactionId,
        reactionKey: reaction?.id,
        reaction: reaction?.reaction,
      };
      const operation = add({
        ...assignment,
        id: operationKey,
        kind: 'operation',
        label: d.operationName,
        active,
        detail: '操作 ' + (i + 1) + ' · ' + (reaction?.label ?? (requested ? '关联待核对' : '未映射反应')),
        missing: review && !supported,
        unmapped: !reaction,
        evidence: step,
      });
      connect(experiment, operation, 'operation');
      if (active) selectedOperation = operation;
      if (!reaction) {
        graph.stats.unmapped++;
        experiment.unmapped = true;
        return;
      }
      connect(reaction, operation, 'mapping');
      if (!step || !supported) return;
      reaction.missing = false;
      step.papers.forEach((paper) => papers.add(paper.doi.toLowerCase()));
      step.patents.forEach((patent) => patents.add(patent.id));
      const source = add({
        ...assignment,
        id: key('evidence', doc.id, op.id, step.reactionId),
        kind: 'evidence',
        label: step.topic,
        detail: step.papers.length + ' 篇论文 · ' + step.patents.length + ' 件专利',
        active: false,
        evidence: step,
      });
      connect(operation, source, 'evidence');
      connect(reaction, source, 'evidence');
    });
  }
  graph.stats.papers = papers.size;
  graph.stats.patents = patents.size;
  graph.stats.missing = graph.nodes.filter((n) => n.kind === 'reaction' && n.missing).length;
  graph.focusId = (
    selectedOperation ??
    selectedDraft ??
    selectedRoute ??
    selectedBatch ??
    editor ??
    graph.nodes[0]
  )?.id;
  return graph;
}
