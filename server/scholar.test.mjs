import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { Socket } from 'node:net';
import test from 'node:test';
import { papersFor, topics, validateCatalog } from './scholar.mjs';

const file = new URL('./catalog/papers.json', import.meta.url);
const catalog = JSON.parse(await fs.readFile(file, 'utf8'));
const empty = { status: 'empty', papers: [] };

test('the runtime uses only the packaged file and shares reads across parallel calls', async (t) => {
  const deny = () => {
    throw new Error('Unexpected network activity');
  };
  const http = t.mock.method(globalThis, 'fetch', deny);
  const socket = t.mock.method(Socket.prototype, 'connect', deny);
  const opened = t.mock.method(fs, 'open');
  const results = await Promise.all(topics.map((topic) => papersFor(topic)));
  assert.equal(opened.mock.callCount(), 1);
  assert.equal(http.mock.callCount(), 0);
  assert.equal(socket.mock.callCount(), 0);
  const index = validateCatalog(catalog);
  for (const [i, { status, papers }] of results.entries()) {
    assert.deepEqual(papers, (index.get(topics[i]) ?? []).slice(0, 2));
    assert.equal(status, papers.length ? 'ok' : 'empty');
    assert.ok(papers.length <= 2);
    for (const p of papers) {
      assert.equal(p.url, 'https://doi.org/' + p.doi);
      assert.equal(p.provider, catalog.provider);
    }
  }
});

test('local title matches reorder only the requested topic, without changing default recommendations', async (t) => {
  const sample = catalog.entries.find((e) => e.papers.length);
  const titles = ['Overview', 'Survey', 'Aliphatic alcohols', 'Aromatic aldehydes', 'Ketones and esters'];
  const papers = titles.map((title, i) => {
    const doi = '10.1234/example' + i;
    return { ...sample.papers[0], title: sample.topic + ' · ' + title, doi, url: 'https://doi.org/' + doi };
  });
  const bytes = Buffer.from(JSON.stringify({ ...catalog, entries: [{ ...sample, papers }] }));
  t.mock.method(fs, 'open', async () => ({
    stat: async () => ({ isFile: () => true, size: bytes.length }),
    readFile: async () => bytes,
    close: async () => {},
  }));
  const http = t.mock.method(globalThis, 'fetch', () => {
    throw new Error('offline');
  });
  const read = async (terms) => (await papersFor(sample.topic, undefined, terms)).papers;
  assert.deepEqual(await read(['alcohol']), [papers[2], papers[0]]);
  assert.deepEqual(await read(['aldehyde', 'AROMATIC', 'aliphatic', 'aliphatic']), [papers[3], papers[2]]);
  assert.deepEqual(await read(['ketones', 'esters']), [papers[4], papers[0]]);
  assert.deepEqual(
    await read(['aroma', 'unknown', 'aromatic+aldehydes', '../', 'CCO', {}]),
    papers.slice(0, 2),
  );
  assert.deepEqual(await read(undefined), papers.slice(0, 2));
  assert.equal(http.mock.callCount(), 0);
});

test('a topic accepts up to twelve validated papers, independent of the two-result UI limit', () => {
  const sample = catalog.entries.find((e) => e.papers.length);
  const papers = Array.from({ length: 13 }, (_, i) => {
    const doi = '10.1234/example' + i;
    return { ...sample.papers[0], doi, url: 'https://doi.org/' + doi };
  });
  const validate = (n) =>
    validateCatalog({ ...catalog, entries: [{ ...sample, papers: papers.slice(0, n) }] });
  assert.equal(validate(12).get(sample.topic).length, 12);
  assert.throws(() => validate(13));
});

test('queries must be complete authorized topic labels, with no arbitrary text or paths', async (t) => {
  const opened = t.mock.method(fs, 'open');
  for (const input of [
    undefined,
    null,
    [],
    {},
    ' ',
    'organic reaction conditions',
    'CCO',
    'esterification\n',
    'esterification OR alkylation',
    'ester hydrolysis; CCO',
    'ester hydrolysis \u0000',
    '../papers.json',
    'https://example.org',
    'constructor',
    '__proto__',
    {
      toString() {
        throw new Error('untrusted');
      },
    },
  ])
    assert.deepEqual(await papersFor(input), empty);
  assert.equal(opened.mock.callCount(), 0);
});

test('a local replacement is picked up immediately, can omit topics, and cannot be mutated by callers', async (t) => {
  const sample = catalog.entries.find((item) => item.papers.length);
  const replacement = {
    ...catalog,
    provider: '内网题录',
    source: '机构馆藏',
    license: '内部使用',
    entries: [{ ...sample, papers: [{ ...sample.papers[0], provider: '内网题录' }] }],
  };
  const bytes = Buffer.from(JSON.stringify(replacement));
  t.mock.method(fs, 'open', async () => ({
    stat: async () => ({ isFile: () => true, size: bytes.length }),
    readFile: async () => bytes,
    close: async () => {},
  }));
  const a = await papersFor(sample.topic);
  assert.equal(a.status, 'ok');
  a.papers[0].provider = 'mutated';
  const b = await papersFor(sample.topic.toUpperCase());
  assert.equal(b.papers[0].provider, '内网题录');
  assert.deepEqual(await papersFor(topics.find((topic) => topic !== sample.topic)), empty);
});

test('missing or malformed local files are unavailable, never stale or silently empty', async (t) => {
  const topic = catalog.entries.find((item) => item.papers.length).topic;
  assert.equal((await papersFor(topic)).status, 'ok');
  const opened = t.mock.method(fs, 'open', async () => {
    throw new Error('missing');
  });
  assert.deepEqual(await papersFor(topic), { status: 'offline', papers: [] });
  opened.mock.mockImplementation(async () => ({
    stat: async () => ({ isFile: () => true, size: 2 }),
    readFile: async () => Buffer.from('{}'),
    close: async () => {},
  }));
  assert.deepEqual(await papersFor(topic), { status: 'offline', papers: [] });
});

test('a cancelled subscriber does not abort a shared lookup for another subscriber', async () => {
  const c = new AbortController();
  const cancelled = papersFor(topics[0], c.signal);
  const other = papersFor(topics[0]);
  c.abort();
  await assert.rejects(cancelled, { name: 'AbortError' });
  await assert.rejects(papersFor(topics[0], c.signal), { name: 'AbortError' });
  assert.notEqual((await other).status, 'offline');
});

test('catalog validation rejects malformed provenance, topic mismatch, duplicate DOI and hostile links', () => {
  const entry = catalog.entries.find((item) => item.papers.length);
  const paper = entry.papers[0];
  const withPapers = (papers) => ({ ...catalog, entries: [{ ...entry, papers }] });
  assert.throws(() => validateCatalog({ ...catalog, version: 2 }));
  assert.throws(() => validateCatalog({ ...catalog, collectedAt: 'not a timestamp' }));
  assert.throws(() => validateCatalog({ ...catalog, entries: [entry, entry] }));
  assert.throws(() => validateCatalog({ ...catalog, entries: [{ ...entry, topic: 'private input' }] }));
  assert.throws(() => validateCatalog(withPapers([paper, paper])));
  assert.throws(() =>
    validateCatalog(
      withPapers([
        paper,
        { ...paper, doi: paper.doi.toUpperCase(), url: 'https://doi.org/' + paper.doi.toUpperCase() },
      ]),
    ),
  );
  for (const patch of [
    { title: 'Unrelated title' },
    { title: 'prefix' + entry.topic },
    { title: entry.topic + '<script>' },
    { year: 'NaN' },
    { provider: 'unknown' },
    { journal: '' },
    { abstract: 'unexpected field' },
    { url: 'https://doi.org.example.org/' + paper.doi },
    { url: 'http://doi.org/' + paper.doi },
    { url: 'https://doi.org/10.1234/unrelated' },
    { url: 'javascript:alert(1)' },
  ])
    assert.throws(() => validateCatalog(withPapers([{ ...paper, ...patch }])));
  for (const doi of [
    '10.1234/../x',
    '10.1234/x/./y',
    '10.1234//x',
    '10.1234/x?y',
    '10.1234/a%2fb',
    '10.1234/x#fragment',
  ]) {
    assert.throws(() => validateCatalog(withPapers([{ ...paper, doi, url: 'https://doi.org/' + doi }])));
  }
});

test('importing the build tool has no side effects and only matching journal metadata survives selection', async (t) => {
  const deny = () => {
    throw new Error('Unexpected network activity');
  };
  const http = t.mock.method(globalThis, 'fetch', deny);
  const { selectPapers } = await import('./refresh-papers.mjs');
  const work = {
    title: 'Esterification',
    doi: 'https://doi.org/10.1234/paper',
    type: 'review',
    is_retracted: false,
    publication_year: 2024,
    cited_by_count: 30,
    primary_location: { source: { display_name: 'Journal of examples', type: 'journal' } },
  };
  const rows = [
    work,
    { ...work, doi: work.doi.toUpperCase() },
    { ...work, title: 'Transesterification', doi: work.doi + 'b' },
    { ...work, is_retracted: true, doi: work.doi + 'c' },
    { ...work, doi: 'https://example.org/10.1234/other' },
    { ...work, title: 'More on esterification', doi: work.doi + 'd' },
    { ...work, title: 'Research on esterification', doi: work.doi + 'e' },
  ];
  const papers = selectPapers('esterification', rows);
  assert.equal(papers.length, 2);
  assert.deepEqual(new Set(papers.map((p) => p.doi)), new Set(['10.1234/paper', '10.1234/paperd']));
  assert.deepEqual(selectPapers('organic reaction conditions', rows), []);
  assert.equal(http.mock.callCount(), 0);
});
