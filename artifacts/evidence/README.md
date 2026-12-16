# Synapse Studio · Windows x64 离线交付

[操作录屏](tour.webm) · [示例报告](report.md) · [实验台](lab.png) · [逐条专利](patents.png) · [论文题录](papers.png) · [已保留草稿的回放](replay.png) · [窄屏](mobile.png)

## 首次使用

将项目根目录 `offline/` 中的 `Synapse-Windows-x64.zip` 和同名 `.sha256` 校验文件复制到可信介质。对照维护人员独立提供的 SHA-256，解压至本地可写的短路径，如 `D:\Synapse`。首次使用不要从 ZIP 内或网络共享路径运行。

1. 双击 `verify.cmd`。程序先核对整个安装目录的清单，再尝试启动 Windows Python、推理模型、离线索引和 CPU 语言模型。
2. 验证通过后双击 `start.cmd`。保持控制台开启，在本机 Edge 或 Chrome 访问 [工作台](http://127.0.0.1:5188/)。运行期间无需登录外部服务，无需联网下载依赖。
3. 在分子设计中点击「自主研究当前分子」。真实完整研究选择一条候选后，对各反应分别建立证据记录。可随时暂停并问「第 1 步的实验依据是什么？」或「哪些步骤证据不足？」。
4. 「实验依据」自动演示装置。选择「查看依据」可切换反应、拖动进度、观察部件或展开支持专利。在「论文」中点 DOI 可复制编号供离线复核。
5. 选择「保留到工作台」，在评审草稿上方可再次打开「实验方案」。该快照随原路线和反应编号保存。若还需长期归档，导出完整实验草稿和 Markdown 报告。浏览器数据按用户和站点隔离，切换工作站不会自动同步。

本次在 macOS 交叉构建了 Windows x86-64 发布件，核对了 Windows 原生文件的 PE 架构、依赖和清单。Python、Node 和浏览器的实际功能测试运行于开发机，未在 Windows 或目标内网原生运行。Windows 现场验收请以 `verify.cmd` 和一次完整的手绘或 SMILES 任务为准。

## 运行边界与定期更新

- [服务入口](../../server/intranet.mjs)仅监听 127.0.0.1，默认端口 5188。独立版只允许同源连接，禁用继承的远程逆合成地址。内置绘图组件的语法解析和表单校验需要动态脚本求值，因此保留脚本求值权限。没有开放第三方脚本、外部连接或任意内联脚本。
- 共享部署时使用同机反向代理、组织内 TLS 证书和访问控制。设置 `SYNAPSE_ORIGIN` 为实际内网 HTTPS 来源，保留请求的 Host 和 Origin，转发整个站点及 `/__synapse/`。服务不自带多人鉴权、配额和共享数据库，不建议直接开放服务端口。[配置说明](../../server/WINDOWS.txt)
- [更新流程](../../server/UPDATE-DATA.md)支持论文题录与全量证据数据分开导入。停止工作台后，将解压出的数据目录拖到 `update.cmd`。可运行 `update.cmd rollback` 恢复上一次快照。更新包不含程序、语言或逆合成权重及用户草稿。校验和不证明发行者身份，务必经可信渠道分发。
- [论文资料准备](../../server/catalog/README.md)在允许联网的构建机上手动执行。运行时只读本地索引。检索时不会把用户结构或问题发送给学术数据库。DOI 与专利号用于复核，论文全文、专利原文和图谱验证服务均未随包提供。
- 保留的是当次结果。更新后新任务使用新资料，历史方案仍显示原来的出处。若同一步骤改选路线、取消计算或切换目标，过期响应不会写入新方案。证据服务发生错误时明确标记不可用，不会回填示例。

## 检索与预测的含义

- 条件索引使用 [USPTO_Condition 训练集](https://huggingface.co/datasets/weidawang/USPTO_Condition/tree/0ce23d2a932bebd3a0310601284c3fe8696cf06b)。544,591 行训练数据中，537,714 行有可识别的专利号、可解析的结构和非空反应变化特征。每条引用保留专利号及原始 CSV 行号，首条数据为第 1 行。
- 使用 RDKit 计算带立体信息的半径 2 Morgan 计数指纹。按反应前后的带方向变化特征检索，再结合产物结构排序。相似度中反应变化占 80%，产物指纹占 20%。只有规范化后整组输入与输出结构完全匹配才记作相同结构。每步最多选取 8 件不同专利，使用离线 RxnKNN 模型预测各条件字段。
- 分项采用相似度平方加权。少于 3 件参考专利或最相似项低于 0.30 时，模型不输出预测。每个字段须同时有至少 2 件专利、至少 30% 的加权支持才会返回。邻例整体支持不足会标成弱证据。空白字段表示未知。预测的各角色不组成经共同验证的配方。
- 论文库当前为 18 个主题、193 个独立 DOI，来自 OpenAlex，构建时以 Crossref 校对题名。按照反应类型检索，再按本地结构类别词重排，每步最多展示 2 篇。题录只作为主题阅读线索。
- [抽样诊断](evaluation.json)从已索引数据中抽取 512 行，排除同专利和相同反应结构后再次预测。溶剂有标签 510 行，返回 363 行，完全相符 158 行。试剂有标签 375 行，返回 201 行，完全相符 98 行。催化剂有标签 70 行，返回 50 行，完全相符 39 行。这是内部诊断，未做独立实验验证。样本大小与覆盖率差异很大，不能将这些比率作为成功概率。
- 三维装置为交互示意。模型不预测或核实温度、时长、用量、加料顺序、设备适用性及收率。所有方案仅供评审，不能直接控制设备或执行实验。

## 验收记录

| 检查 | 证据 |
| --- | --- |
| 项目单测与构建 | [238 项通过](unit.log)，[生产构建通过](build.log)，现有化学绘图组件仍有体积告警 |
| 条件模型 | [3 项索引与投票检查](conditions.log)和[版本校验](model.log) |
| 数据更新与离线检索 | [17 项自动化检查](data-tests.log)，[整包导入、校验、回退](rollback.log) |
| 离线服务 | [45 项全站回归](all.json)和[逐条结果](regression.json)。首轮绘图引擎受脚本策略影响无法加载，修正后复测通过 |
| 自主研究 | [真实录屏与请求记录](tour.json)、[移动端改向](revision.json)和[专项检查](intranet.json)。测试阻止外网请求，并在刷新后读取同一草稿 |
| Windows 发布 | [文件清单和大小](pack.log)、[ZIP 内逐文件核对与摘要](archives.log) |

## 维护人员重建

有权联网的准备机需要 Node、Python 3.12、uv 和 curl。准备脚本只在构建机运行。生成 Windows 运行时和数据后，打包阶段不依赖互联网。

```sh
npm ci
npm run retro:setup
npm run assistant:setup
npm run evidence:setup
npm run evidence:verify
python3 server/prepare-windows.py
node server/prepare-windows-language.mjs
npm run build
npm run intranet:pack
node server/verify-pack.mjs offline/Synapse-Windows-x64
node server/update-data.mjs export offline/Data-001
node server/update-data.mjs export offline/Papers-001 --catalog-only
python3 server/archive-release.py offline/Synapse-Windows-x64 offline/Data-001 offline/Papers-001
```

请勿在构建环境中写入远程接口与私有凭据。每轮发布使用新目录。Windows 依赖已备齐时可在准备机运行 `python3 server/prepare-windows.py --cached`。重复打包可通过 `node server/pack.mjs --name Synapse-Windows-x64-002` 设置新目录名。
