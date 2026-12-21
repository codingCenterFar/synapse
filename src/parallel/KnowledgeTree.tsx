import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  ArrowLeft,
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsUp,
  FileText,
  Focus,
  GitBranch,
  History,
  Move3d,
  Orbit,
  Pause,
  Play,
  Radio,
  RotateCcw,
  Scan,
  Network,
  Wallet,
  Workflow,
} from 'lucide-react';
import { MoleculeView } from '../components/MoleculeView';
import { useConformer } from '../spatial/preview';
import type { SpatialModel } from '../spatial/model';
import type { KnowledgeTreeProps } from './program-types';
import { metrics, timestamp } from './spatial-station';
import {
  clamp,
  descendants,
  funds,
  home,
  kindLabel,
  kinds,
  morphTree,
  navigation,
  nextDepth,
  placeTree,
  records,
  tint,
  type Angle,
  type KNode,
  type TreeLens,
} from './knowledge-tree-layout';
import { growKnowledge } from './knowledge-tree-scene';
import './knowledge-tree.css';

const lenses = [
  ['tree', '全景', Network],
  ['papers', '文献证据', BookOpen],
  ['budget', '预算流', Wallet],
] as const;
const shapes = { root: GitBranch, paper: FileText, hypothesis: Workflow, target: Orbit, experiment: Radio };
const summary = (n: KNode) =>
  [
    kindLabel[n.kind],
    n.id === 'root' ? '' : n.id,
    n.title,
    n.tag,
    n.reading,
    n.cost === undefined ? '' : '额度 ' + funds(n.cost),
    n.badge,
  ]
    .filter(Boolean)
    .join(' · ');
const caption = (n: KNode, lens: TreeLens) => {
  if (n.kind === 'experiment') return n.reading ?? (n.verified ? '#' + n.verified : n.tag);
  if (lens === 'budget' && n.cost !== undefined) return funds(n.cost);
  if (n.kind === 'target') return n.title;
  if (n.kind === 'hypothesis') return lens === 'papers' ? n.tag : n.title;
  if (n.kind === 'paper') return lens === 'papers' ? n.title : [n.tag, n.badge].filter(Boolean).join(' · ');
  return n.title;
};
function Sample({ smiles, set }: { smiles: string; set: (key: string, model?: SpatialModel) => void }) {
  const { model } = useConformer(smiles, true);
  useEffect(() => {
    if (!model) return;
    set(smiles, model);
    return () => set(smiles);
  }, [smiles, model, set]);
  return null;
}

export function KnowledgeTree({ program: p, index, selected, onIndex, onSelect }: KnowledgeTreeProps) {
  const position = clamp(index, 0, p.frames.length - 1),
    f = p.frames[position] ?? p;
  const prior = position > 0 ? p.frames[position - 1] : undefined;
  const map = useMemo(() => records(f, p, prior), [f, p.topic, p.unit, prior]);
  const active = selected && map.has(selected) ? selected : 'root';
  const node = map.get(active)!;
  const [lens, mode] = useState<TreeLens>('tree');
  const [scope, setScope] = useState('root');
  const route = useRef<string[]>([]);
  const [view, rotate] = useState(home);
  const [size, measure] = useState({ width: 0, height: 0 });
  const [flat, twoD] = useState(false);
  const [day, setDay] = useState(() => document.documentElement.dataset.theme === 'light');
  const [playing, play] = useState(false);
  const [threshold, gate] = useState<1 | -1 | 0>(0);
  const [models, changeModels] = useState(new Map<string, SpatialModel>());
  const update = useMemo(
    () => (key: string, m?: SpatialModel) =>
      changeModels((prev) => {
        if (prev.get(key) === m) return prev;
        const next = new Map(prev);
        m ? next.set(key, m) : next.delete(key);
        return next;
      }),
    [],
  );
  const targetSmiles = [...new Set(f.targets.map((t) => t.smiles).filter(Boolean))];
  const root = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null),
    scene = useRef<ReturnType<typeof growKnowledge>>();
  const finger = useRef<{ x: number; y: number; id: number; angle: Angle; drag: boolean }>();
  const advance = useRef(onIndex);
  const live = position === p.frames.length - 1 && !playing;
  const focus = map.has(scope) && descendants(map, scope).has(active) ? scope : 'root';
  const depth = kinds.indexOf(map.get(focus)!.kind);
  const path = navigation(map, focus, route.current);
  const desired = useMemo(
    () => placeTree(size.width, size.height, map, focus, active, view),
    [size, map, focus, active, view],
  );
  const currentView = useRef(desired);
  const [transition, animate] = useState<typeof desired>();
  const layout = transition ?? desired;
  const to = nextDepth(map, focus, active);
  const charge = Math.max(1, f.budgetCents);
  const used = clamp(f.committedCents / charge);
  const held = clamp(f.reservedCents / charge, 0, 1 - used);
  const allocated = f.targets.reduce((sum, t) => sum + t.allocatedCents, 0);
  const goal = metrics[p.metric] + ' ' + (p.goal.operator === 'gte' ? '≥ ' : '≤ ') + p.goal.value + p.unit;
  const asked = useRef({ id: p.id, anchor: focus });
  useLayoutEffect(() => {
    advance.current = onIndex;
  });
  useLayoutEffect(() => {
    const before = currentView.current;
    const drill =
      asked.current.id === p.id &&
      asked.current.anchor !== focus &&
      before.width === desired.width &&
      before.height === desired.height;
    asked.current = { id: p.id, anchor: focus };
    if (!drill || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      currentView.current = desired;
      animate(undefined);
      return;
    }
    const start = performance.now();
    let id = 0;
    function move(t: number) {
      const amount = clamp((t - start) / 605);
      const next = morphTree(before, desired, amount, view);
      currentView.current = next;
      animate(amount === 1 ? undefined : next);
      if (amount < 1) id = requestAnimationFrame(move);
    }
    move(start);
    return () => cancelAnimationFrame(id);
  }, [desired]);
  useEffect(() => {
    play(false);
    route.current = [];
    setScope('root');
    rotate(home);
    gate(0);
  }, [p.id]);
  useEffect(() => {
    if (!playing) return;
    if (position >= p.frames.length - 1) {
      play(false);
      return;
    }
    const timer = window.setTimeout(() => advance.current(position + 1), 1750);
    return () => clearTimeout(timer);
  }, [playing, position, p.frames.length]);
  useLayoutEffect(() => {
    const host = root.current!;
    const inspect = () =>
      measure((s) =>
        s.width === host.clientWidth && s.height === host.clientHeight
          ? s
          : { width: host.clientWidth, height: host.clientHeight },
      );
    const bounds = new ResizeObserver(inspect);
    bounds.observe(host);
    inspect();
    const theme = new MutationObserver(() => setDay(document.documentElement.dataset.theme === 'light'));
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => {
      theme.disconnect();
      bounds.disconnect();
    };
  }, []);
  useLayoutEffect(() => {
    if (flat) return;
    try {
      scene.current = growKnowledge(canvas.current!, () => twoD(true));
    } catch {
      twoD(true);
    }
    return () => {
      scene.current?.dispose();
      scene.current = undefined;
    };
  }, [flat]);
  useLayoutEffect(() => {
    if (layout.width > 0 && layout.height > 0)
      scene.current?.update({
        project: p.id,
        frame: f.id,
        at: f.at,
        layout,
        view,
        lens,
        day,
        historical: !live,
        models,
      });
  }, [flat, layout, p.id, f.id, f.at, view, lens, day, live, models]);
  function choose(id: string) {
    gate(0);
    play(false);
    onSelect(id);
  }
  function open(id?: string) {
    if (!id || !map.has(id)) return;
    route.current = navigation(map, id, path);
    choose(id);
    setScope(id);
  }
  function back() {
    if (focus !== 'root') open(path.at(-2) ?? 'root');
  }
  function reset() {
    open('root');
    rotate(home);
    mode('tree');
  }
  function seek(i: number) {
    play(false);
    gate(0);
    route.current = [];
    setScope('root');
    onIndex(i);
  }
  const wheelLock = useRef(0);
  const nav = useRef({ open, back, to, focus, active });
  useLayoutEffect(() => {
    nav.current = { open, back, to, focus, active };
  });
  useEffect(() => {
    const viewport = root.current!;
    let distance = 0,
      sign = 0,
      last = 0,
      pinned = '',
      timer = 0;
    function release() {
      distance = 0;
      sign = 0;
      gate(0);
    }
    function wheel(e: WheelEvent) {
      if (e.ctrlKey || e.metaKey || !e.deltaY || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      const direction = e.deltaY < 0 ? 1 : -1;
      const target = (e.target as HTMLElement).closest<HTMLElement>('.kt-node')?.dataset.id;
      const n = nav.current;
      const key =
        direction === -1
          ? n.focus === 'root'
            ? undefined
            : n.focus
          : target && target !== n.focus
            ? target
            : target
              ? n.to
              : undefined;
      if (!key) return;
      e.preventDefault();
      const now = performance.now(),
        elapsed = now - last;
      last = now;
      if (now < wheelLock.current) {
        wheelLock.current = Math.max(wheelLock.current, now + 198);
        return;
      }
      if (key !== pinned || sign !== direction || elapsed > 1650) release();
      if (distance >= 100 && elapsed >= 195) {
        release();
        wheelLock.current = now + 760;
        if (direction < 0) n.back();
        else n.open(key);
        return;
      }
      pinned = key;
      sign = direction;
      distance += Math.min(110, Math.abs(e.deltaY) * (e.deltaMode === 1 ? 24 : e.deltaMode === 2 ? 100 : 1));
      if (distance >= 100) gate(direction);
      clearTimeout(timer);
      timer = window.setTimeout(release, 1650);
    }
    viewport.addEventListener('wheel', wheel, { passive: false });
    return () => {
      clearTimeout(timer);
      viewport.removeEventListener('wheel', wheel);
    };
  }, [focus, p.id]);
  return (
    <section
      className="knowledge-tree"
      data-renderer={flat ? 'flat' : 'spatial'}
      data-depth={depth}
      data-selected={active}
      data-index={position}
      data-replay={!live}
      data-lens={lens}
      data-models={targetSmiles.filter((s) => models.has(s)).length}
      data-moving={!!transition}
      aria-label="三维知识树"
    >
      {targetSmiles.map((s) => (
        <Sample key={s} smiles={s} set={update} />
      ))}
      <header className="kt-tools">
        <nav aria-label="知识树视图">
          {lenses.map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              aria-pressed={key === lens}
              onClick={() => (key === 'tree' ? reset() : mode(key))}
            >
              <Icon size={14} />
              {label}
            </button>
          ))}
        </nav>
        <span className="kt-goal">{goal}</span>
        <button
          className="kt-btn"
          type="button"
          aria-label="复位知识树镜头"
          title="复位镜头"
          onClick={() => rotate(home)}
        >
          <RotateCcw size={14} />
        </button>
        {flat && (
          <button className="kt-btn" type="button" aria-label="重试三维知识树" onClick={() => twoD(false)}>
            <Scan size={14} />
          </button>
        )}
      </header>
      <nav className="kt-path" aria-label="知识层级">
        <button
          type="button"
          className="kt-btn"
          disabled={depth === 0}
          title="返回上一层"
          aria-label="返回上一层"
          onClick={back}
        >
          <ArrowLeft size={14} />
        </button>
        <div>
          {path.map((id, i) => (
            <span key={id}>
              {i > 0 && <ChevronRight size={11} />}
              <button
                type="button"
                title={summary(map.get(id)!)}
                onClick={() => open(id)}
                aria-current={i === path.length - 1 ? 'step' : undefined}
              >
                {id === 'root' ? '研究方向' : id}
              </button>
            </span>
          ))}
        </div>
        <small>
          <Move3d size={13} /> 拖动旋转 · 双击深入
        </small>
        <button
          type="button"
          className="kt-deep"
          title="深入选中节点"
          aria-label="深入选中节点"
          disabled={!to}
          onClick={() => open(to)}
        >
          <Focus size={14} />
          <span>深入</span>
        </button>
      </nav>
      <div
        className="kt-stage"
        tabIndex={0}
        ref={root}
        aria-label="拖动或用方向键查看知识树，按加减键进入或退出层级"
        role="group"
        onPointerDown={(e) => {
          if (e.button === 0)
            finger.current = { id: e.pointerId, x: e.clientX, y: e.clientY, angle: view, drag: false };
        }}
        onPointerCancel={() => (finger.current = undefined)}
        onPointerUp={() => (finger.current = undefined)}
        onPointerMove={(e) => {
          const pin = finger.current;
          if (!pin || pin.id !== e.pointerId || !e.buttons) return;
          const x = e.clientX - pin.x,
            y = e.clientY - pin.y;
          if (!pin.drag && Math.hypot(x, y) < 5) return;
          if (!pin.drag) {
            pin.drag = true;
            e.currentTarget.setPointerCapture(e.pointerId);
          }
          rotate({ yaw: pin.angle.yaw + x * 0.011, pitch: clamp(pin.angle.pitch + y * 0.011, -1.15, 1.15) });
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' || e.key === '-') back();
          else if (e.key === '+' || e.key === '=') open(to);
          else if (e.key === 'Home') rotate(home);
          else if (e.key.startsWith('Arrow'))
            rotate((a) => ({
              yaw: a.yaw + (e.key === 'ArrowRight' ? 0.28 : e.key === 'ArrowLeft' ? -0.28 : 0),
              pitch: clamp(
                a.pitch + (e.key === 'ArrowUp' ? -0.19 : e.key === 'ArrowDown' ? 0.19 : 0),
                -1.15,
                1.15,
              ),
            }));
          else return;
          e.preventDefault();
        }}
      >
        <div className="kt-floor" />
        {flat ? (
          <svg className="kt-flat" width={size.width} height={size.height} aria-hidden="true">
            {layout.wires.map((w) => (
              <path key={w.key} d={w.path} data-tone={tint(map.get(w.to)!, lens)} data-active={w.active} />
            ))}
          </svg>
        ) : (
          <canvas ref={canvas} aria-hidden="true" />
        )}
        {layout.spots.map((s) => {
          const n = s.node,
            Icon = shapes[n.kind];
          const label = summary(n);
          return (
            <button
              type="button"
              className="kt-node"
              key={n.id}
              data-id={n.id}
              data-kind={n.kind}
              data-tone={tint(n, lens)}
              data-active={s.highlight}
              data-verified={n.verified}
              data-retired={n.retired}
              aria-pressed={s.hot}
              aria-label={'选中' + kindLabel[n.kind] + (n.id === 'root' ? '' : ' ' + n.id)}
              aria-description={label}
              title={label}
              style={
                {
                  left: s.x - s.w / 2,
                  top: s.y - s.r * 1.07,
                  width: s.w,
                  height: s.h,
                  '--node-r': s.r + 'px',
                  '--node-label': s.label + 'px',
                } as CSSProperties
              }
              onClick={() => choose(n.id)}
              onDoubleClick={() => open(n.id === focus ? to : n.id)}
            >
              <i>
                {flat &&
                  (n.smiles ? (
                    <MoleculeView
                      smiles={n.smiles}
                      width={Math.max(1, s.r * 1.72)}
                      height={Math.max(1, s.r * 1.72)}
                    />
                  ) : (
                    <Icon size={Math.max(10, s.r)} />
                  ))}
              </i>
              {!!n.change && (
                <small
                  className="kt-shift"
                  data-credit={n.change > 0}
                  title={n.change > 0 ? '额度增加' : '额度释放'}
                >
                  {n.change > 0 ? '+' : f.state === 'achieved' || f.state === 'stopped' ? '释放 ' : '−'}
                  <span>{funds(Math.abs(n.change))}</span>
                </small>
              )}
              <span>
                <b>{n.kind === 'root' ? '方向' : n.id}</b>
                <span>{caption(n, lens)}</span>
              </span>
            </button>
          );
        })}
        {!!threshold && (
          <span className="kt-gate" role="status">
            {threshold > 0 ? <ChevronsUp size={13} /> : <ChevronDown size={13} />}停顿后继续滚动
            {threshold > 0 ? '深入' : '返回'}
          </span>
        )}
      </div>
      <section className="kt-info" data-tone={tint(node, lens)} aria-label="当前知识节点">
        {lens === 'budget' ? (
          <>
            <span>
              已占用 <b>{funds(f.committedCents)}</b>
            </span>
            <span>
              预留 <b>{funds(f.reservedCents)}</b>
            </span>
            <i className="kt-funding">
              <b style={{ width: used * 100 + '%' }} />
              <em style={{ width: held * 100 + '%' }} />
            </i>
            <span>
              已分配 <b>{funds(allocated)}</b>
            </span>
          </>
        ) : lens === 'papers' ? (
          <>
            <strong>{f.papers.length} 条资料</strong>
            <span>{f.hypotheses.length} 项假设</span>
            <span>
              {node.kind === 'paper'
                ? node.title
                : node.kind === 'hypothesis'
                  ? node.parents.join(' · ')
                  : f.targets.length + ' 个目标分子'}
            </span>
          </>
        ) : (
          <>
            <strong>
              {kindLabel[node.kind]} {active === 'root' ? '' : active}
            </strong>
            <span title={node.title}>{node.title}</span>
            <b>{node.reading ?? node.tag}</b>
            <small>
              {f.targets.length} 个分子 · {f.targets.reduce((n, t) => n + t.experiments.length, 0)} 个实验节点
            </small>
          </>
        )}
      </section>
      <section className="kt-history" aria-label="知识树历史">
        <div className="kt-headline">
          <b>
            {live ? <Radio size={13} /> : <History size={13} />}
            {live ? '实时生长' : '历史快照'}
          </b>
          <span title={f.title} role="status">
            {f.title}
          </span>
          <time>{timestamp(f.at)}</time>
        </div>
        <div className="kt-controls">
          <button
            className="kt-btn"
            type="button"
            disabled={p.frames.length < 2}
            aria-label={playing ? '暂停知识树回放' : '回放知识树'}
            onClick={() => {
              if (!playing && position === p.frames.length - 1) {
                setScope('root');
                onIndex(0);
              }
              play(!playing);
            }}
          >
            {playing ? <Pause size={14} /> : <Play size={14} />}
          </button>
          <button
            className="kt-btn"
            type="button"
            aria-label="上一条知识记录"
            disabled={position === 0}
            onClick={() => seek(position - 1)}
          >
            <ChevronLeft size={14} />
          </button>
          <div className="kt-range">
            <div>
              <i
                style={{
                  width:
                    (position === p.frames.length - 1 ? 100 : (100 * position) / (p.frames.length - 1)) + '%',
                }}
              />
              {p.frames.map((snap, i) => (
                <em
                  key={snap.id}
                  data-hot={position === i}
                  data-state={snap.state}
                  style={{ left: (p.frames.length === 1 ? 100 : (100 * i) / (p.frames.length - 1)) + '%' }}
                />
              ))}
            </div>
            <input
              aria-label="知识树时间轴"
              type="range"
              min={0}
              max={Math.max(1, p.frames.length - 1)}
              disabled={p.frames.length < 2}
              aria-valuetext={f.title}
              value={p.frames.length === 1 ? 1 : position}
              onChange={(e) => seek(Number(e.target.value))}
            />
          </div>
          <button
            className="kt-btn"
            type="button"
            aria-label="下一条知识记录"
            disabled={position >= p.frames.length - 1}
            onClick={() => seek(position + 1)}
          >
            <ChevronRight size={14} />
          </button>
          <small>
            {position + 1} / {p.frames.length}
          </small>
          <button
            type="button"
            aria-label="返回实时"
            disabled={live}
            onClick={() => seek(p.frames.length - 1)}
          >
            实时
          </button>
        </div>
      </section>
    </section>
  );
}
