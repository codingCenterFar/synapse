import { importWorkflow } from './adapter';
import { assertExperimentCapacity, emptyExperiment, hasExperimentName, MAX_EXPERIMENT_BYTES, restoreExperiment, type ExperimentRecord } from './experiment';
import { assessMaterial, collectMaterialDemands } from './materials';
import { validateWorkflow } from './validation';

const DRAFT_TYPE = 'synapse-experiment-draft';
// The transport also carries an optional check report and JSON indentation.
export const MAX_EXPERIMENT_IMPORT_BYTES = 8 * MAX_EXPERIMENT_BYTES;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export interface ExperimentImport {
  format: 'experiment' | 'workflow';
  record: ExperimentRecord;
}

export function parseExperimentImport(value: unknown): ExperimentImport {
  if (!isRecord(value) || value.type !== DRAFT_TYPE) {
    const record = emptyExperiment(importWorkflow(value));
    assertExperimentCapacity(record);
    return { format: 'workflow', record };
  }
  if (value.schemaVersion !== 1 && value.schemaVersion !== 2) {
    throw new Error('不支持此实验草稿版本。');
  }

  let stocks: unknown = value.stocks;
  let workflow: unknown = value.workflow;
  if (value.schemaVersion === 1) {
    if (!Array.isArray(value.materials)) throw new Error('实验草稿缺少物料核对列表。');
    const ids = new Set<string>();
    const checks: [string, unknown][] = [];
    for (const item of value.materials) {
      if (!isRecord(item) || !isRecord(item.demand) || typeof item.demand.id !== 'string'
        || !item.demand.id || ids.has(item.demand.id) || !Object.hasOwn(item, 'manualCheck')) {
        throw new Error('实验草稿的物料核对列表无效。');
      }
      ids.add(item.demand.id);
      if (item.manualCheck !== null) checks.push([item.demand.id, item.manualCheck]);
    }
    stocks = Object.fromEntries(checks);
    if (isRecord(workflow) && isRecord(value.metadata) && typeof value.metadata.name === 'string') {
      // Old exports could carry a name edited in Step 1 next to the last workflow name.
      workflow = { ...workflow, name: value.metadata.name };
    }
  }
  // Reported checks and assessments are informational. They are recomputed from
  // the restored parameters and manual stock entries.
  return {
    format: 'experiment',
    record: restoreExperiment({ document: workflow, metadata: value.metadata, stocks }),
  };
}

export async function readExperimentImport(file: File): Promise<ExperimentImport> {
  if (file.size > MAX_EXPERIMENT_IMPORT_BYTES) {
    throw new Error(`文件超过 ${MAX_EXPERIMENT_IMPORT_BYTES / 1024 / 1024} MB，无法导入。`);
  }
  let value: unknown;
  try {
    value = JSON.parse(await file.text());
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error('JSON 解析失败，请检查文件格式。');
    throw error;
  }
  return parseExperimentImport(value);
}

export function serializeExperimentPackage({ document, metadata, stocks }: ExperimentRecord): string {
  const exportedAt = new Date().toISOString();
  const source = {
    type: DRAFT_TYPE,
    schemaVersion: 2,
    exportedAt,
    metadata,
    workflow: document,
    stocks,
    inventoryConnection: 'none',
    notice: '草稿仅用于实验规划。物料可用量来自手动核对，不代表实时库存；未创建采购、设备或实验执行任务。',
  };
  const withReport = {
    ...source,
    validation: {
      checkedAt: exportedAt,
      basicInformationComplete: hasExperimentName(metadata.name),
      issues: validateWorkflow(document),
      executionReady: false,
    },
    materials: collectMaterialDemands(document).map((demand) => {
      const manualCheck = stocks[demand.id] ?? null;
      return { demand, manualCheck, assessment: assessMaterial(demand, manualCheck ?? undefined) };
    }),
  };
  // Keep large drafts portable even if their derived report would make the file
  // exceed the transport budget. Stop early when repeated report text alone
  // exceeds the limit, before creating a potentially enormous JSON string.
  const reportTooLarge = Symbol();
  let textLength = 0;
  try {
    const serialized = JSON.stringify(withReport, (key, value: unknown) => {
      textLength += key.length + (typeof value === 'string' ? value.length : 0);
      if (textLength > MAX_EXPERIMENT_IMPORT_BYTES) throw reportTooLarge;
      return value;
    }, 2);
    if (new Blob([serialized]).size <= MAX_EXPERIMENT_IMPORT_BYTES) return serialized;
  } catch (error) {
    if (error !== reportTooLarge) throw error;
  }
  return JSON.stringify(source);
}
