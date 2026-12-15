import { ConformerGenerator, Molecule } from 'openchemlib';
import { separation, type PreviewResult, type SpatialAtom } from './model';

const unable = '此结构暂时无法生成可靠构象，可继续使用二维视图。';

function connectivity(mol: Molecule) {
  return mol.getCanonizedIDCode(Molecule.CANONIZER_NEGLECT_ANY_STEREO_INFORMATION);
}

// Always parse a separate molecule. OCL adds hydrogen atoms and writes coordinates in place.
export function calculateConformer(smiles: string): PreviewResult {
  if (!smiles || smiles.length > 4096 || smiles.includes('>')) return { error: unable };
  try {
    const original = Molecule.fromSmiles(smiles);
    const n = original.getAllAtoms();
    if (!n || n > 128) return { error: '三维预览支持最多 128 个输入原子。二维编辑仍可用。' };
    if (original.getFragments().length !== 1) return { error: '当前包含多个片段。请选用单个分子查看三维构象。' };
    original.ensureHelperArrays(Molecule.cHelperCIP);
    const input = original.getCompactCopy();
    let ambiguous = false;
    for (let i = 0; i < n; i++) {
      if (!original.getAtomicNo(i) || original.getAtomicNo(i) > 118) return { error: unable };
      input.setAtomMapNo(i, i + 1);
      ambiguous ||= original.getAtomParity(i) === Molecule.cAtomParityUnknown;
    }
    for (let i = 0; i < original.getAllBonds(); i++) {
      ambiguous ||= original.getBondParity(i) === Molecule.cBondParityUnknown;
    }
    const mol = new ConformerGenerator(41).getOneConformerAsMolecule(input);
    if (!mol) return { error: unable };
    mol.ensureHelperArrays(Molecule.cHelperCIP);
    // An unspecified stereocentre may resolve to a single example. Never allow a
    // different graph or a change in a stereocentre that was explicitly specified.
    if (original.getIDCode() !== mol.getIDCode() && (!ambiguous || connectivity(original) !== connectivity(mol))) {
      return { error: unable };
    }
    const atoms: SpatialAtom[] = [];
    for (let i = 0; i < mol.getAllAtoms(); i++) {
      const source = mol.getAtomMapNo(i) - 1;
      if (i < n) {
        if (i !== source || mol.getAtomicNo(i) !== original.getAtomicNo(i)) return { error: unable };
        const parity = original.getAtomParity(i);
        if (parity && parity !== Molecule.cAtomParityUnknown && mol.getAtomParity(i) !== parity)
          return { error: unable };
      } else if (source !== -1 || mol.getAtomicNo(i) !== 1) return { error: unable };
      const xyz: SpatialAtom['xyz'] = [mol.getAtomX(i), mol.getAtomY(i), mol.getAtomZ(i)];
      if (!xyz.every(Number.isFinite) || atoms.some((a) => separation(a.xyz, xyz) < 0.1)) return { error: unable };
      atoms.push({
        element: mol.getAtomLabel(i),
        charge: mol.getAtomCharge(i),
        isotope: mol.getAtomMass(i),
        xyz,
        source: source < 0 ? null : source,
      });
    }
    const bonds = [];
    for (let i = 0; i < mol.getAllBonds(); i++) {
      const from = mol.getBondAtom(0, i),
        to = mol.getBondAtom(1, i),
        order = mol.getBondOrder(i);
      if (![1, 2, 3].includes(order)) return { error: unable };
      if (from < n && to < n) {
        const originalBond = original.getBond(from, to);
        if (originalBond < 0) return { error: unable };
        const parity = original.getBondParity(originalBond);
        if (parity && parity !== Molecule.cBondParityUnknown && parity !== mol.getBondParity(i))
          return { error: unable };
      }
      bonds.push({ from, to, order });
    }
    return { model: { atoms, bonds, ambiguous, formula: original.getMolecularFormula().formula } };
  } catch {
    return { error: unable };
  }
}
