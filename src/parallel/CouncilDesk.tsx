import { useState, useRef, useLayoutEffect } from 'react';
import {
  ArrowDown,
  ArrowUpRight,
  CheckCheck,
  ChevronRight,
  CircleAlert,
  GitFork,
  MessageCircle,
  Reply,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { measures, type Member, type Council, type Statement } from './council-types';
import type { ParallelProject } from './types';
import { formula } from './council-policy';
import { speakerName } from './council';
import { providerName } from './guidance';
import { useParallel } from './engine';
import { branchStatus } from './metrics';
import { BallotStrip, verdictLabels } from './Arbitration';
import './council.css';
import { ReviewLog } from './ReviewRequest';
import { reviewable, reviewThreads } from './objections';

export const stagesOfSpeech = {
  propose: '提案',
  challenge: '质疑',
  verify: '复核',
  decide: '建议',
  respond: '回应',
  user: '参与',
};
const checkNames = { match: '来源一致', gap: '证据缺口', conflict: '记录冲突' };
const phaseLabel = {
  design: '组建研究组',
  research: '独立研究',
  discussion: '交叉讨论',
  review: '复盘',
  decision: '权衡结论',
  complete: '讨论回顾',
};
export function discussionText(c: Council) {
  const md = (text: string) => text.replace(/[\\`*_{}\[\]()<>!|#]/g, '\\$&');
  return [
    '## 研究分工',
    ...(c.seats ? c.seats.map((s) => s.slot + ' · ' + speakerName(c, s.slot) + ' · ' + md(s.model)) : []),
    ...c.members.map((m) => m.role + ' · ' + m.strategy + ' · ' + formula(m) + '。' + md(m.brief)),
    '## 讨论记录（含本标签页发言）',
    ...c.messages.map((m) =>
      [
        m.at,
        m.reviewOf ? (m.phase === 'user' ? '指定复核' : '复核回执') : stagesOfSpeech[m.phase],
        m.withheld ? '系统保留说明' : '',
        m.replyTo ? '关联发言 #' + (1 + c.messages.findIndex((origin) => origin.id === m.replyTo)) : '',
        speakerName(c, m.speaker),
        m.model,
        m.target ? '回应 ' + speakerName(c, m.target) : '',
        md(m.text),
        m.fact && md(m.fact),
        m.verification && checkNames[m.verification],
      ]
        .filter(Boolean)
        .join(' · '),
    ),
  ];
}
export function ResearchFormula({ member: m }: { member: Member }) {
  return (
    <div className="cv-formula" data-role={m.id}>
      <b>{m.strategy}</b>
      <div>
        <i style={{ width: m.weight + '%' }} />
      </div>
      <small>
        <span>
          {measures[m.primary]} {m.weight}%
        </span>
        <span>
          {measures[m.secondary]} {100 - m.weight}%
        </span>
      </small>
    </div>
  );
}
export function TeamComposer({
  c,
  selected,
  reply,
  changeMember,
  onCancel,
}: {
  c: Council;
  selected?: string;
  reply?: Statement;
  changeMember: (id?: string) => void;
  onCancel: () => void;
}) {
  return (
    <>
      <label className="cv-destination" data-role={selected}>
        <Users size={15} />
        <select
          value={selected || ''}
          aria-label="发言对象"
          onChange={(e) => changeMember(e.target.value || undefined)}
        >
          <option value="">研究组</option>
          {c.members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.role}
            </option>
          ))}
        </select>
      </label>
      {reply && (
        <button className="cv-quote" type="button" onClick={onCancel} title="取消引用" aria-label="取消引用">
          <Reply size={13} />
          <span>
            回复 {speakerName(c, reply.speaker)} · {reply.text}
          </span>
          <X size={12} />
        </button>
      )}
    </>
  );
}

interface Props {
  arbitrate: () => void;
  review: (id: string) => void;
  showReviews: boolean;
  setReviews: (value: boolean) => void;
  project: ParallelProject;
  selected?: string;
  pick: (id?: string) => void;
  join: (member?: string, reply?: Statement) => void;
  inspect: (branch: string) => void;
  decisions: () => void;
  fork: (id: string, member: string) => void;
}
export function CouncilDesk({
  arbitrate,
  review,
  showReviews,
  setReviews,
  project,
  selected,
  pick,
  join,
  inspect,
  decisions,
  fork,
}: Props) {
  const c = project.council!,
    d = project.director!;
  const requests = reviewThreads(project);
  const [profiles, setProfiles] = useState(false);
  const [detached, setDetached] = useState(false);
  const feed = useRef<HTMLDivElement>(null);
  const speaker = c.members.find((m) => m.id === c.speaking);
  const member = c.members.find((m) => m.id === selected);
  const recommendation = d.recommendation;
  const atBottom = useRef(true);
  const showMembers = !showReviews && (profiles || (!c.messages.length && c.members.length > 0));
  const joins = c.agenda.filter((t) => t.phase === 'respond').length;
  function bottom() {
    const el = feed.current;
    if (el) el.scrollTop = el.scrollHeight;
    atBottom.current = true;
    setDetached(false);
  }
  useLayoutEffect(() => {
    if (feed.current && showReviews) {
      feed.current.scrollTop = 0;
      return;
    }
    if (feed.current && !showMembers && atBottom.current) feed.current.scrollTop = feed.current.scrollHeight;
  }, [showMembers, showReviews, c.messages.length, c.speaking, selected, d.message, c.stage]);
  const showAll = () => {
    setReviews(false);
    setProfiles(false);
    atBottom.current = true;
    setDetached(false);
  };
  return (
    <div className="cv-desk" data-stage={c.stage}>
      <header className="cv-head">
        <div>
          <strong>
            {c.pool?.pending && d.phase === 'reviewing'
              ? '独立复核中'
              : c.ballot && d.phase !== 'error' && d.phase !== 'paused' && !showReviews
                ? verdictLabels[c.ballot.phase]
                : d.phase === 'paused'
                  ? '讨论已暂停'
                  : d.phase === 'error'
                    ? '讨论待恢复'
                    : d.phase === 'stopped'
                      ? '已停止'
                      : showReviews
                        ? '复核记录'
                        : phaseLabel[c.stage]}
          </strong>
          <small>
            {providerName(project)}
            {c.cycle ? ' · 第 ' + c.cycle + ' 轮' : ''}
          </small>
        </div>
        {!!c.members.length && (
          <button
            className="ps-button"
            aria-pressed={profiles}
            onClick={() => {
              if (profiles) showAll();
              else {
                setReviews(false);
                setProfiles(true);
              }
            }}
          >
            <Users size={14} />
            {profiles ? '回到讨论' : c.members.length + ' 人分工'}
          </button>
        )}
        {!!c.members.length && (
          <button
            className="ps-button cr-show"
            aria-label="复核记录"
            aria-pressed={showReviews}
            onClick={() => {
              setProfiles(false);
              setReviews(!showReviews);
              atBottom.current = true;
              setDetached(false);
            }}
          >
            <ShieldCheck size={13} />
            {showReviews ? '回到讨论' : '复核' + (requests.length ? ' ' + requests.length : '')}
          </button>
        )}
      </header>
      {c.ballot && !profiles && !showReviews && <BallotStrip p={project} open={arbitrate} />}
      {!!d.message && (
        <div className="ps-error" role="alert">
          <CircleAlert size={15} />
          {d.message}
        </div>
      )}
      {d.phase === 'error' && (
        <button className="ps-button" onClick={() => useParallel.getState().retryDecision()}>
          <RotateCcw size={14} />
          重试本次决策
        </button>
      )}
      {recommendation && !profiles && (
        <button className="cv-winner" onClick={decisions} data-id={recommendation.id}>
          <Sparkles size={15} />
          <span>
            优先评审 {recommendation.id} · {project.branches.find((b) => b.id === recommendation.id)?.name}
          </span>
          <ChevronRight size={15} />
        </button>
      )}
      {member && !showMembers && !showReviews && (
        <div className="cv-selected" data-role={member.id}>
          <span>
            {member.role} · {member.strategy}
          </span>
          <button onClick={() => pick(undefined)} aria-label="取消聚焦">
            <X size={14} />
          </button>
        </div>
      )}
      <div
        className="cv-feed"
        ref={feed}
        key={showReviews ? 'reviews' : showMembers ? 'profiles' : 'feed'}
        onScroll={(e) => {
          const node = e.currentTarget;
          atBottom.current = node.scrollHeight - node.scrollTop - node.clientHeight < 42;
          setDetached(!atBottom.current);
        }}
      >
        {!c.members.length && !d.message && (
          <div className="cv-wait">
            <div>
              <Users size={27} />
            </div>
            <strong>按研究目标分工</strong>
            <p>{project.goal.text}</p>
            <span>拟定角色与职责 · 设计评价指标和权重</span>
          </div>
        )}
        {showMembers &&
          c.members.map((m) => {
            const assigned = project.branches.filter((b) => b.author === m.id);
            const parent = project.branches.find(
              (b) => b.author !== m.id && !b.disposition && b.run.status !== 'stopped',
            );
            return (
              <section className="cv-profile" key={m.id} data-role={m.id} data-focus={member === m}>
                <header>
                  <button
                    type="button"
                    onClick={() => {
                      pick(m.id);
                      if (c.messages.length) showAll();
                    }}
                  >
                    <b>{m.id.slice(-1)}</b>
                    {m.role}
                  </button>
                  <button
                    aria-label={'向' + m.role + '提问'}
                    title="向这位成员提问"
                    onClick={() => {
                      showAll();
                      join(m.id);
                    }}
                  >
                    <MessageCircle size={15} />
                  </button>
                </header>
                {c.seats && (
                  <div className="mv-model">
                    {m.id} · {c.seats.find((s) => s.slot === m.id)?.model}
                  </div>
                )}
                <p>{m.brief}</p>
                {assigned
                  .filter((b) => b.independent)
                  .map((b) => (
                    <div key={b.id} className="mv-point">
                      独立初选 {b.id} · 候选 {b.independent!.index} · {b.independent!.model}
                      <p>{b.independent!.text}</p>
                    </div>
                  ))}
                <ResearchFormula member={m} />
                <footer>
                  {assigned.map((b) => (
                    <button key={b.id} onClick={() => inspect(b.id)}>
                      {b.id} · {branchStatus(b)}
                      <ArrowUpRight size={12} />
                    </button>
                  ))}
                  {parent && project.branches.length < d.budget && d.phase !== 'stopped' && (
                    <button title={'从 ' + parent.id + ' 衍生新路径'} onClick={() => fork(parent.id, m.id)}>
                      <GitFork size={12} />从 {parent.id} 衍生
                    </button>
                  )}
                </footer>
              </section>
            );
          })}
        {showReviews && (
          <ReviewLog
            project={project}
            review={review}
            inspect={inspect}
            locate={(id) => {
              showAll();
              requestAnimationFrame(() => {
                const row = document.getElementById('comment-' + id);
                if (row && feed.current) {
                  feed.current.scrollTop = row.offsetTop - 6;
                  row.focus({ preventScroll: true });
                }
              });
            }}
          />
        )}
        {!showMembers && !showReviews && (
          <div role="log" aria-label="多角色讨论" aria-live="polite">
            {c.messages.map((m, i) => {
              const ref = m.replyTo ? c.messages.find((x) => x.id === m.replyTo) : undefined;
              const live = project.branches.find((b) => b.id === m.branch && b.run.revision === m.revision);
              return (
                <article
                  tabIndex={-1}
                  key={m.id}
                  id={'comment-' + m.id}
                  data-role={m.speaker}
                  data-kind={m.phase}
                  data-requested={!!m.reviewOf}
                  data-withheld={!!m.withheld}
                  data-focus={member?.id === m.speaker}
                >
                  {i > 0 && c.messages[i - 1].cycle !== m.cycle && (
                    <div className="cv-break">第 {m.cycle} 轮</div>
                  )}
                  <div className="cv-who">
                    <button onClick={() => pick(m.speaker === 'user' ? undefined : m.speaker)}>
                      {speakerName(c, m.speaker)}
                    </button>
                    <span>
                      {m.reviewOf ? (m.phase === 'user' ? '指定复核' : '复核回执') : stagesOfSpeech[m.phase]}
                    </span>
                    <time>{new Date(m.at).toLocaleTimeString('zh-CN', { hour12: false })}</time>
                    {reviewable(project, m) && (
                      <button
                        type="button"
                        className="cr-flag"
                        title="提出异议"
                        aria-label={'复核第' + (i + 1) + '条发言'}
                        onClick={() => review(m.id)}
                      >
                        <ShieldCheck size={14} />
                      </button>
                    )}
                    {m.phase !== 'user' && (
                      <button
                        aria-label={'回复' + speakerName(c, m.speaker) + '第' + (i + 1) + '条发言'}
                        title="回复此发言"
                        onClick={() => join(m.speaker, m)}
                      >
                        <Reply size={14} />
                      </button>
                    )}
                  </div>
                  {m.model && (
                    <div className="mv-model">
                      {m.speaker} · {m.model}
                    </div>
                  )}
                  {ref && (
                    <button
                      className="cv-ref"
                      title={ref.text}
                      onClick={() => {
                        const row = document.getElementById('comment-' + ref.id);
                        if (row && feed.current) {
                          feed.current.scrollTop = row.offsetTop - 6;
                          row.focus({ preventScroll: true });
                        }
                      }}
                    >
                      ↳ {speakerName(c, ref.speaker)} · {ref.text}
                    </button>
                  )}
                  <p>
                    {m.withheld && <strong>系统提示 · </strong>}
                    {m.text}
                  </p>
                  {m.fact && (
                    <button
                      disabled={!live}
                      className="cv-fact"
                      data-verified={m.verification}
                      onClick={() => live && inspect(live.id)}
                    >
                      {m.verification ? <ShieldCheck size={14} /> : <CheckCheck size={14} />}
                      <span>
                        {m.verification && <b>{checkNames[m.verification]} · </b>}
                        {m.fact}
                        {m.branch && !live ? ' · 历史版本' : ''}
                      </span>
                      {live && <ArrowUpRight size={12} />}
                    </button>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </div>
      {detached && !showMembers && !showReviews && (
        <button className="ps-button cv-latest" onClick={bottom}>
          <ArrowDown size={13} />
          最新发言
        </button>
      )}
      <div className="cv-tail" data-role={speaker?.id}>
        <span>
          {speaker ? (
            <>
              <i />
              {speaker.role} 正在{stagesOfSpeech[c.agenda[0]?.phase ?? 'respond']}
            </>
          ) : joins ? (
            joins + ' 条发言等待回应'
          ) : d.phase === 'complete' ? (
            c.ballot?.phase === 'split' ? (
              '可继续提问或复核发言'
            ) : (
              '本轮结束，可继续提问'
            )
          ) : d.phase === 'paused' ? (
            '继续任务后回应'
          ) : (
            '共 ' + c.messages.length + ' 条发言'
          )}
        </span>
        <button
          type="button"
          className="ps-button"
          disabled={d.phase === 'stopped'}
          onClick={() => {
            showAll();
            join(selected);
          }}
        >
          <MessageCircle size={14} />
          {member ? '向此成员提问' : '参与讨论'}
        </button>
      </div>
    </div>
  );
}
