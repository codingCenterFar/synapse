import type { Council } from './council-types';
import type { Run } from '../assistant/mission/engine';
import type { Goal } from '../assistant/mission/intent';
import type { Constraint, Preference } from '../assistant/mission/analysis';
import type { InferenceOptions } from '../types';

export interface ParallelBranch {
  independent?: { model: string; text: string; withheld?: boolean; index: number };
  author?: string;
  strategy?: Strategy;
  parentId?: string;
  parentRevision?: number;
  disposition?: 'merged' | 'retired';
  mergedInto?: string;
  locked?: boolean;
  id: string;
  name: string;
  options: InferenceOptions;
  run: Run;
  queued?: boolean;
  startedAt: string;
  updatedAt: string;
}

export interface ParallelProject {
  council?: Council;
  director?: Director;
  id: string;
  goal: Goal;
  branches: ParallelBranch[];
  startedAt: string;
  updatedAt: string;
}

export interface Revision {
  strategy?: Strategy;
  preference?: Preference;
  limit?: number | null;
  constraint?: Constraint | null;
  preferred?: number | null;
}

export const strategies = {
  score: '综合评分',
  shortest: '步数最少',
  available: '原料可得性',
  evidence: '文献覆盖',
  diverse: '结构差异',
} as const;
export type Strategy = keyof typeof strategies;
export type ActivePhase = 'planning' | 'running' | 'reviewing' | 'recommending';
export type DirectorPhase = ActivePhase | 'paused' | 'stopped' | 'complete' | 'error';
export interface DecisionRecord {
  at: string;
  kind:
    | 'plan'
    | 'fork'
    | 'merge'
    | 'retire'
    | 'adjust'
    | 'finish'
    | 'recommend'
    | 'control'
    | 'revive'
    | 'lock';
  actor: 'user' | 'model' | 'system';
  title: string;
  reason: string;
  ids: string[];
  /** Original choice among the currently permitted actions. */
  choice?: string;
}
export interface Recommendation {
  id: string;
  revision: number;
  reason: string;
  caveat: string;
}
export interface Director {
  phase: DirectorPhase;
  resumePhase?: ActivePhase;
  provider?: 'local' | 'deepseek' | 'compatible';
  model?: string;
  message?: string;
  round: number;
  history: DecisionRecord[];
  recommendation?: Recommendation;
  instruction?: string;
  /** Cumulative budget. Used branches keep their IDs after pruning. */
  budget: number;
}
