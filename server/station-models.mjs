// Dedicated service-owned review connections. No HTTP entrypoint, user
// session, tab setting, public cloud provider or dynamic destination.
import { randomUUID } from 'node:crypto';
import { constants, closeSync, fstatSync, lstatSync, openSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { localModelReady, spawnLanguageWorker, validAssistantRequest } from './assistant.mjs';
import { languageConfig, runEnterprise, stationCompletion } from './enterprise-llm.mjs';
import { seminarTurn } from './seminar-model.mjs';
import { allowedIntranetUrls, deploymentIdentity } from './model-sessions.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const skills = ['planning', 'reasoning', 'literature', 'materials', 'process', 'review'];
const localName = 'Qwen3 1.7B';
const maxFile = 64 * 1024;
const permittedFields = new Set(['id', 'provider', 'model', 'baseUrl', 'apiKeyEnv', 'skills']);
const unsafe =
  /(?:https?|ftp|file):\/\/|(?:api[-_ ]?key|password|authorization|token|secret|cookie)\s*[:=：]|(?:bearer|token)\s+\S+|sk-[a-z0-9_-]{10,}|SYNAPSE_STATION_KEY_|(?:^|[^\d])(?:\d{1,3}\.){3}\d{1,3}(?:$|[^\d])/i;
function ensure(ok) {
  if (!ok) throw Error('invalid');
}

function readExternal(path) {
  ensure(isAbsolute(path));
  const delta = relative(root, realpathSync(path));
  ensure(isAbsolute(delta) || delta === '..' || delta.startsWith('..' + sep));
  const before = lstatSync(path);
  ensure(before.isFile() && !before.isSymbolicLink() && before.size <= maxFile);
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const after = fstatSync(fd);
    ensure(after.isFile() && after.dev === before.dev && after.ino === before.ino && after.size <= maxFile);
    const bytes = readFileSync(fd);
    ensure(bytes.byteLength <= maxFile);
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } finally {
    closeSync(fd);
  }
}
function configuration(env) {
  const inline = env.SYNAPSE_STATION_MODELS;
  const file = env.SYNAPSE_STATION_MODELS_FILE;
  if (inline === undefined && file === undefined)
    return localModelReady() ? [{ provider: 'local', id: 'S1' }] : [];
  ensure(inline === undefined || file === undefined);
  const raw = file === undefined ? inline : readExternal(file);
  ensure(typeof raw === 'string' && Buffer.byteLength(raw) <= maxFile);
  const rows = JSON.parse(raw);
  ensure(Array.isArray(rows) && rows.length >= 1 && rows.length <= 8);
  return rows;
}

function connection(row, env, allowlist) {
  if (row.provider === 'local') {
    ensure(
      localModelReady() &&
        (row.model === undefined || row.model === localName) &&
        row.baseUrl === undefined &&
        row.apiKeyEnv === undefined,
    );
    return { provider: 'local', model: localName };
  }
  ensure(row.provider === 'compatible' && typeof row.baseUrl === 'string' && typeof row.model === 'string');
  ensure(!allowlist || allowlist.includes(row.baseUrl.trim()));
  let key = '';
  if (row.apiKeyEnv !== undefined) {
    ensure(typeof row.apiKeyEnv === 'string' && /^SYNAPSE_STATION_KEY_[A-Z0-9_]{1,80}$/.test(row.apiKeyEnv));
    ensure(Object.hasOwn(env, row.apiKeyEnv));
    key = env[row.apiKeyEnv];
    ensure(typeof key === 'string' && key.length > 0);
  }
  const config = languageConfig({
    SYNAPSE_LLM_PROVIDER: 'compatible',
    SYNAPSE_LLM_BASE_URL: row.baseUrl,
    SYNAPSE_LLM_MODEL: row.model,
    SYNAPSE_LLM_API_KEY: key,
  });
  ensure(config.provider === 'compatible');
  return config;
}
function privateText(text, table) {
  if (typeof text !== 'string' || text.includes('://') || unsafe.test(text)) return true;
  const lowered = text.toLowerCase();
  for (const { config } of table.values()) {
    for (const s of [config.host, config.key]) {
      if (s && (s.toLowerCase() === lowered || (s.length >= 5 && lowered.includes(s.toLowerCase()))))
        return true;
    }
  }
  return false;
}
function configure(env) {
  const table = new Map();
  const ids = new Set();
  try {
    const allowlist = allowedIntranetUrls(env);
    for (const [index, row] of configuration(env).entries()) {
      ensure(
        row &&
          typeof row === 'object' &&
          !Array.isArray(row) &&
          Object.keys(row).every((k) => permittedFields.has(k)),
      );
      const id = row.id === undefined ? 'S' + (index + 1) : row.id;
      const tags = row.skills === undefined ? skills : row.skills;
      ensure(typeof id === 'string' && /^S[1-8]$/.test(id) && !table.has(id));
      ensure(
        Array.isArray(tags) &&
          tags.length > 0 &&
          tags.length <= skills.length &&
          tags.every((t) => skills.includes(t)) &&
          new Set(tags).size === tags.length,
      );
      const config = connection(row, env, allowlist);
      const { profileId } = deploymentIdentity(config);
      ensure(!ids.has(profileId));
      ids.add(profileId);
      const member = { id, model: config.model, provider: config.provider, profileId, skills: [...tags] };
      table.set(id, { member, config, tail: Promise.resolve() });
    }
    for (const { member } of table.values()) ensure(!privateText(member.model, table));
  } catch {
    throw Error('常驻模型池配置无效，请检查专用密钥引用、内网地址、部署和能力标签。');
  }
  return table;
}

// One isolated, lazy Qwen process per station. Aborting a turn retires this
// worker so a late IPC reply cannot enter a subsequent review.
function localChannel() {
  let child, idle;
  function close() {
    clearTimeout(idle);
    const current = child;
    child = undefined;
    current?.kill();
  }
  function run(body, signal, emit) {
    signal.throwIfAborted();
    clearTimeout(idle);
    if (!child?.connected) {
      const started = spawnLanguageWorker();
      child = started;
      const lost = () => {
        if (child === started) child = undefined;
      };
      started.once('error', lost);
      started.once('exit', lost);
    }
    const worker = child,
      id = randomUUID();
    return new Promise((resolve, reject) => {
      function finish(ok) {
        signal.removeEventListener('abort', failed);
        worker.off('message', receive);
        worker.off('exit', failed);
        worker.off('error', failed);
        if (!ok) {
          close();
          reject(Error('worker'));
          return;
        }
        idle = setTimeout(close, 240000);
        idle.unref();
        resolve();
      }
      const failed = () => finish(false);
      function receive(event) {
        if (event.id !== id) return;
        if (event.type === 'done' || event.type === 'error') return finish(event.type === 'done');
        emit(event.type, event.text);
      }
      worker.on('message', receive);
      worker.once('exit', failed);
      worker.once('error', failed);
      signal.addEventListener('abort', failed, { once: true });
      try {
        worker.send({ ...body, id, type: 'ask', council: true });
      } catch {
        failed();
      }
    });
  }
  return { run, close };
}

function prompt(query, table) {
  ensure(
    query &&
      typeof query === 'object' &&
      !Array.isArray(query) &&
      Object.keys(query).every((k) => ['phase', 'question', 'summary', 'choices'].includes(k)),
  );
  ensure(query.phase === undefined || query.phase === 'retrospect' || query.phase === 'opening');
  const { question, summary, choices } = query;
  ensure(!privateText(question, table) && !privateText(summary, table) && summary.trim());
  ensure(Array.isArray(choices) && choices.length > 0 && choices.length <= 4);
  const body = {
    purpose: 'council',
    question,
    history: '',
    context: JSON.stringify({ phase: query.phase ?? 'retrospect', summary }),
    choices: choices.map((c) => {
      ensure(c && Object.keys(c).length === 2 && !privateText(c.label, table));
      return { id: c.id, label: c.label };
    }),
  };
  ensure(validAssistantRequest(body));
  return body;
}
function cancellation() {
  const error = Error('常驻复盘已取消。');
  error.name = 'AbortError';
  return error;
}

export function createStationModels({ env = process.env } = {}) {
  const table = configure(env);
  const lifetime = new AbortController();
  const local = localChannel();
  const list = () => [...table.values()].map(({ member }) => ({ ...member, skills: [...member.skills] }));
  async function schedule(id, query, signal, discussion) {
    if (lifetime.signal.aborted || signal?.aborted) throw cancellation();
    const lane = table.get(id);
    if (!lane || (discussion && lane.config.provider !== 'compatible'))
      throw Error('指定的常驻模型不可用，请检查成员配置。');
    let body;
    try {
      body = discussion ? seminarTurn(id, query, (s) => privateText(s, table)) : prompt(query, table);
    } catch {
      throw Error(discussion ? '研讨资料、角色或引用不符合要求。' : '常驻复盘材料或候选方向无效。');
    }
    const timeout = AbortSignal.timeout(90000);
    const request = AbortSignal.any([lifetime.signal, timeout, ...(signal ? [signal] : [])]);
    const run = async () => {
      request.throwIfAborted();
      if (discussion) {
        const reply = await stationCompletion(lane.config, body.messages, request);
        request.throwIfAborted();
        return body.read(reply);
      }
      // Both providers validate with councilReply. Read one structured event
      // and project only the choice and the checked opinion to the scheduler.
      const responses = [];
      const emit = (type, text) => {
        if (type === 'council') responses.push(text);
      };
      if (lane.config.provider === 'local') await local.run(body, request, emit);
      else await runEnterprise(lane.config, body, request, emit);
      request.throwIfAborted();
      ensure(responses.length === 1);
      const { choice, text, withheld } = JSON.parse(responses[0]);
      ensure(
        body.choices.some((c) => c.id === choice) &&
          !privateText(text, table) &&
          text.trim() &&
          text.length <= 160,
      );
      return { choice, text, ...(withheld === true ? { withheld: true } : {}) };
    };
    // Different deployments may deliberate concurrently. One deployment
    // processes turns in order, including when multiple watches are due.
    const task = lane.tail.then(run);
    lane.tail = task.then(
      () => {},
      () => {},
    );
    let onAbort;
    const aborted = new Promise((_, reject) => {
      onAbort = () => reject(cancellation());
      request.addEventListener('abort', onAbort, { once: true });
    });
    try {
      return await Promise.race([task, aborted]);
    } catch {
      if (signal?.aborted || lifetime.signal.aborted) throw cancellation();
      if (timeout.aborted)
        throw Error(id + (discussion ? ' 研讨超时，请稍后重试。' : ' 常驻复盘超时，请稍后重试。'));
      if (discussion) throw Error(id + ' 研讨响应或证据未通过校验，请检查模型服务与引用。');
      throw Error(id + ' 未能提供可验算的复盘结果，请检查服务连接。');
    } finally {
      request.removeEventListener('abort', onAbort);
    }
  }
  function close() {
    lifetime.abort();
    local.close();
    table.clear();
  }
  return {
    list,
    review: (id, query, signal) => schedule(id, query, signal, false),
    discuss: (id, query, signal) => schedule(id, query, signal, true),
    close,
  };
}
