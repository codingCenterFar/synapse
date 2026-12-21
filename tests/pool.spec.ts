import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { DEMO_ROUTES } from '../src/data/routes';

test.use({
  storageState: { cookies: [], origins: [] },
  serviceWorkers: 'block',
  trace: 'off',
  video: 'off',
  screenshot: 'off',
});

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
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const study = (page: Page) =>
  page.evaluate(() => JSON.parse(sessionStorage.getItem('synapse.parallel.session.v1') || 'null'));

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
}

type Deployment = Awaited<ReturnType<typeof gateway>>;
const specializations = [['统筹规划', '文献核查'], ['路线推理', '原料评估'], ['独立复核']];

// Keep the third deployment in flight while checking the UI and the
// persisted invitation. No external model or default workspace key is used.
async function gateway(index: number, hold: Promise<void>) {
  const id = 'P' + (index + 1);
  const key = randomUUID();
  const model = ['fixture/chair', 'fixture/path', 'fixture/reviewer'][index];
  const calls: string[] = [];
  const server = createServer(async (req, res) => {
    try {
      let raw = '';
      req.setEncoding('utf8');
      for await (const chunk of req) raw += chunk;
      const payload = JSON.parse(raw);
      if (
        req.url !== '/v1/chat/completions' ||
        req.headers.authorization !== 'Bearer ' + key ||
        payload.model !== model ||
        Object.keys(req.headers).some((h) => h.startsWith('x-synapse-')) ||
        raw.includes(key)
      ) {
        calls.push('wrong connection');
        return res.writeHead(401).end();
      }
      const { messages } = payload;
      const probe = messages.length === 1;
      const request = probe ? {} : JSON.parse(messages[1].content);
      const study = Object.keys(request.菜单 ?? {});
      const council = Object.keys(request.证据菜单 ?? {});
      const path = ['Path1', 'Path2'][index];
      const vote = index === 0 ? 'PickA' : 'PickB';
      const choice = study.length
        ? study.includes('Squad2')
          ? 'Squad2'
          : 'Keep'
        : council.includes(path)
          ? path
          : council.includes(vote)
            ? vote
            : council[0];
      calls.push(probe ? 'probe' : (choice ?? 'design'));
      if (index === 2 && choice === 'PickB') await hold;
      const result = study.length
        ? { choice }
        : council.length
          ? { choice, text: ['请核查专利原文。', '建议核对原料清单。', '建议交叉核对引用记录。'][index] }
          : { members };
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          choices: [
            {
              message: { role: 'assistant', content: probe ? 'OK' : JSON.stringify(result) },
              finish_reason: 'stop',
            },
          ],
        }),
      );
    } catch {
      res.writeHead(400).end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('未获得本机测试端口。');
  return {
    id,
    model,
    key,
    calls,
    baseUrl: 'http://127.0.0.1:' + address.port + '/v1',
    close() {
      server.close();
      server.closeAllConnections();
    },
  };
}

async function configure(page: Page, deployments: Deployment[], pass: string) {
  await button(page, '模型池').click();
  const dialog = page.getByRole('dialog', { name: '模型池' });
  for (const [i, entry] of deployments.entries()) {
    if (i === 2) await button(page, '添加模型').click();
    await button(page, '配置 ' + entry.id).click();
    const secret = dialog.getByLabel('API Key', { exact: true });
    await expect(secret).toHaveValue('');
    await dialog.getByLabel('服务地址', { exact: true }).fill(entry.baseUrl);
    await dialog.getByLabel('模型名称', { exact: true }).fill(entry.model);
    for (const tag of specializations[i]) await button(page, tag).click();
    await dialog.getByRole('checkbox', { name: '加密保存到此设备' }).check();
    await dialog.getByLabel('保险箱口令', { exact: true }).fill(pass);
    await secret.fill(entry.key);
    await button(page, '测试并保存').click();
    await expect(dialog.getByRole('status')).toContainText(entry.id + ' 已连接');
    await expect(secret).toHaveValue('');
  }
  await button(page, '启用自动组队').click();
  await expect(button(page, '模型池')).toContainText('3 个已启用');
}

test('the model pool elects a team, brings in an independent reviewer, and retains the ruling after reload', async ({
  page,
  baseURL,
}) => {
  if (!baseURL || !['localhost', '127.0.0.1', '[::1]'].includes(new URL(baseURL).hostname))
    throw Error('模型池测试仅允许在本机工作台运行。');
  const origin = new URL(baseURL).origin;
  let release!: () => void;
  const wait = new Promise<void>((resolve) => (release = resolve));
  const deployments: Deployment[] = [],
    errors: string[] = [],
    phases: string[] = [];
  // The proxy can reject a request before contacting the gateway. Track
  // attempts and accepted replies separately, including one forced 429.
  const attempts: string[] = [];
  let throttle = true;
  page.context().on('response', (response) => {
    const req = response.request();
    if (req.method() !== 'POST' || new URL(req.url()).pathname !== '/__synapse/assistant') return;
    const phase = req.headers()['x-synapse-pool'] + '/' + JSON.parse(req.postDataJSON().context).phase;
    if (response.status() === 200) phases.push(phase);
    else if (response.status() !== 429) errors.push(phase + ' HTTP ' + response.status());
  });
  const pass = randomUUID();
  page.context().on('page', (p) => p.on('pageerror', (e) => errors.push(e.message)));
  page.on('pageerror', (e) => errors.push(e.message));
  try {
    for (const i of [0, 1, 2]) deployments.push(await gateway(i, wait));
    await fixedCandidates(page);
    await page.context().route(/^https?:\/\//, (route) => {
      const request = route.request(),
        url = new URL(request.url()),
        h = request.headers();
      const entry = deployments.find((d) => d.id === h['x-synapse-pool']);
      let allowed = ['GET', 'HEAD'].includes(request.method());
      if (request.method() === 'POST' && entry && !request.postData()?.includes(pass)) {
        const body = request.postDataJSON();
        if (url.pathname === '/__synapse/assistant/settings') {
          allowed =
            !h['x-synapse-seat'] &&
            (body.action === 'reset' || (body.provider === 'compatible' && body.baseUrl === entry.baseUrl));
        } else if (url.pathname === '/__synapse/assistant') {
          allowed =
            h['x-synapse-llm'] === 'compatible' &&
            h['x-synapse-model'] === entry.model &&
            !!h['x-synapse-session'] &&
            !!h['x-synapse-binding'] &&
            /^R[1-4]$/.test(h['x-synapse-seat']);
          if (allowed) {
            const phase = entry.id + '/' + JSON.parse(body.context).phase;
            attempts.push(phase);
            if (phase === 'P2/ballot' && throttle) {
              throttle = false;
              return route.fulfill({ status: 429, body: '' });
            }
          }
        }
      }
      if (url.origin === origin && allowed) return route.continue();
      errors.push('unexpected request ' + url.pathname);
      return route.abort('blockedbyclient');
    });
    await page.goto('/#space/branches');
    await configure(page, deployments, pass);
    await button(page, '启动多分支研究').click();
    await expect.poll(() => deployments[2].calls.includes('PickB')).toBe(true);
    await expect.poll(async () => (await study(page))?.council?.pool?.pending?.id).toBe('P3');
    const pending = await study(page);
    expect(pending.council.pool).toMatchObject({
      chair: 'P1',
      size: 2,
      core: ['P1', 'P2'],
      phase: 'checking',
      pending: { id: 'P3', cause: 'split' },
    });
    expect(pending.director.recommendation).toBeUndefined();
    expect(pending.council.ballot.phase).toBe('split');
    expect(pending.council.pool.reviews).toEqual([]);
    await expect(page.getByRole('group', { name: '模型池轨道' })).toBeVisible();
    await expect(page.locator('.bp-node[data-model-id=P3]')).toBeVisible();
    release();
    await expect(button(page, '参与裁决')).toBeVisible();
    await expect.poll(async () => (await study(page))?.council?.pool?.reviews?.length).toBe(1);
    const split = await study(page);
    expect(split.director.recommendation).toBeUndefined();
    expect(split.council.pool.pending).toBeUndefined();
    expect(split.council.pool.reviews[0]).toMatchObject({
      id: 'P3',
      cause: 'split',
      branch: 'B',
      revision: 1,
      model: deployments[2].model,
    });
    expect(split.council.ballot.votes).toHaveLength(2);
    expect(attempts.filter((q) => q === 'P2/ballot').length).toBeGreaterThanOrEqual(2);
    expect(deployments[2].calls).toEqual(['probe', 'PickB']);
    expect(phases.filter((p) => p.startsWith('P3/'))).toEqual(['P3/ballot']);
    for (const [i, entry] of deployments.slice(0, 2).entries()) {
      const branch = i === 0 ? 'A' : 'B';
      expect(entry.calls.filter((v) => v.startsWith('Pick'))).toEqual(['Pick' + branch]);
      const expected = ['independent', 'propose', 'challenge', 'verify', 'ballot'];
      if (!i) expected.push('team', 'design', 'review');
      expect(
        phases
          .filter((p) => p.startsWith(entry.id + '/'))
          .map((p) => p.slice(3))
          .sort(),
      ).toEqual(expected.sort());
      expect(split.branches[i]).toMatchObject({
        author: 'R' + (i + 1),
        independent: { index: i + 1, model: entry.model },
      });
      expect(split.council.ballot.votes[i]).toMatchObject({
        speaker: 'R' + (i + 1),
        branch,
        model: entry.model,
      });
    }
    const count = attempts.length;
    await page.reload();
    await button(page, '参与裁决').click();
    await button(page, '选择分支 B').click();
    const reason = '对照第三方的复核意见，优先检查原料依据。';
    await page.getByLabel('裁决理由', { exact: true }).fill(reason);
    await button(page, '确认裁决 · B').click();
    await expect(page.locator('.bs-card[data-branch=B]')).toHaveAttribute('data-recommended', 'true');
    await page.reload();
    await expect(page.locator('.bs-card[data-branch=B]')).toHaveAttribute('data-recommended', 'true');
    const result = await study(page);
    expect(result.council.ballot).toMatchObject({
      phase: 'ruled',
      winner: 'B',
      reason,
      votes: split.council.ballot.votes,
    });
    expect(result.council.pool.reviews).toEqual(split.council.pool.reviews);
    expect(result.director.history.at(-1)).toMatchObject({ actor: 'user', choice: 'PickB' });
    expect(attempts).toHaveLength(count);
    expect(
      await page.evaluate(
        (hidden) => {
          const raw = JSON.stringify([
            sessionStorage,
            localStorage,
            location.href,
            document.body.textContent,
          ]);
          return hidden.some((s) => raw.includes(s));
        },
        [pass, ...deployments.flatMap((d) => [d.key, d.baseUrl])],
      ),
    ).toBe(false);

    // A fresh tab has no session capabilities but can unlock all three saved
    // records at once. Opening settings alone must never send a credential.
    const fresh = await page.context().newPage();
    await fresh.goto('/#space/branches');
    await button(fresh, '模型池').click();
    const unlock = button(fresh, '解锁保险箱');
    await expect(unlock).toBeVisible();
    const password = fresh.getByLabel('保险箱口令', { exact: true });
    await password.fill(randomUUID());
    await unlock.click();
    await expect(fresh.getByRole('dialog').getByRole('alert')).toContainText('口令');
    for (const d of deployments) expect(d.calls.filter((c) => c === 'probe')).toHaveLength(1);
    await password.fill(pass);
    await unlock.click();
    await expect(fresh.getByRole('dialog').getByRole('status')).toContainText('已解锁 3 个模型');
    for (const d of deployments) expect(d.calls.filter((c) => c === 'probe')).toHaveLength(2);
    for (const entry of deployments.slice().reverse()) {
      await button(fresh, '配置 ' + entry.id).click();
      await expect(fresh.getByLabel('API Key', { exact: true })).toHaveValue('');
      await button(fresh, '删除模型').click();
      await button(fresh, '确认删除').click();
      await expect(fresh.getByRole('dialog').getByRole('status')).toContainText(entry.id + ' 已删除');
    }
    expect(errors).toEqual([]);
  } finally {
    release();
    for (const entry of deployments) entry.close();
  }
});
