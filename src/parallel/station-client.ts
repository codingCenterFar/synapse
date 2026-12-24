import type { StationInfo } from './station-types';
export class StationFailure extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
export async function station<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch('/__synapse/station/' + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'X-Synapse-Station': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(body ? 80000 : 15000),
  });
  if (!response.headers.get('content-type')?.includes('application/json'))
    throw new StationFailure('工作台未提供值守服务。', response.status);
  const value = await response.json();
  if (!response.ok) throw new StationFailure(value.error || '操作未完成，请重试。', response.status);
  return value;
}
export function stationInfo() {
  return import.meta.env.DEV
    ? Promise.resolve<StationInfo>({ enabled: false })
    : station<StationInfo>('health');
}

export interface StationUpdateEvent {
  version: string;
  scope: string;
}

export interface StationStreamHandlers {
  onUpdate: (event: StationUpdateEvent) => void;
  onAuthExpired?: () => void;
  onStatus?: (live: boolean) => void;
  fetchImpl?: typeof fetch;
  initialBackoffMs?: number;
  maxBackoffMs?: number;
}

export function parseSseBlock(block: string): { event: string; data: string } | null {
  let event = 'message';
  const dataLines: string[] = [];
  for (const rawLine of block.split(/\r?\n/)) {
    if (!rawLine || rawLine.startsWith(':')) continue;
    const colon = rawLine.indexOf(':');
    const field = colon === -1 ? rawLine : rawLine.slice(0, colon);
    let value = colon === -1 ? '' : rawLine.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') event = value;
    else if (field === 'data') dataLines.push(value);
  }
  if (!dataLines.length) return null;
  return { event, data: dataLines.join('\n') };
}

/**
 * Subscribe to /__synapse/station/events via streaming fetch (preserving
 * X-Synapse-Station anti-CSRF header and same-origin cookies). Automatically
 * reconnects with exponential backoff and reports live status for polling fallback.
 */
export function subscribeStation({
  onUpdate,
  onAuthExpired,
  onStatus,
  fetchImpl,
  initialBackoffMs = 1500,
  maxBackoffMs = 20000,
}: StationStreamHandlers): () => void {
  if (!fetchImpl && import.meta.env.DEV) {
    onStatus?.(false);
    return () => {};
  }
  const transport = fetchImpl ?? globalThis.fetch;
  let closed = false;
  let live = false;
  let backoff = initialBackoffMs;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let activeCtrl: AbortController | null = null;

  const setLive = (next: boolean) => {
    if (live === next) return;
    live = next;
    onStatus?.(next);
  };

  const clearTimer = () => {
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };

  const scheduleReconnect = (delayMs = backoff) => {
    if (closed) return;
    clearTimer();
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (!closed) void connect();
    }, delayMs);
    backoff = Math.min(maxBackoffMs, Math.round(backoff * 1.8));
  };

  const dispatchBlock = (block: string): 'stop' | 'ok' => {
    const parsed = parseSseBlock(block);
    if (!parsed) return 'ok';
    if (parsed.event === 'ready') {
      backoff = initialBackoffMs;
      setLive(true);
      return 'ok';
    }
    if (parsed.event === 'auth') {
      closed = true;
      setLive(false);
      onAuthExpired?.();
      return 'stop';
    }
    if (parsed.event === 'update') {
      try {
        const payload = JSON.parse(parsed.data) as Partial<StationUpdateEvent>;
        if (typeof payload.version === 'string') {
          onUpdate({ version: payload.version, scope: typeof payload.scope === 'string' ? payload.scope : 'station' });
        }
      } catch {
        // Ignore malformed frame.
      }
    }
    return 'ok';
  };

  async function connect() {
    if (closed) return;
    activeCtrl?.abort();
    const ctrl = new AbortController();
    activeCtrl = ctrl;
    try {
      const response = await transport('/__synapse/station/events', {
        method: 'GET',
        headers: { 'X-Synapse-Station': '1', Accept: 'text/event-stream' },
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        signal: ctrl.signal,
      });
      if (closed || ctrl.signal.aborted) return;
      if (response.status === 401) {
        closed = true;
        setLive(false);
        onAuthExpired?.();
        return;
      }
      const contentType = response.headers.get('content-type') ?? '';
      if (!response.ok || !contentType.includes('text/event-stream') || !response.body) {
        setLive(false);
        // Back off slower if server doesn't expose SSE endpoint (404/405).
        scheduleReconnect([404, 405].includes(response.status) ? maxBackoffMs : backoff);
        return;
      }

      backoff = initialBackoffMs;
      setLive(true);
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      try {
        while (!closed && !ctrl.signal.aborted) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const parts = buffer.split(/\r?\n\r?\n/);
          buffer = parts.pop() ?? '';
          for (const part of parts) {
            if (dispatchBlock(part) === 'stop') return;
          }
        }
      } finally {
        void reader.cancel().catch(() => {});
      }
    } catch {
      if (closed || ctrl.signal.aborted) return;
    }
    if (!closed) {
      setLive(false);
      scheduleReconnect();
    }
  }

  const onVisible = () => {
    if (closed || typeof document === 'undefined' || document.hidden || live) return;
    if (reconnectTimer !== null) {
      clearTimer();
      backoff = initialBackoffMs;
      void connect();
    }
  };
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisible);
  }

  void connect();

  return () => {
    closed = true;
    clearTimer();
    activeCtrl?.abort();
    activeCtrl = null;
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisible);
    }
    setLive(false);
  };
}
