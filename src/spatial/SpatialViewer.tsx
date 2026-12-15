import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import {
  Atom,
  Box,
  ChevronLeft,
  ChevronRight,
  Download,
  Expand,
  Focus,
  LoaderCircle,
  Minus,
  Orbit,
  Pause,
  Plus,
  RotateCcw,
  Shell,
  MousePointer2,
  Ruler,
  X,
} from 'lucide-react';
import { Modal } from '../components/ui/Modal';
import { MoleculeView } from '../components/MoleculeView';
import { atomName, elementStyle, type SpatialModel } from './model';
import { initialCamera } from './projection';
import { useConformer } from './preview';
import { connectViewer, measuredDistance } from './viewer';
import './spatial.css';
import './optics.css';
import {useAssistant, useSpatialTools, type Scene} from '../assistant/bridge';

function Reticle() {
  return (
    <svg className="view-reticle" aria-hidden="true" viewBox="0 0 520 520" fill="none">
      <circle cx="260" cy="260" r="243" stroke="currentColor" strokeWidth=".7" strokeDasharray="1 7" />
      <circle cx="260" cy="260" r="222" stroke="currentColor" strokeWidth=".5" />
      <g className="dial-markers">
        {Array.from({ length: 72 }, (_, i) => (
          <path
            key={i}
            transform={`rotate(${i * 5} 260 260)`}
            d={i % 9 === 0 ? 'M260 20v14' : i % 3 === 0 ? 'M260 23v8' : 'M260 25v4'}
            stroke="currentColor"
            opacity={i % 9 === 0 ? 1 : 0.55}
          />
        ))}
        <circle
          cx="260"
          cy="260"
          r="247"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeDasharray="42 346"
          strokeLinecap="round"
        />
      </g>
    </svg>
  );
}

interface ViewerProps {
  smiles: string;
  name: string;
  empty?: string;
  expanded?: boolean;
}

export default function SpatialViewer(props: ViewerProps) {
  // Atom and camera state never cross a revision boundary.
  return <Inspector key={props.smiles} {...props} />;
}

function Inspector({ smiles, name, empty, expanded }: ViewerProps) {
  const { model, error, retry } = useConformer(smiles);
  const [allow, setAllow] = useState(false);
  const [failure, setFailure] = useState(false);
  const onLost = useCallback(() => setFailure(true), []);
  if (model && (!model.ambiguous || allow) && !failure) {
    return <ModelView model={model} smiles={smiles} name={name} expanded={expanded} onLost={onLost} />;
  }
  const note = !smiles
    ? empty || '请先绘制单个分子或输入有效的 SMILES。'
    : failure
      ? '三维显示不可用，请检查浏览器的 WebGL 2 支持。'
      : error;
  const pending = !note && !model;
  return (
    <section className="spatial-stage spatial-fallback" aria-label="三维预览">
      {pending ? (
        <div className="spatial-loader">
          <Orbit size={42} />
        </div>
      ) : smiles ? (
        <MoleculeView smiles={smiles} width={228} height={136} />
      ) : (
        <Atom size={35} />
      )}
      <strong>{pending ? '正在计算三维构象' : note ? '三维预览' : '立体构型未完全指定'}</strong>
      <p role="status">
        {note || (pending ? '本地计算，二维编辑可继续' : '生成结果只代表一种可能的空间构型，原始输入保持不变。')}
      </p>
      {note && (failure || error) && (
        <button
          type="button"
          className="button secondary"
          onClick={() => {
            setFailure(false);
            retry();
          }}
        >
          <RotateCcw size={15} />
          重试
        </button>
      )}
      {!note && model?.ambiguous && (
        <button className="button secondary" type="button" onClick={() => setAllow(true)}>
          查看一种可能构象
        </button>
      )}
    </section>
  );
}

function Action({
  label,
  children,
  run,
  pressed,
  disabled,
}: {
  label: string;
  children: ReactNode;
  run: () => void;
  pressed?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className="spatial-action"
      title={label}
      aria-label={label}
      aria-pressed={pressed}
      onClick={run}
      disabled={disabled}
    >
      {children}
    </button>
  );
}

function ModelView({
  model,
  smiles,
  name,
  expanded = false,
  onLost,
}: ViewerProps & { model: SpatialModel; onLost: () => void }) {
  const [full, setFull] = useState(false);
  const [play, setPlay] = useState(false);
  const [fill, setFill] = useState(false);
  const [showH, setShowH] = useState(true);
  const [picked, setPicked] = useState<number[]>([]);
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const control = useRef<ReturnType<typeof connectViewer>>();
  const home = useMemo(() => initialCamera(model), [model]);
  const [skin, setSkin] = useState(model.atoms.length <= 64);
  const [element, setElement] = useState<string | null>(null);
  const pose = useRef({ camera: home, zoom: 1, fill: 0, showH: true, skin: Number(skin) });
  const counts = useMemo(() => {
    const entries = new Map<string, number>();
    for (const { element } of model.atoms) entries.set(element, (entries.get(element) ?? 0) + 1);
    return [...entries].sort((a, b) => b[1] - a[1]);
  }, [model]);
  const choose = useCallback((i: number) => {
    setPlay(false);
    setPicked((last) => (last.length === 1 ? (last[0] === i ? [] : [last[0], i]) : [i]));
  }, []);
  const dialog = full || expanded;
  useLayoutEffect(() => {
    if (!host) return;
    const mq = matchMedia('(prefers-reduced-motion: reduce)');
    const stop = () => {
      if (mq.matches) setPlay(false);
    };
    try {
      control.current = connectViewer(host, model, pose.current, choose, onLost);
    } catch {
      onLost();
      return;
    }
    mq.addEventListener('change', stop);
    return () => {
      mq.removeEventListener('change', stop);
      control.current?.dispose();
      control.current = undefined;
    };
  }, [model, host, choose, onLost]);
  useLayoutEffect(() => {
    pose.current.showH = showH;
    control.current?.sync(Number(fill), play, picked, Number(skin && !fill), element);
  }, [play, fill, showH, picked, host, model, onLost, skin, element]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 3500);
    return () => clearTimeout(timer);
  }, [notice]);
  const turn = (x: number, y: number) => {
    setPlay(false);
    control.current?.turn(x, y);
  };
  const homeView = () => {
    setPlay(false);
    Object.assign(pose.current, { camera: home, zoom: 1 });
    control.current?.refresh();
  };
  const keyControl = (event: KeyboardEvent) => {
    const actions: Record<string, () => void> = {
      ArrowLeft: () => turn(-0.22, 0),
      ArrowRight: () => turn(0.22, 0),
      ArrowUp: () => turn(0, 0.22),
      ArrowDown: () => turn(0, -0.22),
      '+': () => control.current?.zoom(1.15),
      '-': () => control.current?.zoom(1 / 1.15),
      Home: homeView,
    };
    if (Object.hasOwn(actions, event.key)) {
      event.preventDefault();
      actions[event.key]();
    }
  };
  async function exportImage() {
    if (!control.current || saving) return;
    setSaving(true);
    setPlay(false);
    try {
      const blob = await control.current.exportImage();
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = (name || '分子') + (model.ambiguous ? '-可能构象' : '-计算构象') + '-4K.png';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 10000);
      setNotice('已导出透明背景 PNG · 3840 × 2160');
    } catch {
      setNotice('未能生成 4K 图片，可重试或更换浏览器。');
    } finally {
      setSaving(false);
    }
  }
  const dist = measuredDistance(model, picked);
  const active = picked.map((i) => atomName(model.atoms[i], i)).join(' ↔ ');
  const scene = useMemo<Scene | undefined>(() => expanded ? undefined : ({
    smiles, model, measurement: [active,dist].filter(Boolean).join(' · '), highlight:element, fill,
    apply(cmd) {
      if (!control.current) throw new Error('请等待三维观察器就绪。');
      setPlay(false);
      if (cmd.type === 'style') {
        setFill(cmd.fill);
      } else if (cmd.type === 'highlight') {
        if (cmd.element === 'H') setShowH(true);
        setElement(cmd.element);
        setPicked([]);
      } else {
        if (cmd.indices.some(i => model.atoms[i].element === 'H')) setShowH(true);
        setElement(null);
        setPicked(cmd.indices);
      }
      host?.scrollIntoView({block:'nearest'});
    }
  }), [smiles, model, active, dist, element, fill, expanded, host]);
  useSpatialTools(scene);
  function askInViewer() {
    setFull(false);
    useAssistant.getState().show(active ? '解读所选原子和测距' : '解读当前分子的三维构象');
  }
  const atomPicker = (
    <select
      aria-label="按编号选择原子"
      value=""
      onChange={(event) => {
        if (event.target.value !== '') choose(Number(event.target.value));
      }}
    >
      <option disabled value="">
        选择原子
      </option>
      {model.atoms.map(
        (a, i) =>
          (showH || a.element !== 'H') && (
            <option key={i} value={i}>
              {atomName(a, i)}
            </option>
          ),
      )}
    </select>
  );
  const stage = (
    <section
      className="spatial-stage optics"
      aria-label="三维分子观察器"
      data-mode={fill ? 'fill' : skin ? 'skin' : 'ball'}
    >
      <div className="spatial-heading">
        <div className="spatial-name">
          <span className="view-glyph">
            <Box size={17} />
          </span>
          <strong>{name || '三维构象'}</strong>
          <span className="view-formula">{model.formula.replace(/[0-9]/g, (n) => '₀₁₂₃₄₅₆₇₈₉'[+n])}</span>
        </div>
        <div className="spatial-tools">
          <Action label="导出 4K 透明 PNG" run={exportImage} disabled={saving}>
            {saving ? <LoaderCircle className="spin" size={16} /> : <Download size={16} />}4K
          </Action>
          {!dialog && (
            <Action label="展开三维观察器" run={() => setFull(true)}>
              <Expand size={16} />
            </Action>
          )}
        </div>
      </div>
      <div className="spatial-options">
        <div className="spatial-switch">
          <Action label="球棍模型" pressed={!fill} run={() => setFill(false)}>
            球棍
          </Action>
          <Action label="填充示意" pressed={fill} run={() => setFill(true)}>
            填充
          </Action>
        </div>
        <Action
          label="几何轮廓"
          pressed={skin && !fill}
          run={() => {
            setSkin(!skin || fill);
            setFill(false);
          }}
        >
          <Shell size={15} />
          轮廓
        </Action>
        {counts.length > 1 && counts.some(([e]) => e === 'H') && (
          <Action
            label="显示氢原子"
            pressed={showH}
            run={() => {
              if (showH) setPicked((prev) => prev.filter((i) => model.atoms[i].element !== 'H'));
              if (showH && element === 'H') setElement(null);
              setShowH(!showH);
            }}
          >
            氢原子
          </Action>
        )}
        <span className={'spatial-basis' + (model.ambiguous ? ' is-warning' : '')}>
          {model.ambiguous ? '可能构型 · 未指定' : '本地计算'}
        </span>
      </div>
      <div className="spatial-orbit" ref={setHost}>
        <Reticle />
        <canvas
          tabIndex={0}
          role="img"
          aria-label={(name || model.formula) + ' 计算构象，拖动或用方向键旋转，点击两个原子测距'}
          onKeyDown={keyControl}
          onPointerDown={() => setPlay(false)}
        />
        <svg className="atom-overlay" width="100%" height="100%" aria-hidden="true" />
        <span className="atom-hover" hidden />
        <svg className="spatial-axes" viewBox="0 0 44 44" aria-hidden="true">
          {['#f17a92', '#39c5aa', '#8581fc'].map((c) => (
            <line
              key={c}
              className="axis-arm"
              x1="22"
              y1="22"
              stroke={c}
              strokeWidth="2.25"
              strokeLinecap="round"
            />
          ))}
          <circle cx="22" cy="22" r="2.4" fill="currentColor" />
        </svg>
        {notice && (
          <span role="status" className="spatial-toast">
            {notice}
          </span>
        )}
      </div>
      <div className="spatial-caption" aria-live="polite">
        {picked.length ? (
          <>
            <span>{active}</span>
            {dist && <strong>{dist}</strong>}
            {picked.length === 1 && <span>再选一个原子测距</span>}
            <Action label="清除测距" run={() => setPicked([])}>
              <X size={14} />
            </Action>
          </>
        ) : (
          <>
            <MousePointer2 size={14} />
            <span>{element ? '正在突出显示 ' + element + ' · 再点元素取消' : '拖动旋转 · 点选两个原子测距'}</span>
          </>
        )}
      </div>
      <div className="spatial-bar">
        <div className="spatial-tools">
          <Action label={play ? '暂停旋转' : '自动旋转'} pressed={play} run={() => setPlay(!play)}>
            {play ? <Pause size={17} /> : <Orbit size={17} />}
          </Action>
          <Action label="向左旋转模型" run={() => turn(-0.42, 0)}>
            <ChevronLeft size={17} />
          </Action>
          <Action label="向右旋转模型" run={() => turn(0.42, 0)}>
            <ChevronRight size={17} />
          </Action>
          <i />
          <Action label="缩小模型" run={() => control.current?.zoom(1 / 1.22)}>
            <Minus size={16} />
          </Action>
          <Action label="放大模型" run={() => control.current?.zoom(1.22)}>
            <Plus size={16} />
          </Action>
          <Action label="重置三维视角" run={homeView}>
            <Focus size={16} />
          </Action>
        </div>
        {!dialog && atomPicker}
      </div>
      <div className="spatial-elements">
        {counts.map(([e, n]) => (
          <button
            key={e}
            type="button"
            disabled={e === 'H' && !showH}
            aria-pressed={element === e}
            aria-label={'高亮元素 ' + e}
            title={'高亮全部 ' + e + ' 原子'}
            onClick={() => setElement(element === e ? null : e)}
          >
            <i style={{ backgroundColor: elementStyle(e).color }} />
            {e}
            <b>{n}</b>
          </button>
        ))}
      </div>
    </section>
  );
  const detail = (
    <div className="spatial-expanded">
      {stage}
      <section className="spatial-detail">
        <div>
          <h3>{name || '分子结构'}</h3>
          <p>
            {model.formula} · {model.atoms.length} 个原子（含氢）
          </p>
        </div>
        <MoleculeView
          smiles={smiles}
          width={236}
          height={168}
          selectedAtoms={picked.map((i) => model.atoms[i].source)}
          onAtomClick={(source) => {
            const index = model.atoms.findIndex((a) => a.source === source);
            if (index !== -1 && (showH || model.atoms[index].element !== 'H')) choose(index);
          }}
        />
        <div className="spatial-metric">
          <strong>构象测距</strong>
          {atomPicker}
          <p>{active || '可在上方结构图中选取原子'}</p>
          {dist && <output>{dist}</output>}
          {full && <Action label="向研究助理询问当前构象" run={askInViewer}>
            <Atom size={15}/>{active ? '问所选原子' : '问当前构象'}
          </Action>}
        </div>
        <p>当前构象由 OpenChemLib 计算，可能补全氢原子。透明轮廓与填充尺寸仅示意几何外形，不代表电子密度。</p>
        {model.ambiguous && <p className="is-warning">输入未完整指定立体构型，此处只展示一种可能。</p>}
      </section>
    </div>
  );
  if (expanded) return detail;
  return full ? (
    <>
      <div className="spatial-stage" />
      <Modal title="三维分子观察器" className="spatial-modal" open onClose={() => setFull(false)}>
        {detail}
      </Modal>
    </>
  ) : (
    stage
  );
}
