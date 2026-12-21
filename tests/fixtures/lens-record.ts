import { DEMO_ROUTES } from '../../src/data/routes';
import { EXAMPLES } from '../../src/data/examples';
import { proposal } from '../../src/assistant/mission/proposal';
import { emptyExperiment } from '../../src/workflow/experiment';
import { routeLinkFor } from '../../src/workflow/route-link';
import { attachEvidence } from '../../src/evidence/record';
import type { InferenceBatch } from '../../src/store/inference-history';

const input = { name: '样例研究', mode: 'molecule' as const, smiles: EXAMPLES[0].smiles };
const routes = DEMO_ROUTES.aspirin;
const first = routes[0];
const time = '2026-01-05T08:00:00Z';
const result = { id: 'synthetic-test', createdAt: time, routes, source: 'api' as const, input };
export const batch: InferenceBatch = {
  id: 't-1',
  input,
  result,
  options: { strategy: 'balanced', maxRoutes: 3, maxSteps: 5 },
  source: 'api',
  startedAt: time,
  finishedAt: time,
  status: 'succeeded',
  adoptedRouteId: first.id,
  adoptedAt: time,
  error: null,
  lastOpenedAt: 2,
};
const doc = proposal(result, first);
doc.route = routeLinkFor(first, batch)!;
doc.name = '对照前的实验';
export const item = emptyExperiment(
  attachEvidence(doc, {
    version: 1,
    routeId: first.id,
    resultId: result.id,
    steps: first.reactions.map((r) => ({
      reactionId: r.id,
      retrievedAt: time,
      topic: '本地索引测试',
      model: '模拟记录',
      state: 'weak',
      neighbors: 1,
      literature: 'ok',
      predictions: [],
      patents: [{ id: 'US1234567A1', row: 3, match: 'analog', similarity: 0.65, conditions: {} }],
      papers: [
        {
          doi: '10.1234/original',
          title: '示例题录',
          provider: '本机索引测试',
          year: '2025',
          journal: '测试期刊',
          url: 'https://doi.org/10.1234/original',
        },
      ],
    })),
  }),
);
