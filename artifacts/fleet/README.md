# 独立模型研讨与人工裁决

[打开工作室](http://127.0.0.1:5175/#space/branches) · [61 秒实测回放](index.html) · [验证摘要](verification.json) · [企业内网部署说明](../../server/ENTERPRISE.md#分别连接成员模型)

从「多角色研讨 → 成员模型 → 独立模型」开始。选择 2 至 4 人，逐席配置 URL、模型部署名和 API Key，测试并启用后再应用。点击三维角色可追问。成员分票后，输入「查看投票」或「裁决 B」进入评审。选择分支并填写裁决理由，经确认才会记录。可从同一个界面跳转到来源和指定复核。

## 浏览器走查

本次在 macOS Chrome 中使用独立的浏览器上下文。操作回放采用两套本机环回的模拟语言接口。画面中 DeepSeek、Qwen3-32B、GLM、Mistral 等名称是测试部署标签。逆合成在本机执行 AiZynthFinder，文献与专利使用离线索引。未访问企业生产网关或真实设备。

| 实测场景 | 结果 |
| --- | --- |
| [两个地址，两份密钥](settings.png) | 独立端口分别核对目标模型名和各自凭据。成员选择不同候选。浏览器存储、可见文本和导出的 Markdown 中未发现测试密钥。 |
| [中途向第二席提问](answer.png) | 在质疑阶段插话，R2 回应，随后恢复被打断的议程。 |
| [分票](split.png) 与 [裁决](decision.png) | 收齐之前界面不显示部分票。刷新后仍可裁决，查阅 B 的依据再返回会保留未提交的理由。缺少理由不能确认。 |
| [人工裁决后](ruled.png) | 优先评审 B，保留原票和用户理由。刷新后无需重放请求。指定另一成员复核时撤销推荐，完成后重新收票。 |
| [四个地址](team.png) 与 [四席选票](four-votes.png) | A、B、D 分得 1、2、1 票，等待人工裁决。重新绑定 R3 后只增加一次选路请求，所有成员重新投票。 |
| [混合推理](qwen.png) | R1 为模拟网关，R2 为真实运行的本机 Qwen3 1.7B。两位均支持 A，形成一致建议。 |
| [窄屏](phone.png) | 320、390、1440 像素宽度，深浅主题。检查页面无横向溢出。 |

交叉核对的对象是检索记录、结构匹配、指标和草稿。不能据此确认研究结论、现货、工时或实验成功。

## 工程验收

下列命令退出码均为 0。浏览器回归按 103 项常规场景和 15 项模型、研究场景分组运行。固定回归用例中的部分接口使用测试数据。上表的完整浏览器走查单独运行。

| 检查 | 结果 |
| --- | --- |
| `npm test` | 61 个文件，633 项通过 |
| `node --test server/*.test.mjs` | 78 项通过 |
| `VITE_RETRO_API_URL="" npm run build` | 类型检查与生产构建通过，仍有大资源分块警告 |
| `PLAYWRIGHT_BASE_URL=http://127.0.0.1:4318 npm run test:e2e -- tests`（分组） | 118 项通过，含 [双网关分票回归](../../tests/fleet.spec.ts) |
| `node server/verify-pack.mjs offline/Synapse-Windows-x64-ModelFleet` | 构建机静态校验 3,942 个文件通过 |
| `shasum -a 256 -c Synapse-Windows-x64-ModelFleet.zip.sha256`（offline 目录） | ZIP 通过 |
| `git diff --check` | 通过 |

[Windows x64 离线包](../../offline/Synapse-Windows-x64-ModelFleet.zip) · [校验文件](../../offline/Synapse-Windows-x64-ModelFleet.zip.sha256)

Windows 实机运行与企业模型的兼容性仍待目标环境验证。在 Windows 解压后先运行 `verify.cmd`，再运行 `start.cmd`。共享部署需要管理员指定允许访问的模型地址。接口探测成功只说明基础服务可用，接入模型还需能够按提示返回有效的结构化内容。
