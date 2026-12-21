import { ReviewReceipts } from './PoolTeam';
import { useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronRight,
  MessagesSquare,
  Network,
  Scale,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import { Modal } from '../components/ui/Modal';
import { useParallel } from './engine';
import { coverage } from './metrics';
import { choicesFor } from './multi';
import { reviewable } from './objections';
import { speakerName } from './council';
import type { ParallelProject } from './types';
import type { Ballot, Council, SeatRef } from './council-types';
import './arbitration.css';

export const verdictLabels = {
  voting: '独立投票中',
  split: '等待你裁决',
  unanimous: '成员一致',
  ruled: '已人工裁决',
};
export function ballotText(c: Council) {
  const b = c.ballot;
  if (!b) return '';
  const rows = b.votes.map(
    (v) =>
      v.speaker +
      ' · ' +
      speakerName(c, v.speaker) +
      '（' +
      v.model +
      '）→ ' +
      v.branch +
      ' · R' +
      v.revision +
      '\n' +
      v.text +
      '\n' +
      v.fact,
  );
  return [
    c.pool?.pending
      ? '主研已投票，' + c.pool.pending.id + ' 正在独立复核。'
      : verdictLabels[b.phase] + (b.winner ? ' · ' + b.winner : ''),
    ...rows,
    ...(c.pool?.reviews ?? []).map(
      (r) => '独立复核 ' + r.id + ' · ' + r.model + ' → ' + r.branch + '。' + r.text + ' ' + r.fact,
    ),
    b.reason ? '裁决理由 · ' + b.reason : '',
    b.phase === 'split' ? '不同意见尚未裁决，当前没有自动推荐。' : '',
  ]
    .filter(Boolean)
    .join('\n');
}
export function FleetEntry({ seats, open }: { seats: SeatRef[]; open: () => void }) {
  return (
    <button
      className="mv-entry"
      type="button"
      onClick={open}
      aria-label="成员模型"
      data-multiple={!!seats.length}
    >
      <span className="mv-entry-icon">
        <Network size={18} />
      </span>
      <span>
        <b>
          成员模型 <span>{seats.length ? seats.length + ' 个独立连接' : '共用模型'}</span>
        </b>
        <small title={seats.map((s) => s.model).join(' · ')}>
          {seats.length ? seats.map((s) => s.model).join(' · ') : '为每位成员配置内网地址和 API Key'}
        </small>
      </span>
      <SlidersHorizontal size={15} />
    </button>
  );
}
export function BallotStrip({ p, open }: { p: ParallelProject; open: () => void }) {
  const c = p.council!,
    ballot = c.ballot;
  if (!ballot) return null;
  const { phase, votes } = ballot;
  return (
    <button
      className="mv-strip"
      type="button"
      data-state={phase}
      onClick={open}
      disabled={phase === 'voting'}
      aria-label={phase === 'split' ? '查看分歧与裁决' : '查看成员投票'}
    >
      <Scale size={17} />
      <strong>
        {c.pool?.pending
          ? '查看复核进展'
          : phase === 'voting' && p.director?.phase === 'error'
            ? '投票中断'
            : phase === 'voting' && p.director?.phase === 'paused'
              ? '投票暂停'
              : phase === 'split'
                ? '查看分歧与裁决'
                : phase === 'voting'
                  ? verdictLabels[phase]
                  : '查看成员投票'}
      </strong>
      {phase === 'voting' ? (
        <small>全部提交后公开</small>
      ) : (
        <div>
          {votes.map((v) => (
            <span key={v.speaker} data-id={v.branch} title={v.speaker + ' · ' + v.model + ' → ' + v.branch}>
              {v.branch}
            </span>
          ))}
        </div>
      )}
      {phase !== 'voting' && <ChevronRight size={15} />}
    </button>
  );
}
interface Props {
  project: ParallelProject;
  ballot: Ballot;
  initial?: string;
  close: () => void;
  draft?: string;
  review: (id: string) => void;
  inspect: (id: string, selection: string, reason: string) => void;
  finish: (id: string) => void;
}
export function Arbitration({ project, ballot, initial, close, inspect, finish, draft, review }: Props) {
  const [selection, select] = useState(initial ?? '');
  const [reason, setReason] = useState(draft ?? '');
  const [error, setError] = useState('');
  const options = choicesFor(project),
    c = project.council!,
    pending = ballot.phase === 'split';
  const stale = c.ballot !== ballot;
  const selected = options.find((o) => o.id === selection);
  const ready = !!selected && !!reason.trim() && !stale && !c.agenda.length && !c.pool?.pending;
  const commit = () => {
    if (!ready) return;
    try {
      useParallel.getState().arbitrate(ballot, selection, reason);
      finish(selection);
    } catch (e) {
      setError(e instanceof Error ? e.message : '票面已变化，请重新查看。');
    }
  };
  return (
    <Modal
      open
      onClose={close}
      title={pending ? '研究分歧裁决' : '成员表决记录'}
      className="ps-dialog mv-dialog"
      description={
        pending
          ? '成员选择了不同分支。核对各自的依据和取舍后，由你决定优先评审的路线。'
          : '独立选路后，成员交换意见并复查来源。所有选票在收齐后同时公开。'
      }
    >
      {stale ? (
        <div role="alert" className="ps-error">
          当前版本或票面已变化，请关闭后查看最新结果。
        </div>
      ) : (
        <>
          <div className="mv-tally">
            <span>
              <MessagesSquare size={15} /> {ballot.votes.length} 位成员 ·{' '}
              {new Set(ballot.votes.map((v) => v.branch)).size} 种主研选择
              {c.pool?.reviews.length ? ' · ' + c.pool.reviews.length + ' 份独立复核' : ''}
            </span>
            <b>
              {project.goal.target.name} · 第 {c.cycle} 轮
            </b>
          </div>
          <div className="mv-opinions">
            {ballot.votes.map((v) => {
              const first = project.branches.find(
                (b) => b.author === v.speaker && !b.parentId && b.independent,
              );
              const claim = c.messages
                .slice()
                .reverse()
                .find(
                  (m) =>
                    m.speaker === v.speaker &&
                    m.branch === v.branch &&
                    m.revision === v.revision &&
                    m.cycle === c.cycle &&
                    reviewable(project, m),
                );
              return (
                <article
                  key={v.speaker}
                  data-role={v.speaker}
                  aria-label={v.speaker + ' · ' + speakerName(c, v.speaker) + ' 的选票'}
                >
                  <header>
                    <b>{v.speaker}</b>
                    <strong>{speakerName(c, v.speaker)}</strong>
                    <ArrowRight size={13} />
                    <span data-id={v.branch}>
                      {v.branch} · 第 {v.revision} 版
                    </span>
                  </header>
                  <small title={v.model}>{v.model}</small>
                  {first?.independent && (
                    <details>
                      <summary>
                        初选 {first.id} · 候选 {first.independent.index}
                      </summary>
                      <p>
                        {first.independent.model} · {first.independent.text}
                      </p>
                    </details>
                  )}
                  <p>{v.text}</p>
                  <div className="mv-links">
                    <button type="button" onClick={() => inspect(v.branch, selection, reason)}>
                      查看 {v.branch} 的依据
                      <ArrowUpRight size={13} />
                    </button>
                    {claim && pending && (
                      <button
                        type="button"
                        onClick={() => review(claim.id)}
                        title={claim.fact}
                        aria-label={'复核 ' + v.speaker + ' 关于分支 ' + v.branch + ' 的发言'}
                      >
                        <ShieldCheck size={13} />
                        复核发言
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
          <ReviewReceipts c={c} />
          <div className="mv-heading">
            <Scale size={16} />
            {pending ? '选择优先评审的分支' : verdictLabels[ballot.phase]}{' '}
            {ballot.winner && ' · ' + ballot.winner}
            <small>已排除来源冲突的版本</small>
          </div>
          <div className="mv-options">
            {options.map((b) => {
              const r = b.run.ranking!.chosen!,
                proof = coverage(b.run);
              const chosen = (pending ? selection : ballot.winner) === b.id;
              return (
                <button
                  type="button"
                  key={b.id}
                  className="mv-option"
                  aria-label={'选择分支 ' + b.id}
                  aria-pressed={chosen}
                  disabled={!pending}
                  data-id={b.id}
                  onClick={() => select(b.id)}
                >
                  <span className="mv-initial">{b.id}</span>
                  <span>
                    <strong>
                      {b.name} · 第 {b.run.revision} 版
                    </strong>
                    <small>
                      {r.steps} 步 · {r.score} 分 · {b.run.result?.model?.stock ? '库命中' : '可得性'}{' '}
                      {r.availability}%
                    </small>
                  </span>
                  <span>
                    <b>
                      {proof.exact}/{proof.total} 步结构匹配
                    </b>
                    <small>
                      {proof.offline ? '检索不完整' : proof.papers + ' 篇题录 · ' + proof.patents + ' 件专利'}
                    </small>
                  </span>
                  <em>{ballot.votes.filter((v) => v.branch === b.id).length} 票</em>
                  <i>{chosen && <Check size={13} />}</i>
                </button>
              );
            })}
          </div>
          {pending ? (
            <label className="mv-reason">
              裁决理由 <small>{reason.length} / 240</small>
              <textarea
                aria-label="裁决理由"
                placeholder="记录优先考虑的依据、接受的取舍或仍需补查的内容"
                rows={2}
                maxLength={240}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
          ) : (
            ballot.reason && <p className="mv-saved">研究者裁决 · {ballot.reason}</p>
          )}
          {error && (
            <div role="alert" className="ps-error">
              {error}
            </div>
          )}
          <footer>
            <p>
              <ShieldCheck size={15} />
              {c.agenda.length
                ? '成员正在回应，请稍后确认。'
                : '仅记录评审意见。不会自动采用路线或提交实验。'}
            </p>
            <button className="ps-button" onClick={close}>
              {pending ? '暂不裁决' : '关闭'}
            </button>
            {pending && (
              <button disabled={!ready} className="ps-button ps-primary" onClick={commit}>
                确认裁决{selected ? ' · ' + selected.id : ''}
              </button>
            )}
          </footer>
        </>
      )}
    </Modal>
  );
}
