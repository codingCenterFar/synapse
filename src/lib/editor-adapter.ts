import { fromNewCanvas, type Ketcher } from 'ketcher-core';

export type SketchTool = 'select' | 'hand' | 'single' | 'double' | 'triple' | 'erase' | 'arrow' | 'plus' | 'C' | 'N' | 'O' | 'S' | 'F' | 'Cl';
// Compatibility boundary pinned to Ketcher 3.11. The small-molecule editor
// implements tool/historySize, but omits them from its public Editor interface.
// DOM simulation is deliberately not used. Upgrades require browser tool tests.
type SketchEditor = Ketcher['editor'] & {
  tool: (name: string, options?: unknown) => unknown;
  historySize: () => { undo: number; redo: number };
};
const bridge = (ketcher: Ketcher): SketchEditor => {
  const editor = ketcher.editor as SketchEditor;
  if (typeof editor.tool !== 'function') throw new Error('当前化学内核不支持快捷工具，请切换专业模式。');
  return editor;
};
export function selectSketchTool(ketcher: Ketcher, tool: SketchTool) {
  const editor = bridge(ketcher);
  if (tool === 'select') editor.tool('select', 'rectangle');
  else if (tool === 'hand') editor.tool('hand');
  else if (tool === 'erase') editor.tool('eraser');
  else if (tool === 'arrow') editor.tool('reactionarrow', 'open-angle');
  else if (tool === 'plus') editor.tool('reactionplus');
  else if (['single', 'double', 'triple'].includes(tool)) editor.tool('bond', { type: tool === 'single' ? 1 : tool === 'double' ? 2 : 3, stereo: 0 });
  else editor.tool('atom', { label: tool });
  editor.focusCliparea();
}
export function editorHistory(ketcher: Ketcher) {
  const editor = ketcher.editor as Partial<SketchEditor>;
  if (typeof editor.historySize !== 'function') return { undo: 0, redo: 0 };
  return editor.historySize();
}
export function changeHistory(ketcher: Ketcher, direction: 'undo' | 'redo') {
  if (editorHistory(ketcher)[direction] > 0) ketcher.editor[direction]();
}
/** Ketcher 3.11 resolves some failed operations; FAILURE is the reliable signal. */
export async function runEditorOperation<T>(ketcher: Ketcher, operation: () => Promise<T>, message = '无法处理此结构，请检查格式后重试。'): Promise<T> {
  let failed = false;
  const onFailure = () => { failed = true; };
  ketcher.eventBus.on('FAILURE', onFailure);
  try {
    const result = await operation();
    if (failed) throw new Error(message);
    return result;
  } finally {
    ketcher.eventBus.off('FAILURE', onFailure);
  }
}
export function zoomSketch(ketcher: Ketcher, delta: number) {
  const current = Number(ketcher.editor.zoom());
  const value = Math.max(0.1, Math.min(2.5, (Number.isFinite(current) ? current : 1) + delta));
  ketcher.setZoom(value);
  return value;
}
export function fitSketch(ketcher: Ketcher) {
  const editor = ketcher.editor;
  ketcher.setZoom(1);
  const structure = editor.struct();
  if (structure.atoms.size || structure.rxnArrows.size || structure.rxnPluses.size) {
    editor.zoomAccordingContent(structure);
    editor.centerStruct();
  }
  const value = Number(editor.zoom());
  return Number.isFinite(value) ? value : 1;
}
export async function appendSketchFragment(ketcher: Ketcher, smiles: string) {
  const structure = ketcher.editor.struct();
  // New rings are placed after the existing structure instead of on top of it.
  if (structure.atoms.size || structure.rxnArrows.size) {
    const bounds = structure.getCoordBoundingBox();
    const before = structure.clone();
    const previousHistory = editorHistory(ketcher).undo;
    await runEditorOperation(ketcher, () => ketcher.addFragment(smiles, { position: { x: bounds.max.x + 3, y: -(bounds.min.y + bounds.max.y) / 2 } }));
    // In 3.11 the positioned addFragment path ignores history. Use Ketcher's
    // exported inverse-action protocol to register one reversible transaction.
    // The original undo/redo chain stays owned by the chemical editor.
    if (editorHistory(ketcher).undo === previousHistory) {
      const restoreOriginal = fromNewCanvas(ketcher.editor.render.ctab, before);
      const undoAddition = restoreOriginal.perform(ketcher.editor.render.ctab);
      ketcher.editor.update(undoAddition);
    }
  } else {
    await runEditorOperation(ketcher, () => ketcher.addFragment(smiles));
  }
  fitSketch(ketcher);
}
