import { validateSources } from './import-data';
import { processCorpus } from './process';
import type { FrontierSeed } from './types';
const names = { paper: '文献', patent: '专利', experiment: '实验记录' };
function check(ok: unknown): asserts ok {
  if (!ok) throw Error('请重新核对资料和设计选择。');
}
export function verifyFrontier(seed: FrontierSeed) {
  check(
    seed &&
      typeof seed === 'object' &&
      Object.keys(seed).every((key) =>
        ['sources', 'marks', 'findingId', 'designIds', 'expansions'].includes(key),
      ),
  );
  const sources = validateSources(seed.sources);
  check(sources.length && sources.length <= 500);
  const known = new Set(sources.map((x) => x.id));
  check(
    seed.marks &&
      typeof seed.marks === 'object' &&
      !Array.isArray(seed.marks) &&
      Object.entries(seed.marks).every(([k, v]) => known.has(k) && (v === 'pin' || v === 'exclude')),
  );
  const selection = seed.designIds;
  check(
    Array.isArray(selection) &&
      selection.length > 0 &&
      selection.length <= 6 &&
      new Set(selection).size === selection.length &&
      selection.every((x) => typeof x === 'string'),
  );
  const finding = processCorpus(sources, seed.marks, seed.expansions).findings.find(
    (f) => f.id === seed.findingId,
  );
  check(finding);
  const designs = selection.map((id) => {
    const d = finding.designs.find((d) => d.id === id);
    check(d);
    return d;
  });
  const ids = [...new Set([...designs.flatMap((d) => d.sourceIds), ...finding.sourceIds])];
  const refs = ids
    .map((id) => sources.find((s) => s.id === id && seed.marks[id] !== 'exclude'))
    .filter(Boolean);
  // At least one provenance reference per selected design. Keep a bounded
  // summary on the station. Imported texts and raw observations stay out of
  // the model prompts and never become watch results.
  const included = new Set(designs.map((d) => d.sourceIds.find((id) => refs.some((s) => s?.id === id))));
  check(!included.has(undefined));
  const use = refs.sort((a, b) => Number(included.has(b!.id)) - Number(included.has(a!.id))).slice(0, 6);
  const papers = use.map((s, i) => ({
    id: 'P' + (i + 1),
    title: s!.title.slice(0, 170),
    doi: '',
    reference: s!.reference || s!.id,
    year: names[s!.kind],
    journal: '导入资料',
    topic: names[s!.kind],
  }));
  const targets = designs.map((d) => ({
    id: d.id,
    name: d.name,
    smiles: d.smiles,
    topic: '导入资料',
    refs: papers.filter((_, i) => d.sourceIds.includes(use[i]!.id)).map((x) => x.id),
    change: d.change,
    basis: d.basis,
    parent: d.parent,
  }));
  return {
    title: finding.title,
    findingId: finding.id,
    hypothesis: finding.hypothesis,
    papers,
    targets,
    source: '自主发现 · 导入资料节选',
  };
}
