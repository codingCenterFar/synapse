import { expect, test, type Page } from '@playwright/test';

const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true });
const pin = (p: Page, part: string) => p.locator('.lab-lens-pin[data-part="' + part + '"]');
const panel = (p: Page) => p.getByRole('group', { name: '设备就地编辑' });
const state = (p: Page) => p.evaluate(() => localStorage.getItem('synapse.experiment.drafts.v1'));
const goStep = (p: Page, title: RegExp) =>
  p.getByRole('navigation', { name: '实验创建步骤' }).getByRole('button', { name: title }).click();

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/#workflow');
  await expect(page.locator('.wf-canvas .lab-scene')).toHaveAttribute('data-renderer', 'ready');
});

test('设备点选命中实际部件，保留镜头与待填内容，确认后仅改本地草稿且可撤销', async ({ page }) => {
  await expect(button(page, '部件参数')).toHaveCount(0);
  await button(page, '应用用户示例').click();
  const saved = await state(page);
  await button(page, '部件参数').click();
  const glass = pin(page, '玻璃柱');
  const projected = page.locator('.lab-lens-pins[data-ready=true][data-settled=true]');
  await expect(projected).toBeVisible();
  await expect(glass).toContainText('15 mL');
  const id = page.locator('.wf-canvas .lab-scene canvas');
  const ray = page
    .locator('.lab-lens-mark')
    .filter({ has: pin(page, '上部接头') })
    .locator('svg g');
  await expect(ray).toBeVisible();
  await expect(ray).toHaveAttribute('transform', /^translate\(/);
  const before = await ray.boundingBox();
  await page.mouse.click(before!.x + before!.width / 2, before!.y + before!.height / 2);
  await expect(pin(page, '上部接头')).toHaveAttribute('aria-pressed', 'true');
  await expect(panel(page).getByLabel('就地调整进样流速')).toBeFocused({ timeout: 4500 });
  await button(page, '合并层级').click();
  await expect.poll(async () => (await ray.boundingBox())!.y).toBeGreaterThan(before!.y + 15);
  await id.press('ArrowRight');
  await id.press('+');
  await glass.click();
  const amount = panel(page).getByLabel('就地调整进样量');
  await amount.fill('17');
  await expect(page.getByRole('spinbutton', { name: '进样量', exact: true })).toHaveValue('15');
  const origin = await ray.boundingBox();
  await goStep(page, /实验基本信息/);
  await goStep(page, /设置实验参数/);
  await expect(amount).toHaveValue('17');
  await expect(projected).toBeVisible();
  await expect(ray).toBeVisible();
  await expect
    .poll(async () => Math.abs((await ray.boundingBox())!.x - origin!.x), { timeout: 4000 })
    .toBeLessThan(1.5);
  expect(await state(page)).toEqual(saved);
  await amount.fill('17 L');
  await amount.press('Enter');
  await expect(panel(page).getByRole('alert')).toContainText('单位');
  expect(await state(page)).toEqual(saved);
  await amount.fill('17');
  await button(page, '保存到当前草稿').click();
  await expect(glass).toContainText('17 mL');
  await expect(page.getByRole('spinbutton', { name: '进样量', exact: true })).toHaveValue('17');
  await button(page, '全景').click();
  await button(page, '撤销').click();
  await expect(page.getByRole('spinbutton', { name: '进样量', exact: true })).toHaveValue('15');
  await button(page, '部件参数').click();
  await expect(amount).toHaveValue('15');
});

test('助理预览只覆盖设备标注，未确认值不写入，关闭后可继续核对', async ({ page }) => {
  await button(page, '应用用户示例').click();
  await button(page, '部件参数').click();
  const before = await state(page);
  await button(page, '让助理填写设备参数').click();
  await page.locator('#fa-prompt').fill('进样流速改为13 mL/min，进样量改为17 mL');
  await page.locator('#fa-prompt').press('Enter');
  await expect(pin(page, '玻璃柱').locator('strong span')).toHaveText('17 mL');
  await expect(pin(page, '上部接头').locator('strong span')).toHaveText('13 ml/min');
  await expect(panel(page).getByLabel('就地调整进样量')).toHaveCount(0);
  await pin(page, '上部接头').click();
  await expect(panel(page).locator('.lab-lens-hold')).toContainText('13 ml/min');
  await page.getByLabel('采用进样流速', { exact: true }).uncheck();
  await expect(pin(page, '上部接头')).not.toContainText('13 ml/min');
  await button(page, '关闭研究助理').click();
  await button(page, '继续核对设备参数').click();
  await expect(page.getByLabel('采用进样流速', { exact: true })).not.toBeChecked();
  expect(await state(page)).toEqual(before);
  await button(page, '确认提交到草稿').click();
  await expect(page.getByRole('spinbutton', { name: '进样量', exact: true })).toHaveValue('17');
  await expect(page.getByRole('spinbutton', { name: '进样流速', exact: true })).toHaveValue('12');
});

test('窄屏三标注互不遮挡，枚举与嵌套值可直接编辑，鸟瞰后标签继续贴合', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 812 });
  await button(page, '后一组设备').click();
  await button(page, '定位设备 9 旋蒸任务').click();
  await button(page, '添加「旋蒸任务」到实验').click();
  await button(page, '部件参数').click();
  const check = async () => {
    const cards = page.locator('.lab-lens-pin');
    await expect(cards).toHaveCount(3);
    const collision = await cards.evaluateAll((els) => {
      const boxes = els.map((el) => el.getBoundingClientRect());
      return boxes.some(
        (a, i) =>
          a.left < 0 ||
          a.right > innerWidth ||
          boxes.some(
            (b, j) => i !== j && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top,
          ),
      );
    });
    expect(collision).toBe(false);
  };
  await expect(pin(page, '旋转瓶')).toBeVisible();
  await check();
  await pin(page, '旋转瓶').click();
  await panel(page).getByLabel('就地调整旋蒸瓶尺寸').selectOption({ label: '500ml' });
  await button(page, '保存到当前草稿').click();
  await expect(pin(page, '旋转瓶')).toContainText('500ml');
  await button(page, '俯视实验台').click();
  await check();
  await pin(page, '冷凝管').click();
  await panel(page)
    .getByRole('textbox', { name: /就地调整.*冷凝温度/ })
    .fill('6');
  await button(page, '保存到当前草稿').click();
  await expect(pin(page, '冷凝管')).toContainText('6 ℃');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});
