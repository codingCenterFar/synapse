import { Clock3, Radar, Pin, ScanSearch, Check, AlertCircle, CirclePause } from 'lucide-react';
import type { PoolProjection, Path } from './spatial-pool';
import './spatial-pool.css';

type Props = { projection: PoolProjection; flat: boolean; onPool?: (id?: string) => void };
const path = ([a, b, c, d]: Path) => `M${a.x} ${a.y} C${b.x} ${b.y} ${c.x} ${c.y} ${d.x} ${d.y}`;

export function PoolOrbit({ projection, flat, onPool }: Props) {
  const { head, nodes, reviewer, returned, arrival, handoff } = projection;
  const active = reviewer ?? returned;
  const current = returned?.result;
  const state = reviewer?.state ?? current?.verification;
  const Icon = reviewer ? (reviewer.state === 'paused' ? CirclePause : ScanSearch) : Radar;
  return (
    <>
      <div className="bp-orbit" role="group" aria-label="模型池轨道" data-state={state}>
        <svg className="bp-track" aria-hidden="true">
          {nodes.length > 0 && (
            <polyline points={[[head.x + head.w, head.y], ...nodes.map((m) => [m.x, m.y])].join(' ')} />
          )}
          {active && (
            <g
              key={[active.id, state, current?.cycle, current?.branch].join('-')}
              data-link={active.id}
              data-destination={current?.branch}
            >
              <path d={path(arrival)} pathLength={100} />
              {handoff && <path d={path(handoff)} pathLength={100} />}
              <circle cx={arrival[3].x} cy={arrival[3].y} r={flat ? 6 : 3} />
            </g>
          )}
        </svg>
        <button
          type="button"
          className="bp-hub"
          style={{ left: head.x, top: head.y, width: head.w }}
          aria-label="打开模型池"
          aria-description={head.summary}
          title={head.summary}
          onClick={() => onPool?.(reviewer?.id)}
          disabled={!onPool}
        >
          {head.w > 67 && <Icon size={14} />}
          <span aria-live="polite">{head.label}</span>
        </button>
        {nodes.map((m) => (
          <button
            type="button"
            key={m.id}
            className="bp-node"
            data-model-id={m.id}
            data-state={m.state}
            data-retained={m.pinned || undefined}
            data-result={m.result?.verification}
            data-mini={m.width < 44}
            disabled={!onPool}
            title={m.title}
            aria-label={m.title}
            style={{ left: m.x, top: m.y, width: m.width }}
            onClick={() => onPool?.(m.id)}
          >
            {m.width >= 44 && <i aria-hidden="true" />}
            <b>{m.id}</b>
            {m.width > 87 && <span dir="ltr">{m.model}</span>}
            {m.state === 'failed' ? (
              <AlertCircle size={10} />
            ) : m.state === 'waiting' ? (
              <Clock3 size={10} />
            ) : m.pinned ? (
              <Pin size={10} />
            ) : m.state === 'ready' && m.result ? (
              m.result.verification === 'match' ? (
                <Check size={10} />
              ) : (
                <AlertCircle size={10} />
              )
            ) : null}
          </button>
        ))}
      </div>
    </>
  );
}
