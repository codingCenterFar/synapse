import { allowRequest } from './access.mjs';
import { runEnterprise } from './enterprise-llm.mjs';
import { modelSessions } from './model-sessions.mjs';
import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

const endpoint = '/__synapse/assistant';
const filename = 'Qwen3-1.7B-Q8_0.gguf';
const root = resolve(process.cwd(), 'server');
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
function valid(body) {
  const text = (s, max) => typeof s === 'string' && s.length <= max;
  return (
    body &&
    typeof body === 'object' &&
    !Array.isArray(body) &&
    Object.keys(body).every((k) => ['question', 'context', 'history', 'choices', 'purpose'].includes(k)) &&
    (body.purpose === undefined || body.purpose === 'mission') &&
    text(body.question, 2000) &&
    body.question.trim() &&
    text(body.history, 3000) &&
    text(body.context, 3600) &&
    Array.isArray(body.choices) &&
    body.choices.length <= 12 &&
    body.choices.every((c) => c && tools.has(c.id) && text(c.label, 90))
  );
}

function mount(server) {
  const sessions = modelSessions(server, process.env);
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
  async function enterprise(config, body, res) {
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
    const { res } = flight;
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
    const worker = fork(resolve(root, 'language-worker.mjs'), [], {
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
    const { config } = selection;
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
    if (sessions.read(req).config !== config) return reject(409);
    if (config.provider === 'local' ? flight : inflight.size >= 4) return reject(429);
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Synapse-LLM', config.provider);
    if (config.provider !== 'local')
      return enterprise(
        config,
        { ...body, choices: body.choices.map(({ id, label }) => ({ id, label })) },
        res,
      );
    clearTimeout(idle);
    res.write(JSON.stringify({ type: 'status', text: child ? '正在整理上下文' : '正在加载本机模型' }) + '\n');
    const id = randomUUID();
    flight = { id, res };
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
