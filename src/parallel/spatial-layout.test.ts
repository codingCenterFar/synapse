import { describe, expect, it } from 'vitest';
import { EXAMPLES } from '../data/examples';
import { DEMO_ROUTES } from '../data/routes';
import { builtinTemplate } from '../workflow/catalog';
import type { ParallelBranch } from './types';
import { cardValues, directPrecursors, stationLayout } from './spatial-layout';

function result(i: number): ParallelBranch {
  const route = DEMO_ROUTES.aspirin[i];
  return {
    id: 'ABC'[i],
    name: '策略',
    options: { maxSteps: 6, maxRoutes: 3, strategy: 'balanced' },
    startedAt: 't',
    updatedAt: 't',
    run: {
      goal: { scope: 'full', preference: 'score', target: EXAMPLES[0], text: '研究阿司匹林' },
      revision: 1,
      plan: ['structure', 'search', 'rank', 'lab', 'check', 'report'],
      stage: 'report',
      status: 'complete',
      logs: {},
      ranking: { chosen: route, ranked: [route], comparisons: [], risks: [], blocked: [], explanation: '' },
      result: {
        id: 'batch',
        source: 'demo',
        createdAt: 't',
        input: { smiles: EXAMPLES[0].smiles, mode: 'molecule' },
        routes: [route],
      },
      draft: builtinTemplate('blank'),
    },
  };
}
describe('三维分支对照', () => {
  it('reads the final reaction by its product and preserves its input order', () => {
    const route = DEMO_ROUTES.aspirin[2];
    const reversed = { ...route, reactions: [...route.reactions].reverse() };
    expect(directPrecursors(reversed).map((n) => n.id)).toEqual(['salicylic', 'anhydride']);
    expect(directPrecursors({ ...route, reactions: [] })).toEqual([]);
    expect(directPrecursors()).toEqual([]);
  });
  it('distinguishes coincident routes from coincident first cuts and suppresses ties', () => {
    const [a, b, c] = [0, 1, 2].map(result);
    expect(cardValues(a, [a, b, c]).eq).toBe('');
    expect(
      cardValues(a, [a, b, c])
        .stats.filter((m) => m.best)
        .map((m) => m.name),
    ).toEqual(['步数', '评分']);
    const tied = [a, { ...a, id: 'B' }, { ...a, id: 'C' }];
    const display = cardValues(a, tied);
    expect(display.eq).toBe('与 B、C 同路线');
    expect(display.stats.some((s) => s.best)).toBe(false);
    expect(display.stats.at(-1)).toMatchObject({ name: '未检索', value: '—' });
  });
  it('distinguishes an explicit candidate from the agent resolving a tie', () => {
    const b = result(1);
    b.run.goal.preference = 'shortest';
    b.run.exploration = 2;
    expect(cardValues(b, [b]).reason).toContain('并列时选第 2 条');
    b.run.exploration = undefined;
    b.run.preferred = 2;
    expect(cardValues(b, [b]).reason).toContain('手选第 2 条');
  });
  it('keeps elapsed stages, paused and queued branches separate, without provisional winners', () => {
    const branches = [0, 1, 2].map(result);
    const [a, b, c] = branches;
    b.run.status = 'running';
    b.run.stage = 'lab';
    b.queued = true;
    c.startedAt = '';
    c.run.stage = 'structure';
    c.run.status = 'paused';
    expect(cardValues(a, branches).stats.some((m) => m.best)).toBe(false);
    expect(cardValues(b, branches)).toMatchObject({
      status: '等待资源',
      running: false,
      completed: 3,
      total: 6,
    });
    expect(cardValues(c, branches)).toMatchObject({ status: '待启动', running: false, completed: 0 });
    b.queued = false;
    expect(cardValues(b, branches)).toMatchObject({ running: true, label: '草稿编排' });
  });
  it('never presents an old evidence bundle as current evidence', () => {
    const b = result(1);
    b.run.result!.source = 'api';
    b.run.bundle = { version: 1, steps: [], resultId: 'other', routeId: b.run.ranking!.chosen!.id };
    expect(cardValues(b, [b]).stats.at(-1)?.value).toBe('—');
    b.run.bundle.resultId = 'batch';
    expect(cardValues(b, [b]).stats.at(-1)?.value).toBe('0/2');
  });
  it('compares evidence by the fraction of supported steps in the selected route', () => {
    const branches = [0, 1, 2].map(result);
    for (const { run } of branches) {
      const route = run.ranking!.chosen!;
      run.result!.source = 'api';
      run.bundle = {
        version: 1,
        routeId: route.id,
        resultId: 'batch',
        steps: route.reactions.map((r, i) => ({
          reactionId: r.id,
          topic: '',
          retrievedAt: 't',
          papers: [],
          literature: 'empty',
          model: '',
          neighbors: 0,
          predictions: [],
          state: 'weak',
          patents: i === 0 ? [{ id: 'test', row: 1, match: 'analog', similarity: 0.9, conditions: {} }] : [],
        })),
      };
    }
    const rows = branches.map((b) => cardValues(b, branches).stats.at(-1));
    expect(rows.map((r) => r?.value)).toEqual(['1/1', '1/2', '1/3']);
    expect(rows.map((r) => r?.best)).toEqual([true, false, false]);
    branches[1].run.bundle = undefined;
    expect(cardValues(branches[0], branches).stats.at(-1)?.best).toBe(false);
  });
  it('keeps labels and selectable cards off one another throughout the reveal', () => {
    for (const width of [300, 358, 500, 569, 570, 680, 780, 910, 1200, 1600]) {
      for (const height of [410, 440, 475, 520, 640, 810]) {
        for (const progress of [0, 0.5, 1]) {
          const { samples, cards, compact, center, diameter } = stationLayout(width, height, progress);
          const areas = [
            ...cards,
            ...samples.map((s) => ({ x: s.x - s.size / 2, y: s.y - s.size / 2, w: s.size, h: s.size + 22 })),
          ];
          expect(cards).toHaveLength(3);
          expect(samples).toHaveLength(progress !== 1 ? 0 : compact ? 1 : height >= 440 ? 3 : 0);
          expect(center.y - diameter * 0.5).toBeGreaterThan(0);
          for (const [i, r] of areas.entries()) {
            expect(r.x).toBeGreaterThanOrEqual(0);
            expect(r.y).toBeGreaterThanOrEqual(0);
            expect(r.x + r.w).toBeLessThanOrEqual(width);
            expect(r.y + r.h).toBeLessThanOrEqual(height);
            for (const other of areas.slice(i + 1)) {
              const collision =
                r.x < other.x + other.w &&
                other.x < r.x + r.w &&
                r.y < other.y + other.h &&
                other.y < r.y + r.h;
              expect(collision, 'overlap at ' + width + ' / ' + height).toBe(false);
            }
          }
        }
      }
    }
  });

  it('reprojects the empty planner, one strategy and all subsequent descendants without intersecting cards or previews', () => {
    const rows = Array.from('ABCDEFGH', (id, i) => ({ id, parentId: i > 2 ? 'A' : undefined }));
    for (const width of [296, 300, 358, 429, 470, 569, 570, 580, 670, 820, 869, 870, 910, 1250, 1500]) {
      for (const height of [440, 475, 520, 596, 680, 810]) {
        for (let count = 0; count <= rows.length; count++) {
          const active = rows.slice(0, count);
          const geometry = stationLayout(width, height, 1, active, Math.max(0, count - 1));
          const { center, diameter, cards, samples, wires } = geometry;
          expect(cards.length).toEqual(count);
          expect(wires.map((w) => w.id)).toEqual(active.map((row) => row.id));
          const areas = [
            ...cards,
            ...samples.map((s) => ({
              x: s.x - s.size * 0.5,
              y: s.y - s.size * 0.5,
              w: s.size,
              h: s.size + 22,
            })),
            { x: center.x - diameter * 0.5, y: center.y - diameter * 0.5, w: diameter, h: diameter },
          ];
          const name = width + ' × ' + height + ' · ' + count;
          for (const [i, r] of areas.entries()) {
            if (r.x < 0 || r.x + r.w > width || r.y < 0 || r.y + r.h > height || r.h < 1)
              throw Error('Outside ' + name);
            for (const other of areas.slice(i + 1)) {
              if (
                r.x < other.x + other.w &&
                r.x + r.w > other.x &&
                r.y < other.y + other.h &&
                r.y + r.h > other.y
              )
                throw Error('Overlap ' + name + ' ' + JSON.stringify([r, other]));
            }
          }
        }
      }
    }
  });
  it('marks forks, later merges and protected peer comparison accurately', () => {
    const a = result(0),
      b = result(1),
      c = result(2);
    b.parentId = 'A';
    c.parentId = 'A';
    b.disposition = 'merged';
    b.mergedInto = 'C';
    const { wires } = stationLayout(1050, 610, 1, [a, b, c]);
    expect(wires[2].junction).toBe('A');
    expect(wires[1]).toMatchObject({ junction: 'C', disposition: 'merged' });
    expect(cardValues(b, [a, b, c]).status).toBe('并入 C');
    expect(cardValues(b, [a, b, c]).stats.every((s) => !s.best)).toBe(true);
    a.disposition = 'retired';
    expect(cardValues(a, [a, b, c]).status).toBe('已淘汰');
    expect(cardValues(a, [a, b, c]).stats.every((s) => !s.best)).toBe(true);
    expect(cardValues(c, [a, b, c]).stats.every((s) => !s.best)).toBe(true);
  });
});
