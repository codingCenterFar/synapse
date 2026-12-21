import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import type { SeatRef } from './council-types';
import type { PoolRef } from './pool-types';

const signal = new AbortController().signal;
const passphrase = 'local-test-vault-password';
const input = {
  action: 'apply' as const,
  provider: 'compatible' as const,
  model: 'simulated-agent',
  baseUrl: 'http://127.0.0.1:9911/v1',
  apiKey: 'ephemeral-synthetic-test-key',
};
const local = { action: 'apply' as const, provider: 'local' as const };
const asSeat = ({ id, model, provider, binding }: PoolRef, slot = 'R1'): SeatRef => ({
  slot,
  poolId: id,
  model,
  provider,
  binding,
});
function storage() {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => values.set(k, v),
    removeItem: (k: string) => values.delete(k),
  };
}
function fixture() {
  const tab = storage(),
    saved = storage();
  vi.stubGlobal('sessionStorage', tab);
  vi.stubGlobal('localStorage', saved);
  let count = 0;
  const active = new Map<
    string,
    { session: string; binding: string; deployment: string; model: string; provider: string }
  >();
  const requests: { id: string; slot: string; token: string; body: string; path: string }[] = [];
  let unavailable = '';
  const request = vi.fn(async (path: string, init: RequestInit) => {
    const h = new Headers(init.headers),
      id = h.get('x-synapse-pool') ?? '',
      slot = h.get('x-synapse-seat') ?? '';
    const token = h.get('x-synapse-session') ?? '',
      body = String(init.body ?? '');
    requests.push({ id, slot, token, body, path });
    const payload = body ? JSON.parse(body) : {};
    const found = active.get(id),
      current = found && found.session === token ? found : undefined;
    if (path === '/__synapse/assistant/settings') {
      if (!body)
        return Response.json({
          poolId: id,
          localAvailable: true,
          editable: true,
          allowedUrls: null,
          active: current,
          expired: !!token && !current,
        });
      if (payload.action === 'test') return Response.json({ poolId: id, elapsedMs: 1 });
      if (payload.action === 'discover')
        return Response.json({ poolId: id, models: ['agent-v1', 'agent-v1', 'org/model:3b'] });
      if (payload.action === 'reset') {
        active.delete(id);
        return Response.json({ poolId: id, elapsedMs: 0 });
      }
      if (id === unavailable) return Response.json({ error: 'network' }, { status: 502 });
      const item = {
        session: (++count).toString(16).padStart(64, 'a'),
        binding: count.toString(16).padStart(32, 'b'),
        provider: payload.provider,
        model: payload.model ?? 'Qwen3 1.7B',
        deployment: id.slice(-1).repeat(32),
        profileId: 'c'.repeat(32),
      };
      active.set(id, item);
      return Response.json({ poolId: id, ...item, elapsedMs: 1 });
    }
    if (
      !current ||
      current.binding !== h.get('x-synapse-binding') ||
      current.model !== h.get('x-synapse-model')
    )
      return Response.json({}, { status: 409 });
    const event =
      payload.purpose === 'study'
        ? { type: 'decision', text: JSON.parse(payload.context).phase === 'benchmark' ? 'B' : 'Squad2' }
        : { type: 'council', text: JSON.stringify({ choice: 'PickA', text: '请核实依据。' }) };
    return new Response(JSON.stringify(event) + '\n{"type":"done"}\n', {
      headers: {
        'x-synapse-binding': current.binding,
        'x-synapse-llm': current.provider,
        'content-type': 'application/x-ndjson',
      },
    });
  });
  vi.stubGlobal('fetch', request);
  return { tab, saved, requests, active, fail: (id: string) => (unavailable = id) };
}
beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('location', { hostname: '127.0.0.1' });
});
afterEach(() => vi.unstubAllGlobals());

describe('reusable pool connections', () => {
  it('discovers models without attaching any existing session or modifying the selected deployment', async () => {
    const { requests, tab, saved } = fixture();
    const { changePool, readPool } = await import('./pool-connections');
    const { discoverPool } = await import('./pool-probe');
    const chosen = (await changePool('P4', input, signal)).ref!;
    expect(chosen.profileId).toBe('c'.repeat(32));
    const stored = [...tab.values];
    await expect(discoverPool('R1', input.baseUrl, input.apiKey, signal)).rejects.toThrow('编号');
    await expect(discoverPool('P4', input.baseUrl, input.apiKey, AbortSignal.abort())).rejects.toThrow();
    expect(requests).toHaveLength(1);
    expect(await discoverPool('P4', input.baseUrl, '', signal)).toEqual(['agent-v1', 'org/model:3b']);
    expect(requests.at(-1)).toMatchObject({
      id: 'P4',
      slot: '',
      token: '',
      path: '/__synapse/assistant/settings',
    });
    expect(JSON.parse(requests.at(-1)!.body)).toEqual({
      action: 'discover',
      provider: 'compatible',
      apiKey: '',
      baseUrl: input.baseUrl,
    });
    expect((await readPool('P4', signal)).ref).toEqual(chosen);
    expect([...tab.values]).toEqual(stored);
    expect(saved.values.size).toBe(0);
  });
  it('rejects unexpected discovery metadata, credential echoes, URL-shaped names and a mismatched scope', async () => {
    const { discoverPool } = await import('./pool-probe');
    for (const data of [
      { poolId: 'P2', models: ['chat'] },
      { poolId: 'P1', models: ['chat'], session: 'unexpected' },
      { poolId: 'P1', models: [input.apiKey] },
      { poolId: 'P1', models: [input.baseUrl] },
      { poolId: 'P1', models: Array(129).fill('chat') },
    ]) {
      vi.stubGlobal('fetch', async () => Response.json(data));
      await expect(discoverPool('P1', input.baseUrl, input.apiKey, signal)).rejects.toThrow('核对');
    }
  });
  it('routes a benchmark only to its pool entry and drops grading metadata before dispatch', async () => {
    const { requests } = fixture();
    const { changePool } = await import('./pool-connections');
    const { selectAction } = await import('./study-model');
    const seat = asSeat((await changePool('P6', input, signal)).ref!);
    const question = {
      phase: 'benchmark' as const,
      question: '哪个数更大？',
      summary: '甲与乙',
      expected: 'B',
      skill: 'materials',
      choices: [
        { id: 'A', label: '三', correct: false },
        { id: 'B', label: '五', correct: true },
      ],
    };
    await expect(selectAction(question, signal)).rejects.toThrow('模型池');
    await expect(selectAction(question, signal, { ...seat, seat: { ...seat, slot: 'R2' } })).rejects.toThrow(
      '模型池',
    );
    expect(requests).toHaveLength(1);
    expect((await selectAction(question, signal, { ...seat, seat })).choice).toBe('B');
    expect(requests.at(-1)).toMatchObject({ id: 'P6', slot: 'R1' });
    expect(JSON.parse(requests.at(-1)!.body)).toEqual({
      question: question.question,
      history: '',
      purpose: 'study',
      context: JSON.stringify({ phase: 'benchmark', summary: question.summary }),
      choices: [
        { id: 'A', label: '三' },
        { id: 'B', label: '五' },
      ],
    });
  });
  it('keeps role and pool capabilities separate, restricts team selection to R1, and rejects old bindings', async () => {
    const { tab, requests, active } = fixture();
    tab.setItem('synapse.council.connection.v1.R1', 'f'.repeat(64));
    const { changePool, readPool } = await import('./pool-connections');
    const { selectAction, consult } = await import('./study-model');
    await expect(readPool('R1', signal)).rejects.toThrow('编号');
    await expect(changePool('P9', input, signal)).rejects.toThrow('编号');
    const chair = asSeat((await changePool('P8', input, signal)).ref!);
    const invite = asSeat((await changePool('P2', input, signal)).ref!, 'R4');
    expect(requests.every((r) => !r.slot && !r.token)).toBe(true);
    const team = {
      phase: 'team' as const,
      question: '确定组员人数',
      summary: '研究目标',
      choices: [{ id: 'Squad2', label: '两人' }],
    };
    await expect(selectAction(team, signal)).rejects.toThrow('主持人');
    await expect(selectAction(team, signal, { ...invite, seat: invite })).rejects.toThrow('主持人');
    expect((await selectAction(team, signal, { ...chair, seat: chair })).choice).toBe('Squad2');
    const ballot = { ...team, phase: 'ballot' as const, choices: [{ id: 'PickA', label: '评审' }] };
    await consult(ballot, signal, { ...invite, seat: invite });
    expect(requests.slice(-2).map((r) => [r.id, r.slot, r.token])).toEqual([
      ['P8', 'R1', active.get('P8')!.session],
      ['P2', 'R4', active.get('P2')!.session],
    ]);
    expect(
      requests.slice(-2).every((r) => !r.body.includes(input.baseUrl) && !r.body.includes(input.apiKey)),
    ).toBe(true);
    await changePool('P2', input, signal);
    await expect(consult(ballot, signal, { ...invite, seat: invite })).rejects.toThrow('变化或过期');
    expect(requests.every((r) => r.token !== 'f'.repeat(64))).toBe(true);
  });
  it('encrypts only opted-in settings, protects the whole vault with one passphrase and rotates credentials on unlock', async () => {
    const { tab, saved, requests, active } = fixture();
    const pool = await import('./pool-connections');
    const first = (await pool.changePool('P1', input, signal, passphrase)).ref!;
    await pool.changePool('P2', local, signal, passphrase);
    await pool.changePool('P3', input, signal);
    expect(saved.values.size).toBe(2);
    expect((await pool.readPool('P1', signal)).saved).toBe(true);
    expect((await pool.readPool('P3', signal)).saved).toBe(false);
    for (const text of [...saved.values.values(), ...tab.values.values()]) {
      for (const hidden of [input.apiKey, input.model, input.baseUrl, passphrase])
        expect(text.includes(hidden)).toBe(false);
    }
    const count = requests.length;
    await expect(pool.changePool('P2', input, signal, 'wrong-passphrase')).rejects.toThrow('口令');
    await expect(pool.changePool('P2', { ...input, reuseKey: true }, signal, passphrase)).rejects.toThrow(
      '重新输入',
    );
    expect(requests).toHaveLength(count);
    vi.resetModules();
    const refreshed = await import('./pool-connections');
    expect((await refreshed.readPool('P1', signal)).ref).toEqual(first);
    expect(await refreshed.unlockPool(passphrase, signal)).toEqual({ unlocked: [], failed: [] });
    expect((await refreshed.readPool('P1', signal)).ref).toEqual(first);
    tab.values.clear();
    active.clear();
    vi.resetModules();
    const reopened = await import('./pool-connections');
    const locked = await reopened.readPool('P1', signal);
    expect(locked.saved).toBe(true);
    expect(locked.ref).toBeUndefined();
    await expect(reopened.unlockPool('wrong-passphrase', signal)).rejects.toThrow('口令');
    expect(active.size).toBe(0);
    expect(await reopened.unlockPool(passphrase, signal)).toEqual({ unlocked: ['P1', 'P2'], failed: [] });
    const newRef = (await reopened.readPool('P1', signal)).ref!;
    expect(newRef.binding).not.toBe(first.binding);
    expect(newRef.deployment).toBe(first.deployment);
    expect(
      requests.every((r) => !r.body.includes(passphrase) && r.path === '/__synapse/assistant/settings'),
    ).toBe(true);
    await reopened.changePool('P1', input, signal);
    expect((await reopened.readPool('P1', signal)).saved).toBe(false);
    await reopened.changePool('P2', { action: 'reset' }, signal);
    expect(saved.values.size).toBe(0);
  });
  it('authenticates the target slot and never sends swapped ciphertext, or commits a failed replacement', async () => {
    const { saved, requests, active, fail } = fixture();
    const pool = await import('./pool-connections');
    await pool.changePool('P1', input, signal, passphrase);
    await pool.changePool('P8', local, signal, passphrase);
    const [[k1, v1], [k8, v8]] = [...saved.values];
    saved.setItem(k8, v1);
    saved.setItem(k1, v8);
    const count = requests.length;
    await expect(pool.unlockPool(passphrase, signal)).rejects.toThrow('密文');
    expect(requests).toHaveLength(count);
    saved.setItem(k1, v1);
    saved.setItem(k8, v8);
    fail('P1');
    active.clear();
    expect(await pool.unlockPool(passphrase, signal)).toEqual({ unlocked: ['P8'], failed: ['P1'] });
    await expect(pool.changePool('P1', { ...input, model: 'new-model' }, signal)).rejects.toThrow();
    expect(saved.getItem(k1)).toBe(v1);
    expect(saved.getItem(k8)).toBe(v8);
    expect((await pool.readPool('P8', signal)).ref?.provider).toBe('local');
  });
  it('preserves session-only mode without browser storage and cancels an interrupted save before applying', async () => {
    const { requests } = fixture();
    const pool = await import('./pool-connections');
    const ctrl = new AbortController();
    const pending = pool.changePool('P2', input, ctrl.signal, passphrase);
    ctrl.abort();
    await expect(pending).rejects.toThrow();
    vi.stubGlobal('localStorage', undefined);
    expect(pool.canSavePool()).toBe(false);
    await expect(pool.changePool('P1', input, signal, passphrase)).rejects.toThrow('不可用');
    expect(requests).toHaveLength(0);
    expect((await pool.changePool('P1', input, signal)).ref?.model).toBe(input.model);
    expect((await pool.readPool('P1', signal)).saved).toBe(false);
  });
});
