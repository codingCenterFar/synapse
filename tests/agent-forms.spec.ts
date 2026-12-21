import { expect, test, type Page } from '@playwright/test';

const btn = (p: Page, name: string) => p.getByRole('button', { name, exact: true });
const step = (p: Page, name: RegExp) =>
  p.getByRole('navigation', { name: '实验创建步骤' }).getByRole('button', { name });
const drafts = (p: Page) =>
  p.evaluate(() => JSON.parse(localStorage.getItem('synapse.experiment.drafts.v1') ?? 'null')?.drafts[0]);
const prompt = (p: Page) => p.locator('#fa-prompt');
const confirm = (p: Page) => btn(p, '确认提交到草稿');
async function preview(p: Page, input: string) {
  await prompt(p).fill(input);
  await prompt(p).press('Enter');
}
async function message(p: Page, input: string) {
  const box = p.getByRole('textbox', { name: '向研究助理提问' });
  await box.fill(input);
  await box.press('Enter');
}
async function basic(p: Page) {
  await p.goto('/#workflow');
  await step(p, /实验基本信息/).click();
  await btn(p, '智能填表').click();
}
test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 900 });
});

test('chat to editable preview, selective application and saved navigation across a resize', async ({
  page,
}) => {
  const calls: string[] = [];
  page.on('request', (req) => {
    if (req.method() === 'POST') calls.push(req.url());
  });
  await page.goto('/#workflow');
  await step(page, /实验基本信息/).click();
  await btn(page, '打开研究助理').click();
  await message(page, '把实验名称改成样品复核，负责人王工，项目为 P-03，保存并下一步');
  await expect(page.locator('.fa-change')).toHaveCount(3);
  await expect(page.locator('#experiment-name')).toHaveValue('');
  expect(await drafts(page)).toBeUndefined();
  await page.getByLabel('采用所属项目').uncheck();
  await preview(page, '把负责人改成林悦');
  await expect(page.locator('.fa-delta')).toContainText(['样品复核', '林悦', 'P-03']);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByLabel('采用所属项目')).not.toBeChecked();
  await expect(page.getByLabel('保存后进入设置实验参数')).toBeChecked();
  await confirm(page).click();
  await expect(page.locator('.ai-receipt')).toContainText('已写入');
  await btn(page, '关闭研究助理').click();
  await expect(step(page, /设置实验参数/)).toHaveAttribute('aria-current', 'step');
  expect((await drafts(page)).metadata).toMatchObject({ owner: '林悦', project: '', name: '样品复核' });
  await page.reload();
  await step(page, /实验基本信息/).click();
  await expect(page.locator('#experiment-owner')).toHaveValue('林悦');
  await btn(page, '打开研究助理').click();
  await expect(confirm(page)).toHaveCount(0);
  expect(await page.evaluate(() => sessionStorage.getItem('synapse.assistant.tab.v1'))).not.toContain('林悦');
  expect(calls).toEqual([]);
});

test('missing name, preview cancellation, manual changes, stale proposal and retry after quota failure', async ({
  page,
}) => {
  await basic(page);
  await preview(page, '负责人王工');
  await expect(confirm(page)).toBeDisabled();
  await expect(page.locator('.fa-error')).toContainText('实验名称');
  await preview(page, '实验名称：独立复核');
  await btn(page, '取消修改').click();
  expect(await drafts(page)).toBeUndefined();
  await page.locator('.fa-open').click();
  await btn(page, '根据当前实验起草 只补全缺少的名称或目的').click();
  await expect(confirm(page)).toBeEnabled();
  await page.locator('#experiment-name').fill('手动版本');
  await expect(page.locator('.fa-empty')).toContainText('表单已经变化');
  await expect(confirm(page)).toHaveCount(0);
  await btn(page, '读取当前表单').click();
  await preview(page, '实验名称改成整理版本，负责人林悦，保存并下一步');
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) {
      if (k === 'synapse.experiment.drafts.v1') {
        Storage.prototype.setItem = original;
        throw new DOMException('test', 'QuotaExceededError');
      }
      original.call(this, k, v);
    };
  });
  await confirm(page).click();
  await expect(page.locator('.fa-error')).toContainText('本地存储不可用');
  await expect(page.locator('#experiment-name')).toHaveValue('手动版本');
  expect((await drafts(page)).metadata.name).toBe('手动版本');
  await confirm(page).click();
  await expect(step(page, /设置实验参数/)).toHaveAttribute('aria-current', 'step');
  expect((await drafts(page)).metadata.name).toBe('整理版本');
});

test('selected equipment, unit checks, a single undo, and switching to a different station', async ({
  page,
}) => {
  await page.goto('/#workflow');
  await btn(page, '预览旋蒸任务参数').click();
  await btn(page, '添加「旋蒸任务」到实验').click();
  await btn(page, '智能填参').click();
  await preview(page, '旋蒸时间改为40秒，油浴温度改为30 ℃');
  await expect(page.locator('.fa-error')).toContainText('单位');
  await expect(confirm(page)).toHaveCount(0);
  await preview(page, '旋蒸时间改为40 min，油浴温度改为30 ℃');
  const field = page.getByRole('spinbutton', { name: '油浴温度', exact: true });
  await expect(field).toHaveValue('');
  await expect(page.locator('.wf-canvas .lab-pin[aria-pressed=true]')).toContainText('旋蒸任务');
  await confirm(page).click();
  await expect(field).toHaveValue('30');
  await expect(field).toBeFocused();
  await btn(page, '关闭研究助理').click();
  await page.locator('button[title^="撤销"]').first().click();
  await expect(field).toHaveValue('');
  await expect(page.getByRole('spinbutton', { name: '旋蒸时间', exact: true })).toHaveValue('');
  await btn(page, '选设备').click();
  await btn(page, '预览过滤参数').click();
  await btn(page, '添加「过滤」到实验').click();
  await page.locator('.ac-trace button').filter({ hasText: '01' }).click();
  await btn(page, '智能填参').click();
  await preview(page, '旋蒸时间改为40 min');
  await expect(confirm(page)).toBeEnabled();
  await page.locator('.ac-trace button').filter({ hasText: '02' }).click();
  await expect(page.locator('.fa-empty')).toContainText('表单已经变化');
  await expect(confirm(page)).toHaveCount(0);
});

test('manual material amount and source are checked and saved together on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#workflow');
  await btn(page, '应用用户示例').click();
  await btn(page, '下一步：物料核对').click();
  await btn(page, '智能核料').click();
  await preview(page, 'MI251000000004可用量改为2 mg');
  await expect(page.locator('.fa-error')).toContainText('单位');
  await preview(page, 'MI251000000004可用量改为2 g，无水硫酸钙核对备注：盘点表 A');
  await expect(page.locator('.fa-note')).toContainText('1 项需补料');
  expect((await drafts(page)).stocks).toEqual({});
  await confirm(page).click();
  await btn(page, '关闭研究助理').click();
  await expect(page.locator('.exp-progress')).toContainText('1 / 3');
  expect((await drafts(page)).stocks['material:MI251000000004']).toMatchObject({
    available: '2',
    unit: 'g',
    sourceNote: '盘点表 A',
    source: 'manual',
    updatedAt: expect.any(String),
  });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('intranet model extracts quoted spans only, explicit opt-in, no history or original values', async ({
  page,
}) => {
  const bodies: Record<string, unknown>[] = [];
  await page.route('**/__synapse/assistant', (route) => {
    if (route.request().method() === 'GET')
      return route.fulfill({
        json: { available: true, provider: 'compatible', local: false, model: 'lab-test' },
      });
    bodies.push(route.request().postDataJSON());
    const answer = { items: [{ field: 'F2', value: bodies.length === 1 ? '虚构的值' : '林悦' }] };
    return route.fulfill({
      headers: { 'x-synapse-llm': 'compatible' },
      contentType: 'application/x-ndjson',
      body: JSON.stringify({ type: 'delta', text: JSON.stringify(answer) }) + '\n{"type":"done","text":""}\n',
    });
  });
  await page.goto('/#workflow');
  await step(page, /实验基本信息/).click();
  await page.locator('#experiment-name').fill('不发送的名称');
  await page.locator('#experiment-notes').fill('私有备注');
  await btn(page, '智能填表').click();
  await prompt(page).fill('这次由林悦负责');
  expect(bodies.length).toBe(0);
  await btn(page, '模型整理').click();
  await expect(page.locator('.fa-error')).toContainText('原文');
  await btn(page, '模型整理').click();
  await expect(page.locator('.fa-change')).toContainText('模型摘录');
  expect(bodies[1]).toMatchObject({ purpose: 'form', question: '这次由林悦负责', history: '', choices: [] });
  expect(JSON.stringify(bodies)).not.toMatch(/私有备注|不发送的名称/);
  await expect(page.locator('#experiment-owner')).toHaveValue('');
  await confirm(page).click();
  await expect(page.locator('#experiment-owner')).toHaveValue('林悦');
});

test('unavailable cloud, mixed intent, explicit save of existing form, no general chat disclosure', async ({
  page,
}) => {
  let posts = 0;
  await page.route('**/__synapse/assistant', (route) => {
    if (route.request().method() === 'POST') posts++;
    return route.fulfill({
      json: { available: true, provider: 'deepseek-cloud', local: false, model: 'cloud-test' },
    });
  });
  await page.goto('/#workflow');
  await step(page, /实验基本信息/).click();
  await page.locator('#experiment-name').fill('已填名称');
  await btn(page, '打开研究助理').click();
  await message(page, '负责人改成林工，所属项目 P-302，其余不要改');
  await expect(page.locator('.fa-error')).toContainText('分开');
  await expect(btn(page, '模型整理')).toHaveCount(0);
  await btn(page, '返回研究对话').click();
  await message(page, '帮我提交当前表单');
  await expect(page.locator('.fa-list')).toContainText('已填名称');
  await expect(page.locator('.fa-list')).not.toContainText('林工');
  await confirm(page).click();
  await expect(page.locator('.ai-receipt')).toContainText('已写入');
  expect(posts).toBe(0);
  expect((await drafts(page)).metadata.owner).toBe('');
});

test('an open proposal expires on switching drafts even when they have identical titles', async ({
  page,
}) => {
  await basic(page);
  await preview(page, '实验名称改为只限原草稿');
  await expect(page.locator('#experiment-name')).toHaveAttribute('data-form-preview', 'true');
  await btn(page, '新建实验').click();
  await expect(page.locator('.fa-empty')).toContainText('表单已经变化');
  await expect(confirm(page)).toHaveCount(0);
  expect((await drafts(page)).metadata.name).not.toBe('只限原草稿');
});
