import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState, type ChangeEvent, type KeyboardEvent, type ReactNode } from 'react';
import { ArrowRight, Check, ChevronDown, Download, Eraser, Focus, Hand, Hexagon, LoaderCircle, Minus, MousePointer2, Plus, Redo2, Settings2, Sparkles, Trash2, Undo2, Upload, X } from 'lucide-react';
import { Editor, type ButtonsConfig } from 'ketcher-react';
import { StandaloneStructServiceProvider } from 'ketcher-standalone';
import type { Ketcher } from 'ketcher-core';
import { appendSketchFragment, changeHistory, editorHistory, fitSketch, runEditorOperation, selectSketchTool, zoomSketch, type SketchTool } from '../lib/editor-adapter';
import { Tip } from './ui/Tip';
import 'ketcher-react/dist/index.css';
import './chemical-editor.css';

export interface ChemicalEditorHandle {
  read(): Promise<{ smiles: string; molfile?: string; mode: 'molecule' | 'reaction' }>;
  readSmiles(): Promise<string>;
  load(value: string): Promise<void>;
  clear(): Promise<void>;
}
interface ChemicalEditorProps {
  initialValue: string;
  onReady?: (ready: boolean) => void;
  onChange?: (smiles: string) => void;
  onError?: (message: string) => void;
}

const structServiceProvider = new StandaloneStructServiceProvider();
const buttons: ButtonsConfig = {
  miew: { hidden: true }, recognize: { hidden: true }, help: { hidden: true },
  fullscreen: { hidden: true }, 'create-monomer': { hidden: true },
};
const atomTools: SketchTool[] = ['C', 'N', 'O', 'S', 'F', 'Cl'];
const toolLabels: Record<SketchTool, string> = {
  select: '选择', hand: '移动画布', single: '单键', double: '双键', triple: '三键', erase: '橡皮擦', arrow: '反应箭头', plus: '反应加号',
  C: '碳原子', N: '氮原子', O: '氧原子', S: '硫原子', F: '氟原子', Cl: '氯原子',
};
const toolHints: Record<SketchTool, string> = {
  select: '点击或框选结构，拖动调整位置', hand: '拖动画布，移动你的观察视角', single: '点击或拖动绘制单键', double: '点击现有键替换为双键，或拖动绘制', triple: '点击现有键替换为三键，或拖动绘制',
  erase: '点击原子或化学键删除，可随时撤销', arrow: '在画布上拖动绘制反应箭头', plus: '点击画布放置反应加号',
  C: '点击原子替换为 C，或点击空白处添加', N: '点击原子替换为 N，或点击空白处添加', O: '点击原子替换为 O，或点击空白处添加',
  S: '点击原子替换为 S，或点击空白处添加', F: '点击原子替换为 F，或点击空白处添加', Cl: '点击原子替换为 Cl，或点击空白处添加',
};
const rings = [
  { name: '苯环', smiles: 'c1ccccc1', sides: 6, aromatic: true },
  { name: '环己烷', smiles: 'C1CCCCC1', sides: 6, aromatic: false },
  { name: '五元环', smiles: 'C1CCCC1', sides: 5, aromatic: false },
];
function BondIcon({ order }: { order: number }) {
  return <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">{Array.from({ length: order }, (_, index) => <path key={index} d={`M${5 + index * 3 - order} ${16 - index} L${15 + index * 3 - order} ${6 - index}`} stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />)}</svg>;
}
function RingIcon({ sides, aromatic }: { sides: number; aromatic: boolean }) {
  const points = Array.from({ length: sides }, (_, index) => {
    const angle = (Math.PI * 2 * index / sides) - Math.PI / 2;
    return `${10 + Math.cos(angle) * 7.4},${10 + Math.sin(angle) * 7.4}`;
  }).join(' ');
  return <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><polygon points={points} stroke="currentColor" strokeWidth="1.4" />{aromatic && <circle cx="10" cy="10" r="3.5" stroke="currentColor" strokeWidth="1.1" />}</svg>;
}

export const ChemicalEditor = forwardRef<ChemicalEditorHandle, ChemicalEditorProps>(function ChemicalEditor(
  { initialValue, onReady, onChange, onError }, ref,
) {
  const initialValueRef = useRef(initialValue);
  const callbacks = useRef({ onReady, onChange, onError });
  callbacks.current = { onReady, onChange, onError };
  const editorRef = useRef<Ketcher | null>(null);
  const mountedRef = useRef(true);
  const readyRef = useRef(false);
  const cleanupRef = useRef<(() => void) | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout>>();
  const revisionRef = useRef(0);
  const operationRef = useRef<Promise<void>>(Promise.resolve());
  const pendingRef = useRef(0);
  const hostRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [professional, setProfessional] = useState(false);
  const [activeTool, setActiveTool] = useState<SketchTool>('select');
  const [history, setHistory] = useState({ undo: 0, redo: 0 });
  const [zoom, setZoom] = useState(1);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const reportError = useCallback((cause: unknown) => {
    if (!mountedRef.current) return;
    const text = cause instanceof Error ? cause.message : String(cause || '操作未完成，请重试。');
    setError(text); callbacks.current.onError?.(text);
  }, []);
  const requireEditor = useCallback(() => {
    const editor = editorRef.current;
    if (!editor || !readyRef.current) throw new Error('化学编辑器仍在准备中，请稍候再试。');
    return editor;
  }, []);
  const refreshControls = useCallback(() => {
    const editor = editorRef.current;
    if (!editor || !readyRef.current || !mountedRef.current) return;
    const next = editorHistory(editor);
    setHistory(previous => previous.undo === next.undo && previous.redo === next.redo ? previous : next);
    const value = Number(editor.editor.zoom());
    if (Number.isFinite(value)) setZoom(value);
  }, []);
  const notifyChange = useCallback(() => {
    revisionRef.current += 1;
    const revision = revisionRef.current;
    refreshControls();
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(async () => {
      const editor = editorRef.current;
      if (!editor || !mountedRef.current || !readyRef.current) return;
      try {
        const smiles = await editor.getSmiles();
        if (mountedRef.current && revision === revisionRef.current) callbacks.current.onChange?.(smiles.trim());
      } catch {
        // Partial structures are valid during drawing; the explicit read action validates them.
        if (mountedRef.current && revision === revisionRef.current) callbacks.current.onChange?.('');
      }
    }, 250);
  }, [refreshControls]);
  const enqueue = useCallback((operation: () => Promise<void>) => {
    pendingRef.current += 1;
    if (mountedRef.current) setBusy(true);
    const task = operationRef.current.catch(() => undefined).then(async () => {
      if (!mountedRef.current) return;
      await operation();
    }).finally(() => {
      pendingRef.current -= 1;
      if (mountedRef.current) {
        setBusy(pendingRef.current > 0);
        refreshControls();
      }
    });
    operationRef.current = task;
    return task;
  }, [refreshControls]);
  const runAction = useCallback((action: (editor: Ketcher) => void | Promise<void>, success = '') => {
    setError('');
    void enqueue(async () => {
      const editor = requireEditor();
      revisionRef.current += 1;
      clearTimeout(debounceRef.current);
      await runEditorOperation(editor, async () => action(editor));
      if (!mountedRef.current || editorRef.current !== editor) return;
      notifyChange();
      if (success) setMessage(success);
    }).catch(reportError);
  }, [enqueue, notifyChange, reportError, requireEditor]);
  const chooseTool = useCallback((tool: SketchTool) => {
    if (pendingRef.current) return;
    try {
      selectSketchTool(requireEditor(), tool);
      setActiveTool(tool); setError(''); setMessage('');
    } catch (cause) { reportError(cause); }
  }, [reportError, requireEditor]);

  const onInit = useCallback((editor: Ketcher) => {
    cleanupRef.current?.();
    editorRef.current = editor;
    readyRef.current = false;
    setReady(false); callbacks.current.onReady?.(false);
    const initialize = async () => {
      try {
        if (initialValueRef.current.trim()) await runEditorOperation(editor, () => editor.setMolecule(initialValueRef.current));
        if (!mountedRef.current || editorRef.current !== editor) return;
        editor.editor.clearHistory();
        editor.changeEvent.add(notifyChange);
        cleanupRef.current = () => editor.changeEvent.remove(notifyChange);
        readyRef.current = true;
        setReady(true); callbacks.current.onReady?.(true);
        // The input is already in state. Re-serializing it on mount can reorder atoms
        // and invalidate an active preview or a measurement made during initialization.
        refreshControls();
      } catch (cause) { reportError(cause instanceof Error ? new Error(`编辑器初始化失败：${cause.message}`) : cause); }
    };
    operationRef.current = initialize();
  }, [notifyChange, refreshControls, reportError]);

  useImperativeHandle(ref, () => ({
    async readSmiles() {
      await operationRef.current;
      const editor = requireEditor();
      const revision = revisionRef.current;
      const value = (await editor.getSmiles()).trim();
      if (editor !== editorRef.current || revision !== revisionRef.current) throw new Error('结构已更新，请重新切换输入方式。');
      return value;
    },
    async read() {
      await operationRef.current;
      const editor = requireEditor();
      const revision = revisionRef.current;
      const smiles = (await editor.getSmiles()).trim();
      const mode = smiles.includes('>') || editor.containsReaction() ? 'reaction' : 'molecule';
      const molfile = mode === 'reaction' ? await editor.getRxn() : await editor.getMolfile();
      if (revision !== revisionRef.current || editor !== editorRef.current) throw new Error('结构刚刚发生变化，请重新开始推理。');
      return { smiles, molfile, mode };
    },
    load(value) {
      return enqueue(async () => {
        const editor = requireEditor();
        revisionRef.current += 1; clearTimeout(debounceRef.current);
        if (value.trim()) await runEditorOperation(editor, () => editor.setMolecule(value.trim()));
        else editor.editor.clear();
        setError(''); setMessage('结构已载入，可继续编辑');
        notifyChange();
      });
    },
    clear() {
      return enqueue(async () => {
        const editor = requireEditor();
        revisionRef.current += 1; clearTimeout(debounceRef.current);
        editor.editor.clear(); setError(''); setMessage('画布已清空，可通过撤销恢复');
        callbacks.current.onChange?.(''); refreshControls();
      });
    },
  }), [enqueue, notifyChange, refreshControls, requireEditor]);

  const importFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]; event.target.value = '';
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { reportError(new Error('文件超过 5 MB，请使用较小的结构文件。')); return; }
    runAction(async (editor) => {
      const content = await file.text();
      if (!content.trim()) throw new Error('文件为空，请选择包含化学结构的文件。');
      // Ketcher parses before replacing the canvas. Failed parsing retains the previous drawing.
      await editor.setMolecule(content);
      setActiveTool('select'); selectSketchTool(editor, 'select');
    }, `已导入 ${file.name}`);
  };
  const exportFile = () => runAction(async (editor) => {
    const smiles = (await editor.getSmiles()).trim();
    if (!smiles) throw new Error('画布为空，请先绘制或导入结构。');
    const reaction = smiles.includes('>') || editor.containsReaction();
    const content = reaction ? await editor.getRxn() : await editor.getMolfile();
    const url = URL.createObjectURL(new Blob([content], { type: 'chemical/x-mdl-molfile' }));
    const link = document.createElement('a'); link.href = url; link.download = `synapse-structure.${reaction ? 'rxn' : 'mol'}`; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, '结构文件已导出');
  const changeZoom = (delta: number) => {
    try { setZoom(zoomSketch(requireEditor(), delta)); } catch (cause) { reportError(cause); }
  };
  const fit = () => {
    try { setZoom(fitSketch(requireEditor())); } catch (cause) { reportError(cause); }
  };
  const keydown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (professional || !ready || busy) return;
    const target = event.target as HTMLElement;
    if (!target.closest('.chemical-editor-host')) return;
    const editingText = target.closest('input,textarea,[contenteditable="true"]');
    if (editingText && !editingText.className.includes('cliparea')) return;
    const key = event.key.toLowerCase();
    if ((event.metaKey || event.ctrlKey) && key === 'z') {
      event.preventDefault(); event.stopPropagation();
      runAction((editor) => changeHistory(editor, event.shiftKey ? 'redo' : 'undo'));
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const keys: Record<string, SketchTool> = { v: 'select', escape: 'select', h: 'hand', '1': 'single', '2': 'double', '3': 'triple', e: 'erase', r: 'arrow', '+': 'plus', c: 'C', n: 'N', o: 'O', s: 'S', f: 'F' };
    if (keys[key]) { event.preventDefault(); event.stopPropagation(); chooseTool(keys[key]); }
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false; readyRef.current = false; revisionRef.current += 1;
      clearTimeout(debounceRef.current); cleanupRef.current?.(); cleanupRef.current = null; editorRef.current = null;
    };
  }, []);
  useEffect(() => {
    if (!ready || !hostRef.current) return;
    let frame = 0;
    let priorWidth = 0;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width <= 0 || Math.abs(entry.contentRect.width - priorWidth) < 1) return;
      priorWidth = entry.contentRect.width;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (readyRef.current && editorRef.current && !pendingRef.current) {
          try { setZoom(fitSketch(editorRef.current)); } catch { /* Resize never changes the saved chemical input. */ }
        }
      });
    });
    observer.observe(hostRef.current);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [ready, professional]);
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let frame = 0;
    const syncControls = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(refreshControls); };
    host.addEventListener('wheel', syncControls, { passive: true });
    host.addEventListener('click', syncControls);
    return () => { cancelAnimationFrame(frame); host.removeEventListener('wheel', syncControls); host.removeEventListener('click', syncControls); };
  }, [refreshControls]);
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(''), 4200);
    return () => window.clearTimeout(timer);
  }, [message]);
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    if (busy || !ready) host.setAttribute('inert', ''); else host.removeAttribute('inert');
    return () => host.removeAttribute('inert');
  }, [busy, ready]);

  const disabled = !ready || busy;
  const toolButton = (tool: SketchTool, icon: ReactNode, hint?: string) => <Tip key={tool} label={`${toolLabels[tool]}${hint ? ` · ${hint}` : ''}`}><button type="button" className={`chem-tool ${activeTool === tool ? 'is-active' : ''}`} disabled={disabled} aria-label={`绘图工具：${toolLabels[tool]}`} aria-pressed={activeTool === tool} onClick={() => chooseTool(tool)}>{icon}</button></Tip>;

  return <div className={`chem-studio ${professional ? 'chem-studio--professional' : 'chem-studio--focused'} ${busy ? 'is-busy' : ''}`} aria-label="化学结构绘制区域" onKeyDownCapture={keydown}>
    <div className="chem-modebar"><div className="chem-mode-description"><span className="chem-mode-icon"><Hexagon size={17} aria-hidden="true" /></span><strong>{professional ? '专业绘制' : '专注绘制'}</strong></div><div className="chem-file-actions"><Tip label="导入 MOL、RXN、KET 或 SMILES 文件"><button type="button" className="chem-text-action" onClick={() => fileRef.current?.click()} disabled={disabled} aria-label="导入结构文件"><Upload size={16} aria-hidden="true" /><span>导入</span></button></Tip><Tip label="自动导出为 MOL 或 RXN"><button type="button" className="chem-text-action" onClick={exportFile} disabled={disabled} aria-label="导出结构文件"><Download size={16} aria-hidden="true" /><span>导出</span></button></Tip><Tip label="清空画布，可通过撤销恢复"><button type="button" className="chem-text-action" disabled={disabled} aria-label="清空画布" onClick={() => runAction((editor) => editor.editor.clear(), '画布已清空，可通过撤销恢复')}><Trash2 size={16} aria-hidden="true" /><span>清空</span></button></Tip><span className="chem-action-divider" /><button type="button" className={`chem-mode-toggle ${professional ? 'is-active' : ''}`} aria-label={professional ? '切换到常用工具' : '打开完整专业工具'} aria-pressed={professional} disabled={busy} onClick={() => { if (professional && ready) chooseTool('select'); setProfessional(!professional); setMessage(''); }}><Settings2 size={16} aria-hidden="true" /><span>{professional ? '常用工具' : '专业工具'}</span><ChevronDown size={13} aria-hidden="true" /></button></div><input ref={fileRef} type="file" accept=".mol,.rxn,.ket,.smi,.smiles,.txt,.json" className="chem-file-input" aria-label="选择结构文件" onChange={importFile} /></div>
    {!professional && <div className="chem-toolbox"><div className="chem-tools-capsule" role="toolbar" aria-label="常用绘图工具">{toolButton('select', <MousePointer2 size={18} aria-hidden="true" />, 'V')}{toolButton('hand', <Hand size={18} aria-hidden="true" />, 'H')}<span className="chem-tool-divider" />{toolButton('single', <BondIcon order={1} />, '1')}{toolButton('double', <BondIcon order={2} />, '2')}{toolButton('triple', <BondIcon order={3} />, '3')}<span className="chem-tool-divider" />{toolButton('arrow', <ArrowRight size={19} aria-hidden="true" />, 'R')}{toolButton('plus', <Plus size={18} aria-hidden="true" />)}{toolButton('erase', <Eraser size={18} aria-hidden="true" />, 'E')}</div><div className="chem-atoms-capsule" role="toolbar" aria-label="常用原子">{atomTools.map((atom) => toolButton(atom, <span className={`chem-atom chem-atom--${atom}`}>{atom}</span>))}</div></div>}
    <div className="chem-canvas-wrap"><div ref={hostRef} className="chemical-editor-host" tabIndex={0} aria-label="分子绘制画布" aria-busy={busy || !ready}><Editor staticResourcesUrl={import.meta.env.BASE_URL.replace(/\/$/, '')} structServiceProvider={structServiceProvider} buttons={buttons} disableMacromoleculesEditor onInit={onInit} errorHandler={(text) => reportError(`化学编辑器：${text}`)} /></div>{busy && <div className="chem-canvas-busy" role="status"><LoaderCircle size={16} className="spin" aria-hidden="true" />正在处理结构</div>}</div>
    <div className="chem-bottom-tools"><div className="chem-fragment-tools"><span className="chem-control-label">快速添加</span>{rings.map((ring) => <Tip key={ring.name} label={`直接添加${ring.name}到画布，可撤销`}><button className="chem-fragment-button" type="button" disabled={disabled} aria-label={`添加${ring.name}`} onClick={() => runAction((editor) => appendSketchFragment(editor, ring.smiles), `已添加${ring.name}，可继续连接或修改`)}><RingIcon sides={ring.sides} aromatic={ring.aromatic} /><span>{ring.name}</span></button></Tip>)}</div><div className="chem-history-view"><Tip label="撤销 · ⌘ / Ctrl Z"><button type="button" className="chem-icon-action" disabled={disabled || history.undo === 0} aria-label="撤销绘图" onClick={() => runAction((editor) => changeHistory(editor, 'undo'))}><Undo2 size={17} aria-hidden="true" /></button></Tip><Tip label="重做 · ⌘ / Ctrl Shift Z"><button type="button" className="chem-icon-action" disabled={disabled || history.redo === 0} aria-label="重做绘图" onClick={() => runAction((editor) => changeHistory(editor, 'redo'))}><Redo2 size={17} aria-hidden="true" /></button></Tip><span className="chem-action-divider" /><Tip label="整理结构布局"><button type="button" className="chem-icon-action" disabled={disabled} aria-label="整理结构布局" onClick={() => runAction(async (editor) => { await editor.layout(); setZoom(fitSketch(editor)); }, '结构布局已整理')}><Sparkles size={17} aria-hidden="true" /></button></Tip><Tip label="缩小画布"><button type="button" className="chem-icon-action" disabled={disabled || zoom <= 0.1} aria-label="缩小分子画布" onClick={() => changeZoom(-0.15)}><Minus size={17} aria-hidden="true" /></button></Tip><span className="chem-zoom-value" aria-label={`当前缩放 ${Math.round(zoom * 100)}%`}>{Math.round(zoom * 100)}%</span><Tip label="放大画布"><button type="button" className="chem-icon-action" disabled={disabled || zoom >= 2.5} aria-label="放大分子画布" onClick={() => changeZoom(0.15)}><Plus size={17} aria-hidden="true" /></button></Tip><Tip label="完整显示当前结构"><button type="button" className="chem-icon-action" disabled={disabled} aria-label="适应分子画布" onClick={fit}><Focus size={17} aria-hidden="true" /></button></Tip></div></div>
    <div className="chem-feedback" aria-live="polite"><span className="chem-current-tool">{message ? <Check size={14} aria-hidden="true" /> : <span className="chem-current-dot" />}<strong>{message || (professional ? '专业模式' : toolLabels[activeTool])}</strong>{!message && <span>{professional ? '使用完整工具栏进行精细编辑' : toolHints[activeTool]}</span>}</span></div>
    {error && <div className="chem-inline-error" role="alert"><span>{error}</span><button type="button" aria-label="关闭编辑器错误" onClick={() => setError('')}><X size={16} /></button></div>}
  </div>;
});
export default ChemicalEditor;
