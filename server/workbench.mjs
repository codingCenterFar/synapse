import { existsSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { allowRequest } from './access.mjs';
import { clampWorkers, createPythonPool, PoolError } from './python-pool.mjs';
import { createWorkbenchStore, validWorkspaceId } from './workbench-store.mjs';
import { runWorkbenchCritique } from './workbench-critique.mjs';
import { runWorkbenchBatchCommand } from './workbench-batch.mjs';

const PREFIX = '/__synapse/workbench';
const dir = resolve(process.cwd(), 'server');
const python = resolve(dir, '.retro', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
const precheckScript = resolve(dir, 'retro/precheck.py');
const predictScript = resolve(dir, 'retro/predict.py');
const retroModelFiles = ['model.onnx', 'uspto_filter_model.onnx', 'uspto_templates.csv.gz', 'stock.smi'];

function validPrecheckBody(body) {
  if (!body || typeof body !== 'object') return false;
  if (!Array.isArray(body.molecules) || body.molecules.length > 250) return false;
  if (!Array.isArray(body.reactions) || body.reactions.length > 250) return false;
  if (body.blacklist !== undefined && (!Array.isArray(body.blacklist) || body.blacklist.length > 200)) return false;
  return true;
}

function validBridgeBody(body) {
  if (!body || typeof body !== 'object') return false;
  if (typeof body.downstream !== 'string' || !body.downstream.trim() || body.downstream.length > 4096) return false;
  if (body.upstreams !== undefined && (!Array.isArray(body.upstreams) || body.upstreams.length > 10)) return false;
  if (body.exclude !== undefined && (!Array.isArray(body.exclude) || body.exclude.length > 200)) return false;
  return true;
}

async function readJsonBody(req, maxBytes = 2 * 1024 * 1024) {
  let raw = '';
  req.setEncoding('utf8');
  for await (const chunk of req) {
    raw += chunk;
    if (Buffer.byteLength(raw, 'utf8') > maxBytes) {
      const err = new Error('请求体超出大小限制。');
      err.status = 413;
      throw err;
    }
  }
  try {
    return JSON.parse(raw || '{}');
  } catch {
    const err = new Error('JSON 格式无效。');
    err.status = 400;
    throw err;
  }
}

export function createWorkbenchHandler({
  pool,
  bridgePool,
  store,
  trustedOrigin,
  rdkitReady,
  bridgeReady,
  critiqueImpl = runWorkbenchCritique,
  batchImpl = runWorkbenchBatchCommand,
}) {
  return async function handleWorkbench(req, res, next) {
    const urlPath = (req.url || '').split('?')[0];
    if (!urlPath.startsWith(PREFIX)) return next();

    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    const reply = (code, data) => {
      if (res.destroyed || res.writableEnded) return;
      res.statusCode = code;
      res.end(JSON.stringify(data));
    };
    const fail = (code, error) => reply(code, { error });

    if (!allowRequest(req, trustedOrigin)) return fail(403, '仅限同源工作台调用。');

    const sub = urlPath.slice(PREFIX.length);

    if (sub === '/health' && req.method === 'GET') {
      return reply(200, {
        ok: true,
        rdkit: typeof rdkitReady === 'function' ? rdkitReady() : Boolean(pool),
        bridge: typeof bridgeReady === 'function' ? bridgeReady() : Boolean(bridgePool),
        storage: store ? store.driver : 'browser-only',
      });
    }

    if (sub === '/precheck') {
      if (req.method !== 'POST') return fail(405, '请求方式无效。');
      const hasRdkit = typeof rdkitReady === 'function' ? rdkitReady() : Boolean(pool);
      if (!pool || !hasRdkit) return fail(503, 'RDKit 预检环境未就绪，已降级为前端预检。');
      if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) {
        return fail(415, '需要 JSON 请求。');
      }
      let body;
      try {
        body = await readJsonBody(req, 512 * 1024);
      } catch (err) {
        return fail(err.status || 400, err.message);
      }
      if (!validPrecheckBody(body)) return fail(400, '预检数据结构不完整。');

      const ctrl = new AbortController();
      const onClose = () => {
        if (!res.writableEnded) ctrl.abort();
      };
      req.once('close', onClose);
      res.once('close', onClose);
      try {
        const result = await pool.run(body, { signal: ctrl.signal });
        if (!result?.ok) return fail(500, result?.error || 'RDKit 预检失败。');
        return reply(200, result);
      } catch (err) {
        if (err instanceof PoolError) {
          if (err.code === 'aborted') return;
          if (err.code === 'timeout') return fail(504, 'RDKit 预检超时。');
        }
        return fail(500, 'RDKit 预检执行异常。');
      } finally {
        req.off('close', onClose);
        res.off('close', onClose);
      }
    }

    if (sub === '/bridge') {
      if (req.method !== 'POST') return fail(405, '请求方式无效。');
      const hasBridge = typeof bridgeReady === 'function' ? bridgeReady() : Boolean(bridgePool);
      if (!bridgePool || !hasBridge) {
        return fail(503, '本地逆合成模型未就绪，暂无法执行 AI 局部桥接。可改用人工经验步闭合。');
      }
      if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) {
        return fail(415, '需要 JSON 请求。');
      }
      let body;
      try {
        body = await readJsonBody(req, 128 * 1024);
      } catch (err) {
        return fail(err.status || 400, err.message);
      }
      if (!validBridgeBody(body)) return fail(400, '桥接参数不完整，需要有效的下游分子 SMILES。');

      const ctrl = new AbortController();
      const onClose = () => {
        if (!res.writableEnded) ctrl.abort();
      };
      req.once('close', onClose);
      res.once('close', onClose);
      try {
        const raw = await bridgePool.run(
          {
            action: 'bridge',
            downstream: body.downstream,
            upstreams: body.upstreams ?? [],
            maxDepth: Math.max(1, Math.min(3, Number(body.maxDepth) || 2)),
            exclude: body.exclude ?? [],
            budgetSec: 4.5,
          },
          { signal: ctrl.signal },
        );
        if (raw?.error) return fail(raw.status || 422, raw.error);
        if (!raw?.result?.ok) return fail(500, '局部桥接搜索返回异常。');
        return reply(200, raw.result);
      } catch (err) {
        if (err instanceof PoolError) {
          if (err.code === 'aborted') return;
          if (err.code === 'timeout') return fail(504, 'AI 局部桥接超时，建议缩小搜索步数或改用人工经验步。');
        }
        return fail(500, 'AI 局部桥接执行失败。');
      } finally {
        req.off('close', onClose);
        res.off('close', onClose);
      }
    }

    if (sub === '/critique') {
      if (req.method !== 'POST') return fail(405, '请求方式无效。');
      if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) {
        return fail(415, '需要 JSON 请求。');
      }
      let body;
      try {
        body = await readJsonBody(req, 512 * 1024);
      } catch (err) {
        return fail(err.status || 400, err.message);
      }
      if (!validPrecheckBody(body)) return fail(400, '挑刺请求缺少有效的分子与反应结构。');

      const ctrl = new AbortController();
      const onClose = () => {
        if (!res.writableEnded) ctrl.abort();
      };
      req.once('close', onClose);
      res.once('close', onClose);
      try {
        const result = await critiqueImpl(body, { signal: ctrl.signal });
        return reply(200, result);
      } catch (err) {
        if (ctrl.signal.aborted) return;
        return fail(500, 'AI 化学挑刺团执行异常。');
      } finally {
        req.off('close', onClose);
        res.off('close', onClose);
      }
    }

    if (sub === '/batch-command') {
      if (req.method !== 'POST') return fail(405, '请求方式无效。');
      if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) {
        return fail(415, '需要 JSON 请求。');
      }
      let body;
      try {
        body = await readJsonBody(req, 512 * 1024);
      } catch (err) {
        return fail(err.status || 400, err.message);
      }
      if (!validPrecheckBody(body) || typeof body.instruction !== 'string' || !body.instruction.trim()) {
        return fail(400, '请输入有效的批量诊断指令与路线数据。');
      }
      const ctrl = new AbortController();
      const onClose = () => {
        if (!res.writableEnded) ctrl.abort();
      };
      req.once('close', onClose);
      res.once('close', onClose);
      try {
        const result = await batchImpl(body, { signal: ctrl.signal });
        return reply(200, result);
      } catch (err) {
        if (ctrl.signal.aborted) return;
        return fail(500, '全局批量指令执行异常。');
      } finally {
        req.off('close', onClose);
        res.off('close', onClose);
      }
    }

    if (sub === '/favorites') {
      if (req.method === 'GET') {
        if (!store) return reply(200, { storage: 'browser-only', favorites: [] });
        return reply(200, { storage: store.driver, favorites: store.listFavorites() });
      }
      if (req.method === 'POST') {
        if (!store) return fail(503, '服务端未配置持久化目录。');
        if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) {
          return fail(415, '需要 JSON 请求。');
        }
        let body;
        try {
          body = await readJsonBody(req, 64 * 1024);
        } catch (err) {
          return fail(err.status || 400, err.message);
        }
        try {
          const saved = store.saveFavorite(body);
          return reply(200, { ok: true, favorite: saved });
        } catch (err) {
          return fail(400, err.message || '保存收藏失败。');
        }
      }
      return fail(405, '请求方式无效。');
    }

    const favMatch = /^\/favorites\/([^/]+)$/.exec(sub);
    if (favMatch && req.method === 'DELETE') {
      const id = decodeURIComponent(favMatch[1]);
      if (!validWorkspaceId(id)) return fail(400, '收藏 ID 格式无效。');
      if (!store) return fail(503, '服务端未配置持久化目录。');
      return reply(200, { ok: store.removeFavorite(id) });
    }

    if (sub === '/scenarios') {
      if (req.method === 'GET') {
        if (!store) return reply(200, { storage: 'browser-only', snapshots: [] });
        return reply(200, { storage: store.driver, snapshots: store.listScenarios() });
      }
      if (req.method === 'POST') {
        if (!store) return fail(503, '服务端未配置持久化目录。');
        if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) {
          return fail(415, '需要 JSON 请求。');
        }
        let body;
        try {
          body = await readJsonBody(req, 512 * 1024);
        } catch (err) {
          return fail(err.status || 400, err.message);
        }
        try {
          const saved = store.saveScenario(body);
          return reply(200, { ok: true, snapshot: saved });
        } catch (err) {
          return fail(400, err.message || '保存推演记录失败。');
        }
      }
      return fail(405, '请求方式无效。');
    }

    const scenMatch = /^\/scenarios\/([^/]+)$/.exec(sub);
    if (scenMatch && req.method === 'DELETE') {
      const id = decodeURIComponent(scenMatch[1]);
      if (!validWorkspaceId(id)) return fail(400, '推演记录 ID 格式无效。');
      if (!store) return fail(503, '服务端未配置持久化目录。');
      return reply(200, { ok: store.removeScenario(id) });
    }

    if (sub === '/workspaces' && req.method === 'GET') {
      if (!store) return reply(200, { storage: 'browser-only', workspaces: [] });
      return reply(200, { storage: store.driver, workspaces: store.list() });
    }

    const wsMatch = /^\/workspaces\/([^/]+)$/.exec(sub);
    if (wsMatch) {
      const id = decodeURIComponent(wsMatch[1]);
      if (!validWorkspaceId(id)) return fail(400, '工作区 ID 格式无效。');
      if (!store) return fail(503, '服务端未配置持久化目录（SYNAPSE_WORKBENCH_DIR / SYNAPSE_STATION_DIR）。');

      if (req.method === 'GET') {
        const data = store.get(id);
        if (!data) return fail(404, '未找到指定工作区。');
        return reply(200, { workspace: data, revisions: store.revisions(id) });
      }
      if (req.method === 'PUT') {
        if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) {
          return fail(415, '需要 JSON 请求。');
        }
        let body;
        try {
          body = await readJsonBody(req);
        } catch (err) {
          return fail(err.status || 400, err.message);
        }
        const workspace = body.workspace ?? body;
        if (!workspace || workspace.id !== id) {
          return fail(400, '工作区 ID 与路径不一致。');
        }
        try {
          const meta = store.upsert(workspace, body.summary || '更新工作区');
          return reply(200, { ok: true, meta });
        } catch (err) {
          return fail(400, err.message || '保存工作区失败。');
        }
      }
      if (req.method === 'DELETE') {
        const removed = store.remove(id);
        return reply(200, { ok: removed });
      }
      return fail(405, '请求方式无效。');
    }

    return fail(404, '未找到工作台接口。');
  };
}

function mount(server) {
  const rdkitReady = () => existsSync(python) && existsSync(precheckScript);
  const bridgeReady = () =>
    existsSync(python) &&
    existsSync(predictScript) &&
    retroModelFiles.every((f) => existsSync(resolve(dir, 'models/retro', f)));
  const workerEnv = {
    SystemRoot: process.env.SystemRoot,
    TEMP: process.env.TEMP,
    TMP: process.env.TMP,
    PATH: process.env.PATH,
    PYTHONUTF8: '1',
    OPENBLAS_NUM_THREADS: '1',
    OMP_NUM_THREADS: '1',
  };
  const pool = createPythonPool({
    command: python,
    args: ['-B', '-X', 'utf8', '-u', precheckScript, '--daemon'],
    cwd: dir,
    env: workerEnv,
    maxWorkers: clampWorkers(process.env.SYNAPSE_PRECHECK_WORKERS, 2, 1, 4),
    maxRequestsPerWorker: 256,
    idleMs: 240_000,
    timeoutMs: 8_000,
    maxOutputBytes: 512 * 1024,
  });
  const bridgePool = createPythonPool({
    command: python,
    args: ['-B', '-X', 'utf8', '-u', predictScript],
    cwd: dir,
    env: workerEnv,
    maxWorkers: clampWorkers(process.env.SYNAPSE_BRIDGE_WORKERS, 1, 1, 2),
    maxRequestsPerWorker: 48,
    idleMs: 240_000,
    timeoutMs: 20_000,
    maxOutputBytes: 1024 * 1024,
  });

  const configuredDir = (process.env.SYNAPSE_WORKBENCH_DIR || process.env.SYNAPSE_STATION_DIR || '').trim();
  let store = null;
  if (configuredDir && isAbsolute(configuredDir)) {
    try {
      store = createWorkbenchStore(configuredDir);
    } catch (err) {
      console.warn('[workbench] SQLite 持久化未启用，降级为浏览器本地存储：', err.message);
    }
  }

  server.httpServer?.once('close', () => {
    pool.close();
    bridgePool.close();
    store?.close();
  });

  server.middlewares.use(
    createWorkbenchHandler({
      pool,
      bridgePool,
      store,
      trustedOrigin: server.trustedOrigin,
      rdkitReady,
      bridgeReady,
    }),
  );
}

export default function workbench() {
  return { name: 'synapse-workbench', configureServer: mount };
}
