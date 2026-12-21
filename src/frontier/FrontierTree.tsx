import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  ArrowLeft,
  BookOpen,
  ChevronDown,
  ChevronRight,
  ChevronsUp,
  FileBadge,
  FlaskConical,
  Focus,
  Move3d,
  Orbit,
  Pin,
  RotateCcw,
  Scan,
  Split,
} from 'lucide-react';
import { useConformer } from '../spatial/preview';
import type { SpatialModel } from '../spatial/model';
import { MoleculeView } from '../components/MoleculeView';
import type { TreeProps } from './types';
import {
  collection,
  family,
  interpolate,
  labels,
  origin,
  partition,
  treeLayout,
  clamp,
  type Angle,
  type Item,
  type Layout,
} from './tree-layout';
import { openTree } from './tree-scene';
import './tree-style.css';

const icons = { paper: BookOpen, patent: FileBadge, experiment: FlaskConical, finding: Split, design: Orbit };
function Conformer({ smiles, set }: { smiles: string; set: (name: string, model?: SpatialModel) => void }) {
  const { model } = useConformer(smiles, true);
  useEffect(() => {
    if (!model) return;
    set(smiles, model);
    return () => set(smiles);
  }, [smiles, model, set]);
  return null;
}
export function FrontierTree({ sources, findings, selected, onSelect, marks, fresh, paused }: TreeProps) {
  const nodes = useMemo(() => collection({ sources, findings, marks }), [sources, findings, marks]);
  const current = selected && nodes.get(selected.id);
  const [stack, path] = useState<string[]>([]);
  const [angle, turn] = useState(origin);
  const [size, resize] = useState({ w: 0, h: 0 });
  const [flat, flatten] = useState(false);
  const [light, theme] = useState(() => document.documentElement.dataset.theme === 'light');
  const [gate, hint] = useState(0);
  const [models, register] = useState(new Map<string, SpatialModel>());
  const load = useMemo(
    () => (s: string, m?: SpatialModel) =>
      register((prev) => {
        if (prev.get(s) === m) return prev;
        const next = new Map(prev);
        if (m) next.set(s, m);
        else next.delete(s);
        return next;
      }),
    [],
  );
  const trail = stack.filter((id) => nodes.has(id));
  const anchor = trail.at(-1);
  const level = anchor && current && family(nodes, anchor).has(current.id) ? anchor : undefined;
  const active = level ? trail : [];
  const data = useMemo(
    () => partition(nodes, marks, current?.id, level, fresh),
    [nodes, marks, current?.id, level, fresh],
  );
  const desired = useMemo(() => treeLayout(size.w, size.h, data, angle), [size, data, angle]);
  const snapshot = useRef(desired);
  const [flight, animate] = useState<Layout>();
  const layout = flight ?? desired;
  const smiles = [...new Set(desired.spots.flatMap((t) => (t.n.smiles ? [t.n.smiles] : [])))];
  const count = layout.spots.length;
  const viewport = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null),
    stage = useRef<ReturnType<typeof openTree>>();
  const drag = useRef<{ x: number; y: number; id: number; moved: boolean; angle: Angle }>();
  const camera = useRef('');
  const key = active.join('>') + '|' + desired.spots.map((s) => s.n.id).join('|');
  const empty = !nodes.size;
  const pivot = (n: Item | undefined) => {
    if (!n) return desired.spots.find((s) => s.n.kind === 'finding')?.n ?? desired.spots[0]?.n;
    if (n.id !== level) return n;
    return desired.spots.find((s) => s.n.parents.includes(n.id))?.n;
  };
  const next = pivot(current);
  function pick(n: Item) {
    hint(0);
    onSelect({ id: n.id, kind: n.kind });
  }
  function reset() {
    hint(0);
    turn(origin);
    path([]);
    onSelect(undefined);
  }
  function open(n?: Item) {
    if (!n) return;
    const old = active.indexOf(n.id);
    const parent = level && nodes.get(level);
    const chain = parent && n.parents.includes(parent.id) ? active : [];
    path(old >= 0 ? active.slice(0, old + 1) : [...chain, n.id]);
    pick(n);
  }
  function back() {
    if (!level) return;
    const rest = active.slice(0, -1);
    path(rest);
    const n = nodes.get(rest.at(-1) ?? level);
    if (n) pick(n);
  }
  useEffect(() => {
    if (stack.length && !level) path([]);
  }, [stack, level]);
  useLayoutEffect(() => {
    const el = viewport.current!;
    const measure = () =>
      resize((s) =>
        s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight },
      );
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    const watch = new MutationObserver(() => theme(document.documentElement.dataset.theme === 'light'));
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => {
      observer.disconnect();
      watch.disconnect();
    };
  }, []);
  useLayoutEffect(() => {
    const from = snapshot.current;
    const changes =
      !!camera.current &&
      camera.current !== key &&
      from.width === desired.width &&
      from.height === desired.height &&
      from.spots.length > 0;
    camera.current = key;
    if (paused || !changes || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      snapshot.current = desired;
      animate(undefined);
      return;
    }
    const start = performance.now();
    let id = 0;
    function move(t: number) {
      const u = clamp((t - start) / 560),
        now = interpolate(from, desired, u);
      snapshot.current = now;
      animate(u === 1 ? undefined : now);
      if (u < 1) id = requestAnimationFrame(move);
    }
    move(start);
    return () => cancelAnimationFrame(id);
  }, [desired, paused, key]);
  useLayoutEffect(() => {
    if (flat) return;
    try {
      stage.current = openTree(canvas.current!, () => flatten(true));
    } catch {
      flatten(true);
    }
    return () => {
      stage.current?.dispose();
      stage.current = undefined;
    };
  }, [flat]);
  useLayoutEffect(() => {
    if (layout.width > 0 && layout.height > 0)
      stage.current?.update({ layout, models, view: angle, fresh, paused, day: light });
  }, [flat, layout, models, angle, fresh, paused, light]);
  const steps = useRef({ level, next, pivot, back, open, nodes });
  useLayoutEffect(() => {
    steps.current = { level, next, pivot, back, open, nodes };
  });
  useEffect(() => {
    const el = viewport.current!;
    let previous = 0,
      force = 0,
      old = '',
      timer = 0,
      locked = 0;
    function release() {
      hint(0);
      old = '';
      force = 0;
    }
    function wheel(ev: WheelEvent) {
      if (!ev.deltaY || ev.ctrlKey || ev.metaKey || Math.abs(ev.deltaX) > Math.abs(ev.deltaY)) return;
      const dir = ev.deltaY > 0 ? -1 : 1;
      const over = (ev.target as HTMLElement).closest<HTMLElement>('.ft-node')?.dataset.id;
      const s = steps.current;
      const item = over ? s.pivot(s.nodes.get(over)) : undefined;
      const target = dir === -1 ? s.level : item?.id;
      if (!target) return;
      ev.preventDefault();
      const now = performance.now(),
        quiet = now - previous;
      previous = now;
      if (now < locked) {
        locked = Math.max(locked, now + 200);
        return;
      }
      const key = dir + '@' + target;
      if (old !== key || quiet > 1600) release();
      if (force >= 100 && quiet >= 200) {
        release();
        locked = now + 735;
        if (dir === 1) s.open(item);
        else s.back();
        return;
      }
      force += Math.min(120, Math.abs(ev.deltaY) * (ev.deltaMode === 1 ? 22 : ev.deltaMode === 2 ? 110 : 1));
      old = key;
      if (force >= 100) hint(dir);
      clearTimeout(timer);
      timer = window.setTimeout(release, 1600);
    }
    el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      clearTimeout(timer);
      el.removeEventListener('wheel', wheel);
    };
  }, []);
  return (
    <section
      className="frontier-tree"
      aria-label="三维探索树"
      data-renderer={flat ? 'flat' : 'spatial'}
      data-models={smiles.filter((s) => models.has(s)).length}
      data-selected={current?.id}
      data-depth={active.length}
      data-empty={empty}
      data-paused={paused}
      data-moving={!!flight}
      data-portrait={layout.portrait}
    >
      {smiles.map((s) => (
        <Conformer key={s} smiles={s} set={load} />
      ))}
      {!empty && (
        <header className="ft-tools">
          <button
            type="button"
            className="ft-square"
            disabled={!level}
            title="返回上层"
            aria-label="返回上层"
            onClick={back}
          >
            <ArrowLeft size={15} />
          </button>
          <nav aria-label="当前层级">
            <button type="button" onClick={reset} aria-current={!level ? 'step' : undefined}>
              全景
            </button>
            {active.slice(-3).map((id) => (
              <span key={id}>
                <ChevronRight size={12} />
                <button
                  type="button"
                  title={nodes.get(id)?.title}
                  aria-current={id === level ? 'step' : undefined}
                  onClick={() => open(nodes.get(id))}
                >
                  {nodes.get(id)!.generation
                    ? '第' + nodes.get(id)!.generation + '代'
                    : labels[nodes.get(id)!.icon]}
                </button>
              </span>
            ))}
          </nav>
          <small className="ft-hint">
            <Move3d size={14} />
            拖动旋转 · 双击深入
          </small>
          {flat && (
            <button
              type="button"
              className="ft-square"
              aria-label="重试三维"
              title="重试三维"
              onClick={() => flatten(false)}
            >
              <Scan size={14} />
            </button>
          )}
          <button
            type="button"
            className="ft-square"
            title="复位视角"
            aria-label="复位视角"
            onClick={() => turn(origin)}
          >
            <RotateCcw size={14} />
          </button>
          <button
            type="button"
            disabled={!next}
            title="深入分支"
            aria-label="深入分支"
            className="ft-deep"
            onClick={() => open(next)}
          >
            <Focus size={15} />
            <span>深入</span>
          </button>
        </header>
      )}
      <div
        className="ft-stage"
        ref={viewport}
        role="group"
        aria-label="方向键旋转，按加号深入或减号返回"
        tabIndex={empty ? undefined : 0}
        onKeyDown={(ev) => {
          if (ev.key === 'Escape' || ev.key === '-') back();
          else if (ev.key === '=' || ev.key === '+') open(next);
          else if (ev.key === 'Home') turn(origin);
          else if (ev.key.startsWith('Arrow'))
            turn((v) => ({
              yaw: v.yaw + (ev.key === 'ArrowRight' ? 0.24 : ev.key === 'ArrowLeft' ? -0.24 : 0),
              elevation: clamp(
                v.elevation + (ev.key === 'ArrowUp' ? -0.17 : ev.key === 'ArrowDown' ? 0.17 : 0),
                -1.17,
                1.17,
              ),
            }));
          else return;
          ev.preventDefault();
        }}
        onPointerDown={(ev) => {
          if (ev.button === 0)
            drag.current = { x: ev.clientX, y: ev.clientY, id: ev.pointerId, moved: false, angle };
        }}
        onPointerUp={() => (drag.current = undefined)}
        onPointerCancel={() => (drag.current = undefined)}
        onPointerMove={(ev) => {
          const start = drag.current;
          if (!start || ev.pointerId !== start.id || !ev.buttons) return;
          const x = ev.clientX - start.x,
            y = ev.clientY - start.y;
          if (!start.moved && Math.hypot(x, y) < 5) return;
          if (!start.moved) {
            start.moved = true;
            ev.currentTarget.setPointerCapture(start.id);
          }
          turn({
            yaw: start.angle.yaw + x * 0.011,
            elevation: clamp(start.angle.elevation + y * 0.008, -1.17, 1.17),
          });
        }}
      >
        <div className="ft-lattice" />
        {flat ? (
          <svg className="ft-wire" width={size.w} height={size.h} aria-hidden="true">
            {layout.links.map((l) => (
              <path key={l.key} data-color={nodes.get(l.to)?.icon} data-hot={l.lit} d={l.path} />
            ))}
          </svg>
        ) : (
          <canvas ref={canvas} aria-hidden="true" />
        )}
        {layout.spots.map((s) => {
          const { n } = s;
          const Icon = icons[n.icon];
          const title = n.description + (marks[n.id] === 'pin' ? ' · 已固定' : '');
          return (
            <button
              type="button"
              key={n.id}
              className="ft-node"
              data-kind={n.kind}
              data-id={n.id}
              data-generation={n.generation}
              data-parent={n.kind === 'design' ? n.parents[0] : undefined}
              data-color={n.icon}
              data-lit={s.glow}
              data-mark={marks[n.id]}
              data-fresh={(!paused && fresh.includes(n.id)) || undefined}
              aria-label={'选择' + labels[n.icon] + ' ' + n.title}
              aria-pressed={s.selected}
              aria-description={title}
              title={title}
              style={
                {
                  left: s.x - s.w / 2,
                  top: s.y - s.r * 1.09,
                  width: s.w,
                  height: s.h,
                  '--ft-r': s.r + 'px',
                  '--ft-label': s.label + 'px',
                } as CSSProperties
              }
              onClick={() => pick(n)}
              onDoubleClick={() => open(pivot(n))}
            >
              <i>
                {flat &&
                  (n.smiles ? (
                    <MoleculeView
                      smiles={n.smiles}
                      width={Math.max(1, s.r * 1.55)}
                      height={Math.max(1, s.r * 1.55)}
                    />
                  ) : (
                    <Icon size={Math.max(10, s.r)} />
                  ))}
              </i>
              <span>
                <b>
                  {marks[n.id] === 'pin' && <Pin size={10} />}
                  <Icon size={12} />
                  <em>{n.marker}</em>
                </b>
                <strong>{n.title}</strong>
                {n.score !== undefined && <u>{n.score}</u>}
              </span>
            </button>
          );
        })}
        {!!gate && (
          <span className="ft-gate" role="status">
            {gate > 0 ? <ChevronsUp size={14} /> : <ChevronDown size={14} />}停顿后再滚动
            {gate > 0 ? '深入' : '返回'}
          </span>
        )}
      </div>
      {!empty && (
        <div className="ft-legend">
          {(['paper', 'patent', 'experiment', 'finding', 'design'] as const).map((kind) => {
            const n = data.visible.filter((v) => v.icon === kind).length;
            const Icon = icons[kind];
            return n ? (
              <span key={kind} data-color={kind}>
                <Icon size={13} />
                {labels[kind]} <b>{n}</b>
              </span>
            ) : null;
          })}
          <small>
            {count < data.visible.length ? '当前显示 ' + count + ' / ' + data.visible.length : '全部可见'}
          </small>
        </div>
      )}
    </section>
  );
}
