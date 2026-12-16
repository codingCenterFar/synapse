import { test, expect, type Page } from '@playwright/test';

const dock = (page: Page) => page.locator('#assistant-panel');
const turn = (page: Page) => dock(page).locator('.ai-turn').last();
const askbox = (page: Page) => dock(page).getByRole('textbox', { name: '向研究助理提问' });
const button = (page: Page, name: string | RegExp) =>
  dock(page).getByRole('button', { name, exact: typeof name === 'string' });
const launch = (page: Page) => page.getByRole('button', { name: '打开研究助理' }).click();
const choice = (page: Page, name: string | RegExp) =>
  turn(page)
    .locator('.ai-actions')
    .getByRole('button', { name, exact: typeof name === 'string' })
    .click();
async function ask(page: Page, q: string) {
  await askbox(page).fill(q);
  await askbox(page).press('Enter');
  await expect(turn(page).locator('.ai-question')).toHaveText(q);
  await expect(turn(page).locator('.ai-answer')).toBeVisible();
}
async function confirm(page: Page, name: string | RegExp) {
  await choice(page, name);
  await button(page, '确认执行').click();
}
const batches = (page: Page) =>
  page.evaluate(() =>
    Object.keys(localStorage)
      .filter((k) => k.startsWith('synapse.inference.batch.v1:'))
      .map((k) => JSON.parse(localStorage[k])),
  );
const onScreen = (page: Page) =>
  page.evaluate(
    () =>
      document.documentElement.scrollWidth <= innerWidth &&
      [...document.querySelectorAll('.ai-flow,.ai-context,.ai-composer,.studio-topbar')].every(
        (e) => e.scrollWidth <= e.clientWidth + 1,
      ),
  );
test('conversational handoff, change candidate, explicitly adopt and trace a material to its parameter', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/#editor');
  await expect(page.getByText('编辑器就绪')).toBeVisible();
  await page.keyboard.press('Control+/');
  await expect(dock(page)).toContainText('阿司匹林');
  await button(page, '找出最短路线，带我建实验草稿').click();
  await expect(turn(page).locator('[aria-current=step]')).toContainText('获取候选');
  await choice(page, '开始逆合成推理');
  expect(await batches(page)).toEqual([]);
  await button(page, '确认执行').click();
  await expect(turn(page)).toContainText('步数最少');
  await expect(turn(page)).toContainText('直接乙酰化路线');
  await ask(page, '比较第一条和第三条路线');
  await expect(turn(page)).toContainText('步数相差 2 步');
  await ask(page, '那第三条呢？');
  await expect(turn(page)).toContainText('双分支汇聚路线');
  await ask(page, '就用它');
  await choice(page, '采用「双分支汇聚路线」');
  await button(page, '取消').click();
  expect((await batches(page))[0].adoptedRouteId).toBeNull();
  await confirm(page, '采用「双分支汇聚路线」');
  await expect(turn(page)).toContainText('新建关联实验');
  const [batch] = await batches(page);
  expect(batch.adoptedRouteId).toBe(batch.result.routes.find((r: { steps: number }) => r.steps === 3).id);
  await confirm(page, '新建实验草稿');
  await expect(page.locator('.wf-route-context')).toContainText('双分支汇聚路线');
  await expect(turn(page)).toContainText(batch.id.slice(0, 8));
  await button(page, '载入纯化参考流程').click();
  await confirm(page, '载入参考流程');
  await expect(turn(page)).toContainText('流程与参数检查');
  await page.getByRole('button', { name: '流程图', exact: true }).click();
  await expect(page.locator('.wf-canvas .react-flow__node')).toHaveCount(7);
  await ask(page, '哪些物料还要核对？');
  await choice(page, '物料核对');
  const filter = page.locator('.exp-material-card').filter({ hasText: 'MI251106000003' });
  await expect(filter).toBeVisible();
  await expect(turn(page).locator('.ai-rows dd')).toHaveCount(3);
  await filter.getByRole('button', { name: '问这项物料' }).click();
  await expect(askbox(page)).toHaveValue(/MI251106000003/);
  await askbox(page).press('Enter');
  await expect(turn(page)).toContainText('需求未填写');
  await choice(page, /定位.*参数/);
  await expect(page.getByRole('spinbutton', { name: '滤膜用量', exact: true })).toBeFocused();
  await expect(dock(page)).toHaveCount(0);
  expect(errors).toEqual([]);
});
test('a changed object invalidates confirmation, tab memory restores only text and is deletable', async ({
  page,
}) => {
  await page.goto('/#editor');
  await page.getByRole('tab', { name: 'SMILES', exact: true }).click();
  await page.getByRole('button', { name: '问当前分子' }).click();
  await expect(askbox(page)).toHaveValue('解读当前分子');
  await askbox(page).press('Enter');
  await choice(page, '开始逆合成推理');
  await page.getByLabel('SMILES / Reaction SMILES', { exact: true }).fill('c1ccccc1');
  await expect(button(page, '确认执行')).toHaveCount(0);
  await expect(turn(page)).toContainText('页面对象已变化');
  await expect(dock(page).locator('.ai-context')).toContainText('C₆H₆');
  expect(await batches(page)).toEqual([]);
  await ask(page, '当前分子是什么？');
  await expect(turn(page)).toContainText('C₆H₆');
  await page.reload();
  await launch(page);
  await expect(turn(page)).toContainText('C₆H₆');
  await expect(dock(page).locator('.ai-actions')).toHaveCount(0);
  await button(page, '新对话').click();
  await expect(dock(page).locator('.ai-turn')).toHaveCount(0);
  await button(page, '查看对话历史').click();
  await dock(page).locator('.ai-trash').last().click();
  await button(page, '确认删除').click();
  await expect(dock(page).locator('.ai-thread')).toHaveCount(1);
  expect(await page.evaluate(() => sessionStorage.getItem('synapse.assistant.tab.v1'))).not.toContain('C₆H₆');
});
test('counterfactual preview uses the solver and conversation follows workspace changes', async ({ page }) => {
  await page.goto('/#strategy');
  const metric = page.locator('.sim-totals strong').nth(2);
  await expect(metric).toHaveText('81 种');
  await launch(page);
  await ask(page, '如果乙酸酐不能外购呢？');
  await expect(turn(page)).toContainText('81 种变为 6 种');
  await expect(metric).toHaveText('81 种');
  await confirm(page, '应用到当前推演');
  await expect(metric).toHaveText('6 种');
  await expect(turn(page)).toContainText('推演结果');
  await ask(page, '那全程排除它呢？');
  await expect(turn(page)).toContainText('6 种变为 0 种');
  await expect(metric).toHaveText('6 种');
  await confirm(page, '应用到当前推演');
  await expect(metric).toHaveText('0 种');
  await expect(turn(page)).toContainText('未能覆盖所有目标');
  await ask(page, '打开分子设计');
  await choice(page, '打开分子设计');
  await expect(dock(page).locator('.ai-context')).toContainText('阿司匹林');
  await expect(dock(page)).toContainText('81 种变为 6 种');
  expect(await onScreen(page)).toBe(true);
});
test('narrow modal, keyboard controls, offline mode and history remain accessible', async ({ page }) => {
  await page.route('**/__synapse/assistant', (route) => route.fulfill({ status: 503, body: 'offline' }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#strategy');
  await expect(page.locator('.sim-hub strong')).toHaveText('乙酸酐');
  await launch(page);
  await expect(page.getByRole('dialog', { name: '研究助理' })).toBeVisible();
  await expect(dock(page)).toContainText('仅本地工具');
  await askbox(page).fill('第一行');
  await askbox(page).press('Shift+Enter');
  await expect(askbox(page)).toHaveValue('第一行\n');
  await ask(page, '能帮我想一个研究报告的标题吗？');
  await expect(turn(page)).toContainText('本机模型不可用');
  await ask(page, '如果它不能外购呢？');
  await expect(turn(page)).toContainText('81 种变为 6 种');
  for (const width of [320, 390, 720, 810, 960, 1200]) {
    await page.setViewportSize({ width, height: 844 });
    await expect.poll(() => onScreen(page)).toBe(true);
  }
  await choice(page, '应用到当前推演');
  await page.keyboard.press('Escape');
  await expect(button(page, '确认执行')).toHaveCount(0);
  await expect(dock(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dock(page)).toHaveCount(0);
  await expect(page.locator('.sim-totals strong').nth(2)).toHaveText('81 种');
});
test('3D tools read actual atoms and place the measured distance on the active conformer', async ({ page }) => {
  await page.goto('/#editor');
  const oxygen = page.getByRole('button', { name: '高亮元素 O', exact: true });
  await expect(oxygen).toBeVisible();
  await launch(page);
  await ask(page, '高亮氧原子');
  await expect(turn(page)).toContainText('4 个原子');
  await choice(page, '高亮全部 O 原子');
  await expect(oxygen).toHaveAttribute('aria-pressed', 'true');
  await ask(page, '测量 1 号和 5 号原子的距离');
  const distance = (await turn(page).locator('h3').innerText()).split(' · ')[1];
  expect(distance).toMatch(/^\d+\.\d\d Å$/);
  await choice(page, '标出这段距离');
  await expect(page.locator('.spatial-caption strong')).toHaveText(distance);
  await expect(oxygen).toHaveAttribute('aria-pressed', 'false');
  await page.getByRole('button', { name: '展开三维观察器' }).click();
  await page.getByRole('button', { name: '向研究助理询问当前构象' }).click();
  await expect(askbox(page)).toHaveValue('解读所选原子和测距');
  await askbox(page).press('Enter');
  await expect(turn(page).locator('h3')).toContainText(distance);
  await ask(page, '什么是构象？');
  await expect(turn(page).locator('a')).toHaveAttribute('href', 'https://goldbook.iupac.org/terms/view/C01258');
  await ask(page, '测距 1 和 30000');
  await expect(turn(page)).toContainText('请指定两个不同的原子');
  await expect(turn(page).locator('.ai-actions')).toHaveCount(0);
  await expect(page.locator('.spatial-caption strong')).toHaveText(distance);
});
test('quick tools preserve unfinished messages, follow live elements and support keyboard navigation', async ({
  page,
}) => {
  await page.goto('/#editor');
  await expect(page.getByText('编辑器就绪')).toBeVisible();
  await launch(page);
  await button(page, '在模型中高亮 O').click();
  await expect(page.getByRole('button', { name: '高亮元素 O', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await askbox(page).fill('这条消息还没写完');
  await page.getByRole('button', { name: '问当前分子' }).click();
  await expect(askbox(page)).toHaveValue('这条消息还没写完');
  await dock(page).locator('.ai-inline button').first().click();
  await expect(turn(page)).toContainText('结构摘要');
  await expect(askbox(page)).toHaveValue('这条消息还没写完');
  await askbox(page).fill('/');
  await expect(dock(page).getByRole('listbox')).toBeVisible();
  await askbox(page).press('ArrowDown');
  await expect(dock(page).locator('[role=option][aria-selected=true]')).toContainText('构象测距');
  await askbox(page).press('Enter');
  await expect(turn(page)).toContainText('在三维模型中测距');
  await button(page, '展开对话').click();
  await expect(page.getByRole('dialog', { name: '研究助理' })).toBeVisible();
  await button(page, '快捷提问').click();
  await page.keyboard.press('Escape');
  await expect(dock(page).getByRole('listbox')).toHaveCount(0);
  await button(page, '恢复侧栏').click();
  await expect(askbox(page)).toHaveValue('');
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(dock(page).getByLabel('回答模式')).toBeVisible();
  await button(page, '快捷提问').click();
  await expect(dock(page).getByRole('option').first()).toBeInViewport();
  await expect(button(page, '发送问题')).toBeInViewport();
});
test('filtered route numbers follow the actual list and invalidate old confirmations', async ({ page }) => {
  await page.goto('/#editor');
  await page.getByRole('tab', { name: 'SMILES', exact: true }).click();
  await page.getByRole('button', { name: '开始逆合成推理', exact: true }).click();
  const search = page.getByLabel('搜索候选路线');
  await expect(search).toBeVisible();
  await launch(page);
  await ask(page, '采用第一条路线');
  await choice(page, '采用「直接乙酰化路线」');
  await search.fill('汇聚');
  await expect(button(page, '确认执行')).toHaveCount(0);
  await ask(page, '采用第一条路线');
  await expect(turn(page).locator('h3')).toContainText('双分支汇聚路线');
  await confirm(page, '采用「双分支汇聚路线」');
  await expect(turn(page)).toContainText('新建关联实验');
  await expect(search).toHaveValue('汇聚');
  expect((await batches(page))[0].adoptedRouteId).toContain('aspirin');
  await ask(page, '列出全批次候选路线');
  await expect(turn(page).locator('dl dd')).toHaveCount(3);
  await expect(search).toHaveValue('汇聚');
});

test('the conversation selects the 3D station and returns to the diagram without changing draft data', async ({
  page,
}) => {
  await page.goto('/#workflow');
  await page.getByRole('button', { name: '应用用户示例', exact: true }).click();
  await page.getByRole('button', { name: '流程图', exact: true }).click();
  const draft = () => page.evaluate(() => localStorage.getItem('synapse.experiment.drafts.v1'));
  const saved = await draft();
  expect(saved).toBeTruthy();
  await launch(page);
  await ask(page, '在三维实验台查看过滤');
  await choice(page, '过滤');
  await expect(page.getByRole('button', { name: '定位设备 2 过滤', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(turn(page).locator('h3')).toHaveText('过滤');
  await expect(page.locator('.wf-selected-hero h3')).toHaveText('过滤');
  await ask(page, '在三维实验台选择操作');
  await choice(page, '干燥实验');
  await expect(turn(page).locator('h3')).toHaveText('干燥实验');
  await expect(page.locator('.wf-selected-hero h3')).toHaveText('干燥实验');
  await choice(page, '返回流程图');
  await expect(page.getByRole('button', { name: '流程图', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(await draft()).toBe(saved);
});
