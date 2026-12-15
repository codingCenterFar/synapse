export type Vec3 = [number, number, number];

export interface SpatialAtom {
  element: string;
  charge: number;
  isotope: number;
  xyz: Vec3;
  // Index into the original OCL drawing. Generated hydrogens have no 2D anchor.
  source: number | null;
}
export interface SpatialBond {
  from: number;
  to: number;
  order: number;
}
export interface SpatialModel {
  atoms: SpatialAtom[];
  bonds: SpatialBond[];
  formula: string;
  ambiguous: boolean;
}
export type PreviewResult = { model: SpatialModel } | { error: string };

export function separation(a: Vec3, b: Vec3) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

export function atomName(atom: SpatialAtom, index: number) {
  const { charge, isotope, element } = atom;
  const sign = charge < 0 ? '−' : '+';
  return (
    (isotope || '') +
    element +
    (charge ? (Math.abs(charge) === 1 ? '' : Math.abs(charge)) + sign : '') +
    ' · ' +
    (index + 1)
  );
}

// Relative display radii for the two illustration styles.
const styles: Record<string, [string, number]> = {
  C: ['#50627f', 0.368],
  H: ['#ecf3ff', 0.226],
  O: ['#ed3446', 0.35],
  N: ['#366def', 0.365],
  F: ['#60dca7', 0.33],
  Cl: ['#42d886', 0.42],
  Br: ['#a74932', 0.46],
  I: ['#9356da', 0.5],
  S: ['#f6bf26', 0.425],
  P: ['#ff8d35', 0.427],
  Si: ['#dbb698', 0.432],
  B: ['#eba5a9', 0.355],
};

export function elementStyle(symbol: string) {
  const [color, radius] = styles[symbol] ?? ['#bd94f1', 0.4];
  return { color, radius };
}
