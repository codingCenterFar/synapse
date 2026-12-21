import { type CSSProperties, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Orbit,
  ShieldCheck,
  GitBranch,
  Bell,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Focus,
  FlaskConical,
  GitFork,
  Move3d,
  Pause,
  Play,
  Radio,
  RotateCcw,
  Scale,
  Scan,
  Server,
} from 'lucide-react';
import { useConformer } from '../spatial/preview';
import { MoleculeView } from '../components/MoleculeView';
import type { StationFrame, StationNode, StationSpaceProps } from './station-types';
import {
  chainPath,
  specimenRadius,
  inspectLayout,
  describe,
  eventIndexes,
  neutral,
  observation,
  pageSize,
  stateText,
  stationLayout,
  stationPage,
  tilt,
  timestamp,
  tone,
  type ViewAngle,
} from './spatial-station';
import {
  branchTrace,
  reviewActivation,
  dispatchInfo,
  dispatchSteps,
  newBranches,
  reviewable,
  verifiedChild,
  confirms,
} from './spatial-station-dispatch';
import { StationProgress } from './spatial-station-progress';
import { signalOf } from './spatial-station-autonomy';
import { openStation } from './spatial-station-scene';
import './spatial-station.css';
import './spatial-station-autonomy.css';

const related = (frame?: StationFrame) => frame?.nodes.find((n) => n.id === frame.watchId);
const eventText = (f: StationFrame) => {
  const n = related(f);
  return (n ? '#' + n.experimentId + ' · 第 ' + n.round + ' 轮 · ' : '') + f.title;
};
const count = (n: number) => (n > 99 ? '99+' : String(n));
const none: string[] = [];
const dispatchTitle = (n: StationNode) => {
  const mark = signalOf(n);
  if (mark && n.autonomy?.state !== 'active') return mark.title;
  return n.dispatch ? dispatchInfo[n.dispatch].title : stateText(n);
};
export function StationSpace({
  frames,
  index,
  selected,
  onSelect,
  onIndex,
  onReview,
  onAutonomy,
}: StationSpaceProps) {
  const position = Math.min(frames.length - 1, Math.max(0, index));
  const frame = frames[position];
  const [flat, setFlat] = useState(false);
  const [light, setLight] = useState(() => document.documentElement.dataset.theme !== 'dark');
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [playing, setPlaying] = useState(false);
  const priorFrame = useRef(frame);
  const [births, setBirths] = useState<string[]>(none);
  useLayoutEffect(() => {
    const prior = priorFrame.current;
    priorFrame.current = frame;
    if (!frame || !prior || prior.at > frame.at) {
      setBirths(none);
      return;
    }
    const ids = newBranches(prior, frame);
    // A later polling snapshot can arrive mid-animation. Let it finish
    // only if the very same verified link is still in that snapshot.
    setBirths((old) =>
      ids.length
        ? ids
        : old.every((id) => {
              const child = frame.nodes.find((n) => n.id === id);
              return child && frame.nodes.some((parent) => confirms(parent, child));
            })
          ? old
          : none,
    );
  }, [frame]);
  useEffect(() => {
    if (!births.length) return;
    const timer = setTimeout(() => setBirths(none), 1550);
    return () => clearTimeout(timer);
  }, [births]);
  const [angle, setAngle] = useState<ViewAngle>(neutral);
  const [chain, setChain] = useState<string>();
  const [detail, setDetail] = useState(false);
  const [zoom, setZoom] = useState(0);
  const map = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<ReturnType<typeof openStation>>();
  const finger = useRef<{ id: number; x: number; y: number; origin: ViewAngle; drag: boolean }>();
  const limit =
    size.height > 0 && size.height < 130 ? 1 : size.height > 0 && size.height < 180 ? 3 : pageSize;
  const { all, current, page, pages, items, unread, decisions, lineage } = useMemo(
    () => stationPage(frame, selected, limit),
    [frame, selected, limit],
  );
  const { model, error } = useConformer(current?.smiles ?? '');
  const timeline = useMemo(() => eventIndexes(frames, chain), [frames, chain]);
  const located = timeline.indexOf(position);
  const activeChain = chain && located >= 0;
  const cursor = activeChain ? located : position;
  const track = activeChain ? timeline : frames.map((_, i) => i);
  const latest = position === frames.length - 1;
  const last = cursor === track.length - 1;
  const history = !latest || playing;
  const inspection = !!current && detail;
  const layout = useMemo(
    () => inspectLayout(stationLayout(size.width, size.height, items, angle), zoom),
    [items, size, angle, zoom],
  );
  const recordCount = Math.min(6, Math.max(1, Math.floor((size.height - 38) / 50)));
  const journal = useMemo(
    () =>
      inspection
        ? eventIndexes(frames, current?.id)
            .filter((i) => i <= position)
            .slice(-recordCount)
        : [],
    [frames, current?.id, position, recordCount, inspection],
  );
  const indicators = useMemo(
    () =>
      inspection
        ? journal.flatMap((i) => {
            const item = related(frames[i]);
            return item ? [item] : [];
          })
        : lineage,
    [inspection, journal, frames, lineage],
  );

  const delta =
    current?.actual !== undefined && current.expected !== undefined && current.delta !== undefined
      ? (current.delta > 0 ? '+' : '') +
        current.delta +
        (current.unit === '%' ? ' 个百分点' : ' ' + current.unit)
      : '';
  useLayoutEffect(() => {
    const end = inspection ? 1 : 0;
    if (end === zoom) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setZoom(end);
      return;
    }
    const start = performance.now();
    let id = 0;
    function move(t: number) {
      const f = Math.max(0, Math.min(1, (t - start) / 430));
      setZoom(zoom + (end - zoom) * f * f * (3 - 2 * f));
      if (f < 1) id = requestAnimationFrame(move);
    }
    id = requestAnimationFrame(move);
    return () => cancelAnimationFrame(id);
  }, [inspection]);
  function inspect() {
    if (inspection) {
      setDetail(false);
      setChain(undefined);
      return;
    }
    setPlaying(false);
    setDetail(true);
    // Looking at the instrument must not seek to an earlier approval or
    // hide live controls. Only a deliberate timeline action changes time.
    if (!activeChain && current && eventIndexes(frames, current.id).includes(position)) setChain(current.id);
  }
  const traces = useMemo(
    () =>
      layout.slots.flatMap((dock) => {
        const trace = branchTrace(dock, layout);
        return trace ? [trace] : [];
      }),
    [layout],
  );
  const pending = all.filter((n) => reviewable(n, false));
  const status = current ? (current.paused ? stateText(current) : dispatchTitle(current)) : '待命';
  const dispatch = current?.dispatch;
  const action = dispatch && dispatchInfo[dispatch];
  const target = current && verifiedChild(current, all);
  const source = current && all.find((n) => confirms(n, current));
  const canReview = (n: StationNode) => !!onReview && reviewable(n, history);
  function activate(n: StationNode) {
    pick(n);
    if (reviewActivation(n, current?.id, history)) onReview?.(n.id);
  }
  const event = related(frame);
  const jump = useRef<(i: number) => void>(() => {});
  function show(i: number) {
    const f = frames[i];
    if (!f) return;
    onIndex(i);
    if (related(f)) onSelect(f.watchId);
  }
  function seek(i: number) {
    setPlaying(false);
    show(track[i]);
  }
  function pick(n: StationNode) {
    setPlaying(false);
    setDetail(false);
    setChain(undefined);
    onSelect(n.id);
  }
  function follow() {
    setPlaying(false);
    if (chain || !current) {
      setChain(undefined);
      setDetail(false);
      return;
    }
    const relatedIndexes = eventIndexes(frames, current.id);
    if (!relatedIndexes.length) return;
    setChain(current.id);
    const earlier = relatedIndexes.filter((i) => i <= position);
    show(
      earlier.filter((i) => frames[i].watchId === current.id).at(-1) ?? earlier.at(-1) ?? relatedIndexes[0],
    );
  }
  function nextEligible(candidates: StationNode[]) {
    if (candidates.length)
      pick(candidates[(candidates.findIndex((n) => n.id === current?.id) + 1) % candidates.length]);
  }
  useLayoutEffect(() => {
    jump.current = show;
  });
  useEffect(() => {
    if (chain && (located < 0 || (current && !timeline.some((i) => frames[i]?.watchId === current.id)))) {
      setChain(undefined);
      setDetail(false);
    }
  }, [chain, located, current, frames, timeline]);
  useEffect(() => {
    if (!playing) return;
    if (last || track.length < 2) {
      setPlaying(false);
      return;
    }
    const timer = setTimeout(() => jump.current(track[cursor + 1]), 1760);
    return () => clearTimeout(timer);
  }, [cursor, last, track.length, playing, chain]);
  useLayoutEffect(() => {
    const host = map.current!;
    const measure = () =>
      setSize((s) =>
        s.width === host.clientWidth && s.height === host.clientHeight
          ? s
          : { width: host.clientWidth, height: host.clientHeight },
      );
    measure();
    const ob = new ResizeObserver(measure);
    ob.observe(host);
    const theme = new MutationObserver(() => setLight(document.documentElement.dataset.theme !== 'dark'));
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => {
      ob.disconnect();
      theme.disconnect();
    };
  }, []);
  useLayoutEffect(() => {
    if (flat) return;
    try {
      stage.current = openStation(canvas.current!, () => setFlat(true));
    } catch {
      setFlat(true);
    }
    return () => {
      stage.current?.dispose();
      stage.current = undefined;
    };
  }, [flat]);
  useLayoutEffect(() => {
    if (layout.width && layout.height)
      stage.current?.update({
        layout,
        angle,
        current,
        model,
        births,
        traces,
        lineage: indicators,
        frame: frame?.id,
        event: frame?.watchId,
        historical: history,
        light,
      });
  }, [layout, angle, current, indicators, frame, history, light, flat, model, births, traces]);
  return (
    <section
      className="station-space"
      aria-label="多实验三维值班台"
      data-renderer={flat ? 'flat' : 'spatial'}
      data-index={position}
      data-autonomy={current?.autonomy?.state}
      data-dispatch={dispatch}
      data-review-count={pending.length || undefined}
      data-decisions={decisions.length}
      data-page={page + 1}
      data-detail={inspection}
      data-structure={!current?.smiles ? 'none' : model ? 'ready' : error ? 'unavailable' : 'preparing'}
      data-records={all.length}
      data-selected={current?.experimentId}
      data-replay={history}
      data-tone={current ? tone(current) : 'muted'}
    >
      <header className="stn-controls">
        {current ? (
          <label className="stn-select">
            <Server size={14} />
            <span>{all.length} 项实验</span>
            <ChevronDown size={13} />
            <select
              aria-label="定位值班实验"
              value={all.indexOf(current)}
              onChange={(ev) => pick(all[ev.target.selectedIndex])}
            >
              {all.map((n, i) => (
                <option key={n.id} value={i}>
                  #{n.experimentId} · 第 {n.round} 轮 · {n.name || n.code} · {dispatchTitle(n)}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <span className="stn-empty-header">
            <Server size={15} /> 值班台待命
          </span>
        )}
        {current && (
          <>
            <button
              type="button"
              className="stn-attention"
              aria-label={'待裁决 ' + decisions.length + ' 项'}
              title="定位下一项待裁决实验"
              disabled={!decisions.length}
              onClick={() => nextEligible(decisions)}
            >
              <Scale size={14} />
              待裁决 {count(decisions.length)}
            </button>
            <button
              type="button"
              className="stn-alert"
              title="定位下一项有未读通知的实验"
              aria-label={'未读通知 ' + unread + ' 条'}
              disabled={!unread}
              onClick={() => nextEligible(all.filter((n) => n.unread > 0))}
            >
              <Bell size={14} /> <span>未读</span>
              {count(unread)}
            </button>
          </>
        )}
        {pending.length > 0 && (
          <button
            type="button"
            className="stn-pending"
            title="定位待审核实验"
            aria-label={'待审核 ' + pending.length + ' 项'}
            onClick={() => nextEligible(pending)}
          >
            <ShieldCheck size={14} />
            待审核 {pending.length}
          </button>
        )}
        <span className="stn-spacer" />
        {current && !current.autonomy && onAutonomy && !history && current.phase !== 'archived' && (
          <button
            type="button"
            className="stn-authorize"
            aria-label={'查看实验 #' + current.experimentId + ' 自主研究授权'}
            onClick={() => onAutonomy(current.id)}
            title="设置自主研究授权"
          >
            <Orbit size={14} />
            自主研究
          </button>
        )}
        {current?.checkedAt != null && (
          <span className="stn-clock" title={new Date(current.checkedAt).toLocaleString('zh-CN')}>
            <Clock3 size={12} />
            {history ? '当时检查' : '最近检查'} {timestamp(current.checkedAt).split(' ').at(-1)}
          </span>
        )}
        {pages > 1 && (
          <div className="stn-pages">
            <button
              type="button"
              className="stn-button"
              aria-label="上一页实验"
              disabled={!page}
              onClick={() => pick(all[(page - 1) * limit])}
            >
              <ChevronLeft size={15} />
            </button>
            {page + 1}/{pages}
            <button
              type="button"
              className="stn-button"
              aria-label="下一页实验"
              disabled={page + 1 >= pages}
              onClick={() => pick(all[(page + 1) * limit])}
            >
              <ChevronRight size={15} />
            </button>
          </div>
        )}
        <button
          type="button"
          className="stn-button"
          data-reset=""
          title="复位镜头"
          aria-label="复位值班台视角"
          onClick={() => setAngle(neutral)}
        >
          <Focus size={15} />
        </button>
        {flat && (
          <button type="button" className="stn-button" onClick={() => setFlat(false)} aria-label="重试三维">
            <RotateCcw size={14} />
          </button>
        )}
      </header>
      {current?.autonomy && (
        <StationProgress
          grant={current.autonomy}
          nodes={all}
          selected={current}
          historical={history}
          choose={pick}
          inspect={onAutonomy}
        />
      )}
      <div
        className="stn-viewport"
        role="group"
        tabIndex={0}
        aria-label="拖动或使用方向键旋转值班台，点选实验查看详情"
        ref={map}
        onKeyDown={(ev) => {
          if (ev.currentTarget !== ev.target || ev.altKey || ev.ctrlKey || ev.metaKey) return;
          if (ev.key === 'Home') setAngle(neutral);
          else if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(ev.key))
            setAngle((a) => ({
              yaw: a.yaw + (ev.key === 'ArrowLeft' ? -0.19 : ev.key === 'ArrowRight' ? 0.19 : 0),
              tilt: tilt(a.tilt + (ev.key === 'ArrowUp' ? 0.125 : ev.key === 'ArrowDown' ? -0.125 : 0)),
            }));
          else return;
          ev.preventDefault();
        }}
        onPointerDown={(ev) => {
          if (ev.button !== 0) return;
          finger.current = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, origin: angle, drag: false };
        }}
        onPointerMove={(ev) => {
          const c = finger.current;
          if (!c || c.id !== ev.pointerId || !ev.buttons) return;
          const dx = ev.clientX - c.x,
            dy = ev.clientY - c.y;
          if (!c.drag && Math.hypot(dx, dy) < 5) return;
          if (!c.drag) {
            ev.currentTarget.setPointerCapture(c.id);
            c.drag = true;
          }
          setAngle({ yaw: c.origin.yaw + dx * 0.009, tilt: tilt(c.origin.tilt + dy * 0.008) });
        }}
        onPointerCancel={() => (finger.current = undefined)}
        onPointerUp={() => (finger.current = undefined)}
      >
        <div className="stn-lattice" />
        {current && !inspection && (
          <svg className="stn-trails" width={size.width} height={size.height} aria-hidden="true">
            {layout.slots.map((s) => {
              const trace = traces.find((t) => t.id === s.station.id);
              const growth = births.includes(s.station.id);
              if (trace)
                return (
                  <g key={s.station.id} data-connected={s.station.experimentId} data-growing={growth}>
                    <path className="stn-connection" d={trace.path} data-tone="teal" pathLength={100} />
                    <path className="stn-direction" d={trace.path} data-tone="teal" pathLength={100} />
                  </g>
                );
              const link = chainPath(s, layout);
              return (
                link && (
                  <path
                    d={link.d}
                    key={s.station.id}
                    data-tone={tone(s.station)}
                    data-active={s.station.id === current.id || link.source.station.id === current.id}
                    pathLength={100}
                  />
                )
              );
            })}
          </svg>
        )}
        {flat ? (
          <svg width={size.width} height={size.height} className="stn-fallback" aria-hidden="true">
            {items.length > 1 && <ellipse cx={layout.cx} cy={layout.yc} rx={layout.rx} ry={layout.ry} />}
            {layout.slots.map(({ x, y, station }) => (
              <line key={station.id} x1={x} y1={y} x2={layout.cx} y2={layout.cy} />
            ))}
            {[1, 0.79, 0.66, 0.27].map((r) => (
              <circle key={r} cx={layout.cx} cy={layout.cy} r={Math.max(1, layout.core * r)} />
            ))}
          </svg>
        ) : (
          <canvas aria-hidden="true" ref={canvas} />
        )}
        {layout.slots.map(({ station: n, x, y, r }) => {
          const review = canReview(n);
          const arrives = births.includes(n.id);
          const parent = all.find((source) => confirms(source, n));
          const hot = n.id === current?.id;
          const hint = history
            ? '历史记录，仅查看详情'
            : review
              ? hot
                ? '已选中，再次点击台位或点“审核”打开审核单'
                : '点击查看详情，选中后再次点击可打开审核单'
              : '点击查看详情';
          const label = describe(n) + ' · ' + hint;
          return (
            <button
              key={n.id}
              type="button"
              className="stn-unit"
              data-tone={tone(n)}
              data-experiment={n.experimentId}
              data-autonomy={n.autonomy?.currentId === n.id ? n.autonomy.state : undefined}
              data-fresh={n.id === frame?.watchId}
              data-dispatch={n.dispatch}
              data-arrival={arrives || undefined}
              data-origin={parent?.experimentId}
              data-reviewable={review || undefined}
              data-opens-review={(review && hot) || undefined}
              aria-pressed={hot}
              aria-label={'选中实验 ' + n.experimentId + ' 第 ' + n.round + ' 轮'}
              title={label}
              aria-description={label}
              onClick={() => activate(n)}
              style={{ left: x, top: y - r * 2.12, width: layout.chip, height: r * 2.82 + layout.label }}
            >
              <span
                className="stn-port"
                style={{ width: Math.min(layout.chip - 10, Math.max(r * 2, 32)), height: r * 2.72 }}
              >
                {n.autonomy?.currentId === n.id && !parent && n.dispatch !== 'pending' && (
                  <em className="stn-orbit" aria-hidden="true">
                    <Orbit size={13} />
                  </em>
                )}
                {n.dispatch === 'pending' && (
                  <em aria-hidden="true" className="stn-shield">
                    <ShieldCheck size={13} />
                  </em>
                )}
                {parent && n.dispatch !== 'pending' && (
                  <em aria-hidden="true" className="stn-expanded">
                    <GitBranch size={13} />
                  </em>
                )}
                {flat && <FlaskConical size={Math.min(30, r * 1.3)} />}
                {n.unread > 0 && <b>{count(n.unread)}</b>}
              </span>
              <span className="stn-chip" style={{ height: layout.label }}>
                <i />
                <strong>#{n.experimentId}</strong>
                {layout.chip > 111 && <span>{dispatchTitle(n)}</span>}
              </span>
            </button>
          );
        })}
        {current && (
          <button
            type="button"
            className="stn-tower"
            aria-label={inspection ? '收起实验轨迹' : '展开实验轨迹'}
            title={inspection ? '返回全景' : '回看当前实验的关联记录'}
            onClick={inspect}
            data-tone={tone(current)}
            style={
              {
                left: layout.cx,
                top: layout.cy,
                width: layout.core * 1.75,
                height: layout.core * 1.76,
                '--stn-radius': specimenRadius(layout) + 'px',
              } as CSSProperties
            }
          >
            {flat && current.smiles && model && (
              <div className="stn-structure">
                <MoleculeView
                  smiles={current.smiles}
                  width={Math.round(layout.core * 1.45)}
                  height={Math.round(layout.core * 1.15)}
                />
              </div>
            )}
            {layout.core > 54 && (
              <span>
                <GitFork size={11} />第 {current.round} 轮
              </span>
            )}
          </button>
        )}
        {inspection && (
          <button type="button" className="stn-back" aria-label="返回值班全景" onClick={inspect}>
            <ArrowLeft size={13} />
            <span>全景</span>
          </button>
        )}
        {inspection && (
          <div className="stn-journal" aria-label="历史快照">
            <strong>
              关联轨迹 <small>截至本帧 · 最近 {journal.length} 条</small>
            </strong>
            {journal.map((i) => {
              const record = frames[i],
                item = related(record);
              return (
                <button
                  key={record.id}
                  type="button"
                  aria-pressed={i === position}
                  data-tone={item ? tone(item) : 'muted'}
                  title={eventText(record)}
                  onClick={() => {
                    setPlaying(false);
                    show(i);
                  }}
                >
                  <span>
                    <i />
                    {item ? '第 ' + item.round + ' 轮' : '记录'}
                    <time>{timestamp(record.at)}</time>
                  </span>
                  <b>
                    {item ? '#' + item.experimentId + ' · ' : ''}
                    {record.title}
                  </b>
                </button>
              );
            })}
            {!journal.length && <span>本帧前暂无关联记录</span>}
          </div>
        )}
        {!current && (
          <div className="stn-empty" aria-live="polite">
            等待接入实验
          </div>
        )}
      </div>
      {current ? (
        <div className="stn-info" data-tone={tone(current)}>
          <strong title={describe(current)}>
            #{current.experimentId} · 第 {current.round} 轮
          </strong>
          <span className="stn-name" title={current.name}>
            {current.name}
          </span>
          <b aria-live="polite">{status}</b>
          <span title={observation(current)}>{observation(current)}</span>
          {delta && <span className="stn-change">偏差 {delta}</span>}
          {action && (
            <ol className="stn-process" aria-label="企业接续状态">
              {dispatchSteps.map((text, i) => (
                <li
                  key={text}
                  aria-current={i === action.step ? 'step' : undefined}
                  data-prior={i < action.step}
                >
                  {text}
                </li>
              ))}
            </ol>
          )}
          {canReview(current) && (
            <button
              type="button"
              className="stn-open-review"
              onClick={() => activate(current)}
              aria-label={'打开实验 ' + current.experimentId + ' 审核'}
            >
              <ShieldCheck size={13} />
              审核
            </button>
          )}
          {target && (
            <button
              type="button"
              className="stn-goto"
              onClick={() => pick(target)}
              aria-label={'查看已接续实验 ' + target.experimentId}
            >
              <GitBranch size={13} />
              下轮 #{target.experimentId}
            </button>
          )}
          {!dispatch && !source && (
            <small className="stn-hint">
              <Move3d size={13} /> 拖动旋转
            </small>
          )}
          {lineage.length > 1 && (
            <button
              type="button"
              className="stn-lineage"
              data-verified={!!source}
              onClick={() => pick(lineage[lineage.length - 2])}
              title="在当前快照中聚焦上一轮"
            >
              <GitFork size={13} />
              上轮 #{lineage[lineage.length - 2].experimentId}
            </button>
          )}
        </div>
      ) : null}
      {frame ? (
        <div className="stn-timeline">
          <div className="stn-headline">
            <b>
              {history ? <Clock3 size={13} /> : <Radio size={14} />}
              {history ? '历史回看' : '最新记录'}
            </b>
            <strong aria-live="polite" title={eventText(frame)}>
              {eventText(frame)}
            </strong>
            <time title={new Date(frame.at).toLocaleString('zh-CN')}>{timestamp(frame.at)}</time>
          </div>
          <div className="stn-transport">
            <button
              type="button"
              className="stn-button"
              aria-label={playing ? '暂停值班回放' : '回放值班记录'}
              title={playing ? '暂停回放' : '按记录顺序回放'}
              disabled={track.length < 2}
              onClick={() => {
                if (!playing && last) show(track[0]);
                setPlaying(!playing);
              }}
            >
              {playing ? <Pause size={15} /> : <Play size={15} />}
            </button>
            {current && (
              <button
                type="button"
                className="stn-follow"
                disabled={frames.length < 2}
                aria-label="只看关联轮次"
                aria-pressed={!!activeChain}
                title="仅回放当前实验及关联轮次"
                onClick={follow}
              >
                <GitFork size={14} />
                <span>关联轮次</span>
              </button>
            )}
            <button
              type="button"
              className="stn-button"
              disabled={cursor <= 0}
              aria-label="上一条值班记录"
              onClick={() => seek(cursor - 1)}
            >
              <ChevronLeft size={14} />
            </button>
            <div className="stn-track">
              <div>
                <i style={{ width: (last ? 100 : (cursor * 100) / (track.length - 1)) + '%' }} />
                {track.map((i, k) => {
                  const item = related(frames[i]);
                  return (
                    <em
                      key={frames[i].id}
                      data-tone={item ? tone(item) : 'muted'}
                      data-head={k === cursor}
                      data-dispatch={item?.dispatch}
                      data-autonomy={
                        item?.autonomy?.currentId === item?.id ? item?.autonomy?.state : undefined
                      }
                      style={{ left: (track.length === 1 ? 100 : (100 * k) / (track.length - 1)) + '%' }}
                    />
                  );
                })}
              </div>
              <input
                type="range"
                min={0}
                max={Math.max(1, track.length - 1)}
                disabled={track.length < 2}
                value={track.length === 1 ? 1 : cursor}
                aria-label="值班记录时间轴"
                aria-valuetext={eventText(frame)}
                onChange={(ev) => seek(Number(ev.target.value))}
              />
            </div>
            <button
              type="button"
              className="stn-button"
              disabled={last}
              aria-label="下一条值班记录"
              onClick={() => seek(cursor + 1)}
            >
              <ChevronRight size={14} />
            </button>
            <small>
              {cursor + 1} / {track.length}
            </small>
            <button
              type="button"
              className="stn-now"
              disabled={!history && !activeChain}
              onClick={() => {
                setPlaying(false);
                setChain(undefined);
                setDetail(false);
                show(frames.length - 1);
              }}
              aria-label="返回最新记录"
            >
              最新
            </button>
          </div>
        </div>
      ) : (
        <div className="stn-no-records">
          <Scan size={17} />
          <span>暂无服务端值班记录。接入后可在此回看实验进度、裁决和新一轮任务。</span>
        </div>
      )}
    </section>
  );
}
