import { afterEach, expect, describe, it, vi } from 'vitest';
import { EXAMPLES } from '../../data/examples';
import { begin, advance, execute, type Run } from './engine';
import type { Goal } from './intent';
import { interpretPreference } from './interpret';

const goal: Goal = { target: EXAMPLES[0], text: '研究阿司匹林', scope: 'full', preference: 'available' };
const work = (run: Run) => execute(run, new AbortController().signal);

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('isolated autonomous research', () => {
  it('runs real stages without contacting a configured inference service or persisting the draft', async () => {
    vi.useFakeTimers();
    vi.stubEnv('VITE_RETRO_API_URL', 'https://example.invalid/retro');
    const request = vi.fn(() => {
      throw new Error('unexpected request');
    });
    vi.stubGlobal('fetch', request);
    const initial = begin(goal);
    const search = advance(await work(initial));
    expect(initial.logs).toEqual({});
    expect(search.stage).toBe('search');
    const lookup = work(search);
    await vi.advanceTimersByTimeAsync(1500);
    const batch = advance(await lookup);
    expect(batch.result?.source).toBe('demo');
    const first = await work(batch);
    expect(first.ranking?.chosen?.id).toBe('aspirin-convergent');
    const changed = begin({ ...goal, preference: 'shortest' }, first);
    expect(changed.stage).toBe('rank');
    expect(changed.result).toBe(first.result);
    const ranked = await work(changed);
    expect(ranked.delta).toContain('评分 +12');
    expect(ranked.delta).toContain('可得性 -7');
    const lab = await work(advance(ranked));
    expect(lab.draft?.route?.routeId).toEqual('aspirin-direct');
    expect(lab.draft?.nodes.some((n) => n.data.reactionId)).toBe(false);
    const checked = await work(advance(lab));
    expect(checked.audit?.materials).toHaveLength(3);
    const report = await work(advance(checked));
    expect(report.status).toBe('complete');
    expect(report.retained).toBeUndefined();
    expect(request).not.toHaveBeenCalled();
    const other = begin({ ...goal, target: EXAMPLES[3] }, report);
    expect(other.stage).toBe('structure');
    expect(other.result).toBeUndefined();
    expect(other.draft).toBeUndefined();
    const blocked = await work(begin({ ...goal, constraint: { name: '乙酸酐', mode: 'exclude' } }, report));
    expect(advance(blocked)).toBe(blocked);
    expect(blocked.status).toBe('blocked');
    expect(blocked.draft).toBeUndefined();
    expect(blocked.ranking?.chosen).toBeUndefined();
  });

  it('honors a cancellation during inference and never advances a paused record', async () => {
    vi.useFakeTimers();
    const search = advance(await work(begin(goal)));
    const stop = new AbortController();
    const pending = execute(search, stop.signal);
    stop.abort();
    await expect(pending).rejects.toHaveProperty('name', 'AbortError');
    expect(search.result).toBeUndefined();
    const paused: Run = { ...search, status: 'paused' };
    expect(advance(paused)).toBe(paused);
  });

  it('accepts only completed, allow-listed model choices', async () => {
    const reply = (preference: string, complete = true) => {
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockResolvedValue(
            new Response(
              JSON.stringify({ type: 'preference', text: preference }) +
                (complete ? '\n{"type":"done","text":""}\n' : ''),
              { headers: { 'content-type': 'application/x-ndjson' } },
            ),
          ),
      );
      return interpretPreference('更看重周转速度', new AbortController().signal);
    };
    expect(await reply('shortest')).toBe('shortest');
    expect(await reply('adopt')).toBeUndefined();
    expect(await reply('score', false)).toBeUndefined();
  });
});
