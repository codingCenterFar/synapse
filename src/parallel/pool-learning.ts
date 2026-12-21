import { create } from 'zustand';
import {
  poolSkills,
  type PoolRef,
  type AbilityProfile,
  type PoolSkill,
  type SkillScores,
  type ProfileEvent,
} from './pool-types';
import { challenges } from './ability-questions';
import type { Metric } from './council-types';
import type { ParallelProject } from './types';

export const dimensions = Object.keys(poolSkills) as PoolSkill[];
export const specialty: Record<Metric, PoolSkill> = {
  exact: 'literature',
  papers: 'literature',
  coverage: 'literature',
  simplicity: 'materials',
  stock: 'materials',
  support: 'process',
  steps: 'reasoning',
  score: 'reasoning',
  diversity: 'reasoning',
};
const makeScores = (calc: (k: PoolSkill) => number) =>
  Object.fromEntries(dimensions.map((k) => [k, calc(k)])) as SkillScores;
type Deployment = Pick<PoolRef, 'profileId' | 'deployment'>;
type Samples = AbilityProfile['results'];
type Sample = {
  kind: 'study' | 'ruling';
  id: string;
  at: number;
  skills: PoolSkill[];
  accepted: number;
  reviewed: number;
};
type Measurement = { at: number; latency: number; results: Samples };
type Log = { tests: Measurement[]; samples: Sample[]; epoch?: number };
export interface ChallengeSignal {
  profile: string;
  at: number;
  skill: PoolSkill;
  correct: boolean;
}
let signals: ChallengeSignal[] = [];
export function replaceSignals(next: ChallengeSignal[]) {
  const affected = new Set([...signals, ...next].map((r) => r.profile));
  signals = next;
  const rows = { ...useProfiles.getState() };
  for (const id of affected) {
    const log = logs.get(id);
    if (log) rows[id] = profile(log, id);
  }
  if (affected.size) useProfiles.setState(rows, true);
}
type Profiles = Record<string, AbilityProfile>;
const prefix = 'synapse.pool.ability.v1.';
const idOf = (e: Deployment) => e.profileId ?? e.deployment;
const validId = (id: string) => /^[a-f0-9]{32}$/.test(id);
const logs = new Map<string, Log>();
const finiteInt = (x: number) => Number.isSafeInteger(x) && x >= 0;
function parse(raw: string): Log {
  const value = JSON.parse(raw);
  if (
    !Array.isArray(value.tests) ||
    !value.tests.length ||
    value.tests.length > 12 ||
    !Array.isArray(value.samples) ||
    value.samples.length > 96
  )
    throw Error();
  const tests = value.tests.map(({ at, latency, results }: Measurement) => {
    if (
      !finiteInt(at) ||
      !finiteInt(latency) ||
      !Array.isArray(results) ||
      results.length !== challenges.length
    )
      throw Error();
    return {
      at,
      latency,
      results: challenges.map((q, i) => {
        const r = results[i],
          n = Number(r.answer);
        if (r.id !== q.id || !finiteInt(n) || n > 3 || r.answer !== String(n)) throw Error();
        return { id: q.id, answer: r.answer, correct: n === q.expected };
      }),
    };
  });
  const samples = value.samples.map(({ kind, id, at, skills, accepted, reviewed }: Sample) => {
    if (
      !['study', 'ruling'].includes(kind) ||
      typeof id !== 'string' ||
      !/^[-a-zA-Z0-9:.]{1,130}$/.test(id) ||
      !finiteInt(at) ||
      !Array.isArray(skills) ||
      !skills.length ||
      !skills.every((k) => typeof k === 'string' && dimensions.includes(k)) ||
      !finiteInt(accepted) ||
      !finiteInt(reviewed) ||
      !reviewed ||
      accepted > reviewed ||
      reviewed > 200 ||
      (kind === 'ruling' && reviewed !== 1)
    )
      throw Error();
    return { kind, id, at, skills: [...new Set(skills)], accepted, reviewed };
  });
  return { tests, samples, epoch: finiteInt(value.epoch) ? value.epoch : tests[0].at };
}
function profile(log: Log, id: string): AbilityProfile {
  const history: ProfileEvent[] = [];
  const attempts = makeScores(() => 0),
    matches = makeScores(() => 0);
  let adaptive = makeScores(() => 0);
  const additions = signals
    .filter((r) => r.profile === id && r.at >= (log.epoch ?? 0))
    .slice(-96)
    .map((r) => ({
      kind: 'challenge' as const,
      skills: [r.skill],
      at: r.at,
      accepted: Number(r.correct),
      reviewed: 1,
    }));
  const quality = makeScores(() => 0),
    confidence = makeScores(() => 0),
    affinity = makeScores(() => 0),
    decisions = makeScores(() => 0);
  let correct = makeScores(() => 0),
    studies = 0,
    rulings = 0,
    aligned = 0,
    accepted = 0,
    reviewed = 0;
  let scores = makeScores(() => 0),
    performance = { ...scores },
    preference = { ...scores };
  const stream = [
    ...log.tests.map((t) => ({ ...t, kind: 'assessment' as const })),
    ...log.samples,
    ...additions,
  ].sort((a, b) => a.at - b.at);
  // Three probes per domain are a small sample. Add one prior success and
  // one prior failure. Activity influences routing, never the raw test result.
  for (const row of stream) {
    if (row.kind === 'assessment') {
      correct = makeScores(
        (k) => row.results.filter((r, i) => r.correct && challenges[i].skill === k).length,
      );
    } else if (row.kind === 'study') {
      studies++;
      accepted += row.accepted;
      reviewed += row.reviewed;
      for (const k of row.skills) {
        quality[k] += row.accepted / row.reviewed;
        confidence[k]++;
      }
    } else if (row.kind === 'challenge') {
      const skill = row.skills[0];
      attempts[skill]++;
      matches[skill] += row.accepted;
    } else {
      rulings++;
      aligned += row.accepted;
      for (const k of row.skills) {
        affinity[k] += row.accepted;
        decisions[k]++;
      }
    }
    performance = makeScores((k) =>
      Math.round((12 * (2 * quality[k] - confidence[k])) / (confidence[k] + 3)),
    );
    preference = makeScores((k) => Math.round((6 * (2 * affinity[k] - decisions[k])) / (decisions[k] + 2)));
    adaptive = makeScores((k) => Math.round((12 * (2 * matches[k] - attempts[k])) / (attempts[k] + 3)));
    scores = makeScores((k) =>
      Math.min(100, Math.max(0, (1 + correct[k]) * 20 + performance[k] + preference[k] + adaptive[k])),
    );
    history.push({
      kind: row.kind,
      at: row.at,
      scores,
      skills: row.kind === 'assessment' ? dimensions : row.skills,
      value:
        row.kind === 'assessment'
          ? row.results.filter((x) => x.correct).length
          : Math.round((100 * row.accepted) / row.reviewed),
    });
  }
  const last = log.tests.at(-1)!;
  return {
    base: makeScores((k) => Math.round((correct[k] * 100) / 3)),
    performance,
    preference,
    adaptive,
    dynamicCount: additions.length,
    dynamicCorrect: additions.filter((a) => a.accepted).length,
    scores,
    studies,
    rulings,
    aligned,
    accepted,
    reviewed,
    history: history.slice(-36),
    assessedAt: last.at,
    latency: last.latency,
    results: last.results,
  };
}
function load(): Profiles {
  const out: Profiles = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k?.startsWith(prefix)) continue;
      const id = k.slice(prefix.length);
      if (!validId(id)) continue;
      try {
        const log = parse(localStorage.getItem(k)!);
        logs.set(id, log);
        out[id] = profile(log, id);
      } catch {
        /* isolate invalid records */
      }
    }
  } catch {
    /* no persistent browser storage */
  }
  return out;
}
export const useProfiles = create<Profiles>(() => load());
export const useLearningStatus = create<{ warning: string; enabled: boolean }>(() => {
  try {
    return { warning: '', enabled: localStorage.getItem(prefix + 'paused') !== '1' };
  } catch {
    return { warning: '', enabled: true };
  }
});
export function setLearning(enabled: boolean) {
  useLearningStatus.setState({ enabled });
  try {
    localStorage.setItem(prefix + 'paused', enabled ? '0' : '1');
  } catch {
    useLearningStatus.setState({ warning: '学习偏好仅在当前页面生效。' });
  }
}
export function profileFor(entry: Deployment, profiles = useProfiles.getState()): AbilityProfile | undefined {
  const id = idOf(entry);
  return validId(id) ? profiles[id] : undefined;
}
export function topSkills(p: AbilityProfile): PoolSkill[] {
  const sorted = [...dimensions].sort((a, b) => p.scores[b] - p.scores[a]);
  return sorted.filter((k) => p.scores[k] >= p.scores[sorted[0]] - 8);
}
function publish(id: string, log?: Log) {
  const rows = { ...useProfiles.getState() };
  if (log) {
    logs.set(id, log);
    rows[id] = profile(log, id);
  } else {
    logs.delete(id);
    delete rows[id];
  }
  useProfiles.setState(rows, true);
}
function write(id: string, log: Log) {
  const safe = parse(JSON.stringify(log));
  try {
    localStorage.setItem(prefix + id, JSON.stringify(safe));
  } catch {
    useLearningStatus.setState({ warning: '本地存储不可用，新画像仅保留到当前页面关闭。' });
  }
  publish(id, safe);
  return profile(safe, id);
}
export function resetProfile(entry: Deployment) {
  const id = idOf(entry);
  try {
    localStorage.removeItem(prefix + id);
  } catch {
    useLearningStatus.setState({ warning: '无法移除浏览器中的记录，请检查站点存储权限。' });
  }
  publish(id);
}
export function commitAssessment(entry: Deployment, results: Samples, latency: number) {
  const id = idOf(entry);
  if (!validId(id)) throw Error('无法识别部署，未写入成绩。');
  const log = logs.get(id) ?? { tests: [], samples: [] };
  return write(id, {
    ...log,
    tests: [...log.tests, { at: Date.now(), latency: Math.round(latency), results }].slice(-12),
  });
}
export function observeStudy(p: ParallelProject, previous?: ParallelProject) {
  const c = p.council,
    pool = c?.pool,
    ballot = c?.ballot;
  if (
    !previous ||
    previous.id !== p.id ||
    !pool ||
    pool.phase !== 'complete' ||
    !ballot ||
    ballot.phase === 'voting' ||
    p.director?.phase !== 'complete' ||
    !useLearningStatus.getState().enabled
  )
    return;
  if (previous.council?.ballot === ballot && previous.council.pool?.phase === 'complete') return;
  const id = p.id + ':' + c.cycle;
  if (!/^[-a-zA-Z0-9:.]{1,130}$/.test(id)) return;
  for (const entry of pool.entries) {
    const key = idOf(entry),
      log = logs.get(key);
    if (!log || !entry.enabled) continue;
    const index = pool.core.indexOf(entry.id);
    const role = c.members[index],
      guest = pool.reviews.find((r) => r.id === entry.id);
    const vote = ballot.votes.find((v) => v.speaker === role?.id);
    if (!guest && !vote) continue;
    const relevant: PoolSkill[] = role ? [specialty[role.primary], specialty[role.secondary]] : ['review'];
    if (index === 0) relevant.push('planning');
    const skills = [...new Set(relevant)];
    // Do not score stock availability, route yield, agreement with peers,
    // or the presence of records: none of those measure model performance.
    const checked = c.messages.filter(
      (m) =>
        m.cycle === c.cycle &&
        m.speaker === role?.id &&
        m.model === entry.model &&
        ['propose', 'challenge', 'verify'].includes(m.phase) &&
        m.branch &&
        p.branches.some((b) => b.id === m.branch && b.run.revision === m.revision),
    );
    const flags = [...checked.map((m) => !!m.withheld), !!(vote ?? guest)?.withheld];
    const samples = [...log.samples];
    const at = Date.now();
    if (!samples.some((s) => s.kind === 'study' && s.id === id)) {
      samples.push({
        kind: 'study',
        id,
        at,
        skills,
        accepted: flags.filter((f) => !f).length,
        reviewed: flags.length,
      });
    }
    if (
      ballot.phase === 'ruled' &&
      ballot.winner &&
      !samples.some((s) => s.kind === 'ruling' && s.id === id) &&
      !(guest ?? vote)?.withheld
    ) {
      samples.push({
        kind: 'ruling',
        id,
        at: Math.max(at, (samples.at(-1)?.at ?? 0) + 1),
        skills,
        accepted: Number((guest ?? vote)?.branch === ballot.winner),
        reviewed: 1,
      });
    }
    if (samples.length !== log.samples.length) write(key, { ...log, samples: samples.slice(-96) });
  }
}
if (typeof window !== 'undefined') {
  const changed = (e: StorageEvent) => {
    if (!e.key) {
      logs.clear();
      useProfiles.setState({}, true);
      return;
    }
    if (e.key === prefix + 'paused') {
      useLearningStatus.setState({ enabled: e.newValue !== '1' });
      return;
    }
    if (!e.key.startsWith(prefix)) return;
    const key = e.key.slice(prefix.length);
    if (validId(key)) {
      try {
        publish(key, e.newValue ? parse(e.newValue) : undefined);
      } catch {
        /* ignore invalid storage writes */
      }
    }
  };
  window.addEventListener('storage', changed);
  if (import.meta.hot) import.meta.hot.dispose(() => window.removeEventListener('storage', changed));
}
