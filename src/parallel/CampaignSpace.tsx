import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Focus,
  GitFork,
  History,
  Move3d,
  Pause,
  Play,
  Radio,
  RotateCcw,
  Scan,
  Users,
  Wallet,
} from 'lucide-react';
import { MoleculeView } from '../components/MoleculeView';
import { useConformer } from '../spatial/preview';
import { directions } from './loop-types';
import { metrics, timestamp } from './spatial-station';
import type { Campaign, CampaignBranch as Branch, CampaignFrame, CampaignSpaceProps } from './campaign-types';
import { campaignScene } from './campaign-scene';
import {
  amount,
  clamp,
  displayBranch,
  experimentId,
  focusBranch,
  home,
  labelDirection,
  owner,
  readout,
  stageName,
  tone,
  snapshotAt,
  treeLayout,
  viewOf,
  type Angle,
  type Lens,
} from './campaign-scene-layout';
import './campaign-space.css';

const modes = [
  ['tree', '分支树', GitFork],
  ['people', '分工', Users],
  ['budget', '预算流', Wallet],
] as const;
function BranchLabel({
  frame: f,
  b,
  unit,
  mode,
  short,
}: {
  frame: CampaignFrame;
  b: Branch;
  unit: Campaign['unit'];
  mode: Lens;
  short: boolean;
}) {
  const person = owner(f, b),
    exp = experimentId(b),
    actual = readout(b, unit);
  const headline =
    mode === 'people'
      ? person?.role || '成员待定'
      : mode === 'budget'
        ? amount(b.allocationCents)
        : labelDirection(b);
  const second =
    mode === 'people'
      ? [b.member, person?.model].filter(Boolean).join(' · ')
      : mode === 'budget'
        ? exp
          ? '已关联'
          : '候选'
        : (actual ?? (exp ? '#' + exp : ''));
  const brief =
    mode === 'tree' ? (actual ?? stageName(b)) : mode === 'people' ? b.member || '待分工' : headline;
  return (
    <span className="cg-label">
      <span>
        <b>{b.id}</b>
        <strong>{short ? brief : headline}</strong>
      </span>
      {!short && (
        <small>
          {stageName(b)}
          {second && mode !== 'budget' ? ' · ' + second : ''}
        </small>
      )}
    </span>
  );
}
function Card({
  branch: b,
  frame: f,
  unit,
}: {
  branch: Branch;
  frame: CampaignFrame;
  unit: Campaign['unit'];
}) {
  const person = owner(f, b),
    value = readout(b, unit);
  return (
    <section className="cg-card" data-tone={tone(b)} aria-label="聚焦分支摘要">
      <b>
        {b.id} · {directions[b.direction]}
      </b>
      <span>
        {[stageName(b), experimentId(b) ? '#' + b.experimentId : '', value].filter(Boolean).join(' · ')}
      </span>
      <small>
        {b.steps} 步 · 精确匹配 {b.exact} 步 · 额度 {amount(b.allocationCents)}
      </small>
      <small>{[b.member, person?.role, person?.model].filter(Boolean).join(' · ') || '等待分工'}</small>
    </section>
  );
}

export function CampaignSpace({ campaign: p, index, selected, onIndex, onSelect }: CampaignSpaceProps) {
  const cursor = clamp(index, 0, p.frames.length - 1),
    frame = useMemo(() => snapshotAt(p, cursor), [p, cursor]);
  const current = focusBranch(frame, selected);
  const roster = current ? (frame.rosters?.get(current.round) ?? frame.team) : frame.team;
  const [mode, projection] = useState<Lens>('tree');
  const [round, setRound] = useState<number>();
  const [playing, play] = useState(false);
  const [drilling, drill] = useState(false),
    [zoom, magnify] = useState(0);
  const [flat, flatten] = useState(false);
  const [angle, rotate] = useState(home);
  const [day, setDay] = useState(() => document.documentElement.dataset.theme !== 'dark');
  const [size, resize] = useState({ w: 0, h: 0 });
  const stage = useRef<ReturnType<typeof campaignScene>>(),
    host = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null);
  const finger = useRef<{ id: number; x: number; y: number; angle: Angle; drag: boolean }>();
  const advancing = useRef(onIndex);
  const { model, error } = useConformer(p.target.smiles);
  const historical = cursor !== p.frames.length - 1 || playing;
  const focused = !!current && drilling;
  const view = useMemo(() => viewOf(frame, current, round), [frame, current, round]);
  const layout = useMemo(
    () => treeLayout(size.w, size.h, view, current, angle, zoom),
    [view, size, current, angle, zoom],
  );
  const unit = p.unit === '%' ? '%' : ' ' + p.unit;
  const goal = metrics[p.metric] + ' ' + (p.goal.operator === 'gte' ? '≥' : '≤') + p.goal.value + unit;
  const actual = current ? readout(current, p.unit) : undefined;

  const budget = frame.budgetCents ?? p.budgetCents;
  const meter = Math.max(1, budget);
  const leader = frame.branches.find((b) => b.stage === 'winner');
  const balance = budget - frame.committedCents - frame.reservedCents;
  useLayoutEffect(() => {
    advancing.current = onIndex;
  });
  useEffect(() => {
    play(false);
    drill(false);
    setRound(undefined);
    rotate(home);
  }, [p.id]);
  useEffect(() => {
    if (!playing) return;
    if (cursor === p.frames.length - 1) {
      play(false);
      return;
    }
    const next = window.setTimeout(() => advancing.current(cursor + 1), 1580);
    return () => clearTimeout(next);
  }, [playing, cursor, p.frames.length]);
  useLayoutEffect(() => {
    const root = host.current!;
    const measure = () =>
      resize((s) =>
        s.w === root.clientWidth && s.h === root.clientHeight
          ? s
          : { w: root.clientWidth, h: root.clientHeight },
      );
    const ob = new ResizeObserver(measure);
    ob.observe(root);
    measure();
    const theme = new MutationObserver(() => setDay(document.documentElement.dataset.theme !== 'dark'));
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => {
      theme.disconnect();
      ob.disconnect();
    };
  }, []);
  useLayoutEffect(() => {
    if (flat) return;
    try {
      stage.current = campaignScene(canvas.current!, () => flatten(true));
    } catch {
      flatten(true);
    }
    return () => {
      stage.current?.dispose();
      stage.current = undefined;
    };
  }, [flat]);
  useLayoutEffect(() => {
    if (!layout.width || !layout.height) return;
    stage.current?.update({
      project: p,
      frame,
      layout,
      angle,
      hot: current?.id,
      model,
      mode,
      day,
      historical,
    });
  }, [p, frame, layout, angle, current?.id, model, mode, day, historical, flat]);
  useLayoutEffect(() => {
    const to = focused ? 1 : 0;
    if (to === zoom) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      magnify(to);
      return;
    }
    const start = performance.now();
    let raf = 0;
    function step(t: number) {
      const u = clamp((t - start) / 510);
      magnify(zoom + (to - zoom) * u * u * (3 - 2 * u));
      if (u < 1) raf = requestAnimationFrame(step);
    }
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [focused]);
  function select(b: Branch) {
    play(false);
    onSelect(b.id);
  }
  function seek(i: number) {
    play(false);
    setRound(undefined);
    drill(false);
    onIndex(i);
  }
  function chooseRound(r: number) {
    const choice = frame.branches.filter((b) => b.round === r);
    const b =
      choice.find((b) => b.stage === 'winner') ?? choice.find((b) => b.stage !== 'retired') ?? choice[0];
    if (!b) return;
    setRound(r);
    drill(false);
    select(b);
  }
  function inspect() {
    play(false);
    if (current) drill(!focused);
  }
  const goLatest = () => seek(p.frames.length - 1);
  const style = {
    '--cg-fx': layout.center.x + 'px',
    '--cg-fy': layout.center.y + 'px',
    '--cg-r': layout.radius + 'px',
    '--cg-card': layout.cardTop + 'px',
  } as CSSProperties;
  return (
    <section
      className="campaign-space"
      aria-label="三维研究树"
      data-index={cursor}
      data-state={frame.state}
      data-focus={focused}
      data-selected={current?.id}
      data-lens={mode}
      data-replay={historical}
      data-renderer={flat ? 'flat' : 'spatial'}
      data-structure={model ? 'ready' : error ? 'unavailable' : 'preparing'}
    >
      <header className="cg-controls">
        <nav aria-label="研究树视图">
          {modes.map(([key, name, Icon]) => (
            <button key={key} type="button" aria-pressed={mode === key} onClick={() => projection(key)}>
              <Icon size={14} />
              {name}
            </button>
          ))}
        </nav>
        <div className="cg-goal">
          <span>{goal}</span>
          {actual && (
            <strong>
              {current?.id} · {actual}
            </strong>
          )}
        </div>
        <button
          type="button"
          className="cg-square"
          title="复位镜头"
          aria-label="复位研究树镜头"
          onClick={() => rotate(home)}
        >
          <RotateCcw size={14} />
        </button>
        {flat && (
          <button
            type="button"
            className="cg-square"
            title="重试三维"
            aria-label="重试三维研究树"
            onClick={() => flatten(false)}
          >
            <Scan size={14} />
          </button>
        )}
        <button
          className="cg-dive"
          type="button"
          disabled={!current}
          aria-label={focused ? '返回研究树' : '聚焦当前分支'}
          onClick={inspect}
        >
          {focused ? <ArrowLeft size={14} /> : <Focus size={14} />}
          <span>{focused ? '全景' : '聚焦'}</span>
        </button>
      </header>
      <div
        ref={host}
        style={style}
        className="cg-volume"
        tabIndex={0}
        role="group"
        aria-label="拖动或用方向键旋转研究树，双击分支可聚焦"
        onPointerDown={(ev) => {
          if (ev.button === 0)
            finger.current = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, angle, drag: false };
        }}
        onPointerMove={(ev) => {
          const pin = finger.current;
          if (!pin || ev.pointerId !== pin.id || !ev.buttons) return;
          const dx = ev.clientX - pin.x,
            dy = ev.clientY - pin.y;
          if (!pin.drag && Math.hypot(dx, dy) < 5) return;
          if (!pin.drag) {
            ev.currentTarget.setPointerCapture(pin.id);
            pin.drag = true;
          }
          rotate({ yaw: pin.angle.yaw + dx * 0.01, pitch: clamp(pin.angle.pitch + dy * 0.009, -0.83, 0.82) });
        }}
        onPointerCancel={() => (finger.current = undefined)}
        onPointerUp={() => (finger.current = undefined)}
        onKeyDown={(ev) => {
          if (ev.key === 'Escape' && focused) {
            drill(false);
            return;
          }
          if (ev.target !== ev.currentTarget) return;
          if (ev.key === 'Home') rotate(home);
          else if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(ev.key)) {
            rotate((a) => ({
              yaw: a.yaw + (ev.key === 'ArrowLeft' ? -0.26 : ev.key === 'ArrowRight' ? 0.26 : 0),
              pitch: clamp(
                a.pitch + (ev.key === 'ArrowUp' ? -0.17 : ev.key === 'ArrowDown' ? 0.17 : 0),
                -0.83,
                0.82,
              ),
            }));
          } else return;
          ev.preventDefault();
        }}
      >
        <div className="cg-grid" />
        {flat ? (
          <div className="cg-planar">
            <svg width={size.w} height={size.h} aria-hidden="true">
              {layout.veins.map((v, i) => (
                <path key={v.id} d={v.line} data-tone={tone(layout.tips[i].branch)} />
              ))}
            </svg>
            <div className="cg-formula">
              <MoleculeView
                smiles={p.target.smiles}
                width={layout.radius * 1.75}
                height={layout.radius * 1.64}
              />
            </div>
          </div>
        ) : (
          <canvas ref={canvas} aria-hidden="true" />
        )}
        <div className="cg-specimen" data-winner={!!leader}>
          {leader && <CircleCheck size={13} />}
          <b>{p.target.name}</b>
          {!leader && (
            <span>
              {!model && !flat
                ? error
                  ? '构象暂缺'
                  : '构象计算中'
                : frame.branches.length
                  ? '研究目标'
                  : '待生成候选'}
            </span>
          )}
          {leader && <span>{leader.id} 达标</span>}
        </div>
        {layout.tips.map((t) => {
          const b = t.branch;
          const hot = b.id === current?.id;
          const title = displayBranch(frame, b, p.unit);
          const pad = t.r * 1.1;
          const left = focused ? t.x - pad : Math.min(t.box.x, t.x - pad),
            top = t.y - pad;
          const width = focused ? pad * 2 : Math.max(t.box.x + t.box.w, t.x + pad) - left;
          const height = Math.max(t.y + pad, focused ? 0 : t.box.y + t.box.h) - top;
          return (
            <button
              type="button"
              key={b.id}
              className="cg-node"
              data-branch={b.id}
              data-tone={tone(b)}
              data-stage={b.stage}
              data-record={experimentId(b)}
              data-source={layout.veins.find((v) => v.id === b.id)?.source}
              aria-pressed={hot}
              aria-label={'选中分支 ' + b.id}
              aria-description={title}
              title={title}
              style={
                {
                  left,
                  top,
                  width,
                  height,
                  '--cg-tx': t.x - left + 'px',
                  '--cg-ty': t.y - top + 'px',
                  '--cg-radius': t.r + 'px',
                  '--cg-caption': t.box.y - top + 'px',
                  '--cg-left': t.box.x - left + 'px',
                  '--cg-width': t.box.w + 'px',
                  '--cg-height': t.box.h + 'px',
                } as CSSProperties
              }
              onClick={() => select(b)}
              onDoubleClick={() => {
                select(b);
                drill(true);
              }}
            >
              <span className="cg-orb" aria-hidden="true">
                {flat && <GitFork size={Math.max(11, t.r)} />}
              </span>
              {!focused && !layout.focus && (
                <BranchLabel frame={frame} b={b} unit={p.unit} mode={mode} short={t.box.h === 23} />
              )}
            </button>
          );
        })}
        {focused && current && <Card branch={current} frame={frame} unit={p.unit} />}
      </div>
      <div className="cg-metrics" aria-label="研究树数据">
        {mode === 'budget' ? (
          <>
            <span>
              已用 <b>{amount(frame.committedCents)}</b>
            </span>
            <span className="cg-reserve">
              预留 <b>{amount(frame.reservedCents)}</b>
            </span>
            <span className="cg-capacity">
              <i style={{ width: 100 * clamp(frame.committedCents / meter) + '%' }} />
              <em style={{ width: 100 * clamp(frame.reservedCents / meter) + '%' }} />
            </span>
            <span>
              剩余 <b>{amount(balance)}</b>
            </span>
          </>
        ) : mode === 'people' ? (
          <>
            {roster.length
              ? roster.map((m) => (
                  <span
                    key={m.id}
                    data-owner={m.id === current?.member}
                    title={[m.id, m.model, m.role, m.opinion].filter(Boolean).join(' · ')}
                  >
                    <b>{m.id}</b> {m.role}
                  </span>
                ))
              : '等待模型组队'}
          </>
        ) : (
          <>
            <span className="cg-goaltext">{goal}</span>
            <strong data-tone={current ? tone(current) : 'sky'}>
              {current?.id} {actual ?? (current ? stageName(current) : '')}
            </strong>
            {current && (
              <span className="cg-metadata">
                {current.member} · {current.steps} 步 · 额度 {amount(current.allocationCents)}
              </span>
            )}
            <small>
              <Move3d size={13} />
              拖动旋转 · 双击聚焦
            </small>
          </>
        )}
      </div>
      <div className="cg-foot">
        <nav className="cg-rounds" aria-label="按代定位">
          {view.rounds.map((r) => (
            <button
              type="button"
              key={r}
              aria-pressed={r === current?.round}
              aria-label={'定位第 ' + r + ' 代'}
              onClick={() => chooseRound(r)}
            >
              <span>第 </span>
              {r}
              <span> 代</span>
              <i>
                {frame.branches
                  .filter((b) => b.round === r)
                  .map((b) => (
                    <em key={b.id} data-tone={tone(b)} title={displayBranch(frame, b, p.unit)} />
                  ))}
              </i>
            </button>
          ))}
          {!view.rounds.length && <span>等待分支</span>}
          <small>
            {frame.branches.length} 条分支 · 第 {frame.round} / {frame.maxRounds ?? p.maxRounds} 代
          </small>
        </nav>
        <div className="cg-headline" role="status">
          <b>
            {historical ? <History size={13} /> : <Radio size={13} />}
            {historical ? '历史回放' : '实时记录'}
          </b>
          <span title={frame.title}>{frame.title}</span>
          <time>{timestamp(frame.at)}</time>
        </div>
        <div className="cg-timeline">
          <button
            type="button"
            disabled={p.frames.length < 2}
            className="cg-square"
            aria-label={playing ? '暂停研究回放' : '回放研究记录'}
            onClick={() => {
              if (!playing && cursor === p.frames.length - 1) {
                setRound(undefined);
                drill(false);
                onIndex(0);
              }
              play(!playing);
            }}
          >
            {playing ? <Pause size={14} /> : <Play size={14} />}
          </button>
          <button
            type="button"
            className="cg-square"
            aria-label="上一条研究记录"
            disabled={cursor <= 0}
            onClick={() => seek(cursor - 1)}
          >
            <ChevronLeft size={15} />
          </button>
          <div className="cg-track">
            <div>
              <i
                style={{
                  width:
                    (cursor === p.frames.length - 1 ? 100 : (cursor * 100) / (p.frames.length - 1)) + '%',
                }}
              />
              {p.frames.map((f, i) => (
                <em
                  key={f.id}
                  data-current={i === cursor}
                  data-state={f.state}
                  data-next={i > 0 && p.frames[i - 1]?.round !== f.round}
                  style={{ left: (p.frames.length === 1 ? 100 : (100 * i) / (p.frames.length - 1)) + '%' }}
                />
              ))}
            </div>
            <input
              type="range"
              min={0}
              max={Math.max(1, p.frames.length - 1)}
              value={p.frames.length === 1 ? 1 : cursor}
              disabled={p.frames.length < 2}
              aria-label="研究记录时间轴"
              aria-valuetext={frame.title}
              onChange={(ev) => seek(Number(ev.target.value))}
            />
          </div>
          <button
            type="button"
            className="cg-square"
            aria-label="下一条研究记录"
            disabled={cursor >= p.frames.length - 1}
            onClick={() => seek(cursor + 1)}
          >
            <ChevronRight size={15} />
          </button>
          <small>
            {cursor + 1} / {p.frames.length}
          </small>
          <button type="button" disabled={!historical} aria-label="返回实时" onClick={goLatest}>
            实时
          </button>
        </div>
      </div>
    </section>
  );
}
