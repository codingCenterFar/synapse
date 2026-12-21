import {
  expect,
  type Page,
  type PlaywrightTestOptions,
  type PlaywrightWorkerOptions,
} from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { DEMO_ROUTES } from '../src/data/routes';
import type { EvolutionBook } from '../src/parallel/evolution-types';

export const researchOptions = {
  storageState: { cookies: [], origins: [] },
  serviceWorkers: 'block',
  trace: 'off',
  video: 'off',
  screenshot: 'off',
} satisfies Partial<PlaywrightTestOptions & PlaywrightWorkerOptions>;

const members = [
  {
    role: '来源核查员',
    brief: '比较每步专利与题录的覆盖',
    strategy: '来源与分数加权',
    primary: 'exact',
    secondary: 'score',
    weight: 72,
  },
  {
    role: '路径分析员',
    brief: '优先比较步骤和原料种类',
    strategy: '短路径精简原料',
    primary: 'steps',
    secondary: 'simplicity',
    weight: 60,
  },
];
export const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
async function fixedCandidates(page: Page) {
  let next = 0;
  await page.route('**/__synapse/retro', (route) => {
    const routes = structuredClone(DEMO_ROUTES.aspirin);
    for (const item of routes) {
      const leaves = item.nodes.filter((n) => n.kind === 'starting');
      for (const node of leaves) node.referenceStock = true;
      item.model = { solved: true, matched: leaves.length, total: leaves.length };
      for (const step of item.reactions) step.prediction = { template: 1, prior: 0.4, filter: 0.2 };
    }
    return route.fulfill({
      json: {
        id: 'pool-result-' + ++next,
        source: 'api',
        createdAt: new Date().toISOString(),
        routes,
        model: { name: 'test', version: '1', dataset: 'fixture', stock: 'test', elapsedMs: 1 },
      },
    });
  });
  await page.route('**/__synapse/evidence', (route) => {
    const q = route.request().postDataJSON();
    return route.fulfill({
      json: {
        ...q,
        steps: q.steps.map(({ reactionId }: { reactionId: string }) => ({
          reactionId,
          model: 'fixture',
          topic: 'test',
          literature: 'empty',
          state: 'weak',
          retrievedAt: new Date().toISOString(),
          neighbors: 1,
          papers: [],
          predictions: [],
          patents: [{ id: 'US1234567', row: 1, match: 'exact', similarity: 1, conditions: {} }],
        })),
      },
    });
  });
  return () => next;
}

export const readBook = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('synapse.evolution.v1') ?? 'null') as EvolutionBook);
export const report = 'SIMULATED-OBSERVATION-409';

type StudyContext = {
  models: { id: string; model: string; key: string }[];
  answers: string[];
  authors: string[];
  reviews: string[];
  urlFor: (id: string) => string;
  searches: () => number;
};
// Every model call crosses the real workbench adapter. Credentials and
// independent deployment paths are verified on a loopback test server.
export async function manualStudy(
  page: Page,
  baseURL: string | undefined,
  exercise: (tools: StudyContext) => Promise<void>,
) {
  if (!baseURL || !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(baseURL).hostname))
    throw Error('团队进化回归仅运行于本机。');
  const origin = new URL(baseURL).origin;
  const errors: string[] = [],
    answers: string[] = [],
    authors: string[] = [];
  const reviews: string[] = [];
  const models = [
    { id: 'P1', model: 'lab/chair', skills: ['统筹规划', '文献核查'] },
    { id: 'P2', model: 'lab/path', skills: ['路线推理', '原料评估'] },
    { id: 'P3', model: 'lab/review', skills: ['独立复核'] },
  ].map((m) => ({ ...m, key: randomUUID() }));
  const server = createServer(async (req, res) => {
    try {
      let text = '';
      req.setEncoding('utf8');
      for await (const chunk of req) text += chunk;
      const { messages, model } = JSON.parse(text);
      const entry = models.find((m) => m.model === model);
      if (
        !entry ||
        req.url !== '/' + entry.id + '/v1/chat/completions' ||
        req.headers.authorization !== 'Bearer ' + entry.key ||
        Object.keys(req.headers).some((h) => h.startsWith('x-synapse-')) ||
        models.some((m) => text.includes(m.key))
      )
        throw Error();
      const probe = messages.length === 1,
        request = probe ? {} : JSON.parse(messages[1].content);
      const choices = Object.keys(request.选项 ?? {}),
        study = Object.keys(request.菜单 ?? {}),
        menu = Object.keys(request.证据菜单 ?? {});
      let content = 'OK';
      if (choices.length) {
        if (
          choices.join('') !== 'ABCD' ||
          Object.keys(request).length !== 3 ||
          !request.题目 ||
          !request.材料 ||
          /pool-result-|US1234567|SIMULATED-OBSERVATION|阿司匹林|SMILES|expected|explanation/.test(text)
        )
          throw Error();
        answers.push(entry.id);
        content = JSON.stringify({ choice: choices[Number(entry.id.slice(1)) - 1] });
      } else if (study.length) {
        const mix = study.find((v) => /^Mix[0-5][0-5]$/.test(v));
        if (mix) authors.push(entry.id);
        content = JSON.stringify({ choice: mix ?? (study.includes('Squad2') ? 'Squad2' : 'Keep') });
      } else if (menu.includes('Steps') && menu.includes('Materials')) {
        if (
          /EX-TEST-7301|BATCH-41|SENSOR-RECORD|FORECAST-SOURCE|pool-result-|US1234567|阿司匹林|SMILES/.test(
            text,
          ) ||
          !request.研究摘要.includes('59') ||
          !request.研究摘要.includes('85')
        )
          throw Error();
        reviews.push(entry.id);
        content = JSON.stringify({ choice: 'Steps', text: '请核对原始记录。' });
      } else if (menu.length) {
        const direct = entry.id === 'P1' ? ['Path1', 'PickA'] : ['Path2', 'PickB'];
        content = JSON.stringify({
          choice: direct.find((o) => menu.includes(o)) ?? menu[0],
          text: '请核对引用记录。',
        });
      } else if (!probe) content = JSON.stringify({ members });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }] }));
    } catch {
      errors.push('unexpected model request');
      res.writeHead(400).end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('未获得测试端口。');
  const urlFor = (id: string) => 'http://127.0.0.1:' + address.port + '/' + id + '/v1';
  page.on('pageerror', (e) => errors.push(e.message));
  try {
    const searches = await fixedCandidates(page);
    await page.context().route(/^https?:\/\//, (route) => {
      const req = route.request(),
        url = new URL(req.url()),
        h = req.headers();
      const entry = models.find((m) => m.id === h['x-synapse-pool']);
      let allow = ['GET', 'HEAD'].includes(req.method());
      if (req.method() === 'POST' && entry) {
        const body = req.postDataJSON();
        if (url.pathname === '/__synapse/assistant/settings')
          allow =
            body.action === 'reset' || (body.provider === 'compatible' && body.baseUrl === urlFor(entry.id));
        if (url.pathname === '/__synapse/assistant')
          allow =
            h['x-synapse-llm'] === 'compatible' &&
            h['x-synapse-model'] === entry.model &&
            !!h['x-synapse-session'] &&
            !!h['x-synapse-binding'] &&
            !!h['x-synapse-seat'] &&
            !req.postData()?.includes(report);
      }
      if (url.origin === origin && allow) return route.continue();
      errors.push('unexpected request ' + url.pathname);
      return route.abort('blockedbyclient');
    });
    await page.goto('/#space/branches');
    await button(page, '模型池').click();
    const pool = page.getByRole('dialog', { name: '模型池' });
    for (const m of models) {
      if (m.id === 'P3') await button(page, '添加模型').click();
      await button(page, '配置 ' + m.id).click();
      await pool.getByLabel('服务地址', { exact: true }).fill(urlFor(m.id));
      await pool.getByLabel('模型名称', { exact: true }).fill(m.model);
      for (const skill of m.skills) await button(page, skill).click();
      await pool.getByLabel('API Key', { exact: true }).fill(m.key);
      await button(page, '测试并保存').click();
      await expect(pool.locator('.mp-notice')).toContainText('已连接');
    }
    await button(page, '启用自动组队').click();
    await expect(button(page, '模型池')).toContainText('3 个已启用');
    await button(page, '启动多分支研究').click();
    await expect(button(page, '参与裁决')).toBeVisible();
    await expect.poll(async () => (await readBook(page))?.rounds?.length).toBe(1);
    await exercise({ models, answers, authors, reviews, urlFor, searches });
    expect(errors).toEqual([]);
  } finally {
    server.close();
  }
}
