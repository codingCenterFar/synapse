export interface MoleculeInput {
  smiles: string;
  targetSmiles?: string;
  molfile?: string;
  name?: string;
  mode: 'molecule' | 'reaction';
}
export interface InferenceOptions {
  maxRoutes: number;
  maxSteps: number;
  strategy: 'balanced' | 'shortest' | 'available';
}
export interface SynthesisNode {
  id: string;
  name: string;
  smiles: string;
  referenceStock?: boolean;
  kind: 'target' | 'intermediate' | 'starting';
}
export interface SynthesisEdge {
  id: string;
  source: string;
  target: string;
  label: string;
}
export interface ReactionStep {
  prediction?: { template: number; prior: number; filter: number };
  id: string;
  name: string;
  inputs: string[];
  output: string;
  description: string;
}
export interface SynthesisRoute {
  id: string;
  name: string;
  description: string;
  score: number;
  steps: number;
  availability: number;
  duration: string;
  nodes: SynthesisNode[];
  edges: SynthesisEdge[];
  reactions: ReactionStep[];
  model?: { solved: boolean; matched: number; total: number };
}
export interface InferenceModel {
  name: string;
  version: string;
  dataset: string;
  stock: string;
  elapsedMs: number;
}
export interface InferenceResult {
  id: string;
  input: MoleculeInput;
  routes: SynthesisRoute[];
  source: 'demo' | 'api';
  /** Actual request channel. Legacy history and built-in examples omit it. */
  routeProvider?: 'intranet' | 'local' | 'remote';
  createdAt: string;
  notice?: string;
  model?: InferenceModel;
}
export interface MoleculeExample {
  id: string;
  name: string;
  englishName: string;
  formula: string;
  smiles: string;
  complexity: string;
}
