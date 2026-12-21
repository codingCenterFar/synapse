import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const click = (p: Page, name: string) => button(p, name).click();
const enter = async (p: Page, q: string, field = '分支指令或问题') => {
  const box = p.getByRole('textbox', { name: field, exact: true });
  await box.fill(q);
  await box.press('Enter');
};
const session = (page: Page) =>
  page.evaluate(() => JSON.parse(sessionStorage.getItem('synapse.parallel.session.v1') || 'null'));
const persisted = (page: Page) =>
  page.evaluate(() => ({
    history: Object.keys(localStorage)
      .filter((k) => k.startsWith('synapse.inference.batch.v1:'))
      .map((k) => JSON.parse(localStorage[k])),
    drafts: JSON.parse(localStorage.getItem('synapse.experiment.drafts.v1') || '{}').drafts ?? [],
  }));
const finish = (p: Page) => expect(p.locator('.ps-count')).toHaveText('3 / 3 已完成');

test('one goal from the assistant, isolated steering, overlap, private question and group archive', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/#editor');
  await click(page, '打开研究助理');
  await enter(page, '多分支研究阿司匹林，仅演示', '向研究助理提问');
  await expect(page).toHaveURL(/#space\/branches$/);
  await enter(page, '暂停 C');
  await expect(button(page, '查看分支 C')).toContainText('已暂停');
  await expect(page.locator('.ps-count')).toHaveText('2 / 3 已完成');
  const before = await session(page);
  await enter(page, 'C 最多两步');
  await expect(button(page, '查看分支 C')).toContainText('已暂停');
  await expect(page.locator('.ps-branch-title')).toContainText('R2');
  await click(page, '继续分支 C');
  await finish(page);
  const after = await session(page);
  expect(after.branches.slice(0, 2)).toEqual(before.branches.slice(0, 2));
  expect(after.branches[2].run.goal.limit).toBe(2);
  expect(await persisted(page)).toEqual({ history: [], drafts: [] });
  await enter(page, '对比 A 和 C');
  await expect(page.getByLabel('对照分支', { exact: true })).toHaveValue('C');
  await click(page, '交换参照与对照');
  await expect(page.getByLabel('参照分支', { exact: true })).toHaveValue('C');
  await click(page, '问依据');
  await expect(page.locator('.ai-turn').last()).toContainText('演示');
  await enter(page, '如果暂停 B 会怎样？', '向研究助理提问');
  await expect(page.locator('.ai-turn').last()).toContainText('未更改任务');
  await enter(page, 'B 改为优先原料可得性', '向研究助理提问');
  await expect(page.locator('.ps-branch-title')).toContainText('原料可得性');
  await page.keyboard.press('Escape');
  await finish(page);
  await click(page, '优势对照');
  await expect(page.locator('.ps-profile')).toHaveCount(3);
  const exporting = page.waitForEvent('download');
  await click(page, '下载对比报告');
  const report = await readFile(await (await exporting).path(), 'utf-8');
  expect(report).toContain('分支 B · 原料可得性 · R2');
  await click(page, '保留到工作台');
  await expect(page.locator('.ps-check')).toHaveCount(3);
  await click(page, '确认保留 3 个分支');
  await expect(button(page, '科研时间轴')).toBeVisible();
  const data = await persisted(page);
  expect(data.history).toHaveLength(3);
  expect(data.drafts).toHaveLength(3);
  expect(new Set(data.history.map((h: any) => h.branch.parentId)).size).toEqual(1);
  for (const item of data.history) {
    const draft = data.drafts.find((d: any) => d.document.id === item.branch.draftId);
    expect(draft.document.route.provenance.batchId).toBe(item.id);
    expect(draft.document.route.routeId).toBe(item.branch.routeId);
  }
  await page.reload();
  await finish(page);
  await click(page, '查看分支 C');
  await click(page, '时间轴');
  await expect(page.locator('.rl-current h3')).toContainText('C · 原料可得性');
  expect(errors).toEqual([]);
});

test('resume from another view, restore paused work on reload, preserve old session on cancelled replacement', async ({
  page,
}) => {
  await page.goto('/#space/branches');
  await page.getByLabel('多分支推理来源').selectOption('demo');
  await enter(page, '研究阿司匹林', '多分支研究目标');
  await click(page, '暂停全部');
  await expect(page.locator('.ps-picker')).toContainText('已暂停');
  await click(page, '收起多分支研究');
  await click(page, '打开研究助理');
  await enter(page, '继续 B', '向研究助理提问');
  await expect(page.locator('.ps-count')).toHaveText('1 / 3 已完成');
  await click(page, '查看分支 A');
  await click(page, '继续分支 A');
  await page.reload();
  await expect(button(page, '查看分支 C')).toContainText('已暂停');
  await expect(button(page, '查看分支 B')).toContainText('已完成');
  const old = await session(page);
  await click(page, '新目标');
  await page.getByLabel('多分支研究目标').fill('研究布洛芬');
  await click(page, '关闭对话框');
  expect(await session(page)).toEqual(old);
  await click(page, '继续全部');
  await finish(page);
  await click(page, '查看分支 C');
  await click(page, '调整方向');
  await page.getByLabel('原始候选').selectOption('2');
  await click(page, '仅更新分支 C');
  await finish(page);
  expect((await session(page)).branches[2].run.preferred).toBe(2);
  await click(page, '保留 C 的路线和草稿');
  await click(page, '确认保留 1 个分支');
  await click(page, '打开草稿');
  await expect(page).toHaveURL(/#workflow$/);
  await expect(page.locator('.wf-route-context')).toContainText('阿司匹林');
  expect((await persisted(page)).drafts).toHaveLength(1);
});

test('custom SMILES, independent errors and retry without demo fallback', async ({ page }) => {
  const posted: any[] = [];
  await page.route('**/__synapse/retro', async (r) => {
    posted.push(r.request().postDataJSON());
    await r.fulfill({ status: 503, json: { error: '测试停机' } });
  });
  await page.goto('/#space/branches');
  await click(page, '固定三策略');
  await enter(page, '研究未知结构 XYZ???', '多分支研究目标');
  await expect(page.locator('.ps-error')).toBeVisible();
  expect(posted).toEqual([]);
  await enter(page, 'SMILES: CCOC(=O)c1ccccc1', '多分支研究目标');
  await expect(page.locator('.ps-picker button').filter({ hasText: '需重试' })).toHaveCount(3);
  expect(posted.map((b) => b.options.strategy)).toEqual(['balanced', 'shortest', 'available']);
  expect(posted.every((b) => b.input.smiles === 'CCOC(=O)c1ccccc1')).toBe(true);
  await enter(page, 'B 最多两步');
  await expect.poll(() => posted.length).toBe(4);
  expect(posted[3].options).toMatchObject({ strategy: 'shortest', maxSteps: 2 });
  expect((await session(page)).branches.map((b: any) => b.run.revision)).toEqual([1, 2, 1]);
  expect(await persisted(page)).toEqual({ history: [], drafts: [] });
});

test('narrow screen launch, switch direction, compare without horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#editor');
  await page.locator('.studio-topbar .research-launch').click();
  await click(page, '开启多分支研究');
  await page.getByLabel('多分支推理来源').selectOption('demo');
  await click(page, '启动多分支研究');
  await finish(page);
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 740 });
    await page.locator('.bs-card[data-branch="C"]').click();
    await expect(button(page, '查看分支 C')).toHaveAttribute('aria-pressed', 'true');
    for (const tab of ['调整方向', '实验依据', '优势对照', '路线叠合', '三维全景']) {
      await click(page, tab);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      ).toBeLessThanOrEqual(1);
    }
  }
});
