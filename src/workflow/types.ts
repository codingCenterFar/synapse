import type { InferenceOptions, MoleculeInput } from '../types';

export interface PropertySchema {
  key: string;
  name?: string | null;
  category: string;
  required?: boolean;
  value?: unknown;
  description?: string | null;
  meta_data?: {
    unit?: string;
    quantity_for?: string;
    unit_field?: string;
    options?: { label: string; value: string | number }[];
    schema?: PropertySchema[];
    max_length?: number;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}
export interface WorkflowPlatform {
  id: number;
  code: string;
  name: string;
  shortName: string;
  group: string;
  description: string;
  reserved?: boolean;
}
export interface WorkflowOperation {
  code: string;
  name: string;
  platformId: number;
  fields: PropertySchema[];
  defaults: Record<string, unknown>;
  sourceData: Record<string, unknown>;
}
export interface WorkflowNodeData extends Record<string, unknown> {
  kind: 'operation' | 'platform' | 'start' | 'end';
  platformId: number;
  operationCode: string;
  operationName: string;
  fields: PropertySchema[];
  parameters: Record<string, unknown>;
  note: string;
  reactionId?: string;
  sourceData?: Record<string, unknown>;
}
export interface WorkflowNode {
  id: string;
  type: 'workflow';
  position: { x: number; y: number };
  parentId?: string;
  extent?: 'parent';
  width?: number;
  height?: number;
  style?: { width: number; height: number };
  data: WorkflowNodeData;
  /** Native envelope only. The grouped preset lives in data.sourceData. */
  accsNode?: {
    order: number;
    envelope: Record<string, unknown>;
    layout: { x: number; y: number; width?: number; height?: number };
  };
}
export interface WorkflowEdge {
  id: string;
  source: string;
  target: string;
  accsEdge?: Record<string, unknown>;
}
export interface AccsExperiment {
  id: number;
  code: string;
  version: number;
  status: string;
  categoryId?: number;
  tags: string[];
}
export interface WorkflowRouteProvenance {
  batchId: string;
  resultId: string;
  source: 'demo' | 'api';
  routeProvider?: 'local' | 'intranet' | 'remote';
  createdAt: string;
  adoptedAt: string;
  options: InferenceOptions;
  input: MoleculeInput;
}
export interface WorkflowScenarioBranch {
  workspaceId: string;
  branchId: string;
  branchName: string;
  targetScale: 'mg' | 'g' | 'kg' | 'ton';
  totalSteps: number;
  lls: number;
  manualSteps: { reactionId: string; name: string; estimatedSteps: number; notes: string }[];
  scaleAlerts: { title: string; detail: string; severity: 'error' | 'warn' | 'info' }[];
  acceptedCritiques: { dimension: string; title: string; suggestion: string }[];
}
export interface WorkflowRouteLink {
  routeId: string;
  routeName: string;
  target: { name: string; smiles: string };
  reactions: { id: string; name: string }[];
  provenance?: WorkflowRouteProvenance;
  scenarioBranch?: WorkflowScenarioBranch;
}
export interface WorkflowDocument {
  schemaVersion: 2;
  id: string;
  name: string;
  description: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  route?: WorkflowRouteLink;
  notices: string[];
  updatedAt: string;
  accs?: AccsExperiment;
}
export interface WorkflowIssue {
  severity: 'error' | 'warning';
  code: string;
  message: string;
  nodeId?: string;
  field?: string;
}
export interface SavedWorkflowTemplate { id: string; name: string; savedAt: string; document: WorkflowDocument; }
