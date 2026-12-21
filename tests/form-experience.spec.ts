import { expect, test, type Page } from '@playwright/test';

const btn = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const step = (page: Page, name: RegExp) =>
  page.getByRole('navigation', { name: '实验创建步骤' }).getByRole('button', { name });
const drafts = (p: Page) =>
  p.evaluate(() => JSON.parse(localStorage.getItem('synapse.experiment.drafts.v1') ?? 'null'));
test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1366, height: 768 });
});
test('untitled metadata, counters, keyboard navigation and draft filtering survive a round trip', async ({
  page,
}) => {
  await page.goto('/#workflow');
  await step(page, /实验基本信息/).click();
  const name = page.getByLabel('实验名称', { exact: true });
  await expect(name).toHaveValue('');
  expect(await drafts(page)).toBeNull();
  await expect(btn(page, '下一步：设置参数')).toBeInViewport({ ratio: 1 });
  await btn(page, '下一步：设置参数').click();
  await expect(name).toBeFocused();
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#experiment-name-error')).toContainText('实验名称');
  await name.fill(' 项目复核 A ');
  await page.getByLabel('负责人', { exact: true }).fill('测试人员');
  await page.getByLabel('所属项目', { exact: true }).fill('LAB-072');
  const purpose = page.getByLabel('实验目的', { exact: true });
  await purpose.fill('核对样品');
  await expect(page.locator('.exp-basic-form')).toContainText('4 / 2000');
  await purpose.press('Control+s');
  await expect(name).toHaveValue('项目复核 A');
  await expect(page.locator('.exp-save-state')).toContainText('已保存');
  await purpose.press('Control+Enter');
  await expect(page.locator('.wf-designer').first()).toBeVisible();
  await btn(page, '应用用户示例').click();
  await step(page, /实验基本信息/).click();
  await btn(page, '定位操作 3 干燥实验').click();
  await expect(page.locator('.wf-selected-hero')).toContainText('干燥实验');
  await btn(page, '新建实验').click();
  await btn(page, '打开草稿').click();
  const query = page.getByRole('searchbox', { name: '搜索实验草稿' });
  await query.fill('lab-072');
  await expect(page.locator('.exp-draft-option')).toHaveCount(1);
  await btn(page, '恢复 项目复核 A').click();
  await step(page, /实验基本信息/).click();
  await expect(purpose).toHaveValue('核对样品');
});

test('quota failures are shown without advancing past the form or losing the edit', async ({ page }) => {
  await page.goto('/#workflow');
  await step(page, /实验基本信息/).click();
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'synapse.experiment.drafts.v1') throw new DOMException('test', 'QuotaExceededError');
      return original.call(this, key, value);
    };
  });
  const name = page.getByLabel('实验名称', { exact: true });
  await name.fill('需要导出的本地记录');
  await btn(page, '下一步：设置参数').click();
  await expect(name).toHaveValue('需要导出的本地记录');
  await expect(page.locator('.exp-storage-error')).toContainText('本地存储');
  await expect(page.locator('.exp-save-state')).toContainText('未保存');
  await expect(btn(page, '导出副本')).toBeVisible();
});

test('long equipment forms locate visible nested fields without adding an operation', async ({ page }) => {
  await page.goto('/#workflow');
  await btn(page, '预览旋蒸任务参数').click();
  const search = page.getByRole('searchbox', { name: '查找参数' });
  await search.fill('温度');
  await expect(page.locator('.wf-find-results')).toContainText('油浴温度');
  await search.press('Enter');
  const field = page.getByRole('spinbutton', { name: '油浴温度', exact: true });
  await expect(field).toBeFocused();
  await expect(field).toHaveAccessibleDescription(/°C|℃/);
  await expect(field).toBeInViewport();
  expect(await drafts(page)).toBeNull();
  await search.fill('无效查询样本');
  await expect(page.locator('.wf-find-box')).toContainText('无匹配');
  await search.press('Escape');
  await expect(search).toHaveValue('');
  await expect(field).toBeVisible();
});

test('mobile manual material checks can search, correct units and reach validation issues', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#workflow');
  await btn(page, '应用用户示例').click();
  await btn(page, '下一步：物料核对').click();
  const input = page.getByRole('searchbox', { name: '搜索物料名称或编码' });
  await expect(input).toBeInViewport();
  await input.fill('mi251000000004');
  await expect(page.locator('.exp-material-card')).toHaveCount(1);
  const amount = page.getByRole('spinbutton', { name: /可用量：/ });
  await amount.fill('2');
  await expect(page.locator('.exp-progress')).toContainText('1 / 3');
  await expect(page.locator('.exp-material-result')).toContainText('补齐 3 g');
  const unit = page.getByRole('textbox', { name: /可用量单位：/ });
  await unit.fill('mg');
  await expect(unit).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('.exp-progress')).toContainText('0 / 3');
  await unit.fill('g');
  await input.fill('找不到');
  await expect(page.locator('.exp-empty-materials')).toContainText('未找到');
  await btn(page, '清空物料搜索').click();
  await expect(input).toBeFocused();
  await expect(page.locator('.exp-material-card')).toHaveCount(3);
  await page.locator('.exp-issue-jump').click();
  await expect(page.locator('.exp-issue').first()).toBeFocused();
  await page.locator('.exp-issue').first().click();
  await expect(page.locator('#experiment-name')).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
test('SMILES validation, selection, counts and target preview stay local during editing', async ({
  page,
}) => {
  await page.goto('/#editor');
  await page.getByRole('tab', { name: 'SMILES', exact: true }).click();
  const field = page.getByLabel('SMILES / Reaction SMILES', { exact: true });
  await field.fill('invalid molecule');
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await field.fill('CCO');
  await expect(field).toHaveAttribute('aria-invalid', 'false');
  await btn(page, '全选 SMILES').click();
  expect(await field.evaluate((el: HTMLTextAreaElement) => el.selectionEnd - el.selectionStart)).toBe(3);
  const count = page.getByRole('combobox', { name: '更多候选路线数量' });
  await btn(page, '增加候选路线数量').click();
  await expect(count).toContainText('5 条');
  await btn(page, '减少候选路线数量').click();
  await expect(count).toContainText('3 条');
  await btn(page, '科研空间').click();
  await btn(page, '新目标').click();
  await expect(page.locator('.rs-target-form')).toContainText('3 个原子');
  await page.getByLabel('空间目标 SMILES').fill('bad molecule');
  await expect(page.getByLabel('空间目标 SMILES')).toHaveAttribute('aria-invalid', 'true');
  await page.keyboard.press('Escape');
  await btn(page, '分子设计').click();
  await expect(field).toHaveValue('CCO');
  expect(await drafts(page)).toBeNull();
});
