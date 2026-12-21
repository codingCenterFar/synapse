import { describe, it, expect } from 'vitest';
import { lensAnswer } from './assistant';
import { DEMO_ROUTES } from '../data/routes';
import { EXAMPLES } from '../data/examples';
import { analyzeImpact } from './impact';
import type { InferenceBatch } from '../store/inference-history';
import type { TimelineNode } from './history';
import { lineageLayout } from './Lineage';

const routes = DEMO_ROUTES.aspirin;
const input = { mode: 'molecule' as const, smiles: EXAMPLES[0].smiles, name: EXAMPLES[0].name };
const time = '2026-01-01T00:00:00Z';
const batch: InferenceBatch = {
  id: 'batch',
  source: 'demo',
  result: { id: 'run', routes, input, source: 'demo', createdAt: time },
  input,
  adoptedRouteId: null,
  adoptedAt: null,
  startedAt: time,
  finishedAt: time,
  options: { maxRoutes: 3, maxSteps: 6, strategy: 'balanced' },
  error: null,
  lastOpenedAt: 1,
  status: 'succeeded',
};
const row = (id: string, parentId?: string): TimelineNode => ({
  id,
  parentId,
  kind: 'snapshot',
  at: time,
  title: id,
  summary: '快照',
  batch,
  canFork: true,
});
const root = row('first');
const child = row('second', 'first');
const rows = [child, root];
const impact = analyzeImpact({ batch, base: routes[0], candidate: routes[2], drafts: [] });
const answer = (text: string) => lensAnswer({ routes, rows, cursor: child, sample: false, impact }, text);

describe('timeline commands', () => {
  it('separates preview and adoption and refuses out of range ordinals', () => {
    expect(answer('比较第一条和第二条路线')?.actions?.[0]).toMatchObject({
      kind: 'lens',
      change: { type: 'compare', base: routes[0].id, candidate: routes[1].id },
    });
    expect(answer('对比第89条路线')?.actions).toBeUndefined();
    expect(batch.adoptedRouteId).toBeNull();
  });
  it('can follow a source, open the dialog and ask about uncovered steps', () => {
    expect(answer('回到父节点')?.actions?.[0]).toMatchObject({ change: { type: 'visit', id: root.id } });
    expect(answer('从这里创建分支')?.actions?.[0]).toMatchObject({ change: { type: 'fork' } });
    expect(answer('哪些步骤缺少文献依据')?.text).toContain('A01');
  });
  it('only connects related records and terminates on a damaged ancestry', () => {
    const graph = lineageLayout([...rows, row('orphan'), row('sibling', 'first')], child);
    expect(graph.points).toHaveLength(3);
    expect(graph.lanes).toBe(2);
    expect(graph.path.has('sibling')).toBe(false);
    expect(lineageLayout([child, row('first', 'second')], child).points).toHaveLength(2);
  });
});
