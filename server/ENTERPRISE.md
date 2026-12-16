# Synapse Studio 企业接入

默认使用随包提供的本机模型和离线资料。ACCS、路线推理和语言模型分别配置，可只接其中一个。站点自身仍只向同源的 /__synapse/ 发送请求。配置放在运行 Node 的进程环境中，服务重启生效，无需重新编译。不要把凭据写入浏览器、VITE_*、启动脚本、实验文件或交付压缩包。

## 用已有实验开始

1. 打开「实验编排 → 企业实验库」，选择内网记录，或将 JSON、TXT 响应文件拖进弹窗。单次最多 40 份，共 16 MB。支持同时读入分页列表、单个或多个实验详情，以及步骤遍历。只有列表时可以浏览摘要。只有步骤时会保留平台与操作，缺少的起止节点和连线留待补充。
2. 已采用路线后，可从「路线探索 → 从企业实验建草稿」进入。自主研究完成后可点「保留并选择企业实验」。这会保留本次研究和已有评审，再打开实验库。研究助理也能响应「打开企业实验 1101」。仅输入分子式不能唯一确定化学结构，可画结构或输入 SMILES。
3. 在预览中核对编号、版本、平台、操作和连线。对需要关联的操作逐项选择反应。同一反应可对应多个操作。未选项保持空白，不能根据操作名称推断实验符合某条路线。选择创建后生成独立本地草稿，不覆盖原记录。
4. 左侧「当前流程」按编号定位，切换三维实验台可查看对应示意模型。修改带条件的参数时，隐藏项不计入当前核料。手动库存与实际库存分开处理。缺少用量时保留待确认。
5. 「校验流程」只执行本地检查。「发送至 ACCS 校验」仅在网关配置后出现，只发送当前节点、参数及连线。修改文档后校验结论失效。无原始 ACCS 数据的新节点不能当作原生节点发送。校验通过不表示实验可执行。服务不提供提交、排产或设备控制。
6. 「导出校验 JSON」用于核对原生 nodes、edges 协议。迁移整个实验时使用最后一步的完整草稿导出，包含路线、操作映射和手工核料。单份本地草稿上限 2 MiB。数据保存在当前站点的浏览器中。

## 管理员配置

以下为 PowerShell 进程环境示例。主机名及模型部署名为占位符。按需选用对应分组。使用单位的凭据管理方式注入密钥，不要发送账号或浏览器 Cookie。请优先使用内网 HTTPS 服务。

~~~powershell
$env:SYNAPSE_ACCS_ORIGIN = "https://accs.example.invalid"
$env:SYNAPSE_ACCS_AUTH_SCHEME = "Bearer"
$env:SYNAPSE_ROUTE_API_URL = "https://routes.example.invalid/predict"
$env:SYNAPSE_LLM_PROVIDER = "deepseek"
$env:SYNAPSE_LLM_BASE_URL = "https://llm.example.invalid/v1"
$env:SYNAPSE_LLM_MODEL = "deployment-name"
.\start.cmd
~~~

- ACCS 使用 SYNAPSE_ACCS_TOKEN，默认 Bearer，支持 Token。只有管理员明确设置 SYNAPSE_ACCS_ALLOW_ANONYMOUS=1 时允许不带令牌。SYNAPSE_ACCS_ORIGIN 只填协议与主机、可选端口，不含 /base-api。默认超时 15 秒，可设置 SYNAPSE_ACCS_TIMEOUT_MS，最大 60000。只读服务账号的权限会对所有获准使用工作台的用户生效。若用户权限不同，请由内部网关做逐用户鉴权和授权隔离。浏览器中已登录的业务会话不会复制给本服务。
- 逆合成使用 SYNAPSE_ROUTE_API_TOKEN 或 SYNAPSE_ROUTE_API_KEY，分别为 Bearer 和 X-API-Key，二选一或留空。SYNAPSE_ROUTE_TIMEOUT_MS 默认 90000，上限 115000。自动模式优先使用配置的内网地址。请求失败会提示，不自动改用示例数据。
- 语言模型凭据为可选 SYNAPSE_LLM_API_KEY。使用 OpenAI 兼容的 chat/completions，支持 SSE 与 JSON。域名须解析至私网或回环地址。未设置时使用随包 Qwen。配置状态不代表网络连接成功，实际请求在提问时发起。
- Windows 启动与内网反向代理见 WINDOWS.txt。开发环境请在设置相同进程变量后运行 npm run dev。生产运行 npm run build 再运行 npm run intranet。Vite 的 .env.local 公开变量不能存放服务凭据。

## ACCS 接口对照

左栏为 /__synapse/accs 下的入口。除校验外仅 GET。右栏以 /base-api 为根。

| 工作台路径 | ACCS 路径 | 用途 |
| --- | --- | --- |
| /experiments | /experiment/experiment/?o=-id&current=1&pageSize=10 | 当前页筛选，按实验 ID 可直接查详情 |
| /experiments/{id} | /experiment/experiment/{id}/ | 实验详情、平台、父子操作及连线 |
| /experiments/{id}/steps | /experiment/experiment/step_traverse/?experiment_id={id} | 核对步骤编号、顺序、所属平台及原始参数 |
| /experiments/{id}/files | /experiment/experiment_file/?experiment_id={id} | 只取附件总数 |
| /experiments/{id}/status | /experiment/latest_step_status/?experiment_id={id} | 只取状态记录总数 |
| /modules | /experiment/module_node/ | 平台目录 |
| /categories | /experiment/experiment_template_category/ | 分类目录 |
| /tags | /misc/tag/?namespace=experiment | 标签目录 |
| POST /validate | /experiment/experiment_template/validation/ | 请求含 nodes、edges，响应含 valid、message |

过滤人员资料、账户权限和无关响应字段。步骤遍历和详情冲突时阻止建立该副本。若辅助端点不可用，界面显示未核对或数量未知。列表可用筛选仅针对已加载的一页，不把本页当作全库。文件模式不向 ACCS 上传，只有显式点击远端校验才会发送流程。

## 路线与大模型联调

项目现有路线网关同步 POST 请求格式如下。

~~~json
{"input":{"mode":"molecule","smiles":"CCO"},"options":{"maxRoutes":3,"maxSteps":6,"strategy":"balanced"}}
~~~

要求响应有 id、createdAt、routes。路线含 id、name、description、score、steps、availability、duration、nodes、edges、reactions。节点包含 id、kind、smiles、name。每个反应通过 inputs 和 output 引用节点编号。允许 data、result、payload、response 对象包裹。服务端不会生成缺失的分数、反应或连线。具体约束见 server/route-provider.mjs 和 src/services/inference.ts。

正式接入前用脱敏响应核对路线协议、认证方案和模型部署名。若实际模型只返回任务 ID，需要补充任务查询协议。库存、补料、实验写入和执行不在现有适配内。通过校验不能代替人工复核。

## 在本机复现指定三维视图

本机可用离线详情指定展示时的初始镜头。将去除人员字段的详情另存为工作台根目录下的 `offline/ACCS-1101.json`，并在同一目录创建 `lab-preview.json`。例如下方配置使用第 11 项操作，展开装置，临时使用深色外观。

~~~json
{"experimentId":1101,"operation":11,"split":true,"theme":"dark","autoPorts":[5175]}
~~~

- 打开 `http://127.0.0.1:5175/?lab=1101#workflow` 可直接预览指定快照。端口按实际启动地址填写。显式链接只接受配置文件指定的那一条记录。
- `autoPorts` 中的端口在首次进入空白的实验工作区时展示该视图。若当前站点已有草稿则正常恢复，不自动切换。仅需显式链接时将列表设为 `[]`。
- 预览使用独立的内存副本。首次保存或编辑会在本地创建新草稿。再次打开直达链接将重新预览文件，已编辑内容可从「打开草稿」恢复。
- 入口仅允许本机回环同源访问。它不会从 ACCS 下载数据，也不会写回实验。安装包没有预置业务数据。移除 `lab-preview.json` 后，重新打开页面即可关闭预览。
