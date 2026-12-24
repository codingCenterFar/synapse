import { ArrowRight, Check, ChevronRight } from 'lucide-react';
import { openLens } from '../../research-lens/launch';
import { timestamp } from '../spatial-station';
import type { Campaign } from '../campaign-types';
import type { Program } from '../program-types';
import type { StationData, StationInfo } from '../station-types';

const transport = {
  local: '站内',
  pending: '等待推送',
  failed: '推送失败',
  sent: '网关已接收',
  superseded: '已撤回',
};

export interface StationInboxPanelProps {
  data: StationData;
  info: StationInfo;
  projects: Campaign[];
  programs: Program[];
  cursor?: string;
  disabled: boolean;
  onClose: () => void;
  onInspect: (watchId: string) => void;
  onSelectCampaign: (id: string) => void;
  onFocusJob: (watchId: string) => void;
  onAck: (id: string) => void;
  onRetry: (id: string) => void;
}

export function StationInboxPanel({
  data,
  info,
  projects,
  programs,
  cursor,
  disabled,
  onClose,
  onInspect,
  onSelectCampaign,
  onFocusJob,
  onAck,
  onRetry,
}: StationInboxPanelProps) {
  return (
    <>
      <div className="sv-line">
        <h2>通知中心</h2>
        <button className="sv-link" onClick={onClose}>
          返回实验
          <ChevronRight size={14} />
        </button>
      </div>
      <p>
        {info.webhook ? '站内留存 · 已配置内网推送' : '仅站内通知 · 未配置网关'} · {data.unread} 条未读
      </p>
      {!data.notices.length && <p>偏差、裁决和新草稿会出现在这里。</p>}
      {data.notices.map((n) => (
        <section className="sv-notice" data-new={!n.seen} key={n.id}>
          <button
            onClick={() => {
              if (
                !cursor &&
                n.kind === 'approval' &&
                data.jobs.some(
                  (j) =>
                    j.id === n.watchId &&
                    j.dispatch === 'pending' &&
                    j.offerId === n.id &&
                    !j.paused,
                ) &&
                !disabled
              ) {
                onInspect(n.watchId);
                return;
              }
              if (data.seminars?.some((s) => s.id === n.watchId)) {
                openLens({ seminar: true, seminarId: n.watchId });
                return;
              }
              if (projects.some((p) => p.id === n.watchId) || programs.some((g) => g.id === n.watchId)) {
                onSelectCampaign(n.watchId);
                onClose();
              } else {
                onSelectCampaign('');
                onFocusJob(n.watchId);
              }
              if (!n.seen) onAck(n.id);
            }}
          >
            <div className="sv-line">
              <b>
                {data.seminars?.find((s) => s.id === n.watchId)?.goal ??
                  programs.find((g) => g.id === n.watchId)?.topic ??
                  projects.find((p) => p.id === n.watchId)?.target.name ??
                  '#' + data.jobs.find((j) => j.id === n.watchId)?.experimentId}
              </b>
              <small>{timestamp(n.at)}</small>
            </div>
            {n.title}
            {n.kind === 'approval' &&
              data.jobs.some((j) => j.offerId === n.id && j.dispatch === 'pending' && !j.paused) && (
                <strong className="sv-go-review">
                  查看审核单 <ArrowRight size={13} />
                </strong>
              )}
          </button>
          <div className="sv-line">
            <small>
              {transport[n.delivery]}
              {n.delivery === 'pending' && n.attempts ? ' · 等待重试' : ''}
            </small>
            {n.delivery === 'failed' && (
              <button
                className="sv-link"
                disabled={disabled || !info.webhook}
                onClick={() => onRetry(n.id)}
              >
                重新推送
              </button>
            )}
            {!n.seen && (
              <button className="sv-link" disabled={disabled} onClick={() => onAck(n.id)}>
                <Check size={13} />
                标为已读
              </button>
            )}
          </div>
        </section>
      ))}
    </>
  );
}
