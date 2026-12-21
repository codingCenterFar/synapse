import { mine, extend } from './mine';
import type { Source, Marks, Expansion } from './types';

// Replay only graph choices reproducible from current evidence. A computation
// never becomes a publication or an experimental source in a later round.
export function processCorpus(sources: Source[], marks: Marks, expansions: Expansion[] = []) {
  if (!Array.isArray(expansions) || expansions.length > 20) throw Error('当前资料集最多保留 20 次结构衍生。');
  const report = mine(sources, marks);
  const known = [
    ...sources.flatMap((s) => s.smiles),
    ...report.findings.flatMap((f) => f.designs.map((d) => d.smiles)),
  ];
  for (const step of expansions) {
    const f = report.findings.find((x) => x.id === step.finding);
    const d = f?.designs.find((x) => x.id === step.parent);
    if (!f || !d || marks[d.id] === 'exclude' || (d.generation ?? 1) >= 3) continue;
    const next = extend(f, d, known).slice(0, 4);
    for (const child of next) {
      known.push(child.smiles);
      f.designs.push({ ...child, generation: (d.generation ?? 1) + 1, derivedFrom: d.id });
    }
  }
  return report;
}
