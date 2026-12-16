// Server-owned adapter for the existing complete-route protocol. The only
// client-facing configuration is a boolean in the served index.html.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { allowRequest } from './access.mjs';

const endpoint = '/__synapse/route-provider';
const maxRequest = 2 * 1024 * 1024;
const maxResponse = 16 * 1024 * 1024;
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const nonempty = (v) => typeof v === 'string' && v.trim().length > 0;
const count = (v, max) => Number.isSafeInteger(v) && v >= 1 && v <= max;

export function routeProviderConfigured(env = process.env) {
  return nonempty(env.SYNAPSE_ROUTE_API_URL);
}

export function markRouteProvider(html, env = process.env) {
  const marker = routeProviderConfigured(env) ? ' data-synapse-route-provider="configured"' : '';
  return html.replace(
    /<html\b([^>]*)>/i,
    (_tag, attrs) =>
      '<html' + attrs.replace(/\s+data-synapse-route-provider\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '') + marker + '>',
  );
}

function configuration(env) {
  if (!routeProviderConfigured(env)) return;
  const url = new URL(env.SYNAPSE_ROUTE_API_URL.trim());
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash) return;
  const bearer = env.SYNAPSE_ROUTE_API_TOKEN?.trim() || '';
  const key = env.SYNAPSE_ROUTE_API_KEY?.trim() || '';
  const timeout = Number(env.SYNAPSE_ROUTE_TIMEOUT_MS?.trim() || '90000');
  if ((bearer && key) || /[^\x20-\x7e]/.test(bearer + key) || !count(timeout, 115000)) return;
  const headers = { Accept: 'application/json', 'Content-Type': 'application/json' };
  if (bearer) headers.Authorization = 'Bearer ' + bearer;
  if (key) headers['X-API-Key'] = key;
  return { url, headers, timeout, privateValues: [url.href, url.origin, url.hostname, bearer, key].filter(Boolean) };
}

function requestData(data) {
  if (!isObject(data) || !isObject(data.input) || !isObject(data.options)) return;
  const { smiles, mode, name, molfile } = data.input;
  const { maxRoutes, maxSteps, strategy } = data.options;
  if (
    !nonempty(smiles) ||
    smiles.length > 50000 ||
    !['molecule', 'reaction'].includes(mode) ||
    (name !== undefined && typeof name !== 'string') ||
    (molfile !== undefined && typeof molfile !== 'string') ||
    !count(maxRoutes, 200) ||
    !count(maxSteps, 20) ||
    !['balanced', 'shortest', 'available'].includes(strategy)
  )
    return;
  // The app resolves a multi-product reaction before the provider is called.
  return { input: { smiles, mode, name, molfile }, options: { maxRoutes, maxSteps, strategy } };
}

function invalid() {
  throw new Error('内网路线响应不符合现有协议。');
}

function echoed(value, privateValues) {
  if (typeof value === 'string') return privateValues.some((secret) => value.includes(secret));
  return !!value && typeof value === 'object' && Object.values(value).some((item) => echoed(item, privateValues));
}

// Project only protocol fields at every depth, even on successful responses.
// Never proxy gateway headers, cookies, wrapper metadata, error details or
// arbitrary nested fields into the browser and its persistent history.
function scalarFields(value, keys) {
  if (!isObject(value)) invalid();
  const result = {};
  for (const key of keys) {
    const v = value[key];
    if (v === undefined) continue;
    if (!['string', 'boolean', 'number'].includes(typeof v)) invalid();
    result[key] = v;
  }
  return result;
}

function routeData(route) {
  const out = scalarFields(route, ['id', 'name', 'description', 'score', 'steps', 'availability', 'duration']);
  if (
    !nonempty(out.id) ||
    !nonempty(out.name) ||
    !nonempty(out.duration) ||
    typeof out.description !== 'string' ||
    ![out.score, out.availability].every((v) => typeof v === 'number' && v >= 0 && v <= 100) ||
    !Array.isArray(route.nodes) ||
    !count(route.nodes.length, 1000) ||
    !Array.isArray(route.edges) ||
    route.edges.length > 5000 ||
    !Array.isArray(route.reactions) ||
    !count(out.steps, 5000) ||
    route.reactions.length !== out.steps
  )
    invalid();
  out.nodes = route.nodes.map((n) => scalarFields(n, ['id', 'kind', 'name', 'smiles', 'referenceStock']));
  out.edges = route.edges.map((edge) => scalarFields(edge, ['id', 'source', 'target', 'label']));
  out.reactions = route.reactions.map((step) => {
    const row = scalarFields(step, ['id', 'name', 'output', 'description']);
    if (!Array.isArray(step.inputs) || !count(step.inputs.length, 1000) || !step.inputs.every(nonempty)) invalid();
    row.inputs = step.inputs;
    if (step.prediction !== undefined) row.prediction = scalarFields(step.prediction, ['template', 'prior', 'filter']);
    return row;
  });
  if (route.model !== undefined) out.model = scalarFields(route.model, ['solved', 'matched', 'total']);
  return out;
}

// No ids, model scores, timestamps or graph edges are fabricated here. The
// existing browser validator additionally checks chemical identity and DAGs.
export function normalizeRouteResponse(payload) {
  let data = payload;
  for (let depth = 0; depth <= 3; depth++) {
    if (
      !isObject(data) ||
      data.success === false ||
      data.ok === false ||
      data.error ||
      data.source === 'demo' ||
      /^(?:fail(?:ed|ure)?|error)$/i.test(String(data.status ?? '')) ||
      (data.code !== undefined && !/^(0+|2\d\d|ok|success)$/i.test(String(data.code)))
    )
      invalid();
    if (Object.hasOwn(data, 'routes')) {
      if (
        !nonempty(data.id) ||
        !nonempty(data.createdAt) ||
        !Number.isFinite(Date.parse(data.createdAt)) ||
        !Array.isArray(data.routes) ||
        data.routes.length > 200
      )
        invalid();
      return {
        ...scalarFields(data, ['id', 'createdAt', 'notice']),
        source: 'api',
        routes: data.routes.map(routeData),
        ...(data.model === undefined
          ? {}
          : { model: scalarFields(data.model, ['name', 'version', 'dataset', 'stock', 'elapsedMs']) }),
      };
    }
    const wrappers = ['data', 'result', 'payload', 'response'].filter((k) => isObject(data[k]));
    if (wrappers.length !== 1) invalid();
    data = data[wrappers[0]];
  }
  invalid();
}

async function readResult(response) {
  if (
    response.redirected ||
    !/^application\/(?:[a-z0-9.+-]+\+)?json(?:;|$)/i.test(response.headers.get('content-type') || '') ||
    Number(response.headers.get('content-length')) > maxResponse ||
    !response.body
  )
    invalid();
  const chunks = [];
  let received = 0;
  for await (const chunk of response.body) {
    received += chunk.byteLength;
    if (received > maxResponse) invalid();
    chunks.push(chunk);
  }
  return normalizeRouteResponse(JSON.parse(Buffer.concat(chunks).toString('utf8')));
}

function middleware(trustedOrigin, env, fetchImpl) {
  return async (req, res, next) => {
    if (req.url?.split('?')[0] !== endpoint) return next();
    const reply = (status, value) => {
      if (res.destroyed || res.writableEnded) return;
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.end(JSON.stringify(value));
    };
    const fail = (status, error) => reply(status, { error });
    if (!allowRequest(req, trustedOrigin)) return fail(403, '仅限同源工作台调用。');
    if (req.method === 'GET') return reply(200, { configured: routeProviderConfigured(env) });
    if (req.method !== 'POST') return fail(405, '请求方式无效。');
    let config;
    try {
      config = configuration(env);
    } catch {
      /* Avoid echoing an invalid URL. */
    }
    if (!config) return fail(503, '内网路线服务未配置或配置无效。');
    if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) return fail(415, '需要 JSON 请求。');
    if (Number(req.headers['content-length']) > maxRequest) return fail(413, '请求过大。');
    let data;
    try {
      const chunks = [];
      let length = 0;
      for await (const segment of req) {
        const chunk = Buffer.from(segment);
        length += chunk.length;
        if (length > maxRequest) return fail(413, '请求过大。');
        chunks.push(chunk);
      }
      data = requestData(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    } catch {
      return fail(400, '无法读取推理请求。');
    }
    if (!data) return fail(400, '请核对分子输入和路线搜索选项。');
    if (res.destroyed) return;
    const controller = new AbortController();
    const cancel = () => controller.abort();
    res.once('close', cancel);
    const deadline = setTimeout(cancel, config.timeout);
    try {
      const response = await fetchImpl(config.url.href, {
        method: 'POST',
        headers: config.headers,
        body: JSON.stringify(data),
        signal: controller.signal,
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
      });
      if (!response.ok) {
        await response.body?.cancel();
        const code = [401, 403, 429, 504].includes(response.status) ? response.status : 502;
        return fail(code, '内网推理服务未能接受本次请求。');
      }
      const clean = await readResult(response);
      controller.signal.throwIfAborted();
      // Guard against credentials accidentally echoed inside an allowed field.
      if (echoed(clean, config.privateValues)) invalid();
      return reply(200, clean);
    } catch {
      const timeout = controller.signal.aborted;
      controller.abort();
      return timeout ? fail(504, '内网路线推理超时。') : fail(502, '内网路线服务连接失败或响应无效。');
    } finally {
      clearTimeout(deadline);
      res.off('close', cancel);
    }
  };
}

export default function routeProvider({ env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const mount = (server) => {
    // Connect's use() returns an app function. Never return it as a Vite post hook.
    server.middlewares.use(middleware(server.trustedOrigin, env, fetchImpl));
  };
  return {
    name: 'synapse-route-provider',
    // A built artifact must not remember the build machine's provider.
    transformIndexHtml(html, ctx) {
      return ctx?.server ? markRouteProvider(html, env) : html;
    },
    configureServer: mount,
    configurePreviewServer(server) {
      mount(server);
      if (!routeProviderConfigured(env)) return;
      server.middlewares.use(async (req, res, next) => {
        const path = req.url?.split('?')[0];
        if (req.method !== 'GET' || (path !== '/' && path !== '/index.html')) return next();
        try {
          const index = await readFile(resolve(server.config.root, server.config.build.outDir, 'index.html'), 'utf8');
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          res.end(markRouteProvider(index, env));
        } catch (error) {
          next(error);
        }
      });
    },
  };
}
