import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
const btn = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const metric = (page: Page, i: number) => page.locator('.sim-totals strong').nth(i);
const entries = (page: Page) =>
  page.evaluate(() =>
    Object.keys(localStorage)
      .filter((k) => k.startsWith('synapse.inference.batch.v1:'))
      .map((k) => JSON.parse(localStorage[k])),
  );
const draft = (page: Page) => page.evaluate(() => localStorage.getItem('synapse.experiment.drafts.v1'));

test('portfolio decisions, interruption, recovery, snapshots and readable export', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1440, height: 950 });
  await page.goto('/#strategy');
  await expect(metric(page, 2)).toHaveText('81 种');
  await expect(page.locator('.sim-satellite')).toHaveCount(4);
  await expect(page.locator('.sim-hub strong')).toHaveText('乙酸酐');
  await expect(page.locator('.sim-map .route-3d-thumbnail').first()).toBeVisible();
  await page.waitForTimeout(3300);
  await page.screenshot({ path: info.outputPath('atlas.png') });
  await btn(page, '不能外购').click();
  await expect(metric(page, 2)).toHaveText('6 种');
  await expect(metric(page, 1)).toHaveText('7 / 12');
  await expect(page.locator('.sim-plan-rows button')).toHaveCount(4);
  await page.waitForTimeout(490);
  await page.screenshot({ path: info.outputPath('buy.png') });
  await btn(page, '全程排除').click();
  await expect(metric(page, 2)).toHaveText('0 种');
  await expect(metric(page, 1)).toHaveText('5 / 12');
  await expect(page.locator('.sim-satellite.blocked')).toHaveCount(2);
  await page.waitForTimeout(500);
  await page.screenshot({ path: info.outputPath('excluded.png') });
  await btn(page, '试算这组调整').click();
  await expect(metric(page, 2)).toHaveText('6 种');
  await btn(page, '撤销').click();
  await expect(metric(page, 2)).toHaveText('0 种');
  await btn(page, '保存推演').click();
  await page.getByLabel('推演名称').fill('组合压力复核');
  await page.getByLabel('评审备注').fill('检查全程排除对两个目标的影响');
  await btn(page, '保存为新记录').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.reload();
  await expect(metric(page, 2)).toHaveText('81 种');
  await page.getByRole('button', { name: /推演记录/ }).click();
  await btn(page, '打开推演').click();
  await expect(metric(page, 2)).toHaveText('0 种');
  await expect(page.locator('.sim-record-title')).toContainText('检查全程排除');
  const download = page.waitForEvent('download');
  await btn(page, '导出评审').click();
  const file = info.outputPath('review.md');
  await (await download).saveAs(file);
  const report = await readFile(file, 'utf8');
  for (const s of ['组合压力复核', '检查全程排除', '乙酸酐是中间体', '5/12', '0 种组合', 'preset:aspirin'])
    expect(report).toContain(s);
  await btn(page, '重置').click();
  await page.getByRole('button', { name: /分散依赖/ }).click();
  await expect(page.locator('.sim-objectives [aria-pressed="true"]')).toContainText('共用 0 次');
  await btn(page, '单点依赖扫描').click();
  const popup = page.getByRole('dialog');
  await expect(popup.locator('.sim-scan-summary')).toContainText('一氧化碳');
  await popup.getByRole('button', { name: '全程排除', exact: true }).click();
  await expect(popup.locator('.sim-scan-summary')).toContainText('乙酸酐');
  await popup.getByRole('button', { name: '模拟乙酸酐全程排除' }).click();
  await expect(metric(page, 0)).toHaveText('2 / 4');
  expect(await entries(page)).toHaveLength(0);
  expect(errors).toEqual([]);
});

test('explicit handoff previews the chosen candidate and never rebinds or adopts a draft', async ({ page }) => {
  await page.goto('/#strategy');
  await btn(page, '查看路线图 双分支汇聚路线').click();
  await expect(page.getByRole('dialog').locator('.route-graph-panel')).toHaveAttribute('data-layout-ready', 'true');
  expect(await entries(page)).toHaveLength(0);
  await btn(page, '存入历史并预览').click();
  await expect(page.locator('.route-preview-summary h3')).toHaveText('双分支汇聚路线');
  expect((await entries(page))[0].adoptedRouteId).toBeNull();
  await btn(page, '采用此路线').click();
  await btn(page, '为该路线新建实验').click();
  await expect(page.locator('.wf-route-context')).toContainText('双分支汇聚路线');
  const before = await draft(page);
  await btn(page, '返回合成路线').click();
  await btn(page, '推演本批次').click();
  await expect(metric(page, 0)).toHaveText('1 / 1');
  await expect(page.locator('.sim-candidate').filter({ hasText: '双分支汇聚路线' })).toContainText('关联实验 1 份');
  await btn(page, '锁定 直接乙酰化路线').click();
  await expect(page.locator('.sim-affected')).toContainText('1 份实验草稿');
  await btn(page, '不能外购').click();
  await expect(metric(page, 2)).toHaveText('0 种');
  await btn(page, '查看路线图 直接乙酰化路线').click();
  await btn(page, '打开原批次并预览').click();
  await expect(page.locator('.route-preview-summary h3')).toHaveText('直接乙酰化路线');
  await expect(page.locator('.route-selection-footer')).toContainText('已采用：双分支汇聚路线');
  expect(await entries(page)).toHaveLength(1);
  expect(await draft(page)).toEqual(before);
  await btn(page, '研究推演').click();
  await expect(metric(page, 2)).toHaveText('0 种');
  await btn(page, '选择研究目标').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: /内置演示/ }).click();
  await dialog.getByRole('button', { name: /阿司匹林/ }).click();
  await dialog.getByRole('button', { name: /对乙酰氨基酚/ }).click();
  await btn(page, '分析 2 个目标').click();
  await expect(metric(page, 2)).toHaveText('9 种');
  await page.getByLabel('每条路线最多').selectOption('1');
  await expect(metric(page, 2)).toHaveText('1 种');
  await page.reload();
  expect((await entries(page))[0].adoptedRouteId).toBe('aspirin-convergent');
  expect(await draft(page)).toEqual(before);
});

test('touch-sized research view, dark and light, keyboard and reduced motion', async ({ page }, info) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/#strategy');
  await expect(metric(page, 2)).toHaveText('81 种');
  for (const width of [1440, 1280, 1131, 1080, 1024, 960, 830, 785, 768, 721, 720, 430, 390, 360, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await page.waitForTimeout(110);
    expect.soft(await page.evaluate(() => document.documentElement.scrollWidth), 'width ' + width).toBe(width);
    const overlap = await page.evaluate(() => {
      const boxes = Array.from(document.querySelectorAll('.sim-hub,.sim-satellite,.sim-control')).map((el) =>
        el.getBoundingClientRect(),
      );
      return boxes.some((a, i) =>
        boxes
          .slice(i + 1)
          .some(
            (b) =>
              Math.min(a.right, b.right) > Math.max(a.left, b.left) + 1 &&
              Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top) + 1,
          ),
      );
    });
    expect.soft(overlap, 'overlap at ' + width).toBe(false);
  }
  await btn(page, '切换为浅色玻璃态').click();
  await btn(page, '全程排除').focus();
  await page.keyboard.press('Enter');
  await expect(metric(page, 2)).toHaveText('0 种');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('.sim-network').scrollIntoViewIfNeeded();
  await page.locator('.sim-network').screenshot({ path: info.outputPath('mobile.png') });
  await btn(page, '选择研究目标').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
