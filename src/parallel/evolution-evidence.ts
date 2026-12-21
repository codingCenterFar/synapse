import type { ParallelProject } from './types';
import type {
  EvolutionLink,
  LinkKind,
  Participant,
  RecordedStudy,
  BranchEvidence,
  EvolutionBook,
  EvolutionFrame,
  OutcomeTarget,
} from './evolution-types';
import { coverage, contested, finished } from './metrics';
import { profileFor } from './pool-learning';
import { containsCredential } from './seat-ref';
import type { PoolRef } from './pool-types';

export const identity = (e: Pick<PoolRef, 'profileId' | 'deployment'>) => e.profileId ?? e.deployment;
export const shortId = (value: string) => {
  // Short, deterministic local record key. Never used for authorization.
  let a = 0x811c9dc5,
    b = 0x5bd1e995;
  for (let i = 0; i < value.length; i++) {
    a = Math.imul(a ^ value.charCodeAt(i), 16777619);
    b = Math.imul(b ^ value.charCodeAt(i), 0x5bd1e995);
  }
  return [a, b].map((n) => (n >>> 0).toString(16).padStart(8, '0')).join('');
};
export function groupedLinks(edges: EvolutionLink[]) {
  const buckets = new Map<string, EvolutionLink>();
  for (const edge of edges) {
    if (!edge.from || !edge.to || edge.from === edge.to) continue;
    let { from, to, kind } = edge;
    if ((kind === 'agree' || kind === 'dissent') && from > to) [from, to] = [to, from];
    const key = [from, to, kind].join('/');
    const existing = buckets.get(key);
    if (existing) existing.count += edge.count;
    else buckets.set(key, { from, to, kind, count: edge.count });
  }
  return [...buckets.values()];
}
export function participants(p: ParallelProject): Participant[] {
  const council = p.council,
    pool = council?.pool;
  if (!pool || !council) return [];
  return pool.entries
    .filter((e) => e.enabled)
    .map((e) => {
      const role = council.members[pool.core.indexOf(e.id)];
      const guest = pool.reviews.some((r) => r.id === e.id) || pool.pending?.id === e.id;
      return {
        id: identity(e),
        slot: e.id,
        model: e.model,
        active: !!role || guest,
        role: role?.role ?? (guest ? '独立复核' : '待命'),
      };
    });
}
export function readLinks(p: ParallelProject, team: Participant[]) {
  const c = p.council!,
    pool = c.pool!,
    records = c.messages.filter((m) => m.cycle === c.cycle);
  const bySlot = (slot: string) => team.find((m) => m.slot === slot)?.id;
  const actor = (r?: string) => r && bySlot(pool.core[c.members.findIndex((m) => m.id === r)]);
  const edges: EvolutionLink[] = [];
  function connect(from: string | undefined, to: string | undefined, kind: LinkKind) {
    if (from && to && from !== to) edges.push({ from, to, kind, count: 1 });
  }
  for (const m of records) {
    if (m.phase !== 'challenge' && m.phase !== 'verify') continue;
    const parent = c.messages.find((x) => x.id === (m.reviewOf ?? m.replyTo));
    connect(actor(m.speaker), actor(parent?.speaker ?? m.target), m.phase);
  }
  for (const review of pool.reviews) {
    const branch = p.branches.find((b) => b.id === review.branch && b.run.revision === review.revision);
    connect(bySlot(review.id), actor(branch?.author), 'verify');
  }
  const votes = [
    ...(c.ballot?.votes ?? []).map((v) => ({ id: actor(v.speaker), branch: v.branch })),
    ...pool.reviews
      .filter((r) => r.verification !== 'conflict')
      .map((r) => ({ id: bySlot(r.id), branch: r.branch })),
  ];
  for (const [i, left] of votes.entries())
    for (const right of votes.slice(i + 1))
      connect(left.id, right.id, left.branch === right.branch ? 'agree' : 'dissent');
  return groupedLinks(edges);
}
export function studyEvidence(p: ParallelProject): RecordedStudy | undefined {
  const c = p.council;
  if (
    !c?.pool ||
    !c.members.length ||
    p.director?.phase !== 'complete' ||
    p.goal.routeSource === 'demo' ||
    c.pool.pending ||
    c.ballot?.phase === 'voting'
  )
    return;
  const branches: BranchEvidence[] = [];
  for (const b of p.branches) {
    const run = b.run,
      chosen = run.ranking?.chosen,
      result = run.result;
    if (!finished(b) || b.disposition || result?.source !== 'api' || !chosen) continue;
    const rev = run.revision;
    const candidate = result.routes.findIndex((x) => x.id === chosen.id) + 1;
    if (!candidate) continue;
    const target: OutcomeTarget = {
      id: 'ref-' + shortId(JSON.stringify([p.id, b.id, rev, result.id, chosen.id, candidate])),
      projectId: p.id,
      branch: b.id,
      revision: rev,
      resultId: result.id,
      routeId: chosen.id,
      candidate,
      at: Date.parse(result.createdAt),
    };
    const stats = coverage(run);
    branches.push({
      ...target,
      ...stats,
      steps: chosen.steps,
      score: chosen.score,
      availability: chosen.availability,
      stock: !!result.model?.stock,
      warnings: run.audit?.warnings ?? 0,
      errors: run.audit?.errors ?? 0,
      limit: run.goal.limit,
      offline: !run.bundle || stats.offline,
      conflict: contested(p, b),
    });
  }
  if (!branches.length) return;
  const team = participants(p);
  const id = 's-' + shortId(JSON.stringify([p.id, c.cycle, branches.map((b) => b.id), c.pool.core]));
  const votes = [
    ...(c.ballot?.votes ?? []).map((v) => ({ branch: v.branch, revision: v.revision, guest: false })),
    ...c.pool.reviews
      .filter((v) => v.verification !== 'conflict')
      .map((v) => ({ branch: v.branch, revision: v.revision, guest: true })),
  ];
  const turns = c.messages.filter((m) => m.cycle === c.cycle);
  return {
    id,
    chair: team.find((e) => e.slot === c.pool!.chair)!.id,
    projectId: p.id,
    cycle: c.cycle,
    at: Date.now(),
    branches,
    participants: team,
    links: readLinks(p, team),
    votes,
    gaps: [...turns, ...c.pool.reviews].filter((m) => m.verification === 'gap').length,
    conflicts: [...turns, ...c.pool.reviews].filter((m) => m.verification === 'conflict').length,
    challenges: turns.filter((m) => m.phase === 'challenge').length,
    ruled: c.ballot?.phase === 'ruled' ? c.ballot.winner : undefined,
  };
}
export function targets(rounds: RecordedStudy[]): OutcomeTarget[] {
  const byId = new Map<string, OutcomeTarget>();
  for (const r of rounds) for (const b of r.branches) byId.set(b.id, b);
  return [...byId.values()].reverse();
}
export const isKey = (s: unknown): s is string => typeof s === 'string' && /^[0-9a-f]{32}$/.test(s);
export const safe = (s: unknown, n = 220): s is string =>
  typeof s === 'string' &&
  s.length > 0 &&
  s.length <= n &&
  !/[\p{Cc}\p{Cf}]/u.test(s) &&
  !containsCredential(s) &&
  !s.includes('://');
const natural = (n: number) => Number.isSafeInteger(n) && n >= 0 && n < 1e7;
export function validBranchEvidence(b: BranchEvidence, projectId: string) {
  return (
    safe(projectId) &&
    /^ref-[\da-f]{16}$/.test(b.id) &&
    safe(b.resultId) &&
    safe(b.routeId) &&
    b.projectId === projectId &&
    Number.isSafeInteger(b.at) &&
    /^[A-H]$/.test(b.branch) &&
    [
      b.steps,
      b.candidate,
      b.total,
      b.covered,
      b.exact,
      b.papers,
      b.patents,
      b.revision,
      b.warnings,
      b.errors,
    ].every(natural) &&
    b.candidate > 0 &&
    b.revision > 0 &&
    [b.score, b.availability].every(Number.isFinite) &&
    (b.limit === undefined || natural(b.limit)) &&
    [b.conflict, b.stock, b.offline].every((v) => typeof v === 'boolean')
  );
}
export function validRound(s: RecordedStudy) {
  const validMember = (id: string) => s.participants.some((m) => m.id === id);
  return (
    /^s-[\da-f]{16}$/.test(s.id) &&
    safe(s.projectId) &&
    natural(s.cycle) &&
    Number.isSafeInteger(s.at) &&
    Array.isArray(s.branches) &&
    s.branches.length >= 1 &&
    s.branches.length <= 8 &&
    s.branches.every((b) => validBranchEvidence(b, s.projectId)) &&
    Array.isArray(s.participants) &&
    s.participants.length <= 8 &&
    validMember(s.chair) &&
    s.participants.every(
      (m) =>
        isKey(m.id) &&
        /^P[1-8]$/.test(m.slot) &&
        safe(m.role) &&
        safe(m.model) &&
        typeof m.active === 'boolean',
    ) &&
    Array.isArray(s.links) &&
    s.links.length <= 128 &&
    s.links.every(
      (l) =>
        validMember(l.from) &&
        validMember(l.to) &&
        ['agree', 'dissent', 'verify', 'challenge'].includes(l.kind) &&
        natural(l.count),
    ) &&
    [s.challenges, s.gaps, s.conflicts].every(natural) &&
    (!s.plan || /^Mix[0-5][0-5]$/.test(s.plan)) &&
    Array.isArray(s.votes) &&
    s.votes.length <= 8 &&
    s.votes.every(
      (v) =>
        typeof v.guest === 'boolean' &&
        s.branches.some((b) => v.branch === b.branch && v.revision === b.revision),
    ) &&
    (s.ruled === undefined || s.branches.some((b) => b.branch === s.ruled))
  );
}
export function frameFor(
  book: EvolutionBook,
  round: RecordedStudy,
  kind: EvolutionFrame['kind'],
  label: string,
  stats: Map<string, { attempts: number; correct: number }>,
  active?: Set<string>,
): EvolutionFrame {
  const team = round.participants;
  const has = (id: string) => team.some((m) => m.id === id);
  const links = groupedLinks(book.rounds.flatMap((s) => s.links).filter((l) => has(l.from) && has(l.to)));
  const nodes = team.map((m) => {
    const scores = profileFor({ deployment: m.id })?.scores;
    return {
      ...m,
      active: active ? active.has(m.id) : m.active,
      scores: scores && { ...scores },
      runs: book.rounds.filter((s) => s.participants.some((x) => x.id === m.id && x.active)).length,
      ...(stats.get(m.id) ?? { attempts: 0, correct: 0 }),
    };
  });
  return { id: crypto.randomUUID(), studyId: round.id, at: Date.now(), kind, label, nodes, links };
}
