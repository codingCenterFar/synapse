import type { LoopMetric, LoopUnit, LoopPhase, Direction } from './loop-types';
export type StationPhase = LoopPhase | 'decision' | 'queued' | 'archived';
export type DispatchStage =
  | 'pending'
  | 'approved'
  | 'sending'
  | 'uncertain'
  | 'verifying'
  | 'linked'
  | 'rejected'
  | 'withdrawn'
  | 'invalidated';
export interface StationNode {
  autonomy?: AutonomyView;
  dispatch?: DispatchStage;
  linkedId?: number;
  audit?: {
    mandate?: string;
    planId: string;
    key?: string;
    approvedAt?: number;
    requestedAt?: number;
    receipt?: { experimentId: number; code: string; version: number };
    reason?: string;
  };
  smiles?: string;
  id: string;
  experimentId: number;
  code: string;
  batchId: string | null;
  version: number;
  round: number;
  parent?: string;
  name: string;
  status: string;
  phase: StationPhase;
  paused: boolean;
  metric: LoopMetric;
  unit: LoopUnit;
  actual?: number;
  expected?: number;
  tolerance?: number;
  delta?: number;
  steps: number | null; // step status records, not percentage
  checkedAt: number | null;
  direction?: Direction;
  unread: number;
}
export interface StationFrame {
  id: string;
  at: number;
  watchId: string;
  kind: string;
  title: string;
  nodes: StationNode[];
}
export interface StationSpaceProps {
  onAutonomy?: (id: string) => void;
  onReview?: (id: string) => void;
  frames: StationFrame[];
  index: number;
  selected?: string;
  onSelect: (id: string) => void;
  onIndex: (i: number) => void;
}
import type { Forecast, Reading, MonitorSnapshot, ReviewMember, WatchRequest } from './loop-types';
import type { OutcomeTarget } from './evolution-types';
export interface StationJob extends StationNode {
  hasChild?: boolean;
  offerId?: string;
  submission?: {
    mandate?: string;
    key?: string;
    approvedAt?: number;
    requestedAt?: number;
    receipt?: { experimentId: number; code: string; version: number };
    childId?: string;
    message?: string;
    voided?: boolean;
    canCheck: boolean;
    nextCheck?: number;
  };
  target: OutcomeTarget;
  rev: number;
  at: number;
  last: string;
  auto: boolean;
  interval: number;
  goal?: WatchRequest['goal'];
  resultState: MonitorSnapshot['resultState'];
  reading?: Reading;
  forecast?: Forecast;
  description: string;
  team: Omit<ReviewMember, 'profile'>[];
  problem?: string;
  summary?: string;
  canCompare: boolean;
  branch: string;
  routeSource: string;
  next: number | null;
  records: MonitorSnapshot['steps'];
  proposal?: {
    direction: Direction;
    steps: number;
    candidate: number;
    same?: boolean;
    exact: number;
    total: number;
    warnings: number;
    offline: boolean;
    description: string;
  };
  nextTarget?: OutcomeTarget;
}
export interface StationNotice {
  id: string;
  watchId: string;
  at: number;
  kind: string;
  title: string;
  seen: number;
  delivery: 'local' | 'pending' | 'sent' | 'failed' | 'superseded';
  attempts: number;
  due: number;
}
export interface StationInfo {
  seminarsEnabled?: boolean;
  programsEnabled?: boolean;
  campaignsEnabled?: boolean;
  campaignProvider?: 'local' | 'intranet';
  roundCents?: number;
  submissionEnabled?: boolean;
  canApprove?: boolean;
  enabled: boolean;
  authenticated?: boolean;
  models?: { id: string; model: string }[];
  webhook?: boolean;
  accs?: boolean;
  unread?: number;
}
export interface StationData {
  seminars?: { id: string; goal: string; phase: string }[];
  programs?: import('./program-types').Program[];
  campaigns?: import('./campaign-types').Campaign[];
  sameHistory?: boolean;
  version: string;
  jobs: StationJob[];
  notices: StationNotice[];
  frames: StationFrame[];
  before?: number;
  unread: number;
}

export interface StationReviewData {
  id: string;
  rev: number;
  fingerprint: string;
  planId: string;
  name: string;
  smiles: string;
  round: number; // next round
  parent: {
    experimentId: number;
    code: string;
    version: number;
    batchId: string;
    recordId: string;
    updateId: string;
    metric: LoopMetric;
    actual: number;
    unit: LoopUnit;
    expected?: number;
    delta?: number;
  };
  proposal: NonNullable<StationJob['proposal']>;
  steps: { id: string; name: string; inputs: string[]; output: string; sources: string[] }[];
  auto: boolean;
  interval: number;
  goal?: WatchRequest['goal'];
}

/** Currency is integer CNY fen. Limits count new drafts after the anchor. */
export interface AutonomySettings {
  goal: { operator: 'gte' | 'lte'; value: number };
  budgetCents: number;
  maxRounds: number;
  directions: Direction[];
  maxSteps: number;
  minExact: number;
  allowSame: boolean;
  minReviewers: number;
}
export interface AutonomyView extends AutonomySettings {
  id: string;
  anchorId: string;
  currentId: string;
  version: number;
  state: 'active' | 'paused' | 'attention' | 'achieved' | 'revoked';
  message: string;
  committedCents: number;
  reservedCents: number;
  roundCents: number;
  usedRounds: number;
  reservedRounds: number;
  baseline?: number;
  latest?: number;
  at: number;
}
export type AutonomyCommand = 'authorize' | 'amend' | 'suspend' | 'continue' | 'revoke';
