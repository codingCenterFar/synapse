# 自定义分子 · 研究报告

Synapse Studio · 第 1 版 · 完整流程 · 已完成 · 研究报告 · 7 / 7

## 研究结论

第 1 条「模型路线 01 · 2 步」，2 步 · 61.63 分 · 参考库命中率 100%（3/3）。模型预测候选共 5 条，符合条件 5 条。优先综合评分高，同分保留原顺序。首选「模型路线 01 · 2 步」。

从第 1 条「模型路线 01 · 2 步」换到第 2 条「模型路线 02 · 2 步」，步数相同，评分减少 3.3 分，参考库命中率相同。

2 项路线评审，0 个错误，2 个提醒，3 项物料需求。

## 目标与范围

- 自定义分子 · C11H14O4
- SMILES · CCOC(=O)c1ccc(OC)c(OC)c1
- 优先综合评分，未额外限制步数，未限制前体
- 来源 · 用户输入的分子结构 · 模型预测 · AiZynthFinder USPTO ONNX USPTO · 11430881 / Synapse 1 · retro-09d20c73-b41b-45a6-bad8-9a00d3e77d13 · 2026-12-16T13:18:45.150Z
- 数据集 USPTO · 参考库 PaRoutes v2 n1 + n5 · 推理耗时 683 ms

## 路线比较

编号沿用原始候选列表，筛选和排序不会改变编号。

| 编号 | 路线 | 步数 | 评分 | 参考库命中率 | 判断 |
| ---: | --- | ---: | ---: | ---: | --- |
| 1 | 模型路线 01 · 2 步 | 2 | 61.63 | 100%（3/3） | 本轮选定 |
| 2 | 模型路线 02 · 2 步 | 2 | 58.33 | 100%（3/3） | 符合条件 |
| 3 | 模型路线 03 · 2 步 | 2 | 57.87 | 100%（3/3） | 符合条件 |
| 4 | 模型路线 04 · 2 步 | 2 | 54.95 | 100%（3/3） | 符合条件 |
| 5 | 模型路线 05 · 1 步 | 1 | 54.42 | 100%（2/2） | 符合条件 |

## 单点依赖

分别全程排除下列前体，减少的候选数不能相加。
- C2H6O · M1 · 减少 4 条
- C9H10O4 · M6 · 减少 3 条
- C9H10O3 · M7 · 减少 3 条
- CH3I · M4 · 减少 2 条
- H2O · M8 · 减少 1 条

## 实验评审方案

专利条目来自 USPTO_Condition train.csv。数据行从 1 开始，不含表头。精确匹配和结构类似分开列示，模型预测仅汇总邻例支持。

> 专利条目与模型预测均须人工审核。温度、用量、时间、收率和适用性均未核实，不能据此直接开展实验。

### 第 1 步 · 转化 01

反应记录 rx-80a5b08d0abb17-1 · 检索时间 2026-12-16T13:18:50+00:00

- 结构类似专利 [US20100105904A1](https://patents.google.com/patent/US20100105904A1/en) · USPTO_Condition train.csv 第 417825 行 · 相似度 90.3% · 溶剂 CC(C)(C)O + O，试剂 CC=C(C)C + \[Na+\].\[O-\]Cl
- 结构类似专利 [US20090131457A1](https://patents.google.com/patent/US20090131457A1/en) · USPTO_Condition train.csv 第 128487 行 · 相似度 72.9% · 溶剂 CC(C)(C)O + O，试剂 CC=C(C)C + \[Na+\].\[O-\]Cl
- 结构类似专利 [US20100298288A1](https://patents.google.com/patent/US20100298288A1/en) · USPTO_Condition train.csv 第 107610 行 · 相似度 71.8% · 溶剂 CC(C)=O，试剂 O=S(=O)(O)O
- 结构类似专利 [US20140309227A1](https://patents.google.com/patent/US20140309227A1/en) · USPTO_Condition train.csv 第 44528 行 · 相似度 70.6% · 溶剂 CC(C)(C)O + O，试剂 CC=C(C)C + \[Na+\].\[O-\]Cl
- 结构类似专利 [US20100137586A1](https://patents.google.com/patent/US20100137586A1/en) · USPTO_Condition train.csv 第 370927 行 · 相似度 66.5% · 溶剂 CO，试剂 \[Na+\].\[OH-\]
- 结构类似专利 [US5679696](https://patents.google.com/patent/US5679696/en) · USPTO_Condition train.csv 第 152195 行 · 相似度 65.3% · 溶剂 CC(=O)O + O，试剂 \[Na\]
- 结构类似专利 [US20150087646A1](https://patents.google.com/patent/US20150087646A1/en) · USPTO_Condition train.csv 第 195328 行 · 相似度 65.2% · 溶剂 CC(C)=O，试剂 \[Na+\].\[O-\]Cl
- 结构类似专利 [US20090054467A1](https://patents.google.com/patent/US20090054467A1/en) · USPTO_Condition train.csv 第 345066 行 · 相似度 63.4% · 溶剂 C1CCOC1，试剂 \[Na+\].\[O-\]Cl
- 条件模型 · USPTO\_Condition · RxnKNN 1.0 · 已返回预测 · 8 个独立专利邻例
- 模型预测 · 溶剂 CC(C)(C)O + O · 3 项专利支持（US20100105904A1、US20090131457A1、US20140309227A1）
- 模型预测 · 试剂 CC=C(C)C + \[Na+\].\[O-\]Cl · 3 项专利支持（US20100105904A1、US20090131457A1、US20140309227A1）
- 主题相关论文 · 仅提供题录，不能作为操作证据
- Kinetics of Aldehyde Oxidation by Chlorous Acid · DOI `10.1021/ie9018885`
- Biomimetic Flavin-Catalyzed Aldehyde Oxidation · DOI `10.1021/ol301496m`
- 数据缺口 · 仅有类似专利，未找到精确匹配。

### 第 2 步 · 转化 02

反应记录 rx-80a5b08d0abb17-2 · 检索时间 2026-12-16T13:18:50+00:00

- 结构类似专利 [US20130331452A1](https://patents.google.com/patent/US20130331452A1/en) · USPTO_Condition train.csv 第 41508 行 · 相似度 95.2% · 溶剂 CCO，试剂 Cc1ccc(S(=O)(=O)O)cc1
- 结构类似专利 [US20110206653A1](https://patents.google.com/patent/US20110206653A1/en) · USPTO_Condition train.csv 第 394481 行 · 相似度 95.2% · 溶剂 CCO，试剂 Cc1ccc(S(=O)(=O)O)cc1 + O
- 结构类似专利 [US4532343](https://patents.google.com/patent/US4532343/en) · USPTO_Condition train.csv 第 121891 行 · 相似度 91.1% · 溶剂 Cc1ccccc1，试剂 O=S(=O)(O)O
- 结构类似专利 [US20030144329A1](https://patents.google.com/patent/US20030144329A1/en) · USPTO_Condition train.csv 第 90775 行 · 相似度 90.8% · 溶剂 O=S(=O)(O)O
- 结构类似专利 [US20060052374A1](https://patents.google.com/patent/US20060052374A1/en) · USPTO_Condition train.csv 第 206554 行 · 相似度 90.8% · 溶剂 ClCCl，试剂 O=C(\[O-\])O.\[Na+\] + O=S(Cl)Cl
- 结构类似专利 [US20060276532A1](https://patents.google.com/patent/US20060276532A1/en) · USPTO_Condition train.csv 第 495889 行 · 相似度 90.8% · 溶剂 Cl
- 结构类似专利 [US20090143358A1](https://patents.google.com/patent/US20090143358A1/en) · USPTO_Condition train.csv 第 176211 行 · 相似度 90.5% · 溶剂 CCOC(C)=O，试剂 O=S(Cl)Cl
- 结构类似专利 [US4243609](https://patents.google.com/patent/US4243609/en) · USPTO_Condition train.csv 第 190569 行 · 相似度 90.5% · 溶剂 CCO，试剂 CCOCC + FB(F)F
- 条件模型 · USPTO\_Condition · RxnKNN 1.0 · 已返回预测 · 8 个独立专利邻例
- 模型预测 · 溶剂 CCO · 3 项专利支持（US20130331452A1、US20110206653A1、US4243609）
- 主题相关论文 · 仅提供题录，不能作为操作证据
- Direct oxidative esterification of alcohols · DOI `10.1039/c4dt01133c`
- Effect of water on sulfuric acid catalyzed esterification · DOI `10.1016/j.molcata.2005.09.049`
- 数据缺口 · 仅有类似专利，未找到精确匹配。

## 路线评审与物料核对

评审节点与模型反应逐一关联，连线只记录结构依赖。未分配设备，反应条件和用量待核实。

- 评审 01 · 转化 01 · 反应 rx-80a5b08d0abb17-1 · 待核对
- 评审 02 · 转化 02 · 反应 rx-80a5b08d0abb17-2 · 待核对

| 起始物料 | 结构标识 | 需求 | 状态 |
| --- | --- | --- | --- |
| C9H10O3 · M7 | SMILES COc1ccc(C=O)cc1OC | 用量待确认 | 需求未填写 |
| H2O · M8 | SMILES O | 用量待确认 | 需求未填写 |
| C2H6O · M1 | SMILES CCO | 用量待确认 | 需求未填写 |

### 待复核事项

- 评审 01 · 转化 01 · 模型预测待核对，尚未完成结构与反应关系评审。
- 评审 02 · 转化 02 · 模型预测待核对，尚未完成结构与反应关系评审。
- 仅核对草稿中的物料需求，库存需另行核对。

---

> 模型预测未经实验验证，评分不能解释为成功率。命中率只表示起始结构在参考库中的覆盖比例。未命中的起始节点仍待展开或核查来源。实际库存未知。未验证实验可行性，未连接设备或下发实验任务。
