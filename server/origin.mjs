// Origin parsing for the standalone offline/cloud server.
// HTTPS remains mandatory unless SYNAPSE_ALLOW_INSECURE_HTTP=1 is explicitly set.

export function parseTrustedOrigin(env = process.env) {
  const allowFlag = env.SYNAPSE_ALLOW_INSECURE_HTTP;
  if (allowFlag !== undefined && !['0', '1', ''].includes(allowFlag)) {
    throw new Error('SYNAPSE_ALLOW_INSECURE_HTTP 只接受 0 或 1。');
  }
  const allowHttp = allowFlag === '1';
  const trustedOrigin = env.SYNAPSE_ORIGIN?.trim() || undefined;
  if (!trustedOrigin) {
    return { trustedOrigin: undefined, host: undefined, insecureHttp: false };
  }
  let url;
  try {
    url = new URL(trustedOrigin);
  } catch {
    throw new Error('SYNAPSE_ORIGIN 不是合法的来源地址。');
  }
  if (url.origin !== trustedOrigin || url.username || url.password) {
    throw new Error('SYNAPSE_ORIGIN 必须是完整来源地址，不含路径、凭据、查询参数和末尾斜杠。');
  }
  if (url.protocol === 'https:') {
    return { trustedOrigin, host: url.host, insecureHttp: false };
  }
  if (allowHttp && url.protocol === 'http:') {
    return { trustedOrigin, host: url.host, insecureHttp: true };
  }
  throw new Error(
    allowHttp
      ? 'SYNAPSE_ORIGIN 必须是完整 HTTP 或 HTTPS 来源，不含路径和末尾斜杠。'
      : 'SYNAPSE_ORIGIN 必须是完整 HTTPS 来源，不含路径和末尾斜杠（如确需纯 HTTP 公网 IP 访问，请显式设置 SYNAPSE_ALLOW_INSECURE_HTTP=1 并通过带认证的同机反向代理部署）。',
  );
}

export function isSecureOrigin(trustedOrigin) {
  return typeof trustedOrigin === 'string' && trustedOrigin.startsWith('https://');
}
