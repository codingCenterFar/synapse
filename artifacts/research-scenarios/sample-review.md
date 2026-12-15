# 组合压力复核

内置演示 · 2026-12-13T16:21:44.506Z

本次只对已有候选进行条件筛选与组合比较。推演没有核验库存、实验可行性或设备条件，也没有采用路线。

## 结论

覆盖 2/4 个目标 · 5/12 条候选 · 0 种组合

未加限制时共有 81 种组合。目标偏好为「总步数少」。

没有同时覆盖所有目标的组合。请查看各目标的排除原因。

## 条件与判断

- 步数上限为 不限
- 乙酸酐（CC(=O)OC(C)=O） · 全程排除

不能外购只限制起始原料。全程排除限制起始原料和中间体。共用计数是所有目标对共有起始结构数的总和，按结构去重。

检查全程排除对两个目标的影响

## 阿司匹林

目标结构 CC(=O)Oc1ccccc1C(=O)O

来源 preset:aspirin · 结果 v1-aspirin

剩余 0 / 3 条候选。

- 直接乙酰化路线（aspirin-direct） · 1 步 · 排除，乙酸酐是起始原料
- 芳环羧化路线（aspirin-phenol） · 2 步 · 排除，乙酸酐是起始原料
- 双分支汇聚路线（aspirin-convergent） · 3 步 · 排除，乙酸酐是中间体

## 苯

目标结构 c1ccccc1

来源 preset:benzene · 结果 v1-benzene

剩余 3 / 3 条候选。

- 环烷烃芳构化路线（benzene-cyclohexane） · 1 步 · 条件匹配
- 芳香酸脱羧路线（benzene-benzoic） · 1 步 · 条件匹配
- 环醇逐步芳构化路线（benzene-cyclohexanol） · 2 步 · 条件匹配

## 对乙酰氨基酚

目标结构 CC(=O)Nc1ccc(O)cc1

来源 preset:paracetamol · 结果 v1-paracetamol

剩余 0 / 3 条候选。

- 氨基选择性乙酰化（paracetamol-direct） · 1 步 · 排除，乙酸酐是起始原料
- 还原与乙酰化路线（paracetamol-reduction） · 2 步 · 排除，乙酸酐是起始原料
- 基础原料汇聚路线（paracetamol-convergent） · 4 步 · 排除，乙酸酐是中间体

## 布洛芬

目标结构 CC(C)Cc1ccc(C(C)C(=O)O)cc1

来源 preset:ibuprofen · 结果 v1-ibuprofen

剩余 2 / 3 条候选。

- 侧链羰基化路线（ibuprofen-direct） · 1 步 · 条件匹配
- 酮中间体转化路线（ibuprofen-ketone） · 2 步 · 条件匹配
- 芳环侧链构建路线（ibuprofen-aromatic） · 3 步 · 排除，乙酸酐是起始原料
