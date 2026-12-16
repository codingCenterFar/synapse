import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assistantStatus, localStatus, respond } from './client';

function query() {
  return {
    scope: { view: 'editor' as const, name: '测试', hint: '虚拟页面', key: 'test' },
    mode: 'chat' as const,
    provider: 'deepseek' as const,
    available: true,
    signal: new AbortController().signal,
    question: '测试问答',
    history: '仅供测试',
    status: vi.fn(),
    chunk: vi.fn(),
  };
}

describe('configured intranet assistant', () => {
  beforeEach(() => vi.stubGlobal('location', { hostname: '127.0.0.1', protocol: 'http:' }));
  afterEach(() => vi.unstubAllGlobals());
  it('returns only recognized display names and never trusts arbitrary model metadata', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          provider: 'deepseek',
          available: true,
          local: false,
          model: 'DeepSeek',
          url: 'sensitive',
          apiKey: 'sensitive',
        }),
      )
      .mockResolvedValueOnce(
        Response.json({ provider: 'third-party', model: 'DeepSeek', local: false, available: true }),
      )
      .mockResolvedValueOnce(Response.json({ available: true, local: true, model: 'Qwen3 1.7B' }));
    vi.stubGlobal('fetch', fetcher);
    const { signal } = query();
    expect(await assistantStatus(signal)).toEqual({
      provider: 'deepseek',
      model: 'DeepSeek',
      available: true,
    });
    expect(await localStatus(signal)).toBe(false);
    expect(await localStatus(signal)).toBe(true);
    for (const [url, request] of fetcher.mock.calls) {
      expect(url).toBe('/__synapse/assistant');
      expect(request).toMatchObject({ redirect: 'error', credentials: 'omit' });
    }
  });
  it('keeps private settings out of the browser request and preserves a known provider without a header', async () => {
    const fetcher = vi.fn(
      async (_url: string, _options: RequestInit) =>
        new Response('{"type":"delta","text":"测试回答"}\n{"type":"done","text":""}\n', {
          headers: { 'content-type': 'application/x-ndjson' },
        }),
    );
    vi.stubGlobal('fetch', fetcher);
    const request = query();
    const answer = await respond(request);
    expect(answer).toMatchObject({ kind: 'model', provider: 'deepseek', answer: { text: '测试回答' } });
    const [url, options] = fetcher.mock.calls[0];
    expect(url).toBe('/__synapse/assistant');
    expect(options.headers).toEqual({ 'content-type': 'application/json', 'x-synapse-llm': 'deepseek' });
    expect(JSON.parse(String(options.body))).toEqual({
      question: '测试问答',
      history: '仅供测试',
      context: '虚拟页面',
      choices: [],
    });
  });
  it('does not switch to Qwen or leak upstream errors on enterprise failure', async () => {
    const fetcher = vi.fn(async () => new Response('sensitive error text', { status: 503 }));
    vi.stubGlobal('fetch', fetcher);
    const unavailable = await respond({ ...query(), available: false });
    expect(unavailable).toMatchObject({ kind: 'help', answer: { title: '内网 DeepSeek 暂不可用' } });
    expect(fetcher).not.toHaveBeenCalled();
    await expect(respond(query())).rejects.toThrow(/^内网 DeepSeek 暂不可用，可先使用工作台工具。$/);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('keeps service calls disabled on an untrusted browser origin', async () => {
    vi.stubGlobal('location', { hostname: 'external.invalid', protocol: 'https:' });
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    expect(await localStatus(query().signal)).toBe(false);
    expect((await respond(query())).kind).toBe('help');
    expect(fetcher).not.toHaveBeenCalled();
  });
});
