import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { allowRequest } from './access.mjs';
import { clampWorkers, createPythonPool, PoolError } from './python-pool.mjs';
import { papersFor, validateCatalog } from './scholar.mjs';

const endpoint = '/__synapse/evidence';
const dir = resolve(process.cwd(), 'server');
const python = resolve(dir, '.retro', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
const modelDir = resolve(dir, 'models/evidence');
const ready = () =>
  existsSync(python) &&
  ['manifest.json', 'train.csv', 'products.npy', 'postings.npy'].every((f) => existsSync(resolve(modelDir, f)));
const validId = (x) => typeof x === 'string' && x.length > 0 && x.length <= 200 && !/[\x00-\x1f]/.test(x);
const structure = (s) => typeof s === 'string' && s.length <= 4096 && !!s.trim() && !/[\s>]/.test(s);
function valid(q) {
  return (
    q &&
    validId(q.resultId) &&
    validId(q.routeId) &&
    Array.isArray(q.steps) &&
    q.steps.length > 0 &&
    q.steps.length <= 12 &&
    q.steps.every(
      (s) =>
        s &&
        validId(s.reactionId) &&
        structure(s.output) &&
        Array.isArray(s.inputs) &&
        s.inputs.length > 0 &&
        s.inputs.length <= 12 &&
        s.inputs.every(structure),
    ) &&
    new Set(q.steps.map((s) => s.reactionId)).size === q.steps.length
  );
}
function mount(server) {
  const pool = createPythonPool({
    command: python,
    args: ['-B', '-X', 'utf8', '-u', resolve(dir, 'retro/evidence.py'), '--daemon'],
    cwd: dir,
    env: {
      SystemRoot: process.env.SystemRoot,
      TEMP: process.env.TEMP,
      TMP: process.env.TMP,
      PATH: process.env.PATH,
      PYTHONUTF8: '1',
      OPENBLAS_NUM_THREADS: '1',
      OMP_NUM_THREADS: '1',
    },
    maxWorkers: clampWorkers(process.env.SYNAPSE_EVIDENCE_WORKERS, 2, 1, 4),
    maxRequestsPerWorker: 64,
    idleMs: 240_000,
    timeoutMs: 24_000,
    maxOutputBytes: 1024 * 1024,
  });
  server.httpServer?.once('close', () => pool.close());
  server.middlewares.use(async (req, res, next) => {
    if (req.url !== endpoint) return next();
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const reply = (code, data) => {
      if (res.destroyed || res.writableEnded) return;
      res.statusCode = code;
      res.end(JSON.stringify(data));
    };
    const fail = (code, error) => reply(code, { error });
    if (!allowRequest(req, server.trustedOrigin)) return fail(403, '仅限同源工作台调用。');
    if (req.method === 'GET') {
      const stats = {
        local: true,
        available: ready(),
        model: 'USPTO_Condition · RxnKNN 1.0',
        library: false,
        records: 0,
        papers: 0,
        topics: 0,
        updated: '',
      };
      try {
        const meta = JSON.parse(await readFile(resolve(modelDir, 'manifest.json'), 'utf8'));
        stats.records = meta.records;
        stats.model = meta.model;
      } catch {
        stats.available = false;
      }
      try {
        const catalog = JSON.parse(await readFile(resolve(dir, 'catalog/papers.json'), 'utf8'));
        const index = validateCatalog(catalog);
        stats.papers = new Set([...index.values()].flat().map((p) => p.doi.toLowerCase())).size;
        stats.topics = index.size;
        stats.updated = catalog.collectedAt;
        stats.library = true;
      } catch {}
      return reply(200, stats);
    }
    if (req.method !== 'POST') return fail(405, '请求方式无效。');
    if (!ready()) return fail(503, '离线条件索引缺失，请导入数据包并校验。');
    if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) return fail(415, '需要 JSON 请求。');
    let data;
    try {
      let raw = '';
      req.setEncoding('utf8');
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 120000) return fail(413, '单批检索结构过多。');
      }
      data = JSON.parse(raw);
    } catch {
      return fail(400, '无法读取反应结构。');
    }
    if (!valid(data)) return fail(400, '该路线未提供完整的输入和输出结构。');
    if (res.destroyed) return;

    const ctrl = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) ctrl.abort();
    };
    res.once('close', onClose);
    try {
      const response = await pool.run({ steps: data.steps }, { signal: ctrl.signal, timeout: 24_000 });
      if (ctrl.signal.aborted || res.writableEnded) return;
      const results = response?.steps;
      if (
        !Array.isArray(results) ||
        results.length !== data.steps.length ||
        results.some((v, i) => v?.reactionId !== data.steps[i].reactionId)
      )
        return fail(503, '离线条件索引不可用，请核查数据包。');
      const steps = await Promise.all(
        results.map(async ({ terms, ...result }) => {
          try {
            const { status, papers } = await papersFor(result.topic, ctrl.signal, terms);
            return { ...result, literature: status, papers };
          } catch {
            return result;
          }
        }),
      );
      if (ctrl.signal.aborted || res.writableEnded) return;
      reply(200, { version: 1, resultId: data.resultId, routeId: data.routeId, steps });
    } catch (err) {
      if (ctrl.signal.aborted || res.writableEnded) return;
      if (err instanceof PoolError) {
        if (err.code === 'BUSY') return fail(429, '本机条件模型正忙。');
        if (err.code === 'TIMEOUT') return fail(504, '离线检索超时，请重试。');
        if (err.code === 'OVERFLOW') return fail(502, '检索结果过长。');
        if (err.code === 'ABORTED') return;
      }
      fail(503, '离线条件索引不可用，请核查数据包。');
    } finally {
      res.off('close', onClose);
    }
  });
}
export default function evidence() {
  return { name: 'synapse-step-evidence', configureServer: mount, configurePreviewServer: mount };
}
