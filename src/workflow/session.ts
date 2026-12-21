import { useLayoutEffect, useRef } from 'react';
import { useContinuity } from '../assistant/continuity';

type Step = 1 | 2 | 3;
export type MaterialFilter = 'all' | 'unresolved' | 'shortage' | 'sufficient';

interface WorkspacePosition {
  step: Step;
  materials: { query: string; filter: MaterialFilter; expanded: Set<string> };
  inspector: { nodeId: string; top: number };
  detail?: string;
  previewCode?: string;
  gallery?: boolean;
  galleryValues: Record<string, Record<string, unknown>>;
  scroll: Partial<Record<Step, number>>;
}

// In-tab navigation only. Never import UI state as part of an experiment.
// The graph can be replaced on every keystroke, its ID stays stable.
const recent = new Map<string, WorkspacePosition>();
export function workspacePosition(id: string) {
  const position: WorkspacePosition = recent.get(id) ?? {
    step: 2,
    materials: { query: '', filter: 'all', expanded: new Set() },
    inspector: { nodeId: '', top: 0 },
    galleryValues: {},
    scroll: {},
  };
  recent.delete(id);
  recent.set(id, position);
  if (recent.size > 12) recent.delete(recent.keys().next().value!);
  return position;
}

export function entryStep(id: string): Step {
  return useContinuity.getState().destination?.draftId === id ? 2 : workspacePosition(id).step;
}

export function useWorkflowPosition(id: string, step: Step) {
  const first = useRef(true);
  useLayoutEffect(() => {
    const position = workspacePosition(id);
    position.step = step;
    const direct = useContinuity.getState().destination;
    if (direct) useContinuity.setState({ destination: undefined });
    // Remember the actual offset while the workspace is still visible. At
    // unmount the browser may already have shortened the document.
    if (first.current && direct?.draftId !== id) {
      window.scrollTo({ top: position.scroll[step] ?? 0, behavior: 'instant' });
    }
    first.current = false;
    function record() {
      position.scroll[step] = window.scrollY;
    }
    window.addEventListener('scroll', record, { passive: true });
    return () => window.removeEventListener('scroll', record);
  }, [id, step]);
}
