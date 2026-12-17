import { expect, test, type Locator } from '@playwright/test';
import { writeFile } from 'node:fs/promises';

test('direct entry skips the canvas engine, navigation preserves work and restores dialog focus', async ({ page }) => {
  const editorModules: string[] = [];
  page.on('request', request => {
    if (/\/ChemicalEditor[-.].*\.(?:js|tsx)|\/ChemicalEditor\.tsx/.test(request.url())) editorModules.push(request.url());
  });
  await page.goto('/#workflow');
  await expect(page.getByRole('region', { name: '实验流程设计器' })).toBeVisible();
  const help = page.getByRole('button', { name: '打开使用指南' });
  await help.click();
  await expect(page.getByRole('button', { name: '关闭对话框' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(help).toBeFocused();
  const navigation = page.getByRole('navigation', { name: '主导航' });
  await navigation.getByRole('button', { name: '路线探索' }).click();
  await expect(page.getByRole('button', { name: '定义目标分子' })).toBeVisible();
  expect(editorModules).toHaveLength(0);
  await page.keyboard.press('Control+k');
  const search = page.getByRole('textbox', { name: '搜索工作区' });
  await expect(search).toBeFocused();
  await search.fill('SMILES');
  await page.keyboard.press('Enter');
  await expect(page.getByText('编辑器就绪', { exact: true })).toBeVisible({ timeout: 60000 });
  expect(editorModules.length).toBeGreaterThan(0);
  const textTab = page.getByRole('tab', { name: 'SMILES', exact: true });
  await page.getByRole('tab', { name: '画布绘制' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(textTab).toHaveAttribute('aria-selected', 'true');
  const input = page.getByLabel('SMILES / Reaction SMILES', { exact: true });
  await input.fill('c1ccccc1');
  await navigation.getByRole('button', { name: '实验编排' }).click();
  await navigation.getByRole('button', { name: '分子设计' }).click();
  await expect(input).toHaveValue('c1ccccc1');
  await input.press('Control+Enter');
  await expect(page.locator('.route-explorer-intro h2')).toContainText('苯');
});

function contrastOf(locator: Locator) {
  return locator.evaluate((element) => {
    const luminance = (color: string) => {
      const [r, g, b] = color.match(/\d+(?:\.\d+)?/g)!.slice(0, 3).map(Number).map((channel) => {
        const value = channel / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      });
      return r * 0.2126 + g * 0.7152 + b * 0.0722;
    };
    const { color, backgroundColor } = getComputedStyle(element);
    const pair = [luminance(color), luminance(backgroundColor)].sort((a, b) => b - a);
    return (pair[0] + 0.05) / (pair[1] + 0.05);
  });
}

test('inference stays reachable and the closed mobile drawer leaves the tab order', async ({ page }, testInfo) => {
  await page.goto('/#editor');
  await page.getByRole('tab', { name: 'SMILES', exact: true }).click();
  const start = page.getByRole('button', { name: '开始逆合成推理' });
  for (const viewport of [{ width: 1440, height: 900 }, { width: 768, height: 1024 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    await page.evaluate(() => scrollTo(0, 0));
    await expect(start).toBeInViewport({ ratio: 1 });
    await start.click({ trial: true });
    await page.screenshot({ path: testInfo.outputPath(`studio-${viewport.width}.png`) });
  }

  const trigger = page.getByRole('button', { name: '打开导航' });
  await trigger.click();
  await expect(page.getByRole('button', { name: '关闭导航' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('navigation', { name: '主导航' })).toHaveCount(0);
  for (let press = 0; press < 20; press++) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.activeElement?.closest('.studio-drawer, nav[aria-label="主导航"]') === null)).toBe(true);
  }
});

test('key feedback text meets 4.5:1 in both themes', async ({ page }, testInfo) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/#editor');
  await page.getByRole('tab', { name: 'SMILES', exact: true }).click();
  await page.getByLabel('SMILES / Reaction SMILES', { exact: true }).fill('invalid molecule');
  await page.getByRole('button', { name: '开始逆合成推理' }).click();
  const error = page.locator('.error-banner');
  await expect(error).toBeVisible();
  const ratios = { darkError: await contrastOf(error), lightError: 0, lightIssue: 0, darkIssue: 0 };
  await page.getByRole('button', { name: '切换为浅色玻璃态' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  ratios.lightError = await contrastOf(error);

  await page.goto('/#workflow');
  await page.getByRole('navigation', { name: '实验创建步骤' }).getByRole('button', { name: /物料核对与补料建议/ }).click();
  const issue = page.getByRole('button', { name: /实验名称尚未完成/ });
  await expect(issue).toBeVisible();
  // The experiment workspace stores its own preference and defaults to dark.
  if (await page.locator('html').getAttribute('data-theme') !== 'light')
    await page.getByRole('button', {name:'切换为浅色玻璃态'}).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme','light');
  ratios.lightIssue = await contrastOf(issue);
  await page.getByRole('button', { name: '切换为深色玻璃态' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  ratios.darkIssue = await contrastOf(issue);
  const evidence = testInfo.outputPath('contrast-ratios.json');
  await writeFile(evidence, JSON.stringify(ratios, null, 2));
  await testInfo.attach('contrast-ratios', { path: evidence, contentType: 'application/json' });
  for (const ratio of Object.values(ratios)) expect(ratio).toBeGreaterThanOrEqual(4.5);
});

test('tablet exploration settings stay beside the canvas and phone users can jump to them', async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto('/#editor');
  await expect(page.getByText('编辑器就绪', { exact: true })).toBeVisible({ timeout: 60000 });
  const strategy = page.getByRole('combobox', { name: '路线推荐策略' });
  const [canvas, settings] = await Promise.all([page.locator('.chemical-editor-host').boundingBox(), strategy.boundingBox()]);
  expect(canvas).toBeTruthy();
  expect(settings!.x).toBeGreaterThan(canvas!.x + canvas!.width);
  await expect(strategy).toBeInViewport({ ratio: 1 });
  await strategy.click({ trial: true });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => scrollTo(0, 0));
  const shortcut = page.getByRole('button', { name: '探索设置', exact: true });
  await expect(shortcut).toBeInViewport({ ratio: 1 });
  await shortcut.click();
  await expect(page.getByRole('heading', { name: '探索设置', exact: true })).toBeFocused();
  await expect(strategy).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);

  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto('/#workflow');
  const validate = page.getByRole('button', { name: '校验流程', exact: true });
  await expect(validate).toBeInViewport({ ratio: 1 });
  await validate.click({ trial: true });
});
