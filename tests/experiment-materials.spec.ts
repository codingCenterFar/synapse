import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('experiment-materials-started')) {
      localStorage.clear(); sessionStorage.setItem('experiment-materials-started', 'yes');
    }
  });
});
const library = (page: import('@playwright/test').Page) => page.evaluate(() => JSON.parse(localStorage.getItem('synapse.experiment.drafts.v1') ?? 'null'));
const draft = async (page: import('@playwright/test').Page) => {
  const { activeId, drafts } = await library(page);
  return drafts.find(({ document }: { document: { id: string } }) => document.id === activeId).document;
};
const stepButton = (page: import('@playwright/test').Page, name: RegExp) => page.getByRole('navigation', { name: '实验创建步骤' }).getByRole('button', { name });

test('experiment metadata, explicit demands, manual stock, live changes, persistence and export', async ({ page }, testInfo) => {
  const browserErrors: string[] = []; page.on('pageerror', (error) => browserErrors.push(error.message));
  await page.goto('/#workflow');
  await expect(page.getByRole('region', { name: '实验创建向导' })).toBeVisible();
  await expect(page.getByRole('region', { name: '实验流程设计器' })).toBeVisible();
  await stepButton(page, /物料核对与补料建议/).click();
  await expect(page.getByRole('region', { name: '流程结构与参数检查' })).toContainText('实验名称尚未完成');
  await stepButton(page, /实验基本信息/).click();
  await page.getByLabel('实验名称', { exact: false }).fill('实验信息 A');
  await page.getByLabel('负责人', { exact: false }).fill('负责人 A');
  await page.getByLabel('所属项目', { exact: false }).fill('PROJECT-A');
  await page.getByLabel('实验目的', { exact: false }).fill('验证基本信息与流程的关联');
  await page.getByRole('button', { name: '下一步：设置参数', exact: true }).click();
  const firstId = (await draft(page)).id;
  await expect(page.getByRole('textbox', { name: '流程名称', exact: true })).toHaveValue('实验信息 A');
  await page.getByRole('button', { name: '应用用户示例', exact: true }).click();
  await page.getByRole('button', { name: '流程图', exact: true }).click();
  await expect(page.locator('.wf-canvas .wf-node')).toHaveCount(3);
  expect((await draft(page)).id).toBe(firstId);
  await stepButton(page, /实验基本信息/).click();
  await expect(page.getByLabel('负责人', { exact: false })).toHaveValue('负责人 A');
  await page.getByLabel('实验名称', { exact: false }).fill('物料核对实验');
  await page.getByLabel('负责人', { exact: false }).fill('核对者 B');
  await page.getByLabel('所属项目', { exact: false }).fill('LAB-MATERIAL');
  await page.getByRole('button', { name: '下一步：设置参数', exact: true }).click();
  await page.getByRole('button', { name: '下一步：物料核对', exact: true }).click();
  await expect(page.locator('.exp-material-card')).toHaveCount(3);
  await expect(page.locator('.exp-inventory-note')).toContainText('尚未连接实时库存');
  const desiccant = page.locator('.exp-material-card').filter({ hasText: 'MI251000000004' });
  const filter = page.locator('.exp-material-card').filter({ hasText: 'MI251106000003' });
  await expect(desiccant.locator('.exp-material-status')).toHaveText('待核对');
  await expect(desiccant.locator('.exp-material-demand')).toContainText('5 g');
  await expect(filter.locator('.exp-material-status')).toHaveText('需求未填写');
  const available = page.getByRole('spinbutton', { name: '可用量：MI251000000004', exact: true });
  const unit = page.getByRole('textbox', { name: '可用量单位：MI251000000004', exact: true });
  await available.fill('2');
  await unit.fill('mg');
  await expect(desiccant.locator('.exp-material-status')).toHaveText('单位不匹配');
  await unit.fill('g');
  await expect(desiccant.locator('.exp-material-result')).toContainText('补齐 3 g');
  await page.getByRole('button', { name: '返回设置参数', exact: true }).click();
  await page.getByRole('button', { name: '流程图', exact: true }).click();
  await page.locator('.wf-canvas .wf-node').filter({ hasText: '干燥实验' }).click();
  await page.getByRole('spinbutton', { name: '干燥剂用量', exact: true }).fill('8');
  await page.getByRole('button', { name: '下一步：物料核对', exact: true }).click();
  await expect(desiccant.locator('.exp-material-demand')).toContainText('8 g');
  await expect(desiccant.locator('.exp-material-result')).toContainText('补齐 6 g');
  await page.screenshot({ path: testInfo.outputPath('materials-dark.png'), fullPage: true });
  await page.reload();
  await expect(page.getByRole('textbox', { name: '流程名称', exact: true })).toHaveValue('物料核对实验');
  await stepButton(page, /实验基本信息/).click();
  await expect(page.getByLabel('负责人', { exact: false })).toHaveValue('核对者 B');
  await expect(page.getByLabel('所属项目', { exact: false })).toHaveValue('LAB-MATERIAL');
  await stepButton(page, /物料核对与补料建议/).click();
  await expect(available).toHaveValue('2'); await expect(unit).toHaveValue('g');
  await expect(desiccant.locator('.exp-material-result')).toContainText('补齐 6 g');
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出实验草稿', exact: true }).first().click();
  const download = await downloaded; const path = await download.path(); expect(path).toBeTruthy();
  const exported = JSON.parse(await readFile(path!, 'utf8'));
  expect(exported.type).toBe('synapse-experiment-draft'); expect(exported.workflow.schemaVersion).toBe(2);
  expect(exported.metadata.name).toBe('物料核对实验'); expect(exported.metadata.owner).toBe('核对者 B');
  expect(exported.inventoryConnection).toBe('none'); expect(exported.validation.executionReady).toBe(false);
  expect(exported.materials.find((item: any) => item.demand.code === 'MI251000000004').assessment.deficit).toBe(6);
  expect(exported.materials.find((item: any) => item.demand.code === 'MI251106000003').assessment.deficit).toBeNull();
  // A new experiment from the same template starts with no owner or stock record.
  await page.getByRole('button', { name: '返回设置参数', exact: true }).click();
  await page.getByRole('button', { name: '流程模板', exact: true }).click();
  await page.locator('.wf-template-card').filter({ hasText: '用户子操作示例' }).click();
  await page.getByRole('button', { name: '从模板新建', exact: true }).click();
  await page.getByRole('button', { name: '流程图', exact: true }).click();
  await expect(page.locator('.wf-canvas .wf-node')).toHaveCount(3);
  const secondId = (await draft(page)).id;
  expect(secondId).not.toBe(firstId);
  await stepButton(page, /实验基本信息/).click();
  await expect(page.getByLabel('负责人', { exact: false })).toHaveValue('');
  await page.getByLabel('实验名称', { exact: false }).fill('独立实验 B');
  await page.getByLabel('负责人', { exact: false }).fill('负责人 C');
  await page.getByRole('button', { name: '下一步：设置参数', exact: true }).click();
  await stepButton(page, /物料核对与补料建议/).click();
  await expect(available).toHaveValue('');

  await page.getByRole('button', { name: '打开草稿', exact: true }).click();
  await page.getByRole('button', { name: '恢复 物料核对实验', exact: true }).click();
  await page.reload();
  await expect(page.getByRole('textbox', { name: '流程名称', exact: true })).toHaveValue('物料核对实验');
  await stepButton(page, /实验基本信息/).click();
  await expect(page.getByLabel('负责人', { exact: false })).toHaveValue('核对者 B');
  await stepButton(page, /物料核对与补料建议/).click();
  await expect(available).toHaveValue('2');
  await expect(desiccant.locator('.exp-material-result')).toContainText('补齐 6 g');
  await page.getByRole('button', { name: '打开草稿', exact: true }).click();
  await page.getByRole('button', { name: '恢复 独立实验 B', exact: true }).click();
  await page.reload();
  await stepButton(page, /实验基本信息/).click();
  await expect(page.getByLabel('负责人', { exact: false })).toHaveValue('负责人 C');
  await stepButton(page, /物料核对与补料建议/).click();
  await expect(available).toHaveValue('');
  expect(browserErrors).toEqual([]);
});

test('filter and cleaning materials link to the missing parameter and recompute shortages', async ({ page }, testInfo) => {
  await page.goto('/#workflow');
  await page.getByRole('button', { name: '应用用户示例', exact: true }).click();
  const review = page.getByRole('button', { name: '下一步：物料核对', exact: true });
  await review.click();

  const filter = page.locator('.exp-material-card').filter({ hasText: 'MI251106000003' });
  const cleaner = page.locator('.exp-material-card').filter({ hasText: 'MI251119000003' });
  const fix = (card: typeof filter) => card.getByRole('button', { name: '修改需求参数', exact: true });
  await expect(filter.locator('.exp-material-status')).toHaveText('需求未填写');
  await expect(cleaner.locator('.exp-material-status')).toHaveText('需求未填写');

  await fix(filter).click();
  const filterAmount = page.getByRole('spinbutton', { name: '滤膜用量', exact: true });
  await expect(filterAmount).toBeFocused();
  await filterAmount.fill('3');
  await review.click();
  await fix(filter).click();
  const filterUnit = page.getByRole('textbox', { name: '滤膜用量单位', exact: true });
  await expect(filterUnit).toBeFocused();
  await filterUnit.fill('片');
  await review.click();
  await expect(filter.locator('.exp-material-status')).toHaveText('待核对');
  await filter.getByRole('spinbutton', { name: /可用量/ }).fill('1');
  await expect(filter.locator('.exp-material-result')).toContainText('补齐 2 片');

  await fix(cleaner).click();
  const cleanerAmount = page.getByRole('spinbutton', { name: '清洗剂用量', exact: true });
  await expect(cleanerAmount).toBeFocused();
  await cleanerAmount.fill('10');
  await page.getByRole('textbox', { name: '清洗剂用量单位', exact: true }).fill('mL');
  await review.click();
  await cleaner.getByRole('spinbutton', { name: /可用量/ }).fill('3');
  await expect(cleaner.locator('.exp-material-result')).toContainText('补齐 7 mL');
  await expect(filter.locator('.exp-material-result')).toContainText('补齐 2 片');
  await page.getByRole('region', { name: '实验物料核对' }).screenshot({ path: testInfo.outputPath('configured-materials.png') });
});

test('stock filters keep the field in focus while an edit moves the material to a new group', async ({ page }) => {
  await page.goto('/#workflow');
  await page.getByRole('button', { name: '应用用户示例', exact: true }).click();
  await page.getByRole('button', { name: '下一步：物料核对', exact: true }).click();
  const filters = page.getByRole('group', { name: '筛选物料' });
  await filters.getByRole('button', { name: /待确认/ }).click();
  const available = page.getByRole('spinbutton', { name: '可用量：MI251000000004', exact: true });
  await available.fill('2');
  await expect(available).toBeFocused();
  await expect(filters.getByRole('button', { name: /需补料/ })).toContainText('1');
  await available.fill('20');
  await expect(available).toBeFocused();
  await available.blur();
  await expect(available).toHaveCount(0);
  await filters.getByRole('button', { name: /数量满足/ }).click();
  await expect(available).toHaveValue('20');
  await expect(page.locator('.exp-material-card')).toHaveCount(1);
});

test('opens a previously saved experiment when a quota error prevents saving new edits', async ({ page }) => {
  await page.goto('/#workflow');
  const name = page.getByRole('textbox', { name: '流程名称', exact: true });
  await name.fill('容量验收 A');
  await page.getByRole('button', { name: '新建实验', exact: true }).click();
  await name.fill('容量验收 B');
  await page.evaluate(() => {
    const save = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'synapse.experiment.drafts.v1') throw new DOMException('test full browser storage', 'QuotaExceededError');
      return save.call(this, key, value);
    };
  });
  await name.fill('未保存的编辑');
  await expect(page.getByRole('alert')).toContainText('本地存储空间不足');
  await page.getByRole('button', { name: '打开草稿', exact: true }).click();
  await page.getByRole('button', { name: '恢复 容量验收 A', exact: true }).click();
  await page.getByRole('button', { name: '恢复已保存草稿', exact: true }).click();
  await expect(name).toHaveValue('容量验收 A');
  await expect(page.getByRole('alert')).toContainText('已打开草稿');
  await page.reload();
  await expect(name).toHaveValue('容量验收 B');
  await page.getByRole('button', { name: '打开草稿', exact: true }).click();
  await page.getByRole('button', { name: '恢复 容量验收 A', exact: true }).click();
  await page.reload();
  await expect(name).toHaveValue('容量验收 A');
});
