import { useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronRight,
  CircleAlert,
  FileSearch,
  History,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import { Modal } from '../components/ui/Modal';
import type { Statement } from './council-types';
import { speakerName } from './council';
import { reviewable, reviewThreads } from './objections';
import type { ParallelProject } from './types';
import { useParallel } from './engine';
import './objections.css';

const statuses = {
  queued: '等待复核',
  paused: '已暂停',
  running: '正在复核',
  error: '等待重试',
  cancelled: '已取消',
  gap: '证据缺口',
  match: '来源一致',
  conflict: '记录冲突',
};
type Props = { project: ParallelProject; original: Statement; close: () => void; done: () => void };
const presets = [
  ['来源一致性', '请核对原始推理记录、重新检索的来源和草稿是否一致。'],
  ['实际工时', '现有记录能否证明步骤更少会节省实际工时？'],
  ['实际库存', '参考库命中能否证明有实际库存？'],
  ['论文适用性', '请复查论文题录，现有资料能否证明文献适用于本路线？'],
];
export function ReviewRequest({ project, original, close, done }: Props) {
  const c = project.council!;
  const members = c.members.filter((m) => m.id !== original.speaker);
  const [reviewer, setReviewer] = useState(members[0].id);
  const [reason, setReason] = useState(presets[0][1]);
  const [failure, setFailure] = useState('');
  const current = reviewable(project, original);
  const submit = () => {
    try {
      useParallel.getState().review(original.id, reviewer, reason);
      done();
    } catch (e) {
      setFailure(e instanceof Error ? e.message : '本次复核未能提交，请重试。');
    }
  };
  return (
    <Modal
      open
      title="指定另一位成员复核"
      description="对照原始推理结果、重新检索的来源与草稿。原发言人不参与本次复核。仅核对来源，不能替代实验验证。"
      onClose={close}
      className="ps-dialog cr-dialog"
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <section className="cr-claim" data-id={original.branch}>
          <div>
            <b>
              {original.branch} · R{original.revision}
            </b>
            <span>{speakerName(c, original.speaker)}</span>
            <time>{new Date(original.at).toLocaleTimeString('zh-CN', { hour12: false })}</time>
          </div>
          {!original.withheld && <p>{original.text}</p>}
          <small>
            <FileSearch size={14} />
            {original.fact}
          </small>
        </section>
        <fieldset>
          <legend>复核人</legend>
          <div className="cr-judges">
            {members.map((m) => (
              <label key={m.id} data-role={m.id} data-selected={reviewer === m.id}>
                <input
                  type="radio"
                  name="reviewer"
                  value={m.id}
                  checked={reviewer === m.id}
                  onChange={() => setReviewer(m.id)}
                />
                <strong>{m.role}</strong>
                <small>{m.strategy}</small>
                {reviewer === m.id && <Check size={14} />}
              </label>
            ))}
          </div>
        </fieldset>
        <label className="cr-prompt">
          <span>
            需要核对的问题<small>{reason.length} / 240</small>
          </span>
          <textarea
            rows={3}
            maxLength={240}
            required
            value={reason}
            aria-label="复核问题"
            onChange={(e) => setReason(e.target.value)}
          />
        </label>
        <div className="cr-shortcuts">
          {presets.map(([label, value]) => (
            <button
              type="button"
              key={label}
              className="ps-button"
              aria-pressed={reason === value}
              onClick={() => setReason(value)}
            >
              {label}
            </button>
          ))}
        </div>
        {!current || failure ? (
          <div className="ps-error" role="alert">
            {failure || '原分支状态已改变或已有待办，请回到讨论重新选择。'}
          </div>
        ) : (
          <p className="cr-note">
            <CircleAlert size={15} />
            {project.director?.recommendation
              ? '提交后暂时撤下原推荐，按复核结果重新评审。'
              : project.director?.phase === 'paused'
                ? '已暂停，继续后执行复核。'
                : '本轮任务完成后优先复核。'}{' '}
            问题会发送给本机或内网模型。
          </p>
        )}
        <footer>
          <button type="button" className="ps-button" onClick={close}>
            取消
          </button>
          <button type="submit" className="ps-button ps-primary" disabled={!current || !reason.trim()}>
            <ShieldCheck size={15} />
            提交复核
          </button>
        </footer>
      </form>
    </Modal>
  );
}
interface LogProps {
  project: ParallelProject;
  review: (id: string) => void;
  inspect: (branch: string) => void;
  locate: (id: string) => void;
}
export function ReviewLog({ project, review, inspect, locate }: LogProps) {
  const c = project.council!,
    items = reviewThreads(project);
  const claims = c.messages
    .slice()
    .reverse()
    .filter((m) => reviewable(project, m));
  const seen = new Set<string>();
  const currentBranches = claims.filter((m) => !seen.has(m.branch!) && seen.add(m.branch!));
  return (
    <div className="cr-log" aria-label="指定复核记录">
      {items.length === 0 && (
        <div className="cr-empty">
          <ShieldCheck size={21} />
          <strong>核对一条发言</strong>
          <p>
            {currentBranches.length
              ? '选择下方引用，或从讨论中指定其他成员重新核查。'
              : '出现带有分支依据的发言后，即可指定另一位成员复核。'}
          </p>
        </div>
      )}
      {items.map(({ request, original, receipt, current, status, before, after }) => (
        <section className="cr-record" key={request.id} data-status={status} data-id={request.branch}>
          <header>
            <b>
              {request.branch} · R{request.revision}
            </b>
            <span role="status">{statuses[status]}</span>
            {!current && <small>历史版本</small>}
          </header>
          <div className="cr-parties">
            <span>{original && speakerName(c, original.speaker)}</span>
            <ArrowRight size={13} />
            <span>{speakerName(c, request.target!)}</span>
          </div>
          {original && (
            <button className="cr-source" onClick={() => locate(original.id)}>
              <History size={13} />
              <span>{original.withheld ? original.fact : original.text}</span>
              <ChevronRight size={13} />
            </button>
          )}
          <p>{request.text}</p>
          {receipt ? (
            <>
              <div className="cr-verified">
                <strong>
                  <ShieldCheck size={14} />
                  程序核对结果
                </strong>
                {receipt.fact}
              </div>
              {!receipt.withheld ? (
                <p className="cr-view">成员意见 · {receipt.text}</p>
              ) : (
                <p className="cr-view">成员意见未通过依据检查，仅显示核查记录。</p>
              )}
            </>
          ) : (
            <p className="cr-view">
              {
                (
                  {
                    queued: '分支完成后会自动重新检索。',
                    running: '正在比对推理批次、来源记录和实验草稿。',
                    paused: '继续研究后会从此处复核。',
                    cancelled: '已中断或版本发生变化，未将旧结果应用到新版本。',
                    error: '保留本次请求，请重试模型决策。',
                  } as Record<string, string>
                )[status]
              }
            </p>
          )}
          {receipt && before && after && (
            <div className="cr-outcome">
              <span>
                上次建议{' '}
                <b>
                  {before.branch} · R{before.revision}
                </b>
              </span>
              <ArrowRight size={13} />
              <span>
                复核后{' '}
                <b>
                  {after.branch} · R{after.revision}
                </b>
              </span>
            </div>
          )}
          <footer>
            {current && (
              <button onClick={() => inspect(request.branch!)}>
                查看分支依据
                <ArrowUpRight size={12} />
              </button>
            )}
            {original && reviewable(project, original) && (
              <button onClick={() => review(original.id)}>
                <RotateCcw size={12} />
                再次复核
              </button>
            )}
          </footer>
        </section>
      ))}
      {currentBranches.length > 0 && <div className="cr-more">当前可复核的分支</div>}
      {currentBranches.map((m) => (
        <button key={m.id} data-id={m.branch} className="cr-candidate" onClick={() => review(m.id)}>
          <b>{m.branch}</b>
          <span>
            {speakerName(c, m.speaker)}
            <small>{m.fact}</small>
          </span>
          <ChevronRight size={14} />
        </button>
      ))}
    </div>
  );
}
