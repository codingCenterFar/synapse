import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent, RefObject } from 'react';
import {
  ArrowUpRight,
  ChevronRight,
  Focus,
  GitFork,
  LockKeyhole,
  Sparkles,
  Minus,
  Move3d,
  Orbit,
  Plus,
  Rotate3d,
  RotateCcw,
} from 'lucide-react';
import { MoleculeView } from '../components/MoleculeView';
import { elementStyle } from '../spatial/model';
import { useConformer } from '../spatial/preview';
import { reviewable } from './objections';
import { ballotView } from './spatial-ballot';
import { poolLayout } from './spatial-pool';
import { PoolOrbit } from './spatial-pool-ui';
import { CouncilArc } from './CouncilArc';
import { conferenceActivity, type ConferenceLayout } from './spatial-council';
import {
  cardValues,
  directPrecursors,
  conferenceLayout,
  stationLayout,
  type Sample,
  type Wire,
} from './spatial-layout';
import { openStage } from './spatial-scene';
import type { ParallelBranch, ParallelProject } from './types';
import './branch-space.css';

type Props = {
  selectedMember?: string;
  onMember?: (id: string) => void;
  onJoin?: () => void;
  onArbitrate?: () => void;
  onPool?: (id?: string) => void;
  onReview?: (statementId: string) => void;
  reviewMode?: boolean;
  project: ParallelProject;
  selected: string;
  onSelect: (id: string) => void;
};
type Readout = ReturnType<typeof cardValues>;
function Rail({
  id,
  path,
  wire,
  active,
  readout,
  onSelect,
}: {
  id: string;
  path: string;
  wire: Wire;
  active: boolean;
  readout: Readout;
  onSelect: Props['onSelect'];
}) {
  const track = useRef<SVGPathElement>(null);
  const { completed, total, running } = readout;
  const [points, setPoints] = useState<DOMPoint[]>([]);
  useLayoutEffect(() => {
    const el = track.current;
    if (!el) return;
    const length = el.getTotalLength();
    const count = length / total > 9 ? total : 0;
    setPoints(Array.from({ length: count }, (_, i) => el.getPointAtLength((length * (i + 1)) / (total + 1))));
  }, [path, total]);
  return (
    <g className="bs-rail" data-branch={id} data-active={active} data-disposition={wire.disposition}>
      {wire.junction && <circle className="bs-join" cx={wire.points[0].x} cy={wire.points[0].y} r={5} />}
      <path ref={track} className="bs-glow" d={path} />
      <path className="bs-line" d={path} />
      <path
        className="bs-filled"
        d={path}
        pathLength={100}
        strokeDasharray={100}
        strokeDashoffset={100 - (completed * 100) / total}
      />
      {(running || wire.disposition === 'merged') && <path className="bs-flow" d={path} pathLength={100} />}
      {!wire.disposition &&
        points.map(({ x, y }, i) => (
          <circle
            key={i}
            cx={x}
            cy={y}
            r={running && completed === i ? 4 : 2.7}
            data-current={running && completed === i}
            data-done={completed > i}
          />
        ))}
      <path className="bs-hit" d={path} onClick={() => onSelect(id)} />
    </g>
  );
}

type Stage = ReturnType<typeof openStage>;
function Specimen({
  stage,
  branch,
  index,
  position,
  flat,
  onSelect,
}: {
  stage: RefObject<Stage | undefined>;
  branch: ParallelBranch;
  index: number;
  position: Sample;
  flat: boolean;
  onSelect: Props['onSelect'];
}) {
  const nodes = directPrecursors(branch.run.ranking?.chosen);
  const [cursor, setCursor] = useState(0);
  const node = nodes[cursor];
  const { model, error } = useConformer(flat ? '' : (node?.smiles ?? ''), true);
  useEffect(() => {
    const target = stage.current;
    target?.setSample(index, model);
    return () => target?.setSample(index);
  }, [model, index, stage, flat]);
  if (!node) return null;
  const title =
    branch.id +
    ' 的直接前体 ' +
    (cursor + 1) +
    ' / ' +
    nodes.length +
    ' · ' +
    node.name +
    ' · ' +
    node.smiles;
  return (
    <div
      className="bs-specimen"
      data-compact={position.compact}
      data-disposition={branch.disposition}
      data-branch={branch.id}
      title={title}
      style={{ left: position.x, top: position.y, width: position.size, height: position.size }}
    >
      <button
        type="button"
        aria-label={'聚焦 ' + title}
        onClick={() => onSelect(branch.id)}
        className="bs-focus"
      >
        {error || flat ? (
          <MoleculeView
            smiles={node.smiles}
            width={Math.round(position.size)}
            height={Math.round(position.size * 0.83)}
          />
        ) : !model ? (
          '生成构象'
        ) : (
          ''
        )}
      </button>
      <button
        type="button"
        aria-label={'切换' + title}
        disabled={nodes.length < 2}
        className="bs-cycle"
        onClick={() => {
          onSelect(branch.id);
          setCursor((cursor + 1) % nodes.length);
        }}
      >
        {position.compact ? (
          <>{branch.id} · </>
        ) : (
          <>
            <span>
              {branch.id} · {node.name}
            </span>{' '}
            · 直接前体{' '}
          </>
        )}
        {cursor + 1}/{nodes.length}
        {nodes.length > 1 && <ChevronRight size={13} />}
      </button>
    </div>
  );
}

function useProjection(project: ParallelProject, selected: number, compare: boolean) {
  const host = useRef<HTMLElement>(null);
  const [size, setSize] = useState<{ width: number; height: number }>();
  useLayoutEffect(() => {
    const el = host.current!;
    const resize = () => {
      const width = el.clientWidth,
        height = el.clientHeight;
      if (width && height)
        setSize((last) => (last?.width === width && last?.height === height ? last : { width, height }));
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  // Render a consistent shape even on the very first frame of a fork.
  const layout = useMemo(() => {
    if (!size) return;
    const rows = project.branches.map(({ id, parentId, mergedInto, disposition, run }) => ({
      id,
      parentId,
      mergedInto,
      disposition,
      sample: !!directPrecursors(run.ranking?.chosen).length,
    }));
    if (project.council?.members.length)
      return conferenceLayout(
        size.width,
        size.height,
        rows,
        project.council.members.length,
        Math.max(0, selected),
        !!project.council.seats?.length,
        !!project.council.pool,
      );
    const layout = stationLayout(size.width, size.height, Number(compare), rows, Math.max(0, selected));
    if (project.council?.pool && layout.compact && !rows.length) {
      const diameter = Math.min(layout.diameter, (layout.center.y - 81) / 0.54);
      return { ...layout, diameter, deck: { x: layout.center.x, y: layout.center.y + diameter * 0.39 } };
    }
    return layout;
  }, [
    size,
    project.branches,
    selected,
    compare,
    project.council?.members.length,
    project.council?.seats?.length,
    !!project.council?.pool,
  ]);
  return { host, layout };
}

const directorPhases = {
  planning: '正在规划研究方向',
  running: '策略执行中',
  reviewing: '正在复盘路线与文献',
  recommending: '正在比较各分支依据',
  paused: '已暂停',
  stopped: '已停止',
  complete: '研究完成',
  error: '等待处理',
};
export function BranchSpace({
  project,
  selected,
  onSelect,
  selectedMember,
  onMember,
  onJoin,
  onArbitrate,
  onPool,
  onReview,
  reviewMode,
}: Props) {
  const {
    branches,
    goal: { target },
  } = project;

  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<Stage>();
  const [failure, setFailure] = useState(false);
  const [spin, setSpin] = useState(false);
  const { model, error, retry } = useConformer(target.smiles);
  const flat = !!error || failure;
  const ready = !!model && !flat;
  const compare = (flat || ready) && branches.some((b) => directPrecursors(b.run.ranking?.chosen).length);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const index = branches.findIndex((b) => b.id === selected);
  const { director } = project;
  const preview = !director && !branches.length && ready;
  const [symbol, setSymbol] = useState<string>();
  const counts = useMemo(() => {
    const atoms = new Map<string, number>();
    if (preview) for (const { element } of model.atoms) atoms.set(element, (atoms.get(element) ?? 0) + 1);
    return [...atoms.entries()].sort((a, b) => b[1] - a[1]);
  }, [preview, model]);
  const recommendation = director?.recommendation;
  const preferred = branches.findIndex(
    (b) => b.id === recommendation?.id && b.run.revision === recommendation?.revision && !b.disposition,
  );
  const { host, layout } = useProjection(project, index, compare);
  const council = project.council;
  const pool = useMemo(
    () =>
      layout && council?.pool
        ? poolLayout(layout, council.pool, branches, council.cycle, director?.phase)
        : undefined,
    [layout, council?.pool, branches, council?.cycle, director?.phase],
  );
  const meeting = layout && 'table' in layout ? (layout as ConferenceLayout) : undefined;
  const activity = useMemo(
    () =>
      council?.members.length
        ? conferenceActivity(council, branches, selectedMember, { reviewMode, phase: director?.phase })
        : undefined,
    [council, branches, selectedMember, reviewMode, director?.phase],
  );
  const board = useMemo(
    () => (council ? ballotView(council, branches, director?.phase) : undefined),
    [council, branches, director?.phase],
  );
  // A previous receipt can remain the last statement while a new vote is
  // being counted. Only pin it when the review desk is actually in use.
  const reviewing =
    !!activity?.review && (reviewMode || activity.review === 'queued' || activity.review === 'running');
  const lines = reviewing || activity?.speaking || director?.phase === 'stopped' ? undefined : board;
  const deciding = director && ['planning', 'reviewing', 'recommending'].includes(director.phase);
  useLayoutEffect(() => {
    if (flat) return;
    let scene: Stage;
    try {
      scene = openStage(canvas.current!, () => setFailure(true));
    } catch {
      setFailure(true);
      return;
    }
    stage.current = scene;
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const pause = () => setSpin(false);
    motion.addEventListener('change', pause);
    const contacts = pointers.current;
    return () => {
      motion.removeEventListener('change', pause);
      contacts.clear();
      scene.dispose();
      stage.current = undefined;
    };
  }, [flat]);
  useEffect(() => {
    if (layout) stage.current?.layout(layout);
  }, [layout, flat]);
  useEffect(() => stage.current?.pool(pool), [pool, flat]);
  useEffect(() => stage.current?.council(meeting, activity, lines), [meeting, activity, lines, flat]);
  useEffect(() => {
    stage.current?.setModel(model);
    setSymbol(undefined);
    setSpin(false);
  }, [model, flat]);
  useEffect(() => {
    if (!preview) setSymbol(undefined);
    stage.current?.highlight(preview ? symbol : undefined);
  }, [preview, symbol]);
  useEffect(() => stage.current?.select(index, preferred), [index, preferred, flat]);
  useEffect(() => stage.current?.spin(spin), [spin, flat]);
  function reset() {
    setSymbol(undefined);
    setSpin(false);
    stage.current?.reset();
  }
  function drag(event: PointerEvent<HTMLDivElement>) {
    const { pointerId, clientX: x, clientY: y } = event;
    const all = pointers.current,
      prev = all.get(pointerId);
    if (!prev) return;
    const other = [...all].find(([id]) => id !== pointerId)?.[1];
    if (other) {
      const d = Math.hypot(prev.x - other.x, prev.y - other.y);
      if (d > 1) stage.current?.zoom(Math.hypot(x - other.x, y - other.y) / d);
    } else stage.current?.rotate((x - prev.x) * 0.012, (y - prev.y) * 0.012);
    all.set(pointerId, { x, y });
  }
  const values = branches.map((branch) => cardValues(branch, branches));
  const attrs = layout
    ? ({
        '--pool-left': pool ? pool.head.x + 'px' : undefined,
        '--bs-x': layout.center.x + 'px',
        '--bs-y': layout.center.y + 'px',
        '--bs-size': layout.diameter + 'px',
        '--bs-floor': layout.deck.y + 'px',
      } as CSSProperties)
    : undefined;
  return (
    <section
      ref={host}
      className="branch-space"
      data-selected={selected}
      style={attrs}
      data-compact={layout?.compact}
      data-dense={layout?.dense}
      data-count={branches.length}
      data-council={!!activity}
      data-models={board?.seats.length}
      data-pool-phase={council?.pool?.phase}
      data-pool-slim={pool && pool.head.x < 173}
      data-pool-reviewer={pool?.reviewer?.id}
      data-ballot={board?.phase}
      data-vote-flow={lines?.phase}
      data-ruling={board?.winner}
      data-speaker={activity?.actor}
      data-review={lines?.phase ? undefined : activity?.review}
      data-review-of={activity?.original?.id}
      data-director={director?.phase}
      data-deciding={deciding}
      data-renderer={flat ? 'flat' : ready ? 'spatial' : 'preparing'}
      aria-label="研究分支三维对照"
    >
      <div className="bs-grid" />
      <div className="bs-field">
        <i />
        <i />
      </div>
      {layout && (
        <svg className="bs-circuit" aria-hidden="true" width={layout.width} height={layout.height}>
          {layout.samples.map(
            ({ trace, index: i }) =>
              trace &&
              branches[i].run.ranking?.chosen && (
                <path className="bs-trace" key={i} data-branch={branches[i].id} d={trace} />
              ),
          )}
          {branches.map(({ id }, i) => (
            <Rail
              key={project.id + id}
              id={id}
              wire={layout.wires[i]}
              path={layout.cards[i].path}
              active={id === selected}
              readout={values[i]}
              onSelect={onSelect}
            />
          ))}
        </svg>
      )}
      {pool && <PoolOrbit projection={pool} flat={flat} onPool={onPool} />}
      {!flat && <canvas ref={canvas} aria-hidden="true" />}
      {ready && (
        <div
          className="bs-motion"
          tabIndex={0}
          role="group"
          aria-label={target.name + ' 三维构象，拖动或按方向键旋转，加减键缩放，Home 键复位'}
          onPointerDown={(e) => {
            if (e.button !== 0 || !ready) return;
            setSpin(false);
            e.currentTarget.setPointerCapture(e.pointerId);
            pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
          }}
          onPointerMove={drag}
          onLostPointerCapture={(e) => pointers.current.delete(e.pointerId)}
          onDoubleClick={reset}
          onKeyDown={(e) => {
            if (e.altKey || e.ctrlKey || e.metaKey) return;
            const actions: Record<string, () => void> = {
              ArrowLeft: () => stage.current?.rotate(-0.27, 0),
              ArrowRight: () => stage.current?.rotate(0.27, 0),
              ArrowUp: () => stage.current?.rotate(0, -0.27),
              ArrowDown: () => stage.current?.rotate(0, 0.27),
              '+': () => stage.current?.zoom(1.14),
              '=': () => stage.current?.zoom(1.14),
              '-': () => stage.current?.zoom(1 / 1.14),
              Home: reset,
            };
            if (Object.hasOwn(actions, e.key)) {
              e.preventDefault();
              setSpin(false);
              actions[e.key]();
            }
          }}
        />
      )}
      {layout && flat && (
        <div className="bs-flat">
          <MoleculeView
            smiles={target.smiles}
            width={Math.round(layout.diameter * 0.95)}
            height={Math.round(layout.diameter * 0.77)}
          />
        </div>
      )}
      <div className="bs-target" title={target.smiles}>
        <Orbit size={17} />
        <strong>
          {!project.id && !project.goal.text ? '示例预览 · ' : ''}
          {target.name}
        </strong>
        <span>{target.formula}</span>
        {!ready && <em>{flat ? '二维结构' : '构象生成中'}</em>}
      </div>
      {ready && (
        <div className="bs-controls" role="group" aria-label="目标分子视角">
          <button
            type="button"
            aria-pressed={spin}
            title={spin ? '停止旋转' : '自动旋转'}
            aria-label={spin ? '停止旋转' : '自动旋转'}
            onClick={() => setSpin(!spin)}
          >
            <Rotate3d size={16} />
          </button>
          <button
            type="button"
            title="缩小目标分子"
            aria-label="缩小目标分子"
            onClick={() => stage.current?.zoom(1 / 1.14)}
          >
            <Minus size={14} />
          </button>
          <button
            type="button"
            title="放大目标分子"
            aria-label="放大目标分子"
            onClick={() => stage.current?.zoom(1.14)}
          >
            <Plus size={14} />
          </button>
          <button type="button" title="复位视角" aria-label="复位视角" onClick={reset}>
            <Focus size={15} />
          </button>
        </div>
      )}
      {!ready && flat && (
        <button
          type="button"
          className="bs-retry"
          onClick={() => {
            setFailure(false);
            if (error) retry();
          }}
        >
          <RotateCcw size={14} />
          重试三维
        </button>
      )}
      {(flat || ready) &&
        layout?.samples.map((position) => {
          const i = position.index;
          const b = branches[i];
          return (
            <Specimen
              key={project.id + '-' + b.id + '-' + b.run.revision + '-' + b.run.ranking?.chosen?.id}
              index={i}
              position={position}
              flat={flat}
              stage={stage}
              branch={b}
              onSelect={onSelect}
            />
          );
        })}
      {layout &&
        branches.map(({ id, name, run, disposition, parentId, locked }, i) => {
          const member = council?.members.find((m) => m.id === branches[i].author);
          const voters = board?.counts.get(id);
          const reviews = pool?.reviews.filter((r) => r.branch === id);
          const review = reviews?.some((r) => r.verification === 'conflict')
            ? '复核冲突'
            : reviews?.length
              ? reviews[0].id + ' 复核'
              : '';
          const resolved = board?.winner === id;
          const ruled = resolved && board?.phase === 'ruled';
          const recommend = board?.phase ? resolved : i === preferred;
          const tally = voters?.length ? voters.length + ' 票' : '';
          const assessing = board?.phase === 'assessing' && board.paths.some((p) => p.to === i);
          const origin = parentId ? '衍生自 ' + parentId + ' · ' : '';
          const card = layout.cards[i];
          const { stats, reason, status, total, completed, running, done, label, eq } = values[i];
          const summary = ruled
            ? '裁决'
            : recommend
              ? '推荐'
              : assessing
                ? '独立评估'
                : tally || review || (running ? label : status);
          const votes =
            (tally ? ' · ' + voters!.join('、') + ' 支持' : '') +
            (reviews?.length ? ' · ' + reviews.map((r) => r.id).join('、') + ' 复核' : '');
          const alert = run.status === 'error' || run.status === 'blocked';
          return (
            <button
              type="button"
              key={project.id + id}
              className="bs-card"
              data-recommended={recommend}
              data-votes={voters?.length}
              data-pool-review={reviews?.length ? reviews.map((r) => r.id).join(' ') : undefined}
              data-assessing={assessing || undefined}
              data-ruled={ruled || undefined}
              data-topic={!lines?.phase && activity?.branch === i}
              data-review={!lines?.phase && activity?.branch === i ? activity.review : undefined}
              data-author={branches[i].author}
              data-disposition={disposition}
              data-parent={parentId}
              data-short={card.h < 107}
              data-locked={!!locked}
              data-branch={id}
              onClick={() => onSelect(id)}
              aria-pressed={selected === id}
              aria-description={
                stats.length
                  ? stats.map((m) => m.name + ' ' + (m.raw ?? m.value)).join('，') + '。' + reason
                  : reason
              }
              data-state={alert ? 'alert' : running ? 'running' : done ? 'done' : 'idle'}
              title={
                (member ? name + ' · ' + member.role + ' · ' : '') +
                origin +
                summary +
                votes +
                ' · ' +
                reason +
                (eq ? ' · ' + eq : '')
              }
              aria-label={id + ' · ' + name + ' · ' + origin + summary + votes + (locked ? ' · 受保护' : '')}
              style={
                { left: card.x, top: card.y, width: card.w, height: card.h, '--bs-order': i } as CSSProperties
              }
            >
              <span className="bs-heading">
                <b>{id}</b>
                <strong>{name}</strong>
                {locked && <LockKeyhole size={12} aria-hidden="true" />}
                <span>
                  {recommend && <Sparkles size={12} />}
                  {summary}
                </span>
              </span>
              {stats.length ? (
                <span className="bs-stats">
                  {stats.map((stat) => (
                    <span
                      key={stat.name}
                      data-best={stat.best}
                      title={stat.name + ' · ' + (stat.raw ?? stat.value)}
                    >
                      <b>{stat.value}</b>
                      <span>{stat.name}</span>
                    </span>
                  ))}
                </span>
              ) : (
                <span className="bs-reason">{reason}</span>
              )}
              {stats.length > 0 && (
                <span className="bs-meta">
                  {origin}
                  {tally
                    ? (board?.phase === 'ruled' ? '原投票 · ' : '') +
                      voters!.join('、') +
                      ' 支持' +
                      (recommend ? ' · ' + tally : '')
                    : done && eq
                      ? eq
                      : reason}
                </span>
              )}
              {member && !layout.compact && (
                <span className="bc-author" data-slot={council!.members.indexOf(member)}>
                  {member.role}
                </span>
              )}
              {parentId && (
                <span className="bs-origin" title={'衍生自 ' + parentId}>
                  <GitFork size={11} />
                  {parentId}
                  <ArrowUpRight size={10} />
                </span>
              )}
              <span className="bs-progress" aria-hidden="true">
                {Array.from({ length: total }, (_, i) => (
                  <i key={i} data-on={i < completed} data-working={i === completed && running} />
                ))}
              </span>
            </button>
          );
        })}
      {meeting && activity && council && (
        <CouncilArc
          flat={flat}
          council={council}
          layout={meeting}
          activity={activity}
          board={board}
          lines={lines}
          onArbitrate={onArbitrate}
          pool={pool}
          onPool={onPool}
          onMember={onMember}
          onJoin={onJoin}
          onReview={activity.statement && reviewable(project, activity.statement) ? onReview : undefined}
        />
      )}
      {preview && (
        <div className="bs-elements">
          <div role="group" aria-label="按元素高亮目标分子">
            {counts.map(([element, count]) => (
              <button
                type="button"
                key={element}
                aria-pressed={element === symbol}
                onClick={() => setSymbol(element === symbol ? undefined : element)}
                aria-label={'高亮 ' + count + ' 个 ' + element + ' 原子'}
              >
                <i style={{ backgroundColor: elementStyle(element).color }} />
                <b>{element}</b> {count}
              </button>
            ))}
          </div>
          <small>
            {model.atoms.length} 个原子 · {model.bonds.length} 条化学键 ·{' '}
            {symbol ? '再次点选取消高亮' : '点选元素高亮'}
          </small>
        </div>
      )}
      {director && !branches.length && !activity && (
        <div className="bs-planning" role="status">
          <span>
            <Sparkles size={17} />
            {council?.stage === 'design' && director.phase === 'planning'
              ? '正在组建研究团队'
              : directorPhases[director.phase]}
          </span>
          <small>{director.model || '研究助理'}</small>
        </div>
      )}
      {layout && !layout.compact && branches.length > 0 && (
        <div className="bs-hint">
          {deciding ? (
            <>
              <Sparkles size={14} />
              {directorPhases[director.phase]}
            </>
          ) : (
            ready && (
              <>
                <Move3d size={14} />
                {model?.ambiguous ? '立体构型未指定' : '拖动分子旋转'}
              </>
            )
          )}
        </div>
      )}
    </section>
  );
}
