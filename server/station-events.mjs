// Authenticated Server-Sent Events (SSE) broker for Station & Seminar live updates.
// Sends only lightweight version/scope notifications (never sensitive payloads or secrets)
// and re-validates session liveness on every heartbeat.

export function createStationEvents({ maxClients = 32, heartbeatMs = 25_000 } = {}) {
  const clients = new Set();

  function remove(client) {
    if (!clients.has(client)) return;
    clients.delete(client);
    if (client.heartbeat) {
      clearInterval(client.heartbeat);
      client.heartbeat = null;
    }
    if (client.unsubscribe) {
      client.unsubscribe();
      client.unsubscribe = null;
    }
  }

  function writeFrame(res, event, data) {
    if (res.destroyed || res.writableEnded) return false;
    try {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      return true;
    } catch {
      return false;
    }
  }

  function handle(req, res, { service, isSessionValid }) {
    if (clients.size >= maxClients) {
      res.statusCode = 429;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify({ error: '实时连接数已达上限，已自动切换为轮询模式。' }));
      return;
    }

    req.socket?.setTimeout?.(0);
    res.setTimeout?.(0);
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.flushHeaders?.();

    const client = {
      res,
      heartbeat: null,
      unsubscribe: null,
      pending: null,
      scheduled: false,
    };
    clients.add(client);

    const drop = () => {
      remove(client);
      if (!res.destroyed && !res.writableEnded) {
        try {
          res.end();
        } catch {}
      }
    };

    req.once?.('close', () => remove(client));
    res.once?.('close', () => remove(client));
    res.once?.('error', () => remove(client));

    // Initial handshake frame
    if (!writeFrame(res, 'ready', { version: service.version() })) {
      drop();
      return;
    }

    // Coalesce rapid state commits within the same microtask into one update event.
    client.unsubscribe = service.subscribe((event) => {
      if (!clients.has(client)) return;
      client.pending = event;
      if (client.scheduled) return;
      client.scheduled = true;
      queueMicrotask(() => {
        client.scheduled = false;
        if (!clients.has(client) || !client.pending) return;
        const payload = client.pending;
        client.pending = null;
        if (!isSessionValid()) {
          writeFrame(res, 'auth', { expired: true });
          drop();
          return;
        }
        if (!writeFrame(res, 'update', payload)) drop();
      });
    });

    client.heartbeat = setInterval(() => {
      if (!clients.has(client)) return;
      if (!isSessionValid()) {
        writeFrame(res, 'auth', { expired: true });
        drop();
        return;
      }
      if (res.destroyed || res.writableEnded) {
        remove(client);
        return;
      }
      try {
        res.write(': keepalive\n\n');
      } catch {
        drop();
      }
    }, heartbeatMs);
    client.heartbeat.unref?.();
  }

  function close() {
    for (const client of [...clients]) {
      const { res } = client;
      remove(client);
      if (!res.destroyed && !res.writableEnded) {
        try {
          res.end();
        } catch {}
      }
    }
  }

  function count() {
    return clients.size;
  }

  return Object.freeze({ handle, close, count });
}
