import { Resources } from 'openchemlib';
import resources from '../../node_modules/openchemlib/dist/resources.json?url';
import { calculateConformer } from './conformer';

let ready = false;
self.onmessage = async ({ data }: MessageEvent<string>) => {
  try {
    if (!ready) {
      await Resources.registerFromUrl(resources);
      ready = true;
    }
    self.postMessage(calculateConformer(data));
  } catch {
    self.postMessage({ error: '本地构象资源加载失败，请重试或继续二维编辑。' });
  }
};
