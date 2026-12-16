import { moleculeIdentity } from '../../lib/chemistry';
import { validateResult } from '../../services/inference';
import type { InferenceResult, ReactionStep, SynthesisNode, SynthesisRoute } from '../../types';
import { emptyWorkflow, importWorkflow, REVIEW_OPERATION_CODE, REVIEW_PLATFORM_ID } from '../../workflow/adapter';
import { createBoundaryNode, createPlatformNode } from '../../workflow/catalog';
import { assertExperimentCapacity, emptyExperiment } from '../../workflow/experiment';
import type { PropertySchema, WorkflowDocument, WorkflowNode } from '../../workflow/types';

function evidence(node: SynthesisNode) {
  const { id, name, smiles, kind } = node;
  return {
    id,
    name,
    smiles,
    kind,
    ...(typeof node.referenceStock === 'boolean' && { referenceStock: node.referenceStock }),
  };
}

function reviewFields(inputs: SynthesisNode[], output: SynthesisNode, identifiers: Map<string, string>) {
  const fields: PropertySchema[] = [
    {
      key: 'reviewStatus',
      name: '结构与反应关系',
      category: 'ENUM',
      required: true,
      value: 'pending',
      description: '核对模型预测的结构关系。评审记录不代表实验验证。',
      meta_data: {
        options: [
          { label: '待核对', value: 'pending' },
          { label: '需补充资料', value: 'revise' },
          { label: '记录已核对', value: 'checked' },
        ],
      },
    },
    {
      key: 'confirmation',
      name: '复核依据',
      category: 'TEXT',
      value: '',
      description:
        inputs.map((n) => n.name + '（' + n.smiles + '）').join('、') +
        ' → ' +
        output.name +
        '（' +
        output.smiles +
        '）',
    },
    {
      key: 'conditionReview',
      name: '条件资料来源',
      category: 'TEXT',
      value: '',
      description: '反应条件未知，待人工核实。此处仅记录资料出处。',
    },
  ];
  // Internal nodes are accounted for by graph dependencies, never by a second
  // material demand. A structure identifier is not a supplier SKU.
  inputs
    .filter((n) => n.kind === 'starting')
    .forEach((node, i) => {
      const key = 'starting_' + (i + 1);
      const identity = moleculeIdentity(node.smiles);
      if (!identifiers.has(identity)) identifiers.set(identity, 'SMILES ' + node.smiles);
      const label = '起始结构 ' + (i + 1);
      const reference =
        typeof node.referenceStock === 'boolean'
          ? node.referenceStock
            ? '命中参考库，实际库存未知。'
            : '未命中参考库，待展开或核查来源。'
          : '';
      fields.push(
        {
          key,
          name: label,
          category: 'OBJECT',
          required: true,
          value: { name: node.name, code: identifiers.get(identity) },
          description: reference + '结构标识仅用于归并本草稿的需求，未匹配真实库存编码。',
          meta_data: {
            schema: [
              { key: 'name', name: '名称', category: 'STRING', required: true },
              { key: 'code', name: '结构标识', category: 'STRING', required: true },
            ],
          },
        },
        {
          key: key + '_qty',
          name: label + '用量',
          category: 'FLOAT',
          value: '',
          meta_data: { quantity_for: key, unit_field: key + '_unit' },
        },
        {
          key: key + '_unit',
          name: label + '用量单位',
          category: 'STRING',
          value: '',
          meta_data: { max_length: 30 },
        },
      );
    });
  return fields;
}

/**
 * Build a non-executable review of the selected prediction. The route graph and
 * original reaction identifiers are evidence; the user edits a separate record.
 * The adopting workspace assigns its own batch id and adoption time later.
 */
export function proposal(result: InferenceResult, chosen: SynthesisRoute): WorkflowDocument {
  if (result.source !== 'api') throw new Error('仅能为模型返回的候选建立评审草稿。');
  const route = validateResult(result, result.input).routes.find((item) => item.id === chosen.id);
  if (!route || (route !== chosen && JSON.stringify(route) !== JSON.stringify(chosen)))
    throw new Error('所选路线与本次模型结果不一致。');
  const target = route.nodes.find((n) => n.kind === 'target')!;
  const structures = new Map(route.nodes.map((n) => [n.id, n]));
  const producer = new Map<string, ReactionStep>();
  for (const reaction of route.reactions) {
    if (producer.has(reaction.output) || structures.get(reaction.output)?.kind === 'starting')
      throw new Error('同一结构的来源不唯一或与起始角色冲突，无法确定评审依赖。');
    producer.set(reaction.output, reaction);
  }
  const dependencies = new Map<ReactionStep, ReactionStep[]>();
  for (const reaction of route.reactions) {
    const inputs = reaction.inputs.map((id) => structures.get(id)!);
    dependencies.set(
      reaction,
      inputs
        .filter((n) => n.kind !== 'starting')
        .map((n) => {
          const upstream = producer.get(n.id);
          if (!upstream) throw new Error('路线缺少中间结构的来源记录，无法建立评审依赖。');
          return upstream;
        }),
    );
  }
  // The input array may be in retrosynthetic order. Compute visual layers from
  // the validated DAG, keeping sibling branches independent.
  const levels = new Map<ReactionStep, number>();
  function level(step: ReactionStep): number {
    const found = levels.get(step);
    if (found !== undefined) return found;
    const value = 1 + Math.max(-1, ...dependencies.get(step)!.map(level));
    levels.set(step, value);
    return value;
  }
  const rows = route.reactions.map(level);
  const widths = Array<number>(Math.max(...rows) + 1).fill(0);
  const cols = rows.map((row) => widths[row]++);
  const width = 320 + 288 * (Math.max(...widths) - 1);
  const height = 260 + 180 * (widths.length - 1);
  const group = createPlatformNode(REVIEW_PLATFORM_ID, { x: 50, y: 146 });
  Object.assign(group, { width, height, style: { width, height } });
  const start = createBoundaryNode('start', { x: width / 2 - 25, y: 24 });
  const end = createBoundaryNode('end', { x: width / 2 - 25, y: height + 220 });
  start.data.operationName = '开始评审';
  end.data.operationName = '汇总评审';
  const identifiers = new Map<string, string>();
  const docs = emptyWorkflow((result.input.name || target.name).slice(0, 55) + ' · 模型路线评审');
  docs.description = '模型预测待核对。连线仅表示结构来源与评审依赖，未分配设备。';
  docs.notices = ['起始结构来自所选候选。用量、库存和反应条件均未知，需人工核实。'];
  docs.route = {
    routeId: route.id,
    routeName: route.name,
    target: { name: target.name, smiles: target.smiles },
    reactions: route.reactions.map(({ id, name }) => ({ id, name })),
  };
  const byReaction = new Map<ReactionStep, string>();
  const operations = route.reactions.map((reaction, i): WorkflowNode => {
    const id = 'review-' + crypto.randomUUID();
    byReaction.set(reaction, id);
    const inputs = reaction.inputs.map((input) => evidence(structures.get(input)!));
    const output = evidence(structures.get(reaction.output)!);
    const fields = reviewFields(inputs, output, identifiers);
    const name = '评审 ' + String(i + 1).padStart(2, '0') + ' · ' + reaction.name;
    const x = (width - 224 - (widths[rows[i]] - 1) * 288) / 2 + cols[i] * 288;
    return {
      id,
      type: 'workflow',
      parentId: group.id,
      extent: 'parent',
      position: { x, y: 80 + rows[i] * 180 },
      data: {
        kind: 'operation',
        operationName: name,
        operationCode: REVIEW_OPERATION_CODE,
        platformId: REVIEW_PLATFORM_ID,
        reactionId: reaction.id,
        note: '',
        fields,
        parameters: Object.fromEntries(fields.map((f) => [f.key, structuredClone(f.value)])),
        sourceData: {
          code: REVIEW_OPERATION_CODE,
          name,
          module_node: { id: REVIEW_PLATFORM_ID, name: group.data.operationName },
          source: result.source,
          resultId: result.id,
          routeId: route.id,
          reactionId: reaction.id,
          inputs,
          output,
          ...(result.model && { model: structuredClone(result.model) }),
          ...(reaction.prediction && { prediction: structuredClone(reaction.prediction) }),
          preset: { properties: structuredClone(fields) },
        },
      },
    };
  });
  docs.nodes = [group, start, ...operations, end];
  function connect(source: string, target: string) {
    docs.edges.push({ id: 'edge-' + crypto.randomUUID(), source, target });
  }
  for (const [step, upstream] of dependencies) {
    const id = byReaction.get(step)!;
    if (!upstream.length) connect(start.id, id);
    for (const dependency of upstream) connect(byReaction.get(dependency)!, id);
    if (step.output === target.id) connect(id, end.id);
  }
  const draft = importWorkflow(docs);
  assertExperimentCapacity(emptyExperiment(draft));
  return draft;
}
