import { Molecule } from 'openchemlib';
import type { Kind, Metric, Reading, Source } from './types';
import { keyOf, mapped, records } from './import-formats';

export const maxTextBytes = 3 * 1024 * 1024;
export const maxFileBytes = 4 * 1024 * 1024;
const bytes = (s: string) => new TextEncoder().encode(s).byteLength;
const units = { yield: '%', purity: '%', duration: 'min', cost: 'CNY' } as const;
const metrics = Object.keys(units) as Metric[];
function check(ok: unknown, reason: string): asserts ok {
  if (!ok) throw Error(reason);
}
const message = (e: unknown) => (e instanceof Error ? e.message : '内容格式有误。');
const plain = (s: string) =>
  !/[\p{Cf}\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(s) &&
  !/(?:\bsk-[A-Za-z0-9_-]{10,}|\bBearer\s+\S+|(?:api[ _-]?key|password|token|cookie|authorization|口令|密码|密钥)\s*[:=：]\s*\S+)/i.test(
    s,
  );
function string(value: unknown, max: number, label: string, blank = false) {
  check(
    typeof value === 'string' &&
      value.length <= max &&
      plain(value) &&
      value.trim() === value &&
      (blank || value) &&
      (label === '正文' || !/[\r\n\t]/.test(value)),
    label + '为空、过长，或含控制字符和敏感凭据。',
  );
  return value;
}
function rawText(v: unknown): string {
  if (v === undefined || v === null) return '';
  check(typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v)), '字段应使用文本或数值。');
  return String(v).trim();
}
function exact(
  value: unknown,
  required: string[],
  optional: string[] = [],
): asserts value is Record<string, unknown> {
  check(
    !!value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      [Object.prototype, null].includes(Object.getPrototypeOf(value)) &&
      required.every((k) => Object.hasOwn(value, k)) &&
      Object.keys(value).every((k) => required.includes(k) || optional.includes(k)),
    '标准化来源存在缺失或多余字段。',
  );
}
function category(v: unknown, otherwise: Kind): Kind {
  const k = rawText(v).toLowerCase().replace(/[ _-]/g, '');
  if (!k) return otherwise;
  if (
    /^(paper|article|journal|journalarticle|literature|publication|report|文献|期刊|论文|资料|文章|期刊论文|学术文献)$/.test(
      k,
    )
  )
    return 'paper';
  if (/^(patent|专利|发明专利|专利文献)$/.test(k)) return 'patent';
  if (
    /^(experiment|experimental|exp|history|historical|lab|record|historicalexperiment|实验|历史实验|实验记录|历史实验记录|历史数据|实测)$/.test(
      k,
    )
  )
    return 'experiment';
  throw Error('类型仅支持文献、专利、历史实验。');
}
function split(v: unknown, structures = false): string[] {
  if (v === undefined || v === null) return [];
  if (Array.isArray(v)) {
    check(
      v.every((s) => typeof s === 'string'),
      '列表元素必须是文本。',
    );
    return [...new Set(v.map((s) => s.trim()).filter(Boolean))];
  }
  const s = rawText(v);
  return [
    ...new Set(
      s
        .split(structures ? /[\s,;，；、|]+/ : /[,;，；、|\n]+/)
        .map((t) => t.trim())
        .filter(Boolean),
    ),
  ];
}
function smiles(s: string) {
  string(s, 4096, 'SMILES');
  check(
    !s.includes('((') && /^[A-Za-z0-9@+#%=()[\]\\/:-]+$/.test(s),
    '请使用单分子 SMILES，不能包含多片段或反应式。',
  );
  const t = s.replace(/\[\d*(?:[A-Z][a-z]?|[bcnops]|se|as)(?:@@?)?(?:H\d*)?(?:[+-]+\d*)?(?::\d+)?\]/g, 'C');
  check(
    /^(?:Br|Cl|[BCNOPSFIconspb]|%\d\d|[\d()=#\\/:-])+$/.test(t) &&
      !/^[\d%()=#\\/:-]|[(=#\\/:-]$|[=#\\/:-][=#\\/():-]|\(\)/.test(t),
    'SMILES 标记不完整。',
  );
  let depth = 0;
  for (const x of s) {
    if (x === '(') depth++;
    else if (x === ')') depth--;
    check(depth >= 0 && depth <= 128, 'SMILES 括号错误。');
  }
  check(!depth, 'SMILES 括号错误。');
  try {
    const m = Molecule.fromSmiles(s);
    if (!m.getAllAtoms() || m.getAllAtoms() > 128 || m.getFragments().length !== 1) throw Error();
    m.ensureHelperArrays(Molecule.cHelperRings);
    for (let i = 0; i < m.getAllAtoms(); i++)
      if (!m.getAtomicNo(i) || m.getAtomicNo(i) > 118 || m.getFreeValence(i) < 0) throw Error();
  } catch {
    throw Error('无效的单分子 SMILES，或超过 128 个原子。');
  }
}
function validateReading(x: unknown): Reading {
  exact(x, ['metric', 'value', 'unit']);
  check(typeof x.metric === 'string' && Object.hasOwn(units, x.metric), '指标仅支持收率、纯度、用时或费用。');
  const metric = x.metric as Metric,
    unit = units[metric];
  check(x.unit === unit, '指标与单位不匹配。');
  check(
    typeof x.value === 'number' &&
      Number.isFinite(x.value) &&
      x.value >= 0 &&
      x.value <= (unit === '%' ? 100 : Number.MAX_SAFE_INTEGER),
    '读数须为非负有限数值，百分比不能超过 100。',
  );
  return { metric, value: x.value, unit };
}
function readMetric(row: Record<string, unknown>) {
  const direct = metrics.filter((k) => row[k] !== undefined);
  let input = row.reading;
  if (input && typeof input === 'object') {
    check(
      !direct.length && row.metric === undefined && row.value === undefined && row.unit === undefined,
      '请勿同时提供多组读数。',
    );
    row = mapped(input);
    check(
      Object.keys(row).length > 0 &&
        !Object.keys(row).some((k) => !['metric', 'value', 'unit', ...metrics].includes(k)),
      '请核对指标、读数和单位。',
    );
    input = undefined;
  } else if (input !== undefined) {
    check(!direct.length && row.value === undefined, '请只填写一项读数。');
    row = { ...row, value: input };
  }
  const cols = metrics.filter((k) => row[k] !== undefined);
  if (
    !cols.length &&
    row.metric === undefined &&
    row.value === undefined &&
    row.unit === undefined &&
    input === undefined &&
    row.reading === undefined
  )
    return;
  check(
    cols.length <= 1 && (!cols.length || (row.metric === undefined && row.value === undefined)),
    '每个来源只支持一项指标和读数。',
  );
  const metric = cols[0] ?? keyOf(rawText(row.metric));
  check(metric && Object.hasOwn(units, metric), '请指定指标，支持收率、纯度、用时和费用。');
  const raw = rawText(cols.length ? row[metric] : row.value);
  const match = raw.match(/^((?:\d+(?:\.\d+)?|\.\d+))\s*([A-Za-z%％\u3400-\u9fff]*)$/);
  check(match, '请提供非负数值和明确单位。');
  const normalize = (unit: string) =>
    /^(?:%|％|百分比|pct|percent)$/i.test(unit)
      ? '%'
      : /^(?:min|minutes?|分|分钟)$/i.test(unit)
        ? 'min'
        : /^(?:CNY|RMB|人民币|元|人民币元|¥|￥)$/i.test(unit)
          ? 'CNY'
          : /^(?:h|hours?|小时)$/i.test(unit)
            ? 'h'
            : unit;
  let unit = normalize(rawText(row.unit) || match[2]);
  check(unit && (!match[2] || unit === normalize(match[2])), '请明确填写单位且保持一致。');
  let value = Number(match[1]);
  if (unit === 'h') {
    value = Number((value * 60).toPrecision(14));
    unit = 'min';
  }
  return validateReading({ metric, value, unit });
}
const doiPattern = /^10\.\d{4,9}\/[^\s<>]+$/i;
const idPattern = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/;
function canon(reference: string) {
  return reference
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')
    .replace(/^doi\s*[:：]\s*/i, '')
    .trim();
}
function validateReference(reference: string) {
  string(reference, 512, '来源编号');
  check(!/^(?:https?|data|ftp|file|javascript):/i.test(reference), '来源编号请使用 DOI 或本地编号。');
  if (/^10\./.test(reference)) check(doiPattern.test(reference), '请核对 DOI。');
}
function list(v: unknown, max: number, n: number, label: string) {
  check(Array.isArray(v) && v.length <= max && new Set(v).size === v.length, label + '重复或超出数量限制。');
  return v.map((x) => string(x, n, label));
}
function checked(source: unknown): Source {
  exact(source, ['id', 'kind', 'title', 'reference', 'text', 'keywords', 'smiles'], ['reading']);
  const { id, kind } = source;
  check(
    typeof id === 'string' &&
      idPattern.test(id) &&
      !Object.hasOwn(Object.prototype, id) &&
      !['prototype', 'constructor'].includes(id),
    '资料 ID 无效。',
  );
  check(kind === 'paper' || kind === 'patent' || kind === 'experiment', '资料类别无效。');
  const title = string(source.title, 512, '标题');
  const reference = string(source.reference, 512, '来源编号');
  validateReference(reference);
  check(id === 'src-' + stable(canon(reference).toLowerCase()), '资料 ID 与来源编号不符。');
  const text = string(source.text, maxTextBytes, '正文', true);
  const keywords = list(source.keywords, 64, 128, '关键词'),
    structures = list(source.smiles, 16, 4096, 'SMILES');
  for (const s of structures) smiles(s);
  const reading = Object.hasOwn(source, 'reading') ? validateReading(source.reading) : undefined;
  return { id, kind, title, reference, text, keywords, smiles: structures, ...(reading ? { reading } : {}) };
}
// Source identity uses a stable identifier or the row itself, never the file
// path, display fallback, row position or adjacent rows. Not used for auth.
function stable(value: string) {
  let a = 2166136261,
    b = 2246822507;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    a = Math.imul(a ^ code, 16777619);
    b = Math.imul(b ^ code, 3266489909);
  }
  return [a, b].map((v) => (v >>> 0).toString(16).padStart(8, '0')).join('');
}
function rowSource(input: unknown, titleFallback: string, kind?: Kind): Source {
  if (input instanceof Error) throw input;
  const row = mapped(input);
  const text = rawText(row.text);
  const title = rawText(row.title);
  const structures = split(row.smiles, true);
  const keywords = split(row.keywords);
  const reading = readMetric(row);
  const type = category(
    row.kind,
    kind ?? (row.patent ? 'patent' : row.experiment || reading ? 'experiment' : 'paper'),
  );
  const doi = canon(rawText(row.doi));
  if (row.doi !== undefined) check(doiPattern.test(doi), '请核对 DOI 格式。');
  const byId = rawText(row.reference ?? row.patent ?? row.experiment ?? row.id);
  const extracted = text.match(/\b10\.\d{4,9}\/[-._;()/:a-z0-9]+/i)?.[0].replace(/[.,;]+$/, '');
  const ref = doi || canon(byId) || (type === 'paper' ? extracted : undefined);
  check(title || text || ref || structures.length || keywords.length || reading, '未识别到有效字段。');
  const reference =
    ref ||
    'local-' +
      stable(JSON.stringify([type, title, text, [...keywords].sort(), [...structures].sort(), reading]));
  const id = 'src-' + stable(reference.toLowerCase());
  return checked({
    id,
    kind: type,
    title: title || titleFallback,
    reference,
    text,
    keywords,
    smiles: structures,
    ...(reading ? { reading } : {}),
  });
}
export const sourceKey = (s: Source) => canon(s.reference).toLowerCase();

export function validateSources(data: unknown): Source[] {
  check(Array.isArray(data) && data.length <= 500, '最多允许 500 条资料。');
  const ids = new Set<string>(),
    refs = new Set<string>();
  let size = 0;
  return data.map((s) => {
    const source = checked(s),
      ref = sourceKey(source);
    check(!ids.has(source.id) && !refs.has(ref), '资料 ID 或来源编号重复。');
    ids.add(source.id);
    refs.add(ref);
    size += bytes(source.text);
    check(size <= maxTextBytes, '合计正文不能超过 3 MiB。');
    return source;
  });
}

export function parseSources(
  text: string,
  fileName: string,
  kind?: Kind,
): { sources: Source[]; errors: string[] } {
  const sources: Source[] = [],
    errors: string[] = [];
  try {
    check(
      typeof text === 'string' && text.length <= maxFileBytes && bytes(text) <= maxFileBytes,
      '单个文本文件不能超过 4 MiB。',
    );
    const rows = records(text, fileName);
    check(rows.length > 0 && rows.length <= 500, '单次应导入 1 至 500 条资料。');
    const name = fileName.split(/[\\/]/).at(-1)?.trim() || '粘贴的文本';
    const ids = new Set<string>();
    let total = 0;
    rows.forEach((v, i) => {
      try {
        const s = rowSource(v, name, kind);
        check(!ids.has(s.id), '重复来源，已跳过。');
        const n = bytes(s.text);
        check(total + n <= maxTextBytes, '合计正文超过 3 MiB。');
        total += n;
        ids.add(s.id);
        sources.push(s);
      } catch (e) {
        errors.push('第 ' + (i + 1) + ' 条 · ' + message(e));
      }
    });
  } catch (e) {
    errors.push(message(e));
  }
  return { sources, errors };
}
const groups = [
  {
    topic: '聚酯薄膜',
    english: 'Polyester films',
    key: 'PET',
    terms: ['尺寸稳定性', '薄膜材料'],
    structures: ['O=C(O)c1ccc(C(=O)O)cc1', 'OCCO'],
    names: ['对苯二甲酸', '乙二醇'],
    values: [81, 86],
  },
  {
    topic: '光学聚合物',
    english: 'Optical polymers',
    key: 'OPT',
    terms: ['透光性', '光学材料'],
    structures: ['OCc1ccc(CO)cc1', 'OCc1cccc(CO)c1'],
    names: ['1,4-苯二甲醇', '1,3-苯二甲醇'],
    values: [92, 88],
  },
];
export const exampleSources: Source[] = groups.flatMap((g) => {
  const common = { keywords: [g.topic, g.english, ...g.terms] };
  return [
    {
      ...common,
      kind: 'paper',
      reference: 'DEMO-' + g.key + '-PAPER',
      title: '示例文献 · ' + g.topic + '的材料评价',
      text:
        '模拟题录，供演示关键词与结构关联。讨论' +
        g.topic +
        '的' +
        g.terms[0] +
        '，涉及' +
        g.names.join('和') +
        '。',
      smiles: g.structures,
    },
    {
      ...common,
      kind: 'patent',
      reference: 'DEMO-' + g.key + '-PATENT',
      title: '示例专利 · ' + g.topic + '候选材料',
      text: '模拟专利索引，仅用于界面演示。' + g.topic + '候选结构包括' + g.names.join('、') + '。',
      smiles: g.structures,
    },
    ...g.names.map((name, i) => ({
      ...common,
      kind: 'experiment',
      reference: 'DEMO-' + g.key + '-EXP-' + (i + 1),
      title: '示例历史实验 · ' + name,
      text: g.topic + ' · 模拟测量数据，不代表真实实验结果。',
      smiles: [g.structures[i]],
      reading: { metric: g.key === 'PET' ? 'yield' : 'purity', value: g.values[i], unit: '%' },
    })),
  ].map((data) => rowSource(data, '示例资料'));
});
