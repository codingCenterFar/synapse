// Production entrypoint for local/offline use. No npm, Vite, external CDN or
// dependency installation at runtime. Only the compiled UI is served.
import { createServer } from 'node:http';
import { readFile, realpath, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { createGzip, gzipSync } from 'node:zlib';
import { resolve, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { allowRequest } from './access.mjs';
import { parseTrustedOrigin } from './origin.mjs';
import { markRouteProvider } from './route-provider.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
process.chdir(root);
const www = await realpath(resolve(root, 'dist'));
const index = markRouteProvider((await readFile(resolve(www, 'index.html'), 'utf8')).replace(
  '<html ',
  '<html data-synapse-network="offline" ',
));
const indexGzip = gzipSync(Buffer.from(index, 'utf8'));
const compressible = new Set(['.js', '.css', '.json', '.svg', '.txt', '.wasm']);
const acceptsGzip = (req) => /\bgzip\b/i.test(req.headers['accept-encoding'] || '');
const hashes = [...index.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(
  (m) => "'sha256-" + createHash('sha256').update(m[1]).digest('base64') + "'",
);
const types = {
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.gif': 'image/gif',
  '.txt': 'text/plain',
  '.data': 'application/octet-stream',
};
const port = Number(process.env.SYNAPSE_PORT || 5188);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('SYNAPSE_PORT 无效');
const { trustedOrigin, host: trustedHost, insecureHttp } = parseTrustedOrigin(process.env);
const middlewares = [];
const server = createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "connect-src 'self'",
      "img-src 'self' data: blob:",
      "font-src 'self' data:",
      "style-src 'self' 'unsafe-inline'",
      // The bundled chemical editor uses dynamic JavaScript for its parser
      // and Ajv schemas. Keep remote scripts, inline scripts (except the
      // hashed theme bootstrap), third-party connections and framing blocked.
      "script-src 'self' 'unsafe-eval' " + hashes.join(' '),
      "worker-src 'self' blob:",
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join('; '),
  );
  function fail(code) {
    if (!res.headersSent) res.statusCode = code;
    res.end();
  }
  try {
    const path = decodeURIComponent(req.url.split('?')[0]);
    if (
      !path.startsWith('/') ||
      path.includes('\\') ||
      path.includes('\0') ||
      path.split('/').some((k) => k.startsWith('.'))
    )
      return fail(404);
    if (
      trustedHost
        ? req.headers.host !== trustedHost
        : !/^(localhost|127[.]0[.]0[.]1)(:[0-9]+)?$/.test(req.headers.host || '')
    )
      return fail(403);
    if (path.startsWith('/__synapse/')) {
      if (!allowRequest(req, trustedOrigin)) return fail(403);
      let n = 0;
      const next = () => (n < middlewares.length ? middlewares[n++](req, res, next) : fail(404));
      await next();
      return;
    }
    if (!['GET', 'HEAD'].includes(req.method)) return fail(405);
    if (path === '/' || path === '/index.html') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Vary', 'Accept-Encoding');
      if (req.method === 'HEAD') {
        res.end();
      } else if (acceptsGzip(req)) {
        res.setHeader('Content-Encoding', 'gzip');
        res.end(indexGzip);
      } else {
        res.end(index);
      }
      return;
    }
    const file = await realpath(resolve(www, '.' + path));
    const ext = extname(file);
    const info = await stat(file);
    if (!file.startsWith(www + sep) || !info.isFile() || !Object.hasOwn(types, ext))
      return fail(404);
    res.setHeader('Content-Type', types[ext]);
    res.setHeader(
      'Cache-Control',
      path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    );
    if (req.method === 'HEAD') {
      res.end();
    } else if (compressible.has(ext) && info.size >= 1024 && acceptsGzip(req)) {
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      const stream = createReadStream(file);
      const gz = createGzip({ level: 6 });
      stream.on('error', () => fail(404));
      gz.on('error', () => fail(500));
      stream.pipe(gz).pipe(res);
    } else {
      createReadStream(file)
        .on('error', () => fail(404))
        .pipe(res);
    }
  } catch {
    fail(404);
  }
});
const bridge = { trustedOrigin, httpServer: server, middlewares: { use: (fn) => middlewares.push(fn) } };
for (const module of ['./assistant.mjs', './retro.mjs', './evidence.mjs', './workbench.mjs', './route-provider.mjs', './accs.mjs']) {
  (await import(module)).default().configureServer(bridge);
}
await (await import('./station.mjs')).mountStation(bridge);
server.requestTimeout = 120000;
server.listen(port, '127.0.0.1', () => {
  console.log('Synapse · 离线工作台 ' + (trustedOrigin ?? 'http://127.0.0.1:' + port));
  if (insecureHttp) {
    console.warn(
      '[安全警告] 已启用 SYNAPSE_ALLOW_INSECURE_HTTP=1（明文 HTTP 来源）。请务必在同机反向代理配置身份验证与来源 IP 白名单。',
    );
  }
});
for (const event of ['SIGINT', 'SIGTERM'])
  process.on(event, () => {
    server.close();
    server.closeAllConnections();
  });
