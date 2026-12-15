import type { ReactionStep, SynthesisNode, SynthesisRoute } from '../types';
import { EXAMPLES } from './examples';

// Curated UI fixtures. Scores, availability and transformations are illustrative,
// not a model prediction, a validated synthesis, or a laboratory procedure.
const molecule = (
  id: string,
  name: string,
  smiles: string,
  kind: SynthesisNode['kind'] = 'starting',
): SynthesisNode => ({ id, name, smiles, kind });

const target = (exampleId: string): SynthesisNode => {
  const example = EXAMPLES.find((item) => item.id === exampleId)!;
  return molecule('target', example.name, example.smiles, 'target');
};

function route(
  id: string,
  name: string,
  description: string,
  score: number,
  availability: number,
  nodes: SynthesisNode[],
  reactions: Omit<ReactionStep, 'id'>[],
): SynthesisRoute {
  const steps = reactions.map((reaction, index) => ({ ...reaction, id: `${id}-step-${index + 1}` }));
  return {
    id,
    name,
    description,
    score,
    availability,
    duration: '未估算',
    steps: steps.length,
    nodes,
    reactions: steps,
    edges: steps.flatMap((reaction) => reaction.inputs.map((input) => ({
      id: `${reaction.id}-${input}`,
      source: input,
      target: reaction.output,
      label: reaction.name,
    }))),
  };
}

const acetylation = (output: string, precursor: string) => ({
  name: '乙酰化',
  inputs: [precursor, 'anhydride'],
  output,
  description: '演示乙酰基引入的结构转化。反应选择性与可行性尚未评估。',
});

const salicylic = () => molecule('salicylic', '水杨酸', 'O=C(O)c1ccccc1O');
const anhydride = () => molecule('anhydride', '乙酸酐', 'CC(=O)OC(C)=O');
const phenol = () => molecule('phenol', '苯酚', 'Oc1ccccc1');
const acetic = () => molecule('acetic', '乙酸', 'CC(=O)O');
const co2 = () => molecule('co2', '二氧化碳', 'O=C=O');
const aminophenol = () => molecule('amino', '对氨基苯酚', 'Nc1ccc(O)cc1');
const nitrophenol = () => molecule('nitro', '对硝基苯酚', 'O=[N+]([O-])c1ccc(O)cc1');
const ketone = () => molecule('ketone', '对异丁基苯乙酮', 'CC(=O)c1ccc(CC(C)C)cc1');
const alcohol = () => molecule('alcohol', '1-(4-异丁基苯基)乙醇', 'CC(O)c1ccc(CC(C)C)cc1');
const co = () => molecule('co', '一氧化碳', '[C-]#[O+]');
const carbonylation = {
  name: '羰基化',
  inputs: ['alcohol', 'co'],
  output: 'target',
  description: '演示侧链羧酸的构建。催化体系、立体选择性及工艺条件未包含在此示例中。',
};
const ketoneReduction = {
  name: '羰基还原',
  inputs: ['ketone'],
  output: 'alcohol',
  description: '演示酮向醇的官能团转化；未指定还原体系或立体化学控制。',
};
const salicylicFormation = {
  name: '芳环羧化',
  inputs: ['phenol', 'co2'],
  output: 'salicylic',
  description: '演示由苯酚骨架构建水杨酸的转化关系，省略盐形成、后处理及工艺条件。',
};
const anhydrideFormation = {
  name: '酸酐构建',
  inputs: ['acetic'],
  output: 'anhydride',
  description: '以乙酸为上游原料的酸酐构建示意，不代表可直接实施的单步操作。',
};
const nitroReduction = {
  name: '硝基还原',
  inputs: ['nitro'],
  output: 'amino',
  description: '演示对位硝基向氨基的转化。其余反应物与条件未在示例中列出。',
};

export const DEMO_ROUTES: Record<string, SynthesisRoute[]> = {
  aspirin: [
    route('aspirin-direct', '直接乙酰化路线', '以水杨酸为起点，一步连接目标分子。演示最短路径。', 96, 92,
      [salicylic(), anhydride(), target('aspirin')],
      [acetylation('target', 'salicylic')]),
    route('aspirin-phenol', '芳环羧化路线', '从基础芳环出发，展示中间体与连续反应关系。演示路线。', 90, 97,
      [phenol(), co2(), { ...salicylic(), kind: 'intermediate' }, anhydride(), target('aspirin')],
      [salicylicFormation, acetylation('target', 'salicylic')]),
    route('aspirin-convergent', '双分支汇聚路线', '两条前体分支在最终乙酰化步骤汇合，展示复杂图谱。演示路线。', 84, 99,
      [phenol(), co2(), { ...salicylic(), kind: 'intermediate' }, acetic(), { ...anhydride(), kind: 'intermediate' }, target('aspirin')],
      [salicylicFormation, anhydrideFormation, acetylation('target', 'salicylic')]),
  ],
  benzene: [
    route('benzene-cyclohexane', '环烷烃芳构化路线', '从六元饱和环到芳环，展示单步结构转化。演示路线。', 95, 96,
      [molecule('cyclohexane', '环己烷', 'C1CCCCC1'), target('benzene')],
      [{ name: '脱氢芳构化', inputs: ['cyclohexane'], output: 'target', description: '仅展示脱氢形成芳香环的结构关系，未评估反应条件。' }]),
    route('benzene-benzoic', '芳香酸脱羧路线', '以芳香羧酸为前体，展示另一种逆合成断键思路。演示路线。', 89, 91,
      [molecule('benzoic', '苯甲酸', 'O=C(O)c1ccccc1'), target('benzene')],
      [{ name: '脱羧', inputs: ['benzoic'], output: 'target', description: '演示苯甲酸骨架经脱羧到苯的转化关系，省略盐形成及反应条件。' }]),
    route('benzene-cyclohexanol', '环醇逐步芳构化路线', '通过烯烃中间体连接环醇和芳环，展示两步路径。演示路线。', 82, 98,
      [molecule('cyclohexanol', '环己醇', 'OC1CCCCC1'), molecule('cyclohexene', '环己烯', 'C1=CCCCC1', 'intermediate'), target('benzene')],
      [
        { name: '脱水', inputs: ['cyclohexanol'], output: 'cyclohexene', description: '演示环醇向环烯烃的官能团转化。' },
        { name: '脱氢芳构化', inputs: ['cyclohexene'], output: 'target', description: '演示进一步脱氢形成芳环的结构关系。' },
      ]),
  ],
  paracetamol: [
    route('paracetamol-direct', '氨基选择性乙酰化', '由对氨基苯酚直接连接目标分子，展示最短路径。演示路线。', 96, 94,
      [aminophenol(), anhydride(), target('paracetamol')],
      [acetylation('target', 'amino')]),
    route('paracetamol-reduction', '还原与乙酰化路线', '以硝基芳环为起点，先形成氨基再引入乙酰基。演示路线。', 90, 96,
      [nitrophenol(), { ...aminophenol(), kind: 'intermediate' }, anhydride(), target('paracetamol')],
      [nitroReduction, acetylation('target', 'amino')]),
    route('paracetamol-convergent', '基础原料汇聚路线', '以苯酚和乙酸构成两条分支，展示四步汇聚图谱。演示路线。', 81, 99,
      [phenol(), { ...nitrophenol(), kind: 'intermediate' }, { ...aminophenol(), kind: 'intermediate' }, acetic(), { ...anhydride(), kind: 'intermediate' }, target('paracetamol')],
      [
        { name: '芳环硝化', inputs: ['phenol'], output: 'nitro', description: '展示对位产物的结构关系；区域异构体分离与副反应未建模。' },
        nitroReduction,
        anhydrideFormation,
        acetylation('target', 'amino'),
      ]),
  ],
  ibuprofen: [
    route('ibuprofen-direct', '侧链羰基化路线', '以芳基乙醇为近端前体，展示一步目标分子构建。演示路线。', 95, 83,
      [alcohol(), co(), target('ibuprofen')],
      [carbonylation]),
    route('ibuprofen-ketone', '酮中间体转化路线', '通过芳基乙醇中间体连接芳基酮与目标羧酸。演示路线。', 90, 91,
      [ketone(), { ...alcohol(), kind: 'intermediate' }, co(), target('ibuprofen')],
      [ketoneReduction, carbonylation]),
    route('ibuprofen-aromatic', '芳环侧链构建路线', '从异丁基苯出发，展示酰基引入、还原和羧酸构建。演示路线。', 85, 98,
      [molecule('aromatic', '异丁基苯', 'CC(C)Cc1ccccc1'), anhydride(), { ...ketone(), kind: 'intermediate' }, { ...alcohol(), kind: 'intermediate' }, co(), target('ibuprofen')],
      [
        { name: '芳环酰化', inputs: ['aromatic', 'anhydride'], output: 'ketone', description: '展示芳环对位酰基引入。区域选择性、异构体及催化条件未包含在此示例中。' },
        ketoneReduction,
        carbonylation,
      ]),
  ],
};
