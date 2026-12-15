import { test, expect, type Page } from '@playwright/test';

async function openRoutes(page: Page) {
  await page.goto('/');
  await page.getByRole('tab', { name: 'SMILES', exact: true }).click();
  await page.getByLabel('SMILES / Reaction SMILES', { exact: true }).fill('CC(=O)Oc1ccccc1C(=O)O');
  await page.getByRole('button', { name: '开始逆合成推理' }).click();
  await expect(page.locator('.route-candidate-card')).toHaveCount(3);
  await expect(page.locator('.route-graph-panel')).toHaveAttribute('data-layout-ready', 'true');
}
async function choose(page: Page, name: string, option: string) {
  await page.getByRole('combobox', { name, exact: true }).click();
  await page.getByRole('option', { name: option, exact: true }).click();
}
async function locate(page: Page, text: string) {
  await page.getByRole('textbox', { name: '搜索路线中的分子节点' }).fill(text);
  await page.locator('.route-node-search__results button').first().click();
  await expect(page.locator('.route-node-inspector__title')).toContainText(text);
}

test('complex route explorer: worker layout, 512-node DAG, 120 candidates and safe branch interactions', async ({ page }, testInfo) => {
  test.setTimeout(150000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openRoutes(page);
  const target = page.locator('.route-graph-canvas .react-flow__node[aria-label="目标分子：阿司匹林"]');
  await target.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.route-node-inspector__title')).toContainText('阿司匹林');
  await page.keyboard.press('Escape');
  await expect(page.locator('.route-node-inspector__title')).toHaveCount(0);
  const next = page.getByRole('button', { name: '为该路线新建实验', exact: true });
  await expect(next).toHaveCount(0);
  await page.getByRole('button', { name: '采用此路线', exact: true }).click();
  await expect(next).toBeEnabled();
  const adopted = await page.locator('.route-selection-footer strong').innerText();
  await page.locator('.route-candidate-card').nth(1).click();
  await expect(page.getByRole('button', { name: '采用此路线', exact: true })).toBeEnabled();
  await expect(page.locator('.route-selection-footer strong')).toHaveText(adopted);

  await page.getByRole('button', { name: '复杂度验证', exact: true }).click();
  await expect(page.getByRole('region', { name: '复杂度验证', exact: true })).toContainText('不代表化学推理');
  await choose(page, '压力测试节点数', '512 个节点');
  await choose(page, '压力测试候选数', '120 条候选');
  const graph = page.locator('.route-graph-panel');
  await expect(graph).toHaveAttribute('data-layout-nodes', '512');
  await expect(graph).toHaveAttribute('data-layout-ready', 'true');
  await expect(page.locator('.route-candidate-card')).toHaveCount(8);
  await expect(next).toHaveCount(0);
  await expect(page.getByRole('button', { name: '测试路线不可采用', exact: true })).toBeDisabled();
  await expect(page.locator('.route-layout-time')).toContainText('Worker');
  const layoutMs = Number(await graph.getAttribute('data-layout-ms'));
  expect(layoutMs).toBeGreaterThan(0);
  const measurement = await page.locator('.route-layout-time').getAttribute('title');
  console.log('BROWSER_ROUTE_LAYOUT', JSON.stringify({ tool: 'Chromium Web Worker / Dagre / performance.now()', requestedNodes: 512, requestedCandidates: 120, mountedCandidateCards: 8, layoutMs, measurement, excludes: 'browser painting, animation frame rate and end-to-end responsiveness' }));
  await expect(graph.locator('.molecule-view')).toHaveCount(0);

  const initialFirstCandidate = await page.locator('.route-candidate-card h3').first().innerText();
  await page.getByRole('button', { name: '下一页候选路线', exact: true }).click();
  await expect(page.getByRole('navigation', { name: '候选路线分页' })).toContainText('2 / 15');
  await expect(page.locator('.route-candidate-card h3').first()).not.toHaveText(initialFirstCandidate);
  await expect(graph).toHaveAttribute('data-layout-cached', 'true');
  await page.getByRole('textbox', { name: '搜索候选路线' }).fill('120');
  await expect(page.locator('.route-candidate-card')).toHaveCount(1);
  await expect(page.locator('.route-candidate-card h3')).toHaveText('渲染测试路线 120');
  await expect(page.getByRole('navigation', { name: '候选路线分页' })).toContainText('1 / 1');
  await page.getByRole('textbox', { name: '搜索候选路线' }).fill('does-not-exist');
  await expect(page.getByText('没有匹配的路线', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '清除筛选', exact: true }).click();
  await expect(page.locator('.route-candidate-card')).toHaveCount(8);
  await choose(page, '候选路线排序', '按原料可得性');
  await expect(page.locator('.route-candidate-card')).toHaveCount(8);

  await locate(page, '测试分子 256');
  await expect(page.locator('.route-view-controls__zoom')).toHaveText('100%');
  const visibleNodes = await graph.locator('.react-flow__node').count();
  expect(visibleNodes).toBeGreaterThan(0);
  expect(visibleNodes).toBeLessThan(512);
  const viewport = page.viewportSize()!;
  const centerOffset = () => page.evaluate(() => {
    const canvas = document.querySelector('.route-graph-canvas')?.getBoundingClientRect();
    const node = document.querySelector('.react-flow__node[data-id="stress-n256"]')?.getBoundingClientRect();
    if (!canvas || !node) return Infinity;
    return Math.hypot(node.x + node.width / 2 - canvas.x - canvas.width / 2, node.y + node.height / 2 - canvas.y - canvas.height / 2);
  });
  await expect.poll(centerOffset).toBeLessThan(5);
  await page.setViewportSize({ ...viewport, width: 768 });
  await expect(page.locator('.route-view-controls__zoom')).toHaveText('100%');
  await expect.poll(centerOffset).toBeLessThan(5);
  await page.setViewportSize(viewport);
  await expect.poll(centerOffset).toBeLessThan(5);
  await page.getByRole('button', { name: '上游', exact: true }).click();
  await expect(graph).toHaveAttribute('data-layout-ready', 'true');
  await expect.poll(async () => Number(await graph.getAttribute('data-layout-nodes'))).toBeLessThan(512);
  await expect(page.locator('.route-focus-banner')).toContainText('上游原料');
  await page.getByRole('button', { name: '折叠上游', exact: true }).click();
  await expect(graph).toHaveAttribute('data-layout-nodes', '1');
  await expect(graph).toHaveAttribute('data-layout-ready', 'true');
  await page.getByRole('button', { name: '展开上游', exact: true }).click();
  await expect.poll(async () => Number(await graph.getAttribute('data-layout-nodes'))).toBeGreaterThan(1);
  await page.getByRole('button', { name: '还原完整路线', exact: true }).click();
  await expect(graph).toHaveAttribute('data-layout-nodes', '512');
  await expect(graph).toHaveAttribute('data-layout-ready', 'true');
  await page.getByRole('button', { name: '下游', exact: true }).click();
  await expect(page.locator('.route-focus-banner')).toContainText('下游产物');
  await expect.poll(async () => Number(await graph.getAttribute('data-layout-nodes'))).toBeLessThan(512);
  await page.getByRole('button', { name: '还原完整路线', exact: true }).click();
  await expect(graph).toHaveAttribute('data-layout-nodes', '512');

  await page.getByRole('button', { name: '切换为纵向布局', exact: true }).click();
  await expect(graph).toHaveAttribute('data-layout-ready', 'true');
  await locate(page, '测试分子 256');
  await expect.poll(async () => graph.locator('.react-flow__edge-path').count()).toBeGreaterThan(0);
  await expect(page.getByRole('button', { name: '切换为横向布局', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '切换为横向布局', exact: true }).click();
  await page.getByRole('button', { name: '结构', exact: true }).click();
  await expect(graph).toHaveAttribute('data-layout-ready', 'true');
  await locate(page, '测试分子 256');
  await expect.poll(async () => graph.locator('.molecule-view').count()).toBeGreaterThan(0);
  expect(await graph.locator('.molecule-view').count()).toBeLessThan(512);
  await page.getByRole('button', { name: '概览', exact: true }).click();
  await expect(graph).toHaveAttribute('data-layout-ready', 'true');
  await page.getByRole('button', { name: '取消分子选择', exact: true }).click();
  await page.getByRole('button', { name: '隐藏导航小地图', exact: true }).click();
  await expect(graph.locator('.react-flow__minimap')).toHaveCount(0);
  await page.getByRole('button', { name: '显示导航小地图', exact: true }).click();
  await expect(graph.locator('.react-flow__minimap')).toHaveCount(1);
  await page.getByRole('button', { name: '展开路线图', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '展开的合成路线图' })).toBeVisible();
  await page.getByRole('button', { name: '放大路线图', exact: true }).click();
  await page.getByRole('button', { name: '展示完整路线图', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: '展开的合成路线图' })).toHaveCount(0);
  await page.getByRole('button', { name: '展示完整路线图', exact: true }).click();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: testInfo.outputPath('v2-routes-complex.png'), fullPage: true });
  await page.getByRole('button', { name: '退出复杂度验证', exact: true }).click();
  await expect(page.locator('.route-candidate-card')).toHaveCount(3);
  await expect(page.locator('.route-selection-footer strong')).toHaveText(adopted);
  await expect(next).toBeEnabled();
  expect(errors).toEqual([]);
});

test('complex route explorer stays within a narrow viewport', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openRoutes(page);
  await page.getByRole('button', { name: '复杂度验证', exact: true }).click();
  await choose(page, '压力测试节点数', '32 个节点');
  await choose(page, '压力测试候选数', '12 条候选');
  await expect(page.locator('.route-graph-panel')).toHaveAttribute('data-layout-ready', 'true');
  await expect(page.locator('.route-candidate-card')).toHaveCount(8);
  const width = await page.evaluate(() => ({ viewport: innerWidth, content: document.documentElement.scrollWidth }));
  expect(width.content).toBeLessThanOrEqual(width.viewport);
  await page.screenshot({ path: testInfo.outputPath('v2-routes-mobile.png'), fullPage: true });
});
