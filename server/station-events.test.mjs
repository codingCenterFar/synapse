import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createStationEvents } from './station-events.mjs';

function makeService() {
  let rev = 1;
  const listeners = new Set();
  return {
    version: () => `epoch-0-${rev}`,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    emit(scope = 'station') {
      rev++;
      const payload = { version: `epoch-0-${rev}`, scope };
      for (const fn of listeners) fn(payload);
    },
    listenerCount: () => listeners.size,
  };
}

function makeHttpPair() {
  const req = Object.assign(new EventEmitter(), { socket: { setTimeout() {} } });
  const headers = new Map();
  const chunks = [];
  const res = Object.assign(new EventEmitter(), {
    statusCode: 0,
    destroyed: false,
    writableEnded: false,
    setTimeout() {},
    flushHeaders() {},
    setHeader(k, v) {
      headers.set(k.toLowerCase(), v);
    },
    write(chunk) {
      chunks.push(String(chunk));
      return true;
    },
    end(chunk) {
      if (chunk) chunks.push(String(chunk));
      res.writableEnded = true;
    },
  });
  return { req, res, headers, chunks };
}

describe('station SSE event broker', () => {
  it('sends handshake frame and coalesces burst commits within a microtask', async () => {
    const service = makeService();
    const broker = createStationEvents({ maxClients: 4, heartbeatMs: 60_000 });
    const { req, res, headers, chunks } = makeHttpPair();

    broker.handle(req, res, { service, isSessionValid: () => true });
    assert.equal(res.statusCode, 200);
    assert.equal(headers.get('content-type'), 'text/event-stream; charset=utf-8');
    assert.equal(headers.get('x-accel-buffering'), 'no');
    assert.equal(broker.count(), 1);
    assert.match(chunks[0], /^event: ready\ndata: \{"version":"epoch-0-1"\}\n\n$/);

    // Burst 3 updates synchronously -> should coalesce into 1 SSE frame with latest version
    service.emit('job');
    service.emit('campaign');
    service.emit('seminar');
    await Promise.resolve();

    assert.equal(chunks.length, 2);
    assert.match(chunks[1], /^event: update\ndata: \{"version":"epoch-0-4","scope":"seminar"\}\n\n$/);

    req.emit('close');
    assert.equal(broker.count(), 0);
    assert.equal(service.listenerCount(), 0);
    broker.close();
  });

  it('rejects connections past maxClients with 429', () => {
    const service = makeService();
    const broker = createStationEvents({ maxClients: 1, heartbeatMs: 60_000 });
    const first = makeHttpPair();
    const second = makeHttpPair();

    broker.handle(first.req, first.res, { service, isSessionValid: () => true });
    broker.handle(second.req, second.res, { service, isSessionValid: () => true });

    assert.equal(first.res.statusCode, 200);
    assert.equal(second.res.statusCode, 429);
    assert.equal(broker.count(), 1);
    broker.close();
    assert.equal(broker.count(), 0);
    assert.equal(first.res.writableEnded, true);
  });

  it('emits auth expiry and terminates stream when session becomes invalid on heartbeat or update', async () => {
    const service = makeService();
    const broker = createStationEvents({ maxClients: 4, heartbeatMs: 25 });
    let valid = true;
    const { req, res, chunks } = makeHttpPair();

    broker.handle(req, res, { service, isSessionValid: () => valid });
    valid = false;

    await new Promise((r) => setTimeout(r, 55));
    assert.equal(broker.count(), 0);
    assert.equal(res.writableEnded, true);
    assert.ok(chunks.some((c) => c.includes('event: auth') && c.includes('"expired":true')));
    broker.close();
  });
});
