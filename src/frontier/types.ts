export type Kind = 'paper' | 'patent' | 'experiment';
export type Metric = 'yield' | 'purity' | 'duration' | 'cost';
export type Reading = { metric: Metric; value: number; unit: string };
export interface Source {
  id: string;
  kind: Kind;
  title: string;
  reference: string;
  text: string;
  keywords: string[];
  smiles: string[];
  reading?: Reading;
}
export interface Expansion {
  finding: string;
  parent: string;
}
export interface Design {
  generation?: number;
  derivedFrom?: string;
  id: string;
  name: string;
  smiles: string;
  parent: string;
  change: string;
  score: number;
  basis: string;
  sourceIds: string[];
}
export interface Criterion {
  metric: Metric;
  value: number;
  operator: 'gte' | 'lte';
}
export interface Finding {
  suggestion?: Criterion;
  id: string;
  title: string;
  terms: string[];
  sourceIds: string[];
  hypothesis: string;
  basis: string;
  designs: Design[];
}
export interface Discovery {
  findings: Finding[];
  warnings: string[];
}
export type Mark = 'pin' | 'exclude';
export type Marks = Record<string, Mark>;
export type Focus = { kind: 'source' | 'finding' | 'design'; id: string };
export interface TreeProps {
  sources: Source[];
  findings: Finding[];
  selected?: Focus;
  onSelect: (target?: Focus) => void;
  marks: Marks;
  fresh: string[];
  paused: boolean;
}

// A selection carries source material and identifiers. The server recomputes
// structures, membership and scores, never accepting a supplied route or reading.
export interface FrontierSeed {
  sources: Source[];
  marks: Marks;
  expansions: Expansion[];
  findingId: string;
  designIds: string[];
}
export interface Handoff {
  seed: FrontierSeed;
  suggestion?: Criterion;
  title: string;
  names: string[];
}
