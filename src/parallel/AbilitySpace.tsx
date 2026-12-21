import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ChartNoAxesCombined,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  Focus,
  Layers,
  Move3d,
  Pause,
  Play,
  RotateCcw,
} from 'lucide-react';
import { profileFor, useProfiles } from './pool-learning';
import { poolSkills, type PoolSkill, type PoolEntry, type AbilityProfile } from './pool-types';
import { openAbility, type AbilityFrame } from './spatial-ability-scene';
import {
  abilityLayout,
  angle,
  axes,
  changed,
  events,
  nearestAxis,
  projected,
  resetOrbit,
  strongest,
  tiltLimit,
  vector,
  type Orbit,
} from './spatial-ability';
import './spatial-ability.css';

type Props = {
  entries: PoolEntry[];
  selected?: string;
  onSelect: (id: string) => void;
  axis?: PoolSkill;
  onAxis?: (s: PoolSkill) => void;
  onAt?: (at?: number) => void;
};
const decimal = (n: number) => String(Math.round(n * 100) / 100);
const relative = (n: number) => (n > 0 ? '+' + decimal(n) : decimal(n));
const clock = (at: number) =>
  new Date(at).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

function FlatDial({ frame }: { frame: AbilityFrame }) {
  const {
    layout: l,
    orbit: { yaw },
    scores,
    reference,
    focus,
  } = frame;
  const point = (i: number, v: number) => projected(l, yaw, i, v);
  const vertices = (values: number[]) =>
    values
      .map((v, i) => {
        const { x, y } = point(i, v);
        return x + ',' + y;
      })
      .join(' ');
  return (
    <svg className="ab-flat" width={l.width} height={l.height} aria-hidden="true">
      <ellipse cx={l.cx} cy={l.cy} rx={l.radius * 1.06} ry={l.radius * l.sine * 1.06} />
      {[25, 50, 75, 100].map((v) => (
        <polygon key={v} points={vertices(axes.map(() => v))} />
      ))}
      {axes.map((k, i) => {
        const p = point(i, 100);
        return <line key={k} data-active={i === focus} x1={l.cx} y1={l.cy} x2={p.x} y2={p.y} />;
      })}
      {[scores, reference].map(
        (v, i) =>
          v && (
            <g key={i} data-reference={!!i}>
              <polygon points={vertices(v)} />
              {v.map((n, j) => {
                const p = point(j, n);
                return <circle key={j} cx={p.x} cy={p.y} r={i ? 5 : 3} />;
              })}
            </g>
          ),
      )}
    </svg>
  );
}

export function AbilitySpace({ entries, selected, onSelect, axis, onAxis, onAt }: Props) {
  const profiles = useProfiles();
  const list = entries.map((e) => ({ entry: e, p: profileFor(e, profiles) }));
  const primary = Math.max(
    0,
    entries.findIndex((e) => e.id === selected),
  );
  const e = entries[primary],
    p: AbilityProfile | undefined = list[primary]?.p;
  const history = p?.history ?? [];
  const [cursor, setCursor] = useState<number>();
  const [playing, setPlaying] = useState(false);
  const [localFocus, setFocus] = useState(0);
  const focus = axis === undefined ? localFocus : axes.indexOf(axis);
  const localAxis = useRef<PoolSkill>();
  const atRef = useRef(onAt);
  useLayoutEffect(() => {
    atRef.current = onAt;
  }, [onAt]);
  useLayoutEffect(() => () => atRef.current?.(undefined), []);
  const [compareId, setCompare] = useState('');
  const [orbit, setOrbit] = useState<Orbit>(resetOrbit);
  const [layers, setLayers] = useState(true);
  const [depth, setDepth] = useState(0);
  const [flat, setFlat] = useState(false);
  const [light, setLight] = useState(() => document.documentElement.dataset.theme !== 'dark');
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [dragging, setDragging] = useState(false);
  const map = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<ReturnType<typeof openAbility>>();
  const contact = useRef<{ id: number; x: number; y: number; base: Orbit; drag: boolean }>();
  const tween = useRef(0);
  const i = cursor === undefined ? history.length - 1 : Math.min(cursor, history.length - 1);
  const event = history[i],
    prior = history[i - 1];
  const newest = i === history.length - 1;
  const values = newest ? p?.scores : event?.scores;
  const other = values
    ? list.findIndex((m) => m.entry.id === compareId && m.entry.id !== e?.id && !!m.p)
    : -1;
  const compare = other >= 0 ? list[other] : undefined;
  const reference = compare?.p?.scores;
  const differences = changed(reference ?? prior?.scores, values);
  const delta = differences[focus];
  const stack = layers && !flat && history.length > 1;
  const desiredDepth = stack && i > 0 ? 0.88 : 0;
  const layout = abilityLayout(size.width, size.height, entries.length, orbit.tilt, depth);
  const slices = useMemo(() => p?.history.slice(0, i + 1).map((h) => vector(h.scores)!) ?? [], [p, i]);
  const frame: AbilityFrame = {
    orbit,
    layout,
    history: slices,
    selected: primary,
    compare: other,
    focus,
    measured: list.map((m) => !!m.p),
    scores: vector(values),
    reference: vector(reference),
    light,
  };

  useLayoutEffect(() => {
    if (depth === desiredDepth) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || flat) {
      setDepth(desiredDepth);
      return;
    }
    const start = performance.now();
    let id = 0;
    function step(t: number) {
      const f = Math.max(0, Math.min(1, (t - start) / 540));
      setDepth(depth + (desiredDepth - depth) * f * f * (3 - 2 * f));
      if (f < 1) id = requestAnimationFrame(step);
    }
    id = requestAnimationFrame(step);
    return () => cancelAnimationFrame(id);
  }, [desiredDepth, flat]);
  useLayoutEffect(() => {
    const el = map.current!;
    const resize = () =>
      setSize((old) =>
        old.width === el.clientWidth && old.height === el.clientHeight
          ? old
          : { width: el.clientWidth, height: el.clientHeight },
      );
    const ob = new ResizeObserver(resize);
    resize();
    ob.observe(el);
    const theme = new MutationObserver(() => setLight(document.documentElement.dataset.theme !== 'dark'));
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => {
      ob.disconnect();
      theme.disconnect();
      cancelAnimationFrame(tween.current);
    };
  }, []);
  useLayoutEffect(() => {
    if (flat) return;
    try {
      stage.current = openAbility(canvas.current!, () => setFlat(true));
    } catch {
      setFlat(true);
    }
    return () => {
      stage.current?.dispose();
      stage.current = undefined;
    };
  }, [flat]);
  useLayoutEffect(() => {
    if (size.width && size.height) stage.current?.update(frame);
  });
  useLayoutEffect(() => {
    setCursor(undefined);
    setPlaying(false);
    setCompare((id) => (id === e?.id || !p ? '' : id));
    atRef.current?.(undefined);
    if (history.length && axis === undefined)
      setFocus(strongest(history[history.length - 1], history.at(-2)));
  }, [e?.id, e?.profileId, p?.assessedAt, history.length, history.at(-1)?.at]);

  // Do not spin the camera for every frame during a replay. An external
  // dimension selection, however, should bring that spoke into view.
  useLayoutEffect(() => {
    if (axis !== undefined && axis !== localAxis.current)
      turn({ yaw: Math.PI - angle(axes.indexOf(axis)), tilt: orbit.tilt });
    localAxis.current = undefined;
  }, [axis]);
  function selectAxis(index: number) {
    setFocus(index);
    if (axis !== undefined && axes[index] !== axis) localAxis.current = axes[index];
    onAxis?.(axes[index]);
  }
  function go(next: number) {
    const index = Math.max(0, Math.min(history.length - 1, next));
    setCursor(index === history.length - 1 ? undefined : index);
    atRef.current?.(index === history.length - 1 ? undefined : history[index]?.at);
    if (history[index]) selectAxis(strongest(history[index], history[index - 1]));
  }
  useEffect(() => {
    if (!playing) return;
    if (newest) {
      setPlaying(false);
      return;
    }
    const timer = setTimeout(() => go(i + 1), 1320);
    return () => clearTimeout(timer);
  }, [playing, i, newest]);
  function seek(n: number) {
    setPlaying(false);
    go(n);
  }
  function turn(target: Orbit) {
    cancelAnimationFrame(tween.current);
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setOrbit(target);
      return;
    }
    const d = target.yaw - orbit.yaw,
      dy = Math.atan2(Math.sin(d), Math.cos(d));
    const start = performance.now();
    function move(t: number) {
      const f = Math.min(1, Math.max(0, (t - start) / 430)),
        k = f * f * (3 - 2 * f);
      setOrbit({ yaw: orbit.yaw + dy * k, tilt: orbit.tilt + (target.tilt - orbit.tilt) * k });
      if (f < 1) tween.current = requestAnimationFrame(move);
    }
    tween.current = requestAnimationFrame(move);
  }
  function highlight(index: number) {
    selectAxis(index);
    turn({ yaw: Math.PI - angle(index), tilt: orbit.tilt });
  }
  const skill = axes[focus];
  const width = layout.labelWidth;
  const replay = history.length > 1;
  const timeLabel = event ? events[event.kind] + ' · ' + clock(event.at) : '';
  const readout = compare ? compare.entry.id + ' 当前' : prior ? '较上一次' : '';
  return (
    <section
      className="ability-space"
      aria-label="模型能力空间"
      data-selected={e?.id}
      data-comparison={compare?.entry.id}
      data-stacked={!!stack}
      data-renderer={flat ? 'flat' : 'spatial'}
      data-event={event?.kind}
      data-index={event ? i : undefined}
      data-measured={!!p}
      data-axis={skill}
    >
      <div className="ab-bar">
        <span className="ab-id">{e?.id || '—'}</span>
        <div className="ab-name">
          <strong title={e?.model}>{e?.model || '模型池'}</strong>
          <small>
            {p ? '调度分 · 0–100' : '待评测'}
            {e && !e.enabled ? ' · 已停用' : ''}
            {flat ? ' · 二维' : ''}
          </small>
        </div>
        {!flat && (
          <button
            type="button"
            className="ab-action ab-layers"
            disabled={!replay}
            aria-label="叠加成长轨迹"
            title={replay ? '叠加成长轨迹 · 由下到上按记录顺序显示' : '至少需要两条成长记录'}
            aria-pressed={stack}
            onClick={() => setLayers((v) => !v)}
          >
            <ChartNoAxesCombined size={16} />
            <span>成长轨迹</span>
          </button>
        )}
        <label
          className="ab-compare"
          data-active={!!compare}
          data-disabled={!p || !list.some((m, i) => i !== primary && m.p)}
        >
          <Layers size={14} />
          <span>{compare ? '对照 ' + compare.entry.id : '叠加对照'}</span>
          <ChevronsUpDown size={12} />
          <select
            aria-label="选择对照模型"
            value={compare?.entry.id ?? ''}
            onChange={(e) => setCompare(e.target.value)}
            disabled={!p || !list.some((m, i) => i !== primary && m.p)}
          >
            <option value="">{compare ? '取消对照' : '选择对照模型'}</option>
            {list
              .filter((m) => m.entry.id !== e?.id)
              .map((m) => (
                <option key={m.entry.id} value={m.entry.id} disabled={!m.p}>
                  {m.entry.id} · {m.entry.model}
                  {m.p ? '' : ' · 待评测'}
                </option>
              ))}
          </select>
        </label>
        <button
          type="button"
          className="ab-action"
          title="复位视角"
          aria-label="复位能力视角"
          onClick={() => turn(resetOrbit)}
        >
          <Focus size={16} />
        </button>
        {flat && (
          <button
            type="button"
            className="ab-action"
            title="重试三维"
            aria-label="重试三维"
            onClick={() => setFlat(false)}
          >
            <RotateCcw size={15} />
          </button>
        )}
      </div>
      <div ref={map} className="ab-map" data-rails={layout.rails}>
        <div className="ab-grid" />
        {!!size.width && (
          <>
            {list.map(({ entry: m, p: profile }, j) => {
              const s = layout.slots[j];
              const label = [m.id, m.model, !m.enabled ? '已停用' : '', profile ? '已测评' : '待评测']
                .filter(Boolean)
                .join(' · ');
              return (
                <button
                  type="button"
                  key={m.id}
                  className="ab-card"
                  data-model={m.id}
                  data-compared={j === other}
                  data-icon={!!s.icon}
                  aria-label={'查看模型 ' + label}
                  title={label}
                  aria-pressed={j === primary}
                  onClick={() => onSelect(m.id)}
                  style={{
                    left: s.x,
                    top: s.y,
                    width: s.w,
                    height: s.h,
                    paddingLeft: s.icon ? 2 * s.icon : 0,
                  }}
                >
                  <span>
                    <b>{m.id}</b>
                    {s.w > 85 && <em>{!m.enabled ? '已停用' : profile ? '已测评' : '待评测'}</em>}
                  </span>
                  {layout.rails && <small>{m.model}</small>}
                </button>
              );
            })}
            {flat && <FlatDial frame={frame} />}
          </>
        )}
        {!flat && <canvas aria-hidden="true" ref={canvas} />}
        <div
          className="ab-grab"
          tabIndex={0}
          role="group"
          aria-label="六维能力图，拖动或按方向键旋转，Home 复位"
          style={{
            width: layout.radius * 2.26,
            height: layout.radius * layout.sine * 2.28 + layout.rise,
            left: layout.cx,
            top: layout.cy + layout.rise / 2,
          }}
          data-dragging={dragging}
          onDoubleClick={() => turn(resetOrbit)}
          onPointerDown={(ev) => {
            if (ev.button !== 0 || contact.current) return;
            cancelAnimationFrame(tween.current);
            ev.currentTarget.setPointerCapture(ev.pointerId);
            contact.current = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, base: orbit, drag: false };
          }}
          onPointerMove={(ev) => {
            const c = contact.current;
            if (!c || c.id !== ev.pointerId) return;
            const dx = ev.clientX - c.x,
              dy = ev.clientY - c.y;
            if (!c.drag && Math.hypot(dx, dy) < 4) return;
            c.drag = true;
            setDragging(true);
            setOrbit({ yaw: c.base.yaw + dx * 0.011, tilt: tiltLimit(c.base.tilt + dy * 0.009) });
          }}
          onPointerUp={(ev) => {
            if (contact.current?.id !== ev.pointerId || contact.current.drag) return;
            const bounds = map.current!.getBoundingClientRect();
            const hit = nearestAxis(layout, orbit.yaw, ev.clientX - bounds.left, ev.clientY - bounds.top);
            if (hit !== undefined) highlight(hit);
          }}
          onLostPointerCapture={() => {
            contact.current = undefined;
            setDragging(false);
          }}
          onKeyDown={(ev) => {
            if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
            const d = ev.key;
            if (d === 'Home') turn(resetOrbit);
            else if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(d)) {
              cancelAnimationFrame(tween.current);
              setOrbit((o) => ({
                yaw: o.yaw + (d === 'ArrowLeft' ? -0.2 : d === 'ArrowRight' ? 0.2 : 0),
                tilt: tiltLimit(o.tilt + (d === 'ArrowUp' ? 0.1 : d === 'ArrowDown' ? -0.1 : 0)),
              }));
            } else return;
            ev.preventDefault();
          }}
        />
        {!!size.width &&
          axes.map((key, j) => {
            const pos = projected(layout, orbit.yaw, j, 113, true);
            const d = differences[j];
            return (
              <button
                key={key}
                type="button"
                className="ab-label"
                aria-pressed={focus === j}
                data-skill={key}
                title={
                  poolSkills[key] +
                  (values ? ' · ' + decimal(values[key]) + ' 分' : ' · 待评测') +
                  (reference ? ' · 对照 ' + decimal(reference[key]) + ' 分' : '')
                }
                style={{ left: pos.x, top: pos.y, width, height: layout.labelHeight }}
                onClick={() => highlight(j)}
              >
                <span>{poolSkills[key]}</span>
                <strong>
                  {values ? decimal(values[key]) : '—'}
                  {reference ? (
                    <small>{decimal(reference[key])}</small>
                  ) : (
                    !!d && <em data-loss={d < 0}>{relative(d)}</em>
                  )}
                </strong>
              </button>
            );
          })}
      </div>
      <div className="ab-insight" aria-live="polite">
        <b>{poolSkills[skill]}</b>
        {values ? (
          <>
            <span>
              {e?.id} · {decimal(values[skill])}
            </span>
            {reference && (
              <span className="ab-diff">
                {readout} · {decimal(reference[skill])}
              </span>
            )}
            {delta !== undefined && (
              <strong data-loss={delta < 0}>
                {reference ? '相差 ' : readout + ' '}
                {relative(delta)}
              </strong>
            )}
          </>
        ) : (
          <span>待评测</span>
        )}
        <small>
          <Move3d size={14} /> 拖动旋转 · {stack ? '自下而上为记录顺序' : '点选维度'}
        </small>
      </div>
      <div className="ab-history">
        {p ? (
          <>
            <button
              className="ab-action"
              disabled={!replay}
              type="button"
              title={playing ? '暂停回放' : '回放成长记录'}
              aria-label={playing ? '暂停回放' : '回放成长记录'}
              onClick={() => {
                if (playing) setPlaying(false);
                else {
                  if (newest) go(0);
                  setPlaying(true);
                }
              }}
            >
              {playing ? <Pause size={15} /> : <Play size={15} />}
            </button>
            <button
              type="button"
              className="ab-action"
              aria-label="上一条成长记录"
              disabled={!replay || !i}
              onClick={() => seek(i - 1)}
            >
              <ChevronLeft size={16} />
            </button>
            <div className="ab-rail">
              <div className="ab-marks">
                <i style={{ width: replay ? (100 * i) / (history.length - 1) + '%' : '100%' }} />
                {history.map((h, j) => (
                  <span
                    key={j}
                    title={events[h.kind] + ' · ' + clock(h.at)}
                    data-kind={h.kind}
                    data-current={i === j}
                    data-past={j < i}
                    style={{ left: replay ? (100 * j) / (history.length - 1) + '%' : '100%' }}
                  />
                ))}
              </div>
              <input
                type="range"
                aria-label="成长时间轴"
                min={0}
                max={Math.max(1, history.length - 1)}
                value={replay ? i : 1}
                aria-valuetext={timeLabel}
                disabled={!replay}
                onChange={(ev) => seek(Number(ev.target.value))}
              />
            </div>
            <button
              type="button"
              className="ab-action"
              aria-label="下一条成长记录"
              disabled={!replay || newest}
              onClick={() => seek(i + 1)}
            >
              <ChevronRight size={16} />
            </button>
            <div className="ab-snapshot" title={timeLabel}>
              <b>
                {event ? events[event.kind] : '当前'} {event && i + 1 + '/' + history.length}
              </b>
              <small>{event ? clock(event.at) : '暂无记录'}</small>
            </div>
          </>
        ) : (
          <span>完成能力测评后，可查看调度分和成长记录。</span>
        )}
      </div>
    </section>
  );
}
