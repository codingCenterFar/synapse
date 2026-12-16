import { afterEach, expect, it, vi } from 'vitest';
import { prepareLabPreview } from './local-preview';
import { useWorkflow } from '../workflow/store';
import { emptyWorkflow } from '../workflow/adapter';

const original = useWorkflow.getState();
const snapshot = {
  detail: {
    id: 35,
    name: '测试预览',
    code: 'EX35',
    current_version: 1,
    nodes: [
      { id: 'p', type: 'SLP', data: { id: 3, name: '容器', code: 'NOD-SLP' } },
      ...['a', 'b'].map((id) => ({
        id,
        type: 'child',
        parentNode: 'p',
        data: { code: 'TEST-SLP', name: '样例', module_node_id: 3, preset: { properties: [] } },
      })),
    ],
    edges: [{ id: 'ab', source: 'a', target: 'b' }],
  },
  autoOpen: true,
  operation: 2,
  split: true,
  theme: 'dark',
};

function setup(search = '') {
  vi.stubGlobal('location', { hostname: '127.0.0.1', search, hash: '#workflow' });
  const mock = vi.fn().mockResolvedValue(Response.json(snapshot));
  vi.stubGlobal('fetch', mock);
  return mock;
}
afterEach(() => {
  vi.unstubAllGlobals();
  useWorkflow.setState(original, true);
});

it('opens the nominated operation in memory without altering saved records', async () => {
  setup('?lab=35');
  await prepareLabPreview();
  const state = useWorkflow.getState();
  expect(state.document.accs?.id).toBe(35);
  expect(state.selectedNodeId).toBe('b');
  expect(state.previewLayout).toEqual({ documentId: state.document.id, theme: 'dark', split: true });
  expect(state.drafts).toEqual([]);
  expect(state.lastSavedAt).toBeNull();
});

it('does not request a fixture when entering a fresh workbench', async () => {
  const request = setup();
  await prepareLabPreview();
  expect(request).not.toHaveBeenCalled();
  expect(useWorkflow.getState().document.nodes).toEqual([]);
});

it('never replaces a restored draft on ordinary navigation or a dirty draft on an explicit link', async () => {
  const mock = setup();
  useWorkflow.setState({ lastSavedAt: '2026-01-01' });
  await prepareLabPreview();
  expect(mock).not.toHaveBeenCalled();
  location.search = '?lab=35';
  useWorkflow.setState({ hasUnsavedChanges: true });
  await prepareLabPreview();
  expect(mock).not.toHaveBeenCalled();
});

it('rejects a different experiment and ignores late results after a workspace change', async () => {
  setup('?lab=53');
  await prepareLabPreview();
  expect(useWorkflow.getState().document).toBe(original.document);
  useWorkflow.setState(original, true);
  setup('?lab=35');
  const pending = prepareLabPreview();
  const next = emptyWorkflow('新内容');
  useWorkflow.setState({ document: next });
  await pending;
  expect(useWorkflow.getState().document).toBe(next);
});
