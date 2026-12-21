import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { challenges } from '../src/parallel/ability-questions';

test.use({
  storageState: { cookies: [], origins: [] },
  serviceWorkers: 'block',
  trace: 'off',
  video: 'off',
  screenshot: 'off',
});
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const primary = 'fixture/primary',
  secondary = 'fixture/secondary';
const profileScores = async (page: Page) =>
  page.evaluate(() => {
    const data = Object.keys(localStorage).filter((k) =>
      /^synapse\.pool\.ability\.v1\.[a-f0-9]{32}$/.test(k),
    );
    return data
      .map((k) => {
        const log = JSON.parse(localStorage.getItem(k)!);
        return log.tests.map(
          (t: { results: { correct: boolean }[] }) => t.results.filter((q) => q.correct).length,
        ) as number[];
      })
      .sort((a, b) => a[0] - b[0]);
  });

// The fixtures are answer oracles for verifying scoring and shuffled labels.
// The browser and workbench still use the real pool, discovery and chat APIs.
async function gateway(fallback: boolean) {
  const key = randomUUID();
  const calls: string[] = [],
    errors: string[] = [];
  let correct = 18,
    blockAt = 0,
    release!: () => void;
  const blocked = new Promise<void>((resolve) => (release = resolve));
  const server = createServer(async (req, res) => {
    function fail(message: string) {
      errors.push(message);
      res.writeHead(400).end();
    }
    function send(data: unknown, status = 200) {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(data));
    }
    try {
      let raw = '';
      req.setEncoding('utf8');
      for await (const chunk of req) raw += chunk;
      if (
        req.headers.authorization !== 'Bearer ' + key ||
        raw.includes(key) ||
        Object.keys(req.headers).some((h) => h.startsWith('x-synapse-'))
      )
        return fail('unexpected credentials');
      if (req.method === 'GET' && req.url === '/internal/v1/models') {
        calls.push('models');
        return fallback
          ? send({}, 404)
          : send({
              data: [{ id: primary }, { id: secondary }, { id: primary }, { id: 'text-embedding-3-large' }],
            });
      }
      if (req.method !== 'POST' || req.url !== '/internal/v1/chat/completions')
        return fail('unexpected path');
      const { model, messages } = JSON.parse(raw);
      if (messages.length === 1) {
        if (!model && !fallback) return fail('unexpected default model selection');
        calls.push(model ? 'probe/' + model : 'default');
        return send({
          model: model ?? primary,
          choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }],
        });
      }
      if (
        ![primary, secondary].includes(model) ||
        messages.length !== 2 ||
        messages[0].role !== 'system' ||
        messages[1].role !== 'user'
      )
        return fail('unexpected chat format');
      const item = JSON.parse(messages[1].content);
      const index = challenges.findIndex((c) => c.question === item.题目 && c.summary === item.材料);
      const row = challenges[index];
      if (
        !row ||
        Object.keys(item).length !== 3 ||
        Object.keys(item.选项).join('') !== 'ABCD' ||
        JSON.stringify(Object.values(item.选项).sort()) !== JSON.stringify([...row.options].sort())
      )
        return fail('unexpected question or metadata');
      const target = fallback ? 12 : model === secondary ? 9 : correct;
      const answer = row.options[index < target ? row.expected : (row.expected + 1) % 4];
      const choice = Object.keys(item.选项).find((k) => item.选项[k] === answer);
      calls.push(model);
      if (model === primary && blockAt === calls.filter((c) => c === primary).length) await blocked;
      if (!res.destroyed)
        send({
          model,
          choices: [
            {
              message: { content: JSON.stringify({ choice }), reasoning_content: 'hidden upstream field' },
              finish_reason: 'stop',
            },
          ],
        });
    } catch {
      fail('malformed request');
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const bound = server.address();
  if (!bound || typeof bound === 'string') throw Error('未获得本机测试端口。');
  return {
    key,
    calls,
    errors,
    baseUrl: 'http://127.0.0.1:' + bound.port + '/internal/v1',
    hold() {
      blockAt = calls.filter((c) => c === primary).length + 3;
      correct = 0;
    },
    restart() {
      correct = 15;
    },
    release() {
      release();
    },
    close() {
      release();
      server.close();
      server.closeAllConnections();
    },
  };
}

type Service = Awaited<ReturnType<typeof gateway>>;
async function discover(page: Page, service: Service) {
  const dialog = page.getByRole('dialog', { name: '模型池' });
  await dialog.getByLabel('服务地址', { exact: true }).fill(service.baseUrl);
  await dialog.getByLabel('API Key', { exact: true }).fill(service.key);
  await button(page, '发现并评测').click();
}

test('automatic model discovery and blind scoring persist only complete assessments across stop and retry', async ({
  page,
  baseURL,
}) => {
  if (!baseURL || !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(baseURL).hostname))
    throw Error('模型评测测试只允许在本机工作台运行。');
  const origin = new URL(baseURL).origin;
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const listed = await gateway(false),
    single = await gateway(true);
  try {
    await page.context().route(/^https?:\/\//, (route) => {
      const req = route.request(),
        url = new URL(req.url()),
        headers = req.headers();
      let allow = ['GET', 'HEAD'].includes(req.method());
      if (req.method() === 'POST' && /^P[1-3]$/.test(headers['x-synapse-pool'])) {
        const body = req.postDataJSON();
        if (url.pathname === '/__synapse/assistant/settings') {
          allow =
            !headers['x-synapse-seat'] &&
            (body.action === 'reset' ||
              (body.provider === 'compatible' &&
                [listed.baseUrl, single.baseUrl].includes(body.baseUrl) &&
                (body.action !== 'discover' || (!headers['x-synapse-session'] && !body.model))));
        } else if (url.pathname === '/__synapse/assistant') {
          const context = JSON.parse(body.context);
          allow =
            headers['x-synapse-llm'] === 'compatible' &&
            headers['x-synapse-seat'] === 'R1' &&
            !!headers['x-synapse-session'] &&
            !!headers['x-synapse-binding'] &&
            context.phase === 'benchmark' &&
            body.purpose === 'study' &&
            body.history === '' &&
            Object.keys(context).length === 2 &&
            !Object.hasOwn(body, 'expected');
        }
      }
      if (url.origin === origin && allow) return route.continue();
      errors.push('unexpected request ' + url.pathname);
      return route.abort('blockedbyclient');
    });
    await page.goto('/#space/branches');
    await button(page, '模型池').click();
    const dialog = page.getByRole('dialog', { name: '模型池' });
    const notice = dialog.locator('.mp-notice');
    await discover(page, listed);
    for (const name of [primary, secondary])
      await expect(dialog.getByRole('checkbox', { name, exact: true })).toBeChecked();
    await expect(dialog.getByText('text-embedding-3-large')).toHaveCount(0);
    await button(page, '一次评测全部').click();
    await expect(notice).toContainText('已完成 2 份能力画像');
    const score = dialog.locator('.mp-portrait .ap-total b').first();
    await expect(score).toHaveText('18 / 18');
    expect(listed.calls.filter((c) => c === primary)).toHaveLength(18);
    expect(listed.calls.filter((c) => c === secondary)).toHaveLength(18);
    expect(await profileScores(page)).toEqual([[9], [18]]);
    await expect(button(page, '重新评测')).toBeVisible();
    listed.hold();
    await button(page, '重新评测').click();
    await expect.poll(() => listed.calls.filter((c) => c === primary).length).toBe(21);
    await expect(dialog.locator('progress[aria-label="本次评测进度"]')).toBeVisible();
    await button(page, '停止评测').click();
    await expect(notice).toContainText('已停止');
    await expect(score).toHaveText('18 / 18');
    expect(await profileScores(page)).toEqual([[9], [18]]);
    listed.restart();
    await button(page, '重新评测').click();
    await expect.poll(() => profileScores(page)).toEqual([[9], [18, 15]]);
    await expect(score).toHaveText('15 / 18');
    listed.release();
    await button(page, '添加模型').click();
    await discover(page, single);
    await expect.poll(() => profileScores(page)).toEqual([[9], [12], [18, 15]]);
    await expect(score).toHaveText('12 / 18');
    expect(single.calls.slice(0, 3)).toEqual(['models', 'default', 'probe/' + primary]);
    expect(single.calls.filter((c) => c === primary)).toHaveLength(18);
    expect([...listed.errors, ...single.errors]).toEqual([]);
    await button(page, '启用自动组队').click();
    await expect(button(page, '模型池')).toContainText('3 个已启用');
    await page.reload();
    await expect(button(page, '模型池')).toContainText('3 个已启用');
    expect(await profileScores(page)).toEqual([[9], [12], [18, 15]]);
    expect(
      await page.evaluate(
        (values) => {
          const raw = JSON.stringify([
            sessionStorage,
            localStorage,
            location.href,
            document.body.textContent,
          ]);
          return values.some((v) => raw.includes(v));
        },
        [listed.key, single.key, listed.baseUrl, single.baseUrl, 'hidden upstream field'],
      ),
    ).toBe(false);
    await button(page, '模型池').click();
    for (const id of ['P3', 'P2', 'P1']) {
      await button(page, '配置 ' + id).click();
      await button(page, '删除模型').click();
      await button(page, '确认删除').click();
      await expect(notice).toContainText(id + ' 已删除');
    }
    expect(errors).toEqual([]);
  } finally {
    listed.close();
    single.close();
  }
});
