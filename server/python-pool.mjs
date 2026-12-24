// Reusable, bounded warm worker pool for line-delimited JSON Python engines.
// Safety invariants:
// - Strictly one request per worker at a time (no cross-request interleaving).
// - Timeout, client abort, oversized output, or malformed framing SIGKILLs the
//   affected worker immediately and never returns it to the idle pool.
// - Periodic worker recycling caps long-term native memory growth; idle timers
//   reclaim all memory during quiet periods.
import { spawn as nodeSpawn } from 'node:child_process';

export class PoolError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export function clampWorkers(raw, fallback = 2, min = 1, max = 4) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n >= min && n <= max ? n : fallback;
}

export function createPythonPool({
  command,
  args = [],
  cwd,
  env,
  maxWorkers = 2,
  maxRequestsPerWorker = 32,
  idleMs = 240_000,
  timeoutMs = 55_000,
  maxOutputBytes = 4 * 1024 * 1024,
  spawnImpl = nodeSpawn,
}) {
  const pool = new Set();
  let closed = false;
  const metrics = {
    totalHandled: 0,
    warmHits: 0,
    coldStarts: 0,
    recycled: 0,
    killed: 0,
  };

  function clearIdle(entry) {
    if (entry.idleTimer) {
      clearTimeout(entry.idleTimer);
      entry.idleTimer = null;
    }
  }

  function terminate(entry, reason = 'kill') {
    clearIdle(entry);
    if (entry.dead) return;
    entry.dead = true;
    pool.delete(entry);
    if (reason === 'kill') metrics.killed++;
    else if (reason === 'recycle') metrics.recycled++;
    try {
      if (entry.child.exitCode === null && !entry.child.killed) {
        entry.child.kill('SIGKILL');
      }
    } catch {
      // Process already gone.
    }
  }

  function gracefulRetire(entry) {
    clearIdle(entry);
    if (entry.dead) return;
    entry.dead = true;
    pool.delete(entry);
    metrics.recycled++;
    try {
      entry.child.stdin?.end();
    } catch {
      // Ignore broken pipe.
    }
    const guard = setTimeout(() => {
      try {
        if (entry.child.exitCode === null && !entry.child.killed) entry.child.kill('SIGKILL');
      } catch {}
    }, 1500);
    guard.unref?.();
  }

  function armIdle(entry) {
    clearIdle(entry);
    if (entry.dead || idleMs <= 0) return;
    entry.idleTimer = setTimeout(() => {
      if (!entry.busy && !entry.dead) gracefulRetire(entry);
    }, idleMs);
    entry.idleTimer.unref?.();
  }

  function createWorker() {
    metrics.coldStarts++;
    const child = spawnImpl(command, args, {
      cwd,
      env,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    const entry = {
      child,
      busy: false,
      dead: false,
      handled: 0,
      buffer: '',
      idleTimer: null,
      inflight: null,
    };
    pool.add(entry);

    const failInflight = (code, message) => {
      const current = entry.inflight;
      entry.inflight = null;
      entry.busy = false;
      if (current) current.reject(new PoolError(code, message));
    };

    const crash = () => {
      if (entry.dead) return;
      terminate(entry, 'crash');
      failInflight('WORKER_ERROR', '本机工作进程异常退出。');
    };

    child.once('error', crash);
    child.stdin?.once('error', crash);
    child.once('close', () => {
      if (entry.dead) {
        failInflight('WORKER_ERROR', '本机工作进程已终止。');
        return;
      }
      entry.dead = true;
      clearIdle(entry);
      pool.delete(entry);
      failInflight('WORKER_ERROR', '本机工作进程意外退出。');
    });

    child.stdout?.setEncoding?.('utf8');
    child.stdout?.on('data', (chunk) => {
      if (entry.dead) return;
      const text = typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
      if (!entry.inflight) {
        // Unexpected stdout while idle implies desynchronized framing; discard worker.
        terminate(entry, 'kill');
        return;
      }
      entry.buffer += text;
      if (Buffer.byteLength(entry.buffer, 'utf8') > maxOutputBytes) {
        terminate(entry, 'kill');
        failInflight('OVERFLOW', '模型响应超出上限。');
        return;
      }
      const nl = entry.buffer.indexOf('\n');
      if (nl === -1) return;
      const line = entry.buffer.slice(0, nl);
      const trailing = entry.buffer.slice(nl + 1);
      entry.buffer = '';
      if (trailing.length > 0) {
        // Extra framing bytes indicate protocol drift; fulfill or discard cleanly.
        terminate(entry, 'kill');
        failInflight('PROTOCOL', '工作进程输出帧异常。');
        return;
      }
      const current = entry.inflight;
      entry.inflight = null;
      entry.busy = false;
      entry.handled++;
      metrics.totalHandled++;
      if (closed || entry.handled >= maxRequestsPerWorker) {
        gracefulRetire(entry);
      } else {
        armIdle(entry);
      }
      current.resolve(line);
    });

    return entry;
  }

  function acquire() {
    for (const entry of pool) {
      if (!entry.busy && !entry.dead) {
        clearIdle(entry);
        entry.busy = true;
        metrics.warmHits++;
        return entry;
      }
    }
    if (pool.size >= maxWorkers) {
      throw new PoolError('BUSY', '本机工作池繁忙，请稍后重试。');
    }
    const entry = createWorker();
    entry.busy = true;
    return entry;
  }

  function run(payload, { signal, timeout = timeoutMs } = {}) {
    if (closed) return Promise.reject(new PoolError('CLOSED', '服务已关闭。'));
    if (signal?.aborted) return Promise.reject(new PoolError('ABORTED', '请求已取消。'));

    let entry;
    try {
      entry = acquire();
    } catch (err) {
      return Promise.reject(err);
    }

    return new Promise((resolve, reject) => {
      let settled = false;
      let timer = null;

      const cleanup = () => {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        if (signal) signal.removeEventListener('abort', onAbort);
      };

      const finishResolve = (line) => {
        if (settled) return;
        settled = true;
        cleanup();
        try {
          resolve(JSON.parse(line));
        } catch {
          terminate(entry, 'kill');
          reject(new PoolError('PROTOCOL', '工作进程返回无效 JSON。'));
        }
      };

      const finishReject = (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      };

      const onAbort = () => {
        if (settled) return;
        entry.inflight = null;
        entry.busy = false;
        terminate(entry, 'kill');
        finishReject(new PoolError('ABORTED', '请求已取消。'));
      };

      if (signal) signal.addEventListener('abort', onAbort, { once: true });

      timer = setTimeout(() => {
        if (settled) return;
        entry.inflight = null;
        entry.busy = false;
        terminate(entry, 'kill');
        finishReject(new PoolError('TIMEOUT', '本机推理超时。'));
      }, timeout);
      timer.unref?.();

      entry.inflight = { resolve: finishResolve, reject: finishReject };

      try {
        entry.child.stdin.write(JSON.stringify(payload) + '\n');
      } catch {
        entry.inflight = null;
        entry.busy = false;
        terminate(entry, 'kill');
        finishReject(new PoolError('WORKER_ERROR', '无法向工作进程写入请求。'));
      }
    });
  }

  function close() {
    closed = true;
    for (const entry of [...pool]) {
      const current = entry.inflight;
      entry.inflight = null;
      entry.busy = false;
      terminate(entry, 'kill');
      if (current) current.reject(new PoolError('CLOSED', '服务已关闭。'));
    }
  }

  function stats() {
    let busy = 0;
    for (const entry of pool) if (entry.busy) busy++;
    return {
      active: pool.size,
      busy,
      idle: pool.size - busy,
      maxWorkers,
      ...metrics,
    };
  }

  return Object.freeze({ run, close, stats });
}
