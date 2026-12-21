import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Axis3D, ChevronLeft, ChevronRight, Focus, Minus, Plus, RotateCcw } from 'lucide-react';
import { MoleculeView } from '../components/MoleculeView';
import { useConformer } from '../spatial/preview';
import {
  belongs,
  laneAlpha,
  sourceFor,
  superpose,
  type OverlayProps,
  type Side,
  type Spot,
  type Status,
  type Superposition,
} from './overlay-layout';
import { openOverlay } from './overlay-render';
import './overlay.css';

type Props = OverlayProps & { graph: Superposition };
type Engine = ReturnType<typeof openOverlay>;
const names = { target: '目标', intermediate: '中间体', starting: '原料' };

function tags(node: Spot, props: Props) {
  const side = props.graph.single ? 'base' : sourceFor(node, props.mix, props.selected);
  const subject = node[side]!;
  const { mode, marks, mix } = props;
  const shared = node.lane === 'shared' && !props.graph.single && mix > 0 && mix < 1;
  const namesBySide = props.labels ?? { base: 'A', candidate: 'B' };
  const label = shared ? namesBySide.base + '+' + namesBySide.candidate : namesBySide[side];
  const changed = shared && node.base!.kind !== node.candidate!.kind;
  const statuses: Record<Status, string> = {
    linked: mode === 'lab' ? '已关联' : '有依据',
    review: '待复核',
    missing: mode === 'lab' ? '未映射' : '无出处',
  };
  const roles = changed ? names[node.base!.kind] + ' → ' + names[node.candidate!.kind] : names[subject.kind];
  const entries = (shared ? (['base', 'candidate'] as const) : ([side] as Side[])).flatMap((k) => {
    const value = marks[k + ':' + node[k]!.id];
    return value ? [{ k, value }] : [];
  });
  return {
    side,
    subject,
    label,
    changed,
    pair:
      mode !== 'overlay' && entries.length === 2 && entries[0].value !== entries[1].value
        ? entries
        : undefined,
    note:
      mode === 'overlay'
        ? node.ambiguous
          ? '重复结构'
          : roles
        : shared && entries.length === 2 && entries[0].value === entries[1].value
          ? statuses[entries[0].value]
          : entries
              .map(({ k, value }) => (shared ? namesBySide[k] + ' ' : '') + statuses[value])
              .join(' · ') || '未标记',
    state:
      mode === 'overlay'
        ? undefined
        : entries.some((e) => e.value === 'review')
          ? 'review'
          : entries.some((e) => e.value === 'missing')
            ? 'missing'
            : entries[0]?.value,
  };
}

function Pin({ spot, props, engine, flat }: { spot: Spot; props: Props; engine?: Engine; flat: boolean }) {
  const { side, subject, label, note, changed, state, pair } = tags(spot, props);
  const selected = belongs(spot, props.selected);
  const shortStatus: Record<Status, string> = {
    linked: props.mode === 'lab' ? '联' : '有',
    review: '核',
    missing: '缺',
  };
  const smiles = (spot.base ?? spot.candidate)!.smiles;
  const { model, error } = useConformer(flat ? '' : smiles, true);
  const ready = !flat && engine?.three && model && !model.ambiguous;
  useEffect(() => {
    if (ready) engine.attach(spot.uid, smiles, model);
  }, [ready, smiles, spot.uid, engine, model]);
  const visible = laneAlpha(spot.lane, props.mix) > 0.025;
  const name = subject.name || subject.smiles;
  return (
    <div
      className="ol-spot"
      data-kind={subject.kind}
      data-state={state}
      data-changed={changed && props.mode === 'overlay'}
      data-selected={selected}
      data-lane={props.graph.single ? 'base' : spot.lane}
      data-shape={ready ? 'spatial' : error || model || flat ? 'flat' : 'pending'}
    >
      {!ready && (
        <div className="ol-sketch" aria-hidden="true">
          <MoleculeView smiles={smiles} width={144} height={108} />
          {(model?.ambiguous || !!error) && <small>2D</small>}
        </div>
      )}
      <div className="ol-orbit" aria-hidden="true">
        <i />
      </div>
      <button
        type="button"
        className="ol-pin"
        aria-pressed={selected}
        data-key={spot.uid}
        data-base={spot.base?.id}
        data-candidate={spot.candidate?.id}
        aria-label={'选中 ' + name + ' · ' + label}
        aria-description={note}
        title={
          label + ' · ' + name + ' · ' + note + (model?.ambiguous ? ' · 立体信息未指定，展示二维结构' : '')
        }
        disabled={!visible}
        onClick={() => props.onSelect(side, subject.id)}
      >
        <span>
          <b>{label}</b>
          <strong>{name}</strong>
        </span>
        {pair ? (
          <small className="ol-pair">
            {pair.map(({ k, value }) => (
              <span key={k} data-state={value}>
                {props.labels?.[k] ?? (k === 'base' ? 'A' : 'B')} <em>{shortStatus[value]}</em>
                <span>
                  {value === 'review'
                    ? '待复核'
                    : value === 'linked'
                      ? props.mode === 'lab'
                        ? '已关联'
                        : '有依据'
                      : props.mode === 'lab'
                        ? '未映射'
                        : '无出处'}
                </span>
              </span>
            ))}
          </small>
        ) : (
          <small>
            {changed && props.mode === 'overlay' ? <i aria-hidden="true" /> : null}
            {note}
          </small>
        )}
      </button>
    </div>
  );
}

function IndexedList(props: Props) {
  const [cursor, setCursor] = useState(0);
  const items = props.graph.nodes.filter((n) => laneAlpha(n.lane, props.mix) > 0.025);
  const total = Math.max(1, Math.ceil(items.length / 12));
  const page = Math.min(total - 1, cursor);
  const active = items.findIndex((n) => belongs(n, props.selected));
  useEffect(() => {
    setCursor(active < 0 ? 0 : Math.floor(active / 12));
  }, [props.graph, active]);
  return (
    <div className="lens-overlay ol-dense" data-renderer="list">
      <div className="ol-page">
        <strong>大图索引 · {items.length} 个节点</strong>
        <button type="button" aria-label="上一组分子" disabled={!page} onClick={() => setCursor(page - 1)}>
          <ChevronLeft />
        </button>
        <span>
          {page + 1} / {total}
        </span>
        <button
          type="button"
          aria-label="下一组分子"
          disabled={page + 1 === total}
          onClick={() => setCursor(page + 1)}
        >
          <ChevronRight />
        </button>
      </div>
      <div className="ol-list">
        {items.slice(page * 12, (page + 1) * 12).map((n) => {
          const { subject, side, label, note } = tags(n, props);
          return (
            <button
              key={n.uid}
              type="button"
              data-lane={n.lane}
              aria-pressed={belongs(n, props.selected)}
              title={subject.name}
              onClick={() => props.onSelect(side, subject.id)}
            >
              <b>{label}</b>
              <strong>{subject.name}</strong>
              <small>{note}</small>
              <ArrowRight size={14} />
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Field(props: Props) {
  const container = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [engine, setEngine] = useState<Engine>();
  const [flat, setFlat] = useState(false);
  const { graph, selected, mix, onSelect } = props;
  const focus = graph.nodes.some((n) => belongs(n, selected) && laneAlpha(n.lane, mix) > 0.025);
  useLayoutEffect(() => {
    const instance = openOverlay(container.current!, canvas.current!, () => setFlat(true));
    setEngine(instance);
    setFlat(!instance.three);
    return () => instance.dispose();
  }, []);
  useLayoutEffect(() => {
    engine?.update({ graph, selected, mix, onSelect });
  }, [engine, graph, selected, mix, onSelect]);
  function command(key: string) {
    engine?.command(key);
  }
  const controls: Record<string, string> = {
    ArrowLeft: 'left',
    ArrowRight: 'right',
    ArrowUp: 'up',
    ArrowDown: 'down',
    '+': 'plus',
    '=': 'plus',
    '-': 'minus',
    Home: 'home',
    Enter: 'focus',
  };
  return (
    <div
      className="lens-overlay"
      data-layer={props.mode}
      ref={container}
      data-renderer={!engine ? 'loading' : flat ? 'flat' : 'webgl'}
    >
      <svg className="ol-paths" width="100%" height="100%" aria-hidden="true">
        {graph.links.map((link, i) => (
          <g
            key={i}
            className="ol-arc"
            data-lane={graph.single ? 'base' : link.lane}
            data-active={belongs(link.from, selected) || belongs(link.to, selected)}
          >
            <path />
            <path />
            <path />
            <polygon points="-9,-4.3 0,0 -9,4.3 -7,0" />
          </g>
        ))}
      </svg>
      <canvas
        ref={canvas}
        tabIndex={0}
        aria-label={flat ? '二维路线叠合图' : '三维路线叠合图'}
        aria-description={flat ? '加减键缩放，Home 键复位。' : '方向键旋转，加减键缩放，Home 键复位。'}
        onKeyDown={(event) => {
          if (event.altKey || event.ctrlKey || event.metaKey || !Object.hasOwn(controls, event.key)) return;
          event.preventDefault();
          event.stopPropagation();
          command(controls[event.key]);
        }}
      />
      <div className="ol-pins">
        {graph.nodes.map((spot) => (
          <Pin key={spot.uid} spot={spot} props={props} engine={engine} flat={flat} />
        ))}
      </div>
      <div className="ol-controls">
        <button type="button" aria-label="缩小叠合图" data-camera="minus" onClick={() => command('minus')}>
          <Minus />
        </button>
        <span className="ol-zoom">100%</span>
        <button type="button" aria-label="放大叠合图" data-camera="plus" onClick={() => command('plus')}>
          <Plus />
        </button>
        <i />
        <button
          type="button"
          aria-label="聚焦选中分子"
          title="聚焦选中分子"
          disabled={!focus}
          onClick={() => command('focus')}
        >
          <Focus />
        </button>
        <button type="button" aria-label="复位叠合视角" title="复位叠合视角" onClick={() => command('home')}>
          <RotateCcw />
        </button>
      </div>
      <span className="ol-guide">
        <Axis3D size={16} />
        {flat ? (
          '二维视图 · 拖动平移'
        ) : (
          <>
            拖动旋转<span> · Shift 拖动平移 · 双击聚焦</span>
          </>
        )}
      </span>
    </div>
  );
}

export function Overlay(props: OverlayProps) {
  const graph = useMemo(
    () => superpose(props.base, props.candidate, props.routes),
    [props.base, props.candidate, props.routes],
  );
  const table = useRef<HTMLDivElement>(null);
  const [small, setSmall] = useState(false);
  useLayoutEffect(() => {
    const node = table.current;
    if (!node) return;
    const check = () => {
      const w = node.clientWidth,
        h = node.clientHeight;
      if (!w || !h) return;
      const rows = Math.max(1, ...graph.nodes.map((n) => n.count));
      setSmall(
        (w < 540 && graph.columns > 3 && (rows > 2 || graph.columns > 4)) ||
          (w / graph.columns < 74 && w >= 540) ||
          (h - 84) / rows < 81,
      );
    };
    const observer = new ResizeObserver(check);
    observer.observe(node);
    check();
    return () => observer.disconnect();
  }, [graph]);
  return (
    <div ref={table} className="ol-frame">
      {graph.dense || small ? <IndexedList {...props} graph={graph} /> : <Field {...props} graph={graph} />}
    </div>
  );
}
