import { allowRequest } from './access.mjs';
import { languageConfig, runEnterprise } from './enterprise-llm.mjs';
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
  const config = languageConfig(process.env);
  const enterpriseRequested = process.env.SYNAPSE_LLM_PROVIDER?.trim().toLowerCase() === 'deepseek';
  const inflight = new Set();
  function availability() {
    if (enterpriseRequested)
      return {
        available: config.provider === 'deepseek',
        provider: 'deepseek',
        model: 'DeepSeek',
        local: false,
      };
    if (config.provider === 'local')
      return { available: ready(), provider: 'local', model: 'Qwen3 1.7B', local: true };
    return { available: false, provider: 'unavailable', model: '', local: false };
  }
  async function enterprise(body, res) {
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
        emit('error', '内网模型请求已取消或超时。');
        end();
      },
      { once: true },
    );
    res.once('close', cancel);
    emit('status', '正在连接内网模型');
    try {
      await runEnterprise(config, body, signal, emit);
      if (!signal.aborted) emit('done');
    } catch {
      // Upstream messages may include deployment URLs, credentials or data.
      if (!signal.aborted) emit('error', '内网模型未能完成回答。请检查内网服务或使用工作台工具。');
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
    if (req.url !== endpoint) return next();
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    const reject = (code) => {
      res.statusCode = code;
      res.end('{}');
    };
    if (!allowRequest(req, server.trustedOrigin)) return reject(403);
    if (req.method === 'GET') return res.end(JSON.stringify(availability()));
    if (req.method !== 'POST') return reject(405);
    if (!availability().available) return reject(503);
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
    if (flight || inflight.size >= 4) return reject(429);
    clearTimeout(idle);
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Synapse-LLM', config.provider);
    if (config.provider === 'deepseek')
      return enterprise({ ...body, choices: body.choices.map(({ id, label }) => ({ id, label })) }, res);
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
