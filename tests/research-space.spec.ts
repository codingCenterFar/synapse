import { moleculeIdentity } from '../src/lib/chemistry';
import { test, expect, type Page } from '@playwright/test';
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true });
const level = async (p: Page, name: string) =>
  expect(p.locator('.research-space')).toHaveAttribute('data-level', name);
const viewport = (p: Page) => p.locator('.rs-viewport');
const canvasOf = (p: Page) => viewport(p).locator('canvas');
const selection = (p: Page) => p.locator('.rs-strip [aria-pressed=true]');
const zoom = async (p: Page) => Number((await viewport(p).getAttribute('data-zoom')) ?? NaN);
const reset = async (p: Page) => {
  await button(p, '复位视角').click();
  await expect(viewport(p)).toHaveAttribute('data-zoom', '1.00');
};

// Use the projected label as a starting point, then confirm a raycast hit via
// the visible cursor. The exact plinth position depends on the pane's aspect.
async function hoverSubject(page: Page, selected: boolean) {
  const pin = selected
    ? viewport(page).locator('.rs-pin[aria-pressed=true]')
    : viewport(page).locator('.rs-pin[aria-pressed=false]').filter({ hasText: '旋蒸任务' });
  await expect(pin).toBeVisible();
  const box = (await pin.boundingBox())!;
  const x = box.x + box.width / 2;
  // Aim at the body of the specimen, not at the pin or an overlapping toolbar.
  for (const offset of [110, 126, 145, 96, 80, 65, 54, 42, 170, 190, 210]) {
    const y = box.y - offset;
    await page.mouse.move(x, y);
    const hit = await canvasOf(page).evaluate(
      (canvas, pt) =>
        document.elementFromPoint(pt.x, pt.y) === canvas && getComputedStyle(canvas).cursor === 'pointer',
      { x, y },
    );
    if (hit) return { x, y };
  }
  throw new Error('No clickable specimen above the projected pin');
}

const stationary = async (page: Page) => {
  await expect(viewport(page)).toHaveAttribute('data-motion', 'idle');
  // A new physical gesture starts outside the post-flight inertia guard.
  await page.waitForTimeout(420);
};

async function wheelBurst(page: Page, direction: 'in' | 'out') {
  const dy = direction === 'in' ? -120 : 120;
  for (let i = 0; i < 13; i++) await page.mouse.wheel(0, dy);
}

async function wheelGate(page: Page, direction: 'in' | 'out') {
  if (direction === 'out') {
    // The canvas extends below its visible field. Its bounding-box centre can be
    // directly under the middle instrument's HTML label, which eats wheel input.
    const point = await viewport(page).evaluate((field) => {
      const box = field.getBoundingClientRect();
      const canvas = field.querySelector('canvas');
      for (const fraction of [0.5, 0.42, 0.58, 0.35]) {
        const x = box.x + box.width / 2,
          y = box.y + box.height * fraction;
        if (document.elementFromPoint(x, y) === canvas) return { x, y };
      }
      throw new Error('No clear area on the 3D canvas');
    });
    await page.mouse.move(point.x, point.y);
  }
  await wheelBurst(page, direction);
  await expect(viewport(page)).toHaveAttribute('data-gate', 'ready', { timeout: 4000 });
  await expect(viewport(page)).toHaveAttribute('data-direction', direction);
}

// Playwright's touchscreen API only exposes single taps. Target the canvas
// with the actual two-pointer event sequence, including both release orders.
async function pinch(page: Page, spread: boolean) {
  const canvas = canvasOf(page);
  const box = (await canvas.boundingBox())!;
  const x = box.x + box.width * 0.44,
    y = box.y + box.height * 0.54;
  const finger = (pointerId: number, event: string, dx: number) =>
    canvas.dispatchEvent(event, {
      pointerType: 'touch',
      pointerId,
      isPrimary: pointerId === 11,
      button: 0,
      buttons: event === 'pointerup' ? 0 : 1,
      clientX: x + dx,
      clientY: y,
    });
  const start = spread ? 40 : 190,
    end = spread ? 190 : 40;
  await finger(11, 'pointerdown', 0);
  await finger(12, 'pointerdown', start);
  await finger(12, 'pointermove', end);
  if (spread) {
    await finger(12, 'pointerup', end);
    await finger(11, 'pointerup', 0);
  } else {
    await finger(11, 'pointerup', 0);
    await finger(12, 'pointerup', end);
  }
}
const saved = (p: Page) =>
  p.evaluate(
    () => JSON.parse(localStorage.getItem('synapse.experiment.drafts.v1') || '{"drafts":[]}').drafts,
  );
const record = (p: Page) =>
  p.evaluate(() =>
    Object.keys(localStorage)
      .filter((k) => k.startsWith('synapse.inference.batch.v1:'))
      .map((k) => JSON.parse(localStorage[k])),
  );
test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

test('one uninterrupted wheel burst stays on the current layer; Enter and the assistant still drill in', async ({
  page,
}) => {
  await page.goto('/#editor');
  await page.getByRole('tab', { name: 'SMILES', exact: true }).click();
  const field = page.getByLabel('SMILES / Reaction SMILES', { exact: true });
  await field.fill('CCO');
  await expect(page.locator('.structure-status')).toContainText('3 个原子');
  await button(page, '科研空间').click();
  await level(page, 'overview');
  await expect(page.locator('.rs-viewport')).toHaveAttribute('data-renderer', 'ready');
  await stationary(page);
  const canvas = canvasOf(page);
  const box = (await canvas.boundingBox())!;
  const initial = (await selection(page).textContent())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (const dy of [-300, -300, -700, -220, -80, -12, -2]) await page.mouse.wheel(0, dy);
  await expect.poll(() => zoom(page)).toBeGreaterThan(1);
  await level(page, 'overview');
  await expect(selection(page)).toHaveText(initial);
  await reset(page);
  await canvas.press('Enter');
  await level(page, 'molecule');
  await stationary(page);
  await expect(page.locator('.rs-titles')).toContainText('C2H6O');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (const dy of [800, 600, 400, 250, 120, 42, 11, 3]) await page.mouse.wheel(0, dy);
  await expect.poll(() => zoom(page)).toBeLessThan(1);
  await level(page, 'molecule');
  await expect(page.locator('.rs-titles')).toContainText('C2H6O');
  await reset(page);
  await canvas.press('Escape');
  await level(page, 'overview');
  await expect(viewport(page)).toHaveAttribute('data-motion', 'idle');
  await expect(selection(page)).toHaveText(initial);
  const ask = page.getByLabel('向空间助理提问');
  await ask.fill('进入分子层');
  await ask.press('Enter');
  await expect(page.locator('#assistant-panel')).toContainText('进入分子层');
  await page
    .locator('#assistant-panel .ai-actions button')
    .filter({ hasText: '进入分子结构' })
    .last()
    .click();
  await level(page, 'molecule');
  await button(page, '分子设计').click();
  await expect(field).toHaveValue('CCO');
  expect(await record(page)).toEqual([]);
  expect(await saved(page)).toEqual([]);
});

test('single wheel, drag, pinch and zoom buttons leave selection alone; a double click enters the object', async ({
  page,
}) => {
  await page.goto('/#space');
  await level(page, 'overview');
  await expect(viewport(page)).toHaveAttribute('data-renderer', 'ready');
  await expect(viewport(page)).toHaveAttribute('data-zoom', '1.00');
  await stationary(page);
  const initial = (await selection(page).textContent())!;
  const unchanged = async () => {
    await level(page, 'overview');
    await expect(selection(page)).toHaveText(initial);
    await expect(viewport(page)).toHaveAttribute('data-motion', 'idle');
  };
  const hit = await hoverSubject(page, false);
  await page.mouse.wheel(0, -180);
  await expect.poll(() => zoom(page)).toBeGreaterThan(1);
  await unchanged();
  await reset(page);
  // Trackpads may dispatch pinch as ctrl+wheel in either pixel or line units.
  await canvasOf(page).dispatchEvent('wheel', {
    clientX: hit.x,
    clientY: hit.y,
    ctrlKey: true,
    deltaMode: 1,
    deltaY: -90,
  });
  await expect.poll(() => zoom(page)).toBeGreaterThan(1);
  await unchanged();
  await reset(page);
  await page.mouse.move(hit.x, hit.y);
  await page.mouse.down();
  await page.mouse.move(hit.x + 64, hit.y + 18, { steps: 4 });
  await page.mouse.move(hit.x, hit.y, { steps: 4 });
  await page.mouse.up();
  await unchanged();
  await reset(page);
  for (const spread of [true, false]) {
    await pinch(page, spread);
    await expect.poll(async () => (spread ? (await zoom(page)) > 1 : (await zoom(page)) < 1)).toBe(true);
    await unchanged();
    await expect(viewport(page)).toHaveAttribute('data-gate', 'idle');
    await reset(page);
  }
  for (const direction of ['拉近', '拉远']) {
    for (let i = 0; i < 6; i++) await button(page, direction).click();
    await expect
      .poll(async () => (direction === '拉近' ? (await zoom(page)) > 1 : (await zoom(page)) < 1))
      .toBe(true);
    await unchanged();
    await expect(viewport(page)).toHaveAttribute('data-gate', 'idle');
    await reset(page);
  }
  const target = await hoverSubject(page, false);
  await page.mouse.dblclick(target.x, target.y);
  await level(page, 'lab');
  await expect(selection(page)).toContainText('旋蒸任务');
  await expect(viewport(page)).toHaveAttribute('data-motion', 'idle');
  await button(page, '返回上一层').click();
  await level(page, 'overview');
  expect(await saved(page)).toEqual([]);
  expect(await record(page)).toEqual([]);
});

test('normal-motion camera travels in and out on one canvas and restores the previous zoom', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/#space');
  await expect(viewport(page)).toHaveAttribute('data-renderer', 'ready');
  await expect(viewport(page)).toHaveAttribute('data-motion', 'idle');
  await expect(viewport(page)).toHaveAttribute('data-zoom', '1.00');
  await button(page, '拉近').click();
  await button(page, '拉近').click();
  // Read two consecutive samples after settling, without assuming a given zoom multiplier.
  let previous = 0;
  await expect
    .poll(async () => {
      const sample = await zoom(page);
      const settled = sample > 1 && sample === previous;
      previous = sample;
      return settled;
    })
    .toBe(true);
  const before = previous;
  const initial = (await selection(page).textContent())!;
  const canvas = await canvasOf(page).elementHandle();
  await canvasOf(page).press('Enter');
  await expect(viewport(page)).toHaveAttribute('data-motion', 'in');
  await level(page, 'molecule');
  await expect(viewport(page)).toHaveAttribute('data-motion', 'idle');
  await button(page, '返回上一层').click();
  await expect(viewport(page)).toHaveAttribute('data-motion', 'out');
  await level(page, 'overview');
  await expect(viewport(page)).toHaveAttribute('data-motion', 'idle');
  await expect.poll(async () => Math.abs((await zoom(page)) - before)).toBeLessThanOrEqual(0.02);
  await expect(selection(page)).toHaveText(initial);
  expect(await canvasOf(page).evaluate((el, original) => el === original, canvas)).toBe(true);
});

test('space gallery is read-only until an explicit handoff, with reversible detail and separate experiment context', async ({
  page,
}, info) => {
  await page.goto('/#space');
  await level(page, 'overview');
  await button(page, '仪器图鉴').click();
  await level(page, 'lab');
  await button(page, '聚焦设备').click();
  await level(page, 'equipment');
  await expect(page.locator('.rs-titles')).toContainText('旋蒸任务');
  await button(page, '合并层级').click();
  await expect(button(page, '拆分层级')).toBeVisible();
  await button(page, '查看依据').click();
  await level(page, 'evidence');
  await button(page, '返回上一层').click();
  await level(page, 'equipment');
  expect(await saved(page)).toHaveLength(0);
  await button(page, '新建实验').click();
  await level(page, 'lab');
  expect(await saved(page)).toHaveLength(1);
  await button(page, '聚焦设备').click();
  await button(page, '编辑操作').click();
  await expect(page.locator('.wf-selected-hero')).toContainText('旋蒸任务');
  await button(page, '科研空间').click();
  await level(page, 'equipment');
  await expect(page.locator('.rs-titles')).toContainText('旋蒸任务');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(420);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: info.outputPath('mobile.png') });
});

test('the selected batch reaches routes, custom experiment and linked steps without an automatic adoption', async ({
  page,
}, info) => {
  await page.goto('/#space');
  await button(page, '新目标').click();
  await page.getByLabel('路线服务').selectOption('demo');
  await button(page, '开始推理').click();
  await level(page, 'routes');
  await page.waitForTimeout(2000);
  await page.screenshot({ path: info.outputPath('routes.png') });
  expect((await record(page))[0].adoptedRouteId).toBeNull();
  await button(page, '路线与反应').click();
  await page.locator('.rs-modal .rs-rows').first().locator('button').nth(1).click();
  await page.locator('.rs-subactions button').filter({ hasText: '关联实验' }).click();
  await button(page, '采用这条路线').click();
  await button(page, '新建实验草稿').click();
  await expect(page.locator('.wf-route-context')).toBeVisible();
  await button(page, '应用用户示例').click();
  await button(page, '科研空间').click();
  await level(page, 'lab');
  await button(page, '聚焦设备').click();
  await page.locator('.rs-subactions button').filter({ hasText: '操作参数' }).click();
  await page.locator('.rs-modal select').first().selectOption({ index: 1 });
  await button(page, '保存到草稿').click();
  await expect(page.locator('.rs-modal')).toHaveCount(0);
  const draft = (await saved(page))[0].document,
    batch = (await record(page))[0];
  expect(draft.route.provenance.batchId).toBe(batch.id);
  expect(draft.route.routeId).toBe(batch.adoptedRouteId);
  expect(draft.nodes.some((n: any) => n.data.reactionId)).toBeTruthy();
  await button(page, '查看依据').click();
  await level(page, 'evidence');
  await button(page, '查阅来源').click();
  await expect(page.locator('.rs-modal')).toContainText('内置演示没有实验依据');
});

test('camera handoff keeps an intermediate when targeting the editor and the same reaction can own two distinct operations', async ({
  page,
}) => {
  await page.goto('/#space');
  await button(page, '新目标').click();
  await page.getByLabel('路线服务').selectOption('demo');
  await button(page, '开始推理').click();
  await level(page, 'routes');
  const batch = (await record(page))[0];
  const r = batch.result.routes[0],
    idx = r.nodes.findIndex((n: any) => n.kind !== 'target');
  const pin = page.locator('.rs-strip button').nth(idx);
  await pin.click();
  await pin.click();
  await level(page, 'molecule');
  await button(page, '更换目标').click();
  await expect(page.getByLabel('空间目标 SMILES')).toHaveValue(r.nodes[idx].smiles);
  await page.keyboard.press('Escape');
  await button(page, '送往画布').click();
  await button(page, '确认载入画布').click();
  await expect(page.getByText('编辑器就绪', { exact: true })).toBeVisible({ timeout: 30000 });
  await page.getByRole('tab', { name: 'SMILES', exact: true }).click();
  // Ketcher can traverse the same graph in a different atom order.
  const exported = await page.getByLabel('SMILES / Reaction SMILES', { exact: true }).inputValue();
  expect(moleculeIdentity(exported)).toBe(moleculeIdentity(r.nodes[idx].smiles));
  await button(page, '路线探索').click();
  await button(page, '采用此路线').click();
  await button(page, '从企业实验建草稿').click();
  const data = {
    id: 751,
    current_version: 1,
    code: 'E-751',
    name: '同一反应两次记录',
    nodes: [
      { id: 'm', type: 'SLP', data: { id: 3, code: 'NOD-SLP', name: '测试容器' } },
      ...['a', 'b'].map((id, i) => ({
        type: 'child',
        id,
        parentNode: 'm',
        data: {
          name: '记录',
          code: 'X-TEST',
          module_node_id: 3,
          preset: { properties: [{ key: 'tag', category: 'STRING', name: '样本', value: id }] },
        },
      })),
    ],
    edges: [{ id: 'ab', source: 'a', target: 'b' }],
  };
  await page.getByLabel('选择 ACCS 文件').setInputFiles({
    name: 'new.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(data)),
  });
  for (const i of [1, 2]) await page.getByLabel('操作 ' + i + ' 关联反应').selectOption({ index: 1 });
  await button(page, '关联并新建草稿').click();
  await expect(page.locator('.wf-selected-hero h3')).toHaveText('记录');
  await button(page, '科研空间').click();
  await level(page, 'lab');
  await page.locator('.rs-strip button').nth(1).click();
  await button(page, '聚焦设备').click();
  await level(page, 'equipment');
  await expect(page.locator('.rs-strip [aria-pressed=true]')).toContainText('02');
  await page.locator('.rs-subactions button').filter({ hasText: '操作参数' }).click();
  await expect(page.locator('.rs-fields input')).toHaveValue('b');
  await page.locator('.rs-fields input').fill('updated');
  await button(page, '保存到草稿').click();
  const doc = (await saved(page))[0].document;
  expect(doc.nodes.find((n: any) => n.id === 'a').data.parameters.tag).toBe('a');
  expect(doc.nodes.find((n: any) => n.id === 'b').data.parameters.tag).toBe('updated');
});

test('space entered while inference runs does not cancel the active batch', async ({ page }) => {
  await page.goto('/#editor');
  await page.getByRole('tab', { name: 'SMILES', exact: true }).click();
  await button(page, '开始逆合成推理').click();
  await button(page, '科研空间').click();
  await expect.poll(async () => (await record(page))[0].status).toBe('succeeded');
  await level(page, 'routes');
});

test('space has a navigable two-dimensional fallback with no WebGL', async ({ page }) => {
  await page.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (
      this: HTMLCanvasElement,
      type: string,
      ...rest: unknown[]
    ) {
      return type === 'webgl2' ? null : Reflect.apply(get, this, [type, ...rest]);
    } as typeof get;
  });
  await page.goto('/#space');
  await expect(page.locator('.rs-flat')).toBeVisible();
  await button(page, '探索分子').click();
  await level(page, 'molecule');
  await expect(page.locator('.rs-flat')).toContainText('阿司匹林');
});

test('canvas wheel pauses at the molecule, ignores flight inertia and returns to the original overview pose', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/#space');
  await expect(viewport(page)).toHaveAttribute('data-renderer', 'ready');
  await stationary(page);
  await expect(page.getByText(/上拖深入|上拖蓝色按钮/)).toHaveCount(0);
  const initial = (await selection(page).textContent())!;
  const before = await zoom(page);
  await hoverSubject(page, true);
  await wheelGate(page, 'in');
  await level(page, 'overview');
  await page.mouse.wheel(0, -120);
  await expect(viewport(page)).toHaveAttribute('data-motion', 'in');
  // The remainder of this gesture belongs to the departure layer only.
  for (const dy of [-120, -120, -85, -54, -21, -7, -2]) await page.mouse.wheel(0, dy);
  await level(page, 'molecule');
  await stationary(page);
  await expect(viewport(page)).toHaveAttribute('data-gate', 'idle');
  const envelope = button(page, '几何包络');
  await expect(envelope).toHaveAttribute('aria-pressed', 'true');
  await envelope.click();
  await expect(envelope).toHaveAttribute('aria-pressed', 'false');
  await wheelGate(page, 'out');
  await level(page, 'molecule');
  await page.mouse.wheel(0, 120);
  await expect(viewport(page)).toHaveAttribute('data-motion', 'out');
  await level(page, 'overview');
  await expect(viewport(page)).toHaveAttribute('data-motion', 'idle');
  await expect.poll(async () => Math.abs((await zoom(page)) - before)).toBeLessThanOrEqual(0.02);
  await expect(selection(page)).toHaveText(initial);
  await expect(button(page, '返回上一层')).toBeDisabled();
  expect(await saved(page)).toEqual([]);
  expect(await record(page)).toEqual([]);
});

test('reduced motion still allows a confirmed wheel over an unselected instrument and restores the prior selection', async ({
  page,
}) => {
  await page.goto('/#space');
  await expect(viewport(page)).toHaveAttribute('data-renderer', 'ready');
  await stationary(page);
  const before = await zoom(page);
  const initial = (await selection(page).textContent())!;
  await hoverSubject(page, false);
  await wheelGate(page, 'in');
  await level(page, 'overview');
  await expect(selection(page)).toHaveText(initial);
  await page.mouse.wheel(0, -120);
  await level(page, 'lab');
  await expect(selection(page)).toContainText('旋蒸任务');
  await expect(viewport(page)).toHaveAttribute('data-motion', 'idle');
  await stationary(page);
  await wheelGate(page, 'out');
  await level(page, 'lab');
  await page.mouse.wheel(0, 120);
  await level(page, 'overview');
  await expect(viewport(page)).toHaveAttribute('data-motion', 'idle');
  await expect(selection(page)).toHaveText(initial);
  await expect.poll(async () => Math.abs((await zoom(page)) - before)).toBeLessThanOrEqual(0.02);
  await expect(button(page, '返回上一层')).toBeDisabled();
  expect(await saved(page)).toEqual([]);
  expect(await record(page)).toEqual([]);
});

test('a reversal or an expired gate cancels navigation, and the background can only zoom', async ({
  page,
}) => {
  await page.goto('/#space');
  await expect(viewport(page)).toHaveAttribute('data-renderer', 'ready');
  await stationary(page);
  const initial = (await selection(page).textContent())!;
  await hoverSubject(page, true);
  await wheelGate(page, 'in');
  await page.mouse.wheel(0, 120);
  await expect(viewport(page)).toHaveAttribute('data-gate', 'idle');
  await level(page, 'overview');
  await reset(page);
  await hoverSubject(page, true);
  await wheelGate(page, 'in');
  // Let the confirmation window expire instead of accepting a late impulse.
  await expect(viewport(page)).toHaveAttribute('data-gate', 'idle', { timeout: 5000 });
  await page.mouse.wheel(0, -120);
  await level(page, 'overview');
  await reset(page);
  const box = (await viewport(page).boundingBox())!;
  const pt = { x: box.x + 18, y: box.y + box.height * 0.67 };
  await page.mouse.move(pt.x, pt.y);
  expect(
    await canvasOf(page).evaluate(
      (canvas, xy) =>
        document.elementFromPoint(xy.x, xy.y) === canvas && getComputedStyle(canvas).cursor !== 'pointer',
      pt,
    ),
  ).toBe(true);
  await wheelBurst(page, 'in');
  await expect.poll(() => zoom(page)).toBeGreaterThan(1);
  // Give a mistaken gate time to arm, then try the very same confirmation.
  await page.waitForTimeout(480);
  await expect(viewport(page)).toHaveAttribute('data-gate', 'idle');
  await page.mouse.wheel(0, -120);
  await level(page, 'overview');
  await expect(selection(page)).toHaveText(initial);
  await expect(button(page, '返回上一层')).toBeDisabled();
});

test('an atom can be followed along conformer bonds and the camera returns to the same scale', async ({
  page,
}) => {
  await page.goto('/#space');
  await button(page, '探索分子').click();
  await expect(button(page, '几何包络')).toBeVisible();
  const box = (await canvasOf(page).boundingBox())!;
  let hit = false;
  for (const dx of [0, 22, -22, 55, -55, 86, -86]) {
    await page.mouse.move(box.x + box.width * 0.5 + dx, box.y + box.height * 0.38);
    if (await page.locator('.rs-probe').isVisible()) {
      await page.mouse.click(box.x + box.width * 0.5 + dx, box.y + box.height * 0.38);
      hit = true;
      break;
    }
  }
  expect(hit).toBe(true);
  const bond = page.locator('.rs-bonds button').first();
  await expect(bond).toContainText('Å');
  const atom = await bond.locator('b').textContent();
  await button(page, '拉近').click();
  await expect.poll(() => zoom(page)).toBeGreaterThan(1);
  const mag = await zoom(page);
  await bond.click();
  await expect(page.locator('.rs-callout strong')).toHaveText(atom!);
  await button(page, '还原全景').click();
  await expect.poll(() => zoom(page)).toBe(mag);
  await level(page, 'molecule');
});

test('a trackpad tail cannot enter an atom, and a fresh stroke returns twice to the precise saved zoom', async ({
  page,
}) => {
  await page.goto('/#space');
  await stationary(page);
  await button(page, '拉近').click();
  await expect.poll(() => zoom(page)).toBeGreaterThan(1);
  const start = await zoom(page);
  await hoverSubject(page, true);
  await wheelGate(page, 'in');
  await page.mouse.wheel(0, -120);
  await level(page, 'molecule');
  await stationary(page);
  const structure = await zoom(page);
  await expect(button(page, '几何包络')).toBeVisible();
  const field = (await viewport(page).boundingBox())!;
  const x = field.x + field.width / 2,
    y = field.y + field.height * 0.45;
  let hit = false;
  for (const dx of [0, 20, -20, 50, -50, 89, -89]) {
    await page.mouse.move(x + dx, y);
    if (await page.locator('.rs-probe').isVisible()) {
      hit = true;
      break;
    }
  }
  expect(hit).toBeTruthy();
  for (const d of [93, 116, 124, 110, 87, 56, 28, 16, 8, 5, 2, 1]) await page.mouse.wheel(0, -d);
  await expect(viewport(page)).toHaveAttribute('data-gate', 'ready');
  await page.mouse.wheel(0, -2);
  await expect(page.locator('.rs-bonds')).toHaveCount(0);
  await page.mouse.wheel(0, -9);
  await page.mouse.wheel(0, -16);
  await expect(page.locator('.rs-bonds')).toBeVisible({ timeout: 4500 });
  await stationary(page);
  await wheelGate(page, 'out');
  await page.mouse.wheel(0, 120);
  await expect(page.locator('.rs-bonds')).toHaveCount(0);
  await stationary(page);
  expect(await zoom(page)).toBe(structure);
  await wheelGate(page, 'out');
  await page.mouse.wheel(0, 120);
  await level(page, 'overview');
  await expect.poll(() => zoom(page)).toBe(start);
  expect(await saved(page)).toEqual([]);
  expect(await record(page)).toEqual([]);
});
