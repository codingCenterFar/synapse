import { describe, expect, it } from 'vitest';
import { accsGraph } from './accs-graph';
import { importWorkflow, serializeWorkflow } from './adapter';
import { createWorkflowStore } from './store';
import { emptyExperiment } from './experiment';
import type { WorkflowDocument } from './types';

// Synthetic only: three containers and eleven generic review cards. No stored
// attachment, account information, chemistry or procedure values.
function fixture() {
  const account = { username: 'removed-by-test', email: 'removed-by-test', phone: 'removed-by-test' };
  const boundary = (type: string, y: number) => ({
    type,
    id: type,
    position: { x: 210, y },
    data: { name: type, category: 'basic', type },
  });
  const groups = [5, 3, 4].map((id, i) => {
    const type = ['FRP', 'SLP', 'REP'][i];
    const code = 'NOD-' + type;
    return {
      type,
      id: 'm' + id,
      isParent: true,
      moduleNodeId: id,
      position: { x: i * 380, y: 100 },
      dimensions: { width: 300, height: 400 },
      data: { id, name: '分组 ' + id, code, moduleNodeId: id, category: 'module', created_by_id: 91 },
    };
  });
  const children = groups.flatMap((group, i) =>
    Array.from({ length: [6, 4, 1][i] }, (_, j) => {
      const position = { x: 75, y: 43 + 80 * j };
      return {
        type: 'child',
        id: group.id + '-' + j,
        parentNode: group.id,
        moduleNodeId: group.moduleNodeId,
        position,
        dimensions: { width: 150, height: 40 },
        computedPosition: { x: group.position.x + position.x, y: group.position.y + position.y, z: 1001 },
        data: {
          id: j + 12,
          name: '节点 ' + j,
          code: 'TEST-' + i,
          category: 'submodule',
          module_node_id: group.moduleNodeId,
          module_node: {
            id: group.moduleNodeId,
            code: group.data.code,
            name: group.data.name,
            created_by: account,
          },
          preset: {
            id: 42,
            properties: [
              {
                name: '记录',
                properties: [
                  { key: 'label', category: 'STRING', required: null, meta_data: null, value: null },
                  { key: 'flag', category: 'BOOLEAN', value: false },
                  { key: 'count', category: 'INTEGER', value: 0 },
                  { key: 'unprovided', category: 'FLOAT' },
                ],
              },
              {
                name: '描述',
                properties: [
                  {
                    key: 'category',
                    category: 'ENUM',
                    value: '中文标签',
                    meta_data: { options: [{ label: '中文标签', value: 'tag' }] },
                  },
                  {
                    key: 'payload',
                    category: 'OBJECT',
                    value: { name: '记录', code: 'M-' + j, created_by: account },
                    meta_data: {
                      schema: [
                        { key: 'name', category: 'STRING' },
                        { key: 'code', category: 'STRING' },
                      ],
                    },
                  },
                ],
              },
            ],
          },
        },
      };
    }),
  );
  const nodes = [boundary('start', 0), boundary('end', 720), ...groups, ...children];
  const chain = ['start', ...children.map((n) => n.id), 'end'];
  const edges = chain.slice(1).map((target, i) => ({
    id: 'e' + i,
    source: chain[i],
    target,
    type: 'delete',
    animated: true,
    data: { sourceType: 'old', targetType: 'old', updated_by: account },
    sourceNode: { id: 'obsolete' },
    targetNode: { id: 'obsolete' },
  }));
  return {
    detail: {
      id: 11,
      code: 'SAMPLE',
      name: '多段流程',
      description: null,
      status: 'DRAFT',
      current_version: 3,
      category_id: 8,
      tags: [{ label: '教学', created_by: account }, null, { label: '示意' }],
      created_by: account,
      nodes,
      edges,
    },
    children,
    groups,
  };
}

const operation = (doc: WorkflowDocument) => doc.nodes.find((n) => n.data.kind === 'operation')!;
const roundTrip = (doc: WorkflowDocument) => importWorkflow(JSON.parse(serializeWorkflow(doc)));

describe('native ACCS graphs', () => {
  it('retains the experiment identity, visual hierarchy, original order, and only the supplied edges', () => {
    const { detail, children } = fixture();
    const source = structuredClone(detail);
    const doc = roundTrip(importWorkflow(detail));
    expect(doc.accs).toEqual({
      id: 11,
      code: 'SAMPLE',
      version: 3,
      status: 'DRAFT',
      categoryId: 8,
      tags: ['教学', '示意'],
    });
    expect(doc.nodes).toHaveLength(16);
    expect(doc.edges).toHaveLength(12);
    expect(doc.description).toBe('');
    expect(doc.nodes.filter((n) => n.data.kind === 'platform')).toHaveLength(3);
    expect(doc.nodes.filter((n) => n.data.kind === 'operation')).toHaveLength(11);
    const group = doc.nodes.find((n) => n.id === 'm5')!;
    const childrenInGroup = doc.nodes.filter((n) => n.parentId === group.id);
    expect(childrenInGroup).toHaveLength(6);
    for (const [i, child] of childrenInGroup.entries()) {
      expect(child.position.y).toBeGreaterThanOrEqual(58);
      expect(child.position.x + 224).toBeLessThanOrEqual(group.width!);
      expect(child.position.y + 145).toBeLessThanOrEqual(group.height!);
      if (i) expect(child.position.y - childrenInGroup[i - 1].position.y).toBeGreaterThanOrEqual(145);
    }
    expect(doc.nodes.find((n) => n.id === 'end')!.position.y).toBeGreaterThan(
      group.position.y + group.height!,
    );
    const graph = accsGraph(doc);
    expect(graph.nodes.map((n) => n.id)).toEqual(detail.nodes.map((n) => n.id));
    expect(graph.nodes[5].position).toEqual(children[0].position);
    expect(graph.edges.map((e) => [e.id, e.source, e.target])).toEqual(
      detail.edges.map((e) => [e.id, e.source, e.target]),
    );
    expect(detail).toEqual(source);
    for (const text of [JSON.stringify(doc), serializeWorkflow(doc), JSON.stringify(graph)]) {
      expect(text).not.toMatch(/removed-by-test|created_by|updated_by|obsolete|username|email|phone/);
    }
  });

  it('synchronizes edits to grouped presets and all edge copies while preserving null, false, zero and absent values', () => {
    const { detail } = fixture();
    const doc = roundTrip(importWorkflow({ data: detail }));
    const child = operation(doc);
    expect(child.data.fields).toHaveLength(6);
    expect(child.data.parameters).toMatchObject({ label: null, flag: false, count: 0, category: '中文标签' });
    expect(Object.hasOwn(child.data.parameters, 'unprovided')).toBe(false);
    child.data.parameters.count = 7;
    child.data.parameters.payload = { name: '更新后的记录', code: 'EDIT' };
    const graph = accsGraph(doc);
    const edited = graph.nodes.find((n) => n.id === child.id)!;
    expect(edited.data.preset).toMatchObject({
      properties: [
        {
          name: '记录',
          properties: [{ value: null }, { value: false }, { value: 7 }, { key: 'unprovided' }],
        },
        {
          name: '描述',
          properties: [{ value: '中文标签' }, { value: { name: '更新后的记录', code: 'EDIT' } }],
        },
      ],
    });
    expect(graph.edges[0].targetNode).toBe(edited);
    expect(graph.edges[1].sourceNode).toBe(edited);
    expect(graph.edges[0].data).toMatchObject({ sourceType: 'start', targetType: 'child' });
    const reloaded = importWorkflow(graph);
    expect(operation(reloaded).data.parameters.count).toBe(7);
    expect(reloaded.accs).toBeUndefined();
  });

  it('restores native metadata and an edited child from the draft library, including its current absolute position', () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        values.set(key, value);
      },
    };
    const store = createWorkflowStore(storage);
    const original = importWorkflow(fixture().detail);
    expect(store.getState().importExperiment(emptyExperiment(original))).toBeNull();
    const id = operation(original).id;
    store.getState().setParameter(id, 'label', '已改');
    store.getState().moveNode(id, { x: 24, y: 68 });
    const restored = createWorkflowStore(storage).getState().document;
    expect(restored.accs).toEqual(original.accs);
    const graph = accsGraph(restored);
    expect(graph.nodes.find((n) => n.id === id)).toMatchObject({
      position: { x: 24, y: 68 },
      computedPosition: { x: 24, y: 168 },
    });
    expect(operation(importWorkflow(graph)).data.parameters.label).toBe('已改');
    expect([...values.values()].join('')).not.toContain('removed-by-test');
  });

  it('supports null metadata, validation-only graphs and child-only traversals without inferring connections', () => {
    const { detail, children } = fixture();
    const doc = importWorkflow({ ...detail, tags: null, category_id: null });
    expect(doc.accs?.categoryId).toBeUndefined();
    expect(doc.accs?.tags).toEqual([]);
    expect(accsGraph(importWorkflow({ nodes: detail.nodes, edges: [] })).edges).toEqual([]);
    const steps = importWorkflow({ data: children });
    expect(steps.nodes).toHaveLength(14);
    expect(steps.edges).toEqual([]);
    expect(serializeWorkflow(steps)).not.toContain('removed-by-test');
    expect(() => accsGraph(steps)).toThrow(/来源/);
  });

  it('rejects broken parents, mismatched modules, duplicate IDs, dangling edges and operations with no source', () => {
    const bad = fixture();
    bad.children[0].parentNode = 'not-a-group';
    expect(() => importWorkflow(bad.detail)).toThrow(/平台/);
    const mismatch = fixture();
    mismatch.children[0].data.module_node.id = 4;
    expect(() => importWorkflow(mismatch.detail)).toThrow(/冲突/);
    const nested = fixture();
    Object.assign(nested.groups[0], { parentNode: nested.groups[1].id });
    expect(() => importWorkflow(nested.detail)).toThrow(/嵌套/);
    const duplicate = fixture();
    duplicate.detail.nodes.push(duplicate.detail.nodes[2]);
    expect(() => importWorkflow(duplicate.detail)).toThrow(/重复/);
    const missing = fixture();
    missing.detail.edges[3].source = 'missing';
    expect(() => importWorkflow(missing.detail)).toThrow(/不存在/);
    const doc = importWorkflow(fixture().detail);
    doc.nodes.push({ ...operation(doc), id: 'new' });
    expect(() => accsGraph(doc)).toThrow(/新增/);
    delete doc.nodes.at(-1)!.accsNode;
    expect(() => accsGraph(doc)).toThrow(/来源/);
  });
});
