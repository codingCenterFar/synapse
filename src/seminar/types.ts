import type { Source } from '../frontier/types';
export interface Passage {
  id: string;
  sourceId: string;
  text: string;
  offset: number;
}
export interface Citation {
  passageId: string;
  quote: string;
}
export interface Agent {
  role?: string;
  id: string;
  model: string;
  skills: string[];
}
export interface Observation {
  sourceId?: string;
  id: string;
  experimentId: number;
  metric: string;
  value: number;
  unit: string;
  smiles: string;
}
export interface Proposal {
  id: string;
  agent: string;
  title: string;
  hypothesis: string;
  test: string;
  smiles: string;
  parent: string;
  rationale: string;
  citations: Citation[];
  observationIds: string[];
}
export interface Challenge {
  agent: string;
  proposalId: string;
  verdict: 'support' | 'revise' | 'reject';
  text: string;
  citations: Citation[];
}
export interface Verdict {
  agent: string;
  proposalId: string;
  reason: string;
  citations: Citation[];
}
export type Phase =
  | 'reading'
  | 'debating'
  | 'revising'
  | 'deciding'
  | 'screening'
  | 'waiting'
  | 'attention'
  | 'paused'
  | 'complete'
  | 'stopped';
export interface Round {
  number: number;
  at: number;
  passages: Passage[];
  team: Agent[];
  observations: Observation[];
  instruction?: string;
  proposals: Proposal[];
  challenges: Challenge[];
  revisions: Proposal[];
  votes: Verdict[];
  chosen?: string;
  reason?: string;
  byUser?: boolean;
  result?: { routes: number; solved: number; model: string };
  completedAt?: number;
}
export interface Entry {
  at: number;
  text: string;
  round: number;
}
export interface Seminar {
  id: string;
  rev: number;
  goal: string;
  phase: Phase;
  issue?: 'dispute' | 'error' | 'configuration' | 'source';
  title: string;
  limit: number;
  intervalMinutes: number;
  due?: number;
  at: number;
  createdAt: number;
  sources: Omit<Source, 'text'>[];
  programIds: string[];
  rounds: Round[];
  log: Entry[];
  instruction?: string;
}
export interface SeminarInput {
  id: string;
  goal: string;
  sources: Source[];
  programIds: string[];
  intervalMinutes: number;
  limit: number;
  confirmed: boolean;
  teamIds: string[];
}
export interface SeminarAction {
  action: 'pause' | 'resume' | 'stop' | 'choose' | 'steer' | 'advance' | 'extend' | 'append';
  proposalId?: string;
  instruction?: string;
  limit?: number;
  sources?: Source[];
}
export const phaseNames: Record<Phase, string> = {
  reading: '独立研读',
  debating: '交叉质疑',
  revising: '回应修订',
  deciding: '独立表决',
  screening: '模型复核',
  waiting: '值守中',
  attention: '等待介入',
  paused: '已暂停',
  complete: '达到上限',
  stopped: '已结束',
};
