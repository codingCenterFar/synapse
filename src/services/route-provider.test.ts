import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEMO_ROUTES } from '../data/routes';
import { EXAMPLES } from '../data/examples';
import { readStoredBatch, saveBatch } from '../store/inference-history';
import { inferRoutes, isDemoMode, validateResult } from './inference';
import { externalRetro, intranetRouteEnabled, intranetRouteEndpoint } from './network';
import type { InferenceOptions, MoleculeInput } from '../types';

const molecule = EXAMPLES.find((ex) => ex.id === 'aspirin')!;
const input: MoleculeInput = { smiles: molecule.smiles, mode: 'molecule', name: molecule.name };
const options: InferenceOptions = { maxRoutes: 2, maxSteps: 4, strategy: 'shortest' };
// Protocol fixtures only. The test never contacts a service or records credentials.
function fixture() {
  return {
    id: 'mock-result',
    createdAt: '2026-12-16T00:00:00Z',
    source: 'api',
    routes: structuredClone(DEMO_ROUTES.aspirin)
      .reverse()
      .map((r) => ({ ...r, id: 'fixture-' + r.id })),
  };
}
function runtime(configured = true, offline = true) {
  vi.stubGlobal('document', {
    documentElement: {
      dataset: {
        synapseNetwork: offline ? 'offline' : undefined,
        synapseRouteProvider: configured ? 'configured' : undefined,
      },
    },
  });
}
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
beforeEach(() => {
  vi.stubEnv('VITE_RETRO_API_URL', 'https://legacy.example.invalid/route');
  vi.stubGlobal('location', { hostname: '127.0.0.1', protocol: 'http:' });
  runtime();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('server-managed intranet route provider', () => {
  it('stamps all actual transports, overriding untrusted upstream labels and keeping them on history restore', async () => {
    const local = fixture();
    const responses = vi
      .fn()
      .mockResolvedValueOnce(json({ ...fixture(), routeProvider: 'local' }))
      .mockResolvedValueOnce(json({ ...fixture(), routeProvider: 'intranet' }))
      .mockResolvedValueOnce(
        json({
          ...local,
          routeProvider: 'unknown',
          model: { name: 'mock', version: 'v1', dataset: 'fixture', stock: 'test-stock', elapsedMs: 12 },
          routes: local.routes.map((r) => {
            const total = r.nodes.filter((n) => n.kind === 'starting').length;
            return {
              ...r,
              model: { solved: false, total, matched: 0 },
              nodes: r.nodes.map((n) => ({ ...n, referenceStock: false })),
              reactions: r.reactions.map((step) => ({ ...step, prediction: { template: 1, prior: 0.1, filter: 0.4 } })),
            };
          }),
        }),
      );
    vi.stubGlobal('fetch', responses);
    const intranet = await inferRoutes(input, options, { source: 'remote' });
    runtime(false, false);
    const remote = await inferRoutes(input, options, { source: 'remote' });
    runtime(true, true);
    const bundled = await inferRoutes(input, options, { source: 'local' });
    expect([intranet, remote, bundled].map((r) => r.routeProvider)).toEqual(['intranet', 'remote', 'local']);
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      get length() {
        return values.size;
      },
      key: (i: number) => [...values.keys()][i] ?? null,
    };
    runtime(false, true);
    for (const result of [intranet, remote, bundled]) {
      const id = 'persisted-' + result.routeProvider;
      saveBatch(storage, {
        id,
        input,
        options,
        result,
        source: 'api',
        startedAt: result.createdAt,
        finishedAt: result.createdAt,
        status: 'succeeded',
        adoptedRouteId: null,
        adoptedAt: null,
        error: null,
        lastOpenedAt: 1,
      });
      expect(readStoredBatch(storage, id)?.result?.routeProvider).toBe(result.routeProvider);
    }
  });
  it('keeps unlabelled historical results unlabelled and rejects unsupported or demo channel tags', () => {
    expect(validateResult(fixture(), input)).not.toHaveProperty('routeProvider');
    for (const routeProvider of ['other', null, 42, { type: 'intranet' }]) {
      expect(() => validateResult({ ...fixture(), routeProvider }, input)).toThrow('数据格式');
    }
    expect(() => validateResult({ ...fixture(), source: 'demo', routeProvider: 'intranet' }, input)).toThrow(
      '数据格式',
    );
  });

  it('prefers the enabled proxy, ignores inherited developer URLs offline, and leaves explicit demo requests local', async () => {
    const fetcher = vi.fn().mockResolvedValue(json(fixture()));
    vi.stubGlobal('fetch', fetcher);
    expect(intranetRouteEnabled()).toBe(true);
    expect(isDemoMode()).toBe(false);
    const result = await inferRoutes(input, options);
    expect(result.routes.map((r) => r.steps)).toEqual([1, 2]);
    expect(result.source).toBe('api');
    expect(result.input).toEqual(input);
    expect(fetcher).toHaveBeenCalledWith(
      intranetRouteEndpoint,
      expect.objectContaining({
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input, options }),
      }),
    );
    expect(JSON.stringify(fetcher.mock.calls)).not.toContain('example.invalid');
    runtime(false, true);
    expect(intranetRouteEnabled()).toBe(false);
    expect(externalRetro()).toBeUndefined();
    await expect(inferRoutes(input, options, { source: 'remote' })).rejects.toThrow('没有配置');
    runtime(false, false);
    expect(externalRetro()).toBe('https://legacy.example.invalid/route');
    runtime(true, false);
    expect(externalRetro()).toBe(intranetRouteEndpoint);
    const c = new AbortController();
    const task = inferRoutes(input, options, { source: 'demo', signal: c.signal });
    c.abort();
    await expect(task).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('keeps explicit local-model requests separate and does not fall back after any intranet failure', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(json({ error: '本机服务未安装' }, 503));
    vi.stubGlobal('fetch', fetcher);
    await expect(inferRoutes(input, options, { source: 'local' })).rejects.toThrow('本机服务未安装');
    expect(fetcher.mock.calls[0][0]).toBe('/__synapse/retro');
    for (const code of [401, 403, 413, 429, 502, 503, 504]) {
      fetcher.mockResolvedValueOnce(json({ error: 'arbitrary gateway response' }, code));
      await expect(inferRoutes(input, options, { source: 'remote' })).rejects.toThrow(/内网/);
    }
    expect(fetcher.mock.calls.slice(1).map((args) => args[0])).toEqual(Array(7).fill(intranetRouteEndpoint));
  });

  it('preserves the reaction and selected target locally while submitting only the chosen product', async () => {
    const fetcher = vi.fn().mockResolvedValue(json(fixture()));
    vi.stubGlobal('fetch', fetcher);
    const reaction: MoleculeInput = {
      mode: 'reaction',
      smiles: 'C>>' + input.smiles + '.O',
      targetSmiles: input.smiles,
      molfile: 'ignored',
    };
    const result = await inferRoutes(reaction, options, { source: 'remote' });
    expect(JSON.parse(fetcher.mock.calls[0][1].body).input).toEqual({ mode: 'reaction', smiles: 'C>>' + input.smiles });
    expect(result.input).toEqual(reaction);
  });

  it('checks graph structure and target even for a 200 from the trusted relay, and accepts empty routes', async () => {
    const wrong = fixture();
    wrong.routes[0].nodes.find((n) => n.kind === 'target')!.smiles = 'CCO';
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(json(wrong))
      .mockResolvedValueOnce(json({ ...fixture(), source: 'demo' }))
      .mockResolvedValueOnce(new Response('<html>not an API</html>'))
      .mockResolvedValueOnce(json({ ...fixture(), routes: [] }));
    vi.stubGlobal('fetch', fetcher);
    await expect(inferRoutes(input, options)).rejects.toThrow('数据格式');
    await expect(inferRoutes(input, options)).rejects.toThrow('数据格式');
    await expect(inferRoutes(input, options)).rejects.toThrow('JSON');
    expect((await inferRoutes(input, options)).routes).toEqual([]);
  });
});
