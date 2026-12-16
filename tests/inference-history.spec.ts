import { expect, test, type Page } from '@playwright/test';
import { EXAMPLES } from '../src/data/examples';

const aspirin = EXAMPLES.find(({ id }) => id === 'aspirin')!;
const paracetamol = EXAMPLES.find(({ id }) => id === 'paracetamol')!;

async function runFor(page: Page, smiles: string, source?: '仅演示' | '自动') {
  await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '分子设计' }).click();
  await page.getByRole('tab', { name: 'SMILES', exact: true }).click();
  await page.getByRole('textbox', { name: 'SMILES / Reaction SMILES', exact: true }).fill(smiles);
  if (source) {
    await page.getByRole('combobox', { name: '推理来源', exact: true }).click();
    await page.getByRole('option', { name: source, exact: true }).click();
  }
  await page.getByRole('button', { name: '开始逆合成推理' }).click();
}

async function openHistory(page: Page, name: string) {
  await page.getByRole('button', { name: '推理历史', exact: true }).click();
  await page.getByRole('dialog', { name: '推理历史' }).getByRole('button', { name: `打开推理结果：${name}`, exact: true }).click();
  await expect(page.getByRole('dialog', { name: '推理历史' })).toHaveCount(0);
}

test('adopted result survives cancellation, failure, and refresh while another batch runs', async ({ page }, testInfo) => {
  await page.goto('/#editor');
  await runFor(page, aspirin.smiles);
  const candidates = page.getByRole('complementary', { name: '候选路线浏览' });
  await expect(candidates.locator('.route-candidate-card')).toHaveCount(3);
  await candidates.locator('.route-candidate-card').last().click();
  const routeName = await page.getByRole('main', { name: '路线预览' }).locator('.route-preview-summary h3').innerText();
  const adopted = page.locator('.route-selection-footer strong');
  await page.getByRole('button', { name: '采用此路线', exact: true }).click();
  await expect(adopted).toHaveText(`已采用：${routeName}`);

  await runFor(page, paracetamol.smiles);
  await page.getByRole('button', { name: '取消并返回编辑' }).click();
  await openHistory(page, aspirin.name);
  await expect(adopted).toHaveText(`已采用：${routeName}`);

  await runFor(page, 'CCO', '仅演示');
  await expect(page.getByRole('alert')).toContainText('当前为演示模式');
  await openHistory(page, aspirin.name);
  await expect(adopted).toHaveText(`已采用：${routeName}`);

  await runFor(page, paracetamol.smiles, '自动');
  await expect(page.getByRole('button', { name: '取消并返回编辑' })).toBeVisible();
  await page.reload();
  await expect(adopted).toHaveText(`已采用：${routeName}`);
  await page.getByRole('button', { name: '推理历史', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '推理历史' });
  await expect(dialog.getByText('已取消', { exact: false })).toBeVisible();
  await expect(dialog.getByText('已中断', { exact: false })).toBeVisible();
  await expect(dialog.getByText('推理失败', { exact: false })).toBeVisible();
  await expect(dialog.getByText(`已采用：${routeName}`, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '关闭推理历史' }).click();

  await runFor(page, paracetamol.smiles);
  await expect(candidates.locator('.route-candidate-card')).toHaveCount(3);
  await expect(adopted).toContainText('点击「采用此路线」');
  await openHistory(page, aspirin.name);
  await expect(adopted).toHaveText(`已采用：${routeName}`);
  await openHistory(page, paracetamol.name);
  await expect(adopted).toContainText('点击「采用此路线」');

  await page.getByRole('button', { name: '推理历史', exact: true }).click();
  await expect(dialog.getByRole('button', { name: `打开推理结果：${paracetamol.name}` })).toHaveAttribute('aria-current', 'true');
  await expect(dialog.getByRole('button', { name: `打开推理结果：${aspirin.name}` })).toBeVisible();
  const query = dialog.getByRole('searchbox', { name: '搜索推理历史' });
  await query.fill(aspirin.name);
  await expect(dialog.getByRole('button', { name: `打开推理结果：${aspirin.name}` })).toBeVisible();
  await expect(dialog.getByRole('button', { name: `打开推理结果：${paracetamol.name}` })).toHaveCount(0);
  await query.clear();
  await page.screenshot({ path: testInfo.outputPath('inference-history.png') });
});
