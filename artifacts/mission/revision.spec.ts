import { test, expect, type Page } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
const area = (page: Page) => page.getByRole('dialog', { name: '自主研究工作室' });
const command = (page: Page, n: string) => area(page).getByRole('button', { name: n, exact: true });
const log = (page: Page) => area(page).locator('.ms-log');
async function ask(page: Page, q: string) {
  const box = area(page).getByLabel('研究目标或问题');
  await box.fill(q);
  await box.press('Enter');
}
async function open(page: Page) {
  await page.goto('/#editor');
  await page.getByRole('button', { name: '自主研究', exact: true }).click();
}
const done = (page: Page) => expect(area(page)).toHaveAttribute('data-status', 'complete', { timeout: 30000 });
test('local semantic intent, revision, chosen route handoff, report and undo', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST') requests.push(r.url());
  });
  await open(page);
  await expect(area(page)).toContainText('Qwen3');
  await ask(page, '研究阿司匹林，希望尽可能减少中间环节，只比较路线');
  await expect(log(page)).toContainText('步数最少', { timeout: 22000 });
  await command(page, '加速执行').click();
  await done(page);
  await expect(log(page)).toContainText('直接乙酰化路线');
  await ask(page, '改用第 2 条');
  await expect(log(page)).toContainText('指定第 2 条');
  await done(page);
  await ask(page, '扩展到完整流程');
  await expect(log(page)).toContainText('研究计划 · R3');
  await done(page);
  await expect(area(page).locator('.ms-result')).toContainText('芳环羧化路线');
  await command(page, '查看研究报告').click();
  const paper = page.getByRole('dialog', { name: '研究报告 · R3' });
  await expect(paper).toContainText('芳环羧化路线');
  await expect(paper.locator('table').first()).toBeVisible();
  await page.waitForTimeout(480);
  await page.screenshot({ path: 'artifacts/mission/detail.png' });
  await paper.getByRole('button', { name: '关闭报告' }).click();
  await command(page, '撤回调整').click();
  await expect(log(page)).toContainText('已恢复 R2');
  await expect(area(page).locator('.ms-planline')).toContainText('路线比较');
  await expect(area(page).locator('.ms-result')).toContainText('芳环羧化路线');
  await ask(page, '用一句话向新同事介绍当前的研究，不能涉及实际工艺。');
  const reply = log(page).locator('.ms-tool[data-old=false] p').last();
  await expect(reply).toContainText('阿司匹林');
  await expect(reply).toContainText('演示');
  await expect(reply).toContainText('芳环羧化路线');
  await expect(reply).toContainText('尚未验证');
  await expect(reply).not.toContainText('确保');
  await ask(page, '为这段对话起一个包含“阿司匹林”的简短标题，不添加其他内容。');
  const generated = log(page).locator('.ms-model[data-old=false] p').last();
  await expect(generated).toBeVisible({ timeout: 35000 });
  await expect(generated).toContainText('阿司匹林');
  expect(await generated.innerText()).not.toMatch(/正在查阅|正在回答|正在识别/);
  expect(requests.length).toBeGreaterThanOrEqual(2);
  expect(requests.every((x) => x.endsWith('/__synapse/assistant'))).toBeTruthy();
  await writeFile(
    'artifacts/mission/semantic.json',
    JSON.stringify({ log: await log(page).innerText(), localRequests: requests.length }, null, 2),
  );
});
test('a custom structure remains local and never receives a demo route', async ({ page }) => {
  await page.goto('/#editor');
  await page.getByRole('tab', { name: 'SMILES', exact: true }).click();
  await page.getByLabel('SMILES / Reaction SMILES', { exact: true }).fill('CCO');
  await expect(page.locator('.design-target')).toContainText('自定义目标');
  await page.getByRole('button', { name: '自主研究', exact: true }).click();
  await expect(area(page).locator('.ms-caption')).toContainText('自定义分子');
  await ask(page, '研究当前分子，只看三维结构');
  await done(page);
  await expect(area(page).locator('.ms-orbit canvas')).toBeVisible();
  await ask(page, '高亮氧原子');
  await expect(command(page, '高亮 O')).toHaveAttribute('aria-pressed', 'true');
  await ask(page, '测量 1 号和 2 号原子的距离');
  await expect(area(page).locator('.ms-reading')).toContainText('Å');
  await ask(page, '扩展到完整流程');
  await expect(area(page)).toHaveAttribute('data-status','running');
  await command(page, '加速执行').click();
  await done(page);
  await expect(log(page)).toContainText('AiZynthFinder');
  await expect(command(page, '保留到工作台')).toBeVisible();
  await expect(log(page)).not.toContainText('条演示候选');
});
