import { importWorkflow } from '../workflow/adapter';
import { useWorkflow } from '../workflow/store';
import { useLibrary } from './launch';

// Load at the first visit only, before mounting the canvas. This never
// imports an arbitrary URL or changes the previously saved active draft.
export async function prepareLabPreview() {
  if (
    typeof location === 'undefined' ||
    !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) ||
    location.hash !== '#workflow'
  )
    return;
  const requested = new URLSearchParams(location.search).get('lab');
  const initial = useWorkflow.getState();
  // The workbench is always its own workspace, even on a machine with sample data.
  if (requested === null) return;
  if (initial.hasUnsavedChanges || initial.storageMessage || useLibrary.getState().active) return;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  const unchanged = () =>
    location.hash === '#workflow' && useWorkflow.getState() === initial && !useLibrary.getState().active;
  try {
    if (!/^[1-9]\d{0,14}$/.test(requested)) throw Error();
    const response = await fetch('/__synapse/accs/local-preview?id=' + requested, {
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      signal: controller.signal,
      headers: { 'X-Synapse-Preview': '1' },
    });
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) throw Error();
    const data = await response.json();
    if (!unchanged()) return;
    const doc = importWorkflow(data.detail);
    if (
      !doc.accs ||
      (requested && String(doc.accs.id) !== requested) ||
      !Number.isSafeInteger(data.operation)
    )
      throw Error();
    const operation = doc.nodes.filter((n) => n.data.kind === 'operation')[data.operation - 1];
    if (!operation) throw Error();
    initial.previewExperiment(
      doc,
      operation.id,
      data.split === true,
      data.theme === 'light' ? 'light' : 'dark',
    );
  } catch {
    if (unchanged())
      useWorkflow.setState({
        storageMessage: '未能载入指定的本地实验。请在企业实验库中选择对应的离线文件。',
      });
  } finally {
    clearTimeout(timer);
  }
}
