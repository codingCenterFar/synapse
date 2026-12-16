export type ConditionRole = 'solvent' | 'catalyst' | 'reagent';
export interface Condition {
  role: ConditionRole;
  value: string;
  // Number of distinct supporting patents in the neighborhood.
  support: number;
  sources: string[];
}
export interface Patent {
  id: string;
  // The index counts data rows starting at 1, excluding the CSV header.
  row: number;
  match: 'exact' | 'analog';
  similarity: number;
  conditions: Partial<Record<ConditionRole, string>>;
}
export interface Paper {
  title: string;
  journal: string;
  year: string;
  doi: string;
  url: string;
  provider: string;
}
export interface StepEvidence {
  reactionId: string;
  topic: string;
  retrievedAt: string;
  patents: Patent[];
  papers: Paper[];
  literature: 'ok' | 'empty' | 'offline';
  model: string;
  neighbors: number;
  predictions: Condition[];
  state: 'ok' | 'weak' | 'empty' | 'unavailable';
}
export interface EvidenceBundle {
  version: 1;
  resultId: string;
  routeId: string;
  steps: StepEvidence[];
}
