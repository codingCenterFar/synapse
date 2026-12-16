// Shared by the Vite plugins and the standalone offline server. Only the
// latter can set a trusted origin for a loopback HTTPS reverse proxy.
export function allowRequest(req, trustedOrigin) {
  const host = req.headers.host ?? '';
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) return false;
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin') return false;
  const origin = req.headers.origin;
  if (trustedOrigin) {
    return host === new URL(trustedOrigin).host && (origin === trustedOrigin || (!origin && req.method === 'GET'));
  }
  if (!/^(localhost|127[.]0[.]0[.]1|\[::1\])(:[0-9]+)?$/i.test(host)) return false;
  return (!origin && req.method === 'GET') || origin === 'http://' + host || origin === 'https://' + host;
}
