import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { DEMO_ROUTES } from '../src/data/routes';

test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: 'block', trace: 'off', video: 'off' });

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

// These gateways act as deployments only. The browser still calls the real
// workbench settings, gateway, prompt builder and response validator.
async function deployment(index: number, hold: Promise<void>) {
  const slot = 'R' + (index + 1);
  const model = index === 0 ? 'fixture/deepseek' : 'fixture/qwen';
  const key = randomUUID();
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
        req.headers['x-synapse-session'] ||
        req.headers['x-synapse-binding'] ||
        raw.includes(key)
      ) {
        calls.push('wrong connection');
        res.writeHead(401).end();
        return;
      }
      const { messages } = payload;
      const probe = messages.length === 1;
      const menu = probe ? [] : Object.keys(JSON.parse(messages[1].content).证据菜单 ?? {});
      const review = !probe && messages[0].content.includes('研究决策助手');
      const path = 'Path' + (index + 1);
      const vote = index === 0 ? 'PickA' : 'PickB';
      const choice = menu.includes(path) ? path : menu.includes(vote) ? vote : menu[0];
      const result = review
        ? { choice: 'Keep' }
        : menu.length
          ? {
              choice,
              text: index === 0 ? '请核查专利原文。' : '建议比较原料清单。',
            }
          : { members };
      calls.push(probe ? 'probe' : review ? 'review' : (choice ?? 'design'));
      if (choice === 'PickB') await hold;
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
  if (!address || typeof address === 'string') throw Error('No loopback port');
  return {
    slot,
    key,
    model,
    calls,
    baseUrl: 'http://127.0.0.1:' + address.port + '/v1',
    close: () => server.close(),
  };
}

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
        id: 'fleet-result-' + ++next,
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

test('distinct gateways independently select routes and debate, then a split ballot awaits a durable human ruling', async ({
  page,
  baseURL,
}) => {
  if (!baseURL || !['localhost', '127.0.0.1', '[::1]'].includes(new URL(baseURL).hostname))
    throw Error('成员模型测试仅允许在本机工作台运行。');
  const origin = new URL(baseURL).origin;
  let release!: () => void;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  const seats: Awaited<ReturnType<typeof deployment>>[] = [];
  const errors: string[] = [],
    phases: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  try {
    for (const index of [0, 1]) seats.push(await deployment(index, hold));
    await fixedCandidates(page);
    // Do not let any study prompt reach a default environment model.
    await page.context().route(/^https?:\/\//, (route) => {
      const request = route.request(),
        url = new URL(request.url()),
        headers = request.headers();
      const seat = seats.find((s) => s.slot === headers['x-synapse-seat']);
      let allow = ['GET', 'HEAD'].includes(request.method());
      if (request.method() === 'POST' && seat) {
        const body = request.postDataJSON();
        if (url.pathname === '/__synapse/assistant/settings')
          allow =
            body.action === 'reset' || (body.provider === 'compatible' && body.baseUrl === seat.baseUrl);
        if (url.pathname === '/__synapse/assistant') {
          allow =
            headers['x-synapse-llm'] === 'compatible' &&
            headers['x-synapse-model'] === seat.model &&
            !!headers['x-synapse-session'] &&
            !!headers['x-synapse-binding'];
          if (allow) phases.push(seat.slot + '/' + JSON.parse(body.context).phase);
        }
      }
      if (url.origin === origin && allow) return route.continue();
      errors.push('unexpected request ' + url.pathname);
      return route.abort('blockedbyclient');
    });
    await page.goto('/#space/branches');
    await button(page, '成员模型').click();
    await button(page, '独立模型').click();
    const dialog = page.getByRole('dialog', { name: '成员模型设置' });
    for (const seat of seats) {
      await button(page, '配置 ' + seat.slot).click();
      const secret = dialog.getByLabel('API Key', { exact: true });
      await expect(secret).toHaveValue('');
      await dialog.getByLabel('服务地址', { exact: true }).fill(seat.baseUrl);
      await dialog.getByLabel('模型名称', { exact: true }).fill(seat.model);
      await secret.fill(seat.key);
      await button(page, '测试并启用').click();
      await expect(dialog.getByRole('status')).toContainText('已启用');
      await expect(secret).toHaveValue('');
    }
    await button(page, '应用配置').click();
    await expect(button(page, '成员模型')).toContainText('2 个独立连接');
    const [firstVote] = await Promise.all([
      page.waitForResponse((res) => {
        const req = res.request();
        return (
          res.url() === origin + '/__synapse/assistant' &&
          req.method() === 'POST' &&
          req.headers()['x-synapse-seat'] === 'R1' &&
          JSON.parse(req.postDataJSON().context).phase === 'ballot'
        );
      }),
      button(page, '启动多分支研究').click(),
    ]);
    await firstVote.finished();
    await expect.poll(() => seats[1].calls.includes('PickB')).toBe(true);
    await expect(page.locator('.bc-seat[data-live=true]')).toHaveCount(2);
    await expect(page.locator('.bc-seat[data-vote]')).toHaveCount(0);
    expect((await study(page)).council.ballot).toMatchObject({ phase: 'voting', votes: [] });
    release();
    await expect(button(page, '参与裁决')).toBeVisible();
    const split = await study(page);
    expect(split.director.recommendation).toBeUndefined();
    expect(split.council.ballot.phase).toBe('split');
    for (const [i, seat] of seats.entries()) {
      const branch = i === 0 ? 'A' : 'B';
      expect(seat.calls).toEqual(expect.arrayContaining(['probe', 'Path' + (i + 1), 'Pick' + branch]));
      const expected = ['independent', 'propose', 'challenge', 'verify', 'ballot'];
      if (i === 0) expected.push('design', 'review');
      expect(
        phases
          .filter((p) => p.startsWith(seat.slot + '/'))
          .map((p) => p.slice(3))
          .sort(),
      ).toEqual(expected.sort());
      const agent = page.locator('.bc-seat[data-member=' + seat.slot + ']');
      await expect(agent).toHaveAttribute('data-seat-model', seat.model);
      await expect(agent).toHaveAttribute('data-vote', branch);
      expect(split.branches[i]).toMatchObject({
        author: seat.slot,
        independent: { model: seat.model, index: i + 1 },
        run: { agentPick: i + 1 },
      });
      expect(split.council.ballot.votes[i]).toMatchObject({ speaker: seat.slot, branch, model: seat.model });
    }
    expect(
      split.council.messages.filter((m: { verification?: string }) => m.verification === 'match'),
    ).toHaveLength(2);
    const count = phases.length;
    await page.reload();
    await button(page, '参与裁决').click();
    await button(page, '选择分支 B').click();
    const confirm = button(page, '确认裁决 · B');
    await expect(confirm).toBeDisabled();
    const reason = '优先复核第二条路径的原料清单。';
    await page.getByLabel('裁决理由', { exact: true }).fill(reason);
    await confirm.click();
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
    expect(result.director.history.at(-1)).toMatchObject({ actor: 'user', choice: 'PickB' });
    expect(phases).toHaveLength(count);
    expect(
      await page.evaluate(
        (sensitive) => {
          const values = JSON.stringify([
            sessionStorage,
            localStorage,
            location.href,
            document.body.textContent,
          ]);
          return sensitive.some((value) => values.includes(value));
        },
        seats.flatMap((s) => [s.key, s.baseUrl]),
      ),
    ).toBe(false);
    // Use the existing team's settings to revoke both temporary sessions.
    await button(page, '成员模型').click();
    await expect(button(page, '共用模型')).toBeDisabled();
    for (const [i, seat] of seats.entries()) {
      await button(page, '配置 ' + seat.slot).click();
      await expect(dialog.locator('.mf-editor header')).toContainText(members[i].role);
      await expect(dialog.getByLabel('服务地址', { exact: true })).toHaveValue(seat.baseUrl);
      await expect(dialog.getByLabel('API Key', { exact: true })).toHaveValue('');
      await button(page, '清除连接').click();
      await button(page, '确认清除').click();
      await expect(dialog.getByRole('status')).toContainText('已清除');
      await expect(button(page, '应用配置')).toBeDisabled();
    }
    expect(errors).toEqual([]);
  } finally {
    release();
    seats.forEach((s) => s.close());
  }
});
