import { type CSSProperties, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Focus,
  Move3d,
  Network as NetworkIcon,
  Pause,
  Play,
  RotateCcw,
} from 'lucide-react';
import { poolSkills } from './pool-types';
import type { EvolutionFrame, EvolutionNode, EvolutionLink } from './evolution-types';
import {
  directed,
  teamScore,
  memberTone,
  previousLink,
  frameNames,
  kinds,
  linksFor,
  names,
  network,
  overview,
  pitch,
  pointOn,
  relations,
  skills,
  type Filter,
  type Pair,
  type Arc,
  type Camera,
  type Network,
} from './spatial-evolution';
import { openNetwork } from './spatial-evolution-scene';
import './spatial-evolution.css';

type Props = {
  frames: EvolutionFrame[];
  selected?: string;
  onSelect: (id?: string) => void;
  index: number;
  onIndex: (i: number) => void;
};
const date = (at: number) =>
  new Date(at).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
const tell = (n: EvolutionNode) =>
  [
    n.slot,
    n.model,
    n.role,
    n.active ? '本次参与' : '本次未参与',
    n.runs + ' 次研究',
    n.attempts ? '动态测评答对 ' + n.correct + '/' + n.attempts : '',
    n.scores ? '外环调度分 · ' + skills.map((k) => poolSkills[k] + ' ' + n.scores![k]).join(' · ') : '待评测',
  ]
    .filter(Boolean)
    .join(' · ');
const path = ({ points: [a, b, c, d] }: Arc) => `M${a.x} ${a.y} C${b.x} ${b.y} ${c.x} ${c.y} ${d.x} ${d.y}`;

function Arrow({ arc }: { arc: Arc }) {
  const a = pointOn(arc.points, 0.63),
    b = pointOn(arc.points, 0.64);
  const angle = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
  return (
    <path
      className="en-arrow"
      d="M-6 -4 L2 0 L-6 4Z"
      transform={'translate(' + a.x + ' ' + a.y + ') rotate(' + angle + ')'}
    />
  );
}
function useGraph(target: Network, token: string) {
  const [animated, setAnimated] = useState<Network>();
  const current = useRef(target);
  const last = useRef('');

  useLayoutEffect(() => {
    const from = current.current;
    const changed = last.current !== token;
    last.current = token;
    if (
      !changed ||
      from.width !== target.width ||
      from.height !== target.height ||
      !from.width ||
      matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      current.current = target;
      setAnimated(undefined);
      return;
    }

    const start = performance.now();
    let id = 0;
    function step(t: number) {
      const m = Math.min(1, Math.max(0, (t - start) / 520));
      if (m >= 1) {
        current.current = target;
        setAnimated(undefined);
        return;
      }
      const f = m * m * (3 - 2 * m);
      const nodes = target.nodes.map((v) => {
        const old = from.nodes.find((a) => a.id === v.id);
        return old
          ? { ...v, x: old.x + (v.x - old.x) * f, y: old.y + (v.y - old.y) * f, z: old.z + (v.z - old.z) * f }
          : v;
      });
      const room = Math.min(...nodes.map((v) => Math.hypot(v.x - target.cx, v.y - target.cy) - v.r - 14));
      const core = Math.max(0, Math.min(room, from.core + (target.core - from.core) * f));
      current.current = { ...target, nodes, core };
      setAnimated(current.current);
      id = requestAnimationFrame(step);
    }
    step(start);
    return () => cancelAnimationFrame(id);
  }, [target, token]);
  return animated ?? target;
}

export function EvolutionSpace({ frames, selected, onSelect, index, onIndex }: Props) {
  const position = Math.min(frames.length - 1, Math.max(0, index));
  const current = frames[position];
  const nodes = current?.nodes;
  const focus = nodes?.find((n) => n.id === selected);
  const [flat, setFlat] = useState(false);
  const [light, setLight] = useState(() => document.documentElement.dataset.theme !== 'dark');
  const [filter, setFilter] = useState<Filter>('all');
  const [picked, setPicked] = useState('');
  const [playing, setPlaying] = useState(false);
  const [statsOpen, setStatsOpen] = useState(false);
  const [camera, setCamera] = useState<Camera>(overview);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const surface = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<ReturnType<typeof openNetwork>>();
  const touch = useRef<{ x: number; y: number; id: number; base: Camera; drag: boolean }>();
  const map = useMemo(
    () => network(size.width, size.height, nodes ?? [], focus?.id, camera),
    [nodes, size, focus?.id, camera],
  );
  const graph = useGraph(map, (focus?.id ?? '') + '|' + (nodes?.map((n) => n.id).join('|') ?? ''));
  const { pairs, totals } = useMemo(
    () =>
      current
        ? relations(current, frames[position - 1], filter)
        : { pairs: [], totals: { challenge: 0, verify: 0, agree: 0, dissent: 0 } },
    [current, frames, position, filter],
  );
  const pair = pairs.find((p) => p.key === picked);
  const arcs = useMemo(
    () => linksFor(graph, pairs, focus?.id, pair?.key),
    [graph, pairs, focus?.id, pair?.key],
  );
  const label = (id: string) => nodes?.find((n) => n.id === id)?.slot ?? '';
  const delta = (l: EvolutionLink) => {
    const diff = l.count - (previousLink(l, frames[position - 1])?.count ?? 0);
    return !position || !diff ? '' : '（' + (diff > 0 ? '+' : '') + diff + '）';
  };
  const title = (p: Pair) =>
    p.links
      .map(
        (l) =>
          label(l.from) +
          (directed(l.kind) ? ' → ' : ' ↔ ') +
          label(l.to) +
          ' ' +
          names[l.kind] +
          ' ' +
          l.count +
          ' 次' +
          delta(l),
      )
      .join(' · ');
  const select = (id?: string) => {
    setPicked('');
    onSelect(id);
  };
  const seek = (i: number) => {
    setPlaying(false);
    onIndex(i);
  };
  const reset = () => {
    setStatsOpen(false);
    setCamera(overview);
    setFilter('all');
    select();
  };
  const token = current?.id ?? '';
  useLayoutEffect(() => {
    const host = surface.current;
    if (!host) return;
    const measure = () =>
      setSize((state) =>
        state.width === host.clientWidth && state.height === host.clientHeight
          ? state
          : { width: host.clientWidth, height: host.clientHeight },
      );
    const resize = new ResizeObserver(measure);
    measure();
    resize.observe(host);
    const theme = new MutationObserver(() => setLight(document.documentElement.dataset.theme !== 'dark'));
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => {
      resize.disconnect();
      theme.disconnect();
    };
  }, [!!current]);
  useLayoutEffect(() => {
    if (flat || !canvas.current) return;
    try {
      stage.current = openNetwork(canvas.current, () => setFlat(true));
    } catch {
      setFlat(true);
    }
    return () => {
      stage.current?.dispose();
      stage.current = undefined;
    };
  }, [flat, !!current]);
  useLayoutEffect(() => {
    if (graph.width && graph.height)
      stage.current?.update({ graph, arcs, token, selected: focus?.id, current: pair?.key, light });
  }, [graph, arcs, token, focus?.id, light, pair?.key, flat]);
  const latest = useRef(onIndex);
  useLayoutEffect(() => {
    latest.current = onIndex;
  }, [onIndex]);
  useEffect(() => {
    if (!playing) return;
    if (position >= frames.length - 1) {
      setPlaying(false);
      return;
    }
    const timer = setTimeout(() => latest.current(position + 1), 1750);
    return () => clearTimeout(timer);
  }, [playing, position, frames.length]);
  useEffect(() => {
    if (!pair) setPicked('');
  }, [pair]);
  useEffect(() => setPicked(''), [selected]);
  useEffect(() => setStatsOpen(false), [selected, filter]);
  useEffect(() => {
    if (picked) setStatsOpen(false);
  }, [picked]);
  if (!current) return null;
  const currentA = nodes.find((n) => n.id === pair?.a),
    currentB = nodes.find((n) => n.id === pair?.b);
  const atEnd = position === frames.length - 1;
  const prior = teamScore(frames[position - 1]?.nodes ?? []);
  const team = graph.team;
  const growth =
    team && prior && prior.group === team.group ? Math.round((team.mean - prior.mean) * 10) / 10 : undefined;
  const teamHint = team
    ? '六项调度分平均值 · 本帧 ' +
      team.count +
      ' 位已评测成员。' +
      skills.map((key, i) => poolSkills[key] + ' ' + team.scores[i].toFixed(1)).join(' · ')
    : '暂无已评测成员';
  const showTeam = graph.core > 0 && statsOpen && !pair;
  const heading = frameNames[current.kind] + ' · ' + current.label;
  const captions = nodes.length === 2 && arcs.length <= 4 ? arcs.map((a) => pointOn(a.points, 0.5)) : [];
  const separated =
    captions.length > 0 &&
    captions.every((p, i) =>
      captions.slice(i + 1).every((q) => Math.abs(q.x - p.x) > 68 || Math.abs(q.y - p.y) > 25),
    );
  return (
    <section
      className="evolution-space"
      aria-label="团队协作网络"
      data-renderer={flat ? 'flat' : 'spatial'}
      data-index={position}
      data-focused={focus?.slot}
      data-kind={current.kind}
      data-filter={filter}
    >
      <header className="en-controls">
        <div role="group" aria-label="筛选关系" className="en-filters">
          <button
            type="button"
            aria-pressed={filter === 'all'}
            onClick={() => {
              setPicked('');
              setFilter('all');
            }}
          >
            全部
          </button>
          {kinds.map((k) => (
            <button
              type="button"
              key={k}
              data-link={k}
              aria-pressed={filter === k}
              title={names[k] + ' · 累计 ' + totals[k] + ' 次'}
              onClick={() => {
                setPicked('');
                setFilter(filter === k ? 'all' : k);
              }}
            >
              <i />
              {names[k]}
              <small>{totals[k]}</small>
            </button>
          ))}
        </div>
        <div className="en-mean" title={teamHint}>
          <span>调度均值</span>
          <strong>{team ? team.mean.toFixed(1) : '待评测'}</strong>
          {growth !== undefined && growth !== 0 && (
            <b data-loss={growth < 0}>
              {growth > 0 ? '+' : ''}
              {growth}
            </b>
          )}
        </div>
        <button
          type="button"
          className="en-tool"
          aria-label="协作网络全景"
          title="清除聚焦并复位"
          onClick={reset}
        >
          <Focus size={15} />
        </button>
        {flat && (
          <button type="button" className="en-tool" aria-label="重试三维" onClick={() => setFlat(false)}>
            <RotateCcw size={14} />
          </button>
        )}
      </header>
      <div
        ref={surface}
        className="en-scene"
        tabIndex={0}
        role="group"
        aria-label="拖动或使用方向键旋转网络，点选成员聚焦，点选光路查看关系"
        onKeyDown={(ev) => {
          if (ev.target !== ev.currentTarget || ev.metaKey || ev.ctrlKey || ev.altKey) return;
          if (ev.key === 'Home') reset();
          else if (['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(ev.key))
            setCamera((c) => ({
              yaw: c.yaw + (ev.key === 'ArrowLeft' ? -0.17 : ev.key === 'ArrowRight' ? 0.17 : 0),
              tilt: pitch(c.tilt + (ev.key === 'ArrowDown' ? 0.14 : ev.key === 'ArrowUp' ? -0.14 : 0)),
            }));
          else return;
          ev.preventDefault();
        }}
        onPointerDown={(ev) => {
          if (ev.button !== 0 || touch.current) return;
          touch.current = { x: ev.clientX, y: ev.clientY, id: ev.pointerId, base: camera, drag: false };
        }}
        onPointerMove={(ev) => {
          const c = touch.current;
          if (!c || ev.pointerId !== c.id || !ev.buttons) return;
          const dx = ev.clientX - c.x,
            dy = ev.clientY - c.y;
          if (!c.drag && Math.hypot(dx, dy) < 5) return;
          if (!c.drag) {
            ev.currentTarget.setPointerCapture(c.id);
            c.drag = true;
          }
          setCamera({ yaw: c.base.yaw + dx * 0.009, tilt: pitch(c.base.tilt + dy * 0.01) });
        }}
        onPointerCancel={() => (touch.current = undefined)}
        onPointerUp={() => (touch.current = undefined)}
        onPointerLeave={() => {
          if (!touch.current?.drag) touch.current = undefined;
        }}
      >
        {!!size.width && (
          <>
            <svg className="en-wires" width={graph.width} height={graph.height} aria-hidden="true">
              <g className="en-guides">
                {[0.4, 0.72, 1, 1.09].map((q) => (
                  <ellipse key={q} cx={graph.cx} cy={graph.cy} rx={graph.rx * q} ry={graph.ry * q} />
                ))}
                {graph.nodes.map((v) => (
                  <line key={v.id} x1={graph.cx} y1={graph.cy} x2={v.x} y2={v.y} />
                ))}
              </g>
              {arcs.map((a) => (
                <g
                  key={a.pair.key + '-' + a.strand}
                  data-link={a.link.kind}
                  data-strong={a.strong}
                  data-muted={a.muted}
                >
                  <path className="en-light" d={path(a)} />
                  {directed(a.link.kind) && <Arrow arc={a} />}
                  <path
                    className="en-hit"
                    d={path(a)}
                    data-from={a.from.node.slot}
                    data-to={a.to.node.slot}
                    onClick={() => setPicked(pair?.key === a.pair.key ? '' : a.pair.key)}
                  >
                    <title>{title(a.pair)}</title>
                  </path>
                </g>
              ))}
            </svg>
            {graph.core > 0 && (
              <button
                type="button"
                className="en-core"
                data-profile={!!team}
                title={teamHint}
                aria-description={teamHint}
                aria-label="查看团队能力均值"
                aria-pressed={showTeam}
                onClick={() => {
                  setPicked('');
                  setStatsOpen(!showTeam);
                }}
                style={{ left: graph.cx, top: graph.cy, width: graph.core * 2, height: graph.core * 2 }}
              >
                {flat && team && (
                  <svg viewBox="-1 -1 2 2">
                    <polygon
                      points={team.scores
                        .map((score, i) =>
                          [
                            Math.sin((i * Math.PI) / 3) * score * 0.01,
                            -Math.cos((i * Math.PI) / 3) * score * 0.01,
                          ].join(','),
                        )
                        .join(' ')}
                    />
                  </svg>
                )}
                {!team && graph.core > 34 && <b>待评测</b>}
              </button>
            )}
            {graph.nodes.map(({ id, node: n, x, y, r }, slot) => {
              const chosen = focus?.id === id;
              const connected = !pair || pair.a === id || pair.b === id;
              const before = frames[position - 1]?.nodes.find((node) => node.id === id);
              const changed =
                (n.scores && skills.some((k) => n.scores![k] !== before?.scores?.[k])) ||
                n.attempts !== (before?.attempts ?? 0) ||
                n.runs !== (before?.runs ?? 0);
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={chosen}
                  className="en-member"
                  data-model={n.slot}
                  data-active={n.active}
                  data-measured={!!n.scores}
                  data-linked={connected}
                  aria-label={'聚焦 ' + n.slot + ' ' + n.model}
                  aria-description={tell(n)}
                  title={tell(n)}
                  style={
                    {
                      left: x,
                      top: y - r,
                      width: graph.chip,
                      height: graph.labelH + 2 * r,
                      '--tone': memberTone(n.slot, slot, light),
                    } as CSSProperties
                  }
                  onClick={() => select(chosen ? undefined : id)}
                >
                  <i className="en-sphere" style={{ width: r * 2, height: r * 2 }}>
                    {changed && <em key={token} />}
                  </i>
                  <span className="en-chip" style={{ height: graph.labelH }}>
                    <b>{n.slot}</b>
                    {graph.chip >= 88 && <span>{n.model}</span>}
                    {n.attempts > 0 && ((graph.chip >= 58 && graph.chip < 88) || graph.chip >= 120) ? (
                      <small>
                        {n.correct}/{n.attempts}
                      </small>
                    ) : null}
                  </span>
                </button>
              );
            })}
          </>
        )}
        {separated &&
          arcs.map((a, i) => {
            const mid = captions[i];
            return (
              <span
                key={a.strand}
                data-link={a.link.kind}
                className="en-kind"
                style={{ left: mid.x, top: mid.y }}
              >
                {names[a.link.kind]} {a.link.count}
              </span>
            );
          })}
        {!flat && <canvas ref={canvas} aria-hidden="true" />}
        {!nodes.length && <p>这条记录没有可显示的模型。</p>}
      </div>
      <div className="en-status">
        <label className="en-select" data-active={!!pair}>
          <NetworkIcon size={14} />
          <b>{pair ? label(pair.a) + ' · ' + label(pair.b) : '关系 ' + pairs.length}</b>
          <ChevronDown size={13} />
          <select
            aria-label="选择协作关系"
            value={pair ? pairs.indexOf(pair) : ''}
            onChange={(ev) => setPicked(pairs[ev.target.selectedIndex - 1]?.key ?? '')}
          >
            <option value="">{pair ? '退出关系详情' : pairs.length ? '选择模型关系' : '本帧无此关系'}</option>
            {pairs.map((p, i) => (
              <option key={p.key} value={i}>
                {title(p)}
              </option>
            ))}
          </select>
        </label>
        {showTeam ? (
          <div className="en-detail en-breakdown" aria-live="polite">
            {team ? (
              <>
                <strong>调度均值 · {team.count} 人</strong>
                {skills.map((k, i) => (
                  <span key={k}>
                    {poolSkills[k]} {team.scores[i].toFixed(1)}
                  </span>
                ))}
              </>
            ) : (
              <span>本帧尚无已完成的能力评测。</span>
            )}
          </div>
        ) : pair && currentA && currentB ? (
          <div
            className="en-detail"
            data-pair={currentA.slot + '-' + currentB.slot}
            aria-live="polite"
            title={title(pair)}
          >
            {pair.links.map((l, i) => (
              <span key={i} data-link={l.kind}>
                {label(l.from)}
                {directed(l.kind) ? ' → ' : ' ↔ '}
                {label(l.to)} · {names[l.kind]} {l.count} 次{delta(l)}
              </span>
            ))}
          </div>
        ) : (
          <div
            className="en-detail"
            title={focus ? tell(focus) : '拖动旋转 · 点选成员聚焦 · 点选光路查看累计关系'}
          >
            {focus ? (
              <>
                <strong>
                  {focus.slot} · {focus.model}
                </strong>
                <span>
                  {focus.active ? '本次参与' : '本次未参与'} · 研究 {focus.runs} 次
                </span>
                {focus.attempts > 0 && (
                  <span>
                    动态测评 {focus.correct}/{focus.attempts}
                  </span>
                )}
              </>
            ) : (
              <>
                <strong>
                  本次参与 {nodes.filter((n) => n.active).length}/{nodes.length}
                </strong>
                <span>{!pairs.length ? '暂无对应关系' : '点选光路查看累计关系'}</span>
              </>
            )}
          </div>
        )}
        {!pair && !showTeam && (
          <small className="en-help">
            <Move3d size={13} />
            拖动旋转
          </small>
        )}
      </div>
      <div className="en-history">
        <div className="en-title" aria-live="polite">
          <b>{frameNames[current.kind]}</b>
          <strong title={heading}>{current.label}</strong>
          <time>{date(current.at)}</time>
        </div>
        <div className="en-timeline">
          <button
            type="button"
            className="en-tool"
            disabled={frames.length < 2}
            aria-label={playing ? '暂停团队回放' : '回放团队演化'}
            onClick={() => {
              if (!playing && atEnd) onIndex(0);
              setPlaying(!playing);
            }}
          >
            {playing ? <Pause size={14} /> : <Play size={14} />}
          </button>
          <button
            type="button"
            className="en-tool"
            aria-label="上一条团队记录"
            disabled={position <= 0}
            onClick={() => seek(position - 1)}
          >
            <ChevronLeft size={15} />
          </button>
          <div className="en-range">
            <div>
              <i style={{ width: (atEnd ? 100 : (position * 100) / (frames.length - 1)) + '%' }} />
              {frames.map((frame, i) => (
                <em
                  key={frame.id}
                  data-kind={frame.kind}
                  data-now={i === position}
                  style={{ left: (frames.length === 1 ? 100 : (i * 100) / (frames.length - 1)) + '%' }}
                />
              ))}
            </div>
            <input
              type="range"
              min={0}
              max={Math.max(1, frames.length - 1)}
              value={frames.length === 1 ? 1 : position}
              disabled={frames.length < 2}
              aria-label="团队演化时间轴"
              aria-valuetext={heading}
              onChange={(ev) => seek(Number(ev.target.value))}
            />
          </div>
          <button
            type="button"
            className="en-tool"
            aria-label="下一条团队记录"
            disabled={atEnd}
            onClick={() => seek(position + 1)}
          >
            <ChevronRight size={15} />
          </button>
          <button
            type="button"
            className="en-latest"
            aria-label="回到最新团队记录"
            title="回到最新记录"
            onClick={() => seek(frames.length - 1)}
          >
            {position + 1} / {frames.length}
          </button>
        </div>
      </div>
    </section>
  );
}
