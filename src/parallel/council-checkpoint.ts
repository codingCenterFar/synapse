import { checkPool, poolSnapshot } from './pool-registry';
import { measures, type Council, type Member, type Statement } from './council-types';
import { publicModel, seatList } from './seat-ref';
import { contested, facts, rated } from './decisions';
import type { ParallelBranch, ParallelProject } from './types';

function check(valid: unknown): asserts valid {
  if (!valid) throw Error('角色、策略或讨论记录与研究分支不匹配，请核对后重试。');
}
function object(raw: unknown): raw is Record<string, unknown> {
  return !!raw && typeof raw === 'object' && !Array.isArray(raw);
}
function plainText(value: unknown, limit: number, label = false): value is string {
  return (
    typeof value === 'string' &&
    !!value.trim() &&
    value.length <= limit &&
    (label ? /^[一-龥]+$/ : /^[一-龥，。！？；、“”「」（） ]+$/).test(value)
  );
}
function metric(raw: unknown): raw is Member['primary'] {
  return typeof raw === 'string' && Object.hasOwn(measures, raw);
}
const normalize = (value: string) => value.normalize('NFKC').replace(/\s+/g, '').toLowerCase();

type PublicStrategy = Omit<Member, 'brief'>;
function readStrategy(raw: unknown): PublicStrategy {
  check(object(raw));
  const { id, role, strategy, primary, secondary, weight } = raw;
  check(
    typeof id === 'string' &&
      /^R[1-4]$/.test(id) &&
      plainText(role, 20, true) &&
      plainText(strategy, 24, true) &&
      metric(primary) &&
      metric(secondary) &&
      primary !== secondary &&
      typeof weight === 'number' &&
      Number.isInteger(weight) &&
      weight >= 20 &&
      weight <= 80,
  );
  return { id, role: role.trim(), strategy: strategy.trim(), primary, secondary, weight };
}

/** Shared boundary for generated plans and restored plans. Opposite
 * order with complementary weights describes the same linear ranking. */
export function parseMembers(raw: unknown): Member[] {
  if (!Array.isArray(raw) || raw.length < 2 || raw.length > 4)
    throw Error('请由模型生成 2 至 4 个研究角色。');
  const roles = new Set<string>(),
    strategies = new Set<string>(),
    recipes = new Set<string>();
  return raw.map((item, i) => {
    const member = readStrategy(item);
    const { role, strategy, primary, secondary, weight } = member;
    check(member.id === 'R' + (i + 1) && plainText(item.brief, 80));
    const recipe = primary < secondary ? [primary, secondary, weight] : [secondary, primary, 100 - weight];
    const key = recipe.join('/');
    if (roles.has(normalize(role)) || strategies.has(normalize(strategy)) || recipes.has(key))
      throw Error('模型返回了重复的角色、策略或指标权重组合，请重新设计。');
    roles.add(normalize(role));
    strategies.add(normalize(strategy));
    recipes.add(key);
    return { ...member, brief: item.brief.trim() };
  });
}

export const withheldOpinion = '本条意见未通过依据检查，请核对引用记录。';

// In-progress messages live only in the tab. A network request or an active
// speaker cannot be resumed from a saved UI state.
export function councilSnapshot({
  members,
  messages,
  cycle,
  agenda,
  stage,
  seats,
  ballot,
  pool,
}: Council): Council {
  return {
    stage,
    cycle,
    ...(seats ? { seats: seatList(seats) } : {}),
    ...(pool ? { pool: poolSnapshot(pool) } : {}),
    ...(ballot
      ? {
          ballot: {
            phase: ballot.phase,
            winner: ballot.winner,
            reason: ballot.reason,
            votes: ballot.votes.map(({ speaker, branch, revision, model, text, fact, withheld }) => ({
              speaker,
              branch,
              revision,
              model,
              text: withheld ? withheldOpinion : text,
              fact,
              withheld,
            })),
          },
        }
      : {}),
    members: members.map(({ id, role, brief, strategy, primary, secondary, weight }) => ({
      id,
      role,
      brief,
      strategy,
      primary,
      secondary,
      weight,
    })),
    messages: messages.map(
      ({
        id,
        at,
        cycle,
        speaker,
        model,
        phase,
        text,
        reviewOf,
        withheld,
        replyTo,
        target,
        branch,
        revision,
        metric,
        fact,
        verification,
      }) => ({
        id,
        at,
        cycle,
        speaker,
        model,
        phase,
        text: withheld === true && phase !== 'user' ? withheldOpinion : text,
        reviewOf,
        withheld,
        replyTo,
        target,
        branch,
        revision,
        metric,
        fact,
        verification,
      }),
    ),
    agenda: agenda.map(({ phase, speaker, replyTo }) => ({ phase, speaker, replyTo })),
  };
}

const bounded = (n: unknown, max: number): n is number =>
  typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= max;
const speech = (phase: unknown) =>
  typeof phase === 'string' && ['propose', 'challenge', 'verify', 'respond', 'decide'].includes(phase);
const note = (text: unknown, max: number) => typeof text === 'string' && !!text.trim() && text.length <= max;
const statementId = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;

function sameSubject(a: Statement, b: Statement) {
  return a.branch === b.branch && a.revision === b.revision && a.metric === b.metric;
}

// An intervention may refer to a previous revision. Its fact stays in the
// original message and must not be used as a check against a newer route.
function readStatements(messages: Statement[], members: Member[], branches: ParallelBranch[], cycle: number) {
  const names = new Set(members.map((m) => m.id));
  const versions = new Map(branches.map((b) => [b.id, b.run.revision]));
  const seen = new Map<string, Statement>();
  const reviewed = new Set<string>();
  let previous = 0;
  for (const item of messages) {
    const {
      id,
      at,
      cycle: round,
      speaker,
      phase,
      text,
      reviewOf,
      withheld,
      replyTo,
      target,
      branch,
      revision,
      metric: key,
      fact,
      verification,
    } = item;
    const user = phase === 'user';
    check(item.model === undefined || (!user && publicModel(item.model)));
    check(
      typeof id === 'string' &&
        statementId.test(id) &&
        !seen.has(id) &&
        typeof at === 'string' &&
        Number.isFinite(Date.parse(at)) &&
        bounded(round, cycle) &&
        round >= previous &&
        note(text, user ? 500 : 160) &&
        (user ? speaker === 'user' : speech(phase) && names.has(speaker)) &&
        (withheld === undefined || (!user && typeof withheld === 'boolean')) &&
        (replyTo === undefined || seen.has(replyTo)) &&
        (target === undefined || names.has(target) || target === 'user') &&
        (branch === undefined
          ? revision === undefined
          : versions.has(branch) && bounded(revision, versions.get(branch)!) && revision > 0) &&
        (key === undefined || metric(key)) &&
        (fact === undefined || note(fact, 600)) &&
        (verification === undefined ||
          (phase === 'verify' && !!branch && !!fact && ['match', 'gap', 'conflict'].includes(verification))),
    );
    const parent = replyTo ? seen.get(replyTo) : undefined;
    if (reviewOf !== undefined) {
      const source = seen.get(reviewOf);
      check(source && source.phase !== 'user' && source.branch && source.fact && sameSubject(source, item));
      if (user) {
        check(
          note(text, 240) && replyTo === reviewOf && target && names.has(target) && target !== source.speaker,
        );
      } else {
        check(
          phase === 'verify' &&
            verification &&
            parent?.phase === 'user' &&
            parent.reviewOf === reviewOf &&
            parent.target === speaker &&
            !reviewed.has(parent.id),
        );
        reviewed.add(parent.id);
      }
    } else if (phase === 'respond') {
      check(parent?.phase === 'user' && !parent.reviewOf && (!parent.target || parent.target === speaker));
    } else if (!user) {
      // Only an answer or a linked review can be addressed to the user.
      check(parent?.phase !== 'user' && target !== 'user');
    }
    if (!user && parent) check(target === parent.speaker);
    seen.set(id, item);
    previous = round;
  }
  return { seen, reviewed };
}

export function restoreCouncil(raw: Council, branches: ParallelBranch[]): Council {
  const { cycle, stage, members: source, messages, agenda } = raw;
  check(
    ['design', 'research', 'discussion', 'review', 'decision', 'complete'].includes(stage) &&
      bounded(cycle, 160) &&
      Array.isArray(source) &&
      Array.isArray(messages) &&
      messages.length <= 160 &&
      Array.isArray(agenda) &&
      agenda.length <= 24,
  );
  const members = source.length ? parseMembers(source) : [];
  check(members.length ? branches.length >= members.length : !branches.length);
  const names = new Map(members.map((m) => [m.id, m]));
  for (const [index, b] of branches.entries()) {
    // Initial branches are created in roster order. An explicit strategy
    // change can remove the author only when it creates a new revision.
    const original = members[index];
    if (original)
      check(!b.parentId && (b.author === original.id || (b.author === undefined && b.run.revision > 1)));
    if (b.author === undefined) continue;
    const author = names.get(b.author);
    check(author && b.strategy === baseStrategy(author));
    b.name = author.strategy;
  }
  const { seen, reviewed } = readStatements(messages, members, branches, cycle);
  const waiting = new Set<string>();
  for (const turn of agenda) {
    const { phase, speaker, replyTo } = turn;
    const question = replyTo ? seen.get(replyTo) : undefined;
    if (phase === 'respond') {
      check(
        question?.phase === 'user' && !question.reviewOf && (!question.target || question.target === speaker),
      );
    } else if (replyTo && phase === 'verify') {
      const branch = branches.find((b) => b.id === question?.branch);
      check(
        question?.phase === 'user' &&
          question.reviewOf &&
          !waiting.has(question.reviewOf) &&
          question.target === speaker &&
          !reviewed.has(question.id) &&
          branch &&
          branch.run.revision === question.revision &&
          branch.run.status === 'complete' &&
          !branch.disposition,
      );
      waiting.add(question.reviewOf);
    } else check(question?.phase !== 'user');
    check(
      speech(phase) &&
        (names.has(speaker) || (!members.length && phase === 'respond' && speaker === 'R1')) &&
        (replyTo === undefined || seen.has(replyTo)),
    );
  }
  const seats = raw.seats === undefined ? undefined : seatList(raw.seats);
  check(!seats || !members.length || members.length === seats.length);
  for (const b of branches) {
    // Historical selections keep their source model even after a locked
    // version is reassigned and later unlocked without a fresh run.
    const pick = b.independent;
    if (pick === undefined) continue;
    check(
      seats &&
        b.author &&
        pick &&
        publicModel(pick.model) &&
        pick.index === b.run.agentPick &&
        Number.isSafeInteger(pick.index) &&
        pick.index > 0 &&
        pick.index <= 5 &&
        note(pick.text, 160) &&
        (pick.withheld === undefined || typeof pick.withheld === 'boolean'),
    );
  }
  checkPool(raw);
  for (const review of raw.pool?.reviews ?? [])
    check(branches.some((b) => b.id === review.branch && b.run.revision === review.revision));
  const ballot = raw.ballot;
  if (ballot) {
    check(
      seats &&
        members.length &&
        ['voting', 'split', 'unanimous', 'ruled'].includes(ballot.phase) &&
        Array.isArray(ballot.votes),
    );
    const pending = ballot.phase === 'voting';
    check(
      pending
        ? ballot.votes.length === 0 && stage === 'decision'
        : ballot.votes.length === members.length && stage === 'complete',
    );
    const project = { branches, council: raw } as ParallelProject;
    const valid = (id: string | undefined) =>
      branches.find((b) => b.id === id && rated(b) && !contested(project, b));
    for (const [i, v] of ballot.votes.entries()) {
      const b = valid(v.branch);
      check(
        b &&
          v.speaker === seats[i].slot &&
          v.model === seats[i].model &&
          b.run.revision === v.revision &&
          note(v.text, 160) &&
          (v.withheld === undefined || typeof v.withheld === 'boolean'),
      );
      v.fact = facts(b);
    }
    const count = new Set([
      ...ballot.votes.map((v) => v.branch),
      ...(raw.pool?.reviews ?? []).map((r) => r.branch),
    ]).size;
    if (pending || ballot.phase === 'split') check(!ballot.winner && (pending || count > 1));
    else
      check(
        valid(ballot.winner) &&
          (ballot.phase === 'ruled'
            ? count > 1 && note(ballot.reason, 240)
            : count === 1 && ballot.winner === ballot.votes[0].branch),
      );
    if (ballot.phase !== 'ruled') check(ballot.reason === undefined);
  }
  return councilSnapshot({ ...raw, members });
}

function baseStrategy({ primary }: PublicStrategy) {
  return primary === 'steps' ? 'shortest' : primary === 'stock' ? 'available' : 'score';
}

/** A frozen, branch-local statement count and objective. Never put prompts,
 * replies, member instructions or off-branch observations in a permanent batch. */
export interface CouncilReceipt {
  model?: string;
  votes?: number;
  human?: boolean;
  size: number;
  author?: PublicStrategy;
  challenges: number;
  checks: number;
  /** Completed checks that another team member performed at the user's request. */
  requested: number;
  /** Counts alone cannot distinguish resolved conflicts from outstanding ones. */
  latest?: Statement['verification'];
  matches: number;
  gaps: number;
  conflicts: number;
}
export function councilReceipt(p: ParallelProject, b: ParallelBranch): CouncilReceipt | undefined {
  const c = p.council;
  if (!c) return;
  const author = b.author ? readStrategy(c.members.find((m) => m.id === b.author)) : undefined;
  const messages = c.messages.filter(
    (m) => m.branch === b.id && m.revision === b.run.revision && m.phase !== 'user',
  );
  const checks = messages.filter((m) => m.phase === 'verify' && m.verification);
  return {
    size: c.members.length,
    ...(b.independent ? { model: b.independent.model } : {}),
    ...(c.ballot && c.ballot.phase !== 'voting'
      ? {
          votes: c.ballot.votes.filter((v) => v.branch === b.id && v.revision === b.run.revision).length,
          human: c.ballot.phase === 'ruled' && c.ballot.winner === b.id,
        }
      : {}),
    author,
    challenges: messages.filter((m) => m.phase === 'challenge').length,
    checks: checks.length,
    requested: checks.filter((m) => m.reviewOf).length,
    latest: checks.at(-1)?.verification,
    matches: checks.filter((m) => m.verification === 'match').length,
    gaps: checks.filter((m) => m.verification === 'gap').length,
    conflicts: checks.filter((m) => m.verification === 'conflict').length,
  };
}

export function readCouncilReceipt(
  raw: unknown,
  policy?: ParallelBranch['strategy'],
): CouncilReceipt | undefined {
  if (!object(raw)) return;
  const { size, challenges, checks, requested = 0, latest, matches, gaps, conflicts } = raw;
  if (
    !bounded(size, 4) ||
    size < 2 ||
    !bounded(challenges, 160) ||
    !bounded(checks, 160 - challenges) ||
    !bounded(requested, Math.min(checks, 160 - challenges - checks)) ||
    !bounded(matches, checks) ||
    !bounded(gaps, checks) ||
    !bounded(conflicts, checks) ||
    matches + gaps + conflicts !== checks ||
    (latest !== undefined &&
      !(latest === 'match' && matches) &&
      !(latest === 'gap' && gaps) &&
      !(latest === 'conflict' && conflicts))
  )
    return;
  let author: PublicStrategy | undefined;
  if (raw.author !== undefined) {
    try {
      author = readStrategy(raw.author);
    } catch {
      return;
    }
    if (Number(author.id[1]) > size || policy !== baseStrategy(author)) return;
  }
  if (
    (raw.model !== undefined && !publicModel(raw.model)) ||
    (raw.votes !== undefined && !bounded(raw.votes, size)) ||
    (raw.human !== undefined && typeof raw.human !== 'boolean')
  )
    return;
  return {
    size,
    author,
    challenges,
    checks,
    requested,
    latest,
    matches,
    gaps,
    conflicts,
    ...(raw.model ? { model: raw.model as string } : {}),
    ...(raw.votes !== undefined ? { votes: raw.votes as number, human: !!raw.human } : {}),
  };
}
export function councilSummary(c?: CouncilReceipt) {
  if (!c) return;
  const { author, challenges, checks, requested, matches, gaps, conflicts } = c;
  const verified = [matches && '一致 ' + matches, gaps && '缺口 ' + gaps, conflicts && '分歧 ' + conflicts]
    .filter(Boolean)
    .join('、');
  return [
    c.model,
    c.votes !== undefined && '获 ' + c.votes + '/' + c.size + ' 票',
    c.human && '研究者裁决',
    author && author.id + ' ' + author.role,
    author &&
      measures[author.primary] +
        ' ' +
        author.weight +
        '% + ' +
        measures[author.secondary] +
        ' ' +
        (100 - author.weight) +
        '%',
    '质疑 ' + challenges + ' 次',
    '交叉核对 ' + checks + ' 次' + (verified ? '（' + verified + '）' : ''),
    requested && '其中指定复核 ' + requested + ' 次',
    c.latest === 'conflict' && '最近核对存在冲突',
  ]
    .filter(Boolean)
    .join(' · ');
}
