import { memo, useEffect, useState } from 'react';
import { MoleculeView } from '../components/MoleculeView';
import { useConformer } from './preview';
import { initialCamera } from './projection';
import { createRenderer } from './renderer';
import type { SpatialModel } from './model';

const pictures = new WeakMap<SpatialModel, string>();
let canvas: HTMLCanvasElement | undefined;

function depict(model: SpatialModel) {
  if (model.ambiguous || model.atoms.every((atom) => atom.element === 'H')) return null;
  const cached = pictures.get(model);
  if (cached) return cached;
  canvas ??= document.createElement('canvas');
  try {
    const engine = createRenderer(canvas, model);
    try {
      engine.draw({ camera: initialCamera(model), zoom: 1, fill: 0, showH: false }, 174, 100, 3);
      const image = canvas.toDataURL();
      if (image === 'data:,') return null;
      pictures.set(model, image);
      return image;
    } finally {
      engine.dispose();
    }
  } catch {
    return null;
  }
}

export default memo(function Thumbnail({ smiles }: { smiles: string }) {
  const { model } = useConformer(smiles, true);
  const [, refresh] = useState(0);
  useEffect(() => {
    if (!model || pictures.has(model)) return;
    const frame = requestAnimationFrame(() => {
      if (depict(model)) refresh((value) => value + 1);
    });
    return () => cancelAnimationFrame(frame);
  }, [model]);
  const image = model && pictures.get(model);
  return image ? (
    <img
      className="route-3d-thumbnail"
      width={174}
      height={100}
      alt={'计算构象（隐藏氢） ' + smiles}
      src={image}
      draggable={false}
    />
  ) : (
    <MoleculeView smiles={smiles} width={174} height={100} suppressChiralText />
  );
});
