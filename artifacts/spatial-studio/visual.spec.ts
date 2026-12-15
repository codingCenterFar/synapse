import { test, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';

const dir = 'artifacts/spatial-studio/';
test('HD desktop, mobile, source return and keyboard motion settings', async ({ page, browser }) => {
  const errors: string[] = [];
  const report: Record<string, unknown> = { browser: browser.version() };
  page.on('pageerror', (e) => errors.push(e.message));
  const btn = (name: string) => page.getByRole('button', { name, exact: true });
  const capture = async (name: string, ms = 800) => {
    await page.waitForTimeout(ms);
    await page.screenshot({ path: dir + name + '.png' });
  };
  await page.goto('/#editor');
  await expect(page.getByText('编辑器就绪', { exact: true })).toBeVisible();
  await expect(page.locator('.spatial-elements')).toHaveText('C9H8O4');
  await capture('workbench-2x');
  report.bitmap = await page
    .locator('.spatial-orbit canvas')
    .evaluate((e: HTMLCanvasElement) => [e.width, e.height, e.clientWidth, e.clientHeight]);
  await btn('展开三维观察器').click();
  await expect(page.locator('.spatial-detail h3')).toHaveText('阿司匹林');
  const picker = page.getByRole('combobox', { name: '按编号选择原子' });
  await picker.selectOption('2');
  await picker.selectOption('11');
  await capture('inspection-2x');
  await page.keyboard.press('Escape');
  await btn('开始逆合成推理').click();
  await expect(page.locator('.inference-stage')).toBeVisible();
  await capture('waiting-2x', 330);
  await btn('预览双分支汇聚路线').click();
  await expect(page.locator('.route-3d-thumbnail')).toHaveCount(6);
  await btn('采用此路线').click();
  await btn('为该路线新建实验').click();
  await expect(page.locator('.wf-route-context')).toContainText('阿司匹林');
  await btn('分子设计').click();
  await page.getByRole('tab', { name: 'SMILES', exact: true }).click();
  await btn('对乙酰氨基酚').click();
  await expect(page.locator('.spatial-elements')).toBeVisible();
  await btn('开始逆合成推理').click();
  await expect(page.locator('.route-explorer-intro h2')).toContainText('对乙酰氨基酚');
  await btn('实验编排').click();
  await expect(page.locator('.wf-route-context')).toContainText('阿司匹林');
  await btn('返回合成路线').click();
  await expect(page.locator('.route-preview-summary h3')).toHaveText('双分支汇聚路线');
  await expect(page.locator('.route-explorer-intro h2')).toContainText('阿司匹林');
  await expect(page.locator('.route-3d-thumbnail')).toHaveCount(6);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForTimeout(450);
  report.fromDraft = await page.locator('.route-preview-summary h3').innerText();
  report.zoom = await page.evaluate(async () => {
    const el = document.querySelector<HTMLElement>('.route-graph-canvas .react-flow__viewport')!;
    const transforms = new Set([el.style.transform]);
    document.querySelector<HTMLButtonElement>('[aria-label="放大路线图"]')!.click();
    const start = performance.now();
    while (performance.now() - start < 320) {
      await new Promise(requestAnimationFrame);
      transforms.add(el.style.transform);
    }
    return [...transforms];
  });
  expect(report.zoom).toHaveLength(2);
  await btn('展示完整路线图').click();
  await btn('逐步聚焦').click();
  await capture('step-2x');
  await page.close();
  const phone = await browser.newPage({
    isMobile: true,
    hasTouch: true,
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
  });
  phone.on('pageerror', (e) => errors.push(e.message));
  await phone.goto('http://127.0.0.1:4194/#editor');
  await expect(phone.getByText('编辑器就绪', { exact: true })).toBeVisible();
  await expect(phone.locator('.spatial-elements')).toHaveText('C9H8O4');
  await phone.waitForTimeout(1100);
  const size = await phone.evaluate(() => [innerWidth, document.documentElement.scrollWidth, scrollY]);
  expect(size).toEqual([390, 390, 0]);
  report.phone = size;
  await phone.screenshot({ path: dir + 'phone-3x.png' });
  for (let i = 0; i < 3; i++) {
    const btn = phone.getByRole('button', { name: '打开导航' });
    await btn.tap();
    await expect(phone.getByRole('button', { name: '关闭导航' })).toBeFocused();
    await phone.keyboard.press('Escape');
    await expect(btn).toBeFocused();
  }
  await phone.getByRole('button', { name: '展开三维观察器' }).tap();
  await expect(phone.locator('.spatial-detail h3')).toHaveText('阿司匹林');
  await expect(phone.locator('.spatial-modal')).toBeVisible();
  await phone.close();
  report.errors = errors;
  await writeFile(dir + 'inspection.json', JSON.stringify(report, null, 2));
  expect(errors).toEqual([]);
});
