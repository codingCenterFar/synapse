import { processCorpus } from './process';
import { validateSources } from './import-data';
self.onmessage = ({ data }) => {
  try {
    const sources = validateSources(data.sources);
    self.postMessage({ data: processCorpus(sources, data.marks, data.expansions) });
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : '资料处理失败' });
  }
};
