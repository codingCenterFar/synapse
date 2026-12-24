import { memo, useId, useLayoutEffect, useMemo, useRef } from 'react';
import { Molecule } from 'openchemlib';

interface MoleculeViewProps {
  smiles: string;
  width?: number;
  height?: number;
  className?: string;
  suppressChiralText?: boolean;
  selectedAtoms?: (number | null)[];
  onAtomClick?: (index: number) => void;
}

/** All markup comes from OpenChemLib, never from a model-supplied SVG. */
export const MoleculeView = memo(function MoleculeView({ smiles, width = 240, height = 140, className = '', suppressChiralText, selectedAtoms, onAtomClick }: MoleculeViewProps) {
  const host = useRef<HTMLDivElement>(null);
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const depiction = useMemo(() => {
    try {
      if (!smiles.trim()) return null;
      const molecule = Molecule.fromSmiles(smiles);
      if (molecule.getAllAtoms() === 0) return null;
      return molecule.toSVG(width, height, `molecule-${id}`, {
        suppressChiralText: suppressChiralText ?? width <= 114,
      });
    } catch {
      return null;
    }
  }, [smiles, width, height, id, suppressChiralText]);

  useLayoutEffect(() => {
    if (!selectedAtoms) return;
    host.current?.querySelectorAll<SVGCircleElement>('circle.event[id*=":Atom:"]').forEach(circle => {
      const atom = Number(circle.id.split(':').at(-1));
      const pos = selectedAtoms.indexOf(atom);
      circle.dataset.picked = String(pos);
      circle.dataset.atom = String(atom);
    });
  }, [selectedAtoms, depiction]);

  if (!depiction) {
    return <div className={`molecule-view molecule-view--empty ${className}`} style={{ width, height }} role="img" aria-label="分子结构暂不可显示">
      <span>结构暂不可显示</span>
    </div>;
  }

  return <div ref={host} className={`molecule-view ${className}`} role="img" aria-label={`分子结构 ${smiles}`} style={{ width, height }}
    onClick={onAtomClick && (event => {
      const target = event.target;
      if (target instanceof SVGCircleElement && target.dataset.atom) onAtomClick(Number(target.dataset.atom));
    })} dangerouslySetInnerHTML={{ __html: depiction }} />;
});

export default MoleculeView;
