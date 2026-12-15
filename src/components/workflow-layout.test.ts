import { describe, expect, it } from 'vitest';
import { builtinTemplate } from '../workflow/catalog';
import { arrangeWorkflow } from './workflow-layout';

describe('experiment canvas layout', () => {
  it('keeps platform operations relative and pairs platforms only on a wide canvas', () => {
    const workflow = builtinTemplate('reference');
    const [left, right] = workflow.nodes.filter(({ data }) => data.kind === 'platform');
    const start = workflow.nodes.find(({ data }) => data.kind === 'start')!;
    const end = workflow.nodes.find(({ data }) => data.kind === 'end')!;
    const full = arrangeWorkflow(workflow, 680)!;
    const narrow = arrangeWorkflow(workflow, 370)!;
    expect(full[left.id].y).toBe(full[right.id].y);
    expect(full[right.id].x).toBeGreaterThan(full[left.id].x + left.width!);
    expect(narrow[right.id].y).toBeGreaterThan(narrow[left.id].y + left.height!);
    expect(full[start.id].y).toBeLessThan(full[left.id].y);
    expect(full[end.id].y).toBeGreaterThan(full[right.id].y + right.height!);
    for (const operation of workflow.nodes.filter(({ parentId }) => parentId)) {
      expect(full[operation.id]).toEqual(narrow[operation.id]);
      expect(full[operation.id].x).toBe(36);
    }
  });

  it('leaves a cyclic graph in place', () => {
    const workflow = builtinTemplate('reference');
    const stages = workflow.nodes.filter(({ data }) => data.kind === 'operation');
    workflow.edges.push({ id: 'cycle-back', source: stages[1].id, target: stages[0].id });
    expect(arrangeWorkflow(workflow, 680)).toBeNull();
  });
});
