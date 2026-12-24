import dns from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import http from 'node:http';
import https from 'node:https';
import {
  formPrompt,
  formMessage,
  chatPrompt,
  preferencePrompt,
  studyTurn,
  councilTurn,
  councilReply,
  systemFor,
  toolPrompt,
} from './assistant-prompts.mjs';

class LanguageError extends Error {
  constructor(code) {
    super('Language service unavailable');
    this.code = code;
  }
}

const permitted = new BlockList();
for (const [ip, bits] of [
  ['127.0.0.0', 8],
  ['10.0.0.0', 8],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
])
  permitted.addSubnet(ip, bits);
permitted.addAddress('::1', 'ipv6');
permitted.addSubnet('fc00::', 7, 'ipv6');
function privateAddress(ip) {
  return Boolean(isIP(ip)) && permitted.check(ip, isIP(ip) === 6 ? 'ipv6' : 'ipv4');
}

// Public cloud replies must resolve exclusively to global unicast addresses.
// In particular, never allow link-local, shared, mapped or transition addresses.
const special = new BlockList();
for (const [ip, bits] of [
  ['0.0.0.0', 8],
  ['100.64.0.0', 10],
  ['169.254.0.0', 16],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3],
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
])
  special.addSubnet(ip, bits, isIP(ip) === 6 ? 'ipv6' : 'ipv4');
const unicastV6 = new BlockList();
unicastV6.addSubnet('2000::', 3, 'ipv6');
function publicAddress(ip) {
  const family = isIP(ip);
  if (!family || ip.includes('%') || privateAddress(ip)) return false;
  if (family === 4) return !special.check(ip);
  return unicastV6.check(ip, 'ipv6') && !special.check(ip, 'ipv6');
}

export function languageConfig(env) {
  const invalid = { provider: 'unavailable' };
  const selection = env.SYNAPSE_LLM_PROVIDER || 'local';
  if (typeof selection !== 'string') return invalid;
  const provider = selection.trim().toLowerCase();
  if (provider === 'local') return { provider };
  if (!['deepseek', 'compatible', 'deepseek-cloud'].includes(provider)) return invalid;
  if (typeof env.SYNAPSE_LLM_MODEL !== 'string' || typeof env.SYNAPSE_LLM_BASE_URL !== 'string')
    return invalid;
  const model = env.SYNAPSE_LLM_MODEL.trim();
  const key = env.SYNAPSE_LLM_API_KEY ?? '';
  const raw = env.SYNAPSE_LLM_BASE_URL.trim();
  if (
    !raw ||
    raw.length > 1024 ||
    !model ||
    !/^[A-Za-z0-9][A-Za-z0-9_./:+-]{0,199}$/.test(model) ||
    typeof key !== 'string' ||
    !/^[!-~]{0,2048}$/.test(key) ||
    /[\s?#\\\x00-\x1f\x7f]/.test(raw)
  )
    return invalid;
  let url;
  try {
    url = new URL(raw);
  } catch {
    return invalid;
  }
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    !url.hostname ||
    url.port === '0' ||
    url.hostname.endsWith('.')
  )
    return invalid;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  let path = url.pathname.replace(/\/+$/, '');
  if (provider === 'deepseek-cloud') {
    // Check the original text too, before URL normalization can erase dot segments.
    const official = /^https:\/\/api\.deepseek\.com(?::443)?(\/.*)?$/i.exec(raw);
    if (!key || !official || !/^(?:\/v1)?(?:\/chat\/completions)?\/?$/.test(official[1] ?? ''))
      return invalid;
  } else {
    if (isIP(host) && !privateAddress(host)) return invalid;
    path ||= '/v1';
  }
  if (!path.endsWith('/chat/completions')) path += '/chat/completions';
  return { provider, model, key, url, host, path };
}

// Pin one address for the whole turn. A single disallowed answer blocks the request.
async function resolveAddress(host, allowed, resolve) {
  const records = isIP(host) ? [{ address: host }] : await resolve(host, { all: true, verbatim: true });
  if (!records.length || records.some((r) => !allowed(r.address))) throw new LanguageError('restricted');
  return (records.find((r) => isIP(r.address) === 4) ?? records[0]).address;
}

export async function resolvePrivate(host, resolve = dns.lookup) {
  if (host === 'localhost') return '127.0.0.1';
  return resolveAddress(host, privateAddress, resolve);
}

async function destination(config, signal) {
  signal.throwIfAborted();
  if (!['deepseek', 'compatible', 'deepseek-cloud'].includes(config?.provider))
    throw new LanguageError('restricted');
  // OS lookup can outlast a cancelled probe. Never open a socket afterwards.
  let cancel;
  const aborted = new Promise((_, reject) => {
    cancel = () => reject(new LanguageError('timeout'));
    signal.addEventListener('abort', cancel, { once: true });
  });
  try {
    const lookup =
      config.provider === 'deepseek-cloud'
        ? resolveAddress(config.host, publicAddress, dns.lookup)
        : resolvePrivate(config.host);
    return await Promise.race([lookup, aborted]);
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

function connect({ url, key, host, path, model, provider }, address, messages, stream, signal, maxTokens) {
  const secure = url.protocol === 'https:';
  // The only GET supported here is the sibling OpenAI-compatible model
  // catalogue. Callers cannot choose another method or destination path.
  const catalogue = messages === undefined;
  const body = catalogue
    ? undefined
    : JSON.stringify({
        model,
        messages,
        stream,
        max_tokens: maxTokens ?? (stream ? 1536 : 512),
        ...(provider === 'deepseek-cloud' ? { thinking: { type: 'disabled' } } : {}),
      });
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const request = (secure ? https : http).request(
      {
        hostname: address,
        port: url.port || (secure ? 443 : 80),
        path: catalogue ? path.replace(/\/chat\/completions$/, '/models') : path,
        method: catalogue ? 'GET' : 'POST',
        signal,
        // No redirects, proxy agents, forwarded cookies or unverified TLS.
        agent: false,
        ...(secure
          ? { servername: isIP(host) ? '' : host, rejectUnauthorized: true, minVersion: 'TLSv1.2' }
          : {}),
        headers: {
          Host: url.host,
          Accept: stream ? 'text/event-stream, application/json' : 'application/json',
          ...(body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {}),
          ...(key ? { Authorization: 'Bearer ' + key } : {}),
        },
      },
      resolve,
    );
    request.once('error', reject);
    request.end(body);
  });
}

// Gate partial tags and partial secrets at chunk boundaries. DeepSeek's
// separate reasoning_content field is never read or forwarded.
function visibleOutput(config, address, emit) {
  const hidden = [...new Set([config.key, config.host, address].filter(Boolean).map((s) => s.toLowerCase()))];
  let raw = '',
    sent = 0;
  return (part, final = false) => {
    if (typeof part !== 'string' || raw.length + part.length > 16384) throw new LanguageError('format');
    raw += part;
    const text = raw
      .replace(/<think\b[^>]*>[\s\S]*?(?:<\/think\s*>|$)/gi, '')
      .replace(/<(?:(?:t|th|thi|thin)|think(?:\s[^>]*)?)?$/i, '');
    if (final && !text.trim()) throw new LanguageError('format');
    const lower = text.toLowerCase();
    let end = text.length;
    for (const value of hidden) {
      if (lower.includes(value)) throw new LanguageError('format');
      if (final) continue;
      let n = Math.min(value.length - 1, text.length);
      while (n > 0 && !lower.endsWith(value.slice(0, n))) n--;
      end = Math.min(end, text.length - n);
    }
    if (end > sent) {
      emit(text.slice(sent, end));
      sent = end;
    }
  };
}

function statusCode(status) {
  if (status === 401 || status === 403) return 'auth';
  if (status === 402 || status === 429) return 'rate';
  if (status === 408 || status === 504) return 'timeout';
  if (status >= 300 && status < 400) return 'restricted';
  if ([400, 404, 422].includes(status)) return 'model';
  return status >= 500 ? 'network' : 'format';
}

// Never serialize the catalogue itself. Gateways can include owner names,
// operational details and even request metadata in these records.
function chatModel(row, config, address) {
  const id = typeof row === 'string' ? row : (row?.id ?? row?.model ?? row?.name);
  if (
    typeof id !== 'string' ||
    !/^[A-Za-z0-9][A-Za-z0-9_./:+-]{0,199}$/.test(id) ||
    id.includes('://') ||
    /^sk-[a-z0-9_-]{10,}$/i.test(id) ||
    row?.capabilities?.chat === false
  )
    return;
  const value = id.toLowerCase();
  for (const secret of [config.key, config.host, address]) {
    const part = secret?.toLowerCase();
    if (part && (value === part || (part.length >= 5 && value.includes(part)))) return;
  }
  const other =
    /(?:^|[._/:+-])(?:embeddings?|embed|rerank(?:er)?|whisper|tts|asr|dall-e|stable-diffusion|text-to-(?:image|speech))(?:[._/:+-]|$)/i;
  if (other.test(id) || [row?.type, row?.task].some((x) => typeof x === 'string' && other.test(x))) return;
  return id;
}

async function discoveryJson(response, signal) {
  if (response.statusCode !== 200) {
    response.destroy();
    if ([400, 404, 405, 422, 501].includes(response.statusCode)) return;
    throw new LanguageError(statusCode(response.statusCode));
  }
  if (!/^application\/json(?:;|$)/i.test(response.headers['content-type'] ?? '')) {
    response.destroy();
    return;
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response) {
    bytes += chunk.length;
    if (bytes > 1024 * 1024) throw new LanguageError('format');
    chunks.push(chunk);
  }
  signal.throwIfAborted();
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new LanguageError('format');
  }
}

/** Resolve once, including for the optional default-model probe. Never send
 * a user prompt, follow redirects, persist a key or create a model session. */
export async function discoverLanguage(config, signal = AbortSignal.timeout(15000)) {
  if (config?.provider !== 'compatible') throw new LanguageError('restricted');
  const address = await destination(config, signal);
  const catalogue = await discoveryJson(await connect(config, address, undefined, false, signal), signal);
  const rows = Array.isArray(catalogue) ? catalogue : (catalogue?.data ?? catalogue?.models);
  if (Array.isArray(rows) && rows.length) {
    const models = new Set();
    for (const row of rows) {
      const id = chatModel(row, config, address);
      if (id) models.add(id);
      if (models.size === 128) break;
    }
    return [...models];
  }
  const messages = [{ role: 'user', content: 'Reply only OK.' }];
  const reply = await discoveryJson(
    await connect({ ...config, model: undefined }, address, messages, false, signal, 16),
    signal,
  );
  const model = !reply?.error && chatModel(reply?.model, config, address);
  return model ? [model] : [];
}

async function completion(config, address, messages, signal, output, maxTokens) {
  const response = await connect(config, address, messages, !!output, signal, maxTokens);
  const type = (response.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
  if (response.statusCode !== 200 || !['application/json', 'text/event-stream'].includes(type)) {
    response.destroy();
    throw new LanguageError(statusCode(response.statusCode));
  }
  let answer = '',
    buffer = '',
    bytes = 0,
    finished = false;
  const push = visibleOutput(config, address, (delta) => {
    answer += delta;
    output?.(delta);
  });
  function consume(data) {
    if (data === '[DONE]') {
      finished = true;
      return;
    }
    let packet;
    try {
      packet = JSON.parse(data);
    } catch {
      throw new LanguageError('format');
    }
    if (packet?.error || !Array.isArray(packet?.choices)) throw new LanguageError('format');
    const choice = packet.choices[0];
    if (!choice) return;
    if (choice.finish_reason && choice.finish_reason !== 'stop') throw new LanguageError('format');
    const content = choice.delta?.content ?? choice.message?.content;
    if (content != null) push(content);
    if (choice.finish_reason === 'stop') finished = true;
  }
  function line(value) {
    if (!value.startsWith('data:')) return;
    const data = value.slice(5).trim();
    if (data) consume(data);
  }
  response.setEncoding('utf8');
  for await (const chunk of response) {
    bytes += Buffer.byteLength(chunk);
    if (bytes > 1024 * 1024) throw new LanguageError('format');
    buffer += chunk;
    if (type === 'application/json') continue;
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const value of lines) line(value);
    if (finished) break;
  }
  signal.throwIfAborted();
  if (type === 'application/json') consume(buffer);
  else {
    if (!finished) line(buffer);
    if (!finished) throw new LanguageError('format');
  }
  push('', true);
  return answer.trim();
}

// Probes take no prompt or page context and return neither text nor upstream errors.
export async function probeLanguage(config, signal = AbortSignal.timeout(15000)) {
  try {
    const address = await destination(config, signal);
    await completion(config, address, [{ role: 'user', content: 'Reply only OK.' }], signal, undefined, 16);
    return true;
  } catch (error) {
    if (signal.aborted || ['ETIMEDOUT', 'ABORT_ERR'].includes(error?.code))
      throw new LanguageError('timeout');
    if (error instanceof LanguageError) throw error;
    throw new LanguageError('network');
  }
}

function decision(text, field) {
  // Accept bounded identifiers only. Generated text cannot specify arguments
  // or create executable commands, even when it looks like a tool call.
  try {
    const data = JSON.parse(
      text
        .replace(/^~~~json\s*([\s\S]*?)\s*~~~$/i, '$1')
        .replace(/^\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}$/i, '$1'),
    );
    if (data && Object.keys(data).length === 1 && typeof data[field] === 'string') return data[field];
  } catch {
    /* Some deployments emit just the label. */
  }
  return text;
}

// Separate transport for the station's source-grounded discussion. No
// browser purpose, tool invocation, public fallback or streamed partial JSON.
export async function stationCompletion(config, messages, signal) {
  if (config?.provider !== 'compatible') throw new LanguageError('restricted');
  const address = await destination(config, signal);
  const reply = await completion(config, address, messages, signal, undefined, 2048);
  signal.throwIfAborted();
  return reply;
}

// Structured pure-chemistry critique completion for Route Workbench (F5.2).
// Honors identical SSRF private/public IP checks and secret-redaction output gating.
export async function workbenchCompletion(config, messages, signal, maxTokens = 1600) {
  if (!['compatible', 'deepseek', 'deepseek-cloud'].includes(config?.provider)) {
    throw new LanguageError('restricted');
  }
  const address = await destination(config, signal);
  const reply = await completion(config, address, messages, signal, undefined, maxTokens);
  signal.throwIfAborted();
  return reply;
}

export async function runEnterprise(config, body, signal, emit) {
  if (['study', 'council'].includes(body.purpose) && config.provider === 'deepseek-cloud')
    throw new LanguageError('restricted');
  const address = await destination(config, signal);
  const { question, history, context, choices } = body;
  const ask = (system, user, stream, maxTokens) =>
    completion(
      config,
      address,
      [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      signal,
      stream,
      maxTokens,
    );
  if (body.purpose === 'council') {
    const turn = councilTurn(context, question, choices);
    emit('status', turn.status);
    const raw = await ask(turn.system, turn.user, undefined, turn.tokens);
    signal.throwIfAborted();
    emit('council', councilReply(raw, turn.phase, turn.choices, false, turn.recent, turn.seatCount));
    return;
  }
  if (body.purpose === 'study') {
    const { status, system, user } = studyTurn(context, question, choices);
    emit('status', status);
    const reply = await ask(system, user);
    // Require exactly one member. JSON.parse alone accepts duplicate keys
    // and the generic query classifier also accepts unquoted plain labels.
    const choice = /^\{\s*"choice"\s*:\s*"([a-zA-Z][a-zA-Z0-9_]{0,31})"\s*\}$/.exec(reply)?.[1];
    if (!choice || !choices.some((item) => item.id === choice)) throw new LanguageError('format');
    signal.throwIfAborted();
    emit('decision', choice);
    return;
  }
  if (body.purpose === 'form') {
    emit('status', '正在从原文识别字段');
    const reply = await ask(formPrompt, formMessage(context, question));
    emit('delta', reply);
    return;
  }
  if (body.purpose === 'mission') {
    emit('status', '正在识别研究偏好');
    const result = await ask(
      preferencePrompt + ' 只输出一个 JSON 对象 {"preference":"减少步骤"}，用对应的标签替换示例。',
      question,
    );
    const preference = decision(result, 'preference');
    const values = new Map([
      ['减少步骤', 'shortest'],
      ['容易采购', 'available'],
      ['综合评分', 'score'],
    ]);
    emit(
      'preference',
      values.get(preference) ??
        (['shortest', 'available', 'score'].includes(preference) ? preference : 'unknown'),
    );
    return;
  }
  if (choices.length) {
    emit('status', '正在识别问题');
    const result = await ask(
      toolPrompt + ' 仅返回 {"intent":"chat"} 或用下列最合适的查询 ID 代替 chat。',
      JSON.stringify({ choices, question }),
    );
    const intent = decision(result, 'intent');
    if (choices.some((c) => c.id === intent)) {
      emit('tool', intent);
      return;
    }
  }
  emit('status', config.provider === 'deepseek-cloud' ? 'DeepSeek 官方模型正在回答' : '内网模型正在回答');
  await ask(systemFor(context), chatPrompt(context, history, question), (delta) => emit('delta', delta));
}
