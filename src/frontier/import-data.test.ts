import { describe, expect, it } from 'vitest';
import { exampleSources, parseSources, validateSources, maxFileBytes, maxTextBytes } from './import-data';
const json = (v: unknown) => parseSources(JSON.stringify(v), 'sample.json');
describe('frontier local evidence import', () => {
  it('keeps eight clearly marked sample records, both topics and valid standard IDs across export and import', () => {
    expect(exampleSources).toHaveLength(8);
    expect(exampleSources.every((s) => s.title.includes('示例') && s.reference.startsWith('DEMO-'))).toBe(
      true,
    );
    expect(validateSources(exampleSources)).toEqual(exampleSources);
    expect(json(exampleSources)).toEqual({ sources: exampleSources, errors: [] });
    expect(exampleSources.filter((s) => s.reading)).toHaveLength(4);
  });
  it('maps alternate headers, quoted CSV, CRLF and embedded newlines without damaging structure text', () => {
    const text =
      '\uFEFF类型,标题,来源编号,关键词,摘要,SMILES,指标,实测值,单位\r\n历史实验,"A, B",EXP-07,"聚酯;光学","第 1 行\r\n""第 2 行""",OCCO,收率,0,%';
    const r = parseSources(text, 'data.csv');
    expect(r.errors).toEqual([]);
    expect(r.sources[0]).toMatchObject({
      kind: 'experiment',
      title: 'A, B',
      reference: 'EXP-07',
      text: '第 1 行\n"第 2 行"',
      keywords: ['聚酯', '光学'],
      smiles: ['OCCO'],
      reading: { metric: 'yield', value: 0, unit: '%' },
    });
    expect(parseSources('专利号\t标题\nCN-DEMO\t光学材料', 'a.tsv').sources[0]).toMatchObject({
      kind: 'patent',
      reference: 'CN-DEMO',
    });
    expect(parseSources('title,id\nA,"bad\nB,2', 'a.csv').sources).toHaveLength(0);
  });
  it('retains valid rows with row-specific feedback and detects duplicate DOI across casing', () => {
    const r = json({
      data: [
        { title: 'Topic', doi: 'https://doi.org/10.5555/abc' },
        { title: 'Topic 2', DOI: '10.5555/ABC' },
        { title: 'other', doi: 'x' },
        { id: 'EXP1', purity: '95.2%' },
        { id: 'EXP2', reading: { metric: '用时', value: 1.5, unit: '小时' } },
      ],
    });
    expect(r.sources).toHaveLength(3);
    expect(r.errors).toHaveLength(2);
    expect(r.errors[0]).toMatch(/第 2 条.*重复/);
    expect(r.sources[0].reference).toBe('10.5555/abc');
    expect(r.sources[1].reading).toEqual({ metric: 'purity', unit: '%', value: 95.2 });
    expect(r.sources[2].reading).toEqual({ metric: 'duration', unit: 'min', value: 90 });
  });
  it('keeps stable IDs through renaming, reordered files, and unrelated edits', () => {
    const a = parseSources('正文材料', 'notes.txt').sources[0];
    const b = parseSources('正文材料', 'renamed.txt').sources[0];
    expect(a.title).toBe('notes.txt');
    expect(a.id).toBe(b.id);
    const row = { id: 'legacy123', type: 'experiment', title: '预览', value: 12, metric: '费用', unit: '元' };
    const initial = json([row, { title: 'other' }]).sources[0];
    const moved = json([{ title: 'changed' }, { ...row, title: 'changed' }]).sources[1];
    expect(initial.reference).toBe(row.id);
    expect(initial.id).toBe(moved.id);
    expect(json([moved]).sources).toEqual([moved]);
  });
  it('handles structured pasted records, RIS and extracted PDF text without reading measurements from unstructured claims', () => {
    const records = parseSources(
      '标题：实验一\n编号：E-1\n收率：88 %\nSMILES: CCO\n---\n另一份资料宣称收率为 99%。',
      '粘贴.txt',
    );
    expect(records.sources).toHaveLength(2);
    expect(records.sources[0].reading?.value).toBe(88);
    expect(records.sources[1].reading).toBeUndefined();
    const ris = parseSources(
      'TY  - JOUR\nTI  - Film\nDO  - 10.1111/test\nKW  - Optical\nKW  - Polymers\nER  -',
      'library.ris',
    );
    expect(ris.sources[0]).toMatchObject({
      title: 'Film',
      keywords: ['Optical', 'Polymers'],
      reference: '10.1111/test',
    });
    expect(parseSources('[1] Materials DOI 10.1000/demo.', 'article.pdf').sources[0]).toMatchObject({
      title: 'article.pdf',
      reference: '10.1000/demo',
    });
  });
  it('rejects invalid structures, credentials, unsupported units, missing readings and oversized values', () => {
    for (const row of [
      { metric: 'cost', value: -1, unit: 'CNY' },
      { reading: {} },
      { smiles: 'C((' },
      { smiles: 'CC.C' },
      { smiles: 'not-real' },
      { smiles: 'C>>O' },
      { metric: 'purity', value: 101, unit: '%' },
      { yield: 0 },
      { cost: '20 USD' },
      { yield: '95%', unit: 'min' },
      { yield: '0%', purity: '85%' },
      { text: 'api_key=fake-private' },
      { kind: 'unknown' },
    ]) {
      expect(json([{ title: '资料', ...row }]).sources, JSON.stringify(row)).toHaveLength(0);
    }
    expect(parseSources('x'.repeat(maxFileBytes + 1), 'a.txt').sources).toHaveLength(0);
    expect(parseSources('x'.repeat(maxTextBytes + 1), 'a.txt').sources).toHaveLength(0);
    expect(json(Array.from({ length: 501 }, (_, i) => ({ title: String(i) }))).sources).toHaveLength(0);
  });
  it('server validation rejects forged identifiers and extra fields rather than normalizing again', () => {
    const source = exampleSources[0];
    for (const value of [
      [{ ...source, id: 'forged' }],
      [{ ...source, reference: 'DIFFERENT' }],
      [{ ...source, id: '__proto__' }],
      [{ ...source, admin: true }],
      [{ ...source, smiles: ['bad input'] }],
      [source, source],
      [{ ...source, reading: { metric: 'yield', value: 0, unit: '% ', source: 'unsafe' } }],
    ])
      expect(() => validateSources(value)).toThrow();
    expect(validateSources([source])[0]).not.toBe(source);
  });
});
