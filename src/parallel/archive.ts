import { routeLabel } from '../assistant/providers';
import { RESEARCH_VERSION_PREFIX, matchesResearchDraft } from '../research-lens/history';
import {
  HISTORY_PREFIX,
  readStoredBatch,
  type HistoryStorage,
  type InferenceBatch,
} from '../store/inference-history';
import { useWorkspace } from '../store/useWorkspace';
import { emptyWorkflow } from '../workflow/adapter';
import {
  DRAFTS_KEY,
  emptyExperiment,
  readDraftLibrary,
  restoreExperiment,
  type ExperimentRecord,
} from '../workflow/experiment';
import { routeLinkFor } from '../workflow/route-link';
import { useWorkflow } from '../workflow/store';
import { validatedStudy } from './archive-session';
import { councilReceipt } from './council-checkpoint';
import { coverage } from './metrics';
import type { ParallelBranch, ParallelProject } from './types';

export { loadStudy, saveStudy } from './archive-session';

export interface BranchReceipt {
  id: string;
  batchId: string;
  routeId: string;
  draftId?: string;
  nodeId: string;
}

type StorageLike = HistoryStorage & Pick<Storage, 'removeItem'>;
const conflict = '研究记录已更新或编号冲突，请刷新后核对原有分支。';
const failure = '本地存储空间不足或不可用，未保留新分支。';
const incomplete = '请选择已完成推理、实验编排和核对的研究分支。';

// A provider can return identical IDs for convergent searches. Also, an
// explicit re-ranking may reuse an earlier response. Key the *copy* by the
// run identity, and keep all model-supplied IDs and timestamps intact.
const groupId = (project: ParallelProject) => 'parallel:' + project.id;
const batchId = (project: ParallelProject, b: ParallelBranch) =>
  b.id + b.run.revision + '-' + project.id + '-parallel';

function ancestors(project: ParallelProject, child: ParallelBranch) {
  const refs: { id: string; revision: number }[] = [];
  let node = child;
  while (node.parentId && node.parentRevision) {
    const parent = project.branches.find((b) => b.id === node.parentId);
    if (!parent || parent.id >= node.id) throw Error(conflict);
    refs.unshift({ id: node.parentId, revision: node.parentRevision });
    node = parent;
  }
  return refs.length ? refs : undefined;
}

// Keep a compact account of the retained revision. Do not copy unselected
// experiments, the user's wording, or free-form message text into localStorage.
function decisionSummary({ director, council }: ParallelProject, b: ParallelBranch) {
  if (!director) return;
  const model = director.provider === 'local' ? '本机' : director.provider ? '内网' : '';
  const actions = director.history.filter((h) => h.ids.includes(b.id));
  const fork = actions.find((h) => h.kind === 'fork' && h.ids.at(-1) === b.id);
  const changed = actions.filter((h) => h.kind === 'adjust').at(-1);
  const { exact, total, covered } = coverage(b.run);
  return (
    [
      council?.seats
        ? '联合评审 · ' + council.seats.length + ' 个连接'
        : model && '决策模型 · ' + model + ' ' + (director.model ?? '').slice(0, 80),
      fork && (fork.actor === 'user' ? '手动衍生' : '智能体衍生'),
      changed && (changed.actor === 'user' ? '手动调整' : '复盘调整'),
      b.locked && '用户锁定',
      b.mergedInto && '合并至 ' + b.mergedInto,
      b.disposition === 'retired' && '已淘汰',
      b.run.ranking?.chosen && '评分 ' + b.run.ranking.chosen.score + ' 分',
      b.run.bundle && '有出处 ' + covered + '/' + total + ' 步，结构匹配专利覆盖 ' + exact + ' 步',
    ]
      .filter(Boolean)
      .join(' · ')
      .replace(/\p{Cc}/gu, ' ')
      .trim() || undefined
  );
}

function receiptFor(
  project: ParallelProject,
  b: ParallelBranch,
  batch: InferenceBatch | undefined | null,
  drafts: ExperimentRecord[],
): BranchReceipt | undefined {
  const { result, ranking, revision, status } = b.run;
  const origin = batch?.branch;
  if (
    status !== 'complete' ||
    !result ||
    !ranking?.chosen ||
    !batch?.result ||
    !origin?.study ||
    origin.parentId !== groupId(project) ||
    origin.study.startedAt !== project.startedAt ||
    origin.study.branchId !== b.id ||
    origin.study.revision !== revision ||
    origin.study.preferred !== b.run.preferred ||
    origin.study.exploration !== b.run.exploration ||
    origin.study.agentPick !== b.run.agentPick ||
    origin.study.strategy !== b.strategy ||
    origin.study.council?.size !== project.council?.members.length ||
    JSON.stringify(origin.study.council?.author) !== JSON.stringify(councilReceipt(project, b)?.author) ||
    JSON.stringify(origin.study.ancestors) !== JSON.stringify(ancestors(project, b)) ||
    origin.study.limit !== b.run.goal.limit ||
    origin.study.constraint?.name !== b.run.goal.constraint?.name ||
    origin.study.constraint?.mode !== b.run.goal.constraint?.mode ||
    batch.result.id !== result.id ||
    batch.result.createdAt !== result.createdAt ||
    batch.result.source !== result.source ||
    batch.result.routeProvider !== result.routeProvider ||
    batch.result.input.smiles !== result.input.smiles ||
    origin.routeId !== ranking.chosen.id ||
    batch.options.strategy !== b.options.strategy ||
    batch.options.maxRoutes !== b.options.maxRoutes ||
    batch.options.maxSteps !== b.options.maxSteps
  )
    return;
  const link = drafts.find((d) => d.document.id === origin.draftId)?.document.route;
  const linked =
    link?.provenance?.batchId === batch.id &&
    link.provenance.resultId === result.id &&
    link.routeId === origin.routeId;
  return {
    id: b.id,
    batchId: batch.id,
    routeId: origin.routeId,
    draftId: linked ? origin.draftId : undefined,
    nodeId: origin.id,
  };
}

function prepare(project: ParallelProject, b: ParallelBranch) {
  const { result, ranking, draft, revision, goal, preferred, exploration, agentPick, audit } = b.run;
  const route = ranking?.chosen;
  if (!result || !route || !draft || !audit || !goal.routeSource || b.run.status !== 'complete')
    throw Error(incomplete);
  const at = new Date().toISOString();
  const name = b.id + ' · ' + b.name + ' · R' + revision + ' · ' + routeLabel(goal.routeSource);
  const branch = {
    id: 'branch:' + crypto.randomUUID(),
    name,
    parentId: groupId(project),
    createdAt: at,
    routeId: route.id,
    draftId: emptyWorkflow().id,
    study: {
      startedAt: project.startedAt,
      branchId: b.id,
      revision,
      preferred,
      exploration,
      agentPick,
      strategy: b.strategy,
      council: councilReceipt(project, b),
      ancestors: ancestors(project, b),
      decision: decisionSummary(project, b),
      recommended: project.director?.recommendation?.id === b.id || undefined,
      limit: goal.limit,
      constraint: goal.constraint && { name: goal.constraint.name, mode: goal.constraint.mode },
    },
  };
  const batch: InferenceBatch = {
    id: batchId(project, b),
    result,
    input: result.input,
    source: result.source,
    options: b.options,
    startedAt: b.startedAt,
    finishedAt: b.updatedAt,
    status: 'succeeded',
    error: null,
    lastOpenedAt: 0,
    adoptedAt: at,
    adoptedRouteId: route.id,
    branch,
  };
  const link = routeLinkFor(route, batch);
  if (!link) throw Error('无法关联该分支的推理与实验。');
  const document = {
    ...draft,
    name: (name + ' · ' + draft.name).slice(0, 80),
    id: branch.draftId,
    route: structuredClone(link),
    updatedAt: at,
  };
  const record = restoreExperiment(emptyExperiment(document));
  if (!matchesResearchDraft(batch, route, record)) throw Error('实验中的反应或结构与该分支来源不符。');
  const version = {
    version: 1,
    kind: 'branch',
    id: branch.id,
    title: name,
    at,
    parentId: branch.parentId,
    batchId: batch.id,
    draft: record,
    evidence: b.run.bundle ? [b.run.bundle] : undefined,
  };
  return { batch, record, version };
}

// localStorage has no multi-key transaction. Stage *new* keys first, then
// publish the draft library in one atomic setItem as the last fallible write.
// Never delete an old record or undo changes made by another tab.
function commit(
  storage: StorageLike,
  additions: ReturnType<typeof prepare>[],
  oldRaw: string | null,
  nextRaw: string,
) {
  const writes = additions.flatMap(({ batch, version }) => [
    [HISTORY_PREFIX + batch.id, JSON.stringify(batch)],
    [RESEARCH_VERSION_PREFIX + version.id, JSON.stringify(version)],
  ]);
  const staged: string[][] = [];
  try {
    for (const [key, value] of writes) {
      if (storage.getItem(key) !== null) throw Error(conflict);
      storage.setItem(key, value);
      staged.push([key, value]);
    }
    if (storage.getItem(DRAFTS_KEY) !== oldRaw) throw Error(conflict);
    storage.setItem(DRAFTS_KEY, nextRaw);
  } catch (error) {
    let failed = false;
    for (const [key, value] of staged) {
      try {
        if (storage.getItem(key) === value) storage.removeItem(key);
      } catch {
        failed = true;
      }
    }
    if (failed) throw Error('分支保存中断，部分记录未能撤回，请检查本地推理历史。');
    throw Error(error instanceof Error && error.message === conflict ? conflict : failure);
  }
}

function localStorageForStudy() {
  try {
    return typeof window === 'undefined' ? undefined : window.localStorage;
  } catch {
    return undefined;
  }
}

export function createStudyArchive(
  workspace: typeof useWorkspace,
  workflow: typeof useWorkflow,
  storage?: StorageLike,
) {
  function retainedBranches(project: ParallelProject) {
    const { history } = workspace.getState();
    const { drafts } = workflow.getState();
    return project.branches.flatMap((b) => {
      const batch = history.find((entry) => entry.id === batchId(project, b));
      return receiptFor(project, b, batch, drafts) ?? [];
    });
  }

  function retainStudy(project: ParallelProject, branchIds?: readonly string[]): BranchReceipt[] {
    if (!storage) throw Error(failure);
    const study = validatedStudy(project);
    const ids = new Set(
      branchIds ?? study.branches.filter((b) => b.run.status === 'complete').map((b) => b.id),
    );
    const selected = study.branches.filter((b) => ids.has(b.id) && b.run.status === 'complete');
    if (!selected.length || selected.length !== ids.size) throw Error(incomplete);
    const { history } = workspace.getState();
    const current = workflow.getState();
    if (current.hasUnsavedChanges) throw Error('当前实验有未保存的修改，请先保存或导出。');
    let original;
    let library;
    try {
      original = storage.getItem(DRAFTS_KEY);
      library = readDraftLibrary(storage, original);
    } catch {
      throw Error('现有草稿库无法读取，未写入新分支。');
    }
    if (library.message) throw Error('现有草稿库不完整，请核对后再保留新分支。');
    const additions: ReturnType<typeof prepare>[] = [];
    const receipts = selected.map((b) => {
      const id = batchId(study, b);
      const previous = history.find((record) => record.id === id);
      if (previous) {
        const saved = readStoredBatch(storage, id);
        const old = receiptFor(study, b, saved, library.drafts);
        if (
          !old ||
          !saved ||
          old.nodeId !== previous.branch?.id ||
          JSON.stringify(saved.result?.routes) !== JSON.stringify(b.run.result?.routes) ||
          JSON.stringify(saved.result?.model) !== JSON.stringify(b.run.result?.model)
        )
          throw Error(conflict);
        return old;
      }
      const next = prepare(study, b);
      const draftId = next.record.document.id;
      if (
        draftId === current.document.id ||
        library.drafts.some((d) => d.document.id === draftId) ||
        additions.some((a) => a.record.document.id === draftId)
      )
        throw Error(conflict);
      additions.push(next);
      return receiptFor(study, b, next.batch, [next.record])!;
    });
    if (!additions.length) return receipts;
    const records = additions.map((item) => item.record);
    // Preserve existing raw entries, including extensions unknown to this build.
    const prior =
      original === null
        ? { version: 1, activeId: library.activeId, drafts: library.drafts }
        : JSON.parse(original);
    const activeId =
      library.activeId && !library.drafts.some((d) => d.document.id === library.activeId)
        ? (library.drafts[0]?.document.id ?? '')
        : library.activeId;
    const nextRaw = JSON.stringify({ ...prior, activeId, drafts: [...records, ...prior.drafts] });
    commit(storage, additions, original, nextRaw);
    workspace.setState({ history: [...additions.map((item) => item.batch), ...history] });
    workflow.setState({ drafts: [...records, ...library.drafts] });
    return receipts;
  }

  return { retainStudy, retainedBranches };
}

export const { retainStudy, retainedBranches } = createStudyArchive(
  useWorkspace,
  useWorkflow,
  localStorageForStudy(),
);
