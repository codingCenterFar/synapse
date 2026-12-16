import { test, expect } from '@playwright/test';
const sample = 'CCOC(=O)c1ccc(OC)c(OC)c1';
test('editor to actual ONNX prediction, route revision, committed graph and 3D review', async ({ page }) => {
  const errors: string[] = [];
  const calls: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => {
    if (r.method() === 'POST') calls.push(r.url());
  });
  const dialog = page.getByRole('dialog', { name: '自主研究工作室' });
  const button = (name: string) => dialog.getByRole('button', { name, exact: true });
  const shot = async (n: string) => {
    await page.waitForTimeout(540);
    await page.screenshot({ path: 'artifacts/retro/' + n + '.png' });
  };
  const ask = async (q: string) => {
    const b = dialog.getByRole('textbox', { name: '研究目标或问题' });
    await b.fill(q);
    await b.press('Enter');
  };
  await page.goto('/#editor');
  await page.getByRole('tab', { name: 'SMILES', exact: true }).click();
  await page.getByLabel('SMILES / Reaction SMILES', { exact: true }).fill(sample);
  await expect(page.getByLabel('推理来源', { exact: true })).toContainText('本机');
  await shot('entry');
  await page.getByRole('button', { name: '自主研究当前分子', exact: true }).click();
  await expect(dialog).toBeVisible();
  const result = await page.waitForResponse(
    (res) => res.url().endsWith('/__synapse/retro') && res.request().method() === 'POST',
    { timeout: 38000 },
  );
  const data = await result.json();
  console.log('inference', data?.model, data?.routes?.length, data?.error);
  expect(data.model.name).toContain('AiZynthFinder');
  expect(data.routes.length).toBe(5);
  await expect(dialog).toHaveAttribute('data-stage', 'rank');
  await button('暂停任务').click();
  await shot('candidates');
  await ask('为什么选这条？');
  await expect(dialog.locator('.ms-log')).toContainText('参考库');
  await button('继续任务').click();
  await expect(dialog).toHaveAttribute('data-stage', 'lab');
  await button('暂停任务').click();
  await expect(dialog.locator('.ms-review-steps')).toBeVisible();
  await expect(dialog.locator('.ms-orbit canvas')).toBeVisible();
  await expect(dialog.locator('.lab-view')).toHaveCount(0);
  await shot('review');
  await ask('改成最短路线');
  await expect(dialog.locator('.ms-log')).toContainText('研究计划 · R2');
  await button('加速执行').click();
  await expect(dialog).toHaveAttribute('data-status', 'complete');
  await expect(dialog.locator('.ms-result')).toContainText('1 步');
  expect(calls.filter((c) => c.endsWith('/__synapse/retro'))).toHaveLength(1);
  await shot('complete');
  const download = page.waitForEvent('download');
  await button('下载研究报告').click();
  await (await download).saveAs('artifacts/retro/report.md');
  await button('保留到工作台').click();
  await expect(page).toHaveURL(/#workflow$/);
  await expect(page.locator('.wf-route-context')).toContainText('模型路线');
  await page.reload();
  await expect(page.locator('.wf-route-context')).toContainText('模型路线');
  await page.getByRole('button', { name: '三维结构', exact: true }).click();
  await expect(page.locator('.wf-review-focus .spatial-orbit canvas')).toBeVisible();
  await shot('handoff');
  expect(errors).toEqual([]);
});
