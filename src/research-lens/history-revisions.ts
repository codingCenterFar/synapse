import { restoreExperiment, type ExperimentRecord } from '../workflow/experiment';

type Local = Pick<Storage, 'getItem' | 'setItem'>;
type Revision = { id: string; draft: ExperimentRecord };
export const REVISION_KEY = 'synapse.research.recent.v1';

// Use the tab's separate storage quota. Automatic versions survive a reload in
// this tab without competing with a normal draft, named versions or branches.
function session(storage?: Local): Local | undefined {
  if (!storage) return;
  return typeof window !== 'undefined' && storage === window.localStorage ? window.sessionStorage : storage;
}

const MAX_CHARS = 256 * 1024;
const MAX_REVISIONS = 12;
export function readRevisions(storage?: Local): Revision[] {
  try {
    const versions = JSON.parse(session(storage)?.getItem(REVISION_KEY) ?? '[]');
    if (!Array.isArray(versions)) return [];
    return versions.slice(0, MAX_REVISIONS).flatMap((v) => {
      try {
        if (typeof v?.id !== 'string' || !/^version:[a-f\d-]{36}$/i.test(v.id)) return [];
        return [{ id: v.id, draft: restoreExperiment(v.draft) }];
      } catch {
        return [];
      }
    });
  } catch {
    return [];
  }
}

export function checkpoint(storage: Local | undefined, draft: ExperimentRecord) {
  try {
    const cache = session(storage);
    if (!cache) return;
    const raw = JSON.stringify(draft);
    if (raw.length > MAX_CHARS) return;
    const previous = JSON.parse(cache.getItem(REVISION_KEY) ?? '[]');
    if (!Array.isArray(previous)) return;
    if (previous.some((v) => v?.draft?.document?.id === draft.document.id && JSON.stringify(v.draft) === raw))
      return;
    const versions = [
      { id: 'version:' + crypto.randomUUID(), draft },
      ...previous.slice(0, MAX_REVISIONS - 1),
    ];
    let content = JSON.stringify(versions);
    while (content.length > MAX_CHARS && versions.length > 1) {
      versions.pop();
      content = JSON.stringify(versions);
    }
    if (content.length <= MAX_CHARS) cache.setItem(REVISION_KEY, content);
  } catch {
    /* Never fail the primary workflow save or overwrite a named version. */
  }
}
