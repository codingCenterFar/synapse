import { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  CircleDashed,
  MessagesSquare,
  Orbit,
  Pause,
  Pin,
  Plus,
  Radar,
  Scale,
  ShieldCheck,
  SlidersHorizontal,
  UserRoundCog,
  X,
} from 'lucide-react';
import { profileLabel as poolLabel } from './ability-routing';
import { activeCount, availableGuests, type PoolControl } from './pool-review';
import type { ParallelProject } from './types';
import type { Council } from './council-types';
import { useParallel } from './engine';
import './pool-team.css';
const outcomes = { gap: '存在缺口', match: '来源一致', conflict: '记录冲突' };
export function poolReport(c: Council) {
  const pool = c.pool!;
  return [
    ...pool.events,
    ...pool.reviews.map(
      (r) =>
        r.id +
        ' · ' +
        r.model +
        ' → ' +
        r.branch +
        ' 第 ' +
        r.revision +
        ' 版 · ' +
        outcomes[r.verification] +
        '。' +
        r.text +
        ' ' +
        r.fact,
    ),
  ].join('\n');
}
export function PoolNotice({ project, open }: { project: ParallelProject; open: (id?: string) => void }) {
  const c = project.council!,
    pool = c.pool!,
    invite = pool.pending,
    latest = pool.reviews.at(-1);
  const label = invite
    ? project.director?.phase === 'paused'
      ? '复核已暂停'
      : project.director?.phase === 'error'
        ? '复核中断'
        : '正在复核'
    : latest
      ? outcomes[latest.verification]
      : pool.phase === 'forming'
        ? '选择主研人数'
        : pool.phase === 'designing'
          ? '设计角色分工'
          : '查看组队依据';
  const detail = invite
    ? invite.id + ' · ' + invite.reason
    : latest
      ? latest.id + ' · ' + latest.model + ' → ' + latest.branch + ' · ' + latest.text
      : pool.core.length
        ? pool.core.join(' · ') + ' 主研 · ' + availableGuests(pool).length + ' 位可复核'
        : pool.chair + ' 主持 · ' + pool.entries.filter((e) => e.enabled).length + ' 个可用模型';
  return (
    <button
      type="button"
      aria-label="查看组队依据"
      className="pt-notice"
      data-busy={!!invite}
      title={detail}
      onClick={() => open(invite?.id ?? latest?.id)}
    >
      <Radar size={17} />
      <span>
        <b>{label}</b>
        <small>{detail}</small>
      </span>
      <ChevronRight size={14} />
    </button>
  );
}
export function ReviewReceipts({ c }: { c: Council }) {
  const pool = c.pool;
  if (!pool) return null;
  if (!pool.pending && !pool.reviews.length) return null;
  return (
    <div className="pt-receipts">
      {pool.pending && (
        <p className="pt-guest-status" role="status">
          <Orbit size={15} />
          {pool.pending.id} 正在独立复核，结果返回或撤回邀请后可裁决。
        </p>
      )}
      {pool.reviews.map((r) => (
        <article key={r.id} className="pt-receipt" data-result={r.verification} data-guest={r.id}>
          <header>
            <ShieldCheck size={14} />
            <b>独立复核 · {r.id}</b>
            <span>{outcomes[r.verification]}</span>
          </header>
          <strong>
            {r.model} → {r.branch} · 第 {r.revision} 版
          </strong>
          <p>{r.text}</p>
          <small>{r.fact}</small>
        </article>
      ))}
    </div>
  );
}
type Props = {
  project: ParallelProject;
  focus: string;
  select: (id: string) => void;
  setup: () => void;
  close: () => void;
  vote: () => void;
  join: (id: string) => void;
};
export function PoolTeam({ project, focus, select, setup, close, vote, join }: Props) {
  const c = project.council!,
    d = project.director!,
    pool = c.pool!;
  const [error, fail] = useState(''),
    [swap, setSwap] = useState('');
  const all = pool.entries.filter((e) => e.enabled);
  const current =
    all.find((e) => e.id === focus) ??
    all.find((e) => e.id === (pool.pending?.id ?? pool.reviews.at(-1)?.id ?? pool.chair))!;
  const id = current.id,
    index = pool.core.indexOf(id),
    member = c.members[index],
    isGuest = index === -1;
  const excluded = pool.excluded.includes(id),
    pinned = pool.pinned.includes(id),
    waiting = pool.waiting.includes(id),
    invited = pool.pending?.id === id;
  const receipt = pool.reviews.find((r) => r.id === id);
  const inactive = !c.members.length || d.phase === 'stopped';
  const act = (cmd: PoolControl) => {
    try {
      useParallel.getState().managePool(cmd);
      fail('');
    } catch (e) {
      fail((e as Error).message);
    }
  };
  const replacement = availableGuests(pool).filter((e) => e.id !== pool.pending?.id);
  const replace = () => {
    try {
      useParallel.getState().updatePool(pool.entries, { position: index, id: swap });
      select(swap);
      setSwap('');
      fail('');
    } catch (e) {
      fail((e as Error).message);
    }
  };
  const state = (key: string) => {
    const i = pool.core.indexOf(key);
    return i >= 0
      ? i === 0
        ? '主持'
        : c.members[i].role
      : pool.pending?.id === key
        ? '独立复核'
        : pool.excluded.includes(key)
          ? '暂停邀请'
          : pool.waiting.includes(key)
            ? '待复核'
            : pool.pinned.includes(key)
              ? '常驻复核'
              : pool.reviews.some((r) => r.id === key)
                ? '已复核 · 待命'
                : key === pool.chair
                  ? '主持'
                  : '待命';
  };
  return (
    <div className="pt-team" data-focus={id}>
      <header>
        <button type="button" aria-label="返回讨论" className="ps-button" onClick={close}>
          <ArrowLeft size={15} />
        </button>
        <div>
          <b>研究团队</b>
          <small>
            {activeCount(pool)} 位在组 · {all.length} 个模型
          </small>
        </div>
        <button type="button" className="ps-button" onClick={setup} title="配置连接将暂停正在运行的研究">
          <SlidersHorizontal size={14} />
          模型池
        </button>
      </header>
      <div className="pt-scroll">
        <div className="pt-auto">
          <Orbit size={17} />
          <span>
            <b>自动邀请复核</b>
            <small>分歧或证据不足时，加邀一位待命成员</small>
          </span>
          <button
            role="switch"
            type="button"
            aria-label="自动邀请复核"
            aria-checked={pool.auto}
            disabled={inactive}
            onClick={() => act({ kind: 'auto', value: !pool.auto })}
          >
            <i />
          </button>
        </div>
        <section className="pt-list" aria-label="团队成员">
          {all.map((e) => {
            const i = pool.core.indexOf(e.id);
            return (
              <button
                type="button"
                key={e.id}
                data-role={i >= 0 ? 'R' + (i + 1) : 'user'}
                data-running={pool.pending?.id === e.id || (i >= 0 && c.speaking === 'R' + (i + 1))}
                aria-label={'团队成员 ' + e.id}
                aria-pressed={id === e.id}
                title={e.model + ' · ' + poolLabel(e)}
                onClick={() => {
                  select(e.id);
                  fail('');
                  setSwap('');
                }}
              >
                <b>{e.id}</b>
                <span>
                  <strong>{e.model}</strong>
                  <small>{state(e.id)}</small>
                </span>
              </button>
            );
          })}
        </section>
        <article className="pt-detail" key={id}>
          <header>
            <UserRoundCog size={16} />
            <strong>
              {id} · {current.model}
            </strong>
          </header>
          <p>{poolLabel(current)}</p>
          {member && (
            <>
              <b>
                {member.role} · {member.strategy}
              </b>
              <p>{pool.reasons[index]}</p>
            </>
          )}
          {invited && <p role="status">{pool.pending!.reason}</p>}
          {receipt && (
            <>
              <b>
                已复核 {receipt.branch} · 第 {receipt.revision} 版
              </b>
              <p>{receipt.text}</p>
            </>
          )}
          {!inactive && (
            <div className="pt-controls">
              {isGuest ? (
                excluded ? (
                  <button className="ps-button" onClick={() => act({ kind: 'allow', id })}>
                    恢复待命
                  </button>
                ) : (
                  <>
                    {!receipt && !invited && !waiting && c.ballot?.phase !== 'ruled' && (
                      <button className="ps-button ps-primary" onClick={() => act({ kind: 'invite', id })}>
                        <Plus size={13} />
                        邀请复核
                      </button>
                    )}
                    {!pinned && (
                      <button className="ps-button" onClick={() => act({ kind: 'pin', id })}>
                        <Pin size={13} />
                        留组复核
                      </button>
                    )}
                    {(invited || waiting || pinned) && (
                      <button className="ps-button" onClick={() => act({ kind: 'release', id })}>
                        <X size={13} />
                        {invited || waiting ? '撤回邀请' : '解除常驻'}
                      </button>
                    )}
                    <button className="ps-button" onClick={() => act({ kind: 'exclude', id })}>
                      <Pause size={13} />
                      暂停邀请
                    </button>
                  </>
                )
              ) : (
                <>
                  <button className="ps-button" onClick={() => join(member.id)}>
                    <MessagesSquare size={13} />
                    向成员提问
                  </button>
                  {!!replacement.length && (
                    <select aria-label="更换主研成员" value={swap} onChange={(e) => setSwap(e.target.value)}>
                      <option value="">更换主研成员</option>
                      {replacement.map((e) => (
                        <option key={e.id} value={e.id}>
                          {e.id} · {e.model}
                        </option>
                      ))}
                    </select>
                  )}
                  {swap && (
                    <>
                      <p>换人会暂停研究并撤回表决。继续后重跑该席位未锁定的分支。</p>
                      <button className="ps-button" onClick={replace}>
                        确认由 {swap} 接替
                      </button>
                    </>
                  )}
                </>
              )}
            </div>
          )}
          {isGuest && !excluded && (
            <small>临时复核后自动返回待命。常驻成员每轮复核一次，意见单列，不计入主研票数。</small>
          )}
        </article>
        {error && (
          <p role="alert" className="ps-error">
            {error}
          </p>
        )}
        {d.message && <p className="ps-error">{d.message}</p>}
        {d.phase === 'error' && (
          <button className="ps-button" onClick={() => useParallel.getState().retryDecision()}>
            重试本次决策
          </button>
        )}
        <ReviewReceipts c={c} />
        <h3>
          <CircleDashed size={14} />
          组队记录
        </h3>
        <ol>
          {pool.events
            .slice()
            .reverse()
            .map((e, i) => (
              <li key={i}>{e}</li>
            ))}
        </ol>
      </div>
      <footer>
        {d.phase === 'paused' ? (
          <button className="ps-button ps-primary" onClick={() => useParallel.getState().resume()}>
            继续研究
            <ArrowRight size={14} />
          </button>
        ) : c.ballot && c.ballot.phase !== 'voting' && !pool.pending ? (
          <button className="ps-button ps-primary" onClick={vote}>
            <Scale size={14} />
            {c.ballot.phase === 'split' ? '查看分歧与裁决' : '查看成员投票'}
          </button>
        ) : (
          <button className="ps-button" onClick={close}>
            <Check size={14} />
            回到讨论
          </button>
        )}
      </footer>
    </div>
  );
}
