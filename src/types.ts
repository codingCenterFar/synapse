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
  kind: 'target' | 'intermediate' | 'starting';
}
export interface SynthesisEdge { id: string; source: string; target: string; label: string; }
export interface ReactionStep {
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
}
export interface InferenceResult {
  id: string;
  input: MoleculeInput;
  routes: SynthesisRoute[];
  source: 'demo' | 'api';
  createdAt: string;
  notice?: string;
}
export interface MoleculeExample { id: string; name: string; englishName: string; formula: string; smiles: string; complexity: string; }
