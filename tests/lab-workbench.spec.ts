import { test, expect, type Page } from '@playwright/test';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const current = (page: Page) =>
  page.evaluate(() => {
    const storage = JSON.parse(localStorage.getItem('synapse.experiment.drafts.v1') ?? 'null');
    return storage?.drafts.find((draft: any) => draft.document.id === storage.activeId)?.document;
  });
const selected = (page: Page) => page.locator('.wf-canvas .lab-pin[aria-pressed=true]');

test('普通入口和自建草稿均使用三维设备，跨组编辑、撤销与恢复', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const requests: string[] = [];
  page.on('request', (r) => {
    if (new URL(r.url()).pathname === '/__synapse/accs/local-preview') requests.push(r.url());
  });
  await page.setViewportSize({ width: 1512, height: 827 });
  await page.addInitScript(() => localStorage.setItem('synapse.theme', 'light'));
  await page.goto('/#workflow');
  await expect(button(page, '三维实验台')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('.wf-canvas .lab-scene')).toHaveAttribute('data-renderer', 'ready');
  await expect(page.locator('.gallery-index button')).toHaveCount(9);
  await expect(page.locator('.ac-source')).toHaveCount(0);
  await page.waitForTimeout(950);
  await page.screenshot({ path: info.outputPath('default.png') });
  await button(page, '后一组设备').click();
  await button(page, '预览旋蒸任务参数').click();
  await expect(selected(page)).toContainText('旋蒸任务');
  await expect(page.locator('.lab-guide .lab-readout strong')).toContainText('旋蒸任务');
  expect(await current(page)).toBeUndefined();
  await button(page, '新建实验').click();
  await expect(page.locator('.gallery-index button')).toHaveCount(9);
  expect((await current(page)).nodes).toEqual([]);
  await page.getByRole('textbox', { name: '流程名称' }).fill('我的三维实验');
  const names = ['旋蒸任务', '过滤', '液体加料', '干燥实验', '反应', '过柱', '过滤'];
  for (const [i, name] of names.entries()) {
    if (i) await button(page, '选设备').click();
    await button(page, '预览' + name + '参数').click();
    await button(page, '添加「' + name + '」到实验').click();
    await expect(page.locator('.wf-selected-hero h3')).toHaveText(name);
    await expect(selected(page)).toContainText(String(i + 1).padStart(2, '0'));
  }
  await expect(page.locator('.ac-trace button[aria-pressed=true]')).toContainText('07');
  await button(page, '合并层级').click();
  await page.locator('.ac-trace button').filter({ hasText: '02' }).click();
  await expect(selected(page)).toContainText('02');
  const doc = await current(page);
  expect(doc.name).toBe('我的三维实验');
  expect(doc.nodes.filter((n: any) => n.data.kind === 'operation')).toHaveLength(7);
  expect(doc.edges).toEqual([]);
  expect(doc.accs).toBeUndefined();
  expect(
    doc.nodes.flatMap((n: any) => Object.values(n.data.parameters)).every((v: unknown) => v === null),
  ).toBe(true);
  await page.reload();
  await expect(selected(page)).toContainText('02');
  await expect(button(page, '拆分层级')).toBeVisible();
  await button(page, '拆分层级').click();
  await page.waitForTimeout(1050);
  await page.screenshot({ path: info.outputPath('user.png') });
  await button(page, '选设备').click();
  await button(page, '返回实验').click();
  await expect(selected(page)).toContainText('02');
  await button(page, '新建实验').click();
  await expect(page.locator('.gallery-index button')).toHaveCount(9);
  await button(page, '打开草稿').click();
  await button(page, '恢复 我的三维实验').click();
  await expect(selected(page)).toContainText('02');
  await expect(page.locator('.ac-source')).toHaveCount(0);
  await button(page, '流程图').click();
  await expect(page.locator('.wf-canvas .wf-node:visible')).toHaveCount(7);
  await button(page, '三维实验台').click();
  await expect(selected(page)).toContainText('02');
  await expect(page.locator('.wf-canvas .lab-scene')).toHaveAttribute('data-renderer', 'ready');
  expect(requests).toEqual([]);
  expect(errors).toEqual([]);
});

test('390px 空白设备预览和模板三维不溢出', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#workflow');
  await expect(page.locator('.lab-gallery .lab-scene')).toHaveAttribute('data-renderer', 'ready');
  await button(page, '后一组设备').click();
  await button(page, '定位设备 9 旋蒸任务').click();
  await page.screenshot({ path: info.outputPath('mobile.png'), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await button(page, '添加「旋蒸任务」到实验').click();
  await expect(selected(page)).toContainText('旋蒸任务');
  await expect(page.locator('.wf-selected-hero h3')).toHaveText('旋蒸任务');
  await button(page, '撤销').click();
  await expect(page.locator('.lab-gallery')).toBeVisible();
  await button(page, '重做').click();
  await expect(selected(page)).toContainText('旋蒸任务');
  await button(page, '新建实验').click();
  await button(page, '载入纯化流程').click();
  await expect(page.locator('.lab-pin')).toHaveCount(3);
  await expect(button(page, '三维实验台')).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('预览参数仅在点击添加后写入，整次添加可以撤销', async ({ page }) => {
  await page.goto('/#workflow');
  await button(page, '预览过滤参数').click();
  const field = page.getByRole('spinbutton', { name: '时长', exact: true });
  await field.fill('2');
  await button(page, '预览过柱参数').click();
  await button(page, '预览过滤参数').click();
  await expect(field).toHaveValue('2');
  expect(await current(page)).toBeUndefined();
  await button(page, '添加「过滤」到实验').click();
  await expect(field).toHaveValue('2');
  const initial = await current(page);
  expect(initial.nodes.find((n: any) => n.data.kind === 'operation').data.parameters.timespan).toBe(2);
  await button(page, '选设备').click();
  await expect(field).toHaveValue('');
  await button(page, '返回实验').click();
  await button(page, '撤销').click();
  expect((await current(page)).nodes).toEqual([]);
  await button(page, '重做').click();
  await expect(field).toHaveValue('2');
  await expect(page.locator('.wf-selected-hero h3')).toHaveText('过滤');
});

test('三维连线显式确认、禁止回路、同步流程图', async ({ page }) => {
  await page.goto('/#workflow');
  await button(page, '应用用户示例').click();
  await expect(selected(page)).toContainText('01');
  await button(page, '从此连接').click();
  await button(page, '定位设备 2 过滤').click();
  await expect(button(page, '确认连线')).toBeEnabled();
  expect((await current(page)).edges).toHaveLength(0);
  await button(page, '确认连线').click();
  expect((await current(page)).edges).toHaveLength(1);
  await button(page, '从此连接').click();
  await button(page, '定位设备 1 过柱').click();
  await expect(button(page, '确认连线')).toBeDisabled();
  await expect(page.locator('.lab-links')).toContainText('循环');
  await page.keyboard.press('Escape');
  await page.locator('.lab-links button').filter({ hasText: '过滤' }).click();
  await expect(selected(page)).toContainText('02');
  await button(page, '流程图').click();
  await expect(page.locator('.wf-canvas .react-flow__edge')).toHaveCount(1);
  await button(page, '撤销').click();
  expect((await current(page)).edges).toHaveLength(0);
});

test('空平台框架支持三维点选且不计入实际操作', async ({ page }) => {
  await page.goto('/#workflow');
  await button(page, '流程模板').click();
  await page.locator('.wf-template-card').filter({ hasText: '基本实验框架' }).click();
  await button(page, '应用模板').click();
  await expect(page.locator('.lab-pin')).toHaveCount(4);
  await page.locator('.lab-pin').nth(2).click();
  await expect(page.locator('.wf-selected-hero h3')).toContainText('固液提纯');
  expect((await current(page)).nodes.filter((n: any) => n.data.kind === 'operation')).toHaveLength(0);
  await expect(page.locator('.wf-canvas-foot')).toContainText('空平台');
});
