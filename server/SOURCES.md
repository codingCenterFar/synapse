# 内网数据和模型来源

以下网址仅用于标明出处，离线程序不访问这些地址。

- [AiZynthFinder 公开模型](https://zenodo.org/records/11430881) 的 USPTO 扩展策略、过滤模型及反应模板。模型用于提出候选，排序使用 Synapse 的有限束搜索和参考库覆盖指标。
- [PaRoutes](https://github.com/MolecularAI/PaRoutes) v2 的 n1 与 n5 起始物参考集合。命中不代表采购或库存。
- [USPTO_Condition](https://huggingface.co/datasets/weidawang/USPTO_Condition/tree/0ce23d2a932bebd3a0310601284c3fe8696cf06b) · MIT · train.csv。采用该公开集训练本地反应近邻模型，保留原始专利号和行号。不是运行原作者的 Parrot 神经网络。
- [OpenAlex](https://openalex.org/) 公开题录，CC0。构建端以 [Crossref](https://www.crossref.org/) 校对 DOI 和题名。快照版本和采集时间见 catalog/papers.json，未附带全文。
- [Qwen3 1.7B GGUF](https://huggingface.co/Qwen/Qwen3-1.7B-GGUF) Q8_0 · Apache-2.0。使用 node-llama-cpp 在 Windows x64 CPU 上离线运行。开放问答可能有误，不能替代人工评审。
- [Node 24.4.0](https://nodejs.org/dist/v24.4.0/) 和 [Python 3.12.10](https://www.python.org/downloads/release/python-31210/) 的 Windows x64 发行文件。依赖及其许可按随附文件和原始发行条款使用。软件包中的数据校验清单用于核对完整性，不替代发行来源验证。
