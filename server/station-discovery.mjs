// Three separate kinds of evidence. Papers establish a topic, the pinned
// training row establishes a product identity, and a fresh model query
// assesses candidate routes. None supplies an experimental outcome.
import { constants } from 'node:fs';
import { open, lstat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { topics, validateCatalog } from './scholar.mjs';

const trainHash = 'd8a98abfa71b1523b2f37f88f1aba261aa1d4f5b289870ed7160b653f0172e89';
const training = '0ce23d2a932bebd3a0310601284c3fe8696cf06b';
const papersPath = new URL('./catalog/papers.json', import.meta.url);
const indexPath = new URL('./catalog/targets.json', import.meta.url);
const rowsPath = new URL('./models/evidence/train.csv', import.meta.url);
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const list = (v, n) => Array.isArray(v) && v.length > 0 && v.length <= n;
const plain = (v, n) =>
  typeof v === 'string' &&
  v.length > 0 &&
  v.length <= n &&
  v === v.trim() &&
  /^[\p{L}\p{N} ()·,\-]+$/u.test(v);
const exact = (v, keys) =>
  v &&
  typeof v === 'object' &&
  !Array.isArray(v) &&
  Object.keys(v).length === keys.length &&
  keys.every((k) => Object.hasOwn(v, k));
const normalize = (q) =>
  q
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\-‐‑–—]+/gu, ' ')
    .trim();
function check(ok) {
  if (!ok) throw Error('方向索引或本机结构来源校验失败，请核对离线文件。');
}

export function validateTargets(data) {
  check(
    exact(data, ['version', 'dataset', 'revision', 'families']) &&
      data.version === 1 &&
      data.dataset === 'USPTO_Condition' &&
      data.revision === training &&
      list(data.families, 48),
  );
  const names = new Set();
  for (const group of data.families) {
    check(
      exact(group, ['name', 'aliases', 'topics', 'targets']) &&
        plain(group.name, 48) &&
        list(group.aliases, 48) &&
        list(group.topics, 3) &&
        list(group.targets, 6),
    );
    for (const alias of [group.name, ...group.aliases]) {
      check(plain(alias, 64) && !names.has(normalize(alias)));
      names.add(normalize(alias));
    }
    check(
      new Set(group.topics).size === group.topics.length && group.topics.every((t) => topics.includes(t)),
    );
    const smiles = new Set();
    for (const t of group.targets) {
      check(
        exact(t, ['name', 'smiles', 'topic', 'row', 'patent']) &&
          plain(t.name, 64) &&
          group.topics.includes(t.topic),
      );
      check(
        typeof t.smiles === 'string' && /^[CcNOon0-9()=]{1,120}$/.test(t.smiles) && !smiles.has(t.smiles),
      );
      smiles.add(t.smiles);
      check(
        Number.isSafeInteger(t.row) &&
          t.row >= 1 &&
          t.row <= 537714 &&
          typeof t.patent === 'string' &&
          /^US[0-9]{6,12}(?:[AB][0-9])?$/.test(t.patent),
      );
    }
  }
  return data;
}

async function sourceFile(path, max) {
  const info = await lstat(path);
  check(info.isFile() && !info.isSymbolicLink() && info.size > 0 && info.size <= max);
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | (constants.O_NOFOLLOW ?? 0));
  try {
    const meta = await file.stat();
    check(meta.isFile() && meta.size === info.size && meta.ino === info.ino && meta.dev === info.dev);
    return file;
  } catch (e) {
    await file.close();
    throw e;
  }
}
async function load(path, signal) {
  const file = await sourceFile(path, 128 * 1024);
  try {
    const bytes = await file.readFile({ signal });
    check(bytes.length <= 128 * 1024);
    return { data: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)), hash: digest(bytes) };
  } finally {
    await file.close();
  }
}

// Reject unrecognized qualifiers instead of extracting a familiar word from
// a different field or a negated request. Terms are data, never a regexp.
function match(query, families) {
  if (typeof query !== 'string' || query.length > 240 || /[\p{Cc}\p{Cf}]/u.test(query)) return;
  const q = normalize(query);
  const matches = families.filter((group) =>
    [group.name, ...group.aliases].some((term) => {
      const alias = normalize(term);
      const at = q.indexOf(alias);
      if (at < 0) return false;
      const left = q.slice(0, at),
        right = q.slice(at + alias.length);
      if ((/[a-z]$/.test(left) && /^[a-z]/.test(alias)) || (/[a-z]$/.test(alias) && /^[a-z]/.test(right)))
        return false;
      const rest = left + ' ' + right;
      return !rest
        .replace(
          /合成路线|合成方法|合成工艺|合成路径|绿色化学|可持续|低成本|低能耗|高收率|高产率|高纯度|高选择性|无溶剂|无金属|低溶剂|低温|清洁|催化|温和|高效|绿色|环保|友好|环境|研究|探索|开发|制备|合成|构建|方向|路线|方法|反应|工艺|的|与|及/gu,
          '',
        )
        .replace(
          /\b(?:green|sustainable|clean|mild|efficient|catalytic|environmentally|friendly|low|cost|high|yield|purity|metal|solvent|free|synthesis|synthetic|preparation|process|routes?|methods?|of|for|the|to|and|study|explore|research)\b/gu,
          '',
        )
        .trim();
    }),
  );
  return matches.length === 1 ? matches[0] : undefined;
}
function bibliography(group, index, query) {
  const green = /绿色|环保|低能耗|温和|清洁|可持续|无金属|无溶剂|green|clean|sustainable|friendly|free/i.test(
    query,
  );
  const relevance = (p) => {
    const words = normalize(p.title);
    return (
      Number(
        green &&
          /\b(?:green|sustainable|recycling|solvent free|metal free|clean|water|mild|environmentally friendly)\b/.test(
            words,
          ),
      ) *
        4 +
      Number(/review|recent|advance|developments/.test(words)) * 2 +
      Number(/aryl|aromatic|alcohols/.test(words))
    );
  };
  const queues = group.topics.map((topic) =>
    (index.get(topic) ?? [])
      .filter((p) => !/(?:enzyme|cellulose|lipase|biomimetic|carbohydrate|biological)/i.test(p.title))
      .sort((a, b) => relevance(b) - relevance(a))
      .map((p) => ({ ...p, topic })),
  );
  const papers = [],
    seen = new Set();
  while (queues.some((a) => a.length) && papers.length < 6)
    for (const queue of queues) {
      const paper = queue.shift();
      if (!paper || seen.has(paper.doi.toLowerCase()) || papers.length >= 6) continue;
      const { title, doi, year, journal, topic } = paper;
      seen.add(doi.toLowerCase());
      papers.push({ id: 'P' + (papers.length + 1), title, doi, year, journal, topic });
    }
  return papers;
}
async function search(topic, signal) {
  signal.throwIfAborted();
  try {
    const [catalog, targets] = await Promise.all([load(papersPath, signal), load(indexPath, signal)]);
    const index = validateCatalog(catalog.data);
    const family = match(topic, validateTargets(targets.data).families);
    const papers = family ? bibliography(family, index, topic) : [];
    const source = catalog.data.provider + ' · ' + catalog.data.collectedAt.slice(0, 10) + ' · 离线主题题录';
    return { family, result: { papers, source, revision: digest([catalog.hash, targets.hash].join('/')) } };
  } catch {
    signal.throwIfAborted();
    throw Error('离线题录或方向索引不可用，请核对数据包。');
  }
}
export async function searchDirection(topic, signal) {
  return (await search(topic, signal)).result;
}

// Line numbers are 1-based after the CSV header, as in evidence_index.py.
// Only inspect the product and identifier of the curated rows. Never load
// or display any recorded recipe, conditions, equipment or operator data.
async function checkProducts(targets, signal) {
  const wanted = new Map(targets.map((t) => [t.row, t]));
  check(wanted.size === targets.length);
  const file = await sourceFile(rowsPath, 128 * 1024 * 1024);
  const hash = createHash('sha256');
  let row = 0,
    tail = '';
  try {
    const stream = file.createReadStream({ autoClose: false, signal });
    for await (const chunk of stream) {
      signal.throwIfAborted();
      hash.update(chunk);
      const lines = (tail + chunk.toString('latin1')).split('\n');
      tail = lines.pop();
      check(tail.length < 65536);
      for (const line of lines) {
        const t = wanted.get(row++);
        if (!t) continue;
        const [patent, rxn] = line.split(',', 2);
        check(patent === t.patent && rxn?.split('>>')[1] === t.smiles);
        wanted.delete(t.row);
      }
    }
    check(hash.digest('hex') === trainHash && !wanted.size);
  } finally {
    await file.close();
  }
}

const goals = {
  yield: ['收率', '%'],
  purity: ['纯度', '%'],
  duration: ['用时', ' 分钟'],
  cost: ['费用', ' 元'],
};
const focus = { Evidence: '结构匹配', Steps: '路线步数', Materials: '参考库命中', Alternate: '不同路径' };
function evaluate(r, direction, count) {
  const strength = r.exact / r.steps;
  const value =
    direction === 'Steps'
      ? 1 / r.steps
      : direction === 'Materials'
        ? r.seed.target.stock
          ? r.seed.target.availability / 100
          : 0
        : direction === 'Alternate'
          ? Math.min(2, count) / 2
          : strength;
  return { r, merit: 40 * strength + 20 * value + (20 * r.score) / 100 };
}
const topicNames = {
  'amide bond formation': '酰胺键形成',
  acetylation: '乙酰化',
  esterification: '酯化',
  'ether synthesis': '醚合成',
  'alcohol oxidation': '醇氧化',
};
function hypothesis(item, ids, input, dir, n) {
  const [label, unit] = goals[input.metric];
  const goal = label + (input.goal.operator === 'gte' ? ' ≥ ' : ' ≤ ') + input.goal.value + unit;
  const text =
    '以' +
    focus[dir] +
    '优先筛选' +
    item.name +
    '的 ' +
    n +
    ' 条候选路线，是否至少有一轮实测满足' +
    goal +
    '？';
  return {
    text,
    label: (topicNames[item.topic] ?? item.topic) + ' · ' + goal.replaceAll(' ', ''),
    strategy: dir,
    paperIds: ids,
    basis:
      '同主题的 ' +
      ids.length +
      ' 篇题录提供 ' +
      (topicNames[item.topic] ?? item.topic) +
      ' 研究线索。产物结构见 USPTO_Condition 第 ' +
      item.row +
      ' 行。仅凭路线评分或达标不能认定工艺绿色。',
  };
}

export async function screenDirection(
  snapshot,
  input,
  signal,
  progress,
  { engine, bound, directions = ['Evidence'], imported },
) {
  signal.throwIfAborted();
  const { family, result } = imported
    ? { family: imported, result: imported }
    : await search(input.topic, signal);
  check(
    snapshot &&
      snapshot.source === result.source &&
      (!snapshot.revision || snapshot.revision === result.revision) &&
      JSON.stringify(snapshot.papers) === JSON.stringify(result.papers),
  );
  if (!family || !result.papers.length) return { hypotheses: [], targets: [] };
  check(
    Object.hasOwn(goals, input.metric) &&
      ['gte', 'lte'].includes(input.goal?.operator) &&
      Number.isFinite(input.goal.value) &&
      input.goal.value >= 0 &&
      (goals[input.metric][1] !== '%' || input.goal.value <= 100),
  );
  check(
    Array.isArray(directions) && directions.every((d) => typeof d === 'string' && Object.hasOwn(focus, d)),
  );
  const strategy = directions.length ? directions : ['Evidence'];
  if (!imported) await checkProducts(family.targets, signal);
  const ranked = [];
  let completed = 0;
  const identities = new Set();
  // Serial across targets, so one project cannot monopolise the local route
  // adapters. The kernel handles its own small parallel evidence batches.
  for (const [i, t] of family.targets.entries()) {
    signal.throwIfAborted();
    const refs = imported ? t.refs : result.papers.filter((p) => p.topic === t.topic).map((p) => p.id);
    if (!refs.length) continue;
    const direction = strategy[i % strategy.length];
    progress('结构与路线预筛 · ' + (i + 1) + ' / ' + family.targets.length + ' · ' + t.name);
    signal.throwIfAborted();
    const target = engine.campaignTarget(t.smiles);
    const key = engine.moleculeIdentity(target.smiles);
    if (identities.has(key)) continue;
    identities.add(key);
    let candidates;
    try {
      candidates = await engine.exploreCampaign(
        {
          target,
          source: bound.intranet ? 'intranet' : 'local',
          directions: [direction],
          exclude: [],
          round: 1,
          limit: 2,
        },
        signal,
        () => {},
        bound,
      );
    } catch {
      signal.throwIfAborted();
      continue;
    }
    signal.throwIfAborted();
    completed++;
    const paths = new Set();
    const options = candidates
      .filter((r) => {
        if (
          !r.path ||
          paths.has(r.path) ||
          !Number.isFinite(r.score) ||
          r.score < 0 ||
          r.score > 100 ||
          !Number.isInteger(r.steps) ||
          r.steps < 1 ||
          !Number.isInteger(r.exact) ||
          r.exact < 0 ||
          r.exact > r.steps
        )
          return false;
        if (
          !r.seed?.target ||
          r.seed.goal?.target?.smiles !== target.smiles ||
          r.seed.target.covered !== r.steps ||
          r.seed.target.total !== r.steps ||
          r.plan?.result?.source !== 'api'
        )
          return false;
        if (
          r.direction !== direction ||
          r.seed.target.exact !== r.exact ||
          r.seed.path !== r.path ||
          r.plan.result.routeProvider !== (bound.intranet ? 'intranet' : 'local')
        )
          return false;
        if (
          r.seed.target.stock &&
          (!Number.isFinite(r.seed.target.availability) ||
            r.seed.target.availability < 0 ||
            r.seed.target.availability > 100)
        )
          return false;
        paths.add(r.path);
        return true;
      })
      .map((r, i, all) => evaluate(r, direction, all.length))
      .sort((a, b) => b.merit - a.merit);
    if (!options.length) continue;
    const { r, merit } = options[0],
      n = options.length;
    const score = Math.round((merit + (20 * Math.min(n, 2)) / 2) * 10) / 10;
    const basis =
      (imported
        ? '结构设计 · ' + t.change + '，来源母体 ' + t.parent + '。'
        : 'USPTO ' + t.patent + ' · 数据行 ' + t.row + ' · 产物结构命中。') +
      '预检 ' +
      n +
      ' 条不同路径，优选 ' +
      r.steps +
      ' 步，结构精确匹配 ' +
      r.exact +
      '/' +
      r.steps +
      '，模型评分 ' +
      r.score +
      '。';
    ranked.push({ score, basis, item: t, refs, direction, n });
  }
  if (!completed && identities.size) throw Error('候选预筛服务未取得有效响应，请检查本机模型或内网服务。');
  ranked.sort((a, b) => b.n - a.n || b.score - a.score);
  const targets = [],
    hypotheses = [];
  for (const choice of ranked.slice(0, 3)) {
    const { item, refs, score, basis, direction } = choice;
    const id = 'H' + (hypotheses.length + 1);
    const h = hypothesis(item, refs, input, direction, choice.n);
    if (imported) h.basis = '发现假设 · ' + imported.hypothesis + '　' + item.basis + ' 设计未经实验验证。';
    hypotheses.push({ id, ...h });
    targets.push({
      id: 'M' + (targets.length + 1),
      name: item.name,
      ...(imported ? { designId: item.id } : {}),
      smiles: item.smiles,
      hypothesisId: id,
      score,
      basis,
      status: 'shortlist',
      reason: focus[direction] + '优先 · 模型预评估，尚无本项目实测。',
      allocatedCents: 0,
      reservedCents: 0,
      committedCents: 0,
      experiments: [],
    });
  }
  return { hypotheses, targets };
}
