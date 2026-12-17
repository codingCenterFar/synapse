import { EXAMPLES } from '../../data/examples';
import { DEMO_ROUTES } from '../../data/routes';
import { moleculeIdentity, productSmiles, validateInput } from '../../lib/chemistry';
import { validateOptions, validateResult } from '../../services/inference';
import { missionBatchId, useWorkspace } from '../../store/useWorkspace';
import type { InferenceOptions, InferenceResult, SynthesisRoute } from '../../types';
import { emptyWorkflow } from '../../workflow/adapter';
import { emptyExperiment } from '../../workflow/experiment';
import { routeLinkFor } from '../../workflow/route-link';
import { useWorkflow } from '../../workflow/store';
import type { WorkflowDocument } from '../../workflow/types';
import type { SpaceTarget } from '../bridge';

type Stores = { workspace: typeof useWorkspace; workflow: typeof useWorkflow };
export interface Retained {
  batchId: string;
  draftId?: string;
}

/** Resolve a retained mission by identity without opening or replacing a draft. */
export function retainedTarget(
  receipt: Retained,
  result: InferenceResult,
  routeId: string,
  { workspace, workflow }: Stores = { workspace: useWorkspace, workflow: useWorkflow },
): SpaceTarget {
  const { batchId, draftId } = receipt;
  const batch = workspace.getState().history.find((item) => item.id === batchId);
  if (
    batchId !== missionBatchId(result.id, result.source) ||
    !batch?.result ||
    batch.status !== 'succeeded' ||
    batch.result.id !== result.id ||
    batch.source !== result.source ||
    batch.result.createdAt !== result.createdAt ||
    batch.result.input.smiles !== result.input.smiles ||
    batch.adoptedRouteId !== routeId ||
    !batch.result.routes.some((r) => r.id === routeId)
  )
    throw Error('研究批次或采用路线已变化，请从推理历史选择。');
  if (draftId) {
    const state = workflow.getState();
    const draft =
      state.document.id === draftId
        ? state.document
        : state.drafts.find((d) => d.document.id === draftId)?.document;
    const link = draft?.route;
    if (
      !link?.provenance ||
      link.provenance.batchId !== batchId ||
      link.provenance.resultId !== result.id ||
      link.provenance.source !== result.source ||
      link.routeId !== routeId ||
      moleculeIdentity(link.target.smiles) !== moleculeIdentity(productSmiles(result.input))
    )
      throw Error('任务关联的实验已变化，请核对草稿来源。');
  }
  return { ...receipt, resultId: result.id, routeId };
}

function checkEvidence(result: InferenceResult, options: InferenceOptions) {
  if (result.source !== 'demo' && result.source !== 'api') throw new Error('无法识别研究任务的结果来源。');
  if (result.input.mode !== 'molecule') throw new Error('仅支持保留单个目标分子的研究任务。');
  validateOptions(options);
  const input = validateInput(result.input);
  // The API parser supplies the graph checks for both sources. Its default source
  // must never promote an example into an API prediction.
  const verified = { ...validateResult(result, input), source: result.source };
  if (
    verified.routes.length > options.maxRoutes ||
    verified.routes.some((route) => route.steps > options.maxSteps)
  )
    throw new Error('候选路线与本次推理设置不一致。');

  const identity = moleculeIdentity(input.smiles);
  const example = EXAMPLES.find((item) => moleculeIdentity(item.smiles) === identity);
  const fixtures = example ? DEMO_ROUTES[example.id] : [];
  const isFixture = (route: SynthesisRoute) =>
    fixtures.some((item) => JSON.stringify(item) === JSON.stringify(route));
  if (result.source === 'demo') {
    if (!example || (input.name && input.name !== example.name))
      throw new Error('任务目标与内置演示分子不一致。');
    if (!verified.routes.every(isFixture) || result.model !== undefined)
      throw new Error('候选路线与内置演示不一致。');
  } else if (verified.routes.some(isFixture)) {
    throw new Error('不能将内置演示路线标记为模型候选。');
  }
  return { verified, identity };
}

/** Preserve the isolated run, with its actual origin, only on an explicit handoff. */
export function retain(
  raw: InferenceResult,
  chosen: SynthesisRoute,
  draft?: WorkflowDocument,
  options: InferenceOptions = { maxRoutes: 3, maxSteps: 6, strategy: 'balanced' },
  { workspace, workflow }: Stores = { workspace: useWorkspace, workflow: useWorkflow },
): Retained {
  const { verified: result, identity } = checkEvidence(raw, options);
  const selected = result.routes.find((route) => route.id === chosen.id);
  if (!selected || JSON.stringify(selected) !== JSON.stringify(chosen))
    throw new Error('选中的路线不属于本次任务。');

  // Duplicated button events and a restored conversation must never rewrite a saved draft.
  const previous = workspace
    .getState()
    .history.find((batch) => batch.id === missionBatchId(result.id, result.source));
  if (previous) {
    if (
      previous.result?.id !== result.id ||
      previous.source !== result.source ||
      previous.adoptedRouteId !== chosen.id ||
      previous.result.createdAt !== result.createdAt ||
      previous.result.input.smiles !== result.input.smiles ||
      JSON.stringify(previous.result.model) !== JSON.stringify(result.model) ||
      JSON.stringify(previous.result.routes) !== JSON.stringify(result.routes) ||
      previous.options.strategy !== options.strategy ||
      previous.options.maxRoutes !== options.maxRoutes ||
      previous.options.maxSteps !== options.maxSteps
    ) {
      throw new Error('任务已保留且采用记录有变化，请从推理历史检查。');
    }
    const saved = workflow
      .getState()
      .drafts.find(
        ({ document }) =>
          document.route?.provenance?.batchId === previous.id &&
          document.route.provenance.resultId === result.id &&
          document.route.provenance.source === result.source &&
          document.route.routeId === chosen.id,
      );
    if (draft && !saved) throw new Error('任务已保留，请从推理历史打开该批次并核对草稿。');
    return { batchId: previous.id, ...(saved && { draftId: saved.document.id }) };
  }

  if (draft && workflow.getState().hasUnsavedChanges)
    throw new Error('当前实验有未保存的更改，请先保存或导出。');
  if (
    draft?.route &&
    (draft.route.routeId !== chosen.id ||
      moleculeIdentity(draft.route.target.smiles) !== identity ||
      (draft.route.provenance &&
        (draft.route.provenance.source !== result.source || draft.route.provenance.resultId !== result.id)))
  ) {
    throw new Error('实验与所选任务路线不一致。');
  }
  if (
    draft?.nodes.some(
      ({ data }) => data.reactionId && !chosen.reactions.some((r) => r.id === data.reactionId),
    )
  ) {
    throw new Error('实验包含其他路线的反应关联。');
  }

  let draftId: string | undefined;
  const batchId = workspace.getState().retainMission(
    result,
    selected.id,
    options,
    draft
      ? (batch) => {
          const link = routeLinkFor(selected, batch);
          if (!link) throw new Error('无法建立实验与推理批次的关联。');
          // Start with an independent identity and no inherited inventory or owner fields.
          const fresh = emptyWorkflow();
          const document = { ...draft, id: fresh.id, updatedAt: fresh.updatedAt, route: link };
          const problem = workflow.getState().importExperiment(emptyExperiment(document));
          if (problem) throw new Error(problem);
          draftId = workflow.getState().document.id;
        }
      : undefined,
  );
  return { batchId, ...(draftId && { draftId }) };
}
