import { expect, test, type Page } from '@playwright/test';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const draftState = (page: Page) => page.evaluate(() => localStorage.getItem('synapse.experiment.drafts.v1'));

test('geometric envelope, atom highlighting and camera gestures preserve the input', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#editor');
  await expect(page.getByText('编辑器就绪', { exact: true })).toBeVisible();
  const canvas = page.locator('.spatial-orbit canvas');
  await expect(canvas).toBeVisible();
  const mode = page.locator('.optics');
  await expect(mode).toHaveAttribute('data-mode', 'skin');
  await page.waitForTimeout(950);
  const initial = await canvas.screenshot();
  await button(page, '几何轮廓').click();
  await expect(mode).toHaveAttribute('data-mode', 'ball');
  await page.waitForTimeout(450);
  expect((await canvas.screenshot()).equals(initial)).toBe(false);
  await button(page, '几何轮廓').click();
  await button(page, '高亮元素 O').click();
  await expect(page.locator('.atom-lit')).toHaveCount(4);
  await button(page, '高亮元素 O').click();
  await expect(page.locator('.atom-lit')).toHaveCount(0);
  await button(page, '自动旋转').click();
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.65, box.y + box.height * 0.42, { steps: 12 });
  await page.mouse.up();
  await expect(button(page, '自动旋转')).toHaveAttribute('aria-pressed', 'false');
  await button(page, '重置三维视角').click();
  await expect(page.locator('.structure-status')).toContainText('13 个原子 · 13 个键');
  await page.screenshot({ path: info.outputPath('design.png') });
  expect(errors).toEqual([]);
});

test('interactive lab preview, linked selection, tour and exploded assembly never edit draft topology', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#workflow');
  const scene = page.locator('.wf-canvas .lab-scene');
  await expect(scene).toHaveAttribute('data-renderer', 'ready');
  await expect(button(page, '三维实验台')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.wf-canvas .lab-track .lab-pin')).toHaveCount(6);
  await expect(button(page, '合并层级')).toHaveAttribute('aria-pressed', 'true');
  const before = await draftState(page);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: info.outputPath('empty-lab.png') });
  const canvas = scene.locator('canvas');
  // The gallery now has two rows. The top view puts station 02 in the
  // middle of the back row, away from any occluding foreground equipment.
  await button(page, '俯视实验台').click();
  await page.waitForTimeout(950);
  const bounds = (await canvas.boundingBox())!;
  await canvas.click({ position: { x: bounds.width / 2, y: bounds.height * 0.28 } });
  await expect(button(page, '定位设备 2 过滤')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.lab-guide .lab-readout strong')).toContainText('过滤');
  await button(page, '预览干燥实验参数').click();
  await expect(button(page, '定位设备 3 干燥实验')).toHaveAttribute('aria-pressed', 'true');
  await button(page, '复位实验台视角').click();
  await button(page, '合并层级').click();
  await page.waitForTimeout(950);
  await expect(button(page, '拆分层级')).toHaveAttribute('aria-pressed', 'false');
  const combined = await canvas.screenshot();
  await button(page, '拆分层级').click();
  await page.waitForTimeout(950);
  expect((await canvas.screenshot()).equals(combined)).toBe(false);
  await button(page, '合并层级').click();
  await button(page, '镜头导览').click();
  await expect(button(page, '定位设备 1 过柱')).toHaveAttribute('aria-pressed', 'true');
  await expect(button(page, '定位设备 2 过滤')).toHaveAttribute('aria-pressed', 'true');
  await button(page, '暂停导览').click();
  expect(await draftState(page)).toBe(before);
  await expect(page.locator('.wf-canvas .react-flow__node')).toHaveCount(0);
  await button(page, '载入纯化流程').click();
  await expect(page.locator('.wf-selected-hero h3')).toHaveText('过滤');
  await expect(scene).toHaveAttribute('data-renderer', 'ready');
  await expect(page.locator('.wf-canvas .react-flow__node').first()).toBeHidden();
  const loaded = await draftState(page);
  await button(page, '定位设备 3 干燥实验').click();
  await expect(page.locator('.wf-selected-hero h3')).toHaveText('干燥实验');
  await button(page, '聚焦').click();
  await page.waitForTimeout(950);
  await page.screenshot({ path: info.outputPath('detail.png') });
  await button(page, '全景').click();
  await button(page, '俯视实验台').click();
  await page.waitForTimeout(950);
  await button(page, '流程图').click();
  await expect(page.locator('.wf-canvas .react-flow__node:visible')).toHaveCount(7);
  await expect(page.locator('.wf-canvas .react-flow__edge')).toHaveCount(4);
  expect(await draftState(page)).toBe(loaded);
  await button(page, '三维实验台').click();
  const amount = page.getByRole('spinbutton', { name: /干燥剂用量/ });
  await amount.fill('8');
  await button(page, '下一步：物料核对').click();
  const card = page.locator('.exp-material-card').filter({ hasText: 'MI251000000004' });
  const available = card.getByRole('spinbutton', { name: /可用量/ });
  await available.fill('2');
  await expect(card.locator('.stock-coverage')).toContainText('25%');
  await expect(card.locator('.exp-material-result')).toContainText('补齐 6 g');
  await available.clear();
  await expect(card.locator('.stock-coverage')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('route playback follows the selected result and can be stopped', async ({ page }) => {
  await page.goto('/#editor');
  await page.getByRole('tab', { name: 'SMILES' }).click();
  await button(page, '开始逆合成推理').click();
  await button(page, '预览双分支汇聚路线').click();
  await button(page, '播放路线').click();
  await expect(page.locator('.step-explainer strong')).toHaveText('水杨酸');
  await expect(page.locator('.route-tracer')).toHaveCount(2);
  await expect(page.locator('.step-explainer strong')).toHaveText('乙酸酐');
  await button(page, '暂停播放').click();
  await button(page, '下一个转化').click();
  await expect(page.locator('.step-explainer strong')).toHaveText('阿司匹林');
  await button(page, '看全图').click();
  await expect(page.locator('.step-explainer')).toHaveCount(0);
  await expect(page.locator('.route-selection-footer')).toContainText('点击「采用此路线」');
});

test('lab fallback keeps editable workflows available', async ({ page }) => {
  await page.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...args: unknown[]) {
      return type === 'webgl2' ? null : Reflect.apply(get, this, [type, ...args]);
    } as typeof get;
  });
  await page.goto('/#workflow');
  await expect(page.locator('.lab-unavailable')).toBeVisible();
  await button(page, '应用用户示例').click();
  await button(page, '流程图').click();
  await expect(page.locator('.wf-canvas .react-flow__node:visible')).toHaveCount(5);
  await expect(page.locator('.wf-canvas .react-flow__edge')).toHaveCount(0);
});
