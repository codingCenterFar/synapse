export const poolSkills = {
  planning: '统筹规划',
  reasoning: '路线推理',
  literature: '文献核查',
  materials: '原料评估',
  process: '实验评审',
  review: '独立复核',
} as const;
export type PoolSkill = keyof typeof poolSkills;
export interface PoolRef {
  id: string;
  binding: string;
  model: string;
  provider: 'compatible' | 'local';
  deployment: string;
  /** Stable opaque deployment identity for local learning, never authorizes a request. */
  profileId?: string;
}
export interface PoolEntry extends PoolRef {
  skills: PoolSkill[];
  enabled: boolean;
}
export type PoolCause = 'split' | 'gap' | 'user';
export interface PoolInvite {
  id: string;
  cause: PoolCause;
  reason: string;
  cycle: number;
}
export interface PoolReview extends PoolInvite {
  branch: string;
  revision: number;
  text: string;
  fact: string;
  withheld?: boolean;
  verification: 'gap' | 'match' | 'conflict';
  model: string;
}
export interface PoolState {
  entries: PoolEntry[];
  size?: number;
  waiting: string[];
  failures: string[];
  chair: string;
  phase: 'forming' | 'designing' | 'active' | 'checking' | 'complete';
  /** P IDs in R1..Rn order, each tied to a distinct deployment. */
  core: string[];
  reasons: string[];
  /** Extra reviewers can be retained across rounds or released after a task. */
  pinned: string[];
  excluded: string[];
  pending?: PoolInvite;
  reviews: PoolReview[];
  auto: boolean;
  events: string[];
}

export type SkillScores = Record<PoolSkill, number>;
export type ProfileEvent = {
  kind: 'assessment' | 'study' | 'ruling' | 'challenge';
  at: number;
  scores: SkillScores;
  /** Only affected dimensions are present. Never retain prompts or free text here. */
  skills: PoolSkill[];
  value: number;
};
export interface AbilityProfile {
  base: SkillScores;
  scores: SkillScores;
  performance: SkillScores;
  adaptive?: SkillScores;
  dynamicCount?: number;
  dynamicCorrect?: number;
  preference: SkillScores;
  studies: number;
  rulings: number;
  aligned: number;
  reviewed: number;
  accepted: number;
  assessedAt: number;
  latency: number;
  results: { id: string; answer: string; correct: boolean }[];
  history: ProfileEvent[];
}
