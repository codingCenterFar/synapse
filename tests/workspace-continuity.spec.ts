import { expect, test, type Page } from '@playwright/test';

const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true });
const step = (p: Page, name: RegExp) =>
  p.getByRole('navigation', { name: '实验创建步骤' }).getByRole('button', { name });
const nav = (p: Page, name: string) =>
  p.getByRole('navigation', { name: '主导航' }).getByRole('button', { name, exact: true });
const library = (p: Page) => p.evaluate(() => localStorage.getItem('synapse.experiment.drafts.v1'));
const quantity = (p: Page) => p.getByRole('spinbutton', { name: '进样量', exact: true });

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/#workflow');
});

test('return to the filtered material, disclosure and scroll offset without persisting a UI change', async ({
  page,
}) => {
  await button(page, '应用用户示例').click();
  const original = await library(page);
  await step(page, /物料核对/).click();
  const query = page.getByRole('searchbox', { name: '搜索物料名称或编码' });
  await query.fill('MI251000000004');
  const pending = page.getByRole('group', { name: '筛选物料' }).getByRole('button', { name: /待确认/ });
  await pending.click();
  const summary = page.locator('.exp-material-details');
  await summary.locator('summary').click();
  await page.evaluate(() => window.scrollTo(0, 135));
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(100);
  const top = await page.evaluate(() => scrollY);
  await nav(page, '科研空间').click();
  await expect(page.locator('.rs-viewport')).toBeVisible();
  await nav(page, '实验编排').click();
  await expect(step(page, /物料核对/)).toHaveAttribute('aria-current', 'step');
  await expect(query).toHaveValue('MI251000000004');
  await expect(pending).toHaveAttribute('aria-pressed', 'true');
  await expect(summary).toHaveJSProperty('open', true);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeCloseTo(top, -1);
  expect(await library(page)).toEqual(original);
  await button(page, '新建实验').click();
  await expect(step(page, /设置实验参数/)).toHaveAttribute('aria-current', 'step');
  await button(page, '应用用户示例').click();
  await step(page, /物料核对/).click();
  await expect(query).toHaveValue('');
  await expect(page.locator('.exp-material-card')).toHaveCount(3);
});

test('gallery input remains local through navigation and enters only this experiment', async ({ page }) => {
  await button(page, '预览旋蒸任务参数').click();
  const field = page.getByRole('spinbutton', { name: '旋蒸时间', exact: true });
  await field.fill('32');
  await nav(page, '分子设计').click();
  await expect(page.locator('.design-stage')).toBeVisible();
  await nav(page, '实验编排').click();
  await expect(field).toHaveValue('32');
  expect(await library(page)).toBeNull();
  await button(page, '添加「旋蒸任务」到实验').click();
  await expect(field).toHaveValue('32');
  await button(page, '新建实验').click();
  await button(page, '预览旋蒸任务参数').click();
  await expect(field).toHaveValue('');
});

test('review a space edit, change it in the inspector, reject storage failure and undo one successful write', async ({
  page,
}) => {
  await button(page, '应用用户示例').click();
  await expect(quantity(page)).toHaveValue('15');
  const initial = await library(page);
  await nav(page, '科研空间').click();
  await button(page, '聚焦设备').click();
  await page.locator('.rs-subactions button').filter({ hasText: '操作参数' }).click();
  await quantity(page).fill('17');
  await button(page, '完整编辑器').click();
  await expect(page.locator('.wf-carry')).toContainText('17');
  await expect(quantity(page)).toHaveValue('17');
  await quantity(page).fill('18');
  await expect(page.locator('.wf-carry')).toContainText('18');
  expect(await library(page)).toEqual(initial);
  await page.evaluate(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) {
      if (k === 'synapse.experiment.drafts.v1') {
        Storage.prototype.setItem = write;
        throw new DOMException('test', 'QuotaExceededError');
      }
      write.call(this, k, v);
    };
  });
  await button(page, '保存到草稿').click();
  await expect(page.locator('.wf-carry [role=alert]')).toContainText('本地存储');
  await expect(quantity(page)).toHaveValue('18');
  expect(await library(page)).toEqual(initial);
  await button(page, '保存到草稿').click();
  await expect(page.locator('.wf-carry')).toHaveCount(0);
  await expect(quantity(page)).toHaveValue('18');
  expect(await library(page)).not.toEqual(initial);
  await button(page, '撤销').click();
  await expect(quantity(page)).toHaveValue('15');
});

test('movement between real workspaces has no orphaned transition after rapid reversals or reduced motion', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await button(page, '应用用户示例').click();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await nav(page, '科研空间').click();
  await expect(page.locator('.rs-viewport')).toBeVisible();
  await expect(page.locator('html')).not.toHaveAttribute('data-travel', /.+/);
  await page.evaluate(() => {
    const menu = document.querySelector('.studio-navigation')!;
    for (const title of ['实验编排', '分子设计', '研究推演', '实验编排']) {
      [...menu.querySelectorAll('button')].find((b) => b.textContent === title)!.click();
    }
  });
  await expect(page.locator('.exp-wizard')).toBeVisible();
  await expect(page.locator('html')).not.toHaveAttribute('data-travel', /.+/);
  await expect(page).toHaveURL(/#workflow$/);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await nav(page, '分子设计').click();
  await expect(page.locator('.design-stage')).toBeVisible();
  expect(await page.locator('html').getAttribute('data-travel')).toBeNull();
  await page.goBack();
  await expect(quantity(page)).toHaveValue('15');
  expect(errors).toEqual([]);
});

test('route browsing restores an independent preview and comparison without changing the adopted route', async ({
  page,
}) => {
  await nav(page, '分子设计').click();
  await page.getByRole('tab', { name: 'SMILES', exact: true }).click();
  await page.getByLabel('SMILES / Reaction SMILES', { exact: true }).fill('CC(=O)Oc1ccccc1C(=O)O');
  await page.getByRole('button', { name: /开始逆合成推理/ }).click();
  await button(page, '采用此路线').click();
  await button(page, '加入对比：直接乙酰化路线').click();
  await button(page, '预览双分支汇聚路线').click();
  await button(page, '加入对比：双分支汇聚路线').click();
  const search = page.getByRole('textbox', { name: '搜索候选路线' });
  await search.fill('双分支');
  const graphQuery = page.getByLabel('搜索路线中的分子节点');
  await graphQuery.fill('苯');
  await graphQuery.press('Escape');
  await expect(page.locator('.route-graph-canvas .react-flow__node').first()).toBeVisible();
  const zoom = page.locator('.route-view-controls__zoom');
  const start = await zoom.textContent();
  await button(page, '放大路线图').click();
  await expect(zoom).not.toHaveText(start!);
  const adjusted = await zoom.textContent();
  await nav(page, '实验编排').click();
  await expect(page.locator('.exp-wizard')).toBeVisible();
  await nav(page, '路线探索').click();
  await expect(search).toHaveValue('双分支');
  await expect(graphQuery).toHaveValue('苯');
  await expect(zoom).toHaveText(adjusted!);
  await expect(page.locator('.route-preview-summary h3')).toContainText('双分支汇聚路线');
  await expect(button(page, '比较路线（2/2）')).toBeEnabled();
  await button(page, '定位已采用路线').click();
  await expect(page.locator('.route-preview-summary h3')).toContainText('直接乙酰化路线');
});
