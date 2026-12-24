import { History } from 'lucide-react';
import { stateText, timestamp } from '../spatial-station';
import type { StationFrame, StationNode } from '../station-types';
import { Reading } from './StationJobPanel';

export interface StationHistoryPanelProps {
  current?: StationNode;
  frames: StationFrame[];
  index: number;
  selectedId?: string;
  onReturnLive: (id?: string) => void;
  onSelectFrame: (frameId: string, watchId: string) => void;
}

export function StationHistoryPanel({
  current,
  frames,
  index,
  selectedId,
  onReturnLive,
  onSelectFrame,
}: StationHistoryPanelProps) {
  return (
    <>
      <div className="sv-line">
        <b>
          <History size={16} />
          历史快照
        </b>
        <button className="sv-link" onClick={() => onReturnLive(selectedId)}>
          回到实时
        </button>
      </div>
      {current && (
        <>
          <h2>
            #{current.experimentId}　{current.name}
          </h2>
          <p>
            第 {current.round} 轮 · {stateText(current)} · {current.status}
          </p>
          <Reading n={current} />
        </>
      )}
      <section className="sv-draft">
        <small>{frames[index] && timestamp(frames[index].at)} · 当时的事件</small>
        <strong>
          {frames[index]
            ? '#' +
              frames[index].nodes.find((n) => n.id === frames[index].watchId)?.experimentId +
              ' · ' +
              frames[index].title
            : '请加载更早记录'}
        </strong>
      </section>
      {current?.autonomy && (
        <section className="sv-draft">
          <b>
            授权快照 · {current.autonomy.usedRounds} / {current.autonomy.maxRounds} 轮
          </b>
          <p>{current.autonomy.message}</p>
          <p>
            已用 ¥{current.autonomy.committedCents / 100} · 预留 ¥{current.autonomy.reservedCents / 100} · 总额
            ¥{current.autonomy.budgetCents / 100}
          </p>
        </section>
      )}
      {current?.audit?.key && (
        <details>
          <summary>本次提交记录</summary>
          <p>请求号 {current.audit.key}</p>
          {current.audit.approvedAt && (
            <p>
              {current.audit.mandate ? '授权内决策' : '人工确认'} {timestamp(current.audit.approvedAt)}
            </p>
          )}
          {current.audit.receipt && (
            <p>
              ACCS #{current.audit.receipt.experimentId} · {current.audit.receipt.code} · V
              {current.audit.receipt.version}
            </p>
          )}
          <p>{current.audit.reason}</p>
        </details>
      )}
      <p>回放期间后台继续跟踪。回到实时状态后可介入。</p>
      {frames
        .slice(Math.max(0, index - 5), index + 1)
        .reverse()
        .map((f) => (
          <button
            key={f.id}
            className="sv-event"
            onClick={() => onSelectFrame(f.id, f.watchId)}
          >
            <small>
              {timestamp(f.at)} · #{f.nodes.find((n) => n.id === f.watchId)?.experimentId}
            </small>
            {f.title}
          </button>
        ))}
    </>
  );
}
