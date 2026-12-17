import { expect, test, type Locator, type Page } from '@playwright/test';
import type { InferenceBatch } from '../src/store/inference-history';
import type { ExperimentRecord } from '../src/workflow/experiment';

const space = (page: Page) => page.locator('.research-space');
const panel = (page: Page) => page.locator('#assistant-panel');
const latest = (page: Page) => panel(page).locator('.ai-turn').last();
const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true });
const heading = (page: Page) => space(page).locator('.rs-titles h1');
const current = (page: Page) => space(page).locator('.rs-strip [aria-pressed=true]');
const workspaceKeys = async (page: Page) =>
  page.evaluate(() => {
    const keys = Object.keys(localStorage)
      .filter((key) => key.startsWith('synapse.inference.batch.v1:'))
      .sort();
    const store = JSON.parse(
      localStorage.getItem('synapse.experiment.drafts.v1') ?? '{"drafts":[],"activeId":null}',
    );
    return {
      batches: keys.map((k) => JSON.parse(localStorage.getItem(k)!)) as InferenceBatch[],
      drafts: store.drafts as ExperimentRecord[],
      activeId: store.activeId as string | null,
    };
  });

async function submitInSpace(page: Page, question: string) {
  const field = space(page).getByRole('textbox', { name: '向空间助理提问', exact: true });
  await field.fill(question);
  // Exercise the on-screen send button and the lazy dock launch, not just Enter.
  await button(space(page), '发送给研究助理').click();
  await expect(field).toHaveValue('');
  await expect(panel(page)).toHaveAttribute('data-view', 'space');
  await expect(latest(page).locator('.ai-question')).toHaveText(question);
  await expect(latest(page).locator('.ai-answer')).toBeVisible();
  await expect(latest(page).locator('.ai-citation')).toContainText('科研空间');
}

async function askAgain(page: Page, question: string) {
  const field = panel(page).getByRole('textbox', { name: '向研究助理提问', exact: true });
  await field.fill(question);
  await field.press('Enter');
  await expect(latest(page).locator('.ai-question')).toHaveText(question);
  await expect(latest(page).locator('.ai-answer')).toBeVisible();
}

async function follow(page: Page, label: string) {
  await button(latest(page).locator('.ai-actions'), label).click();
  await expect(latest(page).locator('.ai-receipt')).toContainText(label);
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1512, height: 948 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

test('space send button and assistant move between gallery instruments, detail and evidence without writing a draft', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/#space');
  await expect(space(page)).toHaveAttribute('data-level', 'overview');
  const before = await workspaceKeys(page);
  expect(before).toEqual({ batches: [], drafts: [], activeId: null });
  await button(space(page), '仪器图鉴').click();
  await expect(space(page)).toHaveAttribute('data-level', 'lab');
  await expect(heading(page)).toHaveText('仪器图鉴');
  await expect(current(page)).toContainText('旋蒸任务');
  await submitInSpace(page, '定位第 2 个设备');
  await expect(panel(page).locator('.ai-turn')).toHaveCount(1);
  await follow(page, '定位 02 · 过滤');
  await expect(current(page)).toContainText('02');
  await expect(space(page).locator('.rs-identity strong')).toHaveText('过滤');
  await expect(panel(page).locator('.ai-context')).toContainText('过滤');
  await askAgain(page, '进入设备特写');
  await follow(page, '进入设备特写');
  await expect(space(page)).toHaveAttribute('data-level', 'equipment');
  await expect(heading(page)).toHaveText('过滤');
  await expect(panel(page).locator('.ai-context')).toContainText('02 过滤');
  await askAgain(page, '合并层级');
  await follow(page, '合并层级');
  await expect(button(space(page), '拆分层级')).toBeVisible();
  await askAgain(page, '进入证据层');
  await follow(page, '进入研究证据');
  await expect(space(page)).toHaveAttribute('data-level', 'evidence');
  await expect(space(page).locator('.rs-callout')).toContainText('尚无可用来源');
  await askAgain(page, '返回上一层');
  await follow(page, '返回上一层');
  await expect(space(page)).toHaveAttribute('data-level', 'equipment');
  await expect(heading(page)).toHaveText('过滤');
  // An unconsumed action must lose its live pointer when the user changes equipment.
  await askAgain(page, '说明当前设备');
  await expect(latest(page).locator('.ai-actions')).toBeVisible();
  await button(space(page), '下一个对象').click();
  await expect(heading(page)).toHaveText('干燥实验');
  await expect(latest(page).locator('.ai-actions')).toHaveCount(0);
  await expect(latest(page).locator('.ai-changed')).toBeVisible();
  expect(await workspaceKeys(page)).toEqual(before);
  expect(errors).toEqual([]);
});

test('retaining a mission while already in space targets its exact batch and draft even after a different draft is activated', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/#workflow');
  await button(page, '新建实验').click();
  const otherName = '空间联动 · 独立对照草稿';
  await page.getByRole('textbox', { name: '流程名称', exact: true }).fill(otherName);
  const before = await workspaceKeys(page);
  expect(before.drafts).toHaveLength(1);
  expect(before.drafts[0].document.name).toBe(otherName);
  const nav = page.getByRole('navigation', { name: '主导航' });
  await button(nav, '科研空间').click();
  await expect(heading(page)).toHaveText(otherName);
  const studio = page.getByRole('dialog', { name: '自主研究工作室', exact: true });
  const launch = button(page.locator('.studio-topbar'), '自主研究');
  await launch.click();
  await studio
    .getByRole('textbox', { name: '研究目标或问题', exact: true })
    .fill('仅演示，研究阿司匹林，优先原料可得性，完成实验规划');
  await button(studio, '发送研究指令').click();
  await button(studio, '加速执行').click();
  await expect(studio).toHaveAttribute('data-status', 'complete');
  expect(await workspaceKeys(page)).toEqual(before);
  await button(studio, '保留并进入科研空间').click();
  await expect(studio).toHaveCount(0);
  await expect(page).toHaveURL(/#space$/);
  const retained = await workspaceKeys(page);
  expect(retained.batches).toHaveLength(1);
  expect(retained.drafts).toHaveLength(2);
  expect(retained.drafts.find((d) => d.document.id === before.activeId)).toEqual(before.drafts[0]);
  const [batch] = retained.batches;
  const created = retained.drafts.find((d) => d.document.id === retained.activeId)!;
  expect(created.document.id).not.toBe(before.activeId);
  expect(batch.result?.source).toBe('demo');
  expect(batch.result?.input.name).toBe('阿司匹林');
  expect(created.document.route).toMatchObject({
    routeId: batch.adoptedRouteId,
    provenance: {
      batchId: batch.id,
      resultId: batch.result!.id,
      source: batch.source,
      adoptedAt: batch.adoptedAt,
    },
  });
  await expect(space(page)).toHaveAttribute('data-level', 'lab');
  await expect(heading(page)).toHaveText(created.document.name);
  await submitInSpace(page, '进入路线层');
  await follow(page, '进入合成路线');
  await expect(space(page)).toHaveAttribute('data-level', 'routes');
  await expect(heading(page)).toHaveText(created.document.route!.routeName);
  await askAgain(page, '哪些反应缺少依据？');
  await expect(latest(page).locator('.ai-answer')).toContainText('演示路线未提供实验依据');
  await button(panel(page), '关闭研究助理').click();
  expect(await workspaceKeys(page)).toEqual(retained);

  await button(nav, '实验编排').click();
  await button(page, '打开草稿').click();
  await button(page, '恢复 ' + otherName).click();
  await expect(page.getByRole('textbox', { name: '流程名称', exact: true })).toHaveValue(otherName);
  const switched = await workspaceKeys(page);
  expect(switched.activeId).toEqual(before.activeId);
  await launch.click();
  await button(studio, '进入科研空间').click();
  await expect(studio).toHaveCount(0);
  await expect(heading(page)).toHaveText(created.document.name);
  await expect(space(page)).toHaveAttribute('data-level', 'lab');
  // Reopening a retained mission for inspection must not switch the persisted active draft.
  expect(await workspaceKeys(page)).toEqual(switched);
  expect(errors).toEqual([]);
});
