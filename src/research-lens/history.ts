import { councilSummary } from '../parallel/council-checkpoint';
import { useMemo, useSyncExternalStore } from 'react';
import { readEvidence, validateBundle } from '../evidence/record';
import type { EvidenceBundle } from '../evidence/types';
import { buildSpace } from '../research-space/data';
import { readStoredBatch, type InferenceBatch, type ResearchBranch } from '../store/inference-history';
import { useWorkspace } from '../store/useWorkspace';
import type { SynthesisRoute } from '../types';
import { emptyWorkflow, REVIEW_OPERATION_CODE } from '../workflow/adapter';
import { readDraftLibrary, restoreExperiment, type ExperimentRecord } from '../workflow/experiment';
import { routeLinkFor } from '../workflow/route-link';
import { useWorkflow } from '../workflow/store';
import { checkpoint, readRevisions, REVISION_KEY } from './history-revisions';

export type Comparison = {
  base: string;
  candidate: string;
  mode: 'overlay' | 'lab' | 'evidence';
  mix: number;
};
function comparisonFor(batch: InferenceBatch | undefined, pair?: Comparison) {
  if (
    !pair ||
    !batch?.result ||
    !['overlay', 'lab', 'evidence'].includes(pair.mode) ||
    !Number.isFinite(pair.mix) ||
    pair.mix < 0 ||
    pair.mix > 1 ||
    ![pair.base, pair.candidate].every((id) => batch.result?.routes.some((route) => route.id === id))
  )
    return;
  return { base: pair.base, candidate: pair.candidate, mode: pair.mode, mix: pair.mix };
}

export interface TimelineNode {
  id: string;
  kind: 'inference' | 'adoption' | 'draft' | 'evidence' | 'snapshot' | 'branch';
  at: string;
  title: string;
  summary: string;
  batch?: InferenceBatch;
  route?: SynthesisRoute;
  draft?: ExperimentRecord;
  evidence?: EvidenceBundle[];
  comparison?: Comparison;
  parentId?: string;
  branchId?: string;
  branchName?: string;
  canFork: boolean;
  reason?: string;
  /** A versioned copy. Its draft ID must never be taken as permission to edit the current draft. */
  archived?: boolean;
}

export interface ForkResult {
  id: string;
  batchId?: string;
  draftId?: string;
  routeId?: string;
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'length' | 'key'>;
type Workspace = typeof useWorkspace;
type Workflow = typeof useWorkflow;
export const RESEARCH_VERSION_PREFIX = 'synapse.research.version.v1:';
const invalid = '该实验的原始批次、路线或反应关联不完整，请先核对来源。';
const failed = '未能写入版本，请检查本地存储空间与浏览器权限。';
const rootOf = (batch: InferenceBatch) => batch.branch?.id ?? 'inference:' + JSON.stringify(batch.id);
const adopted = (batch: InferenceBatch, routeId: string, at: string) =>
  batch.branch?.createdAt === at && batch.branch.routeId === routeId
    ? batch.branch.id
    : 'adoption:' + JSON.stringify([batch.id, routeId, at]);
const draftKey = (draft: ExperimentRecord) =>
  'draft:' + JSON.stringify([draft.document.id, draft.document.updatedAt]);
const lineage = (branch?: ResearchBranch) => (branch ? { branchId: branch.id, branchName: branch.name } : {});
const reason = (message: string) => ({ canFork: false, reason: message });
const status = {
  running: '推理中',
  cancelled: '已取消',
  failed: '推理失败',
  interrupted: '推理中断',
  unavailable: '结果不可用',
  succeeded: '推理完成',
};
const description = (draft: ExperimentRecord) => {
  const operations = draft.document.nodes.filter((n) => n.data.kind === 'operation');
  return (
    operations.length +
    ' 项操作 · ' +
    operations.filter((n) => n.data.reactionId).length +
    ' 项关联反应 · ' +
    Object.values(draft.stocks).filter((e) => e.available.trim()).length +
    ' 条核料记录'
  );
};

// Results are immutable in this store. Keep a qualified reference, not a second copy
// of every candidate graph, and retain the exact choice as of this event.
interface SavedVersion {
  version: 1;
  id: string;
  at: string;
  kind: 'snapshot' | 'branch';
  title: string;
  parentId: string;
  batchId?: string;
  resultId?: string;
  resultAt?: string;
  routeId?: string;
  adoptedRouteId?: string | null;
  adoptedAt?: string | null;
  draft?: ExperimentRecord;
  evidence?: EvidenceBundle[];
  comparison?: Comparison;
}

function evidenceFor(batch: InferenceBatch | undefined, evidence?: EvidenceBundle[]) {
  if (!evidence || (Array.isArray(evidence) && !evidence.length)) return;
  const result = batch?.result;
  if (
    !result ||
    result.source !== 'api' ||
    !Array.isArray(evidence) ||
    evidence.length > result.routes.length
  )
    throw Error('检索记录与当前模型批次不匹配。');
  const seen = new Set<string>();
  return evidence.map((bundle) => {
    const route = result.routes.find((r) => r.id === bundle?.routeId);
    if (!route || seen.has(route.id)) throw Error('检索记录中有无效或重复的路线。');
    seen.add(route.id);
    return validateBundle(
      bundle,
      result.id,
      route.id,
      route.reactions.map((r) => r.id),
    );
  });
}

function readEvidenceFor(batch: InferenceBatch | undefined, version?: SavedVersion) {
  try {
    return evidenceFor(batch, version?.evidence);
  } catch {
    return;
  }
}

function savedVersions(storage?: StorageLike): SavedVersion[] {
  const versions: SavedVersion[] = [];
  if (!storage) return versions;
  try {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!key?.startsWith(RESEARCH_VERSION_PREFIX)) continue;
      try {
        const item = JSON.parse(storage.getItem(key) ?? 'null') as SavedVersion;
        if (
          item?.version !== 1 ||
          key !== RESEARCH_VERSION_PREFIX + item.id ||
          !['branch', 'snapshot'].includes(item.kind) ||
          typeof item.id !== 'string' ||
          !item.id.startsWith(item.kind + ':') ||
          !Number.isFinite(Date.parse(item.at)) ||
          typeof item.title !== 'string' ||
          !item.title.trim() ||
          item.title.length > 80 ||
          typeof item.parentId !== 'string' ||
          item.parentId === item.id ||
          (!item.draft && !item.batchId)
        )
          continue;
        if (item.draft) item.draft = restoreExperiment(item.draft);
        versions.push(item);
      } catch {
        /* Isolate corrupted versions from other research records. */
      }
    }
  } catch {
    /* The current session's ordinary records are still available. */
  }
  return versions;
}

function historical(batch: InferenceBatch, routeId: string | null, at: string | null): InferenceBatch {
  // Avoid a quadratic copy of all prior choices into each historical row.
  return { ...batch, adoptedRouteId: routeId, adoptedAt: at, adoptions: undefined };
}

export function matchesResearchDraft(
  batch: InferenceBatch | undefined,
  route: SynthesisRoute | undefined,
  draft: ExperimentRecord,
) {
  const doc = draft.document;
  if (!doc.route) return !batch && !route;
  if (!batch?.result || !route || doc.route.routeId !== route.id) return false;
  const graph = buildSpace(
    { history: [{ ...batch, result: { ...batch.result, routes: [route] } }] },
    { drafts: [draft] },
  );
  const linked = graph.nodes.find((n) => n.kind === 'experiment' && n.document === doc);
  if (!linked || linked.snapshot || linked.batchId !== batch.id || linked.routeId !== route.id) return false;
  for (const n of graph.nodes) {
    if (n.kind !== 'operation' || !n.operation) continue;
    const data = n.operation.data;
    if (data.reactionId && !n.reactionId) return false;
    if (data.operationCode === REVIEW_OPERATION_CODE) {
      const stored = data.sourceData?.prediction as { template?: unknown } | undefined;
      if (stored?.template !== undefined && stored.template !== n.reaction?.prediction?.template)
        return false;
    }
  }
  return (
    !doc.nodes.some((n) => n.data.operationCode === REVIEW_OPERATION_CODE && n.data.sourceData?.evidence) ||
    !!readEvidence(doc)
  );
}

/** Use the previewed candidate on the new branch only. Do not adopt it in the original batch. */
export function timelineForRoute(
  batch: InferenceBatch,
  route: SynthesisRoute,
  draft?: ExperimentRecord,
  parentId?: string,
): TimelineNode {
  const original = batch.result?.routes.find((r) => r.id === route.id);
  const valid =
    !!original &&
    (original === route || JSON.stringify(original) === JSON.stringify(route)) &&
    (!draft || matchesResearchDraft(batch, original, draft));
  return {
    id: parentId ?? rootOf(batch),
    kind: 'inference',
    at: batch.finishedAt ?? batch.startedAt,
    title: route.name,
    summary: draft ? description(draft) : '已选候选 · ' + route.steps + ' 步反应',
    batch,
    route,
    draft,
    ...lineage(batch.branch),
    ...(valid ? { canFork: true } : reason(invalid)),
  };
}

export function timelineNodes(
  history: readonly InferenceBatch[],
  drafts: readonly ExperimentRecord[],
  storage?: StorageLike,
) {
  const rows: TimelineNode[] = [];
  const batches = new Map(history.map((b) => [b.id, b]));
  const versions = savedVersions(storage);
  const origins = new Map<string, ResearchBranch>();
  const studies = new Map<string, TimelineNode>();
  // A child can be retained before its parent, or after the parent has moved
  // to another revision. Never silently attach it to that newer version.
  function sourceKey(batch: InferenceBatch, id: string, revision: number) {
    return JSON.stringify([
      batch.branch?.parentId,
      batch.branch?.study?.startedAt,
      batch.input.targetSmiles ?? batch.input.smiles,
      id,
      revision,
    ]);
  }
  const retained = new Map<string, string>();
  for (const batch of history) {
    const branch = batch.branch,
      study = branch?.study;
    if (branch && study) retained.set(sourceKey(batch, study.branchId, study.revision), branch.id);
  }
  function parentFor(batch: InferenceBatch, branch: ResearchBranch) {
    let parentId = branch.parentId;
    for (const ref of branch.study?.ancestors ?? []) {
      const key = sourceKey(batch, ref.id, ref.revision);
      const ancestor = retained.get(key);
      if (ancestor) {
        parentId = ancestor;
        continue;
      }
      // Missing ancestors are provenance labels only. Do not invent a
      // result, expose an unretained experiment, or allow a fork from it.
      const id = 'origin:' + key;
      if (!studies.has(id))
        studies.set(id, {
          id,
          parentId,
          kind: 'snapshot',
          title: ref.id + ' · R' + ref.revision + ' · 衍生来源',
          at: branch.study!.startedAt,
          summary: '只记录了来源分支和当时的版本。',
          ...reason('此版本未单独保留，请选择已有结果的分支。'),
        });
      parentId = id;
    }
    return parentId;
  }
  const branches = new Map(versions.filter((v) => v.kind === 'branch').map((v) => [v.id, v]));
  const draftIds = new Set(drafts.map((d) => d.document.id));
  for (const batch of history) {
    const result = batch.result;
    const branch = batch.branch;
    const id = rootOf(batch);
    const title = batch.input.name || batch.input.targetSmiles || batch.input.smiles;
    if (branch && result) {
      // A shared goal is not an inference batch. Each child owns its original
      // candidates, including when separate searches converge on the same route.
      if (branch.study && !studies.has(branch.parentId)) {
        studies.set(branch.parentId, {
          id: branch.parentId,
          kind: 'snapshot',
          title: (branch.study.council ? '多角色研究 · ' : '多策略研究 · ') + title,
          summary: branch.study.council ? branch.study.council.size + ' 位研究角色。选择分支查看保留时的策略、核对记录与推理批次。' : '同一目标下分别保留的策略与实验。选择分支查看对应的推理批次。',
          at: branch.study.startedAt,
          ...reason('请从下属策略分支继续研究。'),
        });
      }
      const archivedVersion = branches.get(id);
      const copy = archivedVersion?.batchId === batch.id ? archivedVersion : undefined;
      const draft = copy?.draft?.document.id === branch.draftId ? copy?.draft : undefined;
      const route = result.routes.find((r) => r.id === branch.routeId);
      const archived = historical(batch, route?.id ?? null, route ? branch.createdAt : null);
      if (branch.draftId) origins.set(branch.draftId, branch);
      const valid = !branch.draftId || (!!draft && matchesResearchDraft(archived, route, draft));
      rows.push({
        id,
        kind: 'branch',
        title: branch.name,
        at: branch.createdAt,
        parentId: parentFor(batch, branch),
        batch: archived,
        route,
        draft,
        evidence: readEvidenceFor(archived, copy),
        comparison: comparisonFor(archived, copy?.comparison),
        archived: true,
        ...lineage(branch),
        summary: [
          branch.study?.recommended && '保留时推荐',
          title,
          route?.name,
          councilSummary(branch.study?.council),
          branch.study?.decision,
          branch.study?.limit && '最多 ' + branch.study.limit + ' 步',
          branch.study?.preferred && '指定候选 ' + branch.study.preferred,
          branch.study?.agentPick && '智能体选择候选 ' + branch.study.agentPick,
          branch.study?.exploration && '主指标并列，优先探索第 ' + branch.study.exploration + ' 条候选',
          branch.study?.constraint &&
            (branch.study.constraint.mode === 'buy' ? '禁止外购 ' : '排除 ') + branch.study.constraint.name,
          draft && description(draft),
        ]
          .filter(Boolean)
          .join(' · '),
        ...(valid ? { canFork: true } : reason('未找到原始分支的草稿版本，请查看当前实验。')),
      });
    } else {
      rows.push({
        id,
        kind: 'inference',
        at: batch.finishedAt ?? batch.startedAt,
        title,
        summary: result
          ? (batch.source === 'demo' ? '内置演示' : '模型推理') + ' · ' + result.routes.length + ' 条候选'
          : status[batch.status],
        batch: historical(batch, null, null),
        ...(result ? { canFork: true } : reason('该批次没有可复用的推理结果。')),
      });
    }
    let previous = id;
    const choices = [...(batch.adoptions ?? [])];
    if (batch.adoptedRouteId && batch.adoptedAt)
      choices.push({ routeId: batch.adoptedRouteId, at: batch.adoptedAt });
    for (const choice of choices) {
      const route = result?.routes.find((r) => r.id === choice.routeId);
      const key = adopted(batch, choice.routeId, choice.at);
      if (!route || key === previous) continue;
      rows.push({
        id: key,
        kind: 'adoption',
        at: choice.at,
        title: route.name,
        summary: title + ' · ' + route.steps + ' 步反应',
        parentId: previous,
        batch: historical(batch, route.id, choice.at),
        route,
        ...lineage(branch),
        canFork: true,
      });
      previous = key;
    }
  }
  for (const item of branches.values()) {
    if (item.batchId || !item.draft || item.draft.document.route || !draftIds.has(item.draft.document.id))
      continue;
    const origin = { id: item.id, name: item.title, parentId: item.parentId, createdAt: item.at };
    origins.set(item.draft.document.id, origin);
    rows.push({
      id: item.id,
      kind: 'branch',
      title: item.title,
      parentId: item.parentId,
      at: item.at,
      draft: item.draft,
      archived: true,
      ...lineage(origin),
      summary: description(item.draft),
      canFork: true,
    });
  }
  const byId = new Set(rows.map((r) => r.id));
  function addDraft(draft: ExperimentRecord, versionId?: string) {
    const doc = draft.document;
    const link = doc.route,
      p = link?.provenance;
    const batch = p ? batches.get(p.batchId) : undefined;
    const route = batch?.result?.routes.find((r) => r.id === link?.routeId);
    const valid = matchesResearchDraft(batch, route, draft);
    const origin = origins.get(doc.id) ?? batch?.branch;
    const source = batch && p && route ? adopted(batch, route.id, p.adoptedAt) : undefined;
    const parentId = source && byId.has(source) ? source : (origin?.id ?? (batch && rootOf(batch)));
    // A saved branch can still point to this exact draft state once it has
    // moved into the tab's automatic history. Never silently move that link
    // to the latest state of a subsequently edited document.
    const versionKey = draftKey(draft);
    const node: TimelineNode = {
      kind: 'draft',
      id: byId.has(versionKey) && versionId ? versionId : versionKey,
      at: doc.updatedAt,
      title: doc.name || '未命名实验',
      summary: (versionId ? '历史编辑 · ' : '') + description(draft),
      draft,
      archived: !!versionId,
      ...(valid
        ? {
            canFork: true,
            parentId,
            route,
            batch: batch && p && route ? historical(batch, route.id, p.adoptedAt) : undefined,
            ...lineage(origin),
          }
        : reason(invalid)),
    };
    byId.add(node.id);
    rows.push(node);
    const evidence = valid && readEvidence(doc);
    if (evidence) {
      const papers = new Set(evidence.steps.flatMap((s) => s.papers.map((r) => r.doi.toLowerCase())));
      const patents = new Set(evidence.steps.flatMap((s) => s.patents.map((r) => r.id)));
      rows.push({
        ...node,
        id: 'evidence:' + node.id,
        kind: 'evidence',
        parentId: node.id,
        title: '实验依据 · ' + (route?.name ?? doc.name),
        summary:
          papers.size + ' 篇论文 · ' + patents.size + ' 项专利 · ' + (versionId ? '历史版本' : '当前草稿'),
      });
    }
  }
  drafts.forEach((d) => addDraft(d));
  readRevisions(storage).forEach(({ id, draft }) => {
    const live = drafts.find((d) => d.document.id === draft.document.id);
    if (
      live &&
      (live.document.updatedAt !== draft.document.updatedAt ||
        JSON.stringify(restoreExperiment(live)) !== JSON.stringify(draft))
    )
      addDraft(draft, id);
  });
  for (const v of versions) {
    if (v.kind !== 'snapshot') continue;
    const live = v.batchId ? batches.get(v.batchId) : undefined;
    const batch =
      live && live.result?.id === v.resultId && live.result?.createdAt === v.resultAt
        ? historical(live, v.adoptedRouteId ?? null, v.adoptedAt ?? null)
        : undefined;
    const route = batch?.result?.routes.find((r) => r.id === v.routeId);
    const valid =
      (!v.batchId || !!batch) &&
      (!v.routeId || !!route) &&
      (!v.draft || matchesResearchDraft(batch, route, v.draft));
    const origin = v.draft ? (origins.get(v.draft.document.id) ?? batch?.branch) : batch?.branch;
    rows.push({
      id: v.id,
      kind: v.kind,
      at: v.at,
      title: v.title,
      summary: v.draft ? description(v.draft) : (route?.name ?? batch?.input.name ?? '推理结果'),
      parentId: v.parentId,
      batch,
      route,
      draft: v.draft,
      evidence: readEvidenceFor(batch, v),
      comparison: comparisonFor(batch, v.comparison),
      archived: true,
      ...lineage(origin),
      ...(valid ? { canFork: true } : reason(invalid)),
    });
  }
  rows.push(...studies.values());
  const order = { inference: 0, branch: 1, adoption: 2, draft: 3, evidence: 4, snapshot: 5 };
  return rows.sort(
    (a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0) || order[b.kind] - order[a.kind],
  );
}

function label(value: string) {
  const name = value.trim();
  if (!name || name.length > 80 || /\p{Cc}/u.test(name)) throw Error('请输入 1 至 80 个字符的单行名称。');
  return name;
}

function ensureSource(node: TimelineNode, state: ReturnType<Workspace['getState']>, storage: StorageLike) {
  if (!node.canFork || (!node.draft && !node.batch)) throw Error(node.reason ?? invalid);
  const { batch, route, draft } = node;
  if (batch) {
    const live = state.history.find((b) => b.id === batch.id);
    if (
      !live?.result ||
      !batch.result ||
      live.status !== 'succeeded' ||
      (live.result !== batch.result && JSON.stringify(live.result) !== JSON.stringify(batch.result)) ||
      (route && !live.result.routes.some((r) => r === route || JSON.stringify(r) === JSON.stringify(route)))
    )
      throw Error(invalid);
    const stored = readStoredBatch(storage, batch.id);
    if (
      !stored?.result ||
      stored.result.id !== batch.result.id ||
      stored.result.createdAt !== batch.result.createdAt ||
      stored.source !== batch.source ||
      stored.result.routeProvider !== batch.result.routeProvider ||
      JSON.stringify(stored.result.routes) !== JSON.stringify(batch.result.routes)
    )
      throw Error('原始推理记录已变化或未保存，请重新打开推理历史。');
  }
  if (draft && !matchesResearchDraft(batch, route, draft)) throw Error(invalid);
  // A live row may have changed in another tab while the confirmation was
  // open. An explicitly archived row, by contrast, intentionally uses old data.
  if (draft && !node.archived) {
    const saved = readDraftLibrary(storage).drafts.find((d) => d.document.id === draft.document.id);
    if (!saved || JSON.stringify(saved) !== JSON.stringify(restoreExperiment(draft)))
      throw Error('实验已变化，请先重新打开草稿核对当前版本。');
  }
}

function persist(storage: StorageLike, item: SavedVersion) {
  const key = RESEARCH_VERSION_PREFIX + item.id;
  if (storage.getItem(key) !== null) throw Error('编号冲突，请重试。');
  const text = JSON.stringify(item);
  try {
    storage.setItem(key, text);
  } catch {
    throw Error(failed);
  }
  return () => {
    if (storage.getItem(key) === text) storage.removeItem(key);
  };
}

let revision = 0;
const listeners = new Set<() => void>();
function notify() {
  revision++;
  listeners.forEach((fn) => fn());
}
function subscribe(fn: () => void) {
  listeners.add(fn);
  function changed(e: StorageEvent) {
    if (!e.key || e.key === REVISION_KEY || e.key.startsWith(RESEARCH_VERSION_PREFIX)) notify();
  }
  if (typeof window !== 'undefined') window.addEventListener('storage', changed);
  return () => {
    listeners.delete(fn);
    if (typeof window !== 'undefined') window.removeEventListener('storage', changed);
  };
}
function browserStorage() {
  try {
    return typeof window === 'undefined' ? undefined : window.localStorage;
  } catch {
    return;
  }
}

export function useTimeline() {
  const history = useWorkspace((s) => s.history);
  const drafts = useWorkflow((s) => s.drafts);
  const version = useSyncExternalStore(
    subscribe,
    () => revision,
    () => 0,
  );
  return useMemo(() => timelineNodes(history, drafts, browserStorage()), [history, drafts, version]);
}

export function createResearchHistory(workspace: Workspace, workflow: Workflow, storage?: StorageLike) {
  function saveSnapshot(node: TimelineNode, name?: string) {
    if (!storage) throw Error(failed);
    if (
      node.draft &&
      !node.archived &&
      workflow.getState().hasUnsavedChanges &&
      workflow.getState().document.id === node.draft.document.id
    )
      throw Error('当前实验有未保存的修改，请先保存或导出。');
    ensureSource(node, workspace.getState(), storage);
    const title = label(name ?? ('版本 · ' + node.title).slice(0, 80));
    const id = 'snapshot:' + crypto.randomUUID();
    const { batch, route, draft } = node;
    const copy = draft && restoreExperiment(draft);
    persist(storage, {
      id,
      version: 1,
      kind: 'snapshot',
      title,
      at: new Date().toISOString(),
      parentId: node.id,
      batchId: batch?.id,
      resultId: batch?.result?.id,
      resultAt: batch?.result?.createdAt,
      routeId: route?.id,
      adoptedRouteId: batch?.adoptedRouteId,
      adoptedAt: batch?.adoptedAt,
      draft: copy,
      evidence: evidenceFor(batch, node.evidence),
      comparison: comparisonFor(batch, node.comparison),
    });
    if (draft && !node.archived) checkpoint(storage, draft);
    notify();
    return id;
  }

  function forkResearch(node: TimelineNode, name: string): ForkResult {
    if (!storage) throw Error(failed);
    const ws = workspace.getState();
    ensureSource(node, ws, storage);
    if (ws.step === 'loading') throw Error('请等待当前推理完成后再创建分支。');
    if (node.draft && workflow.getState().hasUnsavedChanges)
      throw Error('当前实验有未保存的修改，请先保存或导出。');
    const title = label(name);
    const id = 'branch:' + crypto.randomUUID();
    const at = new Date().toISOString();
    const draftId = node.draft ? emptyWorkflow().id : undefined;
    const routeId = node.route?.id;
    const evidence = evidenceFor(node.batch, node.evidence);
    const comparison = comparisonFor(node.batch, node.comparison);
    const branch: ResearchBranch = { id, name: title, parentId: node.id, createdAt: at, routeId, draftId };
    function copyDraft(batch?: InferenceBatch) {
      if (!node.draft || !draftId) {
        if (evidence || comparison)
          persist(storage!, {
            version: 1,
            id,
            kind: 'branch',
            title,
            at,
            parentId: node.id,
            batchId: batch?.id,
            evidence,
            comparison,
          });
        return;
      }
      const library = readDraftLibrary(storage!);
      if (library.message || library.drafts.some((r) => r.document.id === draftId))
        throw Error('当前草稿库有冲突，请核对后重试。');
      const draft = restoreExperiment(node.draft);
      const doc = draft.document;
      if (batch && node.route) {
        const link = routeLinkFor(node.route, batch);
        if (!link) throw Error(invalid);
        doc.route = structuredClone(link);
      }
      doc.id = draftId;
      doc.name = title;
      doc.updatedAt = at;
      draft.metadata = { ...draft.metadata, workflowId: draftId, name: title, updatedAt: at };
      // No in-memory activation until both provenance and a complete draft
      // have been serialized. A rejected draft can roll back these new keys.
      const rollback = persist(storage!, {
        version: 1,
        id,
        kind: 'branch',
        title,
        at,
        parentId: node.id,
        batchId: batch?.id,
        draft,
        evidence,
        comparison,
      });
      try {
        const error = workflow.getState().importExperiment(draft);
        if (error) throw Error(error);
      } catch (error) {
        rollback();
        throw error;
      }
    }
    const batch = node.batch ? ws.retainBranch(node.batch, branch, copyDraft) : undefined;
    if (!batch) copyDraft();
    if (node.draft && !node.archived) checkpoint(storage, node.draft);
    notify();
    return { id, batchId: batch?.id, draftId, routeId };
  }
  return { saveSnapshot, forkResearch };
}

export function saveSnapshot(node: TimelineNode, name?: string) {
  return createResearchHistory(useWorkspace, useWorkflow, browserStorage()).saveSnapshot(node, name);
}
export function forkResearch(node: TimelineNode, name: string) {
  return createResearchHistory(useWorkspace, useWorkflow, browserStorage()).forkResearch(node, name);
}
