import { test, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
const dir = 'artifacts/assistant/';
test('local Qwen streams, follows conversation, stops on request and recovers', async ({
  page,
  request,
  baseURL,
}) => {
  const endpoint = '/__synapse/assistant';
  const reqs: any[] = [];
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const info = await request.get(endpoint);
  expect(await info.json()).toMatchObject({ local: true, available: true });
  const disallowed = await request.post(endpoint, {
    data: { question: 'hello' },
    headers: { origin: 'https://example.org' },
  });
  expect(disallowed.status()).toBe(403);
  expect(
    (await request.post(endpoint, { data: { question: 'hello' }, headers: { origin: baseURL! } })).status(),
  ).toBe(400);
  page.on('request', (r) => {
    if (r.method() === 'POST') reqs.push([r.url(), r.postDataJSON()]);
  });
  await page.goto('/#editor');
  await expect(page.getByText('编辑器就绪')).toBeVisible();
  await page.getByRole('button', { name: '打开研究助理' }).click();
  await page.locator('[aria-label="回答模式"]').selectOption('chat');
  const ask = async (q: string) => {
    const box = page.getByLabel('向研究助理提问');
    await box.fill(q);
    await box.press('Enter');
    await expect(page.locator('.ai-question').last()).toHaveText(q);
  };
  const last = page.locator('.ai-turn').last();
  const answer = last.locator('.ai-answer');
  await ask('什么是分子构象？请用两句话通俗解释。');
  await expect(last.locator('.ai-stream')).toBeVisible({ timeout: 85000 });
  await expect(answer).toContainText('构象', { timeout: 85000 });
  await expect(last.locator('.ai-label')).toContainText('Qwen3 · 本机生成');
  await expect(answer).not.toContainText('<think>');
  await expect(last.locator('.ai-actions')).toHaveCount(0);
  const explanation = await answer.innerText();
  await ask('能用生活中常见的东西打个比方吗？');
  await expect(answer).toBeVisible({ timeout: 85000 });
  const follow = await answer.innerText();
  expect(reqs.at(-1)[1].history).toContain('什么是分子构象');
  expect(reqs.at(-1)[1].context).toContain('阿司匹林');
  await page.waitForTimeout(400);
  await page.screenshot({ path: dir + 'chat.png' });
  await ask('请写一篇关于自然风光的长篇散文');
  await expect(last.locator('.ai-stream')).toBeVisible({ timeout: 85000 });
  await page.getByRole('button', { name: '停止生成' }).click();
  await expect(last).toContainText('已停止生成');
  await page.waitForTimeout(500);
  await ask('请只写出画布目标的中文名称。');
  await expect(answer).toBeVisible({ timeout: 85000 });
  const name = await answer.innerText();
  expect(name).toContain('阿司匹林');
  expect(reqs.length).toBe(4);
  expect(reqs.every(([url]) => url === baseURL + endpoint)).toBe(true);
  await page.locator('[aria-label="回答模式"]').selectOption('auto');
  await ask('帮我开始逆合成推理');
  await last.locator('.ai-actions button').first().click();
  await page.getByRole('button', { name: '确认执行' }).click();
  await expect(last).toContainText('找到 3 条候选');
  await ask('现在有几种合成路径，评分分别是多少？');
  await expect(answer).toContainText('96');
  await expect(answer).toContainText('84');
  expect(reqs.length).toBe(4);
  await ask('各个合成路径有多少步，分数分别是多少？');
  await expect(answer).toBeVisible({ timeout: 85000 });
  const routed = await last.innerText();
  expect(reqs.at(-1)[1].choices.map((item: { id: string }) => item.id)).toContain('candidates');
  expect(routed).toContain('本机模型 · 调用工具');
  expect(routed).toContain('96');
  expect(routed).toContain('84');
  expect(errors).toEqual([]);
  await writeFile(
    dir + 'model-check.json',
    JSON.stringify(
      { explanation, follow, name, routed, streamed: true, cancelled: true, sameOrigin: true, errors },
      null,
      2,
    ),
  );
  console.log({ explanation, follow, name, routed });
});
