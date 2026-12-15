import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EXAMPLES } from '../data/examples';
import { DEMO_ROUTES } from '../data/routes';
import { moleculeIdentity, productSmiles, reactionProducts } from '../lib/chemistry';
import { DEMO_DELAY_MS, inferRoutes, INFERENCE_TIMEOUT_MS, validateInput, validateResult } from './inference';
import type { InferenceOptions, MoleculeInput } from '../types';

const input: MoleculeInput = { smiles: EXAMPLES[0].smiles, name: EXAMPLES[0].name, mode: 'molecule' };
const options: InferenceOptions = { maxRoutes: 3, maxSteps: 6, strategy: 'balanced' };
const response = () => ({
  id: 'test-response', input, routes: structuredClone(DEMO_ROUTES.aspirin),
  source: 'api', createdAt: '2026-12-09T12:00:00.000Z',
});

beforeEach(() => { vi.stubEnv('VITE_RETRO_API_URL', ''); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('chemical inputs', () => {
  it('rejects empty structures, invalid SMILES and incomplete reactions', () => {
    expect(() => validateInput({ ...input, smiles: '  ' })).toThrow('请先绘制');
    expect(() => validateInput({ ...input, smiles: 'not-a-molecule' })).toThrow('无法识别');
    expect(() => validateInput({ ...input, mode: 'reaction', smiles: 'CCO>>' })).toThrow('反应物和产物');
    expect(() => validateInput({ ...input, smiles: 'CCO>>CC=O' })).toThrow('反应式');
  });

  it('accepts a complete reaction and recognizes equivalent aromatic notation', () => {
    expect(validateInput({ mode: 'reaction', smiles: `CC(=O)OC(C)=O.O=C(O)c1ccccc1O>>${input.smiles}` }).mode).toBe('reaction');
    expect(moleculeIdentity('c1ccccc1')).toBe(moleculeIdentity('C1=CC=CC=C1'));
  });

  it('requires an actual product choice when a reaction contains multiple fragments', () => {
    const mixture: MoleculeInput = { mode: 'reaction', smiles: `CCO>>${input.smiles}.CCO` };
    expect(reactionProducts(mixture).map(moleculeIdentity)).toEqual(expect.arrayContaining([moleculeIdentity(input.smiles), moleculeIdentity('CCO')]));
    expect(() => validateInput(mixture)).toThrow('先选择逆合成目标');
    expect(() => validateInput({ ...mixture, targetSmiles: 'N' })).toThrow('反应式中的一个产物');
    expect(() => validateInput({ ...mixture, targetSmiles: 'invalid-molecule' })).toThrow('反应式中的一个产物');
    expect(productSmiles(validateInput({ ...mixture, targetSmiles: input.smiles }))).toBe(input.smiles);
    expect(reactionProducts({ mode: 'reaction', smiles: 'C>>CCO.CCO' })).toHaveLength(2);
  });
});

describe('demo inference', () => {
  it('uses the reaction product, enforces depth/count, and sorts shortest first', async () => {
    vi.useFakeTimers();
    const task = inferRoutes({ mode: 'reaction', smiles: `CC(=O)OC(C)=O.O=C(O)c1ccccc1O>>${input.smiles}` },
      { maxRoutes: 1, maxSteps: 1, strategy: 'shortest' });
    await vi.advanceTimersByTimeAsync(DEMO_DELAY_MS);
    const result = await task;
    expect(result.source).toBe('demo');
    expect(result.input.name).toBe('阿司匹林');
    expect(result.routes).toHaveLength(1);
    expect(result.routes[0].steps).toBe(1);
    expect(result.notice).toContain('未调用真实模型');
  });

  it('cancels the delay without delivering a result', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const task = inferRoutes(input, options, { signal: controller.signal });
    const assertion = expect(task).rejects.toMatchObject({ name: 'AbortError' });
    controller.abort();
    await assertion;
    expect(vi.getTimerCount()).toBe(0);
  });

  it('never substitutes an unrelated example for a custom target', async () => {
    await expect(inferRoutes({ smiles: 'CCO', mode: 'molecule' }, options)).rejects.toThrow('连接真实模型');
  });

  it('returns independent route objects so graph edits do not mutate presets', async () => {
    vi.useFakeTimers();
    const task = inferRoutes(input, options);
    await vi.advanceTimersByTimeAsync(DEMO_DELAY_MS);
    const result = await task;
    result.routes[0].nodes[0].name = 'changed';
    expect(DEMO_ROUTES.aspirin[0].nodes[0].name).not.toBe('changed');
  });
});

describe('external model boundary', () => {
  it('validates all example graphs against their own target structures', () => {
    for (const example of EXAMPLES) {
      const data = { ...response(), routes: DEMO_ROUTES[example.id] };
      expect(validateResult(data, { smiles: example.smiles, mode: 'molecule' }).routes).toHaveLength(3);
    }
  });

  it('accepts empty results and rejects dangling edges, cycles and wrong targets', () => {
    expect(validateResult({ ...response(), routes: [] }, input).routes).toEqual([]);
    const dangling = response();
    dangling.routes[0].edges[0].source = 'missing';
    expect(() => validateResult(dangling, input)).toThrow('数据格式');
    const cycle = response();
    const edge = cycle.routes[0].edges[0];
    cycle.routes[0].edges.push({ id: 'cycle', source: edge.target, target: edge.source, label: '' });
    expect(() => validateResult(cycle, input)).toThrow('数据格式');
    const wrong = response();
    wrong.routes[0].nodes.find((node) => node.kind === 'target')!.smiles = 'CCO';
    expect(() => validateResult(wrong, input)).toThrow('数据格式');
  });

  it('posts both input and options and reports HTTP failures', async () => {
    vi.stubEnv('VITE_RETRO_API_URL', '/api/retrosynthesis');
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(response()), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const result = await inferRoutes(input, options);
    expect(result.source).toBe('api');
    expect(fetchMock).toHaveBeenCalledWith('/api/retrosynthesis', expect.objectContaining({
      method: 'POST', body: JSON.stringify({ input, options }), signal: expect.any(AbortSignal),
    }));
    fetchMock.mockResolvedValue(new Response('', { status: 503 }));
    await expect(inferRoutes(input, options)).rejects.toThrow('HTTP 503');
  });

  it('sends only the chosen product to the existing endpoint and retains the original reaction', async () => {
    vi.stubEnv('VITE_RETRO_API_URL', '/api/retrosynthesis');
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(response()), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const mixture: MoleculeInput = {
      mode: 'reaction', smiles: `CCO>>${input.smiles}.O`, targetSmiles: input.smiles, molfile: 'original reaction',
    };
    const result = await inferRoutes(mixture, options);
    expect(result.input).toEqual(mixture);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      input: { mode: 'reaction', smiles: `CCO>>${input.smiles}` }, options,
    });
    fetchMock.mockResolvedValue(new Response(JSON.stringify(response()), { status: 200 }));
    await expect(inferRoutes({ ...mixture, targetSmiles: 'O' }, options)).rejects.toThrow('数据格式');
  });

  it('rejects a step list whose transformations disagree with the displayed graph', () => {
    const wrongStep = response();
    const first = wrongStep.routes[0].reactions[0];
    first.output = first.inputs[0];
    expect(() => validateResult(wrongStep, input)).toThrow('数据格式');
    const duplicateInput = response();
    duplicateInput.routes[0].reactions[0].inputs.push(duplicateInput.routes[0].reactions[0].inputs[0]);
    expect(() => validateResult(duplicateInput, input)).toThrow('数据格式');
  });

  it('aborts a slow model request at the configured timeout', async () => {
    vi.useFakeTimers();
    vi.stubEnv('VITE_RETRO_API_URL', '/api/retrosynthesis');
    vi.stubGlobal('fetch', vi.fn((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal!.addEventListener('abort', () => reject(new DOMException('', 'AbortError')));
    })));
    const assertion = expect(inferRoutes(input, options)).rejects.toThrow('超过 120 秒');
    await vi.advanceTimersByTimeAsync(INFERENCE_TIMEOUT_MS);
    await assertion;
    expect(vi.getTimerCount()).toBe(0);
  });
});
