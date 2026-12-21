import { BadgeCheck, CirclePause, CircleSlash, Orbit, Scale, SlidersHorizontal } from 'lucide-react';
import type { StationNode, AutonomyView } from './station-types';
import { metrics } from './spatial-station';
import {
  autonomyFocus,
  autonomyGauges,
  autonomySeries,
  autonomyStates,
  money,
} from './spatial-station-autonomy';

const glyph = {
  active: Orbit,
  attention: Scale,
  paused: CirclePause,
  revoked: CircleSlash,
  achieved: BadgeCheck,
};
function Meter({ used, held }: { used: number; held: number }) {
  return (
    <span className="stn-meter" aria-hidden="true">
      <i style={{ width: 100 * used + '%' }} />
      <em style={{ width: 100 * held + '%' }} />
    </span>
  );
}

interface Props {
  grant: AutonomyView;
  nodes: StationNode[];
  selected: StationNode;
  historical: boolean;
  choose: (n: StationNode) => void;
  inspect?: (id: string) => void;
}
export function StationProgress({ grant: g, nodes, selected, historical, choose, inspect }: Props) {
  const { title, tone } = autonomyStates[g.state];
  const Glyph = glyph[g.state];
  const focus = autonomyFocus(g, nodes);
  const n = focus ?? selected;
  const { budget, rounds, gap, progress } = autonomyGauges(g);
  const { points, path, threshold } = autonomySeries(g, nodes);
  const goal = metrics[n.metric] + ' ' + (g.goal.operator === 'gte' ? '≥' : '≤') + g.goal.value + n.unit;
  const latest = g.latest === undefined ? '待测' : String(g.latest) + n.unit;
  const gapText =
    gap === undefined
      ? '暂无实测'
      : gap === 0
        ? '实测符合目标'
        : '距离目标 ' + Number(gap.toPrecision(10)) + (n.unit === '%' ? ' 个百分点' : ' ' + n.unit);
  const trajectory = points.map((p) => '第 ' + p.node.round + ' 轮 ' + p.node.actual + n.unit).join('，');
  const allocation =
    '已占用 ' +
    money(g.committedCents) +
    '，预留 ' +
    money(g.reservedCents) +
    '，预算 ' +
    money(g.budgetCents);
  const turns =
    '新增 ' + g.usedRounds + ' 轮，预留 ' + g.reservedRounds + ' 轮，最多新增 ' + g.maxRounds + ' 轮';
  const status = (
    <>
      <Glyph aria-hidden="true" size={17} />
      <span>
        {title}
        {focus && <small>#{focus.experimentId}</small>}
      </span>
    </>
  );
  return (
    <section className="stn-mission" data-state={g.state} data-tone={tone} aria-label="自主研究进度">
      {focus && focus.id !== selected.id ? (
        <button
          type="button"
          title={g.message}
          className="stn-lead"
          aria-label={'定位自主实验 ' + focus.experimentId + '，' + title}
          onClick={() => choose(focus)}
        >
          {status}
        </button>
      ) : (
        <div className="stn-lead" title={g.message} role="status">
          {status}
        </div>
      )}
      <div
        className="stn-goal"
        title={gapText + '。' + trajectory}
        role="img"
        aria-label={goal + '，最新实测 ' + latest + '，' + gapText + '。' + trajectory}
      >
        <span>
          <small>{goal}</small>
          <b>{latest}</b>
        </span>
        {!!points.length && (
          <svg aria-hidden="true" width="100" height="32" viewBox="0 0 100 32">
            <path d={'M0 ' + threshold + 'H100'} className="stn-threshold" />
            <path d={path} />
            {points.map((p) => (
              <circle key={p.node.id} cx={p.x} cy={p.y} r={p.node.id === selected.id ? 3.8 : 2.5} />
            ))}
          </svg>
        )}
        <Meter used={progress ?? 0} held={0} />
      </div>
      <div className="stn-quota" title={turns} role="img" aria-label={turns}>
        <small>新增轮次</small>
        <b>
          {g.usedRounds}
          {g.reservedRounds > 0 && <em>+{g.reservedRounds}</em>} / {g.maxRounds}
        </b>
        <Meter {...rounds} />
      </div>
      <div className="stn-cap" title={allocation} role="img" aria-label={allocation}>
        <small>
          {g.reservedCents > 0 ? (
            <em>
              <span>预算占用 · </span>预留 {money(g.reservedCents)}
            </em>
          ) : (
            '预算占用'
          )}
        </small>
        <b>
          {g.reservedCents > 0 && <i>已占 </i>}
          {money(g.committedCents)}
          <span> / {money(g.budgetCents)}</span>
        </b>
        <Meter {...budget} />
      </div>
      {focus && inspect && !historical && (
        <button
          type="button"
          className="stn-modify"
          aria-label={'查看实验 #' + focus.experimentId + ' 自主研究授权'}
          title="查看自主研究授权"
          onClick={() => inspect(focus.id)}
        >
          <SlidersHorizontal aria-hidden="true" size={14} />
          <span>{g.state === 'attention' ? '介入' : '授权'}</span>
        </button>
      )}
    </section>
  );
}
