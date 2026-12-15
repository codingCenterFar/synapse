import { describe, expect, it } from 'vitest';
import userWorkflow from '../data/user-workflow.json';
import { builtinTemplate } from './catalog';
import { emptyExperiment, MAX_EXPERIMENT_BYTES } from './experiment';
import { MAX_EXPERIMENT_IMPORT_BYTES, parseExperimentImport, readExperimentImport, serializeExperimentPackage } from './experiment-package';
import type { ManualStockEntry } from './materials';

const stockId = 'material:MI251000000004';
const stock: ManualStockEntry = { available: '2', unit: 'g', source: 'manual', sourceNote: '交接用库位记录', updatedAt: '2026-12-09T12:00:00.000Z' };

function draft() {
  const record = emptyExperiment(builtinTemplate('reference'));
  record.metadata.owner = '测试负责人';
  record.stocks[stockId] = stock;
  return record;
}

describe('experiment package', () => {
  it('round trips the full workflow and all stock checks and recomputes summaries', () => {
    const record = draft();
    record.stocks['material:former-material'] = { ...stock, available: '-1' };
    const exported = JSON.parse(serializeExperimentPackage(record));
    expect(exported.schemaVersion).toBe(2);
    expect(exported.validation.executionReady).toBe(false);
    const desiccant = exported.materials.find((item: { demand: { id: string } }) => item.demand.id === stockId);
    expect(desiccant.assessment.deficit).toBe(3);
    exported.validation = { executionReady: true, issues: [{ message: '过期检查' }] };
    desiccant.assessment.deficit = 999;

    const imported = parseExperimentImport(exported);
    expect(imported.format).toBe('experiment');
    expect(imported.record).toEqual(record);
    const recomputed = JSON.parse(serializeExperimentPackage(imported.record));
    expect(recomputed.validation.executionReady).toBe(false);
    expect(recomputed.validation.issues).not.toContainEqual({ message: '过期检查' });
    expect(recomputed.materials.find((item: { demand: { id: string } }) => item.demand.id === stockId).assessment.deficit).toBe(3);
  });

  it('restores the original v1 report format and older standalone workflows', () => {
    const original = draft();
    const legacy = {
      type: 'synapse-experiment-draft',
      schemaVersion: 1,
      metadata: { ...original.metadata, name: '旧版实验名称' },
      workflow: original.document,
      materials: [{ demand: { id: stockId }, manualCheck: stock }, { demand: { id: 'material:none' }, manualCheck: null }],
    };
    const restored = parseExperimentImport(legacy).record;
    expect(restored.document.name).toBe('旧版实验名称');
    expect(restored.metadata).toEqual(legacy.metadata);
    expect(restored.stocks).toEqual(original.stocks);
    expect(parseExperimentImport(original.document)).toEqual({ format: 'workflow', record: emptyExperiment(original.document) });
    const raw = parseExperimentImport(userWorkflow);
    expect(raw.format).toBe('workflow');
    expect(raw.record.document.nodes).toHaveLength(5);
    expect(raw.record.document.edges).toHaveLength(0);
  });

  it('rejects corrupt source records without treating informational reports as state', () => {
    const exported = JSON.parse(serializeExperimentPackage(draft()));
    expect(() => parseExperimentImport({ ...exported, schemaVersion: 9 })).toThrow(/版本/);
    expect(() => parseExperimentImport({ ...exported, metadata: { ...exported.metadata, workflowId: 'other' } })).toThrow(/身份/);
    expect(() => parseExperimentImport({ ...exported, stocks: { [stockId]: { ...stock, available: 2 } } })).toThrow(/核对记录/);
    expect(() => parseExperimentImport({ ...exported, workflow: { ...exported.workflow, edges: [{ id: 'broken', source: 'missing', target: 'missing' }] } })).toThrow(/不存在的节点/);
    expect(() => parseExperimentImport({
      ...exported,
      schemaVersion: 1,
      materials: [{ demand: { id: stockId }, manualCheck: stock }, { demand: { id: stockId }, manualCheck: null }],
    })).toThrow(/物料核对列表/);
    expect(() => parseExperimentImport({
      ...exported,
      metadata: { ...exported.metadata, notes: 'x'.repeat(MAX_EXPERIMENT_BYTES) },
    })).toThrow(/2 MB/);
  });

  it('rejects malformed JSON and oversized uploads before parsing the file', async () => {
    await expect(readExperimentImport(new File(['{broken'], 'invalid.json'))).rejects.toThrow(/JSON 解析失败/);
    let fileRead = false;
    const oversized = {
      size: MAX_EXPERIMENT_IMPORT_BYTES + 1,
      text: async () => { fileRead = true; return '{}'; },
    } as File;
    await expect(readExperimentImport(oversized)).rejects.toThrow(/文件超过/);
    expect(fileRead).toBe(false);
  });

  it('keeps a near-limit source portable when the derived report repeats long labels', () => {
    const record = draft();
    const node = record.document.nodes.find((item) => item.data.kind === 'operation')!;
    node.data.operationName = 'x'.repeat(MAX_EXPERIMENT_BYTES / 2);
    for (let index = 0; index < 20; index++) {
      const key = `material-${index}`;
      node.data.fields.push({ key, category: 'OBJECT' });
      node.data.parameters[key] = { name: key, code: key };
    }
    const serialized = serializeExperimentPackage(record);
    expect(new Blob([serialized]).size).toBeLessThan(MAX_EXPERIMENT_IMPORT_BYTES);
    const exported = JSON.parse(serialized);
    expect(exported.materials).toBeUndefined();
    expect(parseExperimentImport(exported).record).toEqual(record);
  });
});
