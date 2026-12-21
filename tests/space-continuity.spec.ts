import { expect, test, type Page } from '@playwright/test';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const space = (page: Page) => page.locator('.research-space');
const amount = (page: Page) => page.getByRole('spinbutton', { name: '进样量', exact: true });
const saved = (page: Page) => page.evaluate(() => localStorage.getItem('synapse.experiment.drafts.v1'));

async function openDevice(page: Page) {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/#workflow');
  await button(page, '应用用户示例').click();
  await button(page, '智能填参').waitFor();
  await button(page, '科研空间').click();
  await button(page, '聚焦设备').click();
  await expect(space(page)).toHaveAttribute('data-level', 'equipment');
}

test('explicit part, lens depth, unsaved edits and navigation survive a round trip', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openDevice(page);
  const original = await saved(page);
  const viewport = page.locator('.rs-viewport');
  await expect(button(page, '玻璃柱')).toContainText('15 mL');
  // Hit the actual equipment, not an HTML pin.
  const box = (await viewport.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.45);
  await expect(space(page)).toHaveAttribute('data-part', '玻璃柱');
  await button(page, '拉近').click();
  await expect.poll(async () => Number(await viewport.getAttribute('data-zoom'))).toBeGreaterThan(1);
  const zoom = (await viewport.getAttribute('data-zoom'))!;
  await button(page, '编辑参数 进样量').click();
  await expect(amount(page)).toBeFocused();
  await amount(page).fill('17');
  await page.keyboard.press('Escape');
  await expect(button(page, '玻璃柱')).toContainText('15 → 17 mL');
  await button(page, '操作参数').click();
  await expect(amount(page)).toHaveValue('17');
  await button(page, '完整编辑器').click();
  await expect(amount(page)).toHaveValue('17');
  expect(await saved(page)).toEqual(original);
  await page.locator('.wf-carry').getByRole('button', { name: '保存到草稿' }).click();
  await expect(page.locator('.wf-carry')).toHaveCount(0);
  await button(page, '科研空间').click();
  await expect(space(page)).toHaveAttribute('data-level', 'equipment');
  await expect(space(page)).toHaveAttribute('data-part', '玻璃柱');
  await expect(viewport).toHaveAttribute('data-zoom', zoom);
  await expect(button(page, '玻璃柱')).toContainText('17 mL');
  await button(page, '返回上一层').click();
  await expect(viewport).toHaveAttribute('data-zoom', '1.00');
  await button(page, '返回上一层').click();
  await expect(space(page)).toHaveAttribute('data-level', 'lab');
});

test('editing from the whole device does not zoom, and another draft cannot inherit the saved view', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openDevice(page);
  await button(page, '操作参数').click();
  await amount(page).fill('17');
  await button(page, '完整编辑器').click();
  await expect(amount(page)).toHaveValue('17');
  await page.locator('.wf-carry').getByRole('button', { name: '放弃修改' }).click();
  await button(page, '科研空间').click();
  await expect(space(page)).toHaveAttribute('data-level', 'equipment');
  await expect(button(page, '玻璃柱')).toContainText('15 mL');
  await expect(space(page)).not.toHaveAttribute('data-part', '玻璃柱');
  await button(page, '编辑操作').click();
  await button(page, '新建实验').click();
  await button(page, '科研空间').click();
  await expect(space(page)).toHaveAttribute('data-level', 'lab');
  await expect(button(page, '智能填参')).toHaveCount(0);
});

test('while the lens is arriving, assistant preview and nonadjacent part selection stay aligned', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await openDevice(page);
  const original = await saved(page);
  await button(page, '智能填参').click();
  await page.locator('#fa-prompt').fill('进样量改为 17 mL，进样流速改为 13 mL/min');
  await page.locator('#fa-prompt').press('Enter');
  await button(page, '定位原字段 进样量').click();
  await expect(space(page)).toHaveAttribute('data-part', '玻璃柱');
  await expect(button(page, '玻璃柱')).toContainText('15 → 17 mL');
  await button(page, '定位原字段 进样流速').click();
  await expect(space(page)).toHaveAttribute('data-part', '上部接头');
  await expect(button(page, '上部接头')).toContainText('12 → 13 ml/min');
  expect(await saved(page)).toEqual(original);
  await button(page, '确认提交到草稿').click();
  await expect(button(page, '上部接头')).toContainText('进样流速 · 13 ml/min');
  await button(page, '关闭研究助理').click();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(button(page, '编辑参数 进样流速')).toBeVisible();
  await button(page, '编辑参数 进样流速').click();
  await expect(page.getByRole('spinbutton', { name: '进样流速', exact: true })).toHaveValue('13');
  await expect(amount(page)).toHaveValue('17');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('the space drawer keeps an uncommitted value when another tab changes the draft', async ({
  page,
  context,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openDevice(page);
  await button(page, '操作参数').click();
  await amount(page).fill('17');
  const peer = await context.newPage();
  await peer.goto('/#workflow');
  await peer
    .getByRole('navigation', { name: '实验创建步骤' })
    .getByRole('button', { name: /实验基本信息/ })
    .click();
  await peer.locator('#experiment-name').fill('其他标签页');
  const current = await saved(peer);
  await peer.close();
  await button(page, '保存到草稿').click();
  await expect(page.locator('.rs-modal [role=alert]')).toContainText('另一页面');
  await expect(amount(page)).toHaveValue('17');
  expect(await saved(page)).toEqual(current);
  await button(page, '放弃修改').click();
  await expect(amount(page)).toHaveValue('15');
});
