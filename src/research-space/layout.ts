import type { SpaceLevel } from '../assistant/bridge';
export interface Specimen {
  id: string;
  title: string;
  caption: string;
  index: number;
  smiles?: string;
  code?: string;
  platform?: number;
  // Stable across depth changes even if the UI selector changes.
  identity: string;
}
export type Wire = { source: string; target: string };
export interface Exhibit {
  key: string;
  level: SpaceLevel;
  items: Specimen[];
  wires: Wire[];
  selected: string;
  split: boolean;
  focus: boolean;
  dark: boolean;
  atom?: number;
  part?: string;
  envelope?: boolean;
}
export interface Placement {
  x: number;
  z: number;
  scale: number;
}
export function placement(exhibit: Exhibit, aspect: number) {
  const { items, wires, level } = exhibit;
  const places = new Map<string, Placement>();
  const n = items.length,
    portrait = aspect < 1.14;
  const rank = new Map(items.map((i) => [i.id, 0]));
  const degree = new Map(items.map((i) => [i.id, 0]));
  const outgoing = new Map(items.map((i) => [i.id, [] as string[]]));
  for (const edge of wires) {
    if (!degree.has(edge.source) || !degree.has(edge.target)) continue;
    degree.set(edge.target, degree.get(edge.target)! + 1);
    outgoing.get(edge.source)!.push(edge.target);
  }
  const queue = items.filter((i) => !degree.get(i.id)).map((i) => i.id);
  for (let j = 0; j < queue.length; j++) {
    const id = queue[j];
    for (const to of outgoing.get(id)!) {
      rank.set(to, Math.max(rank.get(id)! + 1, rank.get(to)!));
      degree.set(to, degree.get(to)! - 1);
      if (!degree.get(to)) queue.push(to);
    }
  }
  const columns = Math.max(0, ...rank.values()) + 1;
  const graph = wires.length > 0 && queue.length === n && columns > 1 && columns <= (portrait ? 3 : 6);
  if (graph) {
    const counts = Array(columns).fill(0),
      cursor = Array(columns).fill(0);
    rank.forEach((i) => counts[i]++);
    for (const item of items) {
      const c = rank.get(item.id)!;
      const across =
        (c - (columns - 1) / 2) *
        (portrait ? 5 : Math.max(4.8, Math.min(8.6, (aspect * 3.4) / Math.max(1, (columns - 1) / 3))));
      const down = (cursor[c]++ - (counts[c] - 1) / 2) * 5.95;
      places.set(item.id, { x: portrait ? down : across, z: portrait ? across : down, scale: 1 });
    }
  } else {
    const featured = level === 'overview' && n <= 5 && !portrait;
    const cols = featured
      ? n
      : portrait
        ? Math.min(n, 2)
        : Math.min(n, n === 9 || n === 6 ? 3 : n <= 5 && aspect > 1.45 ? 5 : aspect > 1.55 ? 4 : 3);
    const rows = Math.ceil(n / Math.max(1, cols));
    for (const [i, item] of items.entries()) {
      const row = Math.floor(i / cols),
        span = Math.min(cols, n - row * cols);
      const col = ((i % cols) - (span - 1) / 2) * (wires.length && row % 2 ? -1 : 1);
      const hero = featured && item.id === exhibit.selected && n > 1;
      const dx = featured
        ? 5.45
        : portrait
          ? 5.3
          : Math.min(7.6, 4.15 + Math.max(0, aspect - 1.3) * (rows > 1 ? 2.2 : 1.45));
      places.set(item.id, {
        x: col * dx,
        z: featured ? (Math.abs(col) === 1 ? -1.22 : 0.4) : (row - (rows - 1) / 2) * 6.1,
        scale: hero ? 1.26 : 1,
      });
    }
  }
  return places;
}
