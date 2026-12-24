import { describe, expect, it, vi } from 'vitest';
import { parseSseBlock, subscribeStation, type StationUpdateEvent } from './station-client';

function streamResponse(chunks: string[], status = 200, contentType = 'text/event-stream; charset=utf-8') {
  const encoder = new TextEncoder();
  let index = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index < chunks.length) {
        controller.enqueue(encoder.encode(chunks[index++]));
      } else {
        controller.close();
      }
    },
  });
  return new Response(stream, { status, headers: { 'content-type': contentType } });
}

describe('station fetch-SSE client', () => {
  it('parses standard SSE frames and ignores comment heartbeats', () => {
    expect(parseSseBlock(': keepalive')).toBeNull();
    expect(parseSseBlock('event: update\ndata: {"version":"v2","scope":"job"}')).toEqual({
      event: 'update',
      data: '{"version":"v2","scope":"job"}',
    });
    expect(parseSseBlock('event: ready\r\ndata: {"version":"v1"}')).toEqual({
      event: 'ready',
      data: '{"version":"v1"}',
    });
  });

  it('delivers fragmented update frames and sends X-Synapse-Station header', async () => {
    const updates: StationUpdateEvent[] = [];
    const statuses: boolean[] = [];
    let capturedHeaders: HeadersInit | undefined;
    let calls = 0;

    const fakeFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      calls++;
      capturedHeaders = init?.headers;
      if (calls === 1) {
        return streamResponse([
          'event: ready\ndata: {"version":"e-0-1"}\n\n',
          ': keepalive\n\n',
          'event: update\nda',
          'ta: {"version":"e-0-2","scope":"campaign"}\n\n',
        ]);
      }
      // Keep second connection hanging until aborted
      return new Response(
        new ReadableStream({
          start() {},
        }),
        { status: 200, headers: { 'content-type': 'text/event-stream' } },
      );
    }) as unknown as typeof fetch;

    const stop = subscribeStation({
      fetchImpl: fakeFetch,
      initialBackoffMs: 15,
      maxBackoffMs: 60,
      onUpdate: (ev) => updates.push(ev),
      onStatus: (live) => statuses.push(live),
    });

    await new Promise((r) => setTimeout(r, 40));
    stop();

    expect(capturedHeaders).toMatchObject({ 'X-Synapse-Station': '1', Accept: 'text/event-stream' });
    expect(updates).toEqual([{ version: 'e-0-2', scope: 'campaign' }]);
    expect(statuses[0]).toBe(true);
    expect(statuses.at(-1)).toBe(false);
  });

  it('invokes onAuthExpired and halts reconnection on 401 or auth event', async () => {
    const expired1 = vi.fn();
    const fetch401 = vi.fn(async () => new Response('{"error":"unauth"}', { status: 401 })) as unknown as typeof fetch;
    const stop1 = subscribeStation({
      fetchImpl: fetch401,
      initialBackoffMs: 10,
      onUpdate: () => {},
      onAuthExpired: expired1,
    });
    await new Promise((r) => setTimeout(r, 35));
    stop1();
    expect(expired1).toHaveBeenCalledTimes(1);
    expect(fetch401).toHaveBeenCalledTimes(1);

    const expired2 = vi.fn();
    const fetchAuthFrame = vi.fn(async () =>
      streamResponse(['event: ready\ndata: {"version":"v1"}\n\n', 'event: auth\ndata: {"expired":true}\n\n']),
    ) as unknown as typeof fetch;
    const stop2 = subscribeStation({
      fetchImpl: fetchAuthFrame,
      initialBackoffMs: 10,
      onUpdate: () => {},
      onAuthExpired: expired2,
    });
    await new Promise((r) => setTimeout(r, 35));
    stop2();
    expect(expired2).toHaveBeenCalledTimes(1);
    expect(fetchAuthFrame).toHaveBeenCalledTimes(1);
  });
});
