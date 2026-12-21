import type { Source, Design, Discovery, Finding, Marks, Metric, Reading } from './types';
import { terms, unsuitable, type Token } from './mine-terms';
import { knownIdentity, parseMaterial, similarity, variants, type Material } from './mine-structure';

const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const compare = (a: { id: string }, b: { id: string }) => order(a.id, b.id);
const safeRound = (n: number) => Number(n.toPrecision(6));
const measure: Record<Metric, [string, string, number]> = {
  yield: ['收率', '%', 1],
  purity: ['纯度', '%', 1],
  cost: ['费用', 'CNY', -1],
  duration: ['用时', 'min', -1],
};
const display = (r: Reading) => r.value + (r.unit === '%' ? '%' : ' ' + r.unit);
function reading(s: Source) {
  const r = s.reading;
  if (
    !r ||
    s.kind !== 'experiment' ||
    !Object.hasOwn(measure, r.metric) ||
    !Number.isFinite(r.value) ||
    r.value < 0 ||
    r.value > 1e10 ||
    r.unit !== measure[r.metric][1] ||
    (r.unit === '%' && r.value > 100)
  )
    return;
  return r;
}
// Stable local labels use the graph identity, independent of finding rank,
// source order, display name, or the serialization of an equivalent SMILES.
function key(prefix: string, s: string) {
  let a = 2166136261,
    b = 173928671;
  for (let i = 0; i < s.length; i++) {
    a = Math.imul(a ^ s.charCodeAt(i), 16777619);
    b = Math.imul(b ^ s.charCodeAt(i), 2246822519);
  }
  return prefix + '-' + (a >>> 0).toString(36).padStart(7, '0') + (b >>> 0).toString(36).padStart(7, '0');
}
type Row = { s: Source; tokens: Map<string, Token>; parents: Material[]; boost: number; r?: Reading };
type Signal = { term: string; rows: Row[]; weight: number };
const support = (rows: Row[]) => new Set(rows.map((r) => r.s.kind)).size;
const importance = (rows: Row[]) => rows.reduce((sum, r) => sum + r.boost, 0);
function clusters(rows: Row[]) {
  const index = new Map<string, { row: Row; weight: number; explicit: boolean }[]>();
  const owners = new Map<string, Row[]>();
  for (const row of rows) {
    for (const t of row.tokens.values()) {
      const list = index.get(t.text) ?? [];
      list.push({ row, weight: t.weight, explicit: t.explicit });
      index.set(t.text, list);
    }
    for (const p of row.parents) {
      const list = owners.get(p.key) ?? [];
      list.push(row);
      owners.set(p.key, list);
    }
  }
  const signals: Signal[] = [];
  for (const [term, list] of index) {
    if (list.length < 2) continue;
    const documents = list.map((x) => x.row);
    const quality = list.reduce((sum, p) => sum + p.weight, 0) / list.length;
    const idf = 1 + Math.log((rows.length + 1) / (list.length + 1));
    const breadth = 1 + Math.log(importance(documents));
    const uncommon = rows.length >= 5 && list.length > 0.8 * rows.length ? 0.25 : 1;
    const weight = quality * idf * breadth * (1 + 0.18 * support(documents)) * uncommon;
    signals.push({ term, rows: documents, weight });
  }
  const sort = (a: Signal, b: Signal) =>
    b.weight - a.weight || b.term.length - a.term.length || order(a.term, b.term);
  signals.sort(sort);
  const groups: { term: string; rows: Row[]; score: number }[] = [];
  const covered = new Set<Row>();
  function tryGroup(term: string, seed: Row[], base: number) {
    if (groups.length >= 24 || !term || seed.every((r) => covered.has(r))) return;
    const members = new Set(seed);
    // One hop only. A generic shared feedstock must not merge an entire library.
    for (const row of seed)
      for (const parent of row.parents) {
        const neighbours = owners.get(parent.key) ?? [];
        if (neighbours.length <= Math.max(4, rows.length * 0.2))
          for (const peer of neighbours) members.add(peer);
      }
    if (
      groups.some(
        (g) => g.rows.filter((r) => members.has(r)).length >= 0.75 * Math.min(members.size, g.rows.length),
      )
    )
      return;
    for (const row of members) covered.add(row);
    const ordered = [...members].sort((a, b) => compare(a.s, b.s));
    groups.push({ term, rows: ordered, score: base + support(ordered) * 4 + importance(ordered) });
  }
  for (const signal of signals) tryGroup(signal.term, signal.rows, signal.weight);
  const label = (members: Row[]) =>
    members
      .flatMap((m) => [...m.tokens.values()])
      .sort((a, b) => b.weight - a.weight || b.text.length - a.text.length || order(a.text, b.text))[0]?.text;
  // Cross-language records can align via exact molecular identity, even
  // when the imported files use completely different terminology.
  for (const members of owners.values()) if (members.length > 1) tryGroup(label(members) ?? '', members, 10);
  // Isolated entries are explicitly labelled as a single-source lead.
  for (const row of rows
    .filter((x) => !covered.has(x))
    .sort((a, b) => b.boost - a.boost || compare(a.s, b.s))) {
    if (covered.has(row)) continue;
    const close = rows.filter(
      (peer) =>
        peer === row ||
        (!covered.has(peer) && row.parents.some((p) => peer.parents.some((q) => similarity(p, q) >= 0.66))),
    );
    tryGroup(label(close) ?? '', close, 2);
    if (groups.length >= 24) break;
  }
  return groups.sort((a, b) => b.score - a.score || order(a.term, b.term));
}
function summary(topic: string, members: Row[]) {
  const metrics = new Map<Metric, Reading[]>();
  for (const { r } of members)
    if (r) {
      const list = metrics.get(r.metric) ?? [];
      list.push(r);
      metrics.set(r.metric, list);
    }
  const best = [...metrics.entries()].sort((a, b) => b[1].length - a[1].length || order(a[0], b[0]))[0];
  const counts = members.reduce(
    (sum, r) => {
      sum[r.s.kind]++;
      return sum;
    },
    { paper: 0, patent: 0, experiment: 0 },
  );
  const parts = [counts.paper + ' 篇论文、' + counts.patent + ' 份专利、' + counts.experiment + ' 条实验'];
  if (members.length === 1) parts.push('仅有单一来源，待独立复核');
  if (!best)
    return {
      basis: parts.join('。') + '。没有同口径实测，主题共现不代表有效。',
      hypothesis:
        '「' + topic + '」是否能由两个独立来源复核同一结构与指标的关联？若结构或评价方向不一致，假设不成立。',
    };
  const [metric, list] = best,
    [name, , sign] = measure[metric];
  list.sort((a, b) => a.value - b.value);
  const low = list[0],
    high = list[list.length - 1],
    mid = (low.value + high.value) / 2;
  const diff = high.value - low.value;
  parts.push(
    '历史' +
      name +
      ' ' +
      display(low) +
      (diff
        ? ' 至 ' +
          display(high) +
          '，相差 ' +
          safeRound(diff) +
          (low.unit === '%' ? ' 个百分点' : ' ' + low.unit)
        : '') +
      '（' +
      list.length +
      ' 条）',
  );
  if (metrics.size > 1) parts.push('其他指标分开记录');
  parts.push('未核对条件一致性，不作因果判断');
  const threshold = display({ ...low, value: safeRound(mid) });
  const relation = sign > 0 ? '高于' : '低于';
  return {
    suggestion:{metric,operator:sign>0?'gte' as const:'lte' as const,value:metric==='cost'?Math.round(mid*100)/100:safeRound(mid)},
    basis: parts.join('。') + '。',
    hypothesis:
      '「' +
      topic +
      '」在相同评价口径下，新样本的' +
      name +
      '中位数能否' +
      relation +
      '历史' +
      (diff ? '区间中点' : '记录') +
      threshold +
      '？未达到则不支持。',
  };
}
interface Parent {
  model: Material;
  ids: string[];
  rank: number;
}
function design(parents: Parent[], known: Set<string>, limit: number, derived = false) {
  const designs: Design[] = [];
  const queues = parents.slice(0, 4).map((parent) => ({ parent, edits: variants(parent.model) }));
  // Round-robin to represent distinct parent structures before extra edits.
  while (queues.length && designs.length < limit) {
    const next = queues.shift()!;
    const { model, ids } = next.parent;
    for (let edit = next.edits.next(); !edit.done; edit = next.edits.next()) {
      const v = edit.value;
      if (known.has(v.key)) continue;
      known.add(v.key);
      const id = key('d', v.key);
      const score = Math.round(60 * v.share + 10 * Math.min(3, ids.length) + 10 / v.added);
      const basis =
        (derived ? '由计算候选延展，沿用母体来源。' : '母体见 ' + ids.length + ' 份资料。') +
        '保留母体图，新增 ' +
        v.added +
        ' 个重原子，占比 ' +
        Math.round(100 * (1 - v.share)) +
        '%。仅作结构评审，未验证。';
      designs.push({
        id,
        name: v.formula + ' · ' + id.slice(-5).toUpperCase(),
        smiles: v.smiles,
        parent: model.smiles,
        change: v.change,
        score,
        basis,
        sourceIds: [...ids],
      });
      queues.push(next);
      break;
    }
  }
  return designs;
}
export function mine(sources: Source[], marks: Marks = {}): Discovery {
  const warnings: string[] = [],
    rows: Row[] = [];
  const known = new Set<string>(),
    parsed = new Map<string, Material | undefined>();
  let invalid = 0,
    blocked = 0,
    invalidReadings = 0,
    oversized = false;
  const incoming = [...sources].sort(compare);
  const seen = new Set<string>();
  for (const s of incoming.slice(0, 500)) {
    if (seen.has(s.id)) continue;
    seen.add(s.id);
    const isBlocked = unsuitable(s);
    const parents = new Map<string, Material>();
    for (const token of s.smiles) {
      if (!parsed.has(token)) {
        if (parsed.size === 1500) {
          oversized = true;
          break;
        }
        const parent = parseMaterial(token);
        parsed.set(token, parent);
        if (!parent) {
          const identity = knownIdentity(token);
          if (identity) known.add(identity);
        }
      }
      const model = parsed.get(token);
      if (model) {
        parents.set(model.key, model);
        known.add(model.key);
      } else if (!isBlocked && marks[s.id] !== 'exclude') invalid++;
    }
    if (marks[s.id] === 'exclude') continue;
    if (isBlocked) {
      blocked++;
      continue;
    }
    const r = reading(s);
    if (s.reading && !r) invalidReadings++;
    rows.push({
      s,
      parents: [...parents.values()].slice(0, 6),
      tokens: terms(s),
      boost: marks[s.id] === 'pin' ? 4 : 1,
      r,
    });
  }
  if (blocked) warnings.push(blocked + ' 份资料超出普通非生物材料范围，已跳过。');
  if (invalid) warnings.push(invalid + ' 条结构无效或超出小分子设计范围，未用作母体。');
  if (invalidReadings) warnings.push(invalidReadings + ' 条指标或单位有误，未汇总。');
  if (incoming.length > 500 || oversized)
    warnings.push('超出 500 份资料或 1500 个结构的单批上限，暂停生成以免遗漏已知结构。');
  const groups = clusters(rows);
  const findings: Finding[] = [];
  let noDesign = 0;
  for (const g of groups) {
    const parents = new Map<string, Parent>();
    const votes = new Map<string, number>();
    for (const row of g.rows) {
      for (const m of row.parents) {
        const entry = parents.get(m.key) ?? { model: m, ids: [], rank: 0 };
        entry.ids.push(row.s.id);
        entry.rank += row.boost;
        parents.set(m.key, entry);
      }
      for (const t of row.tokens.values())
        if (!g.term.includes(t.text) && !t.text.includes(g.term))
          votes.set(t.text, (votes.get(t.text) ?? 0) + t.weight * row.boost);
    }
    const hints: string[] = [];
    for (const [word] of [...votes.entries()].sort((a, b) => b[1] - a[1] || order(a[0], b[0]))) {
      if (hints.some((prev) => prev.includes(word) || word.includes(prev))) continue;
      if (!g.rows.some((r) => (r.tokens.get(word)?.weight ?? 0) > 2.5)) continue;
      hints.push(word);
      if (hints.length === 5) break;
    }
    const models = [...parents.values()].sort((a, b) => b.rank - a.rank || order(a.model.key, b.model.key));
    const designs =
      oversized || incoming.length > 500
        ? []
        : design(models, known, Math.max(3, Math.min(6, g.rows.length + 1)));
    if (!designs.length) noDesign++;
    let id = key('f', g.term);
    if (findings.some((f) => f.id === id)) id = key('f', g.term + '|' + g.rows[0].s.id);
    findings.push({
      id,
      title: g.term,
      terms: [g.term, ...hints],
      sourceIds: g.rows.map((r) => r.s.id),
      designs,
      ...summary(g.term, g.rows),
    });
  }
  if (noDesign) warnings.push(noDesign + ' 个方向缺少可用母体或没有通过校验的新结构，仅保留研究线索。');
  if (!findings.length) warnings.push('暂无可分析的材料主题。请补充标题、关键词或结构来源。');
  if (groups.length === 24) warnings.push('本次优先展示 24 个方向。');
  return { warnings, findings };
}

export function extend(finding: Finding, parent: Design, known: string[]): Design[] {
  const model = parseMaterial(parent.smiles);
  const ids = parent.sourceIds.filter((id) => finding.sourceIds.includes(id));
  if (
    !model ||
    key('d', model.key) !== parent.id ||
    !ids.length ||
    !finding.designs.some((d) => d.id === parent.id && d.smiles === parent.smiles) ||
    known.length > 3000
  )
    return [];
  const occupied = new Set<string>([model.key]);
  for (const smiles of [...known, ...finding.designs.flatMap((d) => [d.smiles, d.parent])]) {
    const m = knownIdentity(smiles);
    if (m) occupied.add(m);
  }
  return design([{ model, ids, rank: 1 }], occupied, 4, true);
}
