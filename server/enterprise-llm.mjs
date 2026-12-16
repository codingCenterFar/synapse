import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { request as http } from 'node:http';
import { request as https } from 'node:https';
import { chatPrompt, preferencePrompt, systemFor, toolPrompt } from './assistant-prompts.mjs';

// Only an administrator can select the upstream. Never pass an endpoint,
// credentials, headers, remote errors or the deployed model ID to the UI.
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

export function languageConfig(env) {
  const provider = (env.SYNAPSE_LLM_PROVIDER || 'local').trim().toLowerCase();
  if (provider === 'local') return { provider };
  const invalid = { provider: 'unavailable' };
  if (provider !== 'deepseek') return invalid;
  const model = env.SYNAPSE_LLM_MODEL?.trim();
  const key = env.SYNAPSE_LLM_API_KEY ?? '';
  const raw = env.SYNAPSE_LLM_BASE_URL?.trim();
  if (
    !raw ||
    raw.length > 1024 ||
    !model ||
    !/^[A-Za-z0-9][A-Za-z0-9_./:+-]{0,199}$/.test(model) ||
    !/^[!-~]{0,2048}$/.test(key) ||
    /[\s?#\\]/.test(raw)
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
  if (isIP(host) && !privateAddress(host)) return invalid;
  let path = url.pathname.replace(/\/+$/, '') || '/v1';
  if (!path.endsWith('/chat/completions')) path += '/chat/completions';
  return { provider, model, key, url, host, path };
}

// Pin the selected private address for all calls belonging to a turn.
// Refuse mixed private/public DNS answers instead of trying other addresses.
export async function resolvePrivate(host, resolve = lookup) {
  if (host === 'localhost') return '127.0.0.1';
  const records = isIP(host) ? [{ address: host }] : await resolve(host, { all: true, verbatim: true });
  if (!records.length || records.some((r) => !privateAddress(r.address)))
    throw new Error('Invalid intranet host');
  return (records.find((r) => isIP(r.address) === 4) ?? records[0]).address;
}

function connect({ url, key, host, path, model }, address, messages, stream, signal) {
  const secure = url.protocol === 'https:';
  const body = JSON.stringify({ model, messages, stream, max_tokens: stream ? 1536 : 512 });
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const request = (secure ? https : http)(
      {
        hostname: address,
        port: url.port || (secure ? 443 : 80),
        path,
        method: 'POST',
        signal,
        // No redirects, proxy agents, forwarded cookies or unverified TLS.
        agent: false,
        ...(secure ? { servername: isIP(host) ? '' : host, rejectUnauthorized: true } : {}),
        headers: {
          Host: url.host,
          Accept: stream ? 'text/event-stream, application/json' : 'application/json',
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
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
    if (typeof part !== 'string' || raw.length + part.length > 16384) throw new Error('Invalid response');
    raw += part;
    const text = raw
      .replace(/<think\b[^>]*>[\s\S]*?(?:<\/think\s*>|$)/gi, '')
      .replace(/<(?:(?:t|th|thi|thin)|think(?:\s[^>]*)?)?$/i, '');
    if (final && !text.trim()) throw new Error('Empty answer');
    const lower = text.toLowerCase();
    let end = text.length;
    for (const value of hidden) {
      if (lower.includes(value)) throw new Error('Private output');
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

async function completion(config, address, messages, signal, output) {
  const response = await connect(config, address, messages, !!output, signal);
  const type = (response.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
  if (response.statusCode !== 200 || !['application/json', 'text/event-stream'].includes(type)) {
    response.destroy();
    throw new Error('Intranet service unavailable');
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
    const packet = JSON.parse(data);
    if (packet.error || !Array.isArray(packet.choices)) throw new Error('Invalid completion');
    const choice = packet.choices[0];
    if (!choice) return;
    if (choice.finish_reason && choice.finish_reason !== 'stop') throw new Error('Incomplete answer');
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
    if (bytes > 1024 * 1024) throw new Error('Oversized completion');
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
    if (!finished) throw new Error('Interrupted stream');
  }
  push('', true);
  return answer.trim();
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

export async function runEnterprise(config, body, signal, emit) {
  const address = await resolvePrivate(config.host);
  const { question, history, context, choices } = body;
  const ask = (system, user, stream) =>
    completion(
      config,
      address,
      [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      signal,
      stream,
    );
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
  emit('status', '内网模型正在回答');
  await ask(systemFor(context), chatPrompt(context, history, question), (delta) => emit('delta', delta));
}
