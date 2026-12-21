import {
  CheckCheck,
  CircleAlert,
  Clock3,
  ScanSearch,
  ShieldCheck,
  MessageCirclePlus,
  Orbit,
  Scale,
  Vote,
  CircleDot,
  Radio,
  Send,
  Spline,
  TriangleAlert,
  Users,
} from 'lucide-react';
import type { CSSProperties } from 'react';
import { profileFor, topSkills, useProfiles } from './pool-learning';
import { poolSkills } from './pool-types';
import type { PoolProjection } from './spatial-pool';
import type { Council } from './council-types';
import { ballotPaths, type BallotView } from './spatial-ballot';
import { outcomes, signalPaths, type ConferenceActivity, type ConferenceLayout } from './spatial-council';
import './council-arc.css';

type Props = {
  flat: boolean;
  council: Council;
  activity: ConferenceActivity;
  layout: ConferenceLayout;
  onMember?: (id: string) => void;
  onJoin?: () => void;
  board?: BallotView;
  lines?: BallotView;
  onArbitrate?: () => void;
  pool?: PoolProjection;
  onPool?: (id?: string) => void;
  onReview?: (id: string) => void;
};
const badges = [Orbit, Spline, Users, Send];
export function CouncilArc({
  flat,
  council,
  activity,
  layout,
  onMember,
  onJoin,
  onReview,
  board,
  lines,
  onArbitrate,
  pool,
  onPool,
}: Props) {
  const profiles = useProfiles();
  const { source, speaking, selectedIndex, peer, checks, desc, verification } = activity;
  const { table, compact } = layout;
  const Result =
    verification === 'match' ? CheckCheck : verification === 'conflict' ? TriangleAlert : CircleAlert;
  const { statement, original, shortDesc } = activity;
  const mode = lines?.phase;
  const showing = !!mode;
  const review = showing ? undefined : activity.review;
  const selected = selectedIndex >= 0 ? board?.seats[selectedIndex] : undefined;
  const active = council.members[showing ? selectedIndex : source];
  const model = selected ? selected.id + ' · ' + selected.model : '';
  const subject = pool?.reviewer;
  const checking = council.pool?.phase === 'checking';
  const display = subject
    ? subject.id +
      (subject.state === 'failed' ? ' 复核中断' : subject.state === 'paused' ? ' 复核暂停' : ' 独立复核')
    : showing && lines
      ? lines.label
      : desc;
  const extra = subject
    ? subject.model + ' · ' + (council.pool?.pending?.reason ?? '')
    : showing && lines
      ? (model ? model + ' · ' : '') + lines.detail
      : activity.text;
  const canAct =
    !checking &&
    board?.phase === 'split' &&
    !!onArbitrate &&
    !speaking &&
    review !== 'queued' &&
    review !== 'running';
  const icon =
    mode === 'split' || mode === 'ruled'
      ? Scale
      : mode === 'voting' || mode === 'unanimous'
        ? Vote
        : undefined;
  const queued = review === 'queued';
  const running = review === 'running';
  const Icon = subject
    ? ScanSearch
    : (icon ?? (queued ? Clock3 : running ? ScanSearch : review ? Result : Radio));
  const details = [display, extra, review && original?.fact].filter(Boolean).join(' · ');
  const short = !subject && !showing && compact && shortDesc ? shortDesc : display;
  const author = council.members.find((m) => m.id === statement?.speaker);
  const label =
    statement && author ? '指定他人复核' + author.role + '关于分支 ' + statement.branch + ' 的发言' : '';
  const canReview =
    !checking && !!(onReview && statement && author) && !canAct && mode !== 'voting' && mode !== 'assessing';
  const reviewLabel = speaking ? '复核引文' : '指定复核';
  const paths = !flat
    ? []
    : showing && lines
      ? ballotPaths(layout, lines).map(({ actor, points }) => ({ slot: actor, points }))
      : signalPaths(layout, activity);
  return (
    <>
      {flat && (
        <svg className="bc-signals" aria-hidden="true" data-slot={source}>
          {paths.map(({ slot, points: [a, b, c, d] }) => (
            <path
              key={(showing ? 'vote-' : 'turn-') + slot}
              data-slot={showing ? slot : undefined}
              data-ballot-path={showing ? '' : undefined}
              data-signal={showing ? undefined : slot}
              d={`M${a.x} ${a.y} C${b.x} ${b.y} ${c.x} ${c.y} ${d.x} ${d.y}`}
            />
          ))}
        </svg>
      )}
      {table.seats.map(({ x, y, size, width }, i) => {
        const role = council.members[i];
        const assignment = board?.seats[i];
        const poolId = council.pool?.core[i];
        const modelRef = council.pool?.entries.find((entry) => entry.id === poolId);
        const profile = modelRef && profileFor(modelRef, profiles);
        const top = profile && topSkills(profile)[0];
        const observed =
          profile && top ? '已评测 · ' + poolSkills[top] + '调度分 ' + profile.scores[top] : undefined;
        const busy = mode === 'voting' || (mode === 'assessing' && !!assignment?.assessing);
        const supported = assignment?.branch;
        const vote = supported ? (board?.phase === 'ruled' ? '原投 ' : '支持 ') + supported : '';
        const output = [
          poolId,
          assignment?.model,
          observed,
          vote,
          busy ? (mode === 'voting' ? '独立投票中' : '独立推理中') : '',
        ]
          .filter(Boolean)
          .join(' · ');
        const answer = checks.get(role.id);
        const waiting = activity.pendingReviews.has(role.id) && (!speaking || i !== source);
        const status =
          source === i ? (speaking ? '正在' + activity.verb : '最近发言') : i === peer ? '回应对象' : '';
        const summary = waiting
          ? '已收到复核请求'
          : source === i && review
            ? desc
            : answer?.verification
              ? (answer.branch ?? '') + ' ' + outcomes[answer.verification]
              : status;
        const Badge = badges[i];
        return (
          <button
            type="button"
            key={role.id}
            className="bc-seat"
            data-member={role.id}
            data-slot={i}
            data-slim={width < 84}
            data-live={busy || (source === i && speaking)}
            data-seat-model={assignment?.model}
            data-core-id={poolId}
            data-assessed={!!profile || undefined}
            data-vote={supported}
            data-recent={!showing && source === i}
            data-reviewer={source === i ? review : undefined}
            data-review-author={i === peer && !!review}
            data-waiting={waiting}
            data-target={!showing && i === peer}
            aria-pressed={selectedIndex === i}
            aria-label={'聚焦智能体 ' + role.role + ' · ' + role.id}
            aria-description={[output, role.brief, role.strategy, showing ? '' : summary]
              .filter(Boolean)
              .join(' · ')}
            title={[role.role, output, role.brief, role.strategy, showing ? '' : summary]
              .filter(Boolean)
              .join(' · ')}
            onClick={() => onMember?.(role.id)}
            style={{ left: x, top: y, width, '--orb-size': size + 'px' } as CSSProperties}
          >
            <i className="bc-projection">
              <Badge size={Math.min(30, size * 0.62)} aria-hidden="true" />
            </i>
            <span className="bc-label">
              {width > 88 && <small>{role.id}</small>}
              <strong>{role.role}</strong>
              {showing && supported ? (
                <em className="bc-support" data-branch={supported} title={vote}>
                  {supported}
                </em>
              ) : waiting ? (
                <Clock3 size={12} />
              ) : busy || (source === i && speaking) ? (
                <i className="bc-equalizer" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </i>
              ) : answer?.verification && width > 91 ? (
                <span
                  className="bc-outcome"
                  data-result={answer.verification}
                  title={outcomes[answer.verification]}
                >
                  {answer.verification === 'match' ? <CheckCheck size={13} /> : <CircleAlert size={13} />}
                </span>
              ) : null}
            </span>
            {assignment && (
              <span className="bc-model" title={assignment.model}>
                {poolId ? <b title={observed}>{poolId}</b> : width > 87 && <CircleDot size={10} />}
                <span dir="ltr">{assignment.model}</span>
              </span>
            )}
          </button>
        );
      })}
      <div
        className="bc-floor"
        data-slot={showing ? selectedIndex : source}
        data-review={review}
        style={{ height: table.footer }}
      >
        <button
          type="button"
          className="bc-now"
          aria-live={board ? 'polite' : undefined}
          disabled={subject ? !onPool : !active}
          title={details}
          aria-label={details}
          onClick={() => (subject ? onPool?.(subject.id) : active && onMember?.(active.id))}
        >
          <Icon size={15} aria-hidden="true" />
          <strong key={activity.stamp}>{short}</strong>
          {!subject && !showing && verification && (
            <span className="bc-outcome" data-result={verification}>
              {!review && <Result size={13} />}
              {outcomes[verification]}
            </span>
          )}
          {!compact && extra && <small>{extra}</small>}
        </button>
        {checking && onPool && (
          <button type="button" className="bc-review bc-pool-review" onClick={() => onPool(subject?.id)}>
            <ScanSearch size={14} />
            查看复核
          </button>
        )}
        {canAct && (
          <button type="button" className="bc-arbitrate" aria-label="参与裁决" onClick={onArbitrate}>
            <Scale size={15} />
            参与裁决
          </button>
        )}
        {canReview && (
          <button
            key={statement.id}
            type="button"
            className="bc-review"
            data-statement={statement.id}
            title={label + ' · ' + statement.fact}
            aria-label={reviewLabel}
            aria-description={label}
            onClick={() => onReview(statement.id)}
          >
            <ShieldCheck size={14} aria-hidden="true" />
            {reviewLabel}
          </button>
        )}
        <button
          type="button"
          disabled={!onJoin}
          className="bc-join"
          data-latest={source === 4}
          onClick={onJoin}
        >
          <MessageCirclePlus size={15} />
          加入讨论
        </button>
      </div>
    </>
  );
}
