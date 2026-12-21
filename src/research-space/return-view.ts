import type { MoleculeInput } from '../types';
import type { WorkflowDocument } from '../workflow/types';
import type { ResearchSpace } from './data';
import { resolve, type Cursor } from './navigation';
import type { CameraFrame } from './world';

export interface ViewFrame {
  cursor: Cursor;
  split: boolean;
  editor?: MoleculeInput;
  focus: boolean;
  part: string;
  frame?: CameraFrame;
}

interface ReturnView extends ViewFrame {
  draft: string;
  route?: string;
  batch?: string;
  operation?: string;
  code?: string;
  stack: ViewFrame[];
}

// One in-memory return point for a round trip to the editor. Never retain a
// rendering context, a workflow snapshot, or a pending write in camera history.
let previous: ReturnView | undefined;

export function rememberSpace(view?: ReturnView) {
  previous = view;
}

export function lastSpaceView(document: WorkflowDocument, selected?: string | null) {
  if (
    !previous ||
    document.id !== previous.draft ||
    document.route?.routeId !== previous.route ||
    document.route?.provenance?.batchId !== previous.batch ||
    (selected && selected !== previous.operation) ||
    !document.nodes.some(
      (node) => node.id === previous?.operation && node.data.operationCode === previous.code,
    )
  )
    return;
  return previous;
}

export function validReturn(graph: ResearchSpace, view: ReturnView | undefined) {
  if (!view) return;
  const context = resolve(graph, view.cursor);
  if (context.doc?.id === view.draft && context.op?.id === view.operation) return view;
}
