import { describe, expect, it } from 'vitest';
import { exampleSources } from '../frontier/import-data';
import { latestById, locateQuote, sourceProblem, grantProblem } from './panels-data';
import type { Proposal } from './types';

describe('seminar grant and evidence inspector', () => {
  it('separates explicit continuous grants from invalid zero-round requests', () => {
    const base = { goal: '比较材料', period: '30', limit: '48', team: 2, links: 0 };
    expect(grantProblem(base)).toBe('');
    expect(grantProblem({ ...base, limit: null, period: '1440', links: 4, team: 5 })).toBe('');
    for (const patch of [
      { period: '0' },
      { period: '1441' },
      { period: '1.2' },
      { period: '1e2' },
      { limit: '101' },
      { limit: '0' },
      { limit: 'continuous' },
      { team: 1 },
      { team: 6 },
      { links: 5 },
      { goal: ' ' },
      { goal: 'token: private-value' },
    ])
      expect(grantProblem({ ...base, ...patch })).toBeTruthy();
  });
  it('requires selected evidence text and an eligible material parent', () => {
    expect(sourceProblem(exampleSources)).toBe('');
    expect(sourceProblem(exampleSources.filter((s) => s.kind === 'experiment'))).toBeTruthy();
    expect(sourceProblem(exampleSources.map((s) => ({ ...s, smiles: [] })))).toBeTruthy();
    expect(sourceProblem(Array.from({ length: 101 }, () => exampleSources[0]))).toBeTruthy();
    expect(sourceProblem([{ ...exampleSources[0], text: '字'.repeat(1024 * 1024 + 1) }])).toBeTruthy();
  });
  it('indexes verbatim text by source UTF-16 offset, discloses repeated matches and refuses unknown passages', () => {
    const p = { id: 'P2-14', sourceId: 'abc', offset: 14, text: '⚗️聚合物记录，聚合物记录。' };
    const quote = '聚合物记录';
    expect(locateQuote([p], { passageId: p.id, quote })).toMatchObject({
      start: 2,
      end: 7,
      from: 17,
      to: 21,
      repeated: true,
    });
    expect(locateQuote([p], { passageId: 'P2-0', quote })).toBeUndefined();
    expect(locateQuote([p], { passageId: p.id, quote: '聚合物 记录' })).toBeUndefined();
    expect(locateQuote([p], { passageId: p.id, quote: '' })).toBeUndefined();
  });
  it('shows a single latest version per proposal without changing originals', () => {
    const v = { id: 'P1', title: '初稿' } as Proposal;
    const latest = { ...v, title: '修订' };
    expect(latestById([v, latest])).toEqual([latest]);
    expect(v.title).toBe('初稿');
  });
});
