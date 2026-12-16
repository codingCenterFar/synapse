import { expect, test, type Page } from '@playwright/test';
import { EXAMPLES } from '../src/data/examples';
import type { ExperimentRecord } from '../src/workflow/experiment';

const primaryNavigation = (page: Page) => page.getByRole('navigation', { name: '主导航' });

async function adopt(page: Page, exampleId: string) {
  await primaryNavigation(page).getByRole('button', { name: '分子设计' }).click();
  await page.getByRole('tab', { name: 'SMILES', exact: true }).click();
  await page.getByLabel('SMILES / Reaction SMILES', { exact: true }).fill(EXAMPLES.find(({ id }) => id === exampleId)!.smiles);
  await page.getByRole('button', { name: '开始逆合成推理' }).click();
  await page.getByRole('button', { name: '采用此路线', exact: true }).click();
}

async function drafts(page: Page): Promise<ExperimentRecord[]> {
  return page.evaluate(() => JSON.parse(localStorage.getItem('synapse.experiment.drafts.v1') ?? '{}').drafts);
}

test('separate route experiments, cancelled and confirmed relink, and batch identity', async ({ page }, testInfo) => {
  await page.goto('/#editor');
  await adopt(page, 'aspirin');
  await page.getByRole('button', { name: '为该路线新建实验' }).click();
  await page.getByRole('textbox', { name: '流程名称', exact: true }).fill('阿司匹林实验 A');
  await expect(page.locator('.wf-route-context')).toContainText('阿司匹林');
  await page.getByRole('button', { name: '应用用户示例' }).click();
  await page.getByRole('button', { name: '流程图', exact: true }).click();
  const drying = page.locator('.wf-canvas .wf-node').filter({ hasText: '干燥实验' });
  await drying.click();
  await page.getByRole('combobox', { name: '关联反应', exact: true }).click();
  await page.getByRole('option').filter({ hasText: /^1\./ }).click();
  const originalA = (await drafts(page)).find(({ document }) => document.name === '阿司匹林实验 A')!;
  expect(originalA.document.nodes.some((node) => node.data.reactionId)).toBe(true);
  expect(originalA.document.route?.provenance?.source).toBe('demo');

  await adopt(page, 'paracetamol');
  await page.getByRole('button', { name: '为该路线新建实验' }).click();
  await page.getByRole('textbox', { name: '流程名称', exact: true }).fill('对乙酰氨基酚实验 B');
  await expect(page.locator('.wf-route-context')).toContainText('对乙酰氨基酚');
  const originalB = (await drafts(page)).find(({ document }) => document.name === '对乙酰氨基酚实验 B')!;
  expect(originalB.document.id).not.toBe(originalA.document.id);
  expect(originalB.document.route?.provenance?.batchId).not.toBe(originalA.document.route?.provenance?.batchId);

  await primaryNavigation(page).getByRole('button', { name: '路线探索' }).click();
  await page.getByRole('button', { name: '打开已有实验' }).click();
  const a = page.getByRole('listitem').filter({ has: page.getByText('阿司匹林实验 A', { exact: true }) });
  await a.getByRole('button', { name: '关联本路线' }).click();
  const confirm = page.getByRole('dialog', { name: '确认重新关联路线' });
  await expect(confirm.getByRole('list', { name: '受影响的反应映射' })).toContainText('干燥实验');
  await page.screenshot({ path: testInfo.outputPath('affected-mappings.png') });
  await confirm.getByRole('button', { name: '取消', exact: true }).click();
  expect((await drafts(page)).find(({ document }) => document.id === originalA.document.id)).toEqual(originalA);
  await a.getByRole('button', { name: '打开实验', exact: true }).click();
  await expect(page.locator('.wf-route-context')).toContainText('阿司匹林');
  await page.reload();
  await expect(page.locator('.wf-route-context')).toContainText('阿司匹林');
  await page.getByRole('button', { name: '流程图', exact: true }).click();
  await drying.click();
  await expect(page.getByRole('combobox', { name: '关联反应', exact: true })).toContainText(/^1\./);

  await adopt(page, 'aspirin');
  await page.getByRole('button', { name: '打开已有实验' }).click();
  await a.getByRole('button', { name: '关联本路线' }).click();
  await expect(confirm.getByRole('list', { name: '受影响的反应映射' })).toHaveText(/干燥实验/);
  await confirm.getByRole('button', { name: '确认重新关联', exact: true }).click();
  await expect(page.locator('.wf-route-context')).toContainText('阿司匹林');
  const relinked = (await drafts(page)).find(({ document }) => document.id === originalA.document.id)!;
  expect(relinked.document.route?.routeId).toBe(originalA.document.route?.routeId);
  expect(relinked.document.route?.provenance?.batchId).not.toBe(originalA.document.route?.provenance?.batchId);
  expect(relinked.document.nodes.some((node) => node.data.reactionId)).toBe(false);
  expect((await drafts(page)).find(({ document }) => document.id === originalB.document.id)).toEqual(originalB);
});
