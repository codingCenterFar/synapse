import fs from 'node:fs/promises';
import { constants } from 'node:fs';

// Only the manual refresh command contacts the catalog provider. The runtime never
// interprets the supplied topic as a path, a URL, a search expression or code.
const file = new URL('./catalog/papers.json', import.meta.url);
export const topics = Object.freeze([
  'esterification',
  'ester hydrolysis',
  'amide bond formation',
  'amide hydrolysis',
  'ether synthesis',
  'alcohol oxidation',
  'carbonyl reduction',
  'reductive amination',
  'cross coupling',
  'alkylation',
  'deprotection',
  'ester reduction',
  'transesterification',
  'hydrogenation',
  'Suzuki coupling',
  'acetylation',
  'ether cleavage',
  'aldehyde oxidation',
]);

const known = new Map(topics.map((topic) => [topic.toLowerCase(), topic]));
const doiPattern = /^10\.\d{4,9}\/[a-z0-9._;()/:-]{1,180}$/i;
const plain = (value, max) =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.length <= max &&
  value.trim() === value &&
  !/[\p{Cc}\p{Cf}<>]|https?:\/\/|www\./iu.test(value);
const words = (text) =>
  ' ' +
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim() +
  ' ';
const fields = (obj, keys) =>
  obj &&
  typeof obj === 'object' &&
  !Array.isArray(obj) &&
  Object.keys(obj).length === keys.length &&
  keys.every((key) => Object.hasOwn(obj, key));

function timestamp(s) {
  const n = typeof s === 'string' ? Date.parse(s) : NaN;
  return Number.isFinite(n) && new Date(n).toISOString() === s && n <= Date.now() + 86_400_000;
}

export function validPaper(p, topic) {
  return (
    fields(p, ['title', 'doi', 'year', 'journal', 'url', 'provider']) &&
    plain(p.title, 320) &&
    words(p.title).includes(words(topic)) &&
    plain(p.journal, 200) &&
    plain(p.provider, 64) &&
    typeof p.year === 'string' &&
    /^\d{4}$/.test(p.year) &&
    Number(p.year) >= 1600 &&
    Number(p.year) <= new Date().getUTCFullYear() + 1 &&
    plain(p.doi, 200) &&
    doiPattern.test(p.doi) &&
    p.doi.split('/').every((s) => s && s !== '.' && s !== '..') &&
    p.url === 'https://doi.org/' + p.doi
  );
}

/** Validate the entire replacement as one unit. Never mix snapshots. */
export function validateCatalog(data) {
  if (
    !fields(data, ['version', 'collectedAt', 'provider', 'source', 'license', 'entries']) ||
    data.version !== 1 ||
    !timestamp(data.collectedAt) ||
    !plain(data.provider, 64) ||
    !plain(data.source, 160) ||
    !plain(data.license, 100) ||
    !Array.isArray(data.entries) ||
    !data.entries.length ||
    data.entries.length > topics.length
  ) {
    throw new Error('论文题录格式无效。');
  }
  const index = new Map();
  for (const item of data.entries) {
    if (
      !fields(item, ['topic', 'retrievedAt', 'papers']) ||
      !topics.includes(item.topic) ||
      index.has(item.topic) ||
      !timestamp(item.retrievedAt) ||
      item.retrievedAt > data.collectedAt ||
      !Array.isArray(item.papers) ||
      item.papers.length > 12
    ) {
      throw new Error('论文主题或采集时间无效。');
    }
    const ids = new Set();
    for (const p of item.papers) {
      if (!validPaper(p, item.topic) || p.provider !== data.provider || ids.has(p.doi.toLowerCase())) {
        throw new Error('题录与主题、来源或 DOI 不符。');
      }
      ids.add(p.doi.toLowerCase());
    }
    index.set(item.topic, item.papers);
  }
  return index;
}

// One small file per installation. Concurrent lookups share the same bounded
// read. A new lookup notices an atomically replaced file without a restart.
let reading;
let cached;
async function readCatalog() {
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NONBLOCK);
  let bytes;
  try {
    const info = await handle.stat();
    if (!info.isFile() || !info.size || info.size > 128 * 1024) throw new Error('论文题录文件无效。');
    bytes = await handle.readFile({ signal: AbortSignal.timeout(2500) });
    if (bytes.length !== info.size) throw new Error('论文题录文件已变更。');
  } finally {
    await handle.close();
  }
  if (!cached || !bytes.equals(cached.bytes)) {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    cached = { bytes, index: validateCatalog(JSON.parse(text)) };
  }
  return cached.index;
}

// Stable ties preserve the editorial order. Only exact words and their
// singular/plural forms count. No raw terms are stored or sent elsewhere.
function shortlist(papers, terms) {
  const stem = word => word.toLowerCase().replace(/s$/, '');
  const hints = new Set();
  if (Array.isArray(terms)) {
    for (const term of terms.slice(0, 16)) {
      if (typeof term === 'string' && /^[a-z]{3,32}$/i.test(term)) hints.add(stem(term));
    }
  }
  if (papers.length < 2 || !hints.size) return papers.slice(0, 2);
  return papers.map(paper => {
    const tokens = new Set(words(paper.title).split(' ').map(stem));
    const score = [...hints].filter(term => tokens.has(term)).length;
    return {paper, score};
  }).sort((a,b) => b.score-a.score).slice(0,2).map(({paper})=>paper);
}

export async function papersFor(topic, signal, terms) {
  signal?.throwIfAborted();
  const key =
    typeof topic === 'string' && /^[a-z ]{1,64}$/i.test(topic)
      ? known.get(topic.trim().toLowerCase())
      : undefined;
  if (!key) return { status: 'empty', papers: [] };
  const lookup = (reading ??= readCatalog().finally(() => {
    reading = undefined;
  }));
  const deadline = AbortSignal.timeout(3500);
  const done = signal ? AbortSignal.any([deadline, signal]) : deadline;
  let stop;
  try {
    const index = await Promise.race([
      lookup,
      new Promise((_, reject) => {
        stop = () => reject(done.reason);
        done.addEventListener('abort', stop, { once: true });
      }),
    ]);
    signal?.throwIfAborted();
    const papers = shortlist(index.get(key) ?? [],terms);
    return { status: papers.length ? 'ok' : 'empty', papers: structuredClone(papers) };
  } catch {
    signal?.throwIfAborted();
    return { status: 'offline', papers: [] };
  } finally {
    if (stop) done.removeEventListener('abort', stop);
  }
}
