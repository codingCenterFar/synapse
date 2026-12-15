import type { InferenceResult, SynthesisNode, SynthesisRoute } from '../types';

const STRUCTURES = ['c1ccccc1', 'Oc1ccccc1', 'CC(=O)O', 'CCOc1ccccc1', 'CC(=O)Oc1ccccc1C(=O)O', 'CCO'];
export const STRESS_NOTICE = '渲染测试数据：节点连接、反应名称和评分均为人工生成的拓扑样本，不代表化学推理或可执行合成方案。';

export function makeStressRoute(nodeCount: number): SynthesisRoute {
  if (!Number.isInteger(nodeCount) || nodeCount < 2 || nodeCount > 1024) throw new Error('渲染测试节点数须为 2–1024 的整数。');
  const width = Math.ceil(Math.sqrt(nodeCount));
  const layers: number[][] = [[0]];
  let next = 1;
  while (next < nodeCount) {
    const layerWidth = Math.min(width, layers.at(-1)!.length * 2, nodeCount - next);
    layers.push(Array.from({ length: layerWidth }, () => next++));
  }
  const nodes: SynthesisNode[] = Array.from({ length: nodeCount }, (_, i) => ({ id: `stress-n${i}`, name: i === 0 ? '测试目标节点' : `测试分子 ${String(i).padStart(3, '0')}`, smiles: STRUCTURES[i % STRUCTURES.length], kind: i === 0 ? 'target' : 'intermediate' }));
  const edges: SynthesisRoute['edges'] = [];
  for (let layer = 1; layer < layers.length; layer++) {
    const previous = layers[layer - 1];
    layers[layer].forEach((index, j) => {
      const parentIndex = j % previous.length;
      const parent = previous[parentIndex];
      edges.push({ id: `stress-e${index}-${parent}`, source: nodes[index].id, target: nodes[parent].id, label: '测试转化' });
      // Selected nodes feed two products, exercising shared upstream branches.
      if (j % 3 === 0 && previous.length > 1) {
        const sharedParent = previous[(parentIndex + 1) % previous.length];
        edges.push({ id: `stress-e${index}-${sharedParent}`, source: nodes[index].id, target: nodes[sharedParent].id, label: '测试共享分支' });
      }
    });
  }
  const hasPrecursor = new Set(edges.map((edge) => edge.target));
  nodes.forEach((node) => { if (node.kind !== 'target' && !hasPrecursor.has(node.id)) node.kind = 'starting'; });
  const reactions = nodes.filter((node) => hasPrecursor.has(node.id)).map((node) => ({ id: `stress-r-${node.id}`, name: `拓扑转化 ${node.id.replace('stress-n', '')}`, inputs: edges.filter((edge) => edge.target === node.id).map((edge) => edge.source), output: node.id, description: '仅用于验证分支布局与交互，不表示真实化学反应。' }));
  return { id: `stress-route-${nodeCount}-001`, name: '渲染测试路线 001', description: STRESS_NOTICE, score: 92, steps: reactions.length, availability: 80, duration: '不适用', nodes, edges, reactions };
}

export function makeStressResult(routeCount: number, nodeCount: number): InferenceResult {
  if (!Number.isInteger(routeCount) || routeCount < 1 || routeCount > 200) throw new Error('渲染测试候选数须为 1–200 的整数。');
  const template = makeStressRoute(nodeCount);
  // Graphs are immutable fixtures. Share their topology across candidates to
  // measure candidate navigation without manufacturing needless memory usage.
  const routes = Array.from({ length: routeCount }, (_, i) => ({ ...template, id: `stress-route-${nodeCount}-${String(i + 1).padStart(3, '0')}`, name: `渲染测试路线 ${String(i + 1).padStart(3, '0')}`, score: Math.max(1, 95 - (i % 40)), availability: 60 + (i * 7) % 40 }));
  return { id: `stress-${routeCount}-${nodeCount}`, input: { mode: 'molecule', name: '复杂度验证（非化学推理）', smiles: template.nodes[0].smiles }, routes, source: 'demo', createdAt: new Date().toISOString(), notice: STRESS_NOTICE };
}
