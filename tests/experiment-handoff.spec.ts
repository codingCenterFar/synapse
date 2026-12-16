import { expect, test, type FileChooser, type Page, type TestInfo } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { EXAMPLES } from '../src/data/examples';

const DRAFTS_KEY = 'synapse.experiment.drafts.v1';

const steps = (page: Page) => page.getByRole('navigation', { name: '实验创建步骤' });
const desiccant = (page: Page) => page.locator('.exp-material-card').filter({ hasText: 'MI251000000004' });
const available = (page: Page) => page.getByRole('spinbutton', { name: '可用量：MI251000000004', exact: true });
const owner = (page: Page) => page.getByLabel(/负责人/);
const workflowName = (page: Page) => page.getByRole('textbox', { name: '流程名称', exact: true });
const storedDrafts = (page: Page) => page.evaluate((key) => localStorage.getItem(key), DRAFTS_KEY);

async function downloadDraft(page: Page, testInfo: TestInfo, filename: string) {
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出实验草稿', exact: true }).first().click();
  const path = testInfo.outputPath(filename);
  await (await pending).saveAs(path);
  return { path, data: JSON.parse(await readFile(path, 'utf8')) };
}

async function importDraft(page: Page, file: Parameters<FileChooser['setFiles']>[0]) {
  const pending = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '导入', exact: true }).click();
  await (await pending).setFiles(file);
}

test('export a linked experiment, restore it in a fresh browser and keep it on invalid import', async ({ page, browser }, testInfo) => {
  const aspirin = EXAMPLES.find((example) => example.id === 'aspirin')!;
  await page.goto('/#editor');
  await page.getByRole('tab', { name: 'SMILES', exact: true }).click();
  await page.getByLabel('SMILES / Reaction SMILES', { exact: true }).fill(aspirin.smiles);
  await page.getByRole('button', { name: /开始逆合成推理/ }).click();
  await page.getByRole('button', { name: '采用此路线', exact: true }).click();
  await page.getByRole('button', { name: '为该路线新建实验', exact: true }).click();
  await expect(page.getByRole('region', { name: '实验创建向导' })).toBeVisible();

  await steps(page).getByRole('button', { name: /实验基本信息/ }).click();
  await page.getByLabel(/实验名称/).fill('阿司匹林交接草稿');
  await owner(page).fill('实验负责人 A');
  await page.getByLabel(/所属项目/).fill('DEMO-HANDOFF');
  await page.getByRole('button', { name: '下一步：设置参数', exact: true }).click();
  await page.getByRole('button', { name: '流程模板', exact: true }).click();
  await page.locator('.wf-template-card').filter({ hasText: '参考图 · 纯化流程' }).click();
  await page.getByRole('button', { name: '应用模板', exact: true }).click();
  await expect(workflowName(page)).toHaveValue('阿司匹林交接草稿');
  await page.getByRole('button', { name: '流程图', exact: true }).click();
  await page.locator('.wf-canvas .wf-node').filter({ hasText: '干燥实验' }).click();
  await page.getByRole('spinbutton', { name: '干燥剂用量', exact: true }).fill('8');
  await page.getByRole('button', { name: '下一步：物料核对', exact: true }).click();
  await available(page).fill('2');
  await desiccant(page).getByText('查看需求来源与核对备注', { exact: true }).click();
  await page.getByLabel('核对来源说明：MI251000000004', { exact: true }).fill('交接库位 A-3');
  await expect(desiccant(page).locator('.exp-material-result')).toContainText('补齐 6 g');

  const { path, data } = await downloadDraft(page, testInfo, 'source-experiment.json');
  expect(data.workflow.route.target.name).toBe(aspirin.name);
  expect(data.workflow.route.provenance).toMatchObject({ source: 'demo' });
  expect(data.workflow.route.provenance.batchId).toBeTruthy();
  expect(data.workflow.nodes).toHaveLength(7);
  expect(data.workflow.edges).toHaveLength(4);
  expect(data.metadata.owner).toBe('实验负责人 A');

  const freshContext = await browser.newContext({ acceptDownloads: true });
  try {
    const fresh = await freshContext.newPage();
    const browserErrors: string[] = [];
    fresh.on('pageerror', (error) => browserErrors.push(error.message));
    await fresh.goto(new URL('/#workflow', page.url()).href);
    expect(await storedDrafts(fresh)).toBeNull();
    await importDraft(fresh, path);
    await expect(workflowName(fresh)).toHaveValue('阿司匹林交接草稿');
    await expect(fresh.locator('.wf-route-context')).toContainText(aspirin.name);
    await fresh.getByRole('button', { name: '流程图', exact: true }).click();
    await expect(fresh.locator('.wf-canvas .react-flow__node')).toHaveCount(7);
    await expect(fresh.locator('.wf-canvas .react-flow__edge')).toHaveCount(4);
    await steps(fresh).getByRole('button', { name: /物料核对与补料建议/ }).click();
    await expect(available(fresh)).toHaveValue('2');
    await expect(desiccant(fresh).locator('.exp-material-demand')).toContainText('8 g');
    await expect(desiccant(fresh).locator('.exp-material-result')).toContainText('补齐 6 g');
    await desiccant(fresh).getByText('查看需求来源与核对备注', { exact: true }).click();
    await expect(fresh.getByLabel('核对来源说明：MI251000000004', { exact: true })).toHaveValue('交接库位 A-3');

    const { data: roundTrip } = await downloadDraft(fresh, testInfo, 'restored-experiment.json');
    expect(roundTrip.metadata).toEqual(data.metadata);
    expect(roundTrip.workflow.nodes).toEqual(data.workflow.nodes);
    expect(roundTrip.workflow.edges).toEqual(data.workflow.edges);
    expect(roundTrip.workflow.route).toEqual(data.workflow.route);
    expect(roundTrip.stocks).toEqual(data.stocks);
    expect(roundTrip.validation.issues).toEqual(data.validation.issues);
    expect(roundTrip.validation.executionReady).toBe(false);
    await fresh.screenshot({ path: testInfo.outputPath('restored-material-review.png'), fullPage: true });
    await fresh.getByRole('button', { name: '返回设置参数', exact: true }).click();

    const persisted = await storedDrafts(fresh);
    const corrupt = {
      ...data,
      workflow: { ...data.workflow, edges: [{ id: 'broken', source: 'missing', target: 'missing' }] },
    };
    await importDraft(fresh, { name: 'damaged.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(corrupt)) });
    await expect(fresh.getByRole('status').filter({ hasText: '不存在的节点' })).toBeVisible();
    expect(await storedDrafts(fresh)).toBe(persisted);

    await fresh.evaluate((key) => {
      const setItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (entry, value) {
        if (this === localStorage && entry === key) throw new DOMException('Test localStorage quota', 'QuotaExceededError');
        setItem.call(this, entry, value);
      };
    }, DRAFTS_KEY);
    await importDraft(fresh, path);
    await expect(fresh.getByRole('status').filter({ hasText: /存储空间不足|存储已满|存储失败/ })).toBeVisible();
    expect(await storedDrafts(fresh)).toBe(persisted);
    await expect(workflowName(fresh)).toHaveValue('阿司匹林交接草稿');
    await fresh.reload();
    await expect(workflowName(fresh)).toHaveValue('阿司匹林交接草稿');
    await steps(fresh).getByRole('button', { name: /实验基本信息/ }).click();
    await expect(owner(fresh)).toHaveValue('实验负责人 A');
    await expect(fresh.getByLabel(/所属项目/)).toHaveValue('DEMO-HANDOFF');
    expect(browserErrors).toEqual([]);
  } finally {
    await freshContext.close();
  }
});
