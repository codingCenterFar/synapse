type Fields = Record<string, unknown>;
const norm = (key: string) =>
  key
    .trim()
    .replace(/[\s_.-]+/g, '')
    .toLowerCase();
const fields: Record<string, string> = Object.create(null);
for (const [key, names] of Object.entries({
  kind: 'type|source_type|document_type|record_type|类别|类型|资料类型|文献类型|来源类型|数据类型',
  title:
    'name|heading|paper_title|patent_title|experiment_name|名称|标题|题目|题名|文献标题|专利名称|实验名称',
  reference:
    'ref|source|source_ref|source_id|number|record_id|accession|identifier|编号|来源|来源编号|资料编号|档案号|记录编号',
  id: 'uid|标识',
  doi: 'doi_number|digital_object_identifier|文献doi|论文doi',
  patent: 'patent_id|patent_number|patent_no|publication_number|专利号|专利编号|公开号|申请号',
  experiment: 'experiment_id|experiment_no|experiment_code|batch_id|实验编号|批次编号|批次号|实验id|实验编码',
  text: 'abstract|content|summary|description|body|notes|full_text|摘要|内容|正文|概述|说明|描述|文摘|文献摘要|实验描述|记录|备注',
  keywords: 'key_words|keyword|tags|terms|topics|关键词|关键字|索引词|主题词|标签|主题',
  smiles:
    'smile|structures|structure|molecule|target_smiles|product_smiles|canonical_smiles|products|结构|结构式|分子结构|分子|目标结构|产物结构|产物smiles',
  reading: 'measurement|observation|result|实测记录|实验结果|观测|读数',
  metric: 'indicator|measurement_type|指标|测量指标|实测指标|效果指标|检测项目',
  value: 'amount|measured_value|actual|result_value|数值|实测|实测值|指标值|测量值|结果值',
  unit: 'units|measurement_unit|单位|指标单位|测量单位',
  yield: '收率|产率|得率',
  purity: '纯度',
  duration: 'time|时长|用时|耗时',
  cost: 'amount_cny|费用|成本',
})) {
  for (const tag of [key, ...names.split('|')]) fields[norm(tag)] = key;
}
export const keyOf = (key: string) => fields[norm(key)];
export function mapped(input: unknown) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('每条资料需要一个对象。');
  const row: Fields = Object.create(null);
  function add(k: string, v: unknown) {
    if (v === null || v === undefined || (typeof v === 'string' && !v.trim())) return;
    if (Object.hasOwn(row, k) && row[k] !== v) throw Error('同一字段重复，请核对列名和内容。');
    row[k] = v;
  }
  for (const [key, v] of Object.entries(input)) {
    if (key.length > 256) throw Error('字段名超过 256 字。');
    const m = key.match(/^(.+?)\s*[(（\[]([^()（）[\]]+)[)）\]]\s*$/);
    const tag = keyOf(m?.[1] ?? key);
    if (!tag) continue;
    add(tag, v);
    if (m && v !== '' && ['yield', 'purity', 'duration', 'cost', 'value'].includes(tag)) add('unit', m[2]);
  }
  return row;
}
function append(row: Fields, key: string, v: string) {
  if (!v.trim()) return;
  if (!Object.hasOwn(row, key)) {
    row[key] = v;
    return;
  }
  if (key === 'keywords' || key === 'smiles' || key === 'text') {
    row[key] = row[key] + (key === 'text' ? '\n' : ';') + v;
  } else if (row[key] !== v) throw Error('同一资料包含重复字段。');
}

// Character scanner preserves quoted commas, escaped quotes and multiline
// abstracts. Rejecting broken quotes prevents shifting a value into another column.
function table(text: string, separator: string): unknown[] {
  const rows: string[][] = [];
  let row: string[] = [],
    value = '',
    quoted = false,
    closed = false;
  function endField() {
    if (row.length >= 150) throw Error('表格最多 150 列。');
    row.push(value.trim());
    value = '';
    closed = false;
  }
  function endRow() {
    endField();
    if (row.some(Boolean)) rows.push(row);
    if (rows.length > 501) throw Error('单次最多解析 500 条资料。');
    row = [];
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          value += '"';
          i++;
        } else {
          quoted = false;
          closed = true;
        }
      } else value += c;
    } else if (c === separator) endField();
    else if (c === '\n') endRow();
    else if (c === '"' && !closed && !value.trim()) {
      value = '';
      quoted = true;
    } else if ((closed && !/\s/.test(c)) || c === '"') throw Error('表格引号不完整，请检查 CSV 格式。');
    else value += c;
  }
  if (quoted) throw Error('表格中存在未闭合的引号。');
  if (row.length || value || closed) endRow();
  const keys = rows.shift();
  if (!keys?.length || !keys.some(keyOf) || new Set(keys.map(norm)).size !== keys.length)
    throw Error('请提供可识别且不重复的标题行。');
  return rows.map((vals) =>
    vals.length === keys.length
      ? Object.fromEntries(keys.map((k, i) => [k, vals[i]]))
      : new Error('列数与标题行不一致。'),
  );
}

function ris(text: string) {
  const rows: Fields[] = [];
  let row: Fields | undefined,
    last = '';
  const tags: Record<string, string> = {
    TI: 'title',
    T1: 'title',
    AB: 'text',
    N2: 'text',
    KW: 'keywords',
    DO: 'doi',
    AN: 'reference',
    ID: 'id',
    M1: 'patent',
  };
  for (const line of text.split('\n')) {
    const m = line.match(/^([A-Z0-9]{2})\s{1,4}-\s?(.*)$/);
    if (!m) {
      if (row && last && line.trim()) row[last] += ' ' + line.trim();
      continue;
    }
    const [, tag, v] = m;
    if (tag === 'TY') {
      if (row) throw Error('RIS 条目缺少 ER 结束标识。');
      row = { kind: v.trim() === 'PAT' ? 'patent' : 'paper' };
      last = '';
    } else if (tag === 'ER') {
      if (row) rows.push(row);
      if (rows.length > 500) throw Error('单次最多解析 500 条资料。');
      row = undefined;
    } else if (row) {
      last = tag === 'M1' && row.kind !== 'patent' ? '' : (tags[tag] ?? '');
      if (last) append(row, last, v.trim());
    }
  }
  if (row) throw Error('RIS 条目缺少 ER 结束标识。');
  return rows;
}
function prose(text: string): Fields {
  const row: Fields = Object.create(null),
    body: string[] = [];
  for (const line of text.split('\n')) {
    const m = line.match(/^\s*([^:：=\n]{1,36})[:：=]\s*(.*)$/);
    const key = m && keyOf(m[1]);
    if (m && key) append(row, key, m[2].trim());
    else body.push(line);
  }
  append(row, 'text', body.join('\n').trim());
  return row;
}
export function records(raw: string, fileName: string): unknown[] {
  const text = raw
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .trim();
  if (!text) throw Error('资料没有可识别的文字。');
  // PDF bibliographies can begin with a bracketed citation such as “[1]”.
  // Only auto-detect an object or an array of records in unlabeled input.
  if (/\.json$/i.test(fileName) || /^(?:\{|\[\s*(?:\{|\]))/.test(text)) {
    let payload;
    try {
      payload = JSON.parse(text);
    } catch {
      throw Error('JSON 格式错误，请检查引号、逗号与括号。');
    }
    if (Array.isArray(payload)) return payload;
    for (const key of ['data', 'sources', 'items', 'records', 'results', '资料', '数据']) {
      if (Array.isArray(payload?.[key])) return payload[key];
    }
    return [payload];
  }
  if (/\.ris$/i.test(fileName) || /^TY\s{1,4}-/.test(text)) return ris(text);
  const first = text.split('\n', 1)[0];
  const sep =
    first.length < 16384 &&
    ['\t', ',', ';'].find((s) => first.split(s).filter((k) => keyOf(k.replace(/^"|"$/g, ''))).length >= 2);
  if (sep || /\.(?:csv|tsv)$/i.test(fileName))
    return table(text, sep || (/\.tsv$/i.test(fileName) ? '\t' : ','));
  const blocks = text.split(/\n[ \t]*-{3,}[ \t]*\n/, 501);
  return blocks.map((s) => {
    try {
      return prose(s);
    } catch (e) {
      return e;
    }
  });
}
