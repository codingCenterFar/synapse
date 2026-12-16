import { describe, it, expect } from 'vitest';
import { createLinkedCopy, readLibrary, verifyTraversal } from './experiments';
import { builtinTemplate } from '../workflow/catalog';
import { parseExperimentImport, serializeExperimentPackage } from '../workflow/experiment-package';
import { localAnswer } from '../assistant/logic';
import { scopeFor, useAssistant } from '../assistant/bridge';

const row = {
  id: 23,
  code: 'EX-23',
  name: '模板 23',
  current_version: 2,
  status: 'DRAFT',
  tags: [{ label: 'test' }],
};
const list = { success: true, total: 27, data: [{ ...row, created_by: { email: 'private' } }] };
const doc = builtinTemplate('reference');
const ops = doc.nodes.filter((n) => n.data.kind === 'operation');
const steps = ops.map((n) => ({ id: n.id, parentNode: n.parentId, data: { code: n.data.operationCode } }));
describe('企业实验交接', () => {
  it('同页只列一次，摘要不能作为详情，个人信息不进入列表', () => {
    const library = readLibrary([list, list, list]);
    expect(library.total).toBe(27);
    expect(library.list).toHaveLength(1);
    expect(library.previews.size).toBe(0);
    expect(JSON.stringify(library.list)).not.toContain('private');
    expect(() => readLibrary([{ ...list, success: false }])).toThrow();
  });
  it('按 ID、父节点和连线顺序核对步骤', () => {
    expect(verifyTraversal(doc, { data: steps })).toBe(3);
    for (const data of [
      [...steps].reverse(),
      [steps[0], ...steps],
      steps.slice(1),
      [{ ...steps[0], parentNode: 'other' }, ...steps.slice(1)],
    ])
      expect(() => verifyTraversal(doc, { data })).toThrow();
  });
  it('新副本保留显式的反应映射，支持多对一和完整包恢复', () => {
    const link = {
      routeId: 'abc',
      routeName: 'A',
      target: { name: '目标', smiles: 'CO' },
      reactions: [{ id: 'r', name: 'R' }],
    };
    const record = createLinkedCopy(doc, link, new Map(ops.slice(0, 2).map((op) => [op.id, 'r'])));
    expect(record.document.id).not.toBe(doc.id);
    expect(record.document.route).toEqual(link);
    expect(doc.nodes.every((n) => !n.data.reactionId)).toBe(true);
    const copy = parseExperimentImport(JSON.parse(serializeExperimentPackage(record))).record;
    expect(copy.document.nodes.filter((n) => n.data.reactionId === 'r')).toHaveLength(2);
    expect(() => createLinkedCopy(doc, link, new Map([[ops[0].id, 'wrong']]))).toThrow();
    expect(() => createLinkedCopy(doc, link, new Map([['missing', 'r']]))).toThrow();
  });
  it('问助理预览指定编号时只给出打开入口', () => {
    const scope = scopeFor('workflow', false, {
      ...useAssistant.getState(),
      pages: {
        workflow: {
          view: 'workflow',
          name: 'test',
          step: 1,
          document: doc,
          stocks: {},
          gotoStep() {},
          locate() {},
          apply: () => null,
          back() {},
        },
      },
    });
    expect(localAnswer(scope, '打开企业实验 23')?.actions?.[0]).toMatchObject({
      kind: 'enterprise',
      experimentId: 23,
    });
  });
});
