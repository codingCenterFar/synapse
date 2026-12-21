import type { Council, SeatRef } from './council-types';
import type { PoolEntry, PoolInvite, PoolSkill, PoolState } from './pool-types';
import { poolSkills } from './pool-types';
import { containsCredential, publicModel } from './seat-ref';

const activeKey = 'synapse.pool.active.v1',
  sessionKey = 'synapse.pool.selected.v1';
const hex = (v: unknown) => typeof v === 'string' && /^[a-f0-9]{32}$/.test(v);
const unique = (ids: string[]) => new Set(ids).size === ids.length;
function check(condition: unknown): asserts condition {
  if (!condition) throw Error('模型池条目或连接版本无效，请重新核对。');
}
const safeText = (s: string, max = 600) =>
  typeof s === 'string' &&
  s.length <= max &&
  !/[\p{Cc}\p{Cf}]/u.test(s) &&
  !containsCredential(s) &&
  !s.includes('://');
export function cleanEntries(raw: PoolEntry[]): PoolEntry[] {
  check(Array.isArray(raw) && raw.length <= 8);
  const entries = raw.map(({ id, model, provider, binding, skills, enabled, deployment, profileId }) => {
    check(
      typeof id === 'string' &&
        /^P[1-8]$/.test(id) &&
        hex(binding) &&
        hex(deployment) &&
        (profileId === undefined || hex(profileId)) &&
        typeof enabled === 'boolean' &&
        publicModel(model) &&
        ['local', 'compatible'].includes(provider) &&
        (provider === 'local') === (model === 'Qwen3 1.7B') &&
        Array.isArray(skills) &&
        skills.length &&
        skills.every((s) => typeof s === 'string' && Object.hasOwn(poolSkills, s)) &&
        unique(skills),
    );
    return {
      id,
      model,
      provider,
      binding,
      skills: [...skills],
      enabled,
      deployment,
      ...(profileId ? { profileId } : {}),
    };
  });
  check(unique(entries.map((e) => e.id)) && unique(entries.map((e) => e.binding)));
  const live = entries.filter((e) => e.enabled);
  if (live.length < 2) throw Error('请至少启用两个不同部署的模型。');
  if (!unique(live.map((e) => e.deployment))) throw Error('启用的模型中有重复部署，请仅保留其中一个。');
  return entries;
}
export function poolPreferred() {
  try {
    return sessionStorage.getItem(sessionKey) !== null || localStorage.getItem(activeKey) === '1';
  } catch {
    return false;
  }
}
export function loadPool() {
  try {
    const data = sessionStorage.getItem(sessionKey);
    return data ? cleanEntries(JSON.parse(data)) : [];
  } catch {
    return [];
  }
}
export function rememberPool(input: PoolEntry[]) {
  const entries = input.length ? cleanEntries(input) : [];
  try {
    if (entries.length) sessionStorage.setItem(sessionKey, JSON.stringify(entries));
    else sessionStorage.removeItem(sessionKey);
  } catch {
    /* memory only */
  }
  try {
    if (entries.length) localStorage.setItem(activeKey, '1');
    else localStorage.removeItem(activeKey);
  } catch {
    /* no device preference */
  }
}
export function poolSeat(entry: PoolEntry, i = 0): SeatRef {
  if (!entry?.enabled) throw Error('成员已停用。');
  const { id, model, provider, binding } = entry;
  return { slot: 'R' + (i + 1), poolId: id, model, provider, binding };
}
export const seatForId = (pool: PoolState, id: string, index = 0) =>
  poolSeat(pool.entries.find((e) => e.id === id)!, index);
export const coreSeats = (pool: PoolState) => pool.core.map((id, i) => seatForId(pool, id, i));
export const poolLabel = (entry: PoolEntry) => entry.skills.map((s) => poolSkills[s]).join('、');
export const events = (pool: PoolState, ...lines: string[]) => [...pool.events, ...lines].slice(-40);

export function poolSnapshot(raw: PoolState): PoolState {
  const { phase, chair, size, auto, core, pinned, excluded, waiting, failures, reasons, reviews, events } =
    raw;
  const entries = cleanEntries(raw.entries);
  const enabled = entries.filter((e) => e.enabled).map((e) => e.id);
  check(
    enabled.includes(chair) &&
      typeof auto === 'boolean' &&
      ['forming', 'designing', 'active', 'checking', 'complete'].includes(phase),
  );
  for (const ids of [core, pinned, excluded, waiting, failures])
    check(Array.isArray(ids) && ids.length <= 8 && unique(ids) && ids.every((k) => enabled.includes(k)));
  check(
    (size === undefined
      ? phase === 'forming'
      : Number.isInteger(size) && size >= 2 && size <= Math.min(enabled.length, 4)) &&
      (phase === 'forming' || phase === 'designing'
        ? core.length === 0
        : core.length === size && chair === core[0]),
  );
  const guest = (id: string) => enabled.includes(id) && !core.includes(id);
  check(
    [...pinned, ...excluded, ...waiting, ...failures].every(guest) &&
      !pinned.some((k) => excluded.includes(k)) &&
      !waiting.some((k) => excluded.includes(k)),
  );
  check(
    Array.isArray(reasons) &&
      reasons.length === core.length &&
      reasons.every((s) => safeText(s)) &&
      Array.isArray(events) &&
      events.length <= 40 &&
      events.every((s) => safeText(s)),
  );
  const invite = ({ id, cycle, cause, reason }: PoolInvite) => {
    check(
      guest(id) &&
        Number.isInteger(cycle) &&
        cycle >= 0 &&
        cycle <= 160 &&
        ['user', 'split', 'gap'].includes(cause) &&
        safeText(reason),
    );
    return { id, cycle, cause, reason };
  };
  const pending = raw.pending === undefined ? undefined : invite(raw.pending);
  check((phase === 'checking') === !!pending && (!pending || !excluded.includes(pending.id)));
  check(Array.isArray(reviews) && reviews.length <= 8 && unique(reviews.map((r) => r.id)));
  return {
    entries,
    phase,
    chair,
    size,
    auto,
    pending,
    core: [...core],
    pinned: [...pinned],
    excluded: [...excluded],
    waiting: [...waiting],
    failures: [...failures],
    events: [...events],
    reasons: [...reasons],
    reviews: reviews.map((r) => {
      const { branch, revision, model, text, fact, verification } = r;
      check(
        typeof branch === 'string' &&
          /^[A-H]$/.test(branch) &&
          Number.isSafeInteger(revision) &&
          revision > 0 &&
          entries.find((e) => e.id === r.id)?.model === model &&
          safeText(text, 160) &&
          safeText(fact, 1000) &&
          ['match', 'gap', 'conflict'].includes(verification),
      );
      check(r.withheld === undefined || typeof r.withheld === 'boolean');
      return {
        ...invite(r),
        branch,
        revision,
        model,
        text,
        fact,
        verification,
        ...(r.withheld ? { withheld: true } : {}),
      };
    }),
  };
}
export function checkPool(raw: Council) {
  const pool = raw.pool && poolSnapshot(raw.pool);
  if (!pool) {
    check(!raw.seats?.some((s) => s.poolId));
    return;
  }
  const seats = coreSeats(pool);
  check(
    seats.length === raw.members.length &&
      seats.length === (raw.seats?.length ?? 0) &&
      seats.every((s, i) => {
        const a = raw.seats![i];
        return (
          a.poolId === s.poolId && a.model === s.model && a.binding === s.binding && a.provider === s.provider
        );
      }),
  );
  check(
    !pool.pending ||
      (pool.pending.cycle === raw.cycle &&
        raw.ballot &&
        raw.ballot.phase !== 'voting' &&
        raw.ballot.phase !== 'ruled'),
  );
  check(pool.reviews.every((v) => v.cycle === raw.cycle));
}

const aliases: Record<PoolSkill, RegExp> = {
  planning: /规划|统筹|策略|决策/,
  literature: /文献|论文|出处|资料|来源|专利|证据|题录|引用/,
  materials: /原料|库存|可得|供应|采购|成本|物料/,
  process: /实验|工艺|条件|可行|设备|操作/,
  review: /质疑|复核|验证|审查|风险|交叉|核验|核对/,
  reasoning: /路线|路径|推理|步数|评分|结构|步骤|多样|简短/,
};
export function interests(text: string) {
  const skills = (Object.keys(aliases) as PoolSkill[]).filter((k) => aliases[k].test(text));
  return skills.length ? skills : ['reasoning' as PoolSkill];
}
