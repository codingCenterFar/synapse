// Build-machine command only. Never import this module from a running service.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';
import { topics, validPaper, validateCatalog } from './scholar.mjs';

const folder = new URL('./catalog/', import.meta.url);
const destination = new URL('papers.json', folder);
const api = 'https://api.openalex.org/works';
const source = 'OpenAlex Works · Chemistry (16) · journal articles and reviews since 2000';

// Fixed query vocabulary. No command arguments, environment values, user
// prompts, molecular identifiers or saved studies enter the HTTP request.
function query(topic) {
  if (!topics.includes(topic)) throw new Error('未知主题。');
  const url = new URL(api);
  url.searchParams.set(
    'filter',
    [
      'title.search:"' + topic + '"',
      'has_doi:true',
      'is_retracted:false',
      'type:review|article',
      'primary_topic.field.id:16',
      'primary_location.source.type:journal',
      'from_publication_date:2000-01-01',
    ].join(','),
  );
  url.searchParams.set(
    'select',
    'title,doi,publication_year,primary_location,type,is_retracted,cited_by_count',
  );
  url.searchParams.set('per_page', '80');
  return url;
}

async function request(url, extract) {
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await wait(1000 * attempt);
    try {
      const res = await fetch(url, {
        redirect: 'error',
        credentials: 'omit',
        signal: AbortSignal.timeout(15_000),
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) {
        await res.body?.cancel();
        if (res.status >= 400 && res.status < 500) break;
        continue;
      }
      if (!res.headers.get('content-type')?.includes('application/json')) break;
      const data = await res.json();
      const rows = extract(data);
      if (Array.isArray(rows) && rows.length <= 80) return rows;
    } catch {
      // Retry temporary network failures. Never overwrite an existing catalog
      // with an error page or an incomplete batch.
    }
  }
  throw new Error(url.hostname + ' 未能返回题录，保留原目录。');
}

function clean(value) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/<\/?(?:sub|sup|i|b|em|strong)>/gi, '')
    .replace(/&amp;/g, '&')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

function rank(item) {
  // Prefer broad reviews, then well-cited works and readable, concise titles.
  return (
    (item.type === 'review' ? 6 : 0) +
    Math.log10(1 + item.cited_by_count) -
    item.title.length / 70 +
    (item.publication_year - 2000) / 35
  );
}

// A title may match a reaction label only in a biomedical or analytical
// context. Omit these records, along with titles containing measurements.
const offTopic =
  /\b(?:proteins?|enzym\w*|peptides?|lipids?|proteom\w*|histones?|lysine|fungal|bacter\w*|viral|cancers?|tumou?rs?|immun\w*|genom\w*|genes?|DNA|RNA|virus|cells?|biolog\w*|pathog\w*|antibod\w*|biomed\w*|toxins?|diseases?|clinical|biomarkers?|Saccharomyces|yeast|mammalian|ribosom\w*|mitochondri\w*|chromatin)\b/i;
const unsuitable =
  /[\p{N}°%]|retraction|withdrawn|correction|erratum|corrigendum|addendum|editorial|protocol|abstracts?\b|supporting information/iu;

export function selectPapers(topic, works, used = new Set(), limit = 2) {
  const papers = [];
  if (!topics.includes(topic)) return papers;
  for (const work of [...works].sort((a, b) => rank(b) - rank(a))) {
    const journal = work.primary_location?.source;
    if (
      journal?.type !== 'journal' ||
      !['review', 'article'].includes(work.type) ||
      work.is_retracted !== false
    )
      continue;
    const title = clean(work.title);
    if (
      !/^https:\/\/doi\.org\//i.test(work.doi) ||
      !title ||
      title.length > 170 ||
      offTopic.test(title) ||
      unsuitable.test(title)
    )
      continue;
    if (topic === 'acetylation' && !/cataly|organic|cellulose|alcohol|synthes|acetic|wood/i.test(title))
      continue;
    const doi = work.doi.slice('https://doi.org/'.length).toLowerCase();
    const paper = {
      title,
      doi,
      year: String(work.publication_year),
      journal: clean(journal.display_name),
      url: 'https://doi.org/' + doi,
      provider: 'OpenAlex',
    };
    if (used.has(doi) || !validPaper(paper, topic)) continue;
    papers.push(paper);
    used.add(doi);
    if (papers.length === limit) break;
  }
  return papers;
}

const normalized = (title) =>
  clean(title)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
// Send only identifiers returned by the current OpenAlex request. Never send
// terms from a study or any part of a locally supplied catalog to Crossref.
async function verify(works) {
  const accepted = new Set();
  for (let i = 0; i < works.length; i += 20) {
    const batch = works.slice(i, i + 20);
    const url = new URL('https://api.crossref.org/works');
    url.searchParams.set('filter', batch.map((p) => 'doi:' + p.doi).join(','));
    url.searchParams.set('select', 'DOI,title');
    url.searchParams.set('rows', String(batch.length));
    const records = await request(url, (data) => data?.message?.items);
    for (const p of batch) {
      if (
        records.some(
          (r) => r.DOI?.toLowerCase() === p.doi && normalized(r.title?.[0]) === normalized(p.title),
        )
      )
        accepted.add(p.doi);
    }
    await wait(170);
  }
  return accepted;
}

async function refresh() {
  const prior = await readFile(destination, 'utf8').catch((err) => {
    if (err.code !== 'ENOENT') throw err;
    return '';
  });
  const previous = prior ? validateCatalog(JSON.parse(prior)) : new Map();
  const entries = [];
  const used = new Set([...previous.values()].flatMap((group) => group.slice(0, 2).map((p) => p.doi)));
  for (const topic of topics) {
    const works = await request(query(topic), (data) => data?.results);
    const candidates = selectPapers(topic, works, new Set(), 80);
    const originals = (previous.get(topic) ?? []).slice(0, 2);
    const pinned = originals.map((old) => candidates.find((p) => p.doi === old.doi && p.title === old.title));
    if (pinned.some((p) => !p)) throw new Error('原有题录需复核，保留原目录。' + topic);
    const papers = [...pinned];
    for (const p of candidates) {
      if (used.has(p.doi)) continue;
      used.add(p.doi);
      papers.push(p);
      if (papers.length >= 14) break;
    }
    entries.push({ topic, retrievedAt: new Date().toISOString(), papers });
    console.log(topic, papers.length);
    await wait(130);
  }
  const accepted = await verify(entries.flatMap((e) => e.papers));
  for (const item of entries) {
    const pinned = (previous.get(item.topic) ?? []).slice(0, 2);
    if (pinned.some((p) => !accepted.has(p.doi)))
      throw new Error('原有题录未通过 Crossref 复核，保留原目录。');
    item.papers = [...pinned, ...item.papers.slice(pinned.length).filter((p) => accepted.has(p.doi))].slice(
      0,
      11,
    );
  }
  const kept = entries.flatMap((item) => item.papers);
  if (kept.length < 150 || new Set(kept.map((p) => p.doi)).size !== kept.length)
    throw new Error('通过验证的独立题录不足，保留原目录。');
  const catalog = {
    version: 1,
    collectedAt: new Date().toISOString(),
    provider: 'OpenAlex',
    source,
    license: 'CC0',
    entries,
  };
  validateCatalog(catalog);
  const bytes = JSON.stringify(catalog, null, 2) + '\n';
  if (Buffer.byteLength(bytes) > 128 * 1024) throw new Error('快照超出容量，保留原目录。');
  await mkdir(folder, { recursive: true });
  const pending = new URL('papers-' + process.pid + '.tmp', folder);
  await writeFile(pending, bytes, { flag: 'wx' });
  await rename(pending, destination);
  console.log(catalog.collectedAt, used.size, 'candidates', accepted.size, 'verified', kept.length, 'papers');
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await refresh();
}
