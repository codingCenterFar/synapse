import { test, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';

test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: 'block', trace: 'off', video: 'off' });

const dock = (page: Page) => page.locator('#assistant-panel');
const settings = (page: Page) => page.getByRole('dialog', { name: '模型设置', exact: true });
const button = (page: Page, name: string) => settings(page).getByRole('button', { name, exact: true });
const field = (page: Page, name: string) => settings(page).getByLabel(name, { exact: true });

async function openSettings(page: Page) {
  await dock(page).getByRole('button', { name: '模型设置', exact: true }).click();
  await expect(settings(page)).toBeVisible();
}

async function openAssistant(page: Page) {
  await page.getByRole('button', { name: '打开研究助理', exact: true }).click();
  await expect(dock(page)).toBeVisible();
}

async function assertKeyNotStored(page: Page, key: string) {
  // Return just a boolean. No credential or storage snapshot is printed on failure.
  const exposed = await page.evaluate(
    (secret) =>
      [localStorage, sessionStorage].some((store) =>
        Object.entries(store).some(
          ([name, value]) => name.includes(secret) || String(value).includes(secret),
        ),
      ),
    key,
  );
  expect(exposed).toBe(false);
}

async function localPage(page: Page, baseURL: string | undefined, upstream?: string) {
  if (!baseURL || !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(baseURL).hostname)) {
    throw new Error('模型设置测试仅允许在本机工作台运行。');
  }
  const origin = new URL(baseURL).origin;
  const blocked: string[] = [];
  await page.context().route(/^https?:\/\//, (route) => {
    const request = route.request();
    const url = new URL(request.url());
    // Allow chat only when the client explicitly names the temporary compatible
    // connection. A regression cannot make a test prompt reach a real account.
    let allowed = ['GET', 'HEAD'].includes(request.method());
    if (upstream && request.method() === 'POST') {
      if (url.pathname === '/__synapse/assistant/settings') {
        const body = request.postDataJSON();
        allowed = body.action === 'reset' || (body.provider === 'compatible' && body.baseUrl === upstream);
      }
      if (url.pathname === '/__synapse/assistant') {
        const headers = request.headers();
        allowed = headers['x-synapse-llm'] === 'compatible' && !!headers['x-synapse-session'];
      }
    }
    if (url.origin !== origin || !allowed) {
      blocked.push(request.method() + ' ' + url.origin);
      return route.abort('blockedbyclient');
    }
    return route.continue();
  });
  await page.goto('/#editor');
  await openAssistant(page);
  await openSettings(page);
  await expect(button(page, '系统默认')).toHaveAttribute('aria-pressed', 'true');
  return blocked;
}

type Call = {
  path?: string;
  method?: string;
  authorized: boolean;
  model: string;
  stream: boolean;
  prompt: boolean;
};

async function loopback() {
  const key = 'sk-fixture-' + randomUUID();
  const model = 'fixture/studio-' + randomUUID().slice(0, 8);
  const calls: Call[] = [];
  const prompts = ['请给本地测试页面起一个标题', '请给刷新后的演示页面起一个标题'];
  const pending = new Map<number, () => void>();
  const first = (index: number) => '回环回答第 ' + (index + 1) + ' 段。';
  const last = '本次传输完成。';
  const server = createServer(async (req, res) => {
    try {
      let data = '';
      req.setEncoding('utf8');
      for await (const piece of req) data += piece;
      const payload = JSON.parse(data);
      const message = payload.messages?.at(-1)?.content;
      // The refreshed request also carries the first turn in its history.
      let index = -1;
      if (typeof message === 'string') {
        for (let i = 0; i < prompts.length; i++) if (message.trimEnd().endsWith(prompts[i])) index = i;
      }
      calls.push({
        path: req.url,
        method: req.method,
        authorized: req.headers.authorization === 'Bearer ' + key,
        model: payload.model,
        stream: payload.stream,
        prompt: index >= 0,
      });
      if (!payload.stream) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            choices: [{ message: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' }],
          }),
        );
        return;
      }
      if (index < 0) {
        res.writeHead(400).end();
        return;
      }
      const packet = (content: string, stop = false) =>
        'data: ' +
        JSON.stringify({
          choices: [{ index: 0, delta: { content }, finish_reason: stop ? 'stop' : null }],
        }) +
        '\n\n';
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store' });
      // The final packet cannot be sent until the intermediate UI has been observed.
      pending.set(index, () => res.end(packet(last, true) + 'data: [DONE]\n\n'));
      res.once('close', () => pending.delete(index));
      res.write(packet(first(index)));
    } catch {
      res.destroy();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('无法建立本机模拟服务。');
  const url = 'http://127.0.0.1:' + address.port + '/gateway/v1';
  return {
    url,
    key,
    model,
    calls,
    async chat(page: Page, index: number) {
      await expect(dock(page).locator('.ai-privacy')).toContainText(model + ' · 内网');
      const mode = dock(page).getByRole('combobox', { name: '回答模式' });
      await expect(mode).toBeEnabled();
      await mode.selectOption('chat');
      const box = dock(page).getByRole('textbox', { name: '向研究助理提问' });
      await box.fill(prompts[index]);
      await box.press('Enter');
      const reply = dock(page).locator('.ai-turn').last();
      await expect(reply.locator('.ai-question')).toHaveText(prompts[index]);
      await expect(reply.locator('.ai-stream')).toHaveText(first(index), { timeout: 10000 });
      await expect(reply.locator('.ai-answer')).toHaveCount(0);
      const finish = pending.get(index);
      if (!finish) throw new Error('流式连接意外中断。');
      finish();
      await expect(reply.locator('.ai-answer')).toContainText(first(index) + last);
      await expect(reply.locator('.ai-label')).toContainText('兼容模型 · 内网生成');
      await expect(reply.locator('.ai-stream')).toHaveCount(0);
      await expect(reply.locator('.ai-problem')).toHaveCount(0);
    },
    async close() {
      for (const finish of pending.values()) finish();
      const closed = once(server, 'close');
      server.close();
      server.closeAllConnections();
      await closed;
    },
  };
}

test('probe and enable an intranet model, stream before and after refresh, then restore the default', async ({
  page,
  baseURL,
}) => {
  const upstream = await loopback();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.name));
  try {
    const blocked = await localPage(page, baseURL, upstream.url);
    await button(page, '内网兼容').click();
    await field(page, '服务地址').fill(upstream.url);
    await field(page, '模型名称').fill(upstream.model);
    await expect(field(page, 'API Key')).toHaveAttribute('type', 'password');
    await field(page, 'API Key').fill(upstream.key);
    await button(page, '测试连接').click();
    await expect(settings(page).getByRole('status').filter({ hasText: '连接成功' })).toContainText(
      /\d+ ms.*未修改设置/,
    );
    await expect(settings(page).locator('.model-current')).toContainText('系统默认');
    const common = {
      method: 'POST',
      path: '/gateway/v1/chat/completions',
      authorized: true,
      model: upstream.model,
    };
    await expect.poll(() => upstream.calls.length).toBe(1);
    expect(upstream.calls[0]).toMatchObject({ ...common, stream: false, prompt: false });
    await assertKeyNotStored(page, upstream.key);

    await button(page, '测试并启用').click();
    await expect(settings(page)).toHaveCount(0);
    expect(upstream.calls).toEqual([
      { ...common, stream: false, prompt: false },
      { ...common, stream: false, prompt: false },
    ]);
    expect(
      await page.evaluate(() =>
        /^[a-f0-9]{64}$/.test(sessionStorage.getItem('synapse.assistant.connection.v1') ?? ''),
      ),
    ).toBe(true);
    await upstream.chat(page, 0);
    await assertKeyNotStored(page, upstream.key);
    // A separate tab shares localStorage, not the connection capability.
    const sibling = await page.context().newPage();
    try {
      await sibling.goto('/#editor');
      await openAssistant(sibling);
      await openSettings(sibling);
      await expect(button(sibling, '系统默认')).toHaveAttribute('aria-pressed', 'true');
      await expect(settings(sibling).locator('.model-current')).not.toContainText(upstream.model);
    } finally {
      await sibling.close();
    }
    await page.reload();
    await openAssistant(page);
    await openSettings(page);
    await expect(button(page, '内网兼容')).toHaveAttribute('aria-pressed', 'true');
    await expect(field(page, '模型名称')).toHaveValue(upstream.model);
    await expect(field(page, 'API Key')).toHaveValue('');
    await expect(field(page, 'API Key')).toHaveAttribute('placeholder', '留空沿用已保存的密钥');
    await button(page, '取消').click();
    await upstream.chat(page, 1);
    await assertKeyNotStored(page, upstream.key);
    for (const call of upstream.calls) expect(call).toMatchObject(common);
    expect(upstream.calls.filter((call) => call.stream)).toEqual([
      { ...common, stream: true, prompt: true },
      { ...common, stream: true, prompt: true },
    ]);
    await openSettings(page);
    await button(page, '恢复默认').click();
    await expect(settings(page)).toHaveCount(0);
    expect(
      await page.evaluate(() => sessionStorage.getItem('synapse.assistant.connection.v1') === null),
    ).toBe(true);
    await page.reload();
    await openAssistant(page);
    await openSettings(page);
    await expect(button(page, '系统默认')).toHaveAttribute('aria-pressed', 'true');
    await expect(settings(page).locator('.model-current')).not.toContainText(upstream.model);
    await expect(button(page, '恢复默认')).toHaveCount(0);
    await assertKeyNotStored(page, upstream.key);
    expect(blocked).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    await upstream.close();
  }
});

test('the official DeepSeek option cannot be probed or enabled without explicit agreement', async ({
  page,
  baseURL,
}) => {
  const blocked = await localPage(page, baseURL);
  if (await button(page, 'DeepSeek 官方').isDisabled()) {
    await expect(settings(page)).toContainText('管理员未开放公网服务');
    expect(blocked).toEqual([]);
    return;
  }
  await button(page, 'DeepSeek 官方').click();
  await field(page, 'API Key').fill('sk-fixture-' + randomUUID());
  const consent = settings(page).getByRole('checkbox', { name: '允许发送至 DeepSeek 官方公网服务' });
  await expect(consent).not.toBeChecked();
  await expect(button(page, '测试连接')).toBeDisabled();
  await expect(button(page, '测试并启用')).toBeDisabled();
  await consent.check();
  await expect(button(page, '测试连接')).toBeEnabled();
  await expect(button(page, '测试并启用')).toBeEnabled();
  await consent.uncheck();
  await expect(button(page, '测试并启用')).toBeDisabled();
  await button(page, '取消').click();
  expect(blocked).toEqual([]);
});
