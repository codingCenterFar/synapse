import { useEffect, useMemo, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Focus,
  GitBranch,
  History,
  MessageCircle,
  Move3d,
  Orbit,
  Quote,
  RotateCcw,
  Scale,
  Scan,
  Users,
} from 'lucide-react';
import { useConformer } from '../spatial/preview';
import { MoleculeView } from '../components/MoleculeView';
import type { SpatialModel } from '../spatial/model';
import type { Seminar } from './types';
import {
  clamp,
  layoutTree,
  neutral,
  projectSnapshot,
  seminarSnapshot,
  transition,
  type Angle,
  type Layout,
  type Lens,
  type Vertex,
} from './space-layout';
import { startSeminar } from './space-render';
import './space-view.css';

interface Props {
  seminar: Seminar;
  index: number;
  selected?: string;
  onSelect: (key?: string) => void;
  onIndex: (i: number) => void;
}
const tabs = [
  ['links', '证据链', GitBranch],
  ['original', '原案', Orbit],
  ['debate', '质询', MessageCircle],
  ['votes', '票向', Scale],
] as const;
const kindLabel = { proposal: '提案', agent: '成员', passage: '引文', history: '轮次' };
const icons = { proposal: Orbit, agent: Users, passage: Quote, history: History };
function Model({ smiles, accept }: { smiles: string; accept: (key: string, data?: SpatialModel) => void }) {
  const { model } = useConformer(smiles, true);
  useEffect(() => {
    if (!model) return;
    accept(smiles, model);
    return () => accept(smiles);
  }, [model, smiles, accept]);
  return null;
}

export function SeminarSpace({ seminar: s, index, selected, onSelect, onIndex }: Props) {
  const [choice, mode] = useState<Lens>('links');
  const lens = choice === 'original' && !s.rounds[index]?.revisions.length ? 'links' : choice;
  const frame = useMemo(
    () => seminarSnapshot(s, index, lens === 'original'),
    [s, index, lens === 'original'],
  );
  const { round: r, map } = frame;
  const [zoom, focus] = useState<string>();
  const [angle, rotate] = useState(neutral);
  const [flat, fallback] = useState(false);
  const [light, day] = useState(() => document.documentElement.dataset.theme === 'light');
  const [size, measure] = useState({ w: 0, h: 0 });
  const [flight, flying] = useState<Layout>();
  const [models, cache] = useState(new Map<string, SpatialModel>());
  const [threshold, gate] = useState(0);
  const stage = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null),
    renderer = useRef<ReturnType<typeof startSeminar>>();
  const drag = useRef<{ id: number; angle: Angle; x: number; y: number; moved: boolean }>();
  const anchor = zoom && map.has(zoom) && (!selected || selected === zoom) ? zoom : undefined;
  const current = selected ? map.get(selected) : undefined;
  const target =
    current ??
    map.get(r?.chosen ?? '') ??
    [...map.values()].find((v) => v.kind === 'proposal') ??
    [...map.values()].find((v) => v.kind === 'agent') ??
    [...map.values()][0];
  const motion = s.phase !== 'paused' && s.phase !== 'stopped';
  const view = useMemo(
    () => projectSnapshot(frame, current?.key, anchor, lens, size.w < 565),
    [frame, current, anchor, lens, size.w < 565],
  );
  const desired = useMemo(() => layoutTree(size.w, size.h, view, angle), [view, size, angle]);
  const displayed = flight ?? desired;
  const lastLayout = useRef(desired),
    prior = useRef('');
  const path = [s.id, r?.number, anchor, ...desired.slots.map((v) => v.v.key)].join('/');
  const accept = useMemo(
    () => (key: string, model?: SpatialModel) =>
      cache((m) => {
        if (m.get(key) === model) return m;
        const next = new Map(m);
        if (model) next.set(key, model);
        else next.delete(key);
        return next;
      }),
    [],
  );
  const structures = [...new Set(desired.slots.flatMap((x) => (x.v.smiles ? [x.v.smiles] : [])))];
  const currentCount = desired.slots.filter(
    (x) => x.v.kind === 'proposal' && x.v.smiles && models.has(x.v.smiles),
  ).length;
  function choose(v: Vertex) {
    gate(0);
    if (v.at !== undefined) {
      focus(undefined);
      onIndex(v.at);
      onSelect(v.shortcut);
      return;
    }
    if (zoom && zoom !== v.key) focus(undefined);
    onSelect(v.key);
  }
  function enter(v?: Vertex) {
    if (!v || v.at !== undefined) return;
    focus(v.key);
    gate(0);
    onSelect(v.key);
  }
  function leave() {
    focus(undefined);
    gate(0);
  }
  function reset() {
    leave();
    rotate(neutral);
    onSelect(undefined);
  }
  useEffect(() => {
    leave();
    rotate(neutral);
  }, [s.id, index]);
  useEffect(() => {
    if (zoom && zoom !== anchor) leave();
  }, [zoom, anchor]);
  useLayoutEffect(() => {
    const host = stage.current!;
    const fit = () =>
      measure((old) =>
        old.w === host.clientWidth && old.h === host.clientHeight
          ? old
          : { w: host.clientWidth, h: host.clientHeight },
      );
    const bounds = new ResizeObserver(fit);
    bounds.observe(host);
    fit();
    const observe = new MutationObserver(() => day(document.documentElement.dataset.theme === 'light'));
    observe.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => {
      bounds.disconnect();
      observe.disconnect();
    };
  }, []);
  useLayoutEffect(() => {
    const before = lastLayout.current;
    const changed =
      prior.current && prior.current !== path && before.w === desired.w && before.h === desired.h;
    prior.current = path;
    if (!motion || !changed || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      lastLayout.current = desired;
      flying(undefined);
      return;
    }
    const at = performance.now();
    let raf = 0;
    function shift(t: number) {
      const u = clamp((t - at) / 545);
      const next = transition(before, desired, u);
      lastLayout.current = next;
      flying(u === 1 ? undefined : next);
      if (u < 1) raf = requestAnimationFrame(shift);
    }
    shift(at);
    return () => cancelAnimationFrame(raf);
  }, [desired, path, motion]);
  useLayoutEffect(() => {
    if (flat) return;
    try {
      renderer.current = startSeminar(canvas.current!, () => fallback(true));
    } catch {
      fallback(true);
    }
    return () => {
      renderer.current?.dispose();
      renderer.current = undefined;
    };
  }, [flat]);
  useLayoutEffect(() => {
    if (displayed.w && displayed.h)
      renderer.current?.update({
        id: s.id,
        round: r?.number ?? 0,
        layout: displayed,
        angle,
        motion,
        light,
        models,
        focus: !!anchor,
      });
  }, [displayed, angle, motion, light, models, flat, s.id, r?.number, anchor]);
  const actions = useRef({ enter, leave, anchor, map, target });
  useLayoutEffect(() => {
    actions.current = { enter, leave, anchor, map, target };
  });
  useEffect(() => {
    const el = stage.current!;
    let last = 0,
      wait = 0,
      distance = 0,
      tag = '',
      timer = 0;
    const clear = () => {
      distance = 0;
      tag = '';
      gate(0);
    };
    function wheel(e: WheelEvent) {
      if (e.ctrlKey || e.metaKey || !e.deltaY || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      const n = actions.current;
      const sign = e.deltaY < 0 ? 1 : -1;
      const key = (e.target as HTMLElement).closest<HTMLElement>('.sm-node')?.dataset.key;
      const item = key ? n.map.get(key) : undefined;
      if ((sign === 1 && (!item || n.anchor)) || (sign === -1 && !n.anchor)) return;
      e.preventDefault();
      const now = performance.now(),
        delta = now - last;
      last = now;
      if (now < wait) {
        wait = Math.max(wait, now + 200);
        return;
      }
      const active = sign === 1 ? key! : 'back';
      if (tag !== active || delta > 1630) clear();
      if (distance >= 95 && delta > 195) {
        clear();
        wait = now + 740;
        if (sign === 1) n.enter(item);
        else n.leave();
        return;
      }
      distance += Math.abs(e.deltaY) * (e.deltaMode === 1 ? 22 : e.deltaMode === 2 ? 105 : 1);
      tag = active;
      if (distance >= 95) gate(sign);
      clearTimeout(timer);
      timer = window.setTimeout(clear, 1630);
    }
    el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      clearTimeout(timer);
      el.removeEventListener('wheel', wheel);
    };
  }, []);
  const status = current ?? (r?.chosen ? map.get(r.chosen) : undefined);
  return (
    <section
      className="seminar-space"
      data-renderer={flat ? 'flat' : 'spatial'}
      data-index={index}
      data-selected={current?.key}
      data-depth={anchor ? '1' : '0'}
      data-mode={lens}
      data-moving={!!flight}
      data-paused={!motion}
      data-models={currentCount}
      data-history-models={
        desired.slots.filter((x) => x.v.kind === 'history' && x.v.smiles && models.has(x.v.smiles)).length
      }
      data-history={index < s.rounds.length - 1}
      aria-label="三维研讨树"
    >
      {structures.map((key) => (
        <Model key={key} smiles={key} accept={accept} />
      ))}
      <header className="sm-controls">
        <nav aria-label="研讨树连线">
          {tabs
            .filter(([key]) => key !== 'original' || r?.revisions.length)
            .map(([key, label, Icon]) => (
              <button type="button" key={key} aria-pressed={key === lens} onClick={() => mode(key)}>
                <Icon size={14} />
                {label}
              </button>
            ))}
        </nav>
        <small>
          <Move3d size={13} />
          拖动旋转 · 双击聚焦
        </small>
        {flat && (
          <button
            type="button"
            className="sm-square"
            aria-label="重试三维研讨树"
            title="重试三维"
            onClick={() => fallback(false)}
          >
            <Scan size={15} />
          </button>
        )}
        <button
          type="button"
          className="sm-square"
          title="复位研讨视角"
          aria-label="复位研讨视角"
          onClick={reset}
        >
          <RotateCcw size={14} />
        </button>
        <button
          type="button"
          className="sm-focus"
          disabled={!target}
          aria-label={anchor ? '返回上层' : '聚焦选中节点'}
          title={anchor ? '返回上层' : '聚焦选中节点'}
          onClick={() => (anchor ? leave() : enter(target))}
        >
          {anchor ? <ArrowLeft size={15} /> : <Focus size={15} />}
          <span>{anchor ? '返回' : '聚焦'}</span>
        </button>
      </header>
      <div
        className="sm-canvas"
        ref={stage}
        tabIndex={0}
        role="group"
        aria-label="方向键旋转，加号聚焦，减号返回"
        onKeyDown={(e) => {
          if (e.key === 'Home') reset();
          else if (e.key === 'Escape' || e.key === '-') leave();
          else if (e.key === '=' || e.key === '+') enter(target);
          else if (e.key.startsWith('Arrow'))
            rotate((a) => ({
              yaw: a.yaw + (e.key === 'ArrowLeft' ? -0.23 : e.key === 'ArrowRight' ? 0.23 : 0),
              tilt: clamp(
                a.tilt + (e.key === 'ArrowUp' ? -0.16 : e.key === 'ArrowDown' ? 0.16 : 0),
                -1.16,
                1.16,
              ),
            }));
          else return;
          e.preventDefault();
        }}
        onPointerDown={(e) => {
          if (!e.button) drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, angle, moved: false };
        }}
        onPointerCancel={() => (drag.current = undefined)}
        onPointerUp={() => (drag.current = undefined)}
        onPointerMove={(e) => {
          const p = drag.current;
          if (!p || p.id !== e.pointerId || !e.buttons) return;
          const x = e.clientX - p.x,
            y = e.clientY - p.y;
          if (!p.moved && Math.hypot(x, y) < 5) return;
          if (!p.moved) {
            p.moved = true;
            e.currentTarget.setPointerCapture(p.id);
          }
          rotate({ yaw: p.angle.yaw + x * 0.012, tilt: clamp(p.angle.tilt + y * 0.009, -1.16, 1.16) });
        }}
      >
        <div className="sm-grid" />
        {displayed.rail > 0 && (
          <div className="sm-past" aria-hidden="true" style={{ width: displayed.rail }} />
        )}
        {flat ? (
          <svg className="sm-flat" aria-hidden="true" width={size.w} height={size.h}>
            {displayed.edges.map((edge) => (
              <path key={edge.key} d={edge.path} data-color={edge.hue} data-lit={edge.lit} />
            ))}
          </svg>
        ) : (
          <canvas ref={canvas} aria-hidden="true" />
        )}
        {displayed.slots.map(({ v, x, y, w, r, label, chosen, active }) => {
          const Icon = icons[v.kind];
          const nodeLabel =
            w < 70 && v.kind === 'proposal'
              ? v.title
                  .replace(' · ', ' ')
                  .replace('修订案', '修订')
                  .replace('已选定', '入选')
                  .replace('人工选定', '选定')
              : v.title;
          const statement =
            v.kind === 'agent' &&
            (lens === 'votes' ? frame.round?.votes : lens === 'debate' ? frame.round?.challenges : [])?.find(
              (a) => a.agent === v.key,
            );
          const directed = statement
            ? frame.round?.proposals.find((p) => p.id === statement.proposalId)?.agent
            : undefined;
          const badge =
            v.kind === 'proposal'
              ? lens === 'votes'
                ? v.votes + ' 票'
                : lens === 'debate'
                  ? v.checks + ' 评'
                  : v.sub
              : directed
                ? '→ ' + directed
                : v.sub;
          return (
            <button
              type="button"
              className="sm-node"
              key={v.key}
              data-kind={v.kind}
              data-key={v.key}
              data-color={v.hue}
              data-lit={active}
              data-picked={v.chosen}
              data-revision={v.revised}
              data-round={v.at !== undefined ? s.rounds[v.at]?.number : undefined}
              title={v.detail}
              aria-description={v.detail}
              aria-label={
                v.at !== undefined
                  ? '回看第 ' + s.rounds[v.at]?.number + ' 轮'
                  : '选择' + kindLabel[v.kind] + ' ' + v.key
              }
              aria-pressed={chosen}
              style={
                {
                  left: x - w * 0.5,
                  top: y - r * 1.102,
                  width: w,
                  height: r * 2.204 + label,
                  '--sm-r': r + 'px',
                  '--sm-label': label + 'px',
                } as CSSProperties
              }
              onClick={() => choose(v)}
              onDoubleClick={() => (anchor ? leave() : enter(v))}
            >
              <i>
                {flat &&
                  (v.smiles ? (
                    <MoleculeView
                      smiles={v.smiles}
                      width={Math.max(1, r * 1.6)}
                      height={Math.max(1, r * 1.6)}
                    />
                  ) : (
                    <Icon size={Math.max(12, r)} />
                  ))}
                {v.chosen && (
                  <em>
                    <Check size={13} />
                  </em>
                )}
              </i>
              <span>
                <b>{nodeLabel}</b>
                {badge && <span>{badge}</span>}
              </span>
            </button>
          );
        })}
        {!r && (
          <div className="sm-empty">
            <Users size={27} />
            等待首轮研读
          </div>
        )}
        {threshold !== 0 && (
          <span className="sm-gate" role="status">
            {threshold === 1 ? <ChevronUp size={14} /> : <ChevronDown size={14} />}停顿后继续滚动
            {threshold === 1 ? '聚焦' : '返回'}
          </span>
        )}
      </div>
      <footer className="sm-bottom">
        <div>
          <b data-color="sky">
            <BookOpen size={13} />
            {r?.passages.length ?? 0} 片段
          </b>
          <b data-color="amethyst">
            <Users size={13} />
            {r?.team.length ?? 0} 成员
          </b>
          <b data-color="mint">
            <Orbit size={13} />
            {r?.proposals.length ?? 0} 提案
          </b>
        </div>
        {lens === 'debate' ? (
          <div className="sm-key">
            {(
              [
                ['support', '支持', 'mint'],
                ['revise', '修订', 'amber'],
                ['reject', '反对', 'rose'],
              ] as const
            ).map(([verdict, name, hue]) => (
              <b key={name} data-color={hue}>
                {name} {r?.challenges.filter((c) => c.verdict === verdict).length ?? 0}
              </b>
            ))}
          </div>
        ) : (
          <span role="status" title={status?.detail}>
            {lens === 'votes'
              ? r?.votes.length
                ? '已投 ' + r.votes.length + ' 票'
                : '等待表决'
              : lens === 'original'
                ? '对照初案 · 未包含修订内容'
                : (status?.detail ?? '研读依据 · 独立提案')}
          </span>
        )}
      </footer>
    </section>
  );
}
