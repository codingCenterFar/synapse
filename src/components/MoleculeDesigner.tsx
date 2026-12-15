import {
  Component, lazy, memo, Suspense, useCallback, useDeferredValue, useEffect, useMemo, useRef,
  useState, type KeyboardEvent, type ReactNode,
} from 'react';
import { Atom, Box, Check, ChevronRight, CircleAlert, Copy, FileCode2, GitBranch, LoaderCircle, Settings2, Sparkles, X } from 'lucide-react';
import { Molecule } from 'openchemlib';
import { EXAMPLES } from '../data/examples';
import { moleculeIdentity, productSmiles, reactionProducts } from '../lib/chemistry';
import { isDemoMode } from '../services/inference';
import { useWorkspace } from '../store/useWorkspace';
import type { InferenceOptions, MoleculeInput } from '../types';
import type { ChemicalEditorHandle } from './ChemicalEditor';
import { MoleculeView } from './MoleculeView';
import { SelectField } from './ui/SelectField';
import { Tip } from './ui/Tip';
import TargetConfirmation from './TargetConfirmation';
import { useAssistantPage } from '../assistant/bridge';
import {AskHere} from '../assistant/Trigger';

const DrawingEditor = memo(lazy(() => import('../lib/chemistry-bootstrap').then(module => module.loadChemicalEditor())));
const SpatialViewer = lazy(() => import('../spatial/SpatialViewer'));
const demo = isDemoMode();
const exampleReaction = 'CC(=O)OC(C)=O.Oc1ccccc1C(=O)O>>CC(=O)Oc1ccccc1C(=O)O';
const strategies = [
  { value: 'balanced', label: '综合平衡' },
  { value: 'shortest', label: '优先最短路线' },
  { value: 'available', label: '优先原料可得性' },
];
const routeCounts = [1, 2, 3, 10, 30, 60, 120].map(value => ({ value: String(value), label: value + ' 条候选路线' }));
type Mode = 'draw' | 'smiles';

function inputFor(text: string): MoleculeInput {
  return { smiles: text.trim(), mode: text.includes('>') ? 'reaction' : 'molecule' };
}

const byStructure = new Map<string, typeof EXAMPLES[number]>();
function describeTarget(smiles: string) {
  if (!smiles || smiles.length > 50000) return null;
  try {
    if (!byStructure.size) {
      for (const item of EXAMPLES) byStructure.set(moleculeIdentity(item.smiles), item);
    }
    const molecule = Molecule.fromSmiles(smiles);
    if (!molecule.getAllAtoms()) return null;
    const example = byStructure.get(molecule.getIDCode());
    return {
      smiles, id: example?.id, name: example?.name ?? '自定义目标',
      formula: example?.formula ?? molecule.getMolecularFormula().formula,
      atoms: molecule.getAllAtoms(), bonds: molecule.getAllBonds(),
    };
  } catch { return null; }
}

function productsFor(input: MoleculeInput) {
  if (input.mode !== 'reaction' || input.smiles.length > 50000) return [];
  try { return reactionProducts(input); } catch { return []; }
}

class EditorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return <div className="editor-fallback" role="alert">
      <h3>画布暂时无法加载</h3>
      <p>可切换到 SMILES 继续编辑。</p>
      <button className="button secondary" onClick={() => location.reload()}>重新加载编辑器</button>
    </div>;
  }
}

function ExplorationSettings() {
  const options = useWorkspace(state => state.options);
  const setOptions = useWorkspace(state => state.setOptions);
  return <section className="surface settings-card" aria-labelledby="design-settings-title">
    <div className="card-heading">
      <Settings2 size={16} aria-hidden="true"/>
      <h2 id="design-settings-title" tabIndex={-1}>探索设置</h2>
      <span className="settings-source">{demo ? '本地演示' : '模型接口'}</span>
    </div>
    <SelectField id="strategy" label="路线推荐策略" value={options.strategy} options={strategies}
      onChange={value => setOptions({ strategy: value as InferenceOptions['strategy'] })}/>
    <div className="field-stack">
      <span className="field-label" id="route-count-label">候选路线数量</span>
      {demo ? <div className="route-count-options" role="group" aria-labelledby="route-count-label">
        {[1, 2, 3].map(value =>
          <button key={value} type="button" aria-pressed={options.maxRoutes === value} onClick={() => setOptions({ maxRoutes: value })}>
            {value} 条
          </button>
        )}
      </div> : <SelectField ariaLabel="更多候选路线数量" value={String(options.maxRoutes)}
        onChange={value => setOptions({ maxRoutes: Number(value) })} options={routeCounts}/>}
    </div>
    <div>
      <div className="depth-label">
        <label htmlFor="depth">最大反应步数</label><output htmlFor="depth">{options.maxSteps} 步</output>
      </div>
      <input id="depth" className="depth-slider" type="range" min={1} max={12} value={options.maxSteps}
        style={{ backgroundSize: ((options.maxSteps - 1) / 11) * 100 + '% 4px, 100% 4px' }}
        onChange={event => setOptions({ maxSteps: event.target.valueAsNumber })}/>
    </div>
    <p className="settings-source-note">{demo ? '当前使用内置示例，评分与可得性均为演示值。' : '推理会将目标发送至已配置的模型。'}</p>
  </section>;
}

interface ExamplesProps {
  selected?: string;
  disabled: boolean;
  onLoad: (smiles: string) => void;
}

const Examples = memo(function Examples({ selected, disabled, onLoad }: ExamplesProps) {
  return <section className="surface example-card-panel" aria-labelledby="design-examples-title">
    <div className="card-heading"><Atom size={16} aria-hidden="true"/><h2 id="design-examples-title">示例分子</h2></div>
    <div className="example-tiles">{EXAMPLES.map(example =>
      <button type="button" className="example-tile" key={example.id} aria-label={example.name}
        aria-pressed={selected === example.id} disabled={disabled} onClick={() => onLoad(example.smiles)}>
        <MoleculeView smiles={example.smiles} width={114} height={55}/>
        <strong>{example.name}</strong>
        <span className="example-formula">{example.formula}{example.id==='ibuprofen' && <span className="stereo-note"> · 手性待定</span>}</span>
        {selected === example.id && <span className="example-selected"><Check size={11} aria-hidden="true"/></span>}
      </button>
    )}</div>
    <button type="button" className="reaction-example" disabled={disabled} onClick={() => onLoad(exampleReaction)}>
      <GitBranch size={15}/><span>试试完整反应式</span><ChevronRight size={15}/>
    </button>
  </section>;
});

interface DesignerProps {
  active: boolean;
  onInfer: (input: MoleculeInput) => Promise<void>;
}

export const MoleculeDesigner = memo(function MoleculeDesigner({ active, onInfer }: DesignerProps) {
  const editor = useRef<ChemicalEditorHandle>(null);
  const initialSmiles = useRef(useWorkspace.getState().input.smiles);
  const [mode, setMode] = useState<Mode>('draw');
  const [spatial, setSpatial] = useState(true);
  const [smiles, setSmiles] = useState(initialSmiles.current);
  const [ready, setReady] = useState(false);
  const [working, setWorking] = useState(false);
  const [copied, setCopied] = useState(false);
  const [localError, setLocalError] = useState('');
  const [confirmation, setConfirmation] = useState<{ input: MoleculeInput; choices: string[] } | null>(null);
  const inferenceError = useWorkspace(state => state.error);
  const clearError = useWorkspace(state => state.clearError);
  const error = localError || inferenceError;
  const request = useRef(0);
  const textFromCanvas = useRef<string | null>(null);
  const inputField = useRef<HTMLTextAreaElement>(null);
  const deferredSmiles = useDeferredValue(smiles);
  const preview = useMemo(() => {
    const input = inputFor(deferredSmiles);
    const products = productsFor(input);
    return { products, target: products.length > 1 ? null : describeTarget(productSmiles(input)) };
  }, [deferredSmiles]);
  const { target, products } = preview;
  const options = useWorkspace(s=>s.options);
  useAssistantPage({view:'editor',name:target?.name??(products.length>1?'多个产物':'待定义目标'),
    smiles:target?.smiles??'',raw:smiles,formula:target?.formula,atoms:target?.atoms,bonds:target?.bonds,products:products.length,mode,options,demo,
    ready:!working&&smiles===deferredSmiles&&(mode==='smiles'||ready),
    start:()=>start(smiles),
  },active);

  useEffect(() => {
    if (!active) {
      request.current++;
      setWorking(false);
      setConfirmation(null);
    }
  }, [active]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const resetError = useCallback(() => {
    setLocalError('');
    if (useWorkspace.getState().error) clearError();
  }, [clearError]);

  const onDrawingChange = useCallback((value: string) => {
    if (mode === 'draw') setSmiles(value);
  }, [mode]);

  const loadExample = useCallback(async (value: string) => {
    const current = ++request.current;
    resetError();
    setWorking(true);
    try {
      if (mode === 'draw' && ready && editor.current) await editor.current.load(value);
      else setMode('smiles');
      if (request.current === current) setSmiles(value);
    } catch {
      if (request.current === current) {
        setSmiles(value);
        setMode('smiles');
        setLocalError('示例已填入 SMILES，可继续推理或切换回画布。');
      }
    } finally {
      if (request.current === current) setWorking(false);
    }
  }, [mode, ready, resetError]);

  async function switchMode(next: Mode) {
    if (working || next === mode) return;
    resetError();
    const current = ++request.current;
    setWorking(true);
    try {
      if (next === 'smiles') {
        if (ready && editor.current) {
          const value = await editor.current.readSmiles();
          if (request.current !== current) return;
          textFromCanvas.current = value;
          setSmiles(value);
        }
      } else {
        if (!ready || !editor.current) throw new Error('绘图引擎正在启动。SMILES 已保留，稍后可切换到画布。');
        if (smiles !== textFromCanvas.current) await editor.current.load(smiles);
      }
      if (request.current === current) setMode(next);
    } catch (cause) {
      if (request.current === current) setLocalError(cause instanceof Error ? cause.message : '无法切换输入方式，请检查结构。');
    } finally {
      if (request.current === current) setWorking(false);
    }
  }

  function navigateTabs(event: KeyboardEvent<HTMLDivElement>) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 'draw' : event.key === 'End' ? 'smiles' : mode === 'draw' ? 'smiles' : 'draw';
    document.getElementById('tab-' + next)?.focus();
    void switchMode(next);
  }

  async function submit(input: MoleculeInput) {
    setConfirmation(null);
    await onInfer({ ...input, name: describeTarget(productSmiles(input))?.name });
  }

  async function start(expected?:string) {
    if (working || !active) return;
    const current = ++request.current;
    resetError();
    setWorking(true);
    try {
      const input = mode === 'draw' ? await editor.current!.read() : inputFor(smiles);
      if (current !== request.current) return;
      if (expected !== undefined && expected.trim() !== input.smiles.trim() &&
        (input.mode==='reaction'||moleculeIdentity(expected)!==moleculeIdentity(input.smiles))) {
        throw new Error('结构已经变化，请按最新目标重新提问。');
      }
      const choices = productsFor(input);
      if (choices.length > 1) setConfirmation({ input, choices });
      else await submit(input);
    } catch (cause) {
      if (current === request.current) setLocalError(cause instanceof Error ? cause.message : '读取结构失败，请重试。');
      if (expected!==undefined) throw cause;
    } finally {
      if (current === request.current) setWorking(false);
    }
  }

  async function copyInput() {
    try {
      await navigator.clipboard.writeText(smiles);
      setCopied(true);
    } catch {
      inputField.current?.select();
      setLocalError('已选中结构文本，可用系统复制快捷键复制。');
    }
  }

  return <section className={active ? 'design-stage' : 'stage-hidden'} aria-hidden={!active} aria-label="分子设计工作区">
    <div className="design-grid">
      <div className="structure-panel surface">
        <div className="structure-panel-header">
          <div className="design-view-options">
          <div className="input-tabs" role="tablist" aria-label="分子输入方式" onKeyDown={navigateTabs}>
            <button id="tab-draw" role="tab" tabIndex={mode === 'draw' ? 0 : -1} aria-selected={mode === 'draw'} aria-controls="draw-panel" onClick={() => void switchMode('draw')}><Atom size={16}/>画布绘制</button>
            <button id="tab-smiles" role="tab" tabIndex={mode === 'smiles' ? 0 : -1} aria-selected={mode === 'smiles'} aria-controls="smiles-panel" onClick={() => void switchMode('smiles')}><FileCode2 size={16}/>SMILES</button>
          </div>
          <button className="design-3d" type="button" aria-pressed={spatial} aria-label="三维联动预览" title={spatial ? '收起三维预览，展开二维编辑' : '三维联动预览'} onClick={()=>setSpatial(prev=>!prev)}><Box size={16}/>3D</button>
          </div>
          <div className="design-action-bar">
            <div className="design-target" aria-live="polite">
              <h1>{products.length > 1 ? '请选择一个产物' : target?.name ?? '待定义目标'}</h1>
              <span>{products.length > 1 ? `检测到 ${products.length} 个产物` : target?.formula}</span>
            </div>
            <button type="button" className="button secondary design-settings-shortcut" onClick={() => {
              const settings = document.getElementById('design-settings-title');
              settings?.scrollIntoView({ block: 'start' });
              settings?.focus({ preventScroll: true });
            }}><Settings2 size={15}/>探索设置</button>
            <button className="button primary infer-button" disabled={working || (mode === 'draw' && !ready)} onClick={() => void start()}>
              {working ? <LoaderCircle size={16} className="spin"/> : <Sparkles size={16}/>}开始逆合成推理
            </button>
          </div>
        </div>
        {error && <div className="error-banner" role="alert">
          <CircleAlert size={17}/><span>{error}</span>
          <button className="icon-button" aria-label="关闭错误" onClick={resetError}><X size={17}/></button>
        </div>}
        <div className={`design-bench ${spatial ? 'with-spatial' : ''}`}>
        <div id="draw-panel" role="tabpanel" aria-labelledby="tab-draw" className={mode === 'draw' ? 'custom-sketch' : 'stage-hidden'}>
          <EditorBoundary>
            <Suspense fallback={<div className="editor-fallback">
              <LoaderCircle size={22} className="spin"/>
              <h3>正在准备分子画布</h3>
              <p>可先使用 SMILES 输入。</p>
            </div>}>
              <DrawingEditor ref={editor} initialValue={initialSmiles.current} onReady={setReady} onChange={onDrawingChange} onError={setLocalError}/>
            </Suspense>
          </EditorBoundary>
        </div>
        <div id="smiles-panel" role="tabpanel" aria-labelledby="tab-smiles" hidden={mode !== 'smiles'}>
          {mode === 'smiles' && <div className="smiles-studio">
            <div className="smiles-label">
              <label htmlFor="smiles-input">SMILES / Reaction SMILES</label>
              <Tip label={copied ? '已复制' : '复制 SMILES'}>
                <button type="button" className="icon-button" aria-label={copied ? '已复制' : '复制 SMILES'} disabled={!smiles} onClick={copyInput}>
                  {copied ? <Check size={16}/> : <Copy size={16}/>}
                </button>
              </Tip>
            </div>
            <textarea id="smiles-input" ref={inputField} aria-describedby="smiles-format" value={smiles} spellCheck={false}
              onChange={event => { resetError(); setCopied(false); setSmiles(event.target.value); }}
              onKeyDown={event => { if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && !event.nativeEvent.isComposing) void start(); }}
              placeholder="例如 CC(=O)Oc1ccccc1C(=O)O"/>
            <p id="smiles-format">反应物 &gt; 试剂 &gt; 产物。多个产物时，推理前选择目标。</p>
            <div className="live-structure">
              {products.length > 1 ? <div className="product-previews">{products.slice(0, 6).map((product, index) =>
                <MoleculeView key={index} smiles={product} width={150} height={105}/>
              )}</div> : target ? <MoleculeView smiles={target.smiles} width={365} height={252}/>
                : <p>{smiles.trim() ? '暂时无法预览，请检查结构格式。' : '输入结构后在这里预览。'}</p>}
            </div>
          </div>}
        </div>
        {spatial && active && <Suspense fallback={<div className="spatial-stage" role="status">准备三维预览…</div>}>
          <SpatialViewer smiles={target?.smiles ?? ''} name={target?.name ?? ''} empty={products.length>1 ? '当前有多个产物，可单独输入其中一个查看构象。' : undefined}/>
        </Suspense>}
        </div>
        <div className="structure-status">
          <AskHere question="解读当前分子" label="问当前分子"/>
          <span><span className={`status-indicator ${ready || mode === 'smiles' ? 'online' : ''}`}/>{mode === 'smiles' ? 'SMILES 输入模式' : ready ? '编辑器就绪' : '绘图引擎加载中'}</span>
          <span>{smiles.includes('>') ? '反应结构' : '分子结构'}<span className="status-separator"/>{target ? `${target.atoms} 个原子 · ${target.bonds} 个键` : products.length > 1 ? '待选择产物' : '尚未定义结构'}</span>
        </div>
      </div>
      <aside className="design-inspector">
        <ExplorationSettings/>
        <Examples selected={target?.id} disabled={working} onLoad={loadExample}/>
        <button type="button" className="button secondary design-return" onClick={() => {
          const primary = document.querySelector<HTMLButtonElement>('.infer-button');
          primary?.scrollIntoView({ block: 'center' });
          primary?.focus({ preventScroll: true });
        }}>返回推理目标</button>
      </aside>
    </div>
    {active && confirmation && <TargetConfirmation
      choices={confirmation.choices.map((value, index) => {
        const detail = describeTarget(value);
        return { smiles: value, name: detail?.id ? detail.name : '产物 ' + (index + 1) };
      })}
      onCancel={() => setConfirmation(null)}
      onConfirm={targetSmiles => void submit({ ...confirmation.input, targetSmiles })}
    />}
  </section>;
});
