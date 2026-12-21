import { describe, it, expect } from 'vitest';
import { EXAMPLES } from '../data/examples';
import { DEMO_ROUTES } from '../data/routes';
import { begin, type Run } from '../assistant/mission/engine';
import { builtinTemplate } from '../workflow/catalog';
import { multiRequest, defaultStudy, parkedCommand } from './entry';
import { samePath, coverage, comparison } from './metrics';
import type { ParallelProject } from './types';
const goal = { target: EXAMPLES[0], text: '研究阿司匹林', preference: 'score', scope: 'full' } as const;
const [first, second] = DEMO_ROUTES.aspirin;
const time = new Date().toISOString();
function completed(id: string) {
  const route = structuredClone(first);
  const run: Run = {
    ...begin(goal),
    draft: builtinTemplate('blank'),
    status: 'complete',
    ranking: { chosen: route, ranked: [route], blocked: [], explanation: '', risks: [], comparisons: [] },
    result: {
      id,
      routes: [route],
      source: 'api',
      createdAt: time,
      input: { mode: 'molecule', smiles: goal.target.smiles },
    },
    bundle: {
      version: 1,
      resultId: id,
      routeId: route.id,
      steps: route.reactions.map((r) => ({
        reactionId: r.id,
        topic: 'test',
        literature: 'ok',
        state: 'weak',
        retrievedAt: time,
        neighbors: 1,
        predictions: [],
        model: 'test',
        papers: ['TEST', 'test'].map((tag) => ({
          doi: '10.1234/' + tag,
          journal: '',
          title: '',
          year: '',
          url: '',
          provider: 'test',
        })),
        patents: [{ id: 'p', row: 1, match: 'exact', similarity: 1, conditions: {} }],
      })),
    },
  };
  return {
    id,
    name: id,
    run,
    startedAt: time,
    updatedAt: time,
    options: { maxRoutes: 5, maxSteps: 8, strategy: 'balanced' as const },
  };
}
describe('parallel comparison', () => {
  it('compares chemistry independently of route IDs, template indices and ordering', () => {
    const clone = structuredClone(first);
    clone.id = 'duplicate';
    clone.nodes.reverse();
    clone.reactions[0].inputs.reverse();
    clone.reactions[0].prediction = { template: 999, prior: 0.3, filter: 0.2 };
    expect(samePath(first, clone)).toBe(true);
    const changed = structuredClone(clone);
    changed.reactions[0].inputs.push(changed.reactions[0].inputs[0]);
    expect(samePath(first, changed)).toBe(false);
    expect(samePath(first, { ...second, id: first.id })).toBe(false);
  });
  it('counts only linked evidence, de-duplicates citations and flags unavailable sources', () => {
    const a = completed('A'),
      b = completed('B');
    const study: ParallelProject = { id: 'study', goal, branches: [a, b], startedAt: time, updatedAt: time };
    expect(coverage(a.run)).toMatchObject({ papers: 1, patents: 1, exact: 1, covered: 1 });
    expect(coverage({ ...a.run, bundle: b.run.bundle })).toMatchObject({
      papers: 0,
      patents: 0,
      exact: 0,
      covered: 0,
    });
    b.run.bundle!.steps[0].patents[0].match = 'analog';
    expect(comparison(study).text).toContain('A 有结构匹配专利');
    b.run.bundle!.steps[0].literature = 'offline';
    expect(comparison(study).text).toContain('B 检索不完整');
    b.run.status = 'paused';
    expect(comparison(study).done).toEqual([a]);
    expect(comparison(study).overlap).toEqual([]);
  });
  it('routes plain goals and explicit commands without taking over review questions', () => {
    expect(defaultStudy('研究阿司匹林', goal)).toBe(true);
    expect(defaultStudy('研究阿司匹林，优先原料可得性', goal)).toBe(false);
    expect(defaultStudy('只比较路线', { ...goal, scope: 'routes' })).toBe(false);
    expect(multiRequest('给阿司匹林创建三个分支')).toBe(true);
    for (const q of [
      '为什么分支研究失败了？',
      '从此处创建研究分支',
      '比较三个分支',
      '不要多分支研究',
      '继续三个分支',
    ])
      expect(multiRequest(q)).toBe(false);
    expect(parkedCommand('继续 B')).toBe(true);
    expect(parkedCommand('继续研究')).toBe(false);
  });
});
