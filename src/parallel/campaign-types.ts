import type { Direction, LoopMetric, LoopUnit } from './loop-types';

export interface CampaignInput {
  target: { smiles: string; name: string };
  metric: LoopMetric;
  goal: { operator: 'gte' | 'lte'; value: number };
  budgetCents: number;
  maxRounds: number; // total generations including the first, 1..8
  width: number; // maximum simultaneous drafts in a generation, 1..3
}
export interface CampaignMember {
  id: string;
  model: string;
  role: string;
  choice?: Direction;
  opinion?: string;
}
export type CampaignStatus =
  | 'planning'
  | 'exploring'
  | 'tracking'
  | 'reviewing'
  | 'attention'
  | 'paused'
  | 'achieved'
  | 'stopped';
export type BranchStage =
  | 'candidate'
  | 'reserved'
  | 'sending'
  | 'uncertain'
  | 'verifying'
  | 'tracking'
  | 'measured'
  | 'retired'
  | 'advanced'
  | 'winner'
  | 'blocked';
export interface CampaignBranch {
  id: string; // A1, B1, A2... unique within campaign
  shared?: number;
  parent?: string;
  round: number;
  direction: Direction;
  stage: BranchStage;
  member: string;
  steps: number;
  exact: number;
  score: number;
  title: string;
  reason: string;
  allocationCents: number; // held/consumed by this draft
  requestKey?: string;
  experimentId?: number;
  code?: string;
  status?: string;
  actual?: number;
}
export interface CampaignFrame {
  budgetCents: number;
  maxRounds: number;
  id: string;
  at: number;
  title: string;
  round: number;
  state: CampaignStatus;
  branches: CampaignBranch[];
  team: CampaignMember[];
  reservedCents: number;
  committedCents: number;
}
export interface Campaign extends CampaignInput, CampaignFrame {
  programId?: string;
  issue?:
    | 'conflict'
    | 'budget'
    | 'limit'
    | 'source'
    | 'receipt'
    | 'models'
    | 'routes'
    | 'service'
    | 'capacity';
  priority?: string;
  source: 'local' | 'intranet';
  unit: LoopUnit;
  rev: number;
  roundCents: number;
  frames: CampaignFrame[];
}
export interface CampaignSpaceProps {
  campaign: Campaign;
  index: number; // 0..frames.length-1, last = live
  selected?: string;
  onSelect: (id: string) => void;
  onIndex: (i: number) => void;
}
