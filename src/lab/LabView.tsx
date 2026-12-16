import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Atom,
  Box,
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
import { REVIEW_OPERATION_CODE, REVIEW_PLATFORM_ID } from '../workflow/adapter';
import type { WorkflowNode, WorkflowEdge, WorkflowRouteLink } from '../workflow/types';
import { MoleculeView } from '../components/MoleculeView';
import type { Station } from './stations';
import type { LabAngle, LabPose, LabInteraction, createLab } from './scene';
import './lab.css';
import './review.css';

const SpatialViewer = lazy(() => import('../spatial/SpatialViewer'));
const maxVisible = 6;
const tones: Record<string, string> = {
  'ACT-CPP-Parameters': '#54dff7',
  'ACT-SLP-Filter': '#45e6b3',
  'ACT-SLP-Drying': '#ae93ff',
  'ACT-FRP-LiquidInput': '#52ceff',
  'ACT-FRP-SolidInput': '#ffcd72',
  'ACT-FRP-GeneralReact': '#ff8fa8',
  'ACT-SLP-Quenching': '#95b5ff',
  'ACT-SLP-Extract': '#c1ee88',
  'ACT-REP-TASK': '#ffaa79',
};
const platformTones: Record<number, string> = {
  2: '#55dffa',
  3: '#4bd7a9',
  4: '#ff996a',
  5: '#ff8eb1',
  6: '#ad9aff',
  7: '#4de4e0',
  8: '#f181ee',
};
interface Props {
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  choice?: string | null;
  onSelect?: (id: string) => void;
  split?: boolean;
  initialSplit?: boolean;
  /** Map filtered gallery items to their original one-based operation number. */
  ordinals?: ReadonlyMap<string, number>;
  toggleSplit?: () => void;
  compact?: boolean;
  fallback?: ReactNode;
  route?: WorkflowRouteLink;
}

function Scene({
  items,
  edges,
  selected,
  exploded,
  closeup,
  angle,
  onManual,
  onSelect,
  controller,
  fallback,
}: {
  items: Station[];
  edges: [string, string][];
  selected: string;
  exploded: boolean;
  closeup: boolean;
  angle: LabAngle | 'orbit';
  onManual: (kind: LabInteraction) => void;
  onSelect: (id: string) => void;
  controller: React.MutableRefObject<ReturnType<typeof createLab> | undefined>;
  fallback?: ReactNode;
}) {
  const host = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'fallback'>('loading');
  const selection = useRef(onSelect);
  selection.current = onSelect;
  const camera = useRef({ selected, exploded, closeup });
  const preset = useRef(angle);
  preset.current = angle;
  const manual = useRef(onManual);
  manual.current = onManual;
  const remembered = useRef<LabPose>();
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
    setState('loading');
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
        controller.current = createLab(element, snapshot.items, snapshot.edges, (id) => selection.current(id), fail, {
          pose: remembered.current,
          manual: (kind) => manual.current(kind),
        });
        controller.current.update(camera.current);
        if (!remembered.current && preset.current !== 'default' && preset.current !== 'orbit')
          controller.current.angle(preset.current);
        setState('ready');
      })
      .catch(fail);
    return () => {
      alive = false;
      remembered.current = controller.current?.pose();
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
        title="拖动旋转 · 滚轮或双指捏合缩放 · Home 复位"
      />
      {state === 'loading' && (
        <div className="lab-loading">
          <LoaderCircle className="spin" size={24} />
          正在构建实验台
        </div>
      )}
      {state === 'fallback' && (
        <div className="lab-unavailable">{fallback ?? <span>三维预览暂不可用，仍可使用流程图与操作列表。</span>}</div>
      )}
    </div>
  );
}

type Structure = { name: string; smiles: string; label: string };

// Read the immutable prediction first. A review imported without that evidence
// may still have user-supplied starting structures, but no implied product.
function structuresFor(node: WorkflowNode) {
  const source = node.data.sourceData;
  const read = (item: unknown, label: string): Structure[] => {
    if (!item || typeof item !== 'object') return [];
    const { smiles, name, kind } = item as Record<string, unknown>;
    if (typeof smiles !== 'string' || !smiles.trim() || smiles.length > 50000) return [];
    const role =
      kind === 'intermediate' ? '中间体' : kind === 'target' ? '目标分子' : kind === 'starting' ? '起始结构' : label;
    return [{ label: role, name: typeof name === 'string' && name.trim() ? name : role, smiles: smiles.trim() }];
  };
  let inputs = Array.isArray(source?.inputs) ? source.inputs.flatMap((item) => read(item, '输入结构')) : [];
  const output = read(source?.output, '输出结构');
  const fromFields = !inputs.length;
  if (fromFields) {
    inputs = Object.entries(node.data.parameters).flatMap(([key, value]) => {
      if (!/^starting_\d+$/.test(key) || !value || typeof value !== 'object') return [];
      const { code, name } = value as Record<string, unknown>;
      const smiles = typeof code === 'string' ? code.match(/^SMILES\s+(.+)$/i)?.[1] : undefined;
      return read({ name, smiles }, '起始结构');
    });
  }
  return { inputs, output, fromFields: fromFields && inputs.length > 0 };
}

function ReviewStructures({ node, route }: { node: WorkflowNode; route?: WorkflowRouteLink }) {
  const { inputs, output, fromFields } = useMemo(() => structuresFor(node), [node]);
  const molecules = [...inputs, ...output];
  const [selected, setSelected] = useState<number>();
  const focus = molecules[selected ?? inputs.length] ?? output[0] ?? inputs[0];
  const rail = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // Reveal the product on long or narrow lists without moving the editor itself.
    const area = rail.current;
    const item = area?.querySelector<HTMLElement>('[aria-pressed=true]');
    if (!area || !item) return;
    const parent = area.getBoundingClientRect();
    const card = item.getBoundingClientRect();
    area.scrollLeft += Math.max(0, card.right - parent.right + 4) + Math.min(0, card.left - parent.left - 4);
    area.scrollTop += Math.max(0, card.bottom - parent.bottom + 4) + Math.min(0, card.top - parent.top - 4);
  }, [selected, inputs.length, output.length]);
  const source = node.data.sourceData;
  const current =
    !!route &&
    source?.source === 'api' &&
    source.routeId === route.routeId &&
    !!node.data.reactionId &&
    source.reactionId === node.data.reactionId &&
    (!route.provenance || (source.resultId === route.provenance.resultId && route.provenance.source === 'api'));
  if (!focus)
    return (
      <div className="wf-review-missing" role="status">
        <Atom size={26} />
        此评审缺少可显示的结构。请核对关联路线和原始记录。
      </div>
    );
  return (
    <div className="wf-review-core">
      <div ref={rail} className="wf-review-structures" role="group" aria-label="切换反应结构">
        {molecules.map((item, index) => (
          <button
            type="button"
            key={index}
            aria-pressed={item === focus}
            aria-label={(index < inputs.length ? '输入 ' + (index + 1) : '输出') + ' · ' + item.name}
            title={item.name + ' · ' + item.smiles}
            data-output={index >= inputs.length}
            onClick={() => setSelected(index)}
          >
            <small>
              {index < inputs.length ? '输入 ' + (index + 1) : '输出'} · {item.label}
            </small>
            {molecules.length <= 12 && <MoleculeView smiles={item.smiles} width={126} height={62} />}
            <strong>{item.name}</strong>
          </button>
        ))}
      </div>
      <div className="wf-review-focus">
        <div className="wf-review-source" aria-live="polite">
          <span>{fromFields ? '含手填结构' : !current ? '来源快照 · 核对关联' : '模型预测'}</span>
          <code title={focus.smiles}>{focus.smiles}</code>
        </div>
        <Suspense
          fallback={
            <div role="status" className="wf-review-missing">
              正在读取结构…
            </div>
          }
        >
          <SpatialViewer smiles={focus.smiles} name={focus.name} />
        </Suspense>
      </div>
    </div>
  );
}

export function LabView(props: Props) {
  const { nodes, choice, onSelect, route } = props;
  const [local, setLocal] = useState<string>();
  const reviews = nodes.some((n) => n.data.kind === 'operation' && n.data.operationCode === REVIEW_OPERATION_CODE);
  if (!reviews) return <EquipmentView {...props} />;

  // Mixed drafts may contain user-added equipment. A review must never be
  // passed to the renderer as a generic station, even when not selected.
  const operations = nodes.filter((n) => n.data.kind === 'operation');
  const active = operations.find((n) => n.id === (onSelect ? choice : (local ?? choice))) ?? operations[0];
  const select = onSelect ?? setLocal;
  const review = active.data.operationCode === REVIEW_OPERATION_CODE;
  const index = operations.indexOf(active);
  return (
    <section className="wf-review-scene" aria-label={review ? '反应结构评审' : '实验与评审'}>
      <div className="wf-review-navigation">
        {review ? <Atom size={17} /> : <Box size={17} />}
        <span>{review ? '结构评审' : '设备示意'}</span>
        <select aria-label="选择评审步骤" value={active.id} onChange={(event) => select(event.target.value)}>
          {operations.map((n, i) => (
            <option key={n.id} value={n.id}>
              {n.data.operationCode !== REVIEW_OPERATION_CODE &&
                String(props.ordinals?.get(n.id) ?? i + 1).padStart(2, '0') + ' · '}
              {n.data.operationName}
            </option>
          ))}
        </select>
        <button
          type="button"
          aria-label="上一节点"
          disabled={index === 0}
          onClick={() => select(operations[index - 1].id)}
        >
          <ArrowLeft size={16} />
        </button>
        <button
          type="button"
          aria-label="下一节点"
          disabled={index === operations.length - 1}
          onClick={() => select(operations[index + 1].id)}
        >
          <ArrowRight size={16} />
        </button>
      </div>
      {review ? (
        <ReviewStructures key={active.id} node={active} route={route} />
      ) : (
        <EquipmentView {...props} choice={active.id} onSelect={select} />
      )}
    </section>
  );
}

function EquipmentView({
  nodes,
  edges,
  choice,
  onSelect,
  split,
  initialSplit,
  toggleSplit,
  compact,
  fallback,
  ordinals,
}: Props) {
  const items = useMemo(
    () =>
      nodes
        .filter((n) => n.data.kind === 'operation')
        .map((n, i) => ({
          id: n.id,
          code: n.data.operationCode,
          platformId: n.data.platformId,
          name: n.data.operationName,
          parentId: n.parentId,
          ordinal: ordinals?.get(n.id) ?? i + 1,
        }))
        .filter((item) => item.platformId !== REVIEW_PLATFORM_ID && item.code !== REVIEW_OPERATION_CODE),
    [nodes, ordinals],
  );
  const [local, setLocal] = useState('');
  const [closeup, setCloseup] = useState(false);
  const [lift, setLift] = useState(split ?? !!initialSplit);
  const [angle, setAngle] = useState<LabAngle | 'orbit'>('default');
  const [page, setPage] = useState(0);
  const [tour, setTour] = useState(false);
  const host = useRef<HTMLElement>(null);
  // Drop the outstanding destination synchronously before React commits, so
  // a timer already queued by the browser cannot take the selection back.
  const destination = useRef<string>();
  const stopTour = useCallback(() => {
    destination.current = undefined;
    setTour(false);
  }, []);
  const separated = toggleSplit && split !== undefined ? split : lift;
  const previousSplit = useRef(separated);
  useLayoutEffect(() => {
    if (previousSplit.current !== separated) stopTour();
    previousSplit.current = separated;
  }, [separated, stopTour]);
  useEffect(() => {
    if (split !== undefined) setLift(split);
  }, [split]);
  useEffect(() => {
    if (!tour) return;
    const outside = (event: Event) => {
      if (event.target instanceof Node && !host.current?.contains(event.target)) stopTour();
    };
    const whenHidden = () => {
      if (document.hidden) stopTour();
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', outside, true);
    document.addEventListener('visibilitychange', whenHidden);
    window.addEventListener('blur', stopTour);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', outside, true);
      document.removeEventListener('visibilitychange', whenHidden);
      window.removeEventListener('blur', stopTour);
    };
  }, [tour, stopTour]);
  const controller = useRef<ReturnType<typeof createLab>>();
  const active = items.find((n) => n.id === (onSelect ? choice : local || choice));
  const duplicates = active ? items.filter((n) => n.code === active.code) : [];
  const total = Math.ceil(items.length / maxVisible);
  const current = active ? Math.floor(items.indexOf(active) / maxVisible) : Math.max(0, Math.min(page, total - 1));
  useEffect(() => {
    if (page !== current) setPage(current);
  }, [current, page]);
  const visible = items.slice(current * maxVisible, (current + 1) * maxVisible);
  const ids = new Set(visible.map((n) => n.id));
  const connections = edges
    .filter((e) => ids.has(e.source) && ids.has(e.target))
    .map((e) => [e.source, e.target] as [string, string]);
  const choose = onSelect ?? setLocal;
  const select = (id: string) => {
    stopTour();
    choose(id);
  };
  const manual = (kind: LabInteraction) => {
    stopTour();
    if (kind === 'default') setCloseup(false);
    if (kind === 'orbit' || kind === 'left' || kind === 'right') setAngle('orbit');
    if (kind === 'default' || kind === 'top' || kind === 'front') setAngle(kind);
  };
  const tourHandler = useRef(() => {});
  tourHandler.current = () => {
    if (!active || destination.current !== active.id) return;
    const i = items.findIndex((item) => item === active);
    if (i < 0 || i >= items.length - 1) {
      stopTour();
      setCloseup(false);
      setAngle('default');
      controller.current?.angle('default');
      return;
    }
    destination.current = items[i + 1].id;
    choose(items[i + 1].id);
  };
  useLayoutEffect(() => {
    if (!tour) return;
    if (!active || active.id !== destination.current) {
      stopTour();
      return;
    }
    const timer = window.setTimeout(() => tourHandler.current(), 3100);
    return () => clearTimeout(timer);
  }, [tour, active?.id, items.length, stopTour]);
  const toggleTour = () => {
    if (tour) {
      stopTour();
      return;
    }
    destination.current = items[0].id;
    choose(items[0].id);
    setAngle('default');
    controller.current?.angle('default');
    if (items.length === 1) controller.current?.angle('right');
    setCloseup(true);
    setTour(true);
  };
  const step = (sign: number) => {
    const index = items.findIndex((item) => item === active);
    select(items[(index + sign + items.length) % items.length].id);
  };
  const jump = (delta: number) => {
    select(items[(current + delta) * maxVisible].id);
  };
  const change = (angle: LabAngle) => {
    manual(angle);
    controller.current?.angle(angle);
  };
  if (!visible.length) return <div className="lab-unavailable">添加操作后可查看平台空间。</div>;
  const tool = (id: LabAngle, label: string, icon: ReactNode) => (
    <button type="button" title={label} aria-label={label} aria-pressed={angle === id} onClick={() => change(id)}>
      {icon}
    </button>
  );
  return (
    <section
      ref={host}
      className={'lab-view' + (compact ? ' is-compact' : '')}
      aria-label="实验台视图"
      data-paged={total > 1}
      data-operation={active?.ordinal}
      data-page={current + 1}
    >
      <button type="button" className="lab-tour" onClick={toggleTour} aria-pressed={tour}>
        {tour ? <Pause /> : <Play />}
        {tour ? '暂停导览' : '镜头导览'}
      </button>
      <Scene
        items={visible}
        edges={connections}
        selected={active?.id ?? ''}
        exploded={separated}
        closeup={closeup}
        angle={angle}
        onManual={manual}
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
          onClick={() => {
            stopTour();
            if (!toggleSplit || split === undefined) setLift((v) => !v);
            toggleSplit?.();
          }}
        >
          <Layers />
          <span>{separated ? '合并层级' : '拆分层级'}</span>
        </button>
      </div>
      <div
        className="lab-track"
        role="group"
        aria-label={'操作示意 · 第 ' + (current + 1) + ' 组，共 ' + total + ' 组'}
      >
        {total > 1 && (
          <button type="button" aria-label="前一组设备" disabled={current === 0} onClick={() => jump(-1)}>
            <ArrowLeft size={15} />
          </button>
        )}
        {visible.map((item) => (
          <button
            type="button"
            key={item.id}
            className="lab-pin"
            aria-pressed={item === active}
            aria-label={'定位设备 ' + item.ordinal + ' ' + item.name}
            title={
              '第 ' +
              item.ordinal +
              ' 项 · ' +
              item.name +
              ' · ' +
              (item === active ? (closeup ? '返回全景' : '聚焦查看') : '选中操作')
            }
            data-code={item.code}
            data-platform={item.platformId}
            style={
              {
                '--station-tone': tones[item.code] ?? platformTones[item.platformId] ?? '#77c6fe',
              } as React.CSSProperties
            }
            onClick={() => {
              stopTour();
              if (active === item) setCloseup(!closeup);
              else select(item.id);
            }}
          >
            <span>{String(item.ordinal).padStart(2, '0')}</span>
            <b>{item.name}</b>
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
          <span className="lab-station-caption" role="status" title="按操作类别示意，未连接实体设备">
            <Orbit size={14} />
            <span>
              {total > 1 && active
                ? String(active.ordinal).padStart(2, '0') +
                  ' · ' +
                  active.name +
                  (duplicates.length > 1 ? ' · 同类 ' + (duplicates.indexOf(active) + 1) + '/' + duplicates.length : '')
                : '操作示意 · 拖动旋转 · 点选设备'}
            </span>
          </span>
          <div>
            {total > 1 && (
              <span className="lab-station-page">
                示意 · {current + 1} / {total} 组
              </span>
            )}
            <button aria-label="上一台设备" disabled={!active || items.length < 2} onClick={() => step(-1)}>
              <ArrowLeft size={14} />
            </button>
            <button
              aria-pressed={closeup}
              disabled={!active}
              onClick={() => {
                stopTour();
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
