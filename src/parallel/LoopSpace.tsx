import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Atom,
  Boxes,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FlaskConical,
  Focus,
  Gauge,
  Layers,
  Minus,
  Network,
  Plus,
  RotateCcw,
  Scan,
  Workflow,
} from 'lucide-react';
import type { LoopSpaceProps, LoopStage } from './loop-types';
import { MoleculeView } from '../components/MoleculeView';
import { useConformer } from '../spatial/preview';
import {
  type Callout,
  labels,
  pinPositions,
  activities,
  cameraTilt,
  cameraZoom,
  home,
  metrics,
  names,
  phases,
  pick,
  presented,
  projection,
  roles,
  stages,
  type Area,
  type Spot,
} from './spatial-loop';
import { openLoop } from './spatial-loop-scene';
import './spatial-loop.css';

const icons = { experiment: FlaskConical, evidence: Gauge, review: Network, proposal: Workflow };
type Mode = 'all' | 'stage' | 'target';
const number = (i: number) => String(i + 1).padStart(2, '0');

export function LoopSpace({
  data: source,
  stage,
  onStage,
  onStep,
  selectedStep,
}: LoopSpaceProps & { selectedStep?: string }) {
  const data = useMemo(() => presented(source), [source]);
  const [flat, setFlat] = useState(false);
  const [light, setLight] = useState(() => document.documentElement.dataset.theme !== 'dark');
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [mode, setMode] = useState<Mode>('all');
  const [split, setSplit] = useState(false);
  const [camera, setCamera] = useState(home);
  const [step, setStep] = useState<string | undefined>(selectedStep);
  const [annotations, setAnnotations] = useState<Callout[]>([]);
  const [hover, setHover] = useState<Area>();
  const canvas = useRef<HTMLCanvasElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const spots = useRef<Spot[]>([]);
  const pins = useRef<Partial<Record<Area, HTMLButtonElement | null>>>({});
  const scene = useRef<ReturnType<typeof openLoop>>();
  const drag = useRef<{ x: number; y: number; base: typeof home; id: number; moved: boolean }>();
  const { model, error, retry } = useConformer(data.smiles ?? '');
  const readout = useMemo(() => projection(data), [data]);
  const { current, found } = activities(data, selectedStep ?? step);
  const focused = mode === 'target' ? 'target' : mode === 'stage' ? stage : undefined;
  const busy = !data.experimentId ? '未绑定' : data.paused ? '已暂停' : phases[data.phase];
  const target = data.name || data.smiles || '待关联目标';
  const sample = !current?.code;
  const experiment = !data.experimentId
    ? ''
    : String(data.code || data.experimentId) + (data.batchId ? ' · ' + data.batchId : '');
  function reset() {
    setMode('all');
    setCamera(home);
    setSplit(false);
    setHover(undefined);
  }
  function choose(id: Area, fromScene = false) {
    if (id === 'target') {
      if (!model) return;
      setMode(mode === 'target' ? 'all' : 'target');
      setCamera(home);
      setSplit(false);
      return;
    }
    onStage(id);
    if (id !== 'experiment') setSplit(false);
    if (fromScene || stage === id) {
      setMode(focused === id ? 'all' : 'stage');
      setCamera(home);
    } else if (mode === 'target') setMode('all');
  }
  function chooseStep(id: string) {
    setStep(id);
    onStep?.(id);
  }
  function cycle(direction: number) {
    const op = data.steps[(found + direction + data.steps.length) % data.steps.length];
    if (op) chooseStep(op.id);
  }
  function zoom(k: number) {
    setCamera((c) => ({ ...c, zoom: cameraZoom(c.zoom * k) }));
  }
  useEffect(() => {
    reset();
    setStep(selectedStep);
  }, [data.experimentId, data.batchId]);
  useEffect(() => {
    if (selectedStep && selectedStep !== step && data.steps.some((s) => s.id === selectedStep)) {
      setMode('stage');
      setCamera(home);
    }
    setStep(selectedStep);
  }, [selectedStep]);
  useEffect(() => {
    if (stage !== 'experiment') setSplit(false);
    setMode((m) => (m === 'target' ? 'all' : m));
  }, [stage]);
  useLayoutEffect(() => {
    const host = surface.current!;
    const measure = () =>
      setSize((s) =>
        s.width === host.clientWidth && s.height === host.clientHeight
          ? s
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
  }, []);
  useLayoutEffect(() => {
    if (flat) return;
    try {
      let last = '',
        note = '';
      scene.current = openLoop(
        canvas.current!,
        () => setFlat(true),
        (positions, markers) => {
          const text = JSON.stringify(markers);
          if (note !== text) {
            note = text;
            setAnnotations(markers);
          }
          spots.current = positions;
          const key = positions.map((p) => Math.round(p.x * 2) + '/' + Math.round(p.foot * 2)).join(',');
          if (last === key) return;
          last = key;
          const host = surface.current;
          if (!host) return;
          const w = host.clientWidth,
            h = host.clientHeight;
          const visible = pinPositions(positions, w, h);
          for (const id of stages) {
            const pin = pins.current[id];
            if (!pin) continue;
            const pos = visible.find((v) => v.id === id);
            pin.hidden = !pos;
            if (pos)
              pin.style.transform = 'translate3d(' + pos.x + 'px,' + pos.y + 'px,0) translate(-50%,-50%)';
          }
        },
      );
    } catch {
      setFlat(true);
    }
    return () => {
      scene.current?.dispose();
      scene.current = undefined;
    };
  }, [flat]);
  useLayoutEffect(() => {
    scene.current?.update({
      data,
      readout,
      model,
      stage,
      step: current?.id,
      ...size,
      light,
      pose: { ...camera, focused, split: split && stage === 'experiment' },
    });
  }, [data, readout, model, size, stage, current?.id, light, camera, focused, split, flat]);
  const marks = focused ? labels(annotations, size.width, size.height) : [];
  const evidence = (
    <>
      <span className="ls-forecast">{readout.forecast}</span>
      <strong className="ls-reading">
        {readout.actual === undefined ? '待实测' : '实测 ' + readout.observed}
      </strong>
      {readout.diff && <b className="ls-delta">偏差 {readout.diff}</b>}
      {readout.goal && <span>{readout.goal}</span>}
    </>
  );
  return (
    <section
      className="loop-space"
      data-stage={stage}
      data-focus={focused}
      data-phase={data.phase}
      data-paused={data.paused}
      data-alert={readout.alert}
      data-renderer={flat ? 'flat' : 'spatial'}
      aria-label="科研闭环三维实验台"
    >
      <header className="ls-bar">
        <button
          type="button"
          className="ls-title"
          title={target + ' · ' + experiment}
          disabled={flat || !model}
          onClick={() => choose('target')}
          aria-label="聚焦目标分子"
        >
          <Atom size={17} />
          <strong>{target}</strong>
        </button>
        <small className="ls-id" title={experiment}>
          {experiment}
        </small>
        <span className="ls-live" data-bound={!!data.experimentId} data-live={readout.running}>
          {busy}
        </span>
        {flat ? (
          <button
            type="button"
            className="ls-tool"
            onClick={() => setFlat(false)}
            title="重试三维"
            aria-label="重试三维"
          >
            <RotateCcw size={15} />
          </button>
        ) : (
          <div className="ls-tools">
            <button type="button" aria-label="缩小实验台" onClick={() => zoom(0.86)} title="缩小">
              <Minus size={14} />
            </button>
            <button type="button" aria-label="放大实验台" onClick={() => zoom(1.16)} title="放大">
              <Plus size={14} />
            </button>
            <button
              type="button"
              aria-label="聚焦当前阶段"
              aria-pressed={mode === 'stage'}
              title="聚焦当前阶段"
              onClick={() => {
                setMode(mode === 'stage' ? 'all' : 'stage');
                setCamera(home);
              }}
            >
              <Scan size={14} />
            </button>
            <button type="button" aria-label="复位实验台视角" title="恢复全景" onClick={reset}>
              <Focus size={14} />
            </button>
          </div>
        )}
      </header>
      <div ref={surface} className="ls-scene">
        {flat ? (
          <div className="ls-flat">
            <div className="ls-map-target">
              {data.smiles ? (
                <MoleculeView
                  smiles={data.smiles}
                  width={Math.max(66, Math.min(184, size.width * 0.29))}
                  height={96}
                />
              ) : (
                <Atom size={37} />
              )}
              <span>二维示意</span>
            </div>
            {stages.map((s, i) => {
              const Icon = icons[s];
              return (
                <button
                  key={s}
                  type="button"
                  className="ls-map"
                  data-zone={s}
                  aria-pressed={stage === s}
                  onClick={() => onStage(s)}
                >
                  <Icon size={23} />
                  <b>
                    {number(i)} · {names[s]}
                  </b>
                  <span>{readout.status[s]}</span>
                </button>
              );
            })}
          </div>
        ) : (
          <>
            <canvas
              ref={canvas}
              tabIndex={0}
              role="group"
              aria-label="拖动实验台或按方向键旋转，点击区域聚焦，按 Home 复位"
              data-over={hover}
              onPointerDown={(ev) => {
                if (ev.button !== 0 || drag.current) return;
                ev.currentTarget.setPointerCapture(ev.pointerId);
                drag.current = { x: ev.clientX, y: ev.clientY, base: camera, id: ev.pointerId, moved: false };
              }}
              onPointerMove={(ev) => {
                const c = drag.current;
                if (!c) {
                  const r = ev.currentTarget.getBoundingClientRect();
                  setHover(pick(spots.current, ev.clientX - r.left, ev.clientY - r.top, focused));
                  return;
                }
                if (c.id !== ev.pointerId) return;
                const dx = ev.clientX - c.x,
                  dy = ev.clientY - c.y;
                if (!c.moved && Math.hypot(dx, dy) < 5) return;
                c.moved = true;
                setHover(undefined);
                setCamera({
                  ...c.base,
                  yaw: c.base.yaw - dx * 0.009,
                  tilt: cameraTilt(c.base.tilt + dy * 0.007),
                });
              }}
              onPointerLeave={() => setHover(undefined)}
              onPointerUp={(ev) => {
                if (drag.current?.id !== ev.pointerId || drag.current.moved) return;
                const r = ev.currentTarget.getBoundingClientRect();
                const id = pick(spots.current, ev.clientX - r.left, ev.clientY - r.top, focused);
                if (id) choose(id, true);
                else reset();
              }}
              onLostPointerCapture={() => (drag.current = undefined)}
              onKeyDown={(ev) => {
                if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
                switch (ev.key) {
                  case 'ArrowLeft':
                  case 'ArrowRight':
                  case 'ArrowDown':
                  case 'ArrowUp':
                    setCamera((c) => ({
                      ...c,
                      yaw: c.yaw + (ev.key === 'ArrowLeft' ? -0.22 : ev.key === 'ArrowRight' ? 0.22 : 0),
                      tilt: cameraTilt(
                        c.tilt + (ev.key === 'ArrowUp' ? 0.12 : ev.key === 'ArrowDown' ? -0.12 : 0),
                      ),
                    }));
                    break;
                  case 'Home':
                  case 'Escape':
                    reset();
                    break;
                  case '-':
                    zoom(0.86);
                    break;
                  case '=':
                  case '+':
                    zoom(1.16);
                    break;
                  default:
                    return;
                }
                ev.preventDefault();
              }}
            />
            {marks.length > 0 && (
              <div className="ls-markers" data-zone={focused} aria-hidden="true">
                <svg width={size.width} height={size.height}>
                  {marks.map((m, i) => (
                    <g key={i}>
                      <polyline
                        points={m.x + ',' + m.y + ' ' + m.knee + ',' + m.top + ' ' + m.end + ',' + m.top}
                      />
                      <circle cx={m.x} cy={m.y} r={3} />
                    </g>
                  ))}
                </svg>
                {marks.map((m, i) => (
                  <span style={{ top: m.top, left: m.left, width: m.card }} key={i}>
                    <b>{m.title}</b>
                    <small>{m.info}</small>
                  </span>
                ))}
              </div>
            )}
            {stages.map((s, i) => (
              <button
                type="button"
                className="ls-pin"
                data-zone={s}
                data-over={hover === s}
                key={s}
                aria-label={'聚焦' + names[s]}
                aria-pressed={stage === s}
                ref={(el) => {
                  pins.current[s] = el;
                }}
                onClick={() => choose(s, true)}
              >
                <b>{number(i)}</b>
                <span>{s === 'experiment' && sample ? '设备示意' : names[s]}</span>
              </button>
            ))}
            {!data.smiles && mode === 'all' && <small className="ls-unbound">未关联目标结构</small>}
            {data.smiles && error && (
              <button type="button" className="ls-retry" onClick={retry}>
                重试分子构象
              </button>
            )}
            {focused && (
              <button type="button" className="ls-back" onClick={reset}>
                <ChevronLeft size={14} /> 全景
              </button>
            )}
            {mode === 'target' && (
              <span className="ls-molecule">
                {model ? model.atoms.length + ' 个原子 · ' + model.bonds.length + ' 条键' : '等待分子构象'}
              </span>
            )}
          </>
        )}
      </div>
      <nav aria-label="闭环阶段" className="ls-stages">
        {stages.map((s, i) => {
          const Icon = icons[s];
          return (
            <button
              key={s}
              type="button"
              data-zone={s}
              data-reached={readout.reached[s]}
              data-current={!!data.experimentId && s === readout.current}
              aria-pressed={stage === s}
              aria-label={names[s]}
              title={names[s] + ' · ' + readout.status[s]}
              onClick={() => choose(s)}
            >
              <Icon size={17} />
              <span>
                <strong>
                  <small>{number(i)}</small>
                  {names[s]}
                </strong>
                <em>{readout.status[s]}</em>
              </span>
            </button>
          );
        })}
      </nav>
      <div className="ls-detail" data-zone={stage} aria-live="polite">
        {stage === 'experiment' ? (
          <>
            {data.steps.length > 1 && (
              <button type="button" className="ls-tool" aria-label="上一条实验状态" onClick={() => cycle(-1)}>
                <ChevronLeft size={15} />
              </button>
            )}
            <div className="ls-info">
              {current && data.steps.length > 1 ? (
                <label className="ls-choose-step">
                  <strong title={current.name}>{current.name || current.code || '实验记录'}</strong>
                  <ChevronDown size={12} />
                  <select
                    aria-label="切换实验状态"
                    value={current.id}
                    onChange={(ev) => chooseStep(ev.target.value)}
                  >
                    {data.steps.map((s, i) => (
                      <option key={s.id} value={s.id}>
                        {i + 1} · {s.name || s.code || '实验记录'} · {s.status}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <strong title={current?.name}>
                  {current ? current.name || current.code || '实验记录' : '设备示意 · 暂无步骤明细'}
                </strong>
              )}
              <span title={current?.status || data.status}>{current?.status || data.status}</span>
            </div>
            {data.steps.length > 1 && (
              <>
                <small>
                  {found + 1} / {data.steps.length}
                </small>
                <button
                  type="button"
                  className="ls-tool"
                  aria-label="下一条实验状态"
                  onClick={() => cycle(1)}
                >
                  <ChevronRight size={15} />
                </button>
              </>
            )}
            {!flat && (
              <button
                type="button"
                className="ls-split"
                aria-pressed={split}
                onClick={() => {
                  setCamera(home);
                  setMode('stage');
                  setSplit(!split);
                }}
              >
                <Boxes size={14} />
                {split ? '合拢' : '拆解'}示意
              </button>
            )}
          </>
        ) : stage === 'evidence' ? (
          <div className="ls-values">
            <b>{metrics[data.metric]}</b>
            {evidence}
          </div>
        ) : stage === 'review' ? (
          <div className="ls-info">
            <Network size={14} />
            {data.team.length ? (
              data.team.map((m) => (
                <strong
                  key={m.id}
                  data-state={m.state}
                  title={m.model + ' · ' + m.role + ' · ' + roles[m.state]}
                >
                  {m.role} · {roles[m.state]}
                </strong>
              ))
            ) : (
              <span>暂无复盘成员</span>
            )}
          </div>
        ) : (
          <div className="ls-info">
            <Layers size={14} />
            <strong title={data.draft?.title}>{data.draft?.title || '暂无下一轮草稿'}</strong>
            {data.direction && <span title={data.direction}>{data.direction}</span>}
          </div>
        )}
        <small className="ls-note">{sample ? '设备示意' : '仅作示意'} · 只读</small>
      </div>
    </section>
  );
}
