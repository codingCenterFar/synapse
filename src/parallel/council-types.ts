export const measures = {
  score: '综合评分',
  steps: '缩短路线',
  stock: '原料可得性',
  coverage: '出处覆盖',
  exact: '结构匹配',
  papers: '论文覆盖',
  diversity: '结构差异',
  simplicity: '精简原料',
  support: '条件支持',
} as const;
export type Metric = keyof typeof measures;
export interface Member {
  id: string;
  role: string;
  brief: string;
  strategy: string;
  primary: Metric;
  secondary: Metric;
  weight: number;
}
export type Speech = 'propose' | 'challenge' | 'verify' | 'respond' | 'decide';
export interface Statement {
  id: string;
  at: string;
  cycle: number;
  speaker: string; // R1..R4 or 'user'
  phase: Speech | 'user';
  text: string;
  model?: string;
  /** Original fact under review. Shared by the researcher's objection and the review receipt. */
  reviewOf?: string;
  /** Only the linked record may be displayed as evidence. */
  withheld?: boolean;
  replyTo?: string;
  target?: string; // role addressed
  branch?: string;
  revision?: number;
  metric?: Metric;
  fact?: string;
  verification?: 'match' | 'gap' | 'conflict';
}
export interface Turn {
  phase: Speech;
  speaker: string;
  replyTo?: string;
}
export interface Council {
  pool?: import('./pool-types').PoolState;
  seats?: SeatRef[];
  ballot?: Ballot;
  /** Member IDs currently evaluating their own candidates. */
  assessing?: string[];
  members: Member[];
  messages: Statement[];
  cycle: number;
  agenda: Turn[];
  stage: 'design' | 'research' | 'discussion' | 'review' | 'decision' | 'complete';
  speaking?: string;
}

/** A public binding ID identifies a connection revision. It cannot authenticate requests. */
export interface SeatRef {
  poolId?: string;
  slot: string;
  binding: string;
  provider: 'local' | 'compatible';
  model: string;
}
export interface Vote {
  speaker: string;
  branch: string;
  revision: number;
  model: string;
  text: string;
  fact: string;
  withheld?: boolean;
}
export interface Ballot {
  phase: 'voting' | 'split' | 'unanimous' | 'ruled';
  votes: Vote[];
  winner?: string;
  reason?: string;
}
