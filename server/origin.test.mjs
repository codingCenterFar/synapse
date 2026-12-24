import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { allowRequest } from './access.mjs';
import { isSecureOrigin, parseTrustedOrigin } from './origin.mjs';

describe('trusted origin parsing & opt-in HTTP support', () => {
  it('defaults to local loopback when SYNAPSE_ORIGIN is unset', () => {
    assert.deepEqual(parseTrustedOrigin({}), {
      trustedOrigin: undefined,
      host: undefined,
      insecureHttp: false,
    });
    assert.equal(isSecureOrigin(undefined), false);
  });

  it('accepts HTTPS origins by default and rejects plain HTTP origins unless opted in', () => {
    assert.deepEqual(parseTrustedOrigin({ SYNAPSE_ORIGIN: 'https://synapse.example.com' }), {
      trustedOrigin: 'https://synapse.example.com',
      host: 'synapse.example.com',
      insecureHttp: false,
    });
    assert.equal(isSecureOrigin('https://synapse.example.com'), true);

    assert.throws(
      () => parseTrustedOrigin({ SYNAPSE_ORIGIN: 'http://203.0.113.10' }),
      /HTTPS/,
    );
    assert.throws(
      () => parseTrustedOrigin({ SYNAPSE_ALLOW_INSECURE_HTTP: 'yes', SYNAPSE_ORIGIN: 'http://203.0.113.10' }),
      /只接受 0 或 1/,
    );
  });

  it('accepts plain HTTP public IP origins when SYNAPSE_ALLOW_INSECURE_HTTP=1 is set', () => {
    const ipDefaultPort = parseTrustedOrigin({
      SYNAPSE_ALLOW_INSECURE_HTTP: '1',
      SYNAPSE_ORIGIN: 'http://203.0.113.10',
    });
    assert.deepEqual(ipDefaultPort, {
      trustedOrigin: 'http://203.0.113.10',
      host: '203.0.113.10',
      insecureHttp: true,
    });
    assert.equal(isSecureOrigin(ipDefaultPort.trustedOrigin), false);

    const ipCustomPort = parseTrustedOrigin({
      SYNAPSE_ALLOW_INSECURE_HTTP: '1',
      SYNAPSE_ORIGIN: 'http://203.0.113.10:8080',
    });
    assert.deepEqual(ipCustomPort, {
      trustedOrigin: 'http://203.0.113.10:8080',
      host: '203.0.113.10:8080',
      insecureHttp: true,
    });
  });

  it('rejects origins with trailing slash, path, query, or embedded credentials', () => {
    for (const bad of [
      'http://203.0.113.10/',
      'http://203.0.113.10/app',
      'http://203.0.113.10?a=1',
      'http://user:pass@203.0.113.10',
      'ftp://203.0.113.10',
    ]) {
      assert.throws(
        () => parseTrustedOrigin({ SYNAPSE_ALLOW_INSECURE_HTTP: '1', SYNAPSE_ORIGIN: bad }),
        Error,
      );
    }
  });

  it('allowRequest enforces loopback proxy and exact Host/Origin for HTTP public IP origins', () => {
    const trusted = 'http://203.0.113.10:8080';
    // Valid proxied POST from browser (non-secure context omits sec-fetch-site)
    assert.equal(
      allowRequest(
        {
          method: 'POST',
          headers: { host: '203.0.113.10:8080', origin: trusted },
          socket: { remoteAddress: '127.0.0.1' },
        },
        trusted,
      ),
      true,
    );
    // Valid proxied GET without Origin header
    assert.equal(
      allowRequest(
        {
          method: 'GET',
          headers: { host: '203.0.113.10:8080' },
          socket: { remoteAddress: '127.0.0.1' },
        },
        trusted,
      ),
      true,
    );
    // Reject cross-origin POST
    assert.equal(
      allowRequest(
        {
          method: 'POST',
          headers: { host: '203.0.113.10:8080', origin: 'http://evil.example' },
          socket: { remoteAddress: '127.0.0.1' },
        },
        trusted,
      ),
      false,
    );
    // Reject direct non-loopback connection bypassing reverse proxy
    assert.equal(
      allowRequest(
        {
          method: 'GET',
          headers: { host: '203.0.113.10:8080', origin: trusted },
          socket: { remoteAddress: '198.51.100.5' },
        },
        trusted,
      ),
      false,
    );
  });
});
