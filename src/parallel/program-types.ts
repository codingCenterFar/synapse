import type { Direction, LoopMetric, LoopUnit } from './loop-types';
import type { BranchStage } from './campaign-types';

export interface ProgramInput {
  topic: string;
  budgetCents: number;
  metric: LoopMetric;
  goal: { operator: 'gte' | 'lte'; value: number };
  maxProjects: number; // 1..3
  maxRounds: number; // 1..8 per project
}
export type ProgramState =
  | 'searching'
  | 'hypothesizing'
  | 'screening'
  | 'running'
  | 'paused'
  | 'attention'
  | 'achieved'
  | 'stopped';
export interface KnowledgePaper {
  id: string;
  title: string;
  doi: string;
  reference?: string;
  year: string;
  journal: string;
  topic: string;
}
export interface KnowledgeHypothesis {
  id: string;
  label?: string;
  strategy?: Direction;
  text: string;
  paperIds: string[];
  basis: string;
}
export interface KnowledgeExperiment {
  id: string;
  branchId: string;
  round: number;
  stage: BranchStage;
  experimentId?: number;
  actual?: number;
  steps: number;
  exact: number;
  reason: string;
}
export interface KnowledgeTarget {
  id: string;
  name: string;
  smiles: string;
  hypothesisId: string;
  designId?: string;
  score: number; // 0..100 screening score
  basis: string;
  campaignId?: string;
  issue?: string;
  grantedCents?: number;
  status: 'shortlist' | 'funded' | 'waiting' | 'held' | 'retired' | 'attention' | 'winner';
  reason: string;
  allocatedCents: number;
  reservedCents: number;
  committedCents: number;
  latest?: number;
  experiments: KnowledgeExperiment[];
}
export interface KnowledgeFrame {
  id: string;
  at: number;
  title: string;
  state: ProgramState;
  priority?: string;
  allocation?: { target: string; roundCents: number; transfer: number; reason: string };
  budgetCents: number;
  reservedCents: number;
  committedCents: number;
  papers: KnowledgePaper[];
  hypotheses: KnowledgeHypothesis[];
  targets: KnowledgeTarget[];
}
export interface Program extends ProgramInput, KnowledgeFrame {
  findingId?: string;
  opinions?: { id: string; choice: Direction; text: string }[];
  rev: number;
  unit: LoopUnit;
  roundCents: number;
  frames: KnowledgeFrame[];
  issue?: string;
  source: string;
}
export interface KnowledgeTreeProps {
  program: Program;
  index: number;
  selected?: string;
  onIndex: (idx: number) => void;
  onSelect: (id: string) => void;
}
