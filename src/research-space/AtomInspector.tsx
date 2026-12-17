import { ChevronRight } from 'lucide-react';
import { atomName, separation, type SpatialModel } from '../spatial/model';

export function AtomInspector({
  model,
  index,
  onSelect,
}: {
  model: SpatialModel;
  index: number;
  onSelect: (index: number) => void;
}) {
  const atom = model.atoms[index];
  const bonds = model.bonds.filter((b) => b.from === index || b.to === index);
  if (!atom || !bonds.length) return null;
  return (
    <div className="rs-bonds">
      <small>相邻原子 · 构象距离</small>
      {bonds.map((b) => {
        const id = b.from === index ? b.to : b.from;
        const next = model.atoms[id];
        return (
          <button key={id} type="button" onClick={() => onSelect(id)} title={'移至 ' + atomName(next, id)}>
            <b>{atomName(next, id)}</b>
            <span>{separation(atom.xyz, next.xyz).toFixed(2)} Å</span>
            <ChevronRight />
          </button>
        );
      })}
    </div>
  );
}
