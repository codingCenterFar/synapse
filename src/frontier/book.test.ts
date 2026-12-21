import { describe, expect, it } from 'vitest';
import { exampleSources as rows } from './import-data';
import { processCorpus } from './process';
import { arrange, empty, locate, snapshot, packageSelection } from './book';
import { nextBranch } from './expedition';
import { verifyFrontier } from './verify';

describe('discovery journal', () => {
  it('rebuilds an independently reproducible design lineage and keeps suggestions tied to their metrics', () => {
    const first = processCorpus(rows, {});
    const f = first.findings.find((x) => x.title === '聚酯薄膜')!;
    expect(f.suggestion).toEqual({ metric: 'yield', operator: 'gte', value: 83.5 });
    expect(first.findings.find((x) => x.title === '光学聚合物')?.suggestion?.metric).toBe('purity');
    const chain = [{ finding: f.id, parent: f.designs[0].id }];
    const next = processCorpus(rows, {}, chain);
    const family = next.findings.find((x) => x.id === f.id)!;
    const child = family.designs.find((x) => x.generation === 2)!;
    expect(child.derivedFrom).toBe(f.designs[0].id);
    const selection = packageSelection(rows, {}, chain, family, child);
    expect(verifyFrontier(selection.seed).targets.map((x) => x.smiles)).toEqual([child.smiles]);
    expect(() => verifyFrontier({ ...selection.seed, expansions: [] })).toThrow();
    expect(() => processCorpus(rows, {}, Array(21).fill(chain[0]))).toThrow();
  });
  it('recovery adds new nodes without modifying a historical view', () => {
    const group = rows.slice(0, 4);
    const before = snapshot({ ...empty(), sources: group }, 'A', {}, processCorpus(group, {}), []);
    const archive = structuredClone(before);
    const after = snapshot({ ...before, sources: rows }, 'B', {}, processCorpus(rows, {}), []);
    expect(before).toEqual(archive);
    expect(after.frames[1].count).toBe(8);
    expect(after.frames[0].count).toBe(4);
    expect(after.frames[1].fresh).toContain(rows[6].id);
    expect(after.frames[1].fresh).not.toContain(rows[0].id);
    let book = after;
    for (let i = 0; i < 62; i++) book = snapshot(book, String(i), {}, after.frames[1], []);
    expect(book.frames).toHaveLength(60);
    expect(book.frames.at(-1)?.reason).toBe('61');
  });
  it('automatic review respects pins, exclusions, attempted structures and no-route results', () => {
    const result = processCorpus(rows, {}),
      f = result.findings[0];
    const [first, second, third] = f.designs;
    const flags = { [first.id]: 'exclude', [second.id]: 'pin' } as const;
    const clean = arrange(result, flags)[0];
    expect(clean.designs[0].id).toBe(second.id);
    expect(locate([clean], { kind: 'design', id: first.id }).design).toBeUndefined();
    expect(nextBranch(clean, flags, [], new Set(), 1)).toBe(second);
    expect(nextBranch(clean, flags, [], new Set([second.id]), 1)).not.toBe(second);
    const negative = { id: second.id, smiles: second.smiles, model: 'fixture', routes: 1, solved: 0, at: 1 };
    expect(nextBranch(clean, flags, [negative], new Set(), 1)).not.toBe(second);
    expect(nextBranch(clean, flags, [], new Set([third.id]), 2)).toBeUndefined();
  });
});
