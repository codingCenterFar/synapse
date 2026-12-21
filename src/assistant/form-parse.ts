import type { FormInput } from './form-types';

// Match only fields on the active form. In particular, never infer a material,
// its unit, or the meaning of a value from the previous conversation.
const shorthand = new Map([
  ['实验名称', ['名称']],
  ['所属项目', ['项目']],
  ['实验目的', ['目的']],
  ['补充备注', ['备注']],
  ['已核对可用量', ['可用量']],
]);
const normalize = (s: string) =>
  s
    .normalize('NFKC')
    .replace(/[\s·・]/g, '')
    .toLowerCase();
const unsafe = (id: string) =>
  !id.trim() ||
  id.split(/[.:/\[\]]/).some((part) => part === 'prototype' || Object.hasOwn(Object.prototype, part));

function fieldMatcher(fields: FormInput[]) {
  const names = new Map<string, Set<FormInput>>();
  const ids = new Set<string>();
  const duplicates = new Set<string>();
  let longest = 0;
  function add(name: string, field: FormInput) {
    const key = normalize(name);
    if (!key) return;
    longest = Math.max(longest, key.length);
    if (!names.has(key)) names.set(key, new Set());
    names.get(key)!.add(field);
  }
  for (const field of fields) {
    if (ids.has(field.id)) duplicates.add(field.id);
    ids.add(field.id);
    for (const name of [field.label, ...(field.aliases ?? []), ...(shorthand.get(field.label) ?? [])]) {
      if (!name.trim()) continue;
      add(name, field);
      if (field.path) {
        add(field.path + name, field);
        add(field.path + '的' + name, field);
        if (field.path.endsWith(name)) add(field.path, field);
      }
      const stock = /^(.+?)(已核对可用量|可用量|库存|核对备注|库存备注)$/.exec(name);
      if (stock) add(stock[1] + '的' + stock[2], field);
    }
  }
  return (clause: string) => {
    let key = '';
    let match: { field: FormInput; end: number; ambiguous: boolean } | undefined;
    // Keep offsets in the original string. NFKC or case-folding the value
    // could silently change chemical notation, names and unit prefixes.
    for (let i = 0; i < clause.length && key.length <= longest; i++) {
      const char = normalize(clause[i]);
      if (!char) continue;
      key += char;
      const candidates = names.get(key);
      if (candidates) {
        const field = candidates.values().next().value!;
        match = { field, end: i + 1, ambiguous: candidates.size > 1 || duplicates.has(field.id) };
      }
    }
    return match;
  };
}

const quotes = new Map([
  ['“', '”'],
  ['「', '」'],
  ['『', '』'],
  ['‘', '’'],
  ['"', '"'],
  ["'", "'"],
  ['`', '`'],
]);
// Mask quoted literals without changing offsets. Punctuation, question words
// and workflow commands inside an explicitly quoted value are just text.
function maskLiterals(text: string) {
  let masked = '';
  let closing = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (closing) {
      if (c === closing) closing = '';
      masked += '■';
    } else if (quotes.has(c) && !(c === "'" && /[a-z]/i.test(text[i - 1] ?? ''))) {
      closing = quotes.get(c)!;
      masked += '■';
    } else masked += c;
  }
  return { masked, unclosed: !!closing };
}

const prefix =
  /^(?:请你?|麻烦你?|帮我|帮忙|给我|替我|为我|我想|我要|把|将|再|然后|另外|并且|并|也|填写|填入|修改|更改|更新|设置|设定|调整|变更)\s*/;
const command =
  /(?:请|再|然后|后|并且|并|最后|接着|帮我|直接)?\s*(?:保存(?:[为到]?草稿|表单)?|提交(?:表单)?|(?:进入|前往|去|到)?下一步)(?:吧|一下)?[!！\s]*$/;
const operator =
  /^(?:(?:修改|调整|改|更改|更新|变更|设定|设置|设|换|更换|填写|填|写入|写|选择|选|调)(?:为|成|到|至)|填入|填写|填上|写入|写上|选择|叫做?|为|是)\s*/;
const punctuation = /^(?:[:：=＝]|->|→)\s*/;
const explicit = /[:：=＝→]|->|(?:改|换|设置?|调整|更新|填写?|写|选)(?:为|成|到|至)|填入|写入/;
const question =
  /[?？]|请问|如果|假如|假设|要是|能否|可否|能不能|可不可以|会不会|是否|是不是|为什么|为何|如何|怎么|怎样|哪|什么|多少|是谁|谁负责|有何|有没有|填了没|(?:吗|呢|么|谁|行不行|好不好|对不对)[！!]*$/;
const negative =
  /^(?:先|暂时)?(?:别|勿|不)|不要|不需要|不必|不能|不允许|不想|不用|无需|请勿|禁止|暂不|别(?:把|将|给|帮|填|改|动|设|换|保存|提交)|不(?:改|变|调整|修改|提交|保存)|保持(?:不变|原样)|取消|撤销|[不别勿]$/;
const conversation =
  /^(?:问|看|查|列出|检查|分析|总结|解释|说明|介绍|告诉我|打开|进入|返回|切换|聚焦|定位|继续|校验|比较|新建|导入|导出|执行|运行|开始|推荐|建议|写一份|生成|(?:当前)?(?:路线|视图|镜头|三维画面)(?:换|改|切换|调))/;
const missing =
  /^(?:改|修改|调整|更改|设置|填写|填|换|清空|重置|删除|更新|补全|补充|优化|完善|看|检查|改改|留空|默认值|原值|随便|自己决定|你来定|你决定|自动填写|待填写|合适的?[值人]|和|及|或|为|是的|的值)(?:一下|一下吧)?$/;
const relative =
  /^(?:需要|应该|帮我|帮忙|请帮|已填|还缺|还没|未填|填好|提高|降低|增加|减少|调高|调低|多一点|少一点)|或|还是|二选一|任选|都行/;

function stripPrefix(clause: string) {
  while (prefix.test(clause)) clause = clause.replace(prefix, '');
  return clause;
}

function readValue(rest: string, field: FormInput) {
  const tail = rest.trim();
  // “是” may be a boolean choice in its own right.
  return field.options?.includes(tail) ? tail : tail.replace(operator, '').replace(punctuation, '');
}

function analyze(text: string, fields: FormInput[]) {
  const match = fieldMatcher(fields);
  const { masked, unclosed } = maskLiterals(text);
  const assignments = new Map<string, string>();
  let intent = false;
  let blocked = false;
  let problem = '';
  let unsafeValue = false;
  const reject = (reason: string, unknown = false) => {
    if (!unknown) unsafeValue = true;
    problem ||= reason;
  };

  function clause(raw: string) {
    const literal = raw.trim();
    let body = stripPrefix(literal);
    const close = quotes.get(body[0]);
    if (close) {
      const end = body.indexOf(close, 1);
      const name = body.slice(1, end);
      if (end > 0 && match(name)?.end === name.length) body = name + body.slice(end + 1);
    }
    const found = match(body);
    const rest = body.slice(found?.end ?? 0);
    const check = maskLiterals(rest).masked.trim();
    // A label like “是否清洗” is a valid field. Only inspect the remaining
    // utterance for questions and negations after removing the field name.
    if (question.test(check) || negative.test(check) || (!found && conversation.test(check))) {
      blocked = true;
      reject('请将提问或否定和要填写的内容分开发送。');
      return;
    }
    if (!found) {
      if (explicit.test(check)) intent = true;
      reject('没有找到对应的表单字段，请使用页面上的完整字段名。', true);
      return;
    }
    const { field, ambiguous } = found;
    if (check || body !== literal) intent = true;
    if (ambiguous) return reject(`「${field.label}」有多个匹配，请补充所属分组或物料名称。`);
    if (unsafe(field.id) || unsafe(body.slice(0, found.end))) return reject('字段标识无效，请检查当前表单。');
    const value = readValue(rest, field);
    const quoted = quotes.has(value[0]);
    const content = quoted ? value.slice(1, -1) : value;
    if (quoted && (value.indexOf(quotes.get(value[0])!, 1) !== value.length - 1 || value.length < 2))
      return reject('请用一对完整的引号包住字段值。');
    const ambiguousOwner =
      field.label === '负责人' && /\S{2}(?:和|以及)\S{2}|[/／]|项目|负责人|备注|实验名称/.test(value);
    const nested = explicit.test(value.replace(/\d+(?:[:：]\d+)+/g, ''));
    if (
      !content.trim() ||
      (!quoted && (missing.test(value) || relative.test(value) || nested || ambiguousOwner))
    )
      return reject(`请为「${field.label}」明确指定一个值。`);
    if (assignments.has(field.id) && assignments.get(field.id) !== content)
      return reject(`「${field.label}」出现了不同的值，请只保留一个。`);
    assignments.set(field.id, content);
  }

  // Commands are handled by the caller. Never append “保存并下一步” to a field.
  let end = masked.trimEnd().replace(/[，,；;。！!、]+$/, '').length;
  while (end) {
    const action = command.exec(masked.slice(0, end));
    if (!action) break;
    // Preserve literal names and notes such as “低温保存”. A bare command
    // needs a separator, while “并保存” already has its own boundary.
    if (
      action.index &&
      /^(?:保存|提交|下一步)/.test(action[0]) &&
      !/[，,；;。！!、\s]/.test(masked[action.index - 1])
    )
      break;
    end = masked.slice(0, action.index).replace(/[，,；;。！!、\s]+$/, '').length;
  }
  const input = masked.slice(0, end);
  let start = 0;
  for (const boundary of input.matchAll(/[，,；;。、\n\r]+|(?:以及|然后|并且|和|再|并|\s+)/g)) {
    const index = boundary.index!;
    const after = index + boundary[0].length;
    const part = text.slice(start, index);
    // A comma may be part of a registered material name (e.g. 1,2-…).
    if (/^[,，、]$/.test(boundary[0])) {
      const remainder = input.slice(start);
      const plain = stripPrefix(remainder.trimStart());
      const found = match(plain);
      if (found && remainder.length - plain.length + found.end > index - start) continue;
      // A list is a single field. Do not silently treat a second number
      // as another value for an ordinary quantity.
      if (found?.field.hint?.startsWith('整数列表') && /^\s*[+-]?\d/.test(input.slice(after))) continue;
    }
    if (!/[，,；;。、\n\r]/.test(boundary[0])) {
      // A space in “25 mL” or “P 03” belongs to the value. Split on a
      // conjunction or whitespace only when the next field is identifiable.
      const left = stripPrefix(part.trim());
      const first = match(left);
      if (!first || !readValue(left.slice(first.end), first.field)) continue;
      if (!match(stripPrefix(input.slice(after).trimStart()))) continue;
    }
    if (part.trim()) clause(part);
    start = after;
  }
  if (input.slice(start).trim()) clause(text.slice(start, end));
  if (intent && unclosed) problem = '请补全字段值两侧的引号。';
  return { assignments, intent, blocked, problem, unsafeValue: unsafeValue || unclosed };
}

export function parseAssignments(text: string, fields: FormInput[]): Record<string, string> {
  const { intent, problem, assignments } = analyze(text, fields);
  if (!intent) return {};
  if (problem) throw new Error(problem);
  return Object.fromEntries(assignments);
}

export function looksLikeAssignment(text: string, fields: FormInput[]): boolean {
  const { intent, blocked, assignments } = analyze(text, fields);
  // Keep mixed edits and negations local so they reach the clarification
  // prompt rather than falling through to the general chat service.
  return intent && (!blocked || assignments.size > 0);
}

// Verify each directly recognizable field even when the rest is free text.
export function verifyExtraction(text: string, fields: FormInput[], entries: Map<string, string>) {
  const { assignments, unsafeValue, problem } = analyze(text, fields);
  if (unsafeValue) return false;
  for (const [id, value] of assignments) if (entries.get(id) !== value) return false;
  return !!problem || !assignments.size || entries.size === assignments.size;
}
