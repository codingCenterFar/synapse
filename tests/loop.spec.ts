import { expect, test, type Page } from '@playwright/test';
import type { MonitorSnapshot } from '../src/parallel/loop-types';
import { button, manualStudy, readBook, researchOptions } from './research-fixture';

test.use(researchOptions);
async function enterpriseRecords(page: Page) {
  let revision = 0;
  const reads: number[] = [];
  const at = Date.now() - 100_000;
  function snapshot(): MonitorSnapshot {
    const terminal = revision > 0;
    const status = terminal ? 'COMPLETED' : 'RUNNING';
    return {
      experimentId: 7301,
      code: 'EX-TEST-7301',
      batchId: 'BATCH-41',
      version: 2,
      status,
      terminal,
      completedAt: terminal ? at + 2000 : null,
      updatedAt: at + 3000 + revision,
      stepTotal: 1,
      steps: [{ id: 'stage-1', name: '核对记录', code: 'TASK-1', status }],
      forecasts: [
        { metric: 'yield', unit: '%', value: 85, tolerance: 5, forecastAt: at, source: 'FORECAST-SOURCE' },
      ],
      resultState: terminal ? 'ready' : 'pending',
      results: terminal
        ? [
            {
              recordId: 'SENSOR-RECORD',
              updateId: 'rev-' + revision,
              metric: 'yield',
              unit: '%',
              value: revision === 1 ? 59 : 84,
              observedAt: at + 1000,
              updatedAt: at + 2000 + revision,
            },
          ]
        : [],
    };
  }
  await page.route('**/__synapse/accs/experiments?*', (route) => {
    expect(route.request().method()).toBe('GET');
    return route.fulfill({
      json: {
        success: true,
        total: 1,
        data: [{ id: 7301, code: 'EX-TEST-7301', name: '联调记录', current_version: 2, status: 'RUNNING' }],
      },
    });
  });
  await page.route('**/__synapse/accs/experiments/7301/monitor', (route) => {
    expect(route.request().method()).toBe('GET');
    reads.push(revision);
    return route.fulfill({ json: snapshot() });
  });
  return {
    reads,
    update(next: number) {
      revision = next;
    },
  };
}
const latest = (page: Page) =>
  page.evaluate(() => JSON.parse(sessionStorage.getItem('synapse.accs.watches.v1') ?? '[]')[0]);
const show = (page: Page, name: string) =>
  page
    .locator('.cl-tabs')
    .getByRole('button', { name: '查看' + name, exact: true })
    .click();

test('ACCS experiment tracking pauses and resumes, reviews a deviation once and withdraws the draft on correction', async ({
  page,
  baseURL,
}) => {
  const service = await enterpriseRecords(page);
  await manualStudy(page, baseURL, async ({ searches, reviews, answers }) => {
    const baseline = searches();
    expect(baseline).toBe(2);
    await button(page, '实验闭环').click();
    await button(page, '绑定 ACCS 实验').click();
    const dialog = page.getByRole('dialog', { name: '绑定 ACCS 实验' });
    await dialog.getByRole('button', { name: '选择实验 7301' }).click();
    await expect(dialog.getByRole('region', { name: '企业实验预览' })).toContainText('EX-TEST-7301');
    await dialog.getByLabel('检查间隔', { exact: true }).selectOption('60');
    await expect(dialog.getByRole('switch', { name: '自动复盘' })).toHaveAttribute('aria-checked', 'true');
    await dialog.getByRole('checkbox', { name: '设置目标阈值' }).check();
    await dialog.getByLabel('目标阈值', { exact: true }).fill('75');
    const confirm = button(page, '确认绑定');
    await expect(confirm).toBeDisabled();
    await dialog.getByRole('checkbox', { name: '已核对关联' }).check();
    await confirm.click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('.cl-step').first()).toContainText('核对记录');
    expect((await latest(page)).phase).toBe('watching');
    await button(page, '暂停跟踪').click();
    service.update(1);
    await expect(button(page, '立即同步')).toBeDisabled();
    expect((await latest(page)).paused).toBe(true);
    expect(service.reads.every((n) => n === 0)).toBe(true);
    await button(page, '继续跟踪').click();
    await expect.poll(async () => (await latest(page))?.phase, { timeout: 20000 }).toBe('draft');
    const first = await latest(page);
    expect(first.reading).toMatchObject({ value: 59, updateId: 'rev-1' });
    expect(first.locked).toMatchObject({ value: 85, tolerance: 5 });
    expect(first.decision).toBe('Steps');
    expect(first.draft.direction).toBe('Steps');
    expect(reviews.slice().sort()).toEqual(['P1', 'P2', 'P3']);
    expect(searches()).toBe(baseline + 1);
    await show(page, '实测对照');
    await expect(page.locator('.cl-evidence')).toHaveAttribute('data-alert', 'true');
    await expect(page.locator('.cl-evidence')).toContainText('-26');
    await show(page, '团队复盘');
    await expect(page.locator('.cl-tile[data-member][data-state=done]')).toHaveCount(3);
    await show(page, '下一轮草稿');
    await expect(button(page, '保留并打开草稿')).toBeEnabled();
    await expect(page.locator('.cl-stats')).toContainText('反应步数');
    const beforeReload = service.reads.length;
    await page.reload();
    await button(page, '实验闭环').click();
    await expect.poll(() => service.reads.length).toBeGreaterThan(beforeReload);
    await show(page, '下一轮草稿');
    await expect(button(page, '保留并打开草稿')).toBeEnabled();
    expect((await latest(page)).draft.id).toBe(first.draft.id);
    expect(searches()).toBe(baseline + 1);
    expect(reviews).toHaveLength(3);
    expect((await readBook(page)).outcomes).toHaveLength(1);
    service.update(2);
    await button(page, '立即同步').click();
    await expect.poll(async () => (await latest(page))?.phase).toBe('aligned');
    const corrected = await latest(page);
    expect(corrected.reading).toMatchObject({ value: 84, updateId: 'rev-2' });
    expect(corrected.draft).toBeUndefined();
    expect(corrected.team).toEqual([]);
    await show(page, '下一轮草稿');
    await expect(button(page, '保留并打开草稿')).not.toBeVisible();
    await show(page, '实测对照');
    await expect(page.locator('.cl-evidence')).toHaveAttribute('data-alert', 'false');
    await expect(page.locator('.cl-evidence')).toContainText('在容差内');
    const book = await readBook(page);
    expect(book.outcomes).toHaveLength(2);
    expect(book.outcomes[1]).toMatchObject({ origin: 'accs', value: 84, replaces: book.outcomes[0].id });
    const before = service.reads.length;
    await page.reload();
    await button(page, '实验闭环').click();
    await expect.poll(() => service.reads.length).toBeGreaterThan(before);
    await show(page, '实测对照');
    await expect(page.locator('.cl-evidence')).toContainText('84');
    expect((await readBook(page)).outcomes).toEqual(book.outcomes);
    expect(searches()).toBe(baseline + 1);
    expect(reviews).toHaveLength(3);
    expect(answers).toHaveLength(0);
    await button(page, '暂停跟踪').click();
  });
});
