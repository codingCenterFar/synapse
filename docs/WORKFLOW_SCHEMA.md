# 实验流程协议与平台层级

当前协议为 `schemaVersion: 2`。实验流程是「开始节点 → 平台容器中的操作 → 其他平台中的操作 → 结束节点」的编排草稿。平台是分组容器，不是重复执行的操作，也没有执行连线端口。格式校验通过不代表化学可行性或设备可执行性。

实现入口：`src/workflow/types.ts`、`adapter.ts`、`catalog.ts`、`store.ts`、`validation.ts` 与 `src/components/WorkflowDesigner.tsx`。

## 设备目录与平台关系

用户原始 JSON 完整保存在 `src/data/user-workflow.json`。其中只有 3 个子操作，没有 `edges`、开始节点、结束节点，也没有引用的父平台画布节点。操作所属平台不能用来推断实验顺序。

| 平台 ID | 平台 code | 平台名称 | 可手动添加的操作 |
| --- | --- | --- | --- |
| 2 | `NOD-CPP` | 过柱纯化平台 | `ACT-CPP-Parameters`，过柱 |
| 3 | `NOD-SLP` | 固液提纯平台 | 过滤、干燥实验、淬灭实验、萃取实验 |
| 4 | `NOD-REP` | 旋蒸平台 | 旋蒸任务 |
| 5 | `NOD-FRP` | 四釜反应平台 | 液体加料、固体加料、反应 |
| 6 | `NOD-HTRP` | 高通量反应平台 | 无操作定义 |
| 7 | `NOD-DP` | 精馏平台 | 无操作定义 |
| 8 | `NOD-VSP` | 西林瓶配液平台 | 无操作定义 |

共 7 类平台。手工目录提供 9 种操作，由 `src/workflow/operation-definitions.ts` 定义，不预填参数值。导入已有实验时沿用原始参数定义。三维空平台、设备目录预览和视图偏好不增加操作、连线或物料需求。

## 附件导入与旧版迁移

`importWorkflow(value)` 接受版本 2 文档、版本 1 文档、`{ "data": [...] }` 和原始节点数组。

原始附件的适配规则：

1. 校验 `data.module_node.id`、`data.moduleNodeId`、`data.module_node_id`、外层 `moduleNodeId` 是否一致；冲突时拒绝导入。
2. 以原始外层 `parentNode` 和 `platformId` 重建平台容器。保留父 ID，3 个子操作恢复为 **2 个平台容器 + 3 个内部操作**，父节点排在子节点前面。
3. 子操作使用 React Flow 的 `parentId` 与 `extent: "parent"`。位置为容器内相对坐标，纵向排布；父容器尺寸按子操作数量调整。
4. 原始 `preset.properties` 中的分组递归展开为字段 schema。字段元数据与 `OBJECT` 对象层次保留；原始业务 `data` 放入 `sourceData`。
5. 原始 `value` 进入 `parameters`。对象中只编辑某一子字段时，其他键保留。
6. **不会生成附件中不存在的 edges 或起止节点。** 界面明确提示用户补充开始、结束并自行连接操作。
7. 原始格式若带有非空或未知形状的 `edges`，拒绝导入，避免静默丢弃未知协议；请转换为版本 2。

版本 1 平铺文档自动升级到版本 2：为无父节点的操作恢复同类型平台容器，参数值保持不变，不添加连线。已有起止信息与边保留。旧版若使用了平台本身的连线，它们不会静默删除，但校验会提示改连内部操作。

内置模板：

- **空白工作流**：无节点、无连线，可保存草稿。
- **用户子操作示例**：真实附件恢复的 2 容器、3 子操作，无连线、无起止节点。
- **基本实验框架**：开始、结束与 4 个空平台容器，无操作和连线；仅用于规划。

## 版本 2 JSON 示例

下面是可导入的未完成框架，包含开始、结束与一个空平台；它不包含可执行操作。

```json
{
  "schemaVersion": 2,
  "id": "workflow-example",
  "name": "实验流程草稿",
  "description": "待补充平台内操作",
  "updatedAt": "2026-12-09T14:00:00.000Z",
  "notices": ["尚未添加真实操作与实验条件。"],
  "nodes": [
    {
      "id": "platform-slp",
      "type": "workflow",
      "position": { "x": 200, "y": 150 },
      "width": 320,
      "height": 260,
      "style": { "width": 320, "height": 260 },
      "data": {
        "kind": "platform",
        "platformId": 3,
        "operationCode": "NOD-SLP",
        "operationName": "固液提纯平台",
        "fields": [],
        "parameters": {},
        "note": "平台容器，等待内部操作"
      }
    },
    {
      "id": "start",
      "type": "workflow",
      "position": { "x": 280, "y": 30 },
      "data": {
        "kind": "start", "platformId": 0,
        "operationCode": "BASE-START", "operationName": "开始节点",
        "fields": [], "parameters": {}, "note": ""
      }
    },
    {
      "id": "end",
      "type": "workflow",
      "position": { "x": 280, "y": 490 },
      "data": {
        "kind": "end", "platformId": 0,
        "operationCode": "BASE-END", "operationName": "结束节点",
        "fields": [], "parameters": {}, "note": ""
      }
    }
  ],
  "edges": []
}
```

节点 `data.kind` 为 `start`、`end`、`platform` 或 `operation`。起止节点的 `platformId` 固定为 `0`。平台和起止节点不能有父节点。每个操作必须属于一个 `platformId` 匹配的平台容器；不能把过滤操作归给过柱平台。

操作节点的定位与归属形状如下；这是局部示意，完整业务 `fields`、`parameters`、`sourceData` 使用真实附件导出的内容：

```json
{
  "id": "filter-operation",
  "type": "workflow",
  "parentId": "platform-slp",
  "extent": "parent",
  "position": { "x": 36, "y": 70 }
}
```

连线使用节点 ID：`{ "id": "edge-1", "source": "start", "target": "filter-operation" }`。连接的是开始、内部操作和结束；平台容器不参与执行链。允许操作跨平台连接。

节点 ID、边 ID 在各自集合内唯一。导入器拒绝未知版本、缺失字段、无效坐标、重复 ID、悬空边、无效父容器与平台错配。上传限制为 2 MB；文档最多 500 个节点、1500 条连线；每层 schema 最多 200 项，深度最多 8 层。

## 参数 schema

`fields` 定义表单与校验，`parameters` 保存当前值。实际附件使用 `FLOAT`、`ENUM`、`OBJECT`，对象内包含 `STRING`。

| 类别 | 表单与校验 |
| --- | --- |
| `FLOAT` / `NUMBER` | 数值输入，必须为有限数字；必填不得为空 |
| `INTEGER` / `INT` | 整数输入，必须为有限整数 |
| `ENUM` | 统一下拉框，值与 `meta_data.options[].value` 的值和类型匹配 |
| `OBJECT` | 对象字段组，递归使用 `meta_data.schema`；保留对象其他键 |
| `STRING` / `TEXT` | 文本输入，必填非空白，检查已声明的 `max_length` |
| `BOOLEAN` | 是 / 否下拉，值必须为布尔值 |
| 未支持类别 | 保留原值，只读展示并提示，不擅自转换 |

例如过滤操作的 `filter_material` 值保持为 `{ "code": "...", "name": "..." }`，不会压成单个字符串。名称、代码分别作为必填子字段编辑。

单位直接使用 `meta_data.unit`；不推断或转换单位。`required` 必须为布尔值，`meta_data` 必须为对象。同层 key 不能重复，也不接受 `__proto__`、`constructor`、`prototype` 作为字段 key。附件中的 `validator` 数组为空；未来业务验证器、物理上下限和设备约束尚未定义，不自动执行。

导出时将当前 `parameters` 同步到 `fields[].value` 与 `sourceData.preset.properties` 对应字段的 `value`，确保编辑后的值不会被旧预设覆盖。只输出版本 2；目前没有直接回写原业务设备接口的适配器。

## 编排、平台与校验

物料用量字段可通过 `meta_data.quantity_for` 指向同一参数层级的物料对象。单位可用固定的 `meta_data.unit`，或通过 `meta_data.unit_field` 关联同层可编辑的单位字段。样例及同操作的旧草稿会补齐缺失字段，已有数值和单位保留。物料核对分别显示需求未配置、需求未填写、需求数值无效和库存待核对。

- 平台容器可通过标题拖动；选中后使用 NodeResizer 调整尺寸。尺寸、位置都进入草稿与撤销历史。
- 操作固定在匹配的平台容器内。选择匹配平台后添加操作，会进入该容器；否则创建匹配容器。配置区可显式切换到其他同类型平台，跨类型归属被拒绝。
- 操作位置受父容器边界限制。缩小平台不能裁掉内部操作。
- 删除平台同时删除子操作与相关边，一次撤销完整恢复。复制平台复制内部操作及内部连线，不复制外部依赖。
- 创建连接时禁止自连、重复连线、环、连入开始、从结束连出，以及对平台容器连线。
- 校验要求且仅允许一个开始、一个结束；每个操作必须从开始可达，且能够到达结束。空平台、孤立操作、缺少真实操作、环与参数错误均有明确反馈。

导入时可以保留结构合法但尚未连通或包含非法执行顺序的草稿，供用户修复；不会声称它可执行。循环草稿禁止自动布局。保存和导出不以通过校验为前提，空白或未完成流程也能保留。

## 合成路线关联

顶层可选 `route`：

```json
{
  "routeId": "selected-route-id",
  "routeName": "用户选中的合成路线",
  "target": { "name": "目标分子", "smiles": "c1ccccc1" },
  "reactions": [{ "id": "reaction-id", "name": "反应名称" }]
}
```

从已采用路线建立的新关联带有 `provenance`，其中 `batchId` 是浏览器生成的推理批次 ID，`resultId` 是演示或接口的结果 ID。`source`、`createdAt`、`adoptedAt`、`options` 与 `input` 保存来源、时间和本次设置。旧版流程允许省略 `provenance`。

内部操作通过 `data.reactionId` 选择来源反应。重新关联时先列出受影响的节点与反应，确认后清除这些映射并保留操作参数。应用模板时保留当前实验的路线，新流程里的反应映射从空白开始。从模板新建时生成新的实验 ID。

## 持久化、撤销与恢复

工作流是独立 Zustand store，不影响逆合成推理状态。

| localStorage 键 | 用途 |
| --- | --- |
| `synapse.experiment.drafts.v1` | 当前实验 ID 和多份实验记录，每份含流程、基本信息与手工库存 |
| `synapse.inference.batch.v1:<batch-id>` | 单次推理的输入设置、候选、状态和采用记录 |
| `synapse.workflow.templates.v2` | 命名模板数组：`id`、`name`、`savedAt`、`document` |
| `synapse.workflow.draft.v2` / `.v1` | 旧单份草稿，首次成功写入实验库时与相同 ID 的基本信息和库存记录一起迁移 |
| `synapse.workflow.templates.v1` | 仅在 v2 模板不存在时尝试读取并迁移 |

草稿自动保存，模板显式保存。打开草稿会恢复其参数和手工核对，切换实验时重置撤销历史。单份草稿的上限是 500 节点、1500 连线和 2 MiB 紧凑 JSON。存储禁用、配额超额和读写错误会显示提示，可以从当前页面导出已有的内存改动。

完整实验包使用 `type: "synapse-experiment-draft"` 与 `schemaVersion: 2`，携带 `workflow`、`metadata` 和 `stocks`。导入会先验证再写入，冲突的实验 ID 作为副本打开。版本 1 完整实验包和独立流程文件可导入。检查结果和物料缺口按导入后的数据重新计算。

撤销保留最近 60 个文档快照。新编辑清空重做分支；平台级联删除、平台复制、组移动等以一次事务记录。撤销 / 重做同步草稿，但历史栈不跨刷新保存。载入模板前有替换确认，载入后仍可撤销。

localStorage 属于当前浏览器和 origin，不同端口的数据不同。保存时如果发现同一实验已有其他标签页写入的版本，当前改动保留在内存，草稿库保留已保存版本。跨浏览器协作通过导出与导入完成。

## 能力边界

没有实现设备执行、任务下发、运行监控、真实物料查询 / 库存验证、未知平台的操作定义、自动生成实验条件、后端业务验证和多人同步。格式校验仅检查编排和数据，不检验实际工艺可行性。

回归测试 `src/workflow/workflow.test.ts` 覆盖附件恢复、v1迁移、对象往返、平台关联、完整起止路径、循环、非法导入、撤销 / 重做、级联删除、平台尺寸 / 复制、持久化失败 / 恢复和路线关联。
