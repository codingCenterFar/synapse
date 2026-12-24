# ACCS 实验跟踪接入

## 已知接口和待确认项

工作台只开放同源 `GET /__synapse/accs/experiments/{id}/monitor`，其中 `{id}` 必须是正整数。浏览器不能附加查询参数、指定上游路径、转发业务 Cookie 或写入 ACCS。

用户提供的样本证明实验详情包含 `id`、`code`、`current_version`、`template_version`、`batch_id`、`status`、`executed_at`、`completed_at` 和 `updated_at`。其中有 `DRAFT`、`AVAILABLE` 和 `SCHEDULING`，批次可为空。已见的最新步骤响应是空列表。**目前没有生产完成态、实测接口、预测字段或时间所属时区的已验证样本。** 下文的结果路径、成功状态、时区和字段名是本适配器的约定。对接时应由管理员使用企业接口文档或脱敏响应核对。

每次请求按以下顺序读取同一 ACCS 服务。

1. 读取 `/base-api/experiment/experiment/{id}/`，核对 ID，取得实验编码、当前版本、执行批次和状态。模板版本不能代替当前版本。
2. 读取 `/base-api/experiment/latest_step_status/?experiment_id={id}`。仅展示可核对的步骤 ID、名称、操作编码和已识别状态。最多读取 500 行。`stepTotal` 是接口报告的条目数，不能用来计算完成百分比。空列表不证明执行完毕。
3. 仅在管理员指定结果接口、详情为认可完成态、有完成时间和完整身份、步骤状态没有明显矛盾时读取实测结果。工作台不从节点参数、投料量、附件、目标值或模型建议推算观测值。

## Windows x86-64 配置

以下 PowerShell 示例在离线包根目录运行。主机和路径都是占位符。通过单位的凭据管理方式为服务进程注入 `SYNAPSE_ACCS_TOKEN`，不要把令牌写入前端、仓库或命令历史。

```powershell
$env:SYNAPSE_ACCS_ORIGIN = 'https://accs.example.invalid'
$env:SYNAPSE_ACCS_AUTH_SCHEME = 'Bearer'
$env:SYNAPSE_ACCS_TIMEOUT_MS = '15000'
$env:SYNAPSE_ACCS_COMPLETED_STATUSES = 'COMPLETED'
$env:SYNAPSE_ACCS_UTC_OFFSET = '+08:00'
$env:SYNAPSE_ACCS_RESULT_PATH = '/base-api/experiment/results/?experiment_id={id}'
$env:SYNAPSE_ACCS_RESULT_FIELDS = '{}'
$env:SYNAPSE_ACCS_FORECAST_FIELDS = '{}'
.\start.cmd
```

| 进程变量 | 约定 |
|---|---|
| `SYNAPSE_ACCS_ORIGIN` | 仅协议、主机及可选端口，推荐受信任内网 HTTPS。不能带路径、用户信息、查询或片段。工作台沿用管理员指定的 ACCS 来源，部署侧还应限制服务进程的网络出口。 |
| `SYNAPSE_ACCS_TOKEN`、`SYNAPSE_ACCS_AUTH_SCHEME` | 服务端只读账号。认证方案默认 `Bearer`，也支持 `Token`。共享部署的访问范围受该账号权限影响。只有明确允许匿名访问的测试服务才应设置 `SYNAPSE_ACCS_ALLOW_ANONYMOUS=1`。 |
| `SYNAPSE_ACCS_TIMEOUT_MS` | 三次读取合用同一个超时预算，默认 15000 毫秒，可设 1–60000。单个 JSON 响应上限 8 MiB，禁止重定向。 |
| `SYNAPSE_ACCS_RESULT_PATH` | 可留空，留空时只读取状态。启用后必须是 `/base-api/` 下的固定 GET 路径，`{id}` 只出现一次，独占一个路径段或唯一查询参数的值。也可使用 `/base-api/experiment/{id}/quality/`。不接受完整 URL、转义路径、路径跳转、附加参数或片段。 |
| `SYNAPSE_ACCS_RESULT_FIELDS` | 可选 JSON 对象，按下表覆盖实测响应字段。路径只允许最多 6 层点分字段，不执行表达式、不遍历下标。 |
| `SYNAPSE_ACCS_FORECAST_FIELDS` | 缺省不读详情预测。设置为 `{}` 后读取详情的 `forecasts`，最多 64 行。可覆盖 `rows`、`metric`、`unit`、`value`、`tolerance`、`forecastAt`、`source`。 |
| `SYNAPSE_ACCS_COMPLETED_STATUSES` | 默认仅 `COMPLETED`。多个完成态用英文逗号分隔，配置会替换默认列表。待执行、执行中、失败、取消及未知状态不能被授予完成资格。 |
| `SYNAPSE_ACCS_UTC_OFFSET` | 无时区时间采用固定偏移，默认 `+08:00`。例如 `2024-07-20 12:00:00` 按默认值对应 `2024-07-20T04:00:00Z`。有 `Z` 或显式偏移的时间沿用原值。也接受毫秒时间戳。涉及夏令时请由上游逐条标出时区。 |

更改环境变量后重启工作台。未配置 ACCS 来源或认证时，监测入口返回 HTTP 503。详情认证失败返回 401 或 403，限流返回 429，超时返回 504，无法核对详情或响应异常返回 502。可读详情存在时，后续失败保留状态，并在 `resultState` 中说明。

## 结果字段和可核对条件

| 映射键 | 默认字段 | 约束 |
|---|---|---|
| `rows` | `data` | 完整数组，最多 256 条。有 `total` 时必须与行数一致。 |
| `experimentId`、`code`、`version`、`batchId` | `experiment_id`、`experiment_code`、`current_version`、`batch_id` | 每条均须与详情的实验 ID、编码、当前版本和非空批次完全对应。 |
| `recordId`、`updateId` | `id`、`update_id` | 同一测量记录更正时沿用原记录 ID，更新标识与更新时间必须能区分各次更正。同一记录 ID 不得跨指标。 |
| `metric`、`unit`、`value` | 同名字段 | 收率 `yield` 和纯度 `purity` 使用 `%`，用时 `duration` 使用 `min`，成本 `cost` 使用 `CNY`。只接受非负有限 JSON 数值，百分比上限 100。零是有效数值，空值和数字字符串不自动转换。 |
| `observedAt`、`updatedAt` | `observed_at`、`updated_at` | 必须有真实时间，观测不得早于已知执行时间，更新不得早于观测，两者均不得在未来。结果按更新时间降序输出。 |
| `forecastValue`、`forecastAt`、`tolerance`、`source` | `forecast_value`、`forecast_at`、`tolerance`、`forecast_source` | 可选，随实测行提供事前预测。详情预测的对应默认字段为 `value`、`forecast_at`、`tolerance`、`source`。 |

若服务返回不同层级，可局部覆盖字段。例如以下配置读取 `measurements.items` 中各行的 `sample.value`、`sample.unit`，其他键继续使用默认字段。

```powershell
$env:SYNAPSE_ACCS_RESULT_FIELDS = '{"rows":"measurements.items","value":"sample.value","unit":"sample.unit"}'
$env:SYNAPSE_ACCS_FORECAST_FIELDS = '{"rows":"plans.data","source":"plan_id"}'
```

预测必须有同单位的数值和非负容差、来源编号及事前时间。已有同指标观测时，预测必须严格早于最早观测。已结束时还须早于完成时间。同指标的多份预测若存在冲突，工作台放弃采用该指标预测。用户设定的目标阈值不作为事前预测。

`resultState` 可能是 `unconfigured`（未配置结果路径）、`invalid-config`（映射或配置无效）、`pending`（尚未结束，未读取结果）、`empty`（已读到空列表）、`unavailable`（步骤或结果接口不可用）、`mismatch`（状态、身份、时间或字段不一致）、`ready`（有可核对的读数）。只有 `ready` 携带实测值。任一实测行不匹配会拒绝整批数据，不自动选取看似正确的部分。

## 合成样例与验收

以下内容仅供本机联调，不能当作生产接口样本。详情假设 `id=7301`、`code=EX-TEST-7301`、`current_version=2`、`batch_id=402`、`status=COMPLETED`、`completed_at=2024-07-20T05:00:00Z`。结果接口可返回如下 JSON。

```json
{
  "success": true,
  "total": 1,
  "data": [{
    "experiment_id": 7301, "experiment_code": "EX-TEST-7301",
    "current_version": 2, "batch_id": 402,
    "id": "OBS-7301", "update_id": "v1",
    "metric": "yield", "unit": "%", "value": 59,
    "observed_at": "2024-07-20T04:25:00Z",
    "updated_at": "2024-07-20T05:05:00Z",
    "forecast_value": 85, "tolerance": 5,
    "forecast_at": "2024-07-20T03:00:00Z", "forecast_source": "PLAN-TEST-7301"
  }]
}
```

在源码目录可执行 `node --test server/accs.test.mjs`。其中的回环 HTTP 测试不需要企业凭据。对接验证应至少包含未完成实验不拉取实测、空列表保留空态、版本或批次不一致不入分、记录更正更换更新标识、错误单位和晚于观测的预测不进入判断。生产接入前仍需核实哪些接口返回权威观测、是否完整返回同批更正历史，以及账号能否访问目标实验。

## 管理员联调自检工具（只读脱敏）

可在上线联调前使用内置诊断命令核对环境变量、离线脱敏 JSON 样本或执行只读实机探测（永不打印凭据、永不发送写请求）：

```sh
# 1. 仅检查环境变量 / station.json 契约与凭据隔离
npm run accs:probe -- --config /path/to/station.json

# 2. 用企业导出的脱敏样本验证结果字段映射与 mismatch 精准归因
npm run accs:probe -- --sample-detail detail.json --sample-steps steps.json --sample-results results.json

# 3. 执行只读 GET 连通性与字段映射探测
npm run accs:probe -- --config /path/to/station.json --live --id 7301
```

