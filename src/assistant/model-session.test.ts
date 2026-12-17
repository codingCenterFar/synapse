import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('research model session', () => {
  const token = 'a'.repeat(64);
  const sessionKey = 'synapse.assistant.connection.v1';
  const signal = new AbortController().signal;
  let saved = new Map<string, string>();
  beforeEach(() => {
    vi.resetModules();
    saved = new Map();
    vi.stubGlobal('location', { hostname: '127.0.0.1', protocol: 'http:' });
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => saved.set(key, value),
      removeItem: (key: string) => saved.delete(key),
    });
  });
  afterEach(() => vi.unstubAllGlobals());
  it('keeps only the reference, reuses it for mission preferences and revokes on reset', async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ session: token, elapsedMs: 14 }))
      .mockResolvedValueOnce(
        new Response('{"type":"preference","text":"available"}\n{"type":"done"}\n', {
          headers: { 'content-type': 'application/x-ndjson' },
        }),
      )
      .mockResolvedValueOnce(Response.json({ elapsedMs: 0 }));
    vi.stubGlobal('fetch', request);
    const { changeSettings, modelSessionHeaders } = await import('./model-session');
    const { interpretPreference } = await import('./mission/interpret');
    const input = {
      action: 'apply' as const,
      provider: 'compatible' as const,
      baseUrl: 'https://team.invalid/v1',
      model: 'test',
      apiKey: 'fake-value',
    };
    await expect(changeSettings(input, signal)).resolves.toEqual({ elapsedMs: 14 });
    expect([...saved]).toEqual([[sessionKey, token]]);
    await expect(interpretPreference('测试问题', signal, 'compatible')).resolves.toBe('available');
    const [url, opts] = request.mock.calls[1];
    expect(url).toBe('/__synapse/assistant');
    expect(opts.headers).toMatchObject({ 'x-synapse-session': token, 'x-synapse-llm': 'compatible' });
    expect(opts.body).not.toMatch(/fake-value|team\.invalid/);
    await changeSettings({ action: 'reset' }, signal);
    expect(saved.has(sessionKey)).toBe(false);
    expect(modelSessionHeaders()).toEqual({});
  });
  it('keeps the previous session on failure and never renders an upstream error message', async () => {
    saved.set(sessionKey, token);
    const request = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ error: 'auth', message: 'fixture-secret' }, { status: 502 }));
    vi.stubGlobal('fetch', request);
    const { changeSettings, modelSessionHeaders } = await import('./model-session');
    await expect(
      changeSettings(
        { action: 'test', provider: 'compatible', baseUrl: 'https://team.invalid', model: 'test' },
        signal,
      ),
    ).rejects.toThrow(/^认证失败。请检查 API Key 和模型访问权限。$/);
    expect(modelSessionHeaders()).toEqual({ 'x-synapse-session': token });
  });
  it('recognizes the official service separately and shows an expired connection without silently falling back', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          Response.json({
            provider: 'deepseek-cloud',
            local: false,
            available: true,
            model: 'deepseek-flash',
          }),
        )
        .mockResolvedValueOnce(
          Response.json({ provider: 'unavailable', local: false, available: false, expired: true }),
        ),
    );
    const { assistantStatus } = await import('./client');
    const { modelLabel, replyLabel } = await import('./providers');
    expect(modelLabel(await assistantStatus(signal))).toBe('deepseek-flash · 官方公网');
    expect(replyLabel('deepseek-cloud')).toContain('官方公网');
    expect(replyLabel('compatible')).toContain('内网');
    expect(await assistantStatus(signal)).toMatchObject({ expired: true, available: false });
  });
});
