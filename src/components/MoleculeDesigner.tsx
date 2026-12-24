import {
  Component, lazy, memo, Suspense, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef,
  useState, type KeyboardEvent, type ReactNode,
} from 'react';
import * as Select from '@radix-ui/react-select';
import { Atom, Box, Check, ChevronDown, ChevronRight, CircleAlert, CircleCheck, Copy, Cpu, FileCode2, GitBranch, Info, LoaderCircle, Minus, Play, Plus, Scan, Settings2, Sparkles, TextSelect, X } from 'lucide-react';
import { Molecule } from 'openchemlib';
import { EXAMPLES } from '../data/examples';
import { moleculeIdentity, productSmiles, reactionProducts, validateInput } from '../lib/chemistry';
import { copyText } from '../lib/http-compat';
import type { InferenceSource } from '../services/inference';
import { externalRetro, intranetRouteEnabled } from '../services/network';
import { bundledLocation, routeLabel, type ResearchSource } from '../assistant/providers';
import { useWorkspace } from '../store/useWorkspace';
import type { InferenceOptions, MoleculeInput } from '../types';
import type { ChemicalEditorHandle } from './ChemicalEditor';
import { MoleculeView } from './MoleculeView';
import { SelectField } from './ui/SelectField';
import { Tip } from './ui/Tip';
import TargetConfirmation from './TargetConfirmation';
import { useAssistantPage } from '../assistant/bridge';
import {AskHere} from '../assistant/Trigger';
import { useMission } from '../assistant/mission/launch';
import './inference-source.css';
import './molecule-forms.css';

const DrawingEditor = memo(lazy(() => import('../lib/chemistry-bootstrap').then(module => module.loadChemicalEditor())));
const SpatialViewer = lazy(() => import('../spatial/SpatialViewer'));
type SourceChoice = 'auto' | InferenceSource;
const remoteConfigured = Boolean(externalRetro());
const intranet = intranetRouteEnabled();
const sourceNames = { local:routeLabel('local'), demo:'内置演示', remote:intranet?'内网模型':'模型接口' };
const defaultNote = intranet ? '优先使用已配置的内网模型。服务异常时会停止并提示。' :
  remoteConfigured ? '手动推理使用已配置的接口，自主研究使用内置预测模型。' :
  '手动推理按目标区分演示与模型。自主研究当前分子使用内置预测模型。';
const sourceChoices = [
  { value:'auto', label:'自动', detail:defaultNote },
  ...(intranet ? [{ value:'remote', label:'内网模型', detail:'手动推理和自主研究均通过工作台调用内网路线服务。' }] : []),
  { value:'local', label:sourceNames.local, detail:'所有目标均使用工作台内置的 AiZynthFinder。' },
  { value:'demo', label:'仅演示', detail:'仅支持四个内置示例，不调用推理服务。' },
] as const;

function resolveSource(choice: SourceChoice, exampleId?: string): InferenceSource {
  if (choice !== 'auto') return choice;
  return remoteConfigured ? 'remote' : exampleId ? 'demo' : 'local';
}

function effectiveOptions(options: InferenceOptions, source: InferenceSource): InferenceOptions {
  const maxRoutes = Math.min(options.maxRoutes, source === 'demo' ? 3 : source === 'local' ? 12 : Infinity);
  const maxSteps = source === 'local' ? Math.min(options.maxSteps, 12) : options.maxSteps;
  return options.maxRoutes === maxRoutes && options.maxSteps === maxSteps ? options : { ...options, maxRoutes, maxSteps };
}

function SourceSelector({choice, source, disabled, onChange}: {
  choice: SourceChoice;
  source?: InferenceSource;
  disabled: boolean;
  onChange: (next: SourceChoice) => void;
}) {
  const caption = choice === 'auto' ? '自动' + (source ? ' · ' + {local:bundledLocation(),demo:'演示',remote:intranet?'内网':'接口'}[source] : '') :
    choice === 'demo' ? '仅演示' : sourceNames[choice];
  return <Select.Root value={choice} disabled={disabled} onValueChange={value => onChange(value as SourceChoice)}>
    <Select.Trigger className="ui-select-trigger design-source" aria-label="推理来源" data-source={source}
      title={'推理来源 · ' + caption}>
      <Cpu size={15} aria-hidden="true"/><Select.Value>{caption}</Select.Value>
      <Select.Icon><ChevronDown size={14}/></Select.Icon>
    </Select.Trigger>
    <Select.Portal>
      <Select.Content className="ui-select-content design-source-menu" position="popper" align="start" sideOffset={7} collisionPadding={10}>
        <Select.Viewport className="ui-select-viewport">
          <Select.Group>
            <Select.Label>逆合成推理来源</Select.Label>
            {sourceChoices.map(item => <Select.Item className="ui-select-item" value={item.value} key={item.value} textValue={item.label}>
              <div><Select.ItemText>{item.label}</Select.ItemText><small>{item.detail}</small></div>
              <Select.ItemIndicator><Check size={16}/></Select.ItemIndicator>
            </Select.Item>)}
          </Select.Group>
        </Select.Viewport>
      </Select.Content>
    </Select.Portal>
  </Select.Root>;
}
const exampleReaction = 'CC(=O)OC(C)=O.Oc1ccccc1C(=O)O>>CC(=O)Oc1ccccc1C(=O)O';
const strategies = [
  { value: 'balanced', label: '综合平衡' },
  { value: 'shortest', label: '优先最短路线' },
  { value: 'available', label: '优先原料可得性' },
];
const countOption = (value: number) => ({ value: String(value), label: value + ' 条候选路线' });
const routeCounts = [1, 2, 3, 5, 8, 10, 12, 30, 60, 120].map(countOption);
const localRouteCounts = routeCounts.filter(option => Number(option.value) <= 12);
const depthMarks = Array.from({ length: 12 }, (_, index) => index + 1);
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

function ExplorationSettings({source, options, pendingProduct}: {source: InferenceSource; options: InferenceOptions; pendingProduct: boolean}) {
  const setOptions = useWorkspace(state => state.setOptions);
  const demo = source === 'demo';
  const {maxRoutes} = options;
  const presets = source === 'local' ? localRouteCounts : routeCounts;
  // A restored batch may have requested a count between two common presets.
  const counts = presets.some(item => Number(item.value) === maxRoutes) ? presets :
    [...presets, countOption(maxRoutes)].sort((a, b) => Number(a.value) - Number(b.value));
  const previous = counts.filter(item => Number(item.value) < maxRoutes).at(-1);
  const next = counts.find(item => Number(item.value) > maxRoutes);
  const local = source === 'local' && !pendingProduct;
  const strategyHelp = {
    balanced: '按综合评分比较候选路线。',
    shortest: '优先展示反应步数较少的路线。',
    available: local ? '比较起始原料在参考库中的命中比例。' : '优先展示原料可得性评分较高的路线。',
  };
  const note = {
    demo:'仅支持内置示例，评分与可得性均为演示值。',
    local:'AiZynthFinder · '+bundledLocation()+'预测。命中率来自 PaRoutes 参考库，实际库存待核对。',
    remote:intranet?'目标和设置将交给内网路线服务。失败时不会切换到其他模型或演示数据。':'推理会将目标发送至已配置的模型接口。',
  };
  return <section className="surface settings-card exploration-form" aria-labelledby="design-settings-title">
    <div className="card-heading">
      <Settings2 size={16} aria-hidden="true"/>
      <h2 id="design-settings-title" tabIndex={-1}>探索设置</h2>
      <span className="settings-source" aria-live="polite"><Cpu size={14} aria-hidden="true"/>{pendingProduct?'待选择产物':sourceNames[source]}</span>
    </div>
    <div className="field-stack">
      <SelectField id="strategy" label="路线推荐策略" value={options.strategy} aria-describedby="strategy-help"
        options={local ? strategies.map(v => v.value === 'available' ? {...v, label: '优先参考库命中率'} : v) : strategies}
        onChange={value => setOptions({ strategy: value as InferenceOptions['strategy'] })}/>
      <p id="strategy-help">{strategyHelp[options.strategy]}</p>
    </div>
    <div className="field-stack">
      <span className="field-label" id="route-count-label">候选路线数量</span>
      {demo ? <div className="route-count-options" role="group" aria-labelledby="route-count-label">
        {[1, 2, 3].map(value =>
          <button key={value} type="button" aria-pressed={maxRoutes === value} onClick={() => setOptions({ maxRoutes: value })}>
            {maxRoutes === value && <Check aria-hidden="true" size={14}/>}
            {value} 条
          </button>
        )}
      </div> : <div className="route-count-stepper" role="group" aria-labelledby="route-count-label">
        <button type="button" aria-label="减少候选路线数量" disabled={!previous}
          title={previous?.label} onClick={() => previous && setOptions({maxRoutes: Number(previous.value)})}>
          <Minus size={15} aria-hidden="true"/>
        </button>
        <SelectField ariaLabel="更多候选路线数量" value={String(maxRoutes)}
          onChange={value => setOptions({ maxRoutes: Number(value) })} options={counts}/>
        <button type="button" aria-label="增加候选路线数量" disabled={!next}
          title={next?.label} onClick={() => next && setOptions({maxRoutes: Number(next.value)})}>
          <Plus size={15} aria-hidden="true"/>
        </button>
      </div>}
    </div>
    <div className="reaction-depth">
      <div className="depth-label">
        <label htmlFor="depth">最大反应步数</label><output htmlFor="depth">{options.maxSteps} 步</output>
      </div>
      <input id="depth" className="depth-slider" type="range" min={1} max={12} value={options.maxSteps}
        aria-valuetext={options.maxSteps + ' 步'}
        style={{ backgroundSize: ((options.maxSteps - 1) / 11) * 100 + '% 4px, 100% 4px' }}
        onChange={event => setOptions({ maxSteps: event.target.valueAsNumber })}/>
      <div className="depth-scale" aria-hidden="true">
        {depthMarks.map(step => <span key={step} data-active={step <= options.maxSteps}>
          {step === 1 || step % 3 === 0 ? step : ''}
        </span>)}
      </div>
    </div>
    <p className="settings-source-note"><Info aria-hidden="true" size={14}/>{pendingProduct?'选择目标产物后，按实际分子匹配工作台模型或内置示例。':note[source]}</p>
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
  transfer?:{smiles:string};
  active: boolean;
  onInfer: (input: MoleculeInput, source?: InferenceSource) => Promise<void>;
}

export const MoleculeDesigner = memo(function MoleculeDesigner({ active, onInfer,transfer }: DesignerProps) {
  const editor = useRef<ChemicalEditorHandle>(null);
  // A cold canvas must initialise from the selected intermediate. Loading
  // the batch target first would expose a stale molecule before the handoff.
  const initialSmiles = useRef(transfer?.smiles ?? useWorkspace.getState().input.smiles);
  const received = useRef<DesignerProps['transfer']>(transfer);
  const [mode, setMode] = useState<Mode>('draw');
  const [choice, setChoice] = useState<SourceChoice>('auto');
  const [spatial, setSpatial] = useState(true);
  const [smiles, setSmiles] = useState(initialSmiles.current);
  const [ready, setReady] = useState(false);
  const [working, setWorking] = useState(false);
  const [startingResearch, setStartingResearch] = useState(false);
  const [copied, setCopied] = useState(false);
  const [localError, setLocalError] = useState('');
  const [confirmation, setConfirmation] = useState<{ input: MoleculeInput; choices: string[]; research: boolean } | null>(null);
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
  const inputIssue = useMemo(() => {
    if (mode !== 'smiles' || !deferredSmiles.trim()) return '';
    const input = inputFor(deferredSmiles);
    if (input.mode === 'molecule' && target) return '';
    // A drawable product alone doesn't guarantee that the reactant side parses.
    try {
      validateInput(input, { requireProductChoice: false });
      return '';
    } catch (cause) {
      return cause instanceof Error ? cause.message : '请检查结构格式。';
    }
  }, [mode, deferredSmiles, target]);
  const updating = smiles !== deferredSmiles;
  const invalid = !updating && !!inputIssue;
  const source = resolveSource(choice, target?.id);
  const preference: ResearchSource | undefined = choice === 'auto' ? undefined : choice === 'remote' ? 'intranet' : choice;
  const researchSource = preference ?? (intranet ? 'intranet' : 'local');
  const options = effectiveOptions(useWorkspace(s=>s.options), source);
  useAssistantPage({view:'editor',name:target?.name??(products.length>1?'多个产物':'待定义目标'),
    smiles:target?.smiles??'',raw:smiles,formula:target?.formula,atoms:target?.atoms,bonds:target?.bonds,products:products.length,mode,options,
    demo:source==='demo', localModel:source==='local', routePreference:preference,
    ready:!working&&smiles===deferredSmiles&&(mode==='smiles'||ready),
    start:()=>start(smiles),
  },active);

  useEffect(() => {
    if (!active) {
      request.current++;
      setWorking(false);
      setStartingResearch(false);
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

  useLayoutEffect(()=>{
    if(!transfer || received.current===transfer || !active || (mode==='draw'&&!ready))return;
    received.current=transfer;
    void loadExample(transfer.smiles);
  },[active,mode,ready,transfer,loadExample]);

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

  async function start(expected?: string, research = false, selected?: {input:MoleculeInput; targetSmiles:string}) {
    if (working || !active) return;
    const current = ++request.current;
    resetError();
    setConfirmation(null);
    setStartingResearch(research);
    setWorking(true);
    try {
      // Load the planner only on demand, then read the editor, not its debounced preview.
      const planner = research ? await import('../assistant/mission/intent') : null;
      if (current !== request.current) return;
      const input = mode === 'draw' ? await editor.current!.read() : inputFor(inputField.current?.value ?? smiles);
      if (current !== request.current) return;
      if (expected !== undefined && expected.trim() !== input.smiles.trim() &&
        (input.mode==='reaction'||moleculeIdentity(expected)!==moleculeIdentity(input.smiles))) {
        throw new Error('结构已经变化，请按最新目标重新提问。');
      }
      if (selected && selected.input.smiles !== input.smiles) throw new Error('反应式已更新，请重新选择产物。');
      const choices = productsFor(input);
      if (choices.length > 1 && !selected) {
        setConfirmation({ input, choices, research });
        return;
      }
      const submitted = selected ? { ...input, targetSmiles: selected.targetSmiles } : input;
      if (planner) {
        const targetSmiles = productSmiles(validateInput(submitted));
        const goal = planner.planGoal('研究当前分子，完成实验规划', targetSmiles, true, researchSource);
        if (!goal || 'error' in goal) throw new Error(goal?.error ?? '请先确认目标分子的结构。');
        useMission.getState().show({
          ...goal, preference:options.strategy === 'balanced' ? 'score' : options.strategy,
        });
        return;
      }
      const resolved = describeTarget(productSmiles(submitted));
      const actualSource = resolveSource(choice, resolved?.id);
      // A large remote search limit must not be submitted to a smaller local engine.
      const store = useWorkspace.getState();
      const limits = effectiveOptions(store.options, actualSource);
      if (limits !== store.options) store.setOptions(limits);
      await onInfer({ ...submitted, name: resolved?.name }, actualSource);
    } catch (cause) {
      if (current === request.current) setLocalError(cause instanceof Error ? cause.message : '读取结构失败，请重试。');
      if (expected!==undefined) throw cause;
    } finally {
      if (current === request.current) {
        setStartingResearch(false);
        setWorking(false);
      }
    }
  }

  async function copyInput() {
    try {
      await copyText(smiles);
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
            <button id="tab-draw" disabled={working} role="tab" tabIndex={mode === 'draw' ? 0 : -1} aria-selected={mode === 'draw'} aria-controls="draw-panel" onClick={() => void switchMode('draw')}><Atom size={16}/>画布绘制</button>
            <button id="tab-smiles" disabled={working} role="tab" tabIndex={mode === 'smiles' ? 0 : -1} aria-selected={mode === 'smiles'} aria-controls="smiles-panel" onClick={() => void switchMode('smiles')}><FileCode2 size={16}/>SMILES</button>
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
            <div className="design-run-tools">
              <SourceSelector choice={choice} source={target || remoteConfigured || choice !== 'auto' ? source : undefined}
                disabled={working} onChange={value=>{resetError();setChoice(value);}}/>
              <button className="button primary infer-button" disabled={working || (mode === 'draw' && !ready)} onClick={() => void start()}>
                {working && !startingResearch ? <LoaderCircle size={16} className="spin"/> : <Sparkles size={16}/>}开始逆合成推理
              </button>
              <button type="button" className="button design-research-launch" aria-label="自主研究当前分子"
                title={'直接研究当前分子 · '+routeLabel(researchSource)+' · 自动比较路线并生成评审草稿'}
                disabled={working || (mode === 'draw' && !ready)}
                onClick={() => void start(undefined, true)}>
                {startingResearch ? <LoaderCircle size={16} className="spin"/> : <Play size={15}/>}<span>研究此分子</span><small>{researchSource==='intranet'?'内网':researchSource==='local'?bundledLocation():'演示'}</small>
              </button>
            </div>
          </div>
        </div>
        {error && <div className="error-banner" role="alert">
          <CircleAlert size={17}/><span id="design-error">{error}</span>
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
              <Tip label="全选 SMILES">
                <button type="button" className="icon-button" aria-label="全选 SMILES" disabled={!smiles}
                  onClick={() => { inputField.current?.focus(); inputField.current?.select(); }}>
                  <TextSelect size={16}/>
                </button>
              </Tip>
              <Tip label={copied ? '已复制' : '复制 SMILES'}>
                <button type="button" className="icon-button" aria-label={copied ? '已复制' : '复制 SMILES'} disabled={!smiles} onClick={copyInput}>
                  {copied ? <Check size={16}/> : <Copy size={16}/>}
                </button>
              </Tip>
            </div>
            <textarea id="smiles-input" ref={inputField} aria-describedby={error ? 'smiles-format design-error' : 'smiles-format'}
              aria-invalid={invalid} aria-keyshortcuts="Control+Enter Meta+Enter" rows={3}
              value={smiles} spellCheck={false} autoCapitalize="none" autoCorrect="off" autoComplete="off"
              onChange={event => { resetError(); setCopied(false); setSmiles(event.target.value); }}
              onKeyDown={event => {
                if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void start();
                }
              }}
              placeholder="例如 CC(=O)Oc1ccccc1C(=O)O"/>
            <div className="smiles-guide">
              <div className="structure-input-meta">
                <span>{smiles.length.toLocaleString('zh-CN')} 字符</span>
                <span><kbd>Ctrl / ⌘</kbd> + <kbd>Enter</kbd> 推理</span>
              </div>
              <p id="smiles-format" data-invalid={invalid && !error}>
                {invalid && !error ? inputIssue : '反应物 > 试剂 > 产物。多个产物时，推理前选择目标。'}
              </p>
            </div>
            <div className="live-structure structure-plate" aria-busy={updating}>
              <div className="structure-caption">
                <span><Scan size={15} aria-hidden="true"/>{products.length > 1 ? '产物预览' : '二维结构'}</span>
                <span role="status" data-invalid={invalid} data-ready={!invalid && !updating && !!target}>
                  {updating ? '更新中' : invalid ? <><CircleAlert size={14}/>检查输入</> :
                    products.length > 1 ? '待选择产物' : target ? <><CircleCheck size={14}/>已识别</> : '待输入'}
                </span>
              </div>
              {products.length > 1 ? <div className="product-previews">{products.slice(0, 6).map((product, index) =>
                <div key={index}><MoleculeView smiles={product} width={150} height={105}/><span>产物 {index + 1}</span></div>
              )}{products.length > 6 && <small>显示前 6 个，共 {products.length} 个产物</small>}</div>
                : target ? <MoleculeView smiles={target.smiles} width={226} height={172} className="design-depiction"/>
                : <div className="structure-empty"><Atom size={35} aria-hidden="true"/>
                  <p>{smiles.trim() ? '暂时无法预览，请检查结构格式。' : '输入结构后在这里预览。'}</p>
                </div>}
            </div>
          </div>}
        </div>
        {spatial && active && <Suspense fallback={<div className="spatial-stage" role="status">准备三维预览…</div>}>
          <SpatialViewer smiles={target?.smiles ?? ''} name={target?.name ?? ''} empty={products.length>1 ? '当前有多个产物，可单独输入其中一个查看构象。' : undefined}/>
        </Suspense>}
        </div>
        <div className="structure-status">
          <AskHere question="解读当前分子" label="问当前分子"/>
          <span><span className={`status-indicator ${ready || mode === 'smiles' ? 'online' : ''}`}/>{mode === 'smiles' ? 'SMILES 输入模式' : working ? '正在同步结构' : ready ? '编辑器就绪' : '绘图引擎加载中'}</span>
          <span>{smiles.includes('>') ? '反应结构' : '分子结构'}<span className="status-separator"/>{target ? `${target.atoms} 个原子 · ${target.bonds} 个键` : products.length > 1 ? '待选择产物' : '尚未定义结构'}</span>
        </div>
      </div>
      <aside className="design-inspector">
        <ExplorationSettings source={source} options={options} pendingProduct={products.length>1&&choice==='auto'&&!remoteConfigured}/>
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
      onConfirm={targetSmiles => void start(undefined, confirmation.research, { input: confirmation.input, targetSmiles })}
    />}
  </section>;
});
