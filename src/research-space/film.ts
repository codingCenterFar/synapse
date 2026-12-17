import * as T from 'three';
import type { createInstruments } from './instruments';

// Reuse the live geometry, reflection map, lights and context. Render just
// one thumbnail per frame, caching by design instead of by experiment.
export function film(renderer: T.WebGLRenderer, scene: T.Scene, rig: ReturnType<typeof createInstruments>) {
  const camera = new T.OrthographicCamera(-2.6, 2.6, 2.6, -2.6, 0.06, 64);
  camera.position.set(3.2, 6.9, 14);
  camera.lookAt(0, 1.77, 0);
  const size = 128;
  const buffer = new T.WebGLRenderTarget(size, size, { samples: 2 });
  buffer.texture.colorSpace = T.SRGBColorSpace;
  const pixels = new Uint8Array(size * size * 4);
  const output = document.createElement('canvas');
  output.width = output.height = size;
  const ctx = output.getContext('2d');
  const cache = new Map<string, string>();
  const space = new T.Scene();
  space.environment = scene.environment;
  for (const light of scene.children) {
    if (light instanceof T.Light) {
      const copy = light.clone();
      copy.castShadow = false;
      space.add(copy);
    }
  }
  let disposed = false;
  function take(code: string, platform: number) {
    if (!ctx || disposed) return '';
    const key = code + '|' + platform;
    const prior = cache.get(key);
    if (prior) return prior;
    const model = rig.make(code, platform);
    const was = renderer.getRenderTarget();
    space.add(model.root);
    try {
      renderer.setRenderTarget(buffer);
      renderer.render(space, camera);
      renderer.readRenderTargetPixels(buffer, 0, 0, size, size, pixels);
      const content = ctx.createImageData(size, size);
      for (let i = 0; i < size; i++) {
        const j = size - i - 1;
        content.data.set(pixels.subarray(j * size * 4, (j + 1) * size * 4), i * size * 4);
      }
      ctx.putImageData(content, 0, 0);
      const img = output.toDataURL();
      if (cache.size >= 32) cache.delete(cache.keys().next().value!);
      cache.set(key, img);
      return img;
    } finally {
      space.remove(model.root);
      renderer.setRenderTarget(was);
    }
  }
  return {
    take,
    dispose() {
      disposed = true;
      buffer.dispose();
      cache.clear();
      space.clear();
    },
  };
}
