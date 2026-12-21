import { test, expect, type Page } from '@playwright/test';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const desk = (page: Page) => page.locator('#assistant-panel');
const change = (page: Page) => desk(page).locator('#fa-prompt');
const confirm = (page: Page) => button(page, '确认提交到草稿');
const resume = (page: Page) => button(page, '返回修改预览');
const drafts = (page: Page) => page.evaluate(() => localStorage.getItem('synapse.experiment.drafts.v1'));
const form = (page: Page, name: string) => page.getByRole('spinbutton', { name, exact: true });
async function send(page: Page, text: string) {
  const box = desk(page).getByRole('textbox', { name: '向研究助理提问' });
  await box.fill(text);
  await box.press('Enter');
}
async function propose(page: Page, text: string) {
  await change(page).fill(text);
  await change(page).press('Enter');
  await expect(confirm(page)).toBeEnabled();
}
async function basic(page: Page) {
  await page.goto('/#workflow');
  await page
    .getByRole('navigation', { name: '实验创建步骤' })
    .getByRole('button', { name: /实验基本信息/ })
    .click();
  await button(page, '智能填表').click();
}
test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 900 });
});

test('pending proposal survives chat, a follow-up assignment and closing the assistant without disclosing its contents', async ({
  page,
}) => {
  const sent: string[] = [];
  await page.route('**/__synapse/assistant', (route) => {
    if (route.request().method() === 'POST') {
      sent.push(route.request().postData() ?? '');
      return route.fulfill({
        headers: { 'x-synapse-llm': 'compatible' },
        contentType: 'application/x-ndjson',
        body: '{"type":"delta","text":"已回答"}\n{"type":"done","text":""}\n',
      });
    }
    return route.fulfill({
      json: { available: true, provider: 'compatible', local: false, model: 'lab-test' },
    });
  });
  await basic(page);
  await propose(page, '实验名称是测试草案，负责人改为测试员甲，所属项目代号Q');
  await page.keyboard.press('Escape');
  await expect(resume(page)).toBeVisible();
  await resume(page).click();
  await page.getByLabel('采用所属项目').uncheck();
  await change(page).fill('备注：尚未写完');
  await change(page).press('Escape');
  await expect(resume(page)).toBeVisible();
  await send(page, '这些修改会影响什么？');
  await expect(desk(page).locator('.ai-turn').last()).toContainText('测试员甲');
  await expect(desk(page).locator('.ai-turn').last()).not.toContainText('代号Q');
  expect(sent).toEqual([]);
  await send(page, '负责人改为测试员乙');
  await expect(change(page)).toHaveValue('备注：尚未写完');
  await expect(formRows(page)).toContainText(['测试草案', '测试员乙', '代号Q']);
  await expect(page.getByLabel('采用所属项目')).not.toBeChecked();
  await expect(confirm(page)).toBeDisabled();
  await change(page).press('Enter');
  await expect(confirm(page)).toBeEnabled();
  await button(page, '关闭研究助理').click();
  await button(page, '打开研究助理').click();
  await resume(page).click();
  await expect(formRows(page)).toHaveCount(4);
  await expect(page.getByLabel('采用所属项目')).not.toBeChecked();
  await button(page, '询问修改影响').click();
  await expect(desk(page).locator('.ai-turn').last()).toContainText('尚未写完');
  expect(await drafts(page)).toBeNull();
  await page.getByRole('combobox', { name: '回答模式' }).selectOption('chat');
  await send(page, '你好');
  await expect(desk(page).locator('.ai-turn').last()).toContainText('已回答');
  expect(sent).toHaveLength(1);
  expect(sent[0]).not.toMatch(/测试草案|尚未写完|测试员甲|测试员乙|代号Q/);
  expect(await page.evaluate(() => sessionStorage.getItem('synapse.assistant.tab.v1'))).not.toMatch(
    /测试草案|尚未写完|测试员甲|测试员乙|代号Q/,
  );
  await resume(page).click();
  await button(page, '取消修改').click();
  await expect(resume(page)).toHaveCount(0);
  await page.locator('.fa-open').click();
  await expect(formRows(page)).toHaveCount(0);
  expect(await drafts(page)).toBeNull();
});
const formRows = (page: Page) => desk(page).locator('.fa-change');

test('equipment close-up can preview and apply parameter proposals across surfaces', async ({ page }) => {
  await page.goto('/#workflow');
  await button(page, '应用用户示例').click();
  await expect(form(page, '进样量')).toHaveValue('15');
  const before = await drafts(page);
  await button(page, '科研空间').click();
  await button(page, '聚焦设备').click();
  await expect(page.locator('.research-space')).toHaveAttribute('data-level', 'equipment');
  await button(page, '智能填参').click();
  await propose(page, '进样量改为17 mL，进样流速改为14 mL/min');
  await expect(page.locator('.rs-device-readout')).toContainText('2 项待确认');
  await button(page, '定位原字段 进样量').click();
  await expect(page.locator('.rs-device-readout')).toContainText('17');
  await button(page, '询问修改影响').click();
  await expect(desk(page).locator('.ai-turn').last()).toContainText('可一次撤销');
  await resume(page).click();
  await page.getByLabel('采用进样流速').uncheck();
  await button(page, '编辑操作').click();
  await expect(page).toHaveURL(/#workflow$/);
  await expect(confirm(page)).toBeVisible();
  await expect(page.getByLabel('采用进样流速')).not.toBeChecked();
  await expect(form(page, '进样量')).toHaveValue('15');
  await button(page, '定位原字段 进样量').click();
  await expect(page.locator('.fa-change[data-active=true]')).toContainText('进样量');
  expect(await drafts(page)).toBe(before);
  await confirm(page).click();
  await expect(form(page, '进样量')).toHaveValue('17');
  await expect(form(page, '进样流速')).toHaveValue('12');
  await expect(desk(page).locator('.ai-receipt').last()).toContainText('已写入');
  await expect(resume(page)).toHaveCount(0);
});

test('typing a direct command in the equipment view never writes before confirmation', async ({ page }) => {
  await page.goto('/#workflow');
  await button(page, '应用用户示例').click();
  await expect(form(page, '进样量')).toHaveValue('15');
  const before = await drafts(page);
  await button(page, '科研空间').click();
  await button(page, '聚焦设备').click();
  await expect(button(page, '智能填参')).toBeVisible();
  await button(page, '打开研究助理').click();
  await send(page, '进样量改为17 mL');
  await expect(confirm(page)).toBeEnabled();
  expect(await drafts(page)).toBe(before);
  await confirm(page).click();
  await expect(desk(page).locator('.ai-receipt').last()).toContainText('已写入');
  await expect(page.locator('.research-space')).toHaveAttribute('data-level', 'equipment');
  await button(page, '关闭研究助理').click();
  await button(page, '编辑操作').click();
  await expect(form(page, '进样量')).toHaveValue('17');
});

test('compact preview retains unsent fields and does not offer a stale submission', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await basic(page);
  await propose(page, '实验名称改为移动复核，负责人王工');
  await page.getByLabel('采用负责人').uncheck();
  await change(page).fill('项目：移动设备');
  await page.keyboard.press('Escape');
  await expect(resume(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(desk(page)).toHaveCount(0);
  await button(page, '智能填表').click();
  await expect(change(page)).toHaveValue('项目：移动设备');
  await expect(page.getByLabel('采用负责人')).not.toBeChecked();
  await expect(page.locator('.fa-pane')).toBeVisible();
  expect(
    await page.locator('.fa-scroll').evaluate((node) => node.scrollWidth - node.clientWidth),
  ).toBeLessThanOrEqual(1);
  await button(page, '关闭研究助理').click();
  await page.locator('#experiment-name').fill('手动编辑的新版本');
  await button(page, '打开研究助理').click();
  await expect(resume(page)).toHaveCount(0);
  await expect(confirm(page)).toHaveCount(0);
  await page.locator('.fa-open').click();
  await expect(formRows(page)).toHaveCount(0);
});

test('from materials via a close-up the top navigation can restore the same parameter preview', async ({
  page,
}) => {
  await page.goto('/#workflow');
  await button(page, '应用用户示例').click();
  await expect(form(page, '进样量')).toHaveValue('15');
  await button(page, '下一步：物料核对').click();
  await page.getByRole('searchbox', { name: '搜索物料名称或编码' }).fill('MI251000000004');
  await button(page, '科研空间').click();
  await button(page, '聚焦设备').click();
  await button(page, '智能填参').click();
  await propose(page, '进样量改为17 mL');
  await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '实验编排' }).click();
  await expect(page.getByRole('searchbox', { name: '搜索物料名称或编码' })).toHaveValue('MI251000000004');
  await expect(confirm(page)).toHaveCount(0);
  await resume(page).click();
  await expect(confirm(page)).toBeEnabled();
  await expect(form(page, '进样量')).toHaveValue('15');
  await expect(formRows(page)).toContainText('17 mL');
  await button(page, '取消修改').click();
  await expect(form(page, '进样量')).toHaveValue('15');
});
