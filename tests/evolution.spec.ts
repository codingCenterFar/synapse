import { expect, test, type Page } from '@playwright/test';
import { button, manualStudy, readBook, report, researchOptions } from './research-fixture';

test.use(researchOptions);

async function supply(page: Page, value: number, correction = false) {
  await button(page, '回填实验结果').click();
  const dialog = page.getByRole('dialog', { name: '实验结果回填' });
  await dialog.getByLabel('实测指标', { exact: true }).selectOption('yield');
  await dialog.getByLabel('实测值', { exact: true }).fill(String(value));
  await dialog.getByLabel('判定阈值', { exact: true }).fill('75');
  await dialog.getByLabel('来源标识', { exact: true }).fill(report);
  await button(page, '填入当前时间').click();
  const confirm = button(page, correction ? '确认更正' : '确认回填');
  await expect(confirm).toBeDisabled();
  await dialog.getByRole('checkbox', { name: '已核对原始记录' }).check();
  await confirm.click();
  await expect(dialog).toBeHidden();
}

test('manual team assessment compiles the chair plan, grades blind answers and retracts corrected evidence', async ({
  page,
  baseURL,
}) => {
  await manualStudy(page, baseURL, async ({ models, answers, authors, urlFor }) => {
    expect(answers).toHaveLength(0);
    await button(page, '团队进化').click();
    await expect(page.locator('.ev-row')).toHaveCount(3);
    await button(page, '查看挑战').click();
    await expect(page.locator('.ev-task[data-trigger=dispute]').first()).toBeVisible();
    await button(page, '补测本轮 · 3 个模型').click();
    await expect.poll(async () => (await readBook(page)).receipts.length).toBe(9);
    const first = await readBook(page);
    expect(first.rounds[0].plan).toMatch(/^Mix[0-5][0-5]$/);
    expect(authors).toEqual(['P1']);
    expect(first.frames.at(-1)!.kind).toBe('evaluation');
    expect(first.frames.at(-1)!.nodes.map((n) => n.attempts)).toEqual([3, 3, 3]);
    for (const m of models) expect(answers.filter((id) => id === m.id)).toHaveLength(3);
    await page.locator('.ev-task').filter({ hasText: '主持出题' }).click();
    await expect(page.locator('.ev-answer')).toHaveCount(3);
    await expect(button(page, '当前模型已作答')).toBeDisabled();
    await page.keyboard.press('Escape');
    await supply(page, 80);
    await expect(page.locator('.ev-fact')).toContainText('达标');
    expect(answers).toHaveLength(9);
    await button(page, '查看挑战').click();
    const observation = page.locator('.ev-task[data-trigger=outcome]').first();
    await observation.click();
    await expect(page.getByRole('dialog')).not.toContainText(report);
    await button(page, '单题补测 · 3 位').click();
    await expect.poll(async () => (await readBook(page)).receipts.length).toBe(12);
    expect((await readBook(page)).frames.at(-1)!.nodes.map((n) => n.attempts)).toEqual([4, 4, 4]);
    await supply(page, 70, true);
    await expect(page.locator('.ev-fact')).toContainText('未达标');
    const corrected = await readBook(page);
    expect(corrected.outcomes).toHaveLength(2);
    expect(corrected.outcomes[1].replaces).toBe(corrected.outcomes[0].id);
    expect(corrected.frames.at(-1)!.kind).toBe('correction');
    expect(corrected.frames.at(-1)!.nodes.map((n) => n.attempts)).toEqual([3, 3, 3]);
    expect(
      models.some(
        (m) => JSON.stringify(corrected).includes(m.key) || JSON.stringify(corrected).includes(urlFor(m.id)),
      ),
    ).toBe(false);
    await page.reload();
    await button(page, '团队进化').click();
    await button(page, '团队挑战').click();
    await expect(observation).toContainText('待测');
    expect(answers).toHaveLength(12);
    expect(authors).toEqual(['P1']);
  });
});
