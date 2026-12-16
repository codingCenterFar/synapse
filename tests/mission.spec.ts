import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const goal = '研究阿司匹林，优先原料可得性，完成实验规划';
const studio = (page: Page) => page.getByRole('dialog', { name: '自主研究工作室', exact: true });
const run = (page: Page) => page.locator('.ms-studio:visible');
const log = (page: Page) => studio(page).locator('.ms-log');
const button = (page: Page, name: string) => studio(page).getByRole('button', { name, exact: true });
const box = (page: Page) => studio(page).getByRole('textbox', { name: '研究目标或问题', exact: true });
const status = (page: Page, value: string) =>
  expect(run(page)).toHaveAttribute('data-status', value, { timeout: 30000 });
const noSave = (page: Page) =>
  expect(
    studio(page).getByRole('button', {
      name: '保留到工作台',
      exact: true,
      disabled: false,
    }),
  ).toHaveCount(0);

async function launch(page: Page) {
  await page.locator('.studio-topbar').getByRole('button', { name: '自主研究', exact: true }).click();
  await expect(studio(page)).toBeVisible();
}

async function send(page: Page, question: string, byKey = false) {
  await box(page).fill(question);
  if (byKey) await box(page).press('Enter');
  else await button(page, '发送研究指令').click();
  await expect(log(page)).toContainText(question);
}

const records = (page: Page) =>
  page.evaluate(() => {
    const batches = Object.keys(localStorage)
      .filter((key) => key.startsWith('synapse.inference.batch.v1:'))
      .map((key) => JSON.parse(localStorage.getItem(key)!));
    const drafts = JSON.parse(localStorage.getItem('synapse.experiment.drafts.v1') || '{"drafts":[]}').drafts;
    return { batches, drafts };
  });

const assertIsolated = async (page: Page) => {
  expect(await records(page)).toEqual({ batches: [], drafts: [] });
};

test('finish a demo, change the ranking, export Markdown, then retain one linked draft without replacing the canvas', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/#editor');
  await page.getByRole('tab', { name: 'SMILES', exact: true }).click();
  const input = page.getByLabel('SMILES / Reaction SMILES', { exact: true });
  await input.fill('c1ccccc1');
  await launch(page);
  await send(page, goal);
  await status(page, 'running');
  await noSave(page);
  await status(page, 'complete');
  await expect(log(page)).toContainText('双分支汇聚路线');
  await assertIsolated(page);
  await send(page, '改成最短路线', true);
  await status(page, 'running');
  await button(page, '加速执行').click();
  await status(page, 'complete');
  await expect(log(page)).toContainText('直接乙酰化路线');
  await expect(log(page)).toContainText('双分支汇聚路线');

  const downloaded = page.waitForEvent('download');
  await button(page, '下载研究报告').click();
  const report = await downloaded;
  expect(report.suggestedFilename()).toMatch(/\.md$/i);
  const path = info.outputPath('mission.md');
  await report.saveAs(path);
  const markdown = await readFile(path, 'utf8');
  expect(markdown).toMatch(/## 研究结论\s+第 1 条「直接乙酰化路线」/);
  expect(markdown).toContain('演示');
  await assertIsolated(page);

  await button(page, '保留到工作台').click();
  await expect(page).toHaveURL(/#workflow$/);
  await expect(page.locator('.wf-route-context')).toContainText('直接乙酰化路线');
  await page.getByRole('button', { name: '流程图', exact: true }).click();
  await expect(page.locator('.wf-canvas .react-flow__node')).toHaveCount(7);
  const { batches, drafts } = await records(page);
  expect(batches).toHaveLength(1);
  expect(drafts).toHaveLength(1);
  const [batch] = batches;
  expect(batch).toMatchObject({
    source: 'demo',
    adoptedRouteId: 'aspirin-direct',
    input: { name: '阿司匹林' },
  });
  expect(drafts[0].document.route).toMatchObject({
    routeId: batch.adoptedRouteId,
    provenance: { source: 'demo', batchId: batch.id, resultId: batch.result.id, adoptedAt: batch.adoptedAt },
  });
  await page
    .getByRole('navigation', { name: '主导航' })
    .getByRole('button', { name: '分子设计', exact: true })
    .click();
  await expect(input).toHaveValue('c1ccccc1');
  await page.goto('/#workflow');
  await page.reload();
  await expect(page.locator('.wf-route-context')).toContainText('直接乙酰化路线');
  const reopened = await records(page);
  expect(reopened.batches).toEqual(batches);
  expect(reopened.drafts).toHaveLength(1);
  expect(reopened.drafts[0].document).toMatchObject({
    id: drafts[0].document.id,
    route: drafts[0].document.route,
  });
  expect(errors).toEqual([]);
});

test('pause a running search, ask for progress, resume and stop without publishing late replies', async ({
  page,
}) => {
  await page.goto('/#editor');
  await launch(page);
  await send(page, goal);
  await expect(run(page)).toHaveAttribute('data-stage', 'search');
  await button(page, '暂停任务').click();
  await status(page, 'paused');
  await send(page, '现在到哪一步了？', true);
  await expect(log(page)).toContainText(/已暂停.*候选检索/);
  // A full demo request takes 1200 ms. An abandoned timer must not advance this stage.
  await page.waitForTimeout(1450);
  await status(page, 'paused');
  await expect(run(page)).toHaveAttribute('data-stage', 'search');
  await noSave(page);
  await button(page, '继续任务').click();
  await status(page, 'running');
  await button(page, '停止任务').click();
  await status(page, 'stopped');
  await page.waitForTimeout(1450);
  await status(page, 'stopped');
  await noSave(page);
  await button(page, '收起研究').click();
  await expect(studio(page)).toHaveCount(0);
  await assertIsolated(page);
});

test('an impossible precursor constraint blocks the handoff until removed, then retains only a route', async ({
  page,
}) => {
  await page.goto('/#editor');
  await launch(page);
  await send(page, '研究阿司匹林，全程排除乙酸酐，只比较路线');
  await button(page, '加速执行').click();
  await status(page, 'blocked');
  await noSave(page);
  await assertIsolated(page);
  await send(page, '取消限制');
  await status(page, 'complete');
  await expect(log(page)).toContainText('直接乙酰化路线');
  await button(page, '保留到工作台').click();
  await expect(page).toHaveURL(/#routes$/);
  const { batches, drafts } = await records(page);
  expect(drafts).toEqual([]);
  expect(batches).toHaveLength(1);
  expect(batches[0]).toMatchObject({ source: 'demo', adoptedRouteId: 'aspirin-direct' });
});

test('an ordinary chat goal opens the studio, and a new target supersedes the in-flight search', async ({
  page,
}) => {
  await page.goto('/#editor');
  await page.getByRole('button', { name: '打开研究助理', exact: true }).click();
  const chat = page.getByRole('textbox', { name: '向研究助理提问', exact: true });
  await chat.fill(goal);
  await chat.press('Enter');
  await expect(studio(page)).toBeVisible();
  await expect(run(page)).toHaveAttribute('data-stage', 'search');
  await send(page, '目标换成布洛芬，改成最短路线');
  await button(page, '加速执行').click();
  await status(page, 'complete');
  await expect(log(page)).toContainText('侧链羰基化路线');
  await assertIsolated(page);
  await button(page, '保留到工作台').click();
  await expect(page.locator('.wf-route-context')).toContainText('布洛芬');
  const { batches, drafts } = await records(page);
  expect(batches).toHaveLength(1);
  expect(drafts).toHaveLength(1);
  expect(batches[0]).toMatchObject({ input: { name: '布洛芬' }, adoptedRouteId: 'ibuprofen-direct' });
  expect(drafts[0].document.route.routeId).toBe('ibuprofen-direct');
});

test('390 px structure-only research stays readable and survives minimizing without creating routes', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#editor');
  await launch(page);
  const request = '研究对乙酰氨基酚，只看三维结构，高亮氮原子';
  await expect(box(page)).toBeInViewport();
  await send(page, request);
  await status(page, 'complete');
  await expect(button(page, '下载研究报告')).toBeVisible();
  await noSave(page);
  await expect
    .poll(() =>
      run(page).evaluate(
        (el) => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth + 1,
      ),
    )
    .toBe(true);
  await button(page, '收起研究').click();
  await expect(studio(page)).toHaveCount(0);
  await launch(page);
  await status(page, 'complete');
  await expect(log(page)).toContainText(request);
  await assertIsolated(page);
});
