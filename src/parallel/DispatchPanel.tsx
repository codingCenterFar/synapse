import {
  ArrowRight,
  Check,
  CircleAlert,
  ClipboardCheck,
  FileCheck2,
  GitBranch,
  RefreshCw,
  Radio,
} from 'lucide-react';
import type { DispatchStage, StationJob } from './station-types';
import { timestamp } from './spatial-station';
import './dispatch.css';

const stages: Record<DispatchStage, [string, number]> = {
  pending: ['等待你审核', 0],
  approved: ['已确认 · 等待提交', 1],
  sending: ['正在创建草稿', 1],
  uncertain: ['回执待核对', 2],
  verifying: ['正在核对新实验', 2],
  linked: ['已接续跟踪', 3],
  rejected: ['创建请求被拒绝', 1],
  withdrawn: ['已退回重审', 0],
  invalidated: ['原审核已失效', 2],
};
export function DispatchPanel({
  job: j,
  disabled,
  inspect,
  check,
  openChild,
}: {
  job: StationJob;
  disabled: boolean;
  inspect: () => void;
  check: () => void;
  openChild: (key: string) => void;
}) {
  const stage = j.dispatch!,
    d = j.submission;
  const [title, index] = stages[stage];
  const waiting = stage === 'pending';
  const linked = stage === 'linked';
  const needsHelp = ['uncertain', 'invalidated', 'rejected', 'withdrawn'].includes(stage);
  return (
    <section className="sv-dispatch" data-state={stage} data-stop={needsHelp} aria-label="下一轮提交进度">
      <div className="sv-line">
        <b>
          {needsHelp ? (
            <CircleAlert size={16} />
          ) : linked ? (
            <Radio size={16} />
          ) : (
            <ClipboardCheck size={16} />
          )}
          {title}
        </b>
        <small>第 {j.round + 1} 轮</small>
      </div>
      <ol aria-label="接续流程">
        {[d?.mandate ? '授权' : '审核', '提交', '回执', '跟踪'].map((k, i) => (
          <li key={k} data-done={linked || i < index} aria-current={i === index ? 'step' : undefined}>
            <i>{linked || i < index ? <Check size={11} /> : i + 1}</i>
            {k}
          </li>
        ))}
      </ol>
      {waiting ? (
        <>
          <p>核对实测和路线后，由服务器创建 ACCS 草稿并关联新编号。每一轮单独确认。</p>
          <button className="ps-button ps-primary" disabled={disabled} onClick={inspect}>
            <FileCheck2 size={15} />
            审核下一轮方案
            <ArrowRight size={14} />
          </button>
        </>
      ) : (
        <>
          <p role="status">
            {d?.message ||
              (stage === 'withdrawn' ? '原草稿不会提交。可以在下方指定方向或重新组队。' : j.last)}
          </p>
          {d?.receipt && (
            <b className="sv-receipt">
              #{d.receipt.experimentId}　{d.receipt.code} · V{d.receipt.version}
            </b>
          )}
          {d?.key && (
            <details>
              <summary>提交记录 · {d.key.slice(0, 8).toUpperCase()}</summary>
              <p>
                请求编号 <code>{d.key}</code>
              </p>
              {d.approvedAt && (
                <p>
                  {d.mandate ? '授权内决策' : '人工确认'}　{timestamp(d.approvedAt)}
                </p>
              )}
              {d.requestedAt && <p>发起提交　{timestamp(d.requestedAt)}</p>}
            </details>
          )}
          {stage === 'uncertain' && !d?.canCheck && (
            <p>请联系管理员，凭原请求编号向网关核对。当前未开启回执查询。</p>
          )}
          {d?.canCheck && (
            <button className="ps-button" disabled={disabled} onClick={check}>
              <RefreshCw size={14} />
              立即查询回执
            </button>
          )}
          {linked && d?.childId && (
            <button className="ps-button" onClick={() => openChild(d.childId!)}>
              <GitBranch size={14} />
              查看下一轮 #{j.linkedId}
              <ArrowRight size={14} />
            </button>
          )}
        </>
      )}
    </section>
  );
}
