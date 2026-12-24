# 值守台向 ACCS 创建待审草稿

**这是拟定的内网网关契约，尚未使用企业生产接口验证。** 已知实验列表、详情和步骤查询样本无法确认创建请求、返回字段、幂等语义或回执查询能力。以下路径和 JSON 都是联调示例。管理员应先用隔离环境核实业务端的草稿权限、状态和幂等行为。没有确认契约时请保持提交关闭。

## 操作边界

- 服务端根据已审核的研究计划生成文档。研究者先核对来源实验、版本、批次、结构和步骤，再明确批准。审批前的 `validate({ key, body })` 只校验本地数据，不发送请求或占用幂等键。
- 适配器只支持创建一份 **DRAFT** 草稿和按原请求号查回执。没有执行、排程、设备操作、更新原实验和删除能力。只读实验监测仍按 [ACCS 实验跟踪接入](./ACCS-MONITOR.md) 配置。
- 本契约需要网关把结构关系和文献标识转换为企业允许的待审记录。不得把步骤当成设备指令。若企业接口不支持该结构，应在管理员控制的网关中显式转换，并定义字段如何审核和保留。
- 创建地址、查询地址和写入凭据仅来自服务进程配置。浏览器无法向适配器指定 URL、请求头或 HTTP 方法。服务不会继承用户 Cookie、登录会话或模型凭据。

## Windows 内网配置

以下示例假定值守服务及只读 ACCS 已按管理员要求配置。请通过受控的服务配置注入 `SYNAPSE_STATION_SUBMIT_TOKEN`，仅授予创建待审草稿和查询相应回执的最小权限，不授予执行、排程或操作设备的权限。示例不含密钥。

```powershell
$env:SYNAPSE_ACCS_ORIGIN = 'https://accs.example.invalid'
$env:SYNAPSE_STATION_SUBMIT_ENABLED = '1'
$env:SYNAPSE_STATION_SUBMIT_PATH = '/base-api/experiment/drafts/'
$env:SYNAPSE_STATION_SUBMIT_LOOKUP_PATH = '/base-api/experiment/receipts/{key}/'
$env:SYNAPSE_STATION_SUBMIT_TIMEOUT_MS = '15000'
```

若使用 Windows 值守服务启动器，请把同名字段写入其受控的外部服务配置。交互式 PowerShell 的临时环境变量不会自动更新已运行的服务。更改后需重启对应服务。

| 进程变量 | 约束与默认行为 |
|---|---|
| `SYNAPSE_STATION_SUBMIT_ENABLED` | 只有字符串 `1` 才启用。其他值或缺省时，`configured=false`、`canLookup=false`，不发出写入或对账请求。显式启用但配置无效会报配置错误。 |
| `SYNAPSE_ACCS_ORIGIN` | 与只读 ACCS 共用同一来源。仅允许内网 HTTPS，回环地址可用 HTTP。仅填协议、主机、可选端口，不带路径、账号、参数或片段。需要独立后端时，由同源内网网关按固定路径分发。 |
| `SYNAPSE_STATION_SUBMIT_PATH` | 必填。`/base-api/` 下的固定路径，末段可为 `draft`、`drafts`、`experiment`、`experiments`、`experiment_draft` 等草稿或实验集合名称。 |
| `SYNAPSE_STATION_SUBMIT_LOOKUP_PATH` | 可省略。启用时末尾需为 `receipts/{key}/` 或 `receipt/{key}/`，只替换一次原请求号。不接受完整 URL、查询参数、片段、路径跳转、转义符或执行类路径。 |
| `SYNAPSE_STATION_SUBMIT_TOKEN` | 专用 Bearer 凭据，只填原始值。禁止与值守口令、ACCS 读取、站内模型、逆合成、通知或通用语言模型密钥复用。 |
| `SYNAPSE_STATION_SUBMIT_TIMEOUT_MS` | 每次调用的总超时，默认 15000 毫秒，范围 1 至 60000，含域名解析、连接和读取响应。 |

域名解析结果全部通过私网或回环地址检查后，单次请求固定连接其中一个地址。HTTPS 使用原主机名校验证书，最低 TLS 1.2。禁止代理转发和重定向。工作台将规范化来源、创建路径和契约版本组成目标标识，**添加回执查询路径或轮换凭据不会改变该标识**。来源、创建路径或契约变化后，不得把旧的审批任务投递到新目的地。

## 请求与成功回执

以下字段名称区分大小写。单次创建使用 `POST /base-api/experiment/drafts/`，请求头包含 `Content-Type: application/json; charset=utf-8`、服务端独立 Bearer 认证以及 `Idempotency-Key`。幂等键为服务端生成的小写 UUID v4，必须与 JSON 的 `request_id` 完全一致。请求体上限 2 MiB。

```json
{
  "contract": "synapse.accs.draft.v1",
  "intent": "create_draft",
  "request_id": "9baa8910-906f-4b73-80d4-86c498a91a72",
  "status": "DRAFT",
  "draft": {
    "name": "下一轮结构评审",
    "description": "仅用于验证字段映射的示例。",
    "origin": {
      "experiment_id": 7301,
      "code": "EX-TEST-7301",
      "current_version": 2,
      "batch_id": "402",
      "record_id": "OBS-7301",
      "update_id": "v1"
    },
    "round": 2,
    "plan_id": "example-plan",
    "result_id": "example-batch",
    "route_id": "example-route",
    "target": {"name": "示例结构", "smiles": "CCO"},
    "steps": [
      {
        "id": "step-1",
        "name": "示例结构关系",
        "inputs": ["CC", "O"],
        "output": "CCO",
        "sources": ["TEST-REF-1"]
      }
    ]
  }
}
```

`origin` 指向上一轮已观测的企业实验，`current_version` 是实验版本。批次、记录和更新标识按字符串传递。计划、推理批次和路线标识必须可追溯。`steps` 为 1 至 12 项，ID 唯一。每项 `inputs` 包含 1 至 64 个结构字符串，`output` 是一个结构字符串，`sources` 是最多 128 个出处标识，可为空。所有结构字符串上限 4096 字符。额外字段、请求头、设备参数、排程字段、地址及明文凭据不应出现在文档里。适配器验证传输形状，科研依据和结构有效性由审批前的研究链路核对。

创建成功仅接受 HTTP 200 或 201，查询成功仅接受 HTTP 200。响应需为 UTF-8 JSON，最多 64 KiB。网关应只返回以下字段，禁止重复键。

```json
{
  "success": true,
  "request_id": "9baa8910-906f-4b73-80d4-86c498a91a72",
  "data": {
    "id": 7302,
    "code": "EX-TEST-7302",
    "current_version": 1,
    "status": "DRAFT"
  }
}
```

新实验 ID 与版本均须为正安全整数。编码长度为 1 至 96，首字符为英文字母或数字，其余可包含英文字母、数字、下划线、点、冒号和短横线。必须回显原始请求号且状态严格为 `DRAFT`。适配器仅向调度器返回 `{experimentId, code, version}`，后续关联还应核对企业详情、实验身份及上一轮依据是否仍然有效。

## 拒绝、丢失回执与对账

网关明确拒绝创建有两种可核实的情况。创建请求直接收到 HTTP 400、403 或 422，或只读对账收到 HTTP 200 并明确返回原请求的拒绝记录。两种情况的正文都必须严格符合以下格式，且原请求号完全一致。此时适配器错误标记为 `rejected=true`。查询请求自身遭拒不会标记原创建失败。

```json
{
  "success": false,
  "request_id": "9baa8910-906f-4b73-80d4-86c498a91a72",
  "rejected": true
}
```

超时、连接中断、重定向、5xx、409、202、口头错误信息、身份不符、非草稿状态及格式异常一律按**结果未确认**处理。不要用新请求号补发同一份待核实的审批。

1. 网关应原子地登记幂等键与草稿创建结果，保证相同键最多关联一个草稿。调用端在发送前持久化审批、请求号和发送状态。适配器不会自动重试 POST，同一实例也不会为相同键再次发送。
2. 如已配置查询路径，只读对账使用 `GET /base-api/experiment/receipts/9baa8910-906f-4b73-80d4-86c498a91a72/`，无请求体。查询授权来自同一专用凭据。查询 404、403、超时或无可验证回执均无法证明原创建失败。
3. 若网关暂无查询接口，应保留待核实状态，由企业管理员按原请求号核对。以后可以在相同来源补开查询路径，不需要重新创建。
4. 日志应避免记录认证头、提交正文和上游原始错误。回执 URL 中含请求编号，应按组织要求限制访问和留存。

源码环境可运行 `node --test server/station-submit.test.mjs`。测试使用临时回环 HTTP 服务和受控网络替身，不需要生产凭据。正式上线前还需在隔离网关验证授权范围、幂等落库、断连后的可查询性和草稿禁止执行的业务约束。也可运行 `npm run accs:probe -- --config /path/to/station.json --sample-receipt receipt.json` 在不发送写入请求的前提下静态校验路径规范、凭据独立性与回执 JSON 闭集格式。


## 首代草稿扩展

**新增的网关协议尚未对接真实 ACCS 创建服务。** 请先在隔离环境核对初始实验的权限、必填字段、幂等约束和回执查询方式。仅在网关确认支持后开启 `SYNAPSE_STATION_CAMPAIGN_ENABLED=1`。同时需要值守、ACCS 读取与权威结果路径、评审模型、单份上限、创建通道及独立写凭据。未开启扩展时原有的逐轮审核和已绑定实验的自主值守不受影响。

首代通过原配置的固定 POST 草稿路径创建。与上方常规请求相比，仅替换 `contract`、`draft.origin` 和 `draft.round`。其余草稿字段、认证、请求号和回执校验方式不变。以下只展示差异字段，并非完整请求。

```json
{
  "contract": "synapse.accs.initial-draft.v1",
  "draft": {
    "round": 1,
    "origin": {
      "campaign_id": "55b26f51-963c-40f1-876b-12425ea553bc",
      "branch_id": "A1"
    }
  }
}
```

- 项目标识为工作台的 UUID v4。首代分支标识只允许 A1、B1、C1。不得虚构旧实验号、批次或观测值。后续代恢复使用 `synapse.accs.draft.v1` 和真实父实验来源。
- 每次创建有独立的 `request_id` 与同值的 `Idempotency-Key`。网关应按请求号原子地保存并回查每份草稿的回执。建议另对项目和首代分支做唯一约束。只允许创建待审草稿，不能联动排程或设备。
- 本系统会先保存候选、来源和额度预留，再将发送状态写入数据库，然后发出一次 POST。重启时对未确认投递按原请求号查回执。只有取得有效回执并复查 ACCS 详情，才跟踪新实验。没有回执查询时请人工核查，不能用新请求号盲重发。
- 浏览器权限由审核会话控制。只发送已确认的目标结构、预算、指标和范围，不允许浏览器指定上游地址、步骤、成员密钥或虚构观测。企业侧仍需保证业务权限、预算结算和设备执行审核独立。
