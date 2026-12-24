import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { clampWorkers, createPythonPool, PoolError } from './python-pool.mjs';

function makeFakeChild(behavior) {
  const child = new EventEmitter();
  child.stdin = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stdout.setEncoding = () => {};
  child.exitCode = null;
  child.killed = false;
  child.kill = () => {
    if (child.killed) return;
    child.killed = true;
    child.exitCode = 137;
    queueMicrotask(() => child.emit('close', 137));
  };
  child.stdin.end = () => {
    if (child.exitCode === null) {
      child.exitCode = 0;
      queueMicrotask(() => child.emit('close', 0));
    }
  };
  child.stdin.write = (line) => {
    behavior(child, line);
    return true;
  };
  return child;
}

describe('python warm worker pool', () => {
  it('clamps worker counts safely within bounds', () => {
    assert.equal(clampWorkers(undefined, 2), 2);
    assert.equal(clampWorkers('3', 2), 3);
    assert.equal(clampWorkers('99', 2), 2);
    assert.equal(clampWorkers('0', 2), 2);
    assert.equal(clampWorkers('abc', 2), 2);
  });

  it('reuses warm workers across sequential requests and respects maxWorkers concurrency', async () => {
    let spawns = 0;
    const pending = [];
    const pool = createPythonPool({
      command: 'python',
      maxWorkers: 2,
      maxRequestsPerWorker: 10,
      idleMs: 60_000,
      spawnImpl: () => {
        spawns++;
        return makeFakeChild((child, line) => {
          const req = JSON.parse(line);
          if (req.hold) {
            pending.push(() => child.stdout.emit('data', JSON.stringify({ ok: req.id }) + '\n'));
          } else {
            queueMicrotask(() => child.stdout.emit('data', JSON.stringify({ ok: req.id }) + '\n'));
          }
        });
      },
    });

    const first = await pool.run({ id: 1 });
    assert.deepEqual(first, { ok: 1 });
    assert.equal(spawns, 1);

    const second = await pool.run({ id: 2 });
    assert.deepEqual(second, { ok: 2 });
    assert.equal(spawns, 1);
    assert.equal(pool.stats().warmHits, 1);
    assert.equal(pool.stats().coldStarts, 1);

    // Fill both slots concurrently; third request must fail fast with BUSY.
    const p1 = pool.run({ id: 3, hold: true });
    const p2 = pool.run({ id: 4, hold: true });
    await assert.rejects(() => pool.run({ id: 5 }), (err) => err instanceof PoolError && err.code === 'BUSY');
    assert.equal(spawns, 2);

    for (const release of pending) release();
    assert.deepEqual(await Promise.all([p1, p2]), [{ ok: 3 }, { ok: 4 }]);
    pool.close();
  });

  it('SIGKILLs a timed-out or aborted worker and replaces it cleanly on the next request', async () => {
    const killed = [];
    let seq = 0;
    const pool = createPythonPool({
      command: 'python',
      maxWorkers: 1,
      timeoutMs: 40,
      idleMs: 60_000,
      spawnImpl: () => {
        const id = ++seq;
        const child = makeFakeChild((c, line) => {
          const req = JSON.parse(line);
          if (!req.hang) {
            queueMicrotask(() => c.stdout.emit('data', JSON.stringify({ worker: id, id: req.id }) + '\n'));
          }
        });
        const origKill = child.kill;
        child.kill = () => {
          killed.push(id);
          origKill();
        };
        return child;
      },
    });

    // Timeout kills worker #1
    await assert.rejects(() => pool.run({ id: 1, hang: true }), (err) => err.code === 'TIMEOUT');
    assert.deepEqual(killed, [1]);
    assert.equal(pool.stats().active, 0);

    // Abort kills worker #2
    const ac = new AbortController();
    const p = pool.run({ id: 2, hang: true }, { signal: ac.signal, timeout: 5000 });
    ac.abort();
    await assert.rejects(() => p, (err) => err.code === 'ABORTED');
    assert.deepEqual(killed, [1, 2]);

    // Worker #3 serves normally
    assert.deepEqual(await pool.run({ id: 3 }), { worker: 3, id: 3 });
    pool.close();
  });

  it('recycles workers after maxRequestsPerWorker and after idle expiration', async () => {
    let spawns = 0;
    const pool = createPythonPool({
      command: 'python',
      maxWorkers: 1,
      maxRequestsPerWorker: 2,
      idleMs: 30,
      spawnImpl: () => {
        spawns++;
        return makeFakeChild((child, line) => {
          const req = JSON.parse(line);
          queueMicrotask(() => child.stdout.emit('data', JSON.stringify({ spawn: spawns, n: req.n }) + '\n'));
        });
      },
    });

    assert.deepEqual(await pool.run({ n: 1 }), { spawn: 1, n: 1 });
    assert.deepEqual(await pool.run({ n: 2 }), { spawn: 1, n: 2 });
    // Recycled after 2 requests -> next call cold-starts spawn #2
    assert.equal(pool.stats().active, 0);
    assert.deepEqual(await pool.run({ n: 3 }), { spawn: 2, n: 3 });
    assert.equal(pool.stats().active, 1);

    // Wait past idleMs -> idle timer reclaims spawn #2
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(pool.stats().active, 0);
    assert.ok(pool.stats().recycled >= 2);
    pool.close();
  });

  it('terminates workers producing oversized output or invalid JSON', async () => {
    let mode = 'big';
    const pool = createPythonPool({
      command: 'python',
      maxWorkers: 1,
      maxOutputBytes: 32,
      spawnImpl: () =>
        makeFakeChild((child) => {
          queueMicrotask(() => {
            child.stdout.emit('data', mode === 'big' ? 'x'.repeat(64) + '\n' : 'not-json\n');
          });
        }),
    });

    await assert.rejects(() => pool.run({ a: 1 }), (err) => err.code === 'OVERFLOW');
    assert.equal(pool.stats().active, 0);

    mode = 'badjson';
    await assert.rejects(() => pool.run({ a: 2 }), (err) => err.code === 'PROTOCOL');
    assert.equal(pool.stats().active, 0);
    pool.close();
  });
});
