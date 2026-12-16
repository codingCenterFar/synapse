# 离线论文题录

内网部署时请保留 `server/scholar.mjs` 与同级的 `catalog/papers.json`。运行时只读本地文件，不联网查询，也不访问 DOI 链接。题录仅供按主题延伸阅读，不能证明某条路线或实验条件可行。

本次快照于 2026-12-16 21:13:46（上海）完成。数据来自 [OpenAlex Works](https://help.openalex.org/api/)，按 [CC0](https://help.openalex.org/access/pricing/) 发布。构建时用 [Crossref 的 DOI 过滤器](https://www.crossref.org/documentation/retrieve-metadata/rest-api/rest-api-filters/) 核对了 245 篇候选，241 篇的 DOI 和规范化题名匹配。最终收录 18 个主题、193 个不同的 DOI，包含原有的 36 条题录。酯还原主题收录 6 篇，其余每个主题收录 11 篇。

## 更新

仅在允许联网的构建机项目根目录运行 `node server/refresh-papers.mjs`。脚本向 OpenAlex 查询固定主题，检索 2000 年起化学类期刊中未撤稿的文章与综述，按题名匹配并优先选择综述。只将本轮公开检索返回的 DOI 交给 Crossref 核对题名。每个主题原有的前两条须再次核验通过，全库至少收录 150 篇、没有重复 DOI 且整份校验通过才原子替换。安装和启动服务都不会执行该命令。

内网也可直接用自有题录替换 JSON。先将新文件放到相同目录，命名为 `papers.next.json`，在项目根目录离线校验。

```sh
node --input-type=module -e "import {readFile} from 'node:fs/promises'; import {validateCatalog} from './server/scholar.mjs'; console.log(validateCatalog(JSON.parse(await readFile('server/catalog/papers.next.json','utf8'))).size)"
```

校验通过后，将原文件备份至别处，把新文件在同一目录重命名为 `papers.json`。下次查询即读到替换结果，无需重启。运行 `node --test server/scholar.test.mjs` 可复查离线读取、输入过滤和数据校验。

## 文件格式

沿用 [papers.json](./papers.json) 的字段，采用 UTF-8 编码，文件不超过 128 KiB。字段均必填，禁止附加摘要、结构或其他字段。

- 根对象包含数字 `version`（固定为 1）、`collectedAt`、`provider`、`source`、`license` 和数组 `entries`。替换数据时请同时更新来源与许可。
- 每项包含 `topic`、`retrievedAt` 和 `papers`。主题取自 [scholar.mjs](../scholar.mjs) 的 `topics`，可只提供部分主题，每个主题只能出现一次。时间均用带毫秒和 Z 后缀的 ISO 8601 UTC 格式，单项检索时间不得晚于整份采集时间。
- 每个主题可收录 0 至 12 篇。每篇只含字符串 `title`、`doi`、`year`、`journal`、`url`、`provider`。题名应匹配完整主题短语，年份为四位数，来源与根对象一致。DOI 使用裸编号，链接严格为 `https://doi.org/` 后接该编号，主题内不得重复。

调用 `papersFor(topic, signal, terms)` 每次最多返回两篇。可选的第三个参数为英文类别词数组，仅在本地同主题内按题名命中词数排序，兼容常见单复数。同分或未命中时保留题录原有顺序。不会把检索词、结构、用户输入或内网题录发送到公网。

有效命中返回 `ok`。无对应题录、未识别主题或仅有泛称 `organic reaction conditions` 时返回 `empty`。文件缺失、超时或校验失败返回 `offline`，不回填旧记录。
