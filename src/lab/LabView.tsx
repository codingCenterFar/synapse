import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Box,
  ChevronRight,
  Focus,
  Layers,
  LoaderCircle,
  Minus,
  Play,
  Pause,
  Orbit,
  Plus,
  RotateCcw,
  Scan,
  View,
} from 'lucide-react';
import { builtinTemplate, OPERATIONS, platformById } from '../workflow/catalog';
import type { WorkflowNode, WorkflowEdge } from '../workflow/types';
import type { Station } from './stations';
import type { LabAngle, createLab } from './scene';
import './lab.css';

const maxVisible = 6;
const tones: Record<string, string> = {
  'ACT-CPP-Parameters': '#54dff7',
  'ACT-SLP-Filter': '#45e6b3',
  'ACT-SLP-Drying': '#ae93ff',
};
interface Props {
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  choice?: string | null;
  onSelect?: (id: string) => void;
  split?: boolean;
  toggleSplit?: () => void;
  compact?: boolean;
  fallback?: ReactNode;
}

function Scene({
  items,
  edges,
  selected,
  exploded,
  closeup,
  onSelect,
  controller,
  fallback,
}: {
  items: Station[];
  edges: [string, string][];
  selected: string;
  exploded: boolean;
  closeup: boolean;
  onSelect: (id: string) => void;
  controller: React.MutableRefObject<ReturnType<typeof createLab> | undefined>;
  fallback?: ReactNode;
}) {
  const host = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'fallback'>('loading');
  const selection = useRef(onSelect);
  selection.current = onSelect;
  const camera = useRef({ selected, exploded, closeup });
  useLayoutEffect(() => {
    camera.current = { selected, exploded, closeup };
    controller.current?.update(camera.current);
  }, [controller, selected, exploded, closeup]);
  // Editing a parameter should not recreate the scene or reset the user's camera.
  const signature = JSON.stringify({ items, edges });
  useEffect(() => {
    let alive = true;
    const element = host.current;
    if (!element) return;
    const fail = () => {
      if (alive) {
        controller.current?.dispose();
        controller.current = undefined;
        setState('fallback');
      }
    };
    const snapshot = JSON.parse(signature) as { items: Station[]; edges: [string, string][] };
    import('./scene')
      .then(({ createLab }) => {
        if (!alive) return;
        controller.current = createLab(
          element,
          snapshot.items,
          snapshot.edges,
          (id) => selection.current(id),
          fail,
        );
        controller.current.update(camera.current);
        setState('ready');
      })
      .catch(fail);
    return () => {
      alive = false;
      controller.current?.dispose();
      controller.current = undefined;
    };
  }, [signature, controller]);
  return (
    <div className="lab-scene" data-renderer={state}>
      <canvas
        ref={host}
        hidden={state === 'fallback'}
        role="img"
        tabIndex={state === 'ready' ? 0 : -1}
        aria-label="三维实验台，拖动旋转，方向键切换视角，点击设备选择操作"
      />
      {state === 'loading' && (
        <div className="lab-loading">
          <LoaderCircle className="spin" size={24} />
          正在构建实验台
        </div>
      )}
      {state === 'fallback' && (
        <div className="lab-unavailable">
          {fallback ?? <span>三维预览暂不可用，仍可使用流程图与操作列表。</span>}
        </div>
      )}
    </div>
  );
}

export function LabView({ nodes, edges, choice, onSelect, split, toggleSplit, compact, fallback }: Props) {
  const items = useMemo(
    () =>
      nodes
        .filter((n) => n.data.kind === 'operation')
        .map((n) => ({ id: n.id, code: n.data.operationCode, name: n.data.operationName, parentId: n.parentId })),
    [nodes],
  );
  const [local, setLocal] = useState('');
  const [closeup, setCloseup] = useState(false);
  const [lift, setLift] = useState(false);
  const [angle, setAngle] = useState<LabAngle>('default');
  const [page, setPage] = useState(0);
  const [tour, setTour] = useState(false);
  useEffect(() => {
    if (!tour) return;
    const pause = () => setTour(false);
    const whenHidden = () => {
      if (document.hidden) pause();
    };
    document.addEventListener('visibilitychange', whenHidden);
    window.addEventListener('blur', pause);
    return () => {
      document.removeEventListener('visibilitychange', whenHidden);
      window.removeEventListener('blur', pause);
    };
  }, [tour]);
  const controller = useRef<ReturnType<typeof createLab>>();
  const active = items.find((n) => n.id === (onSelect ? choice : local));
  const total = Math.ceil(items.length / maxVisible);
  const current = active ? Math.floor(items.indexOf(active) / maxVisible) : Math.min(page, total - 1);
  const visible = items.slice(current * maxVisible, (current + 1) * maxVisible);
  const ids = new Set(visible.map((n) => n.id));
  const connections = edges
    .filter((e) => ids.has(e.source) && ids.has(e.target))
    .map((e) => [e.source, e.target] as [string, string]);
  const choose = onSelect ?? setLocal;
  const select = (id: string) => {
    setTour(false);
    choose(id);
  };
  const tourHandler = useRef(() => {});
  tourHandler.current = () => {
    const i = items.findIndex((item) => item === active);
    if (i < 0 || i >= items.length - 1) {
      setTour(false);
      setCloseup(false);
      controller.current?.angle('default');
      return;
    }
    choose(items[i + 1].id);
  };
  useEffect(() => {
    if (!tour) return;
    const timer = window.setTimeout(() => tourHandler.current(), 3100);
    return () => clearTimeout(timer);
  }, [tour, active?.id]);
  const toggleTour = () => {
    if (tour) {
      setTour(false);
      return;
    }
    choose(items[0].id);
    setAngle('default');
    controller.current?.angle('default');
    setCloseup(true);
    setTour(true);
  };
  const step = (sign: number) => {
    const index = items.findIndex((item) => item === active);
    select(items[(index + sign + items.length) % items.length].id);
  };
  const jump = (delta: number) => {
    setPage(current + delta);
    select(items[(current + delta) * maxVisible].id);
  };
  const change = (angle: LabAngle) => {
    setTour(false);
    if (angle === 'default') setCloseup(false);
    if (angle !== 'in' && angle !== 'out') setAngle(angle);
    controller.current?.angle(angle);
  };
  if (!visible.length) return <div className="lab-unavailable">添加操作后可查看平台空间。</div>;
  const separated = split ?? lift;
  const tool = (id: LabAngle, label: string, icon: ReactNode) => (
    <button type="button" title={label} aria-label={label} aria-pressed={angle === id} onClick={() => change(id)}>
      {icon}
    </button>
  );
  return (
    <section
      className={'lab-view' + (compact ? ' is-compact' : '')}
      aria-label="实验台视图"
      onPointerDownCapture={(event) => {
        if (event.target instanceof HTMLCanvasElement) setTour(false);
      }}
    >
      {items.length > 1 && (
        <button type="button" className="lab-tour" onClick={toggleTour} aria-pressed={tour}>
          {tour ? <Pause /> : <Play />}
          {tour ? '暂停导览' : '镜头导览'}
        </button>
      )}
      <Scene
        items={visible}
        edges={connections}
        selected={active?.id ?? ''}
        exploded={separated}
        closeup={closeup}
        controller={controller}
        onSelect={select}
        fallback={fallback}
      />
      <div className="lab-camera">
        {tool('default', '复位实验台视角', <RotateCcw />)}
        {tool('top', '俯视实验台', <Scan />)}
        {tool('front', '正视实验台', <View />)}
        {tool('in', '拉近实验台', <Plus />)}
        {tool('out', '拉远实验台', <Minus />)}
        <button
          type="button"
          title="拆分层级"
          aria-label={separated ? '合并层级' : '拆分层级'}
          aria-pressed={separated}
          onClick={toggleSplit ?? (() => setLift(!lift))}
        >
          <Layers />
          <span>{separated ? '合并层级' : '拆分层级'}</span>
        </button>
      </div>
      <div className="lab-track">
        {total > 1 && (
          <button type="button" aria-label="前一组设备" disabled={current === 0} onClick={() => jump(-1)}>
            <ArrowLeft size={15} />
          </button>
        )}
        {visible.map((item, i) => (
          <button
            type="button"
            key={item.id}
            className="lab-pin"
            aria-pressed={item === active}
            aria-label={'定位设备 ' + (current * maxVisible + i + 1) + ' ' + item.name}
            style={{ '--station-tone': tones[item.code] ?? '#a2bddf' } as React.CSSProperties}
            onClick={() => {
              setTour(false);
              if (active === item) setCloseup(!closeup);
              else select(item.id);
            }}
          >
            <span>{String(current * maxVisible + i + 1).padStart(2, '0')}</span>
            {item.name}
          </button>
        ))}
        {total > 1 && (
          <button type="button" aria-label="后一组设备" disabled={current === total - 1} onClick={() => jump(1)}>
            <ArrowRight size={15} />
          </button>
        )}
      </div>
      {!compact && (
        <div className="lab-camera-footer">
          <span>
            <Orbit size={14} />
            拖动旋转 · 点选设备
          </span>
          <div>
            {total > 1 && (
              <span>
                {current + 1} / {total} 组
              </span>
            )}
            <button aria-label="上一台设备" disabled={!active || items.length < 2} onClick={() => step(-1)}>
              <ArrowLeft size={14} />
            </button>
            <button
              aria-pressed={closeup}
              disabled={!active}
              onClick={() => {
                setTour(false);
                setCloseup(!closeup);
              }}
            >
              <Focus size={15} />
              {closeup ? '全景' : '聚焦'}
            </button>
            <button aria-label="下一台设备" disabled={!active || items.length < 2} onClick={() => step(1)}>
              <ArrowRight size={14} />
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

export function LabStart({
  load,
  browse,
  code,
  preview,
}: {
  load: (id: string) => void;
  browse: () => void;
  code: string;
  preview: (code: string) => void;
}) {
  const example = useMemo(() => builtinTemplate('reference'), []);
  return (
    <div className="lab-start">
      <div className="lab-intro">
        <span>
          <Box size={14} />
          示例预览
        </span>
        <strong>纯化实验台</strong>
        <small>2 个平台 · 3 项操作</small>
      </div>
      <LabView
        nodes={example.nodes}
        edges={example.edges}
        compact
        choice={example.nodes.find((n) => n.data.operationCode === code)?.id}
        onSelect={(id) => preview(example.nodes.find((n) => n.id === id)!.data.operationCode)}
      />
      <div className="lab-start-actions">
        <button className="wf-button wf-primary" onClick={() => load('reference')}>
          载入纯化流程
          <ChevronRight size={16} />
        </button>
        <button className="wf-button" onClick={() => load('user')}>
          应用用户示例
        </button>
        <button className="wf-button" onClick={browse}>
          浏览模板
        </button>
      </div>
    </div>
  );
}

export function LabGuide({ code, preview }: { code: string; preview: (code: string) => void }) {
  const current = OPERATIONS.find((item) => item.code === code) ?? OPERATIONS[0];
  return (
    <div className="lab-guide">
      <p>点选设备查看示例参数。载入流程后，即可在这里编辑。</p>
      <div className="guide-stations">
        {OPERATIONS.map((op, i) => (
          <button
            type="button"
            key={op.code}
            aria-label={'预览' + op.name + '参数'}
            aria-pressed={op === current}
            onClick={() => preview(op.code)}
            style={{ '--station-tone': tones[op.code] } as React.CSSProperties}
          >
            <b>0{i + 1}</b>
            <span>
              <strong>{op.name}</strong>
              <small>{platformById(op.platformId).name}</small>
            </span>
            <ChevronRight size={15} />
          </button>
        ))}
      </div>
      <div key={current.code} className="lab-readout">
        <strong>{current.name} · 示例参数</strong>
        {current.fields.slice(0, 5).map((field) => {
          const val = current.defaults[field.key];
          const display = val && typeof val === 'object' ? ((val as { name?: string }).name ?? '对象') : val;
          return (
            <div key={field.key}>
              <span>{field.name || field.key}</span>
              <b>
                {display == null || display === '' ? '待填写' : String(display)} {field.meta_data?.unit ?? ''}
              </b>
            </div>
          );
        })}
      </div>
    </div>
  );
}
