export type MoleculeRole = 'target' | 'intermediate' | 'starting';

export interface MoleculeNode {
  id: string;
  name: string;
  smiles: string;
  identity: string;
  role: MoleculeRole;
  purchasable?: boolean;
  referenceStock?: boolean;
}

export interface ReactionCondition {
  catalyst: string;
  ligand: string;
  solvent: string;
  reagents: string;
  temperatureC: number | null;
  concentrationM: number | null;
  purification: string;
  /** null = auto-inferred; true/false = explicit chemist override */
  isProtectingGroup: boolean | null;
  notes: string;
}

export interface ConditionRevision {
  at: string;
  summary: string;
  conditions: ReactionCondition;
}

export type ReactionStatus = 'valid' | 'manual';

export interface ReactionNode {
  id: string;
  name: string;
  description: string;
  inputIds: string[];
  outputId: string;
  status: ReactionStatus;
  estimatedSteps: number;
  conditions: ReactionCondition;
  conditionHistory: ConditionRevision[];
  manualNotes?: string;
  prediction?: { template: number; prior: number; filter: number };
}

export interface BrokenLink {
  id: string;
  upstreamIds: string[];
  downstreamId: string;
  reason: string;
  createdAt: string;
}

export interface WorkbenchGraph {
  targetId: string;
  molecules: Record<string, MoleculeNode>;
  reactions: Record<string, ReactionNode>;
  brokenLinks: Record<string, BrokenLink>;
}

export interface GraphHistoryEntry {
  at: string;
  summary: string;
  graph: WorkbenchGraph;
}

export type CritiqueDimension = 'convergence' | 'selectivity' | 'protecting_groups' | 'workup';
export type CritiqueDecision = 'pending' | 'accepted' | 'dismissed';

export interface CritiqueCard {
  id: string;
  dimension: CritiqueDimension;
  severity: DiagnosticSeverity;
  title: string;
  rationale: string;
  suggestion: string;
  targetNodeId?: string;
  targetReactionId?: string;
  decision: CritiqueDecision;
  dismissReason?: string;
  decidedAt?: string;
}

export interface BridgeStepProposal {
  output: string;
  inputs: string[];
  template?: number;
  prior?: number;
  filtered?: number;
}

export interface BridgePathProposal {
  id: string;
  steps: BridgeStepProposal[];
  matchedUpstreams: string[];
  leaves: string[];
  score: number;
}

export interface BridgeFallbackPrecursor {
  smiles: string;
  formula: string;
  tanimoto: number;
  bestUpstream: string;
  stepsFromDownstream: BridgeStepProposal[];
}

export interface BridgeResult {
  ok: boolean;
  mode: 'exact' | 'fallback' | 'empty';
  paths: BridgePathProposal[];
  fallbackPrecursors: BridgeFallbackPrecursor[];
  elapsedMs: number;
  limited: boolean;
}

export interface BranchRecord {
  id: string;
  name: string;
  targetId: string;
  parentBranchId: string | null;
  isBaseline: boolean;
  createdAt: string;
  updatedAt: string;
  graph: WorkbenchGraph;
  past: GraphHistoryEntry[];
  future: GraphHistoryEntry[];
  critiques?: CritiqueCard[];
  critiqueEngine?: 'llm' | 'heuristic-fallback';
  critiqueModel?: string;
}

export type ScaleTier = 'mg' | 'g' | 'kg' | 'ton';

export interface BlacklistItem {
  id: string;
  label: string;
  smiles: string;
  identity: string;
}

export interface WorkbenchTargetMeta {
  id: string;
  name: string;
  smiles: string;
  origin: 'api' | 'demo' | 'examples';
  resultId: string;
  baseRouteId: string;
  baseRouteName: string;
}

export interface WorkbenchWorkspace {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  targets: WorkbenchTargetMeta[];
  activeTargetId: string;
  activeBranchId: string;
  branches: Record<string, BranchRecord>;
  blacklist: BlacklistItem[];
  scale: ScaleTier;
}

export type DiagnosticSeverity = 'error' | 'warn' | 'info';

export interface PrecheckIssue {
  id: string;
  severity: DiagnosticSeverity;
  category: 'atom-balance' | 'fg-conflict' | 'hazard' | 'invalid-smiles' | 'blacklist' | 'broken';
  nodeId?: string;
  reactionId?: string;
  brokenLinkId?: string;
  title: string;
  detail: string;
}

export interface PrecheckMechanismRisk {
  id: string;
  reactionId: string;
  rule: string;
  minScale: ScaleTier;
  gSeverity: DiagnosticSeverity;
  kgSeverity: DiagnosticSeverity;
  tonSeverity: DiagnosticSeverity;
  standard: string;
  title: string;
  detail: string;
}

export interface PrecheckResult {
  engine: 'rdkit' | 'client-fallback';
  elapsedMs: number;
  issues: PrecheckIssue[];
  pgReactionIds: string[];
  mechanismRisks?: PrecheckMechanismRisk[];
  stockMoleculeIds?: string[];
  stockCatalogSize?: number;
}

export interface ScaleAlert {
  id: string;
  severity: DiagnosticSeverity;
  reactionId?: string;
  brokenLinkId?: string;
  rule: string;
  title: string;
  detail: string;
  scale: ScaleTier;
  standard?: string;
  source?: 'condition' | 'mechanism' | 'patent-precedent';
  patentRef?: string;
}

export type ScaleGateStatus = 'verified-pass' | 'incomplete' | 'warn' | 'bottleneck';

export interface ScaleAssessment {
  status: ScaleGateStatus;
  badgeLabel: string;
  summary: string;
  alerts: ScaleAlert[];
  errorCount: number;
  warnCount: number;
  incompleteReactionIds: string[];
  patentBackedReactionIds: string[];
}

export interface FavoriteReaction {
  id: string;
  name: string;
  category: 'reaction' | 'reagent';
  createdAt: string;
  conditions: ReactionCondition;
  sampleSmiles?: string;
  notes?: string;
}

export interface BatchSuggestion {
  id: string;
  targetReactionId?: string;
  targetNodeId?: string;
  title: string;
  currentSummary: string;
  alternativeSuggestion: string;
  patchConditions?: Partial<ReactionCondition>;
}

export interface BatchCommandResult {
  ok: boolean;
  engine: 'rule-batch' | 'llm';
  model?: string;
  summary: string;
  matchedReactionIds: string[];
  matchedMoleculeIds: string[];
  suggestions: BatchSuggestion[];
}
