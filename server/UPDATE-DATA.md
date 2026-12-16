# 离线数据更新

将一份准备好的本地数据快照带到 Windows x64 工作台。命令只读取本地目录，不联网、不安装依赖、不执行数据包中的程序。数据更新不包含工作台程序、语言模型、逆合成模型、用户草稿或浏览器记录。

## 1. 在资料准备端导出

在项目或离线包根目录执行。开发环境可将下列命令中的 `bin\node.exe` 替换成 `node`。每次使用新目录或空目录。仅更新论文时运行第二条即可。

```bat
bin\node.exe server\update-data.mjs export "D:\Release\Data-001"
bin\node.exe server\update-data.mjs export "D:\Release\Papers-001" --catalog-only
```

全量包有 `synapse-data.json` 和 10 个数据文件，仅论文包有该清单和 1 个数据文件。清单记录版本 1、导出时间、范围、相对路径、字节数与 SHA-256。导出完会重读校验。将整个目录原样复制到受控介质。只从可信维护人员接收更新，另行核对清单摘要。包内哈希用于检测变化，无法证明发布者身份。

## 2. 在内网导入

1. 将更新包复制到本地磁盘，保持目录结构不变。不要放在工作台的 `server`、`bin` 或 `dist` 中。导入文件必须是普通文件。程序会拒绝网络共享路径、链接、缺失或额外文件。
2. 停止工作台和所有使用这套数据的服务。若曾自定义 `SYNAPSE_PORT`，先在同一命令窗口设置实际端口。导入与回退会在整个事务期间独占本机回环端口，默认 5188。此操作不会访问外部网络。
3. 将更新包目录拖到离线工作台根目录的 `update.cmd`。也可在根目录运行下列命令。全量包请预留至少两份数据的临时空间。

```bat
bin\node.exe server\update-data.mjs import "D:\Release\Data-001"
verify.cmd
```

成功输出 `完成 import`、范围和文件数。校验通过后再运行 `start.cmd`。仅论文包只更换题录。若工作台带有 `SHA256SUMS`，导入前会复核整包，更换后按原文件名单重新计算并校验。

## 3. 回退与恢复

停止服务，在根目录执行 `update.cmd rollback` 或下列命令。回退只恢复上一次导入所更换的文件，成功后消耗该备份。

```bat
bin\node.exe server\update-data.mjs rollback
verify.cmd
```

安装前先验证暂存副本，保存旧文件，再逐个替换。常规写入失败会自动恢复之前的文件和校验清单。只保留最近一次成功导入前的快照，位置为 `.synapse-data-backup`。如发生断电或恢复失败，保留 `.synapse-data-transaction`，不要启动服务或直接删除该目录。请维护人员使用独立备份核对 `previous` 中的旧数据及原校验清单，完成恢复与校验后再清理。

## 数据约束

- 题录固定为 `server/catalog/papers.json`，最大 128 KiB，按工作台原有的版本、主题、DOI、链接和日期规则校验。
- 证据库固定在 `server/models/evidence/`。只允许 `manifest.json`、`train.csv` 和 `keys`、`lengths`、`offsets`、`positions`、`postings`、`products`、`rows` 七个同批次的 NumPy 文件。必须使用当前 RxnKNN 1.0 数据模式和 40 位小写十六进制修订号。程序核对训练表头、清单、文件哈希、数组类型与尺寸，不运行训练或重建索引。
- 更新包由维护端从已准备好的兼容数据导出。工作台不会自动访问论文服务或定时下载数据。定期更新时每期重复上述流程。
