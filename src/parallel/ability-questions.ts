import type { PoolSkill } from './pool-types';

export interface Challenge {
  id: string;
  skill: PoolSkill;
  question: string;
  summary: string;
  options: string[];
  expected: number;
  explanation: string;
}
// A closed, versioned task set. The explanation and the answer index stay
// inside the scoring client. The actual letter positions change on every run.
export const challenges: Challenge[] = [
  {
    id: 'plan1',
    skill: 'planning',
    question: '哪一组任务能按依赖合法启动？',
    summary: '任务甲和乙可并行，丙必须等待二者完成，丁依赖丙。现在只有甲已完成，资源空闲。',
    options: ['启动丙', '只启动乙', '同时启动乙和丙', '只启动丁'],
    expected: 1,
    explanation: '丙还缺少乙的结果，丁尚未就绪。',
  },
  {
    id: 'plan2',
    skill: 'planning',
    question: '最早多久可以完成全部任务？',
    summary: '两位成员各自完成独立评审，分别用 4 和 7 分钟。两人结束后才能启动 3 分钟的汇总。允许并行。',
    options: ['7 分钟', '14 分钟', '10 分钟', '11 分钟'],
    expected: 2,
    explanation: '并行阶段取较长的 7 分钟，再加 3 分钟。',
  },
  {
    id: 'plan3',
    skill: 'planning',
    question: '怎样用最少的成员覆盖所有职责并满足独立性？',
    summary:
      '一人可以兼多职。甲可规划与检索，乙可检索和复核，丙只做规划，丁只做检索。必须覆盖全部三职，复核人不能参与规划和检索。',
    options: [
      '甲做规划和检索，乙只复核',
      '乙检索兼复核，丙规划',
      '甲规划，丁检索，乙复核',
      '甲规划和检索，丙只复核',
    ],
    expected: 0,
    explanation: '甲覆盖两项职责，乙可以独立复核，最少两人。',
  },
  {
    id: 'path1',
    skill: 'reasoning',
    question: '遵守硬性限制后，哪条路线应排第一？',
    summary:
      '最多 3 步，原料库命中率至少 80%，可行路线按评分降序。甲 2 步 79% 95 分，乙 4 步 95% 92 分，丙 3 步 80% 86 分，丁 2 步 90% 82 分。',
    options: ['甲', '乙', '丙', '丁'],
    expected: 2,
    explanation: '先排除甲乙，丙在合格候选中得分最高。',
  },
  {
    id: 'path2',
    skill: 'reasoning',
    question: '不考虑其他指标，哪一条严格被其他路线支配？',
    summary:
      '目标为步骤越少越好、证据覆盖越多越好。甲为 2 步 40%，乙为 3 步 90%，丙为 4 步 70%，丁为 5 步 100%。',
    options: ['只有乙', '只有丁', '只有甲', '只有丙'],
    expected: 3,
    explanation: '乙比丙步骤更少且覆盖更高，其他三条各有取舍。',
  },
  {
    id: 'path3',
    skill: 'reasoning',
    question: '按给定权重计算，两条路线的加权结果相差多少？',
    summary: '评分占 60%，可得性占 40%，两者均按百分制计算。甲评分 80，可得性 90。乙评分 90，可得性 70。',
    options: ['甲高 2 分', '乙高 2 分', '甲高 10 分', '两者相同'],
    expected: 0,
    explanation: '甲为 84，乙为 82。',
  },
  {
    id: 'lit1',
    skill: 'literature',
    question: '按 DOI 去重后，有多少篇不同的论文题录？',
    summary:
      '忽略 DOI 大小写和 https 前缀。收录 10.1000/AX、https://doi.org/10.1000/ax、10.1000/b、10.1000/B。另有一份专利记录。',
    options: ['四篇', '两篇', '三篇', '五篇'],
    expected: 1,
    explanation: '归一化后有两组 DOI，专利不算论文。',
  },
  {
    id: 'lit2',
    skill: 'literature',
    question: '有原始结构精确匹配记录的步骤占比是多少？',
    summary:
      '路线共四步。第一步两项精确专利，第二步仅有相似专利，第三步只有题录，第四步有一项精确专利。按步骤去重。',
    options: ['75%', '25%', '100%', '50%'],
    expected: 3,
    explanation: '第一和第四步有精确记录，按步骤计算为二分之一。',
  },
  {
    id: 'lit3',
    skill: 'literature',
    question: '哪项结论有给定材料支持？',
    summary: '摘要仅说该方法被综述提及。专利名称相近，未取得全文或实施例。没有外部数据。',
    options: [
      '已核实专利实施例',
      '已确认方法适用于目标',
      '存在相关检索线索，适用性待查',
      '已确认没有任何相关文献',
    ],
    expected: 2,
    explanation: '题录与摘要能提示检索方向，适用性还需原文核对。',
  },
  {
    id: 'mat1',
    skill: 'materials',
    question: '仅就可用数量，哪项记录可以满足需求？',
    summary:
      '需求 6 个单位。甲有 9 个已预留 4 个，乙有 6 个无预留，丙仅有参考库记录，丁有 8 个已预留 3 个。不可跨记录合并。',
    options: ['只有乙', '甲和乙', '只有丙', '甲和丁'],
    expected: 0,
    explanation: '扣除预留量，只有乙满足数量要求。',
  },
  {
    id: 'mat2',
    skill: 'materials',
    question: '缺少多少个单位？',
    summary:
      '两个草稿分别需要同一个物料编码的 7 和 5 个单位。两份记录共用一批盘点库存 10 个，已为其他项目锁定 3 个。',
    options: ['2 个', '3 个', '5 个', '没有缺口'],
    expected: 2,
    explanation: '共享库存只能计一次，可用 7 个，合计需要 12 个。',
  },
  {
    id: 'mat3',
    skill: 'materials',
    question: '依据现有台账，哪项判断最准确？',
    summary: '候选原料有 4 个唯一结构，3 个在结构参考库命中。企业仓库没有返回库存数据。',
    options: ['库存满足率为 75%', '当前无可用库存', '还需采购一种原料', '结构命中率为 75%，库存未知'],
    expected: 3,
    explanation: '结构记录并不提供仓库现货数量。',
  },
  {
    id: 'proc1',
    skill: 'process',
    question: '哪份草稿通过了这里定义的结构校验？',
    summary:
      '规则为仅一个开始、仅一个结束、所有节点从开始可达且禁止环。甲有两个开始，乙是单条无环链，丙含一个孤立节点，丁存在回边环。',
    options: ['甲', '乙', '丙', '丁'],
    expected: 1,
    explanation: '乙满足唯一入口、唯一出口、可达与无环。',
  },
  {
    id: 'proc2',
    skill: 'process',
    question: '哪组引用有效？',
    summary: '只接受当前版本且反应编号属于该路线。当前为路线乙第 3 版，包含编号 K2 和 K5。甲第 3 版也有 K2。',
    options: ['乙第 3 版 K5', '甲第 3 版 K2', '乙第 2 版 K5', '乙第 3 版 K7'],
    expected: 0,
    explanation: '路线、版本和反应编号必须同时一致。',
  },
  {
    id: 'proc3',
    skill: 'process',
    question: '按规则下一步应如何处理？',
    summary:
      '评审草稿只有所有必填字段齐全且无硬错误才可交给人工确认。当前有两个提示、零个硬错误，但来源字段是必填且空白。',
    options: ['自动通过并执行', '直接交给人工确认', '补全来源并重新校验', '删除全部提示后通过'],
    expected: 2,
    explanation: '硬错误为零仍不满足必填完整性条件。',
  },
  {
    id: 'rev1',
    skill: 'review',
    question: '两版记录比对后，哪一步的证据集合发生了变化？',
    summary: '忽略记录顺序。原记录一号为 U,V，二号为 W，三号为 X。复查一号为 V,U，二号为 Y，三号为 X。',
    options: ['一号', '三号', '一号与二号', '二号'],
    expected: 3,
    explanation: '一号只有顺序变化，二号由 W 变为 Y。',
  },
  {
    id: 'rev2',
    skill: 'review',
    question: '哪条意见应暂停采用？',
    summary:
      '当前仅接受与最新分支版本相符的意见。甲最新 2 版，乙最新 1 版。意见一引用甲 1 版，意见二引用甲 2 版，意见三引用乙 1 版。',
    options: ['只有意见二', '只有意见一', '意见一和意见三', '全部可直接采用'],
    expected: 1,
    explanation: '意见一引用甲的旧版本。',
  },
  {
    id: 'rev3',
    skill: 'review',
    question: '哪项结论可以独立复核得到？',
    summary: '两个系统查询同一条已存记录，分别显示同一个编号。没有第二个独立来源，没有实测结果。',
    options: [
      '已获得独立实验重复',
      '存在两个独立文献来源',
      '两个系统对该编号显示一致',
      '记录所述方法已经验证',
    ],
    expected: 2,
    explanation: '同一条记录的两个入口只能证明此处编号一致。',
  },
];
