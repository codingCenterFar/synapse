import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import type { Ketcher } from 'ketcher-core';
import { runEditorOperation } from './editor-adapter';

function editorStub() {
  const eventBus = new EventEmitter();
  return { eventBus, editor: { eventBus } as unknown as Ketcher };
}
describe('Ketcher async failure boundary', () => {
  it('rejects a silently resolved FAILURE event instead of reporting a successful import', async () => {
    const { eventBus, editor } = editorStub();
    await expect(runEditorOperation(editor, async () => { eventBus.emit('FAILURE'); return undefined; })).rejects.toThrow('无法处理此结构');
    expect(eventBus.listenerCount('FAILURE')).toBe(0);
  });
  it('returns successful results and removes the temporary listener', async () => {
    const { eventBus, editor } = editorStub();
    await expect(runEditorOperation(editor, async () => 'structure')).resolves.toBe('structure');
    expect(eventBus.listenerCount('FAILURE')).toBe(0);
  });
  it('preserves ordinary errors and also cleans up after rejection', async () => {
    const { eventBus, editor } = editorStub();
    await expect(runEditorOperation(editor, async () => { throw new Error('file read failed'); })).rejects.toThrow('file read failed');
    expect(eventBus.listenerCount('FAILURE')).toBe(0);
  });
});
