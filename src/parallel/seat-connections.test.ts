import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SeatRef } from './council-types';
import type { CouncilQuery } from './study-model';

const controller = new AbortController();
const sessionName = 'shared-model';
const connection = (i: number) => ({
  slot: 'R' + i,
  model: sessionName,
  provider: 'compatible' as const,
  binding: String(i).repeat(32),
});
const input = (i: number) => ({
  action: 'apply' as const,
  provider: 'compatible' as const,
  model: sessionName,
  baseUrl: 'http://127.0.0.1:900' + i + '/v1',
  apiKey: 'synthetic-key-' + i,
});
const query: CouncilQuery = {
  question: '希望路径较短',
  summary: '本轮工作区',
  phase: 'independent',
  choices: [{ id: 'Path1', label: '一条候选' }],
};
const response = (binding: string) =>
  new Response(
    JSON.stringify({ type: 'council', text: JSON.stringify({ choice: 'Path1', text: '待核对出处。' }) }) +
      '\n{"type":"done"}\n',
    {
      headers: {
        'content-type': 'application/x-ndjson',
        'x-synapse-llm': 'compatible',
        'x-synapse-binding': binding,
      },
    },
  );
const globalToken = 'f'.repeat(64);
const globalName = 'synapse.assistant.connection.v1';
function fixture() {
  const requests: {
    slot: string;
    token: string;
    model: string;
    binding: string;
    body: string;
    path: string;
  }[] = [];
  const active = new Map<string, { session: string; binding: string }>();
  let updates = 0;
  const request = vi.fn(async (path: string, init: RequestInit) => {
    const h = new Headers(init.headers);
    const slot = h.get('x-synapse-seat') ?? '',
      token = h.get('x-synapse-session') ?? '',
      binding = h.get('x-synapse-binding') ?? '',
      model = h.get('x-synapse-model') ?? '';
    const body = String(init.body ?? '');
    requests.push({ slot, token, binding, model, path, body });
    if (path === '/__synapse/assistant/settings') {
      const old = active.get(slot);
      if (!body)
        return Response.json({
          slot,
          allowedUrls: null,
          editable: true,
          localAvailable: true,
          expired: !!token && !old,
          active: old
            ? {
                provider: 'compatible',
                hasKey: true,
                binding: old.binding,
                baseUrl: 'http://127.0.0.1:9001/v1',
                model: sessionName,
              }
            : null,
        });
      const { action } = JSON.parse(body);
      if (action === 'reset') active.delete(slot);
      if (action === 'apply') {
        const session = String(++updates).repeat(64);
        const item = { session, binding: session.slice(0, 32) };
        active.set(slot, item);
        return Response.json({ slot, ...item, elapsedMs: 1 });
      }
      return Response.json({ slot, elapsedMs: 1 });
    }
    const old = active.get(slot);
    if (!old || token !== old.session || binding !== old.binding || model !== sessionName)
      return Response.json({}, { status: 409 });
    return response(binding);
  });
  vi.stubGlobal('fetch', request);
  return { request, active, requests };
}

describe('seat-specific model transport', () => {
  const storage = new Map<string, string>();
  beforeEach(() => {
    vi.resetModules();
    storage.clear();
    storage.set(globalName, globalToken);
    vi.stubGlobal('location', { hostname: '127.0.0.1' });
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    });
  });
  afterEach(() => vi.unstubAllGlobals());
  it('isolates tokens, survives a tab reload, and keeps raw connection fields out of research requests', async () => {
    const { requests } = fixture();
    const { changeSeat, readSeat } = await import('./seat-connections');
    const { consult } = await import('./study-model');
    const { modelSessionHeaders } = await import('../assistant/model-session');
    const signal = controller.signal;
    expect((await readSeat('R1', signal)).ref).toBeUndefined();
    const one = await changeSeat('R1', input(1), signal);
    const two = await changeSeat('R2', input(2), signal);
    expect(one.ref).toEqual(connection(1));
    expect(two.ref).toEqual(connection(2));
    expect(requests.every((r) => !r.token)).toBe(true);
    for (const seat of [one.ref!, two.ref!]) {
      const payload = await consult(query, signal, { ...seat, seat });
      expect(payload.payload).toMatchObject({ choice: 'Path1' });
      const last = requests.at(-1)!;
      expect(last).toMatchObject({
        slot: seat.slot,
        model: seat.model,
        binding: seat.binding,
        path: '/__synapse/assistant',
      });
      expect(last.token).toBe(seat.binding.repeat(2));
      expect(last.body).not.toMatch(/127\.0\.0\.1|synthetic-key|x-synapse-session|apiKey|baseUrl/);
    }
    expect(modelSessionHeaders()).toEqual({ 'x-synapse-session': globalToken });
    expect([...storage.values()].every((x) => /^[a-f0-9]{64}$/.test(x))).toBe(true);
    vi.resetModules();
    const restored = await import('./seat-connections');
    expect((await restored.readSeat('R1', signal)).ref).toEqual(one.ref);
    await restored.changeSeat('R1', { action: 'reset' }, signal);
    expect((await restored.readSeat('R1', signal)).ref).toBeUndefined();
    expect((await restored.readSeat('R2', signal)).ref).toEqual(two.ref);
    expect(storage.get(globalName)).toEqual(globalToken);
  });
  it('never falls back for missing, revoked or same-name replacement connections', async () => {
    const { requests, active } = fixture();
    const { readSeat, changeSeat } = await import('./seat-connections');
    const { consult } = await import('./study-model');
    const signal = controller.signal;
    const ref = connection(1),
      expected = { ...ref, seat: ref };
    await expect(consult(query, signal, expected)).rejects.toThrow('已失效');
    await expect(consult(query, signal)).rejects.toThrow('绑定');
    await expect(consult({ ...query, phase: 'design', choices: [], seatCount: 2 }, signal)).rejects.toThrow(
      '绑定',
    );
    await expect(readSeat('R5', signal)).rejects.toThrow('编号');
    expect(requests).toEqual([]);
    await changeSeat('R1', input(1), signal);
    await changeSeat('R1', input(2), signal);
    await expect(consult(query, signal, expected)).rejects.toThrow('变化或过期');
    expect(requests.every((r) => r.token !== globalToken)).toBe(true);
    active.clear();
    expect((await readSeat('R1', signal)).expired).toBe(true);
    await expect(consult(query, signal, expected)).rejects.toThrow('已失效');
    expect(storage.size).toBe(1);
  });
  it('discards a late response when a connection rotates during generation', async () => {
    const { request } = fixture();
    const { changeSeat } = await import('./seat-connections');
    const { consult } = await import('./study-model');
    const signal = controller.signal;
    const seat = connection(1);
    await changeSeat('R1', input(1), signal);
    let finish!: (value: Response) => void;
    request.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    const pending = consult(query, signal, { ...seat, seat });
    await changeSeat('R1', input(2), signal);
    finish(response(seat.binding));
    await expect(pending).rejects.toThrow('已更新');
  });
  it('refuses malformed references and responses from other bindings', async () => {
    const { request } = fixture();
    const { changeSeat } = await import('./seat-connections');
    const { consult } = await import('./study-model');
    const signal = controller.signal;
    const seat = connection(1);
    await changeSeat('R1', input(1), signal);
    const invalid = { ...seat, binding: 'not-a-public-binding' } as SeatRef;
    await expect(consult(query, signal, { ...seat, seat: invalid })).rejects.toThrow('核对');
    request.mockResolvedValueOnce(response(connection(2).binding));
    await expect(consult(query, signal, { ...seat, seat })).rejects.toThrow('未返回有效结果');
  });
});
