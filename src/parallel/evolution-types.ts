import type { PoolSkill, SkillScores } from './pool-types';

export interface EvolutionNode {
  id: string; // opaque stable deployment identity
  slot: string; // P1..8 at the time
  model: string;
  role: string;
  scores?: SkillScores; // actual routing scores at this instant
  active: boolean;
  runs: number; // studies attended
  correct: number; // dynamic task results
  attempts: number;
}
export type LinkKind = 'challenge' | 'verify' | 'agree' | 'dissent';
export interface EvolutionLink {
  from: string;
  to: string;
  kind: LinkKind;
  count: number; // cumulative through this frame
}
export interface EvolutionFrame {
  studyId?: string;
  id: string;
  at: number;
  kind: 'study' | 'ruling' | 'result' | 'evaluation' | 'correction';
  label: string;
  nodes: EvolutionNode[];
  links: EvolutionLink[];
}
export interface OutcomeTarget {
  id: string; // unique immutable run/branch/revision/route key
  projectId: string;
  branch: string;
  revision: number;
  resultId: string;
  routeId: string;
  candidate: number;
  at: number;
}
export interface LabOutcome {
  id: string; // unique record id
  targetId: string;
  at: number;
  metric: 'yield' | 'purity' | 'duration' | 'cost';
  unit: '%' | 'min' | 'CNY';
  value: number;
  threshold: number;
  operator: 'gte' | 'lte';
  source: string;
  observedAt: number;
  origin: 'manual' | 'json' | 'accs';
  replaces?: string;
}
export interface BranchEvidence extends OutcomeTarget {
  steps: number;
  score: number;
  availability: number;
  stock: boolean;
  total: number;
  covered: number;
  exact: number;
  papers: number;
  patents: number;
  offline: boolean;
  warnings: number;
  errors: number;
  limit?: number;
  conflict: boolean;
}
export interface StudyEvidence {
  id: string; // unique project and cycle key
  projectId: string;
  cycle: number;
  at: number;
  branches: BranchEvidence[];
  votes: { branch: string; revision: number; guest: boolean }[];
  gaps: number;
  conflicts: number;
  challenges: number;
  ruled?: string;
}
export type TaskTrigger = 'difficulty' | 'dispute' | 'outcome';
export interface EvolutionTask {
  id: string; // stable across calls, scope to study+facts
  studyId: string;
  trigger: TaskTrigger;
  skill: PoolSkill;
  title: string;
  question: string;
  summary: string;
  options: string[]; // 4 unique options
  expected: number; // 0 based
  explanation: string;
  outcomeIds: string[]; // all dependencies
}

export interface Participant {
  id: string;
  slot: string;
  model: string;
  role: string;
  active: boolean;
}
export interface RecordedStudy extends StudyEvidence {
  chair: string;
  participants: Participant[];
  links: EvolutionLink[];
  plan?: string;
}
export interface TestReceipt {
  taskId: string;
  studyId: string;
  profile: string;
  at: number;
  answer: number;
}
export interface EvolutionBook {
  rounds: RecordedStudy[];
  outcomes: LabOutcome[];
  receipts: TestReceipt[];
  frames: EvolutionFrame[];
}
