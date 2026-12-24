import { allowRequest } from './access.mjs';
import { clampWorkers, createPythonPool, PoolError } from './python-pool.mjs';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const dir = resolve(process.cwd(), 'server');
const python = resolve(dir, '.retro', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
const endpoint = '/__synapse/retro';

function ready() {
  return (
    existsSync(python) &&
    [
      'model.onnx',
      'uspto_filter_model.onnx',
      'uspto_templates.csv.gz',
      'n1-stock.txt',
      'n5-stock.txt',
      'stock.smi',
    ].every((file) => existsSync(resolve(dir, 'models/retro', file)))
  );
}
function validate(data) {
  const input = data?.input;
  const o = data?.options;
  return (
    input?.mode === 'molecule' &&
    typeof input.smiles === 'string' &&
    input.smiles.trim() &&
    input.smiles.length <= 4096 &&
    (input.name === undefined || (typeof input.name === 'string' && input.name.length <= 100)) &&
    Number.isSafeInteger(o?.maxSteps) &&
    o.maxSteps >= 1 &&
    o.maxSteps <= 12 &&
    Number.isSafeInteger(o.maxRoutes) &&
    o.maxRoutes >= 1 &&
    o.maxRoutes <= 12 &&
    ['shortest', 'available', 'balanced'].includes(o.strategy)
  );
}

// Bounded warm worker pool: eliminates repeated ONNX/template cold starts while
// keeping strict per-request isolation (cancel/timeout SIGKILLs that worker,
// workers recycle periodically and release memory after idle timeout).
function mount(server) {
  const pool = createPythonPool({
    command: python,
    args: ['-B', '-X', 'utf8', '-u', resolve(dir, 'retro/predict.py')],
    cwd: dir,
    env: {
      SystemRoot: process.env.SystemRoot,
      TEMP: process.env.TEMP,
      TMP: process.env.TMP,
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      LANG: 'en_US.UTF-8',
      PYTHONUTF8: '1',
      OMP_NUM_THREADS: '1',
      OPENBLAS_NUM_THREADS: '1',
    },
    maxWorkers: clampWorkers(process.env.SYNAPSE_RETRO_WORKERS, 2, 1, 4),
    maxRequestsPerWorker: 32,
    idleMs: 240_000,
    timeoutMs: 55_000,
    maxOutputBytes: 4 * 1024 * 1024,
  });
  server.httpServer?.once('close', () => pool.close());
  server.middlewares.use(async (req, res, next) => {
    if (req.url?.split('?')[0] !== endpoint) return next();
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const reply = (code, data) => {
      if (res.destroyed || res.writableEnded) return;
      res.statusCode = code;
      res.end(JSON.stringify(data));
    };
    const fail = (code, error) => reply(code, { error });
    if (!allowRequest(req, server.trustedOrigin)) return fail(403, '仅限本机工作台调用。');
    if (req.method === 'GET')
      return reply(200, {
        available: ready(),
        name: 'AiZynthFinder USPTO ONNX',
        stock: 'PaRoutes v2 n1 + n5',
        local: true,
      });
    if (req.method !== 'POST') return fail(405, '请求方式无效。');
    if (!ready()) return fail(503, '本机逆合成模型未安装，请运行 npm run retro:setup。');
    if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) return fail(415, '请使用 JSON。');
    let payload;
    try {
      let raw = '';
      req.setEncoding('utf8');
      for await (const block of req) {
        raw += block;
        if (raw.length > 16384) return fail(413, '目标信息超出上限。');
      }
      payload = JSON.parse(raw);
    } catch {
      return fail(400, '无法读取目标结构。');
    }
    if (!validate(payload)) return fail(400, '目标或参数无效。请提交一个分子，最多 12 条路线、12 步。');
    if (res.destroyed) return;

    const ctrl = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) ctrl.abort();
    };
    res.once('close', onClose);
    try {
      const data = await pool.run(
        { input: payload.input, options: payload.options },
        { signal: ctrl.signal, timeout: 55_000 },
      );
      if (res.writableEnded || res.destroyed) return;
      if (data?.result) return reply(200, data.result);
      return fail(data?.status === 422 ? 422 : 500, data?.error || '模型未能完成本次搜索，请检查分子结构或重试。');
    } catch (err) {
      if (res.writableEnded || res.destroyed) return;
      if (err instanceof PoolError) {
        if (err.code === 'BUSY') return fail(429, '本机逆合成任务繁忙，请稍后重试。');
        if (err.code === 'TIMEOUT') return fail(504, '本机逆合成超时，可减少步数后重试。');
        if (err.code === 'OVERFLOW') return fail(502, '模型响应超出上限。');
        if (err.code === 'ABORTED') return;
      }
      return fail(503, '本机模型启动或校验失败，请检查 npm run retro:verify。');
    } finally {
      res.off('close', onClose);
    }
  });
}
export default function retro() {
  return { name: 'synapse-retrosynthesis', configureServer: mount, configurePreviewServer: mount };
}
