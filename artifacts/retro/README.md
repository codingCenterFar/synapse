# 本机逆合成与自主研究

[进入分子设计](http://127.0.0.1:5173/#editor) · [真实预测录屏](tour.webm) · [本轮研究报告](report.md) · [录屏回放与来源记录](tour.json)

## 从自己的分子开始

1. 在画布绘制一个分子，或在 SMILES 页粘贴 `CCOC(=O)c1ccc(OC)c(OC)c1`。选择「自主研究当前分子」直接启动本机模型。也可在研究助理中输入「研究目标：SMILES CCOC(=O)c1ccc(OC)c(OC)c1，完成实验规划」。
2. 在「路线推演」点暂停，问「为什么选这条？」。点击候选下方的分子可旋转观察。输入「改成最短路线」「改用第 2 条」「最多两步」会在同批次重排。用「重新预测」发起新计算。用「撤回调整」恢复上一个版本。
3. 输入「目标换成 SMILES：CCOC(=O)C」时，中止原任务并为新结构重新计算。上一轮对话仍可回看。若给定限制没有符合条件的路线，可取消限制。若模型本身返回零候选，请检查结构、换目标或重试。
4. 在「路线评审」选择转化，逐个点击输入或产物来切换三维构象。物料核对来自所选预测图里的起始结构。完成后可在页内看报告或下载 Markdown。
5. 只有「保留到工作台」才会保存自主任务的独立批次和草稿。进入「结构与反应评审 → 三维结构」复查分子及其依赖。需要在新标签页或设备继续工作时，导出完整实验草稿。未保留的自主任务会随页面刷新消失。

| 入口 | 推理来源 |
| --- | --- |
| 画布上的「自主研究当前分子」 | 读取最新画布或文本，使用本机模型。多个产物需先选定目标 |
| 普通「开始逆合成推理」 | 自动模式优先使用已配置的远程接口。未配置时自定义目标走本机，四种内置结构走标注的演示。也可手动选本机模型或仅演示 |
| 自主研究对话 | 直接输入 SMILES、引用当前画布或指定真实推理走本机。按四个内置名称发起的演示仍保留原路径 |
| 仅结构观察 | 不请求逆合成预测。可再说「扩展到完整流程」 |

[手绘入口](drawn.png) · [SMILES 入口](entry.png) · [模型候选](candidates.png) · [三维结构评审](review.png) · [手机布局](mobile.png) · [保留后的评审](handoff.png)

## 来源与计算

- 使用 [AiZynthFinder 公开模型记录](https://zenodo.org/records/11430881)中的 USPTO 扩展网络、匹配模板和过滤网络。通过 [Syntheseus 运行资源固定版本](https://huggingface.co/datasets/Ian-L/syntheseus-runtime/tree/32e8d70f9496d36a57c8b504fc19887aaadd8219/checkpoints/aizynthfinder/uspto_model_onnx) 取得相同的 ONNX 和压缩模板文件，校验 SHA-256。三个文件的 MD5 也与公开记录相符。文件路径与摘要见 [assets.py](../../server/retro/assets.py) 和[本机核对清单](assets.json)。
- 参考库取自 [PaRoutes](https://github.com/MolecularAI/PaRoutes) 的 v2 n1 与 n5 起始结构集合。本地解析、规范化并去重后为 20,342 个结构。命中率是所选候选中命中参考库的不同起始结构数除以全部不同起始结构数。没有采购或库存接口。
- [预测服务](../../server/retro/predict.py)在 CPU 上使用 ONNX Runtime 运行真实权重。用 RDKit 生成 2,048 位、半径 2 的 Morgan 指纹。模型对 42,554 条模板排序，RDChiral 匹配并展开结构，再用目标和差分指纹进行模型过滤。搜索采用项目自有的有界束搜索，区别于直接运行 AiZynthFinder 的默认树搜索。
- 按模型先验与过滤得分逐步相乘，再对各步取几何均值，记作 G。项目排序分为 `100 × (0.50 × √G + 0.35 × 参考库覆盖比例 + 0.15 / 反应数)`。分数仅供当前候选之间取舍。搜索优先保留起始结构全部命中的路线。未全部命中的图会标成部分路线，待展开或核查起点。分数、模板匹配和参考库命中均不能证明实验可行。
- 自主研究默认请求最多 5 条候选、8 个转化，后续偏好在这一批中重排。普通入口最多可指定 12 条候选、12 个转化。每次搜索有 17 秒计算预算、最多 28 个扩展结构和宽度 5 的束搜索限制。服务端另有 55 秒进程超时，最多同时处理两项任务，中止请求会结束对应进程。输入限单一连通分子、128 个显式原子、4,096 个 SMILES 字符，对话框另有 2,000 字符上限。
- 预测图进入工作台前，校验目标结构、图方向、无环性、反应与图边一致性和参考库计数。草稿按模型返回的反应 ID 建立独立评审节点，保留输入、产物、模板与模型信息。不会补造设备、反应条件、用量、库存或收率。真实执行需另行评审和验证。没有可用候选、模型缺失、推理服务失败时均不会替换成示例。

## 部署与复核

本项目已在 Apple Silicon 本机使用 Python 3.12、Node.js、uv、curl 和 Chrome 验证。新机器准备好 Node、uv 和 curl 后在项目根目录运行。

```sh
npm ci
npm run retro:setup
npm run retro:verify
npm run dev
```

安装脚本在 `server/.retro` 创建隔离环境。权重和参考文件放在 `server/models/retro`，忽略于 Git 和前端打包。安装时从固定版本下载，官方文件托管不可用时尝试镜像，两条路径使用相同的哈希校验。模型推理只通过本机回环地址的同源服务 `/__synapse/retro` 运行。纯静态站点不会启动 Python。可选的本机语言问答服务另见[对话配置](../assistant/README.md)。

| 检查 | 结果 |
| --- | --- |
| `npm run retro:setup` 和 `npm run retro:verify` | [安装与校验日志](setup.log)，在当前机器重复运行通过，RDChiral 的文档字符串有转义警告 |
| `server/.retro/bin/python -B server/retro/test_predict.py` | [4 个独立 ONNX 测试](onnx.log)，包括多步图、等价输入、无匹配、无库存命中 |
| `npm test` | [212 项单元测试](unit.log) |
| `npm run build` | [生产构建](build.log)，已有化学编辑器分包仍有体积告警 |
| `npm run test:e2e -- --config artifacts/retro/visual.config.ts` | [5 项真实模型测试](model-tests.json)，包括手绘、SMILES、无结果、路线改选、批次和草稿恢复及 3D 回放 |
| `npm run test:e2e -- --config artifacts/retro/steer.config.ts` | [390 像素视口中途换分子](steer-tests.json)，[两次请求只保留最新目标](steer.json) |
| `npm run test:e2e -- --config artifacts/retro/regression.config.ts` | [逐项记录的工作台全站回归](regression.json) |

[首轮全站回归](initial-regression.json)有两项失败。多产物尚未选定时过早切换了策略标签，图谱初次自动适配也可能覆盖用户的节点定位。修正后，路线比较、复杂图定位和窄屏图谱单独复测 3 项通过。两轮修复后全站验证均执行到最后一个用例，测试器在退出清理阶段未正常结束。已停止对应的测试进程，退出码 143。独立复测保存的 [regression.json](regression.json) 中，45 条不同用例的逐项状态均为 passed，顶层状态停在 running。模型专项和手机换目标两份报告均正常退出，退出码 0。

[接口检查](service.json)覆盖跨源、格式错误、未拆分的多个分子、越界请求及权重文件静态访问。录屏采用新建浏览器上下文并限制网络访问，单次本机请求返回 5 条候选，改为最短路线时直接复用该批次。浏览器模拟的窄屏布局尚未用实体手机验证。
