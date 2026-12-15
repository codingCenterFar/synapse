# 验收记录 · 2026-12-09

环境：macOS、Node.js 24.4.0、React 18.3.1、本机 Chrome / Playwright。测试使用用户提供的三操作样例及项目生成的图数据，不使用真实模型或设备。

## 逻辑与构建

- `npm test`：8 个测试文件、70 项测试通过，退出码 0。
- `npm run build`：TypeScript 和 Vite 生产构建通过，退出码 0。
- 编辑器 chunk 约 23.5 MB / gzip 6.9 MB，构建保留体积提示；已延迟加载，部署需压缩和静态缓存。

## 浏览器交互

最终功能的 8 个浏览器场景分别通过：

| 场景 | 实际操作 |
| --- | --- |
| 常用化学编辑 | 清空、添加苯环、撤销重做、已有环再追加及一次撤销、点击绘制原子、手工拖动反应箭头、导出 Reaction SMILES、专业工具切换、推理取消 |
| 反应到实验 | 反应式从文本导入画布，再推理、预览路线、明确采用、进入实验向导并保留目标关联 |
| 键盘与手机 | 下拉选项获得焦点后用键盘选项移动/确定，弹窗焦点就绪后 Escape 关闭，390px 页面无横向溢出 |
| 复杂路线 | 512 节点 / 689 边，120 候选，每页仅8卡片；后台布局、分页搜索、节点定位、上下游、折叠与还原、横纵布局、结构/概览、展开与压力结果隔离 |
| 复杂路线窄屏 | 窄屏路线浏览与边界尺寸检查 |
| 实验层级 | 原附件2平台+3子操作、无连线；真实拖动/缩放容器、子节点随动、补起止与完整链路、参数/枚举、撤销重做、平台级联删除恢复、模板导入导出和刷新恢复 |
| 基本信息与物料 | 默认未命名不算完成；明确实验名、物料需求聚合、未知库存待核对、手填可用量、单位不符、需求变化、刷新保存、导出草稿 |
| 视觉 | 深浅玻璃主题、1440/768/390px、化学画布与实验平台层级截图；参考图完整预设一键载入7节点4连线 |

生产包首次整套运行：7项通过；1项弹窗测试未通过；原测试在弹窗可见后立即发送 Escape，没有等待自动焦点完成。增加焦点就绪断言后，该场景在同一生产包中单独复测通过，退出码0。下拉框同样等待选项自动聚焦后再测试方向键，避免把未就绪时序当成选项操作。

## 复杂图实测

生产包 Chrome，Dagre 在 Web Worker 中使用 `performance.now()`：

- 512 节点、689 边、120 候选。
- 首次记录布局算法 **484.3 ms**，含 Worker 启动与通信 **496.8 ms**。
- 只挂载当页8条候选；低缩放不绘制分子 SVG，定位放大后只绘制可视区域结构。
- 上述是该机器本次采样，不是性能保证，也不包含浏览器绘图、FPS或所有交互的响应延迟。后续重布局/截图中的数值可以不同。

## 范围与限制

- 通过的是前端交互、格式与结构验收；真实模型质量、CORS/鉴权、设备执行和库存同步尚无服务可联调。
- 7个平台都有容器；仅附件中的3个操作具有真实schema，另5个平台需补操作定义。
- 库存是用户手动核对，未知项不会当零库存或库存充足；未自动采购或执行实验。
- 自定义编辑器使用成熟内核，并有固定版本的工具适配边界；未宣称自研专业化学内核。
- 没有宣称完成全站WCAG认证、所有移动设备和所有专业化学格式的穷尽测试。

最终对比度调整后，复杂路线、窄屏路线、视觉和分层实验4项定向生产复测通过。新增参考图预设后，逻辑测试增至70项，构建通过；视觉场景重新验证7节点4连线的完整预设。

## 两批改造的派发前复核 · 2026-12-10

| 批次 | 第一遍复核范围和依赖 | 第二遍复核验收步骤 |
| --- | --- | --- |
| 01–04 | 01 和 02 并行确定实验 ID 与本地推理批次 ID。03 接入两套记录，04 依据共同的完整实验记录与路线溯源字段实现。390px 面板裁切修正提前处理。 | 断言 A/B 切换后参数、负责人和库存归属，覆盖取消、失败和刷新。使用不同批次的同一候选 ID 验证重新关联。下载完整实验包，在新浏览器上下文导入，并对照损坏文件导入前后的草稿。 |
| 05–08 | 05 使用本次推理批次的设置排序并确认实际目标。06 和 07 共用节点及字段定位，08 在 1440、768、390px 检查入口和导航。 | 比较默认预览和列表首条，直接核对选定产物及两条路线的区别。使用真实按钮走完负值提示、定位、修正和缺口重算。验证移动导航关闭后的 Tab 焦点，并测量两种主题的关键正文前景与背景。 |

## 本次交付逐项验收

| 任务 | 结果 | 生产浏览器证据 |
| --- | --- | --- |
| 01 草稿与模板 | A/B 分别切换及刷新。应用模板保留当前实验身份和负责人，从模板新建生成独立草稿。模拟配额拒写后恢复先前有效草稿。 | `tests/experiment-materials.spec.ts`、`tests/workflow-hierarchy.spec.ts` |
| 02 推理历史 | 已采用 A 后运行 B，分别取消、失败及在运行中刷新，A 的采用状态可恢复。B 成功后可分别打开两轮结果。 | `tests/inference-history.spec.ts` 与 `inference-history.png` |
| 03 路线交接 | 阿司匹林与对乙酰氨基酚分别关联到各自实验。取消重新关联前后完整记录一致。相同候选 ID 的新批次要求重新确认，确认后清除旧映射。 | `tests/route-relink.spec.ts` 与 `affected-mappings.png` |
| 04 完整实验包 | 新浏览器上下文恢复目标、路线、负责人、节点、连线、参数及手工库存记录。损坏文件和写入配额错误均保留已有草稿。 | `tests/experiment-handoff.spec.ts` 中的 `source-experiment.json`、`restored-experiment.json` 和 `restored-material-review.png` |
| 05 目标确认与比较 | 选定多产物反应的阿司匹林后才提交。原料可得性策略下，首条候选与默认预览一致，刷新后保持。比对步数、原料、分支、来源及评分说明。 | `tests/route-comparison.spec.ts` 与 `route-comparison.png` |
| 06 参数与物料 | 滤膜和清洗剂用量及单位可编辑。未填写的用量和单位可从物料页分别定位。补齐参数后，库存待核对与补料差额正确更新。 | `tests/experiment-materials.spec.ts` 与 `configured-materials.png` |
| 07 390px 编排 | 从操作列表进入参数，负值直接提示，核对问题回到原输入框。修正为 8 g、核对可用量 2 g 后，提示补齐 6 g。 | `tests/workflow-mobile.spec.ts` 与 `mobile-material-shortage.png` |
| 08 视觉与无障碍 | 1440、768、390px 首屏推理按钮可见并可点。Escape 关闭移动导航后焦点回到按钮，后续 20 次 Tab 均未进入隐藏导航。推理错误和实验名称提示的正文对比度均为深色 9.15:1、浅色 8.01:1。 | `tests/studio-accessibility.spec.ts` 中三种宽度的截图与 `contrast-ratios.json` |

### 实际命令与退出码

| 命令 | 退出码 | 结果和证据位置 |
| --- | --- | --- |
| `npm test` | 0 | 9 个文件、88 项通过，日志 `artifacts/delivery-2026-12-10/npm-test.log`。 |
| `npm run build` | 0 | TypeScript 与 Vite 生产构建通过，日志 `artifacts/delivery-2026-12-10/npm-build.log`。保留化学编辑器约 23.53 MB 的分包体积提示。 |
| `npm run test:e2e -- --config test-results/delivery-final.config.ts` | 1 | 首轮 16/17 通过，路线比较分支行的定位器写错，页面快照中条目存在。记录 `test-results/artifacts/delivery-2026-12-10/playwright.json`。 |
| `npm run test:e2e -- --config test-results/delivery-recheck.config.ts tests/route-comparison.spec.ts` | 0 | 修正定位器后 1/1 通过，记录 `test-results/artifacts/delivery-2026-12-10/playwright-recheck.json`。 |
| `npm run test:e2e -- --config test-results/delivery-verified.config.ts` | 0 | 同一生产构建完整复跑 17/17 通过。报告 `artifacts/delivery-2026-12-10/playwright-verified.json`，浏览器截图和样本 `test-results/delivery-verified/`。 |

浏览器验收使用内置演示和本地人工核对数据。单元测试核对多产物请求只发送选定的产物，并拒绝目标不匹配的返回。真实模型及库存服务未联调。

### 独立审计复跑

审计者编写用例，在独立生产预览上检查运行结果和导出文件。主任务启动浏览器命令 `npm run test:e2e -- --config test-results/independent-audit/playwright.config.ts`，退出码 0，1 个复合用例通过。

- 阿司匹林与对乙酰氨基酚均走完采用路线、新建实验、应用模板、编辑参数、物料核对、导出与全新浏览器上下文恢复。两份原始和恢复文件的流程、路线、负责人、参数与手工库存结果一致，每份为 7 个节点、4 条连线。外部附带的过时检查结论在导入后重新计算。
- 390px 手机上下文继续编辑从实验 B 导入的草稿。负值触发提示，点问题聚焦干燥剂用量，修正为 11 g 后保留原核对量 4 g，显示补齐 7 g。
- 三个跨标签页脚本在修复前均退出 1，修复后均退出 0，覆盖旧页编辑覆盖新关联、打开历史清除新采用、以及两页保存模板互相覆盖。

审计命令、复现脚本、浏览器报告、trace 和截图见 [独立审计记录](../test-results/independent-audit/README.md)。

## 工作台排版复核 · 2026-12-11

先测量原版的首屏位置、可见高度和参数输入宽度，再逐页复核新版截图。第二遍将窄屏流程库默认收起，把「校验流程」放到参数面板标题栏，并调整路线来源提示的前景和背景。

| 视口 | 检查项 | 改版前 | 改版后 |
| --- | --- | --- | --- |
| 1440×900 | 首屏可见的绘制画布高度 | 386px | 570px |
| 1440×900 | 首屏可见的路线图高度 | 83px | 459px |
| 1440×900 | 实验右栏总宽 / 首个参数输入宽 | 292px / 231px | 360px / 319px |
| 1280×800 | 首个参数输入 / 校验按钮距屏幕顶 | 734px / 1041px | 425px / 280px |
| 768×1024 | 探索设置 / 实验右栏距屏幕顶 | 1239px / 1179px | 66px / 308px |
| 768×1024 | 首个参数输入宽 | 119px | 254px |
| 390×844 | 首屏可见的绘制画布高度 | 214px | 322px |
| 390×844 | 采用路线按钮距屏幕顶 | 1242px | 491px |

四种视口均无页面横向溢出。390px 下实测可直接跳到探索设置、展开和关闭流程库、从操作列表进入参数及返回物料核对。主要操作保留 44px 点击区域，手机参数输入为 16px。路线来源提示实测对比度深色 8.75:1、浅色 7.42:1。独立复核了三种尺寸的最终截图与量测，确认平板校验按钮和参数字段可在首屏看到。

| 命令 | 退出码 | 结果与证据 |
| --- | --- | --- |
| `npm test` | 0 | 88 项通过。[单元测试日志](../artifacts/layout-2026-12-11/npm-test.log) |
| `npm run build` | 0 | 生产构建通过，保留化学编辑器分包大小提示。[构建日志](../artifacts/layout-2026-12-11/npm-build.log) |
| `npm run test:e2e -- --config test-results/density-review/playwright.config.ts --output test-results/density-before-confirmed` | 0 | 旧版四种视口截屏与量测。[改版前数据](../artifacts/layout-2026-12-11/before.json) |
| `npm run test:e2e -- --config test-results/density-review/playwright.config.ts --output test-results/density-after-final` | 0 | 新版四种视口截屏与量测。[改版后数据](../artifacts/layout-2026-12-11/after.json) |
| `npm run test:e2e -- --config test-results/density-review/product.config.ts --output test-results/density-browser-final` | 0 | 同一生产构建 18 项全部通过。[完整浏览器报告](../artifacts/layout-2026-12-11/playwright.json) |

## 工作台体验与性能复核 · 2026-12-12

### 从操作路径定位问题

- 分子设计原先固定占用左侧整列作为导航，画布上方又有多行标题和工具。新版将导航移至顶栏，宽屏把绘图与文件操作合并到同一行。1440×900 下，可交互画布从 916×570px 扩大到 1046×598px。支持方向键切换输入方式、复制 SMILES 和 Ctrl/⌘ + Enter 提交。首次打开画布后，切换工作区会保留编辑器和撤销历史。
- 空结果和实验编排入口原先也挂载了隐藏的化学编辑器。新版在第一次进入分子设计时加载内核。输入、推理计时、历史记录和工作区分别订阅需要的数据，历史列表在弹窗打开时创建。
- 路线搜索或翻页后，预览只跟随当前可见的候选。空筛选会移除采用和导出入口。可以定位被筛出的已采用路线、移除跨页比较项，或用键盘打开分子详情。采用后，实验入口直接出现在当前预览下方。内置演示的等待从 4.5 秒调到 1.2 秒，这项调整仅影响演示。
- 路线图最多复用 24 组布局，绘制方向、密度、节点与连接共同决定是否能复用。512 节点、689 条边、120 条候选的浏览器用例验证了重用、转向连线、聚焦、缩放和中心保持。首次布局算法实测 502.4ms，含线程启动与通信 512.2ms，未计浏览器绘制时间。
- 物料核对支持按待确认、需补料、数量满足筛选。录入时状态变化会保留编辑焦点，离开卡片后更新筛选结果。实验快捷键只响应当前工作区。自动布局按可用空间排列平台，打开草稿后等待节点尺寸就绪再适配视图。

### 生产版性能对照

每轮针对每个入口创建空白 Chrome 上下文，访问本机生产预览。以下为 3 轮中位数。页面可见时间取目标区域首次可见的时刻，分子设计取编辑器就绪时刻。JavaScript 体积按同源资源的 `decodedBodySize` 求和，单位是十进制 MB。压缩传输量、已有大量历史记录时的恢复时间和远程模型速度均未测量。

| 入口 | 改版前可用时间 | 改版后可用时间 | 原 JS 体积 | 新 JS 体积 |
| --- | ---: | ---: | ---: | ---: |
| 实验编排 | 370 ms | 219 ms | 25.63 MB | 1.71 MB |
| 路线探索空结果页 | 272 ms | 115 ms | 25.44 MB | 1.40 MB |
| 分子设计 | 2300 ms | 2281 ms | 25.44 MB | 25.39 MB |

初次绘图仍需要加载约 23.53 MB 的编辑器分包，gzip 约 6.95 MB。上述绘图时间差较小，无法据此判断绘图本身有稳定提速。[冷启动脚本](../artifacts/studio-2026-12-12/cold-start.spec.ts) · [原始记录](../artifacts/studio-2026-12-12/cold-before.json) · [最终记录](../artifacts/studio-2026-12-12/cold-after.json)

草稿基准在 Node.js 24.4.0 中对同一参数预热 30 次、取样 100 次。每次修改均校验持久化格式和容量，保持一次写入。8 份草稿、每份 75 个操作时，内存存储下编辑中位耗时从 7.687 ms 降到 0.528 ms。加入整段字符串复制以模拟存储开销后，中位耗时从 16.787 ms 降到 9.947 ms，第 95 百分位从 19.431 ms 降到 11.403 ms。该基准不含浏览器落盘耗时。[基准脚本](../artifacts/studio-2026-12-12/workflow-autosave-benchmark.mts) · [优化前](../artifacts/studio-2026-12-12/workflow-autosave-before.json) · [优化后](../artifacts/studio-2026-12-12/workflow-autosave-after.json)

### 最终验收

| 命令 | 退出码 | 实测结果 |
| --- | --- | --- |
| `npm test` | 0 | 11 个文件，94 项通过。[日志](../artifacts/studio-2026-12-12/tests.log) |
| `npm run build` | 0 | 生产构建通过，保留绘图内核分包体积提示。[日志](../artifacts/studio-2026-12-12/build.log) |
| `npm run test:e2e -- --config test-results/studio-review/suite.config.ts --output test-results/studio-browser-final` | 0 | 20 项通过，含历史恢复、比较、键盘、焦点和物料筛选。[浏览器报告](../artifacts/studio-2026-12-12/playwright.json) |
| `npm run test:e2e -- tests/studio-accessibility.spec.ts tests/workflow-mobile.spec.ts --output test-results/studio-dev-smoke` | 0 | 本机开发端口 5173 复测 5 项通过，包括直接打开其他入口、抽屉焦点、快捷导航、主题与手机操作列表。 |
| `npm run test:e2e -- --config test-results/studio-review/layout.config.ts --output test-results/studio-sizes-final` | 0 | 从 320 到 1440px 的 14 种窗口宽度，绘图、文本输入、路线、流程、物料共 70 组量测，均无页面横向溢出。390px 采用后可直接看到新建实验入口。[量测](../artifacts/studio-2026-12-12/measurements.json) |
| `npm run test:e2e -- --config test-results/studio-review/audit.config.ts` | 0 | 独立验收脚本复跑两条演示路线、新浏览器上下文恢复、损坏文件保护及 390px 参数修正。[审计报告](../artifacts/studio-2026-12-12/independent.json) |
| `npm run test:e2e -- --config test-results/studio-review/performance.config.ts --output test-results/studio-cold-before` | 0 | 旧生产版三个入口各采样三次。 |
| `npm run test:e2e -- --config artifacts/studio-2026-12-12/performance.config.ts --output test-results/studio-cold-final` | 0 | 最终生产版三个入口各采样三次。 |
| `./node_modules/.bin/vite-node test-results/studio-review/workflow-autosave-benchmark.mts` | 0 | 前后两轮草稿基准均完成，记录见性能对照。 |

首轮浏览器回归中，旧焦点断言等待卸载后的导航抽屉，因而超时。改为直接检查当前焦点及其祖先节点后，验证了 Escape 返回入口与连续 20 次 Tab 都跳过已关闭导航。随后新增物料筛选焦点用例，完成最终全量复跑。

视觉复核截图包括 [深色绘图](../artifacts/studio-2026-12-12/editor-1440.png)、[浅色绘图](../artifacts/studio-2026-12-12/editor-light.png)、[路线探索](../artifacts/studio-2026-12-12/routes-1440.png)、[手机交接](../artifacts/studio-2026-12-12/adopt-mobile.png)、[实验编排](../artifacts/studio-2026-12-12/workflow-1440.png) 和 [手机核对](../artifacts/studio-2026-12-12/materials-390.png)。
