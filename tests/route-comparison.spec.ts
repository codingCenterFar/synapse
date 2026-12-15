import { expect, test } from '@playwright/test';
import { EXAMPLES } from '../src/data/examples';
import { moleculeIdentity } from '../src/lib/chemistry';

const aspirin = EXAMPLES.find(({ id }) => id === 'aspirin')!;

test('confirms a product, defaults to the run strategy and compares two routes', async ({ page }, testInfo) => {
  await page.goto('/#editor');
  await page.getByRole('tab', { name: 'SMILES', exact: true }).click();
  const original = `CCO>>${aspirin.smiles}.CCO`;
  await page.getByRole('textbox', { name: 'SMILES / Reaction SMILES', exact: true }).fill(original);
  await page.getByRole('combobox', { name: '路线推荐策略' }).click();
  await page.getByRole('option', { name: '优先原料可得性', exact: true }).click();
  await expect(page.locator('.design-action-bar')).toContainText('检测到 2 个产物');
  await page.getByRole('button', { name: '开始逆合成推理' }).click();
  const picker = page.getByRole('dialog', { name: '确认逆合成目标' });
  const confirm = picker.getByRole('button', { name: '确认目标并提交' });
  await expect(confirm).toBeDisabled();
  await picker.getByRole('radio', { name: /阿司匹林/ }).check();
  await confirm.click();

  const candidates = page.getByRole('complementary', { name: '候选路线浏览' }).locator('.route-candidate-card');
  await expect(candidates).toHaveCount(3);
  await expect(page.getByRole('combobox', { name: '候选路线排序' })).toHaveText('按原料可得性');
  await expect(candidates.first()).toHaveAttribute('aria-label', '预览双分支汇聚路线');
  await expect(candidates.first()).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.route-preview-summary h3')).toHaveText('双分支汇聚路线');
  await expect(page.locator('.route-preview-metrics')).toContainText('99');

  await page.getByRole('button', { name: '加入对比：双分支汇聚路线' }).click();
  await page.getByRole('button', { name: '加入对比：直接乙酰化路线' }).click();
  await page.getByRole('button', { name: '比较路线（2/2）' }).click();
  const compare = page.getByRole('dialog', { name: '比较两条路线' });
  await expect(compare.getByRole('columnheader', { name: '双分支汇聚路线' })).toBeVisible();
  await expect(compare.getByRole('columnheader', { name: '直接乙酰化路线' })).toBeVisible();
  await expect(compare.getByRole('row', { name: /反应步数/ })).toContainText('相差 2 步');
  await expect(compare.getByRole('row', { name: /起始原料/ })).toContainText('此路线独有');
  await expect(compare.getByRole('row', { name: /^分支/ })).toContainText('汇合步骤');
  await expect(compare.getByRole('row', { name: /来源/ })).toContainText('演示数据');
  await expect(compare.getByRole('heading', { name: '评分定义与缺失信息' })).toBeVisible();
  await expect(compare).toContainText('未提供库存库位、实时数量或供应商信息');
  await page.screenshot({ path: testInfo.outputPath('route-comparison.png') });
  await compare.getByRole('button', { name: '关闭对话框' }).click();
  await expect(page.getByRole('button', { name: '采用此路线', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: '采用此路线', exact: true }).click();
  const search = page.getByRole('textbox', { name: '搜索候选路线' });
  await search.fill('直接乙酰化');
  await expect(candidates).toHaveCount(1);
  await expect(page.locator('.route-preview-summary h3')).toHaveText('直接乙酰化路线');
  await expect(page.locator('.route-selection-footer')).toContainText('当前页未显示这条已采用路线');
  await expect(page.getByRole('button', { name: '比较路线（2/2）' })).toBeEnabled();
  await page.getByRole('button', { name: '比较区移除：双分支汇聚路线' }).click();
  await expect(page.getByRole('button', { name: '比较路线（1/2）' })).toBeDisabled();
  await search.fill('没有匹配的候选');
  await expect(page.getByRole('button', { name: '采用此路线', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '导出当前路线 JSON', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '定位已采用路线', exact: true }).click();
  await expect(search).toHaveValue('');
  await expect(page.locator('.route-preview-summary h3')).toHaveText('双分支汇聚路线');
  await expect(page.getByRole('button', { name: '已采用此路线', exact: true })).toBeDisabled();

  const recorded = await page.evaluate(() => {
    const key = Object.keys(localStorage).find((item) => item.startsWith('synapse.inference.batch.v1:'))!;
    return JSON.parse(localStorage[key]);
  });
  expect(recorded.input.smiles).toBe(original);
  expect(moleculeIdentity(recorded.input.targetSmiles)).toBe(moleculeIdentity(aspirin.smiles));
  expect(recorded.options.strategy).toBe('available');
  await page.reload();
  await expect(candidates.first()).toHaveAttribute('aria-label', '预览双分支汇聚路线');
  await expect(page.locator('.route-preview-summary h3')).toHaveText('双分支汇聚路线');
});
