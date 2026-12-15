import { layoutGraph, type LayoutInput } from './layout';

self.onmessage = (event: MessageEvent<{ id: number; input: LayoutInput }>) => {
  const { id, input } = event.data;
  try {
    self.postMessage({ id, layout: layoutGraph(input) });
  } catch (error) {
    self.postMessage({ id, error: error instanceof Error ? error.message : '路线布局失败。' });
  }
};
