import { allowRequest } from './access.mjs';
import { runEnterprise } from './enterprise-llm.mjs';
import { modelSessions } from './model-sessions.mjs';
import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const endpoint = '/__synapse/assistant';
const filename = 'Qwen3-1.7B-Q8_0.gguf';
const root = fileURLToPath(new URL('./', import.meta.url));
const modelPath = resolve(root, 'models', filename);
const tools = new Set([
  'molecule',
  'search',
  'candidates',
  'selected',
  'audit',
  'materials',
  'portfolio',
  'risk',
  'guide',
]);

function ready() {
  try {
    return (
      existsSync(resolve(root, 'node_modules/node-llama-cpp/package.json')) &&
      statSync(modelPath).size === 1834426016
    );
  } catch {
    return false;
  }
}
// Both browser and unattended review use this worker contract. Its process
// inherits only runtime paths, never model keys or the deployment manifest.
export function spawnLanguageWorker() {
  return fork(resolve(root, 'language-worker.mjs'), [], {
    execArgv: [],
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    env: {
      SystemRoot: process.env.SystemRoot,
      USERPROFILE: process.env.USERPROFILE,
      LOCALAPPDATA: process.env.LOCALAPPDATA,
      TEMP: process.env.TEMP,
      TMP: process.env.TMP,
      HOME: process.env.HOME,
      PATH: process.env.PATH,
      TMPDIR: process.env.TMPDIR,
    },
  });
}
export { ready as localModelReady, valid as validAssistantRequest };

function validForm(body) {
  if (body.history !== '' || body.choices.length) return false;
  try {
    const labels = JSON.parse(body.context);
    const keys = Object.keys(labels);
    return (
      keys.length > 0 &&
      keys.length <= 60 &&
      keys.every(
        (key, i) =>
          key === 'F' + (i + 1) &&
          typeof labels[key] === 'string' &&
          labels[key].trim() &&
          labels[key].length <= 120,
      )
    );
  } catch {
    return false;
  }
}
function validDecision({ context, choices, history, purpose }) {
  if (history !== '' || choices.length > 48) return false;
  const ids = new Set();
  for (const item of choices) {
    if (
      !item ||
      Object.keys(item).length !== 2 ||
      typeof item.id !== 'string' ||
      !/^[a-zA-Z][a-zA-Z0-9_]{0,31}$/.test(item.id) ||
      ids.has(item.id) ||
      typeof item.label !== 'string' ||
      !item.label.trim() ||
      item.label.length > 160
    )
      return false;
    ids.add(item.id);
  }
  try {
    const state = JSON.parse(context);
    if (typeof state.summary !== 'string') return false;
    if (purpose === 'council' && state.phase === 'design') {
      return (
        !choices.length &&
        (Object.keys(state).length === 2 ||
          (Object.keys(state).length === 3 && [2, 3, 4].includes(state.seatCount)))
      );
    }
    if (Object.keys(state).length !== 2) return false;
    if (purpose === 'council') {
      if (state.phase === 'retrospect' || state.phase === 'opening')
        return (
          choices.length >= 1 &&
          choices.length <= 4 &&
          choices.every((c) => ['Evidence', 'Materials', 'Steps', 'Alternate'].includes(c.id))
        );
      if (state.phase === 'independent')
        return choices.length > 0 && choices.every((c) => /^Path[1-5]$/.test(c.id));
      if (state.phase === 'ballot')
        return choices.length > 0 && choices.every((c) => /^Pick[A-H]$/.test(c.id));
      return (
        choices.length > 0 && ['propose', 'challenge', 'verify', 'respond', 'decide'].includes(state.phase)
      );
    }
    if (state.phase === 'author')
      return (
        choices.length >= 2 && choices.length <= 30 && choices.every((c) => /^Mix[0-5][0-5]$/.test(c.id))
      );
    if (state.phase === 'team') return choices.length > 0 && choices.every((c) => /^Squad[2-4]$/.test(c.id));
    if (state.phase === 'benchmark') return choices.length >= 2 && choices.every((c) => /^[A-D]$/.test(c.id));
    return choices.length > 0 && ['plan', 'review', 'recommend'].includes(state.phase);
  } catch {
    return false;
  }
}
function valid(body) {
  const text = (s, max) => typeof s === 'string' && s.length <= max;
  return (
    body &&
    typeof body === 'object' &&
    !Array.isArray(body) &&
    Object.keys(body).every((k) => ['question', 'context', 'history', 'choices', 'purpose'].includes(k)) &&
    (body.purpose === undefined || ['mission', 'form', 'study', 'council'].includes(body.purpose)) &&
    text(body.question, 2000) &&
    body.question.trim() &&
    text(body.history, 3000) &&
    text(body.context, 3600) &&
    Array.isArray(body.choices) &&
    (['study', 'council'].includes(body.purpose)
      ? validDecision(body)
      : body.choices.length <= 12 && body.choices.every((c) => c && tools.has(c.id) && text(c.label, 90))) &&
    (body.purpose !== 'form' || validForm(body))
  );
}

function mount(server) {
  const sessions = modelSessions(server, process.env, Date.now, ready);
  const inflight = new Set();
  function availability({ config, requested, item, expired }) {
    if (expired) return { available: false, provider: 'unavailable', model: '', local: false, expired: true };
    if (['deepseek', 'compatible', 'deepseek-cloud'].includes(requested)) {
      const model = item ? config.model : requested === 'compatible' ? '兼容模型' : 'DeepSeek';
      return { available: config.provider === requested, provider: requested, model, local: false };
    }
    if (config.provider === 'local')
      return { available: ready(), provider: 'local', model: 'Qwen3 1.7B', local: true };
    return { available: false, provider: 'unavailable', model: '', local: false };
  }
  async function enterprise(config, body, res, lifetime) {
    const label = config.provider === 'deepseek-cloud' ? 'DeepSeek 官方服务' : '内网模型';
    const controller = new AbortController();
    const { signal } = controller;
    inflight.add(controller);
    const timer = setTimeout(() => controller.abort(), 90000);
    const emit = (type, text = '') => {
      if (!res.destroyed && !res.writableEnded) res.write(JSON.stringify({ type, text }) + '\n');
    };
    const cancel = () => controller.abort();
    const end = () => {
      clearTimeout(timer);
      inflight.delete(controller);
      lifetime?.removeEventListener('abort', cancel);
      res.removeListener('close', cancel);
      if (!res.destroyed && !res.writableEnded) res.end();
    };
    signal.addEventListener(
      'abort',
      () => {
        emit('error', label + '请求已取消或超时。');
        end();
      },
      { once: true },
    );
    lifetime?.addEventListener('abort', cancel, { once: true });
    res.once('close', cancel);
    emit('status', '正在连接' + label);
    try {
      await runEnterprise(config, body, signal, emit);
      if (!signal.aborted) emit('done');
    } catch {
      // Upstream messages may include deployment URLs, credentials or data.
      if (!signal.aborted) emit('error', label + '未能完成回答，请检查模型设置或使用工作台工具。');
    } finally {
      end();
    }
  }
  let child = null,
    flight = null,
    timeout,
    idle;
  function shutdown() {
    clearTimeout(idle);
    const target = child;
    child = null;
    if (target) target.kill();
  }
  function finish(error) {
    if (!flight) return;
    const { res, lifetime, revoke } = flight;
    lifetime?.removeEventListener('abort', revoke);
    flight = null;
    clearTimeout(timeout);
    if (!res.destroyed && !res.writableEnded) {
      if (error) res.write(JSON.stringify({ type: 'error', text: error }) + '\n');
      res.end();
    }
    clearTimeout(idle);
    idle = setTimeout(shutdown, 240000);
    idle.unref();
  }
  function spawn() {
    const worker = spawnLanguageWorker();
    child = worker;
    worker.on('message', ({ id, type, text }) => {
      if (!flight || flight.id !== id) return;
      if (!flight.res.destroyed) flight.res.write(JSON.stringify({ type, text }) + '\n');
      if (type === 'done' || type === 'error') finish();
    });
    const exited = () => {
      if (child !== worker) return;
      child = null;
      finish('本机模型进程已退出，可重试或使用工作台工具。');
    };
    worker.once('exit', exited);
    worker.once('error', exited);
    return worker;
  }
  server.httpServer?.once('close', () => {
    for (const controller of inflight) controller.abort();
    finish('服务已关闭。');
    shutdown();
  });
  server.middlewares.use(async (req, res, next) => {
    const settings = req.url === endpoint + '/settings';
    if (!settings && req.url !== endpoint) return next();
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    const reject = (code) => {
      res.statusCode = code;
      res.end('{}');
    };
    if (!allowRequest(req, server.trustedOrigin)) return reject(403);
    if (settings) return sessions.settings(req, res);
    const selection = sessions.read(req);
    const { config, item } = selection;
    const slot = req.headers['x-synapse-seat'];
    const pool = req.headers['x-synapse-pool'];
    if (pool && !slot) return reject(409);
    if (selection.mismatch || (slot && (!item || item.binding !== req.headers['x-synapse-binding'])))
      return reject(409);
    if (slot && req.headers['x-synapse-model'] !== config.model) return reject(409);
    const state = availability(selection);
    if (req.method === 'GET') return res.end(JSON.stringify(state));
    if (req.method !== 'POST') return reject(405);
    if (selection.expired) return reject(409);
    if (!state.available) return reject(503);
    if (req.headers['x-synapse-llm'] && req.headers['x-synapse-llm'] !== config.provider) return reject(409);
    if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) return reject(415);
    let body;
    try {
      let data = '';
      req.setEncoding('utf8');
      for await (const chunk of req) {
        data += chunk;
        if (data.length > 32768) return reject(413);
      }
      body = JSON.parse(data);
    } catch {
      return reject(400);
    }
    if (!valid(body)) return reject(400);
    if (slot && !['study', 'council'].includes(body.purpose)) return reject(403);
    if (body.purpose === 'study' || body.purpose === 'council') {
      const { phase, seatCount } = JSON.parse(body.context);
      if (phase === 'opening' || (phase === 'retrospect' && !pool)) return reject(403);
      if (!slot && (seatCount !== undefined || ['independent', 'ballot'].includes(phase))) return reject(409);
      if (phase === 'team' || phase === 'benchmark' || phase === 'author') {
        if (!pool || slot !== 'R1') return reject(403);
      } else if (slot && body.purpose === 'study' && (slot !== 'R1' || phase !== 'review'))
        return reject(403);
      if (slot && phase === 'design' && (slot !== 'R1' || seatCount === undefined)) return reject(403);
    }
    if (['form', 'study', 'council'].includes(body.purpose) && config.provider === 'deepseek-cloud')
      return reject(403);
    if (sessions.read(req).config !== config) return reject(409);
    if (config.provider === 'local' ? flight : inflight.size >= 4) return reject(429);
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Synapse-LLM', config.provider);
    if (slot) res.setHeader('X-Synapse-Binding', item.binding);
    const lifetime = item?.lifetime.signal;
    if (config.provider !== 'local')
      return enterprise(
        config,
        { ...body, choices: body.choices.map(({ id, label }) => ({ id, label })) },
        res,
        lifetime,
      );
    clearTimeout(idle);
    res.write(JSON.stringify({ type: 'status', text: child ? '正在整理上下文' : '正在加载本机模型' }) + '\n');
    const id = randomUUID();
    const revoke = () => {
      if (flight?.id !== id) return;
      if (child?.connected) child.send({ id, type: 'cancel' });
      finish('模型连接已失效。');
    };
    lifetime?.addEventListener('abort', revoke, { once: true });
    flight = { id, res, lifetime, revoke };
    timeout = setTimeout(() => {
      if (flight?.id === id) {
        finish('回答超时，请缩短问题后重试。');
        shutdown();
      }
    }, 90000);
    res.on('close', () => {
      if (flight?.id === id && child?.connected) child.send({ id, type: 'cancel' });
    });
    try {
      (child ?? spawn()).send({
        id,
        type: 'ask',
        plan: body.purpose === 'mission',
        form: body.purpose === 'form',
        study: body.purpose === 'study',
        council: body.purpose === 'council',
        question: body.question,
        context: body.context,
        history: body.history,
        choices: body.choices.map(({ id, label }) => ({ id, label })),
      });
    } catch {
      finish('本机模型暂不可用。');
      shutdown();
    }
  });
}

export default function assistant() {
  return { name: 'synapse-local-assistant', configureServer: mount, configurePreviewServer: mount };
}
