import { Molecule } from 'openchemlib';

export interface Material {
  key: string;
  smiles: string;
  graph: Molecule;
  groups: Set<string>;
  sites: number[];
}

const neighbours = (m: Molecule, i: number) =>
  Array.from({ length: m.getConnAtoms(i) }, (_, k) => m.getConnAtom(i, k));

// This allow-list limits graph generation to small neutral, oxygenated
// material motifs. A structural check cannot establish laboratory safety.
function material(graph: Molecule, smiles: string): Material | undefined {
  graph.ensureHelperArrays(Molecule.cHelperCIP);
  const atoms = graph.getAllAtoms();
  if (atoms < 3 || atoms > 34 || graph.getFragments().length !== 1) return;
  const rings = graph.getRingSet();
  if (rings.getSize() > 2) return;
  const aromatic = new Set<number>();
  for (let r = 0; r < rings.getSize(); r++) {
    if (!rings.isAromatic(r) || rings.getRingSize(r) !== 6) return;
    for (const atom of rings.getRingAtoms(r)) {
      if (aromatic.has(atom)) return;
      aromatic.add(atom);
    }
  }
  const groups = new Set<string>(),
    sites: number[] = [];
  let carbons = 0,
    oxygen = 0,
    carbonyl = 0,
    hydroxyl = 0;
  for (let b = 0; b < graph.getAllBonds(); b++) {
    const a = graph.getBondAtom(0, b),
      c = graph.getBondAtom(1, b);
    const x = graph.getAtomicNo(a),
      y = graph.getAtomicNo(c);
    if (x === 8 && y === 8) return;
    if (graph.getBondOrder(b) === 1 || graph.isAromaticBond(b)) continue;
    if (graph.getBondOrder(b) !== 2 || x + y !== 14) return;
    // Restrict C=O to a carboxyl/ester centre with a carbon neighbour.
    const centre = x === 6 ? a : c;
    const linked = neighbours(graph, centre);
    if (linked.filter((i) => graph.getAtomicNo(i) === 8).length !== 2 || linked.length !== 3) return;
    carbonyl++;
  }
  for (let i = 0; i < atoms; i++) {
    const z = graph.getAtomicNo(i),
      h = graph.getImplicitHydrogens(i);
    if (
      graph.getAtomCharge(i) ||
      graph.getAtomRadical(i) ||
      graph.getAtomMass(i) ||
      graph.getFreeValence(i) < 0
    )
      return;
    if (z !== 6 && z !== 8) return;
    const linked = neighbours(graph, i);
    if (z === 8) {
      oxygen++;
      if (aromatic.has(i) || linked.some((k) => graph.getAtomicNo(k) !== 6)) return;
      if (h) {
        if (aromatic.has(linked[0])) return;
        hydroxyl++;
      }
    } else {
      carbons++;
      if (
        !aromatic.has(i) &&
        !graph.getAtomPi(i) &&
        linked.filter((k) => graph.getAtomicNo(k) === 8).length > 1
      )
        return;
      if (h > 0 && (aromatic.has(i) || !aromatic.size)) sites.push(i);
    }
    // Fingerprints use local neighbourhoods, independent of SMILES order.
    const label = (k: number) =>
      [
        graph.getAtomicNo(k),
        Number(graph.isAromaticAtom(k)),
        graph.getAtomPi(k),
        graph.getImplicitHydrogens(k),
      ].join('.');
    groups.add(label(i) + '|' + linked.map(label).sort().join('/'));
  }
  if (carbons < 2 || carbons > 24 || oxygen < 1 || oxygen > 9 || carbonyl > 3) return;
  if (!aromatic.size && !carbonyl && hydroxyl < 2) return;
  if (!aromatic.size && carbonyl && carbons < 4) return;
  if (graph.getMolecularFormula().relativeWeight > 445) return;
  return { graph, smiles, key: graph.getIDCode(), groups, sites };
}

export function parseMaterial(smiles: string) {
  if (
    typeof smiles !== 'string' ||
    smiles.length > 148 ||
    !/^[CcO][CcO()=1-9]*$/.test(smiles) ||
    /\(\(|\(\)|[=(]$|==/.test(smiles)
  )
    return;
  try {
    let depth = 0;
    for (const c of smiles) {
      if (c === '(') depth++;
      if (c === ')' && --depth < 0) return;
    }
    if (depth) return;
    const graph = Molecule.fromSmiles(smiles);
    if (graph.getAllAtoms() !== smiles.replace(/[^CcO]/g, '').length) return;
    return material(graph, smiles);
  } catch {
    return;
  }
}
// Inputs unsuitable for editing may still be known structures. In
// particular, equivalent atom-mapped records must suppress a suggestion.
export function knownIdentity(smiles: string) {
  if (
    typeof smiles !== 'string' ||
    !smiles ||
    smiles.length > 4096 ||
    !/^[CcHO0-9+:@()=\[\]%-]+$/.test(smiles)
  )
    return;
  try {
    return Molecule.fromSmiles(smiles).getIDCode();
  } catch {
    return;
  }
}
export function similarity(a: Material, b: Material) {
  const intersection = [...a.groups].filter((k) => b.groups.has(k)).length;
  return intersection / (a.groups.size + b.groups.size - intersection);
}

// Each edit is one connected graph extension at an atom with available
// valence. All existing atoms and edges are retained. No reaction steps
// or synthesis conditions are inferred from a substituent.
const edits = [
  { chain: [6], change: '甲基侧支' },
  { chain: [6, 8], change: '羟甲基侧支' },
  { chain: [8, 6], change: '甲氧基侧支' },
  { chain: [6, 6, 8], change: '羟乙基侧支' },
  { chain: [8, 6, 6], change: '乙氧基侧支' },
  { chain: [6, 6], change: '乙基侧支' },
];
export function* variants(parent: Material) {
  const { graph } = parent;
  const sites = parent.sites.slice(0, 8);
  for (const edit of edits) {
    for (const site of sites) {
      if (edit.chain[0] === 8 && !graph.isAromaticAtom(site)) continue;
      try {
        const m = graph.getCompactCopy();
        let previous = site;
        for (const z of edit.chain) {
          const next = m.addAtom(z);
          m.addBond(previous, next);
          previous = next;
        }
        const line = m.toIsomericSmiles();
        const checked = parseMaterial(line);
        if (!checked || checked.key === parent.key || m.getIDCode() !== checked.key) continue;
        const formula = m.getMolecularFormula().formula;
        yield {
          key: checked.key,
          smiles: line,
          formula,
          change: (graph.isAromaticAtom(site) ? '芳环' : '碳链') + ' · ' + edit.change,
          added: edit.chain.length,
          share: graph.getAllAtoms() / m.getAllAtoms(),
        };
      } catch {
        /* Unrepresentable graph or a failed round-trip. */
      }
    }
  }
}
