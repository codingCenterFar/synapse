import { create } from 'zustand';
import type { WorkflowDocument } from '../workflow/types';

/** Ephemeral UI cues shared by the two workspaces. Never serialize a proposal or a draft here. */
export interface DeviceEdit {
  document: WorkflowDocument;
  nodeId: string;
  parameters: Record<string, unknown>;
  reactionId?: string;
}

type Transfer = (
  document: WorkflowDocument,
  nodeId: string,
  parameters: Record<string, unknown>,
  reactionId?: string,
) => void;
interface Continuity {
  preview?: {
    document: WorkflowDocument;
    nodeId?: string;
    changes: { id: string; label: string; before: string; after: string; path?: string }[];
    kind: 'parameters' | 'basic' | 'stocks';
  };
  formOpen: boolean;
  focus?: { draftId: string; nodeId: string; path: string };
  point: (draftId: string, nodeId: string, path: string) => void;
  handoff?: DeviceEdit;
  stash: Transfer;
  carry: Transfer;
  discard: () => void;
  destination?: { draftId: string; nodeId: string };
  enter: (draftId: string, nodeId: string) => void;
}

export const useContinuity = create<Continuity>((set) => ({
  formOpen: false,
  point: (draftId, nodeId, path) => set({ focus: { draftId, nodeId, path } }),
  stash: (document, nodeId, parameters, reactionId) =>
    set({ handoff: { document, nodeId, parameters, reactionId } }),
  carry: (document, nodeId, parameters, reactionId) =>
    set({
      handoff: { document, nodeId, parameters, reactionId },
      destination: { draftId: document.id, nodeId },
    }),
  enter: (draftId, nodeId) => set({ destination: { draftId, nodeId } }),
  discard: () => set({ handoff: undefined }),
}));

// Retain a manual handoff when the user temporarily opens another experiment.
// Only the identical in-memory draft can retrieve it; reimported IDs, an
// external edit or a page reload must not replay an old write.
const pendingByRecord = new WeakMap<WorkflowDocument, DeviceEdit>();
export function swapEditingContext(previous: WorkflowDocument, next: WorkflowDocument) {
  if (previous.id === next.id) return;
  const { handoff } = useContinuity.getState();
  if (handoff?.document.id === previous.id) pendingByRecord.set(previous, handoff);
  else pendingByRecord.delete(previous);
  const restored = pendingByRecord.get(next);
  pendingByRecord.delete(next);
  useContinuity.setState({ handoff: restored, focus: undefined, destination: undefined });
}
