import type { LabOutcome, OutcomeTarget } from './evolution-types';
export type LoopMetric = LabOutcome['metric'];
export type LoopUnit = LabOutcome['unit'];
export interface Reading {
  recordId: string;
  updateId: string;
  metric: LoopMetric;
  value: number;
  unit: LoopUnit;
  observedAt: number;
  updatedAt: number;
}
export interface Forecast {
  metric: LoopMetric;
  unit: LoopUnit;
  value: number;
  tolerance: number;
  forecastAt: number;
  source: string;
}
export interface MonitorStep {
  id: string;
  name: string;
  code: string;
  status: string;
}
export interface MonitorSnapshot {
  experimentId: number;
  code: string | null;
  version: number | null;
  batchId: string | null;
  terminal: boolean;
  status: string;
  completedAt: number | null;
  updatedAt: number | null;
  stepTotal: number | null;
  resultState: 'unconfigured' | 'invalid-config' | 'pending' | 'empty' | 'unavailable' | 'mismatch' | 'ready';
  results: Reading[];
  forecasts: Forecast[];
  steps: MonitorStep[];
}
export interface WatchRequest {
  targetId: string;
  snapshot: MonitorSnapshot;
  metric: LoopMetric;
  forecast?: Forecast;
  /** A goal is not a prediction. */
  goal?: { value: number; operator: 'gte' | 'lte' };
  auto: boolean;
  interval: number; // seconds
}
export interface WatchDialogProps {
  station?: boolean;
  open: boolean;
  history?: LabOutcome[];
  options: OutcomeTarget[];
  initial?: string;
  initialExperiment?: number;
  onSave: (request: WatchRequest) => void;
  onClose: () => void;
}
export type LoopPhase =
  | 'watching'
  | 'received'
  | 'deviation'
  | 'reviewing'
  | 'planning'
  | 'draft'
  | 'aligned'
  | 'blocked';
export interface LoopMember {
  id: string;
  model: string;
  role: string;
  state: 'waiting' | 'active' | 'done' | 'error';
}
export interface LoopVisual {
  experimentId: number;
  code: string;
  status: string;
  batchId: string | null;
  phase: LoopPhase;
  paused: boolean;
  steps: MonitorStep[];
  stepTotal: number | null;
  smiles?: string;
  name?: string;
  metric: LoopMetric;
  unit: LoopUnit;
  expected?: number;
  tolerance?: number;
  actual?: number;
  delta?: number;
  goal?: number;
  team: LoopMember[];
  direction?: string;
  draft?: { steps: number; title: string };
}
export type LoopStage = 'experiment' | 'evidence' | 'review' | 'proposal';
export interface LoopSpaceProps {
  data: LoopVisual;
  selectedStep?: string;
  stage: LoopStage;
  onStage: (s: LoopStage) => void;
  onStep?: (id: string) => void;
}

import type { Goal } from '../assistant/mission/intent';
import type { Run } from '../assistant/mission/engine';
import type { InferenceOptions } from '../types';
import type { BranchEvidence } from './evolution-types';
export const directions = {
  Evidence: '优先核查来源',
  Alternate: '比较不同路径',
  Materials: '优先核对原料',
  Steps: '优先缩短路线',
} as const;
export type Direction = keyof typeof directions;
export interface ReviewMember extends LoopMember {
  profile: string;
  skill: string;
  choice?: Direction;
  text?: string;
}
export interface LoopSeed {
  target: BranchEvidence;
  goal: Goal;
  path?: string;
}
export interface LoopPlan {
  id: string;
  run: Run;
  options: InferenceOptions;
  same?: boolean;
  direction: Direction;
  at: number;
  target: BranchEvidence;
  retainedId?: string;
}
export interface LoopEvent {
  at: number;
  phase: LoopPhase;
  message: string;
}
export interface LoopWatch {
  id: string;
  parent?: string;
  binding: WatchRequest;
  seed?: LoopSeed;
  earliestObservedAt?: number;
  approvedProfiles?: string[];
  latest: MonitorSnapshot;
  batch: string | null;
  locked?: Forecast;
  reading?: Reading;
  outcomeId?: string;
  mode: Direction | 'Auto';
  phase: LoopPhase;
  paused: boolean;
  auto: boolean;
  checkedAt: number;
  reason?: string;
  problem?: string;
  syncProblem?: string;
  team: ReviewMember[];
  decision?: Direction;
  summary?: string;
  progress?: string;
  plan?: LoopPlan;
  events: LoopEvent[];
}
