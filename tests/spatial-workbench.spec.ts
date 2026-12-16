import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const screenshot = async (page: Page, path: string) => {
  await page.waitForTimeout(420);
  await page.screenshot({ path, animations: 'disabled' });
};

test('linked conformer, precise measurement, native UHD export and preserved editor', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#editor');
  await expect(page.getByText('编辑器就绪', { exact: true })).toBeVisible();
  const canvas = page.locator('.spatial-orbit canvas');
  await expect(canvas).toBeVisible();
  await expect(page.locator('.spatial-elements')).toHaveText('C9H8O4');
  await expect
    .poll(() => canvas.evaluate((el: HTMLCanvasElement) => el.width / el.clientWidth))
    .toBeGreaterThanOrEqual(1.99);
  await screenshot(page, info.outputPath('design-dark.png'));
  await button(page, '切换为浅色玻璃态').click();
  await screenshot(page, info.outputPath('design-light.png'));
  await button(page, '切换为深色玻璃态').click();
  const selector = page.getByRole('combobox', { name: '按编号选择原子' });
  await selector.selectOption('1');
  await selector.selectOption('2');
  const status = page.locator('.spatial-caption strong');
  await expect(status).toContainText('Å');
  const distance = await status.innerText();
  await canvas.focus();
  await page.keyboard.press('ArrowRight');
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + 100, box.y + 100);
  await page.mouse.down();
  await page.mouse.move(box.x + 150, box.y + 130, { steps: 10 });
  await page.mouse.up();
  await expect(status).toHaveText(distance);
  await button(page, '重置三维视角').click();
  await button(page, '展开三维观察器').click();
  await expect(page.locator('.spatial-detail circle[data-picked="0"]')).toHaveCount(1);
  await expect(page.locator('.spatial-detail circle[data-picked="1"]')).toHaveCount(1);
  await expect(page.locator('.spatial-detail output')).toHaveText(distance);
  await screenshot(page, info.outputPath('measure.png'));
  await button(page, '清除测距').click();
  await page.locator('.spatial-detail circle[data-atom="3"]').click({ force: true });
  await selector.selectOption('4');
  await expect(page.locator('.spatial-detail output')).toContainText('Å');
  const downloaded = page.waitForEvent('download');
  await button(page, '导出 4K 透明 PNG').click();
  const image = await downloaded;
  const path = info.outputPath('aspirin-4k.png');
  await image.saveAs(path);
  const bytes = await readFile(path);
  expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([3840, 2160]);
  expect(bytes.length).toBeGreaterThan(120000);
  const pixels = await page.evaluate(async (data) => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + data;
    await image.decode();
    const thumb = document.createElement('canvas');
    thumb.width = 384;
    thumb.height = 216;
    const ctx = thumb.getContext('2d')!;
    ctx.drawImage(image, 0, 0, 384, 216);
    const rgba = ctx.getImageData(0, 0, 384, 216).data;
    let opaque = 0,
      oxygen = 0;
    for (let i = 0; i < rgba.length; i += 4)
      if (rgba[i + 3] > 200) {
        opaque++;
        if (rgba[i] > rgba[i + 1] * 1.6) oxygen++;
      }
    thumb.width = 3840;
    thumb.height = 2160;
    ctx.drawImage(image, 0, 0);
    const native = ctx.getImageData(0, 0, 3840, 2160).data;
    let partial = 0;
    for (let i = 3; i < native.length; i += 4) if (native[i] > 0 && native[i] < 255) partial++;
    return { opaque, oxygen, corner: rgba[3], partial };
  }, bytes.toString('base64'));
  expect(pixels.corner).toBe(0);
  expect(pixels.opaque).toBeGreaterThan(2500);
  expect(pixels.oxygen).toBeGreaterThan(300);
  expect(pixels.partial).toBeGreaterThan(4000);
  await button(page, '填充示意').click();
  await screenshot(page, info.outputPath('filled.png'));
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(button(page, '填充示意')).toHaveAttribute('aria-pressed', 'true');
  await button(page, '三维联动预览').click();
  await expect(canvas).toHaveCount(0);
  await page.getByRole('tab', { name: 'SMILES', exact: true }).click();
  const input = page.getByLabel('SMILES / Reaction SMILES', { exact: true });
  const before = await input.inputValue();
  await button(page, '三维联动预览').click();
  await expect(canvas).toBeVisible();
  await expect(input).toHaveValue(before);
  expect(errors).toEqual([]);
});

test('explicit stereo choice, fast edits, mixture and 3D fallback', async ({ page }) => {
  await page.goto('/#editor');
  await page.getByRole('tab', { name: 'SMILES', exact: true }).click();
  const input = page.getByLabel('SMILES / Reaction SMILES', { exact: true });
  await button(page, '布洛芬').click();
  const smiles = await input.inputValue();
  await expect(page.getByText('立体构型未完全指定')).toBeVisible();
  await expect(page.locator('.spatial-orbit canvas')).toHaveCount(0);
  await button(page, '查看一种可能构象').click();
  await expect(page.locator('.spatial-elements')).toHaveText('H18C13O2');
  await expect(input).toHaveValue(smiles);
  await input.fill('CCO.CCO');
  await expect(page.locator('.spatial-fallback')).toContainText('多个片段');
  await input.fill('CC(C)Cc1ccc(C(C)C(=O)O)cc1');
  await input.fill('CC(=O)Nc1ccc(O)cc1');
  await input.fill('c1ccccc1');
  await expect(page.locator('.spatial-elements')).toHaveText('C6H6');
  await button(page, '显示氢原子').click();
  await expect(page.locator('.spatial-bar option')).toHaveCount(7);
  await input.fill('CCO>>CCO.C');
  await expect(page.locator('.spatial-fallback')).toContainText('多个产物');
  await input.fill('invalid');
  await expect(page.locator('.spatial-orbit canvas')).toHaveCount(0);
});

test('WebGL failure leaves the 2D editor and inference available', async ({ page }) => {
  await page.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...args: unknown[]) {
      if (type === 'webgl2') return null;
      return Reflect.apply(get, this, [type, ...args]);
    } as typeof get;
  });
  await page.goto('/#editor');
  await expect(page.locator('.spatial-fallback')).toContainText('WebGL');
  await expect(button(page, '开始逆合成推理')).toBeEnabled();
  await button(page, '开始逆合成推理').click();
  await expect(page.locator('.route-candidate-card')).toHaveCount(3);
});

test('3D route graph, role changes, adoption and the platform map retain data', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#editor');
  await page.getByRole('tab', { name: 'SMILES', exact: true }).click();
  await button(page, '开始逆合成推理').click();
  await button(page, '预览双分支汇聚路线').click();
  await expect(page.locator('.route-3d-thumbnail')).toHaveCount(6);
  await page.evaluate(() => scrollTo(0, 0));
  await screenshot(page, info.outputPath('branches.png'));
  await button(page, '逐步聚焦').click();
  await expect(page.locator('.step-participant')).toHaveCount(3);
  await button(page, '下一个转化').click();
  await expect(page.locator('.step-participant')).toHaveCount(2);
  await button(page, '看全图').click();
  await page.locator('.route-graph-canvas [data-id="salicylic"]').click();
  await button(page, '查看三维结构：水杨酸').click();
  await expect(page.locator('.spatial-detail h3')).toHaveText('水杨酸');
  await page.keyboard.press('Escape');
  await button(page, '加入对比：直接乙酰化路线').click();
  await button(page, '加入对比：双分支汇聚路线').click();
  await expect(page.locator('.alignment-status')).toHaveText('已对齐 3 个共有分子');
  const anchoredPosition = async () => {
    await expect(page.locator('.route-graph-panel')).toHaveAttribute('data-layout-ready', 'true');
    await page.waitForTimeout(420);
    return page.locator('.route-graph-canvas [data-id="target"]').evaluate((el) => {
      const box = el.getBoundingClientRect(),
        canvas = el.closest('.route-graph-canvas')!.getBoundingClientRect();
      return [box.x - canvas.x, box.y - canvas.y];
    });
  };
  const anchor = await anchoredPosition();
  await button(page, '预览直接乙酰化路线').click();
  expect(await anchoredPosition()).toEqual(anchor);
  await button(page, '预览双分支汇聚路线').click();
  expect(await anchoredPosition()).toEqual(anchor);
  await button(page, '比较路线（2/2）').click();
  await expect(page.locator('.role-change')).toHaveCount(2);
  await expect(page.locator('.structure-delta')).toContainText('共有 3 种结构');
  await page.keyboard.press('Escape');
  const top = () => page.locator('.route-graph-canvas').evaluate((el) => el.getBoundingClientRect().top + scrollY);
  const before = await top();
  await button(page, '采用此路线').click();
  await expect(button(page, '为该路线新建实验')).toBeVisible();
  expect(Math.abs((await top()) - before)).toBeLessThan(2);
  await button(page, '为该路线新建实验').click();
  await expect(page.locator('.mapping-count')).toContainText('0 / 3');
  await button(page, '查看三维结构：阿司匹林').click();
  await expect(page.locator('.spatial-detail h3')).toHaveText('阿司匹林');
  await page.keyboard.press('Escape');
  await button(page, '应用用户示例').click();
  await button(page, '流程图').click();
  await button(page, '平台空间').click();
  await expect(page.locator('.lab-island')).toHaveCount(2);
  await expect(page.locator('.apparatus')).toHaveCount(3);
  await page.getByRole('dialog').getByRole('button', { name: '干燥实验', exact: true }).click();
  await button(page, '拆分层级').click();
  await screenshot(page, info.outputPath('platforms.png'));
  await button(page, '编辑所选操作').click();
  await expect(page.locator('.wf-selected-hero h3')).toHaveText('干燥实验');
  await expect(page.locator('.wf-canvas .react-flow__edge')).toHaveCount(0);
  await button(page, '返回合成路线').click();
  await expect(page.locator('.route-preview-summary h3')).toHaveText('双分支汇聚路线');
  await expect(button(page, '比较路线（2/2）')).toBeVisible();
});

test('mobile natural landing and compact layouts', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#editor');
  await expect(page.getByText('编辑器就绪', { exact: true })).toBeVisible();
  await expect(page.locator('.spatial-orbit canvas')).toBeVisible();
  await page.waitForTimeout(700);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await screenshot(page, info.outputPath('mobile.png'));
  for (const width of [320, 360, 390, 560, 721, 768, 900, 1130, 1140, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(button(page, '开始逆合成推理')).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
});
