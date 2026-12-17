# Synapse Studio 企业接入

默认使用随包提供的本机模型和离线资料。ACCS、路线推理和语言模型分别配置，可只接其中一个。站点自身仍只向同源的 /__synapse/ 发送请求。管理员默认配置由运行 Node 的进程环境提供，服务重启生效。个人可以在研究助理里临时选择问答服务。请勿把凭据写入浏览器存储、VITE_*、启动脚本、实验文件或交付压缩包。

## 科研空间

从顶部科研空间或 `/#space` 进入。使用滚轮缩放、双击深入、Esc 逐层返回。支持从当前分子、已采用路线、实验草稿和已保留的研究任务进入。详见 [科研空间使用说明](RESEARCH-SPACE.md)。

## 三维工作台

从主导航进入实验编排或新建空白实验即可打开三维设备预览。左侧选操作，或直接点击设备。可先填右侧参数，再点「添加到实验」。预览时填写的内容只临时保留，离开或重载工作区会清空。后续使用「选设备」继续添加。每组最多显示六项，可按编号跨组定位，支持旋转、缩放、聚焦、导览和层级拆分。

已有草稿、模板、导入文件和研究任务保留的草稿都按各自节点显示。空容器只展示所属平台，路线评审展示分子结构。点「从此连接」后选中另一设备并确认连线。切换「流程图」可编辑起止节点、拖拽、布局及连接。记住每份已保存草稿的视图、选择和拆分状态。实验编排默认使用深色主题，可单独切换。

## 用已有实验开始

1. 打开「实验编排 → 企业实验库」，选择内网记录，或将 JSON、TXT 响应文件拖进弹窗。单次最多 40 份，共 16 MB。支持同时读入分页列表、单个或多个实验详情，以及步骤遍历。只有列表时可以浏览摘要。只有步骤时会保留平台与操作，缺少的起止节点和连线留待补充。
2. 已采用路线后，可从「路线探索 → 从企业实验建草稿」进入。自主研究完成后可点「保留并选择企业实验」。这会保留本次研究和已有评审，再打开实验库。研究助理也能响应「打开企业实验 1101」。仅输入分子式不能唯一确定化学结构，可画结构或输入 SMILES。
3. 在预览中核对编号、版本、平台、操作和连线。对需要关联的操作逐项选择反应。同一反应可对应多个操作。未选项保持空白，不能根据操作名称推断实验符合某条路线。选择创建后生成独立本地草稿，不覆盖原记录。
4. 左侧「当前流程」按编号定位，切换三维实验台可查看对应示意模型。修改带条件的参数时，隐藏项不计入当前核料。手动库存与实际库存分开处理。缺少用量时保留待确认。
5. 「校验流程」只执行本地检查。「发送至 ACCS 校验」仅在网关配置后出现，只发送当前节点、参数及连线。修改文档后校验结论失效。无原始 ACCS 数据的新节点不能当作原生节点发送。校验通过不表示实验可执行。服务不提供提交、排产或设备控制。
6. 「导出校验 JSON」用于核对原生 nodes、edges 协议。迁移整个实验时使用最后一步的完整草稿导出，包含路线、操作映射和手工核料。单份本地草稿上限 2 MiB。数据保存在当前站点的浏览器中。

## 研究助理的模型设置

在「研究助理 → 模型设置」里选择服务。只有运行 Node 服务的完整工作台支持连接自定义模型。

| 服务 | 填写方式 | 用途 |
| --- | --- | --- |
| 系统默认 | 无需填写 | 未设置服务端模型时使用内置 Qwen3。使用「恢复默认」可撤销个人连接。 |
| 内网兼容 | 服务地址、实际部署名、可选 API Key | 适用于提供 OpenAI 兼容 Chat Completions 接口的内部 DeepSeek、Qwen 或网关。无鉴权时可选「不用密钥」。 |
| DeepSeek 官方 | 地址预设为 `https://api.deepseek.com`，填写模型名称及 API Key | 公网服务。勾选同意后才能测试或启用。可用型号参考 [DeepSeek 官方说明](https://api-docs.deepseek.com/zh-cn/)。 |

内网服务只允许回环或私网地址，域名的所有解析结果均须符合要求。支持 HTTP 和 HTTPS，推荐 HTTPS。仅填主机时，内网接口默认路径是 `/v1/chat/completions`。以 `/gateway/v1` 结尾的服务地址会拼接 `/chat/completions`。完整接口地址不会重复拼接。不接受带账号、密码、查询参数或片段的地址。密钥框只需原始 Key，服务端使用 Bearer 认证。请求支持流式 SSE 和 JSON 响应。

「测试连接」和「测试并启用」各向所选服务发送一次固定短消息，可能消耗服务额度。测试不附带分子、研究上下文或历史记录。测试失败保留原连接。成功启用会开启新对话，原有对话保留在历史中。模型问答可能发送问题、当前页面或任务摘要、近期对话和可用查询菜单。自主研究会用该服务识别排序偏好及回答问题。逆合成预测、文献检索、三维操作及实验写入仍遵循原有流程。

切换模型、刷新或关闭设置窗口不会把 API Key 写入浏览器存储。服务进程临时保管密钥。浏览器用 sessionStorage 里的随机会话标识找回当前连接。请将该标识视作敏感信息，不要共享标签页、请求头或开发者工具记录。关闭标签页不会立即删除服务端记录。需要立即清除时，先点「恢复默认」。服务重启或连续 8 小时没有访问后，旧连接将失效，需重新连接或手动恢复默认。

## 管理员配置

以下为 PowerShell 进程环境示例。主机名及模型部署名为占位符。按需选用对应分组。使用单位的凭据管理方式注入密钥，不要发送账号或浏览器 Cookie。请优先使用内网 HTTPS 服务。

~~~powershell
$env:SYNAPSE_ACCS_ORIGIN = "https://accs.example.invalid"
$env:SYNAPSE_ACCS_AUTH_SCHEME = "Bearer"
$env:SYNAPSE_ROUTE_API_URL = "https://routes.example.invalid/predict"
$env:SYNAPSE_LLM_PROVIDER = "compatible"
$env:SYNAPSE_LLM_BASE_URL = "https://llm.example.invalid/v1"
$env:SYNAPSE_LLM_MODEL = "deployment-name"
.\start.cmd
~~~

- ACCS 使用 SYNAPSE_ACCS_TOKEN，默认 Bearer，支持 Token。只有管理员明确设置 SYNAPSE_ACCS_ALLOW_ANONYMOUS=1 时允许不带令牌。SYNAPSE_ACCS_ORIGIN 只填协议与主机、可选端口，不含 /base-api。默认超时 15 秒，可设置 SYNAPSE_ACCS_TIMEOUT_MS，最大 60000。只读服务账号的权限会对所有获准使用工作台的用户生效。若用户权限不同，请由内部网关做逐用户鉴权和授权隔离。浏览器中已登录的业务会话不会复制给本服务。
- 逆合成使用 SYNAPSE_ROUTE_API_TOKEN 或 SYNAPSE_ROUTE_API_KEY，分别为 Bearer 和 X-API-Key，二选一或留空。SYNAPSE_ROUTE_TIMEOUT_MS 默认 90000，上限 115000。自动模式优先使用配置的内网地址。请求失败会提示，不自动改用示例数据。
- 系统默认语言模型由 `SYNAPSE_LLM_PROVIDER` 指定。支持 `local`、`compatible` 和旧配置 `deepseek`。后两项都指向内网，凭据使用可选的 `SYNAPSE_LLM_API_KEY`。要主动指定 DeepSeek 官方作为全站默认值，须同时设置 `deepseek-cloud`、官方地址、模型名、密钥及 `SYNAPSE_LLM_ALLOW_CLOUD=1`。这会将使用该默认问答模型的请求发往公网，仅适用于已获准的部署。管理员提供的密钥和默认网关地址不会显示在个人设置中。
- 本机单用户默认可以临时连接内网服务，也可明确选择公网 DeepSeek。使用 `SYNAPSE_ORIGIN` 的共享部署默认锁定个人连接。通过 `SYNAPSE_LLM_ALLOWED_URLS` 指定允许个人填写密钥的内网服务列表。列表按分号、逗号或换行分隔，选择时必须精确匹配列表项。空列表禁止临时内网连接。不要在列表中放密钥。反向代理应透传 `X-Synapse-Session` 和 `X-Synapse-LLM`，禁用对这些头和模型设置请求体的日志记录。
- 设置 `SYNAPSE_LLM_ALLOW_CLOUD=0` 可关闭公网选项。共享部署、配置内网地址列表或显式设置默认提供方时，只有设为 `1` 才能使用公网服务。纯内网安装建议使用下面的组合。
- Windows 启动与内网反向代理见 WINDOWS.txt。开发环境请在设置相同进程变量后运行 npm run dev。生产运行 npm run build 再运行 npm run intranet。Vite 的 .env.local 公开变量不能存放服务凭据。

~~~powershell
$env:SYNAPSE_LLM_ALLOW_CLOUD = "0"
$env:SYNAPSE_LLM_ALLOWED_URLS = "https://llm.example.invalid/v1;https://gateway.example.invalid/team/v1"
.\start.cmd
~~~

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
{"experimentId":1101,"operation":11,"split":true,"theme":"dark","autoPorts":[]}
~~~

- 打开 `http://127.0.0.1:5175/?lab=1101#workflow` 可直接预览指定快照。端口按实际启动地址填写。显式链接只接受配置文件指定的那一条记录。
- 保留兼容字段 `autoPorts` 为空数组。常规入口不会加载快照，仅显式的 `?lab=编号` 链接请求对应数据。
- 预览使用独立的内存副本。首次保存或编辑会在本地创建新草稿。再次打开直达链接将重新预览文件，已编辑内容可从「打开草稿」恢复。
- 入口仅允许本机回环同源访问。它不会从 ACCS 下载数据，也不会写回实验。安装包没有预置业务数据。移除 `lab-preview.json` 后，重新打开页面即可关闭预览。
