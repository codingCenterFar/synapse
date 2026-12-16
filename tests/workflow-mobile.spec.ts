import { expect, test } from '@playwright/test';

test('390px operation list, inline amount error, field recovery and material shortage', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#workflow');
  const platformSearch = page.getByRole('textbox', { name: '搜索平台或操作' });
  await expect(platformSearch).toHaveCount(0);
  await page.getByRole('button', { name: '平台与操作', exact: true }).click();
  await expect(platformSearch).toBeVisible();
  await page.getByRole('button', { name: '收起流程库', exact: true }).click();
  await expect(platformSearch).toHaveCount(0);
  await page.getByRole('button', { name: '应用用户示例', exact: true }).click();
  await page.getByRole('button', { name: '流程图', exact: true }).click();
  await expect(page.getByRole('button', { name: '保存草稿', exact: true })).toBeVisible();

  const operations = page.getByRole('region', { name: '操作列表', exact: true });
  const drying = operations.getByRole('button', { name: '干燥实验', exact: true });
  await drying.click({ trial: true });
  await drying.click();
  await expect(page.getByRole('heading', { name: '操作配置', exact: true })).toBeFocused();
  const amount = page.getByRole('spinbutton', { name: /干燥剂用量/ });
  await amount.fill('-1');
  await expect(page.locator('.wf-field-error').filter({ hasText: /干燥剂用量/ })).toBeVisible();
  expect(await amount.evaluate((input) => {
    const rect = input.getBoundingClientRect();
    return rect.left >= 0 && rect.right <= innerWidth && rect.width > 0;
  })).toBe(true);

  const review = page.getByRole('button', { name: '下一步：物料核对', exact: true });
  await review.click();
  const problem = page.getByRole('region', { name: '流程结构与参数检查' }).getByRole('button', { name: /干燥剂用量/ });
  await problem.click();
  await expect(amount).toBeFocused();
  await amount.fill('8');
  await expect(page.locator('.wf-field-error').filter({ hasText: /干燥剂用量/ })).toHaveCount(0);

  await review.click();
  const material = page.locator('.exp-material-card').filter({ hasText: 'MI251000000004' });
  await expect(material.locator('.exp-material-demand')).toContainText('8 g');
  await material.getByRole('spinbutton', { name: /可用量/ }).fill('2');
  await expect(material.locator('.exp-material-result')).toContainText('补齐 6 g');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await material.screenshot({ path: testInfo.outputPath('mobile-material-shortage.png') });
});
