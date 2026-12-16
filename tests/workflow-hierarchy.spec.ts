import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const draft = (page: Page) => page.evaluate(() => {
  const library = JSON.parse(localStorage.getItem('synapse.experiment.drafts.v1') ?? 'null');
  return library?.drafts.find(({ document }: { document: { id: string } }) => document.id === library.activeId)?.document;
});
const canvasNodes = (page: Page) => page.locator('.wf-canvas .react-flow__node');
const selectOption = async (page: Page, label: string, option: string | RegExp) => {
  await page.getByRole('combobox', { name: label, exact: true }).click();
  await page.getByRole('option', { name: option }).click();
};
const selectNode = async (page: Page, id: string) => {
  const node = page.locator(`.wf-canvas .react-flow__node[data-id="${id}"]`);
  await node.locator('.wf-node-title, .wf-group-title, .wf-boundary').first().click();
};
const fit = async (page: Page) => {
  await page.locator('.wf-canvas .react-flow__controls-fitview').click();
  await page.waitForTimeout(400);
};

test('hierarchy: platform containment, boundaries, parameters, persistence and templates', async ({ page }, testInfo) => {
  test.setTimeout(150000);
  const browserErrors: string[] = [];
  page.on('pageerror', (error) => browserErrors.push(error.message));
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('hierarchy-test-initialized')) {
      localStorage.clear(); localStorage.setItem('synapse.theme', 'dark');
      sessionStorage.setItem('hierarchy-test-initialized', 'yes');
    }
  });
  await page.goto('/#workflow');
  await expect(page.getByRole('region', { name: '实验流程设计器' })).toBeVisible();
  await page.getByRole('button', { name: '应用用户示例', exact: true }).click();
  await page.getByRole('button', { name: '流程图', exact: true }).click();
  await expect(canvasNodes(page)).toHaveCount(5);
  await expect(page.locator('.wf-canvas .react-flow__edge')).toHaveCount(0);
  await fit(page);
  let doc = await draft(page);
  expect(doc.schemaVersion).toBe(2);
  const operations = doc.nodes.filter((node: any) => node.data.kind === 'operation');
  const groups = doc.nodes.filter((node: any) => node.data.kind === 'platform');
  expect(groups).toHaveLength(2);
  expect(operations).toHaveLength(3);
  expect(operations.every((node: any) => groups.some((group: any) => group.id === node.parentId && group.data.platformId === node.data.platformId))).toBe(true);
  const cpp = operations.find((node: any) => node.data.operationCode === 'ACT-CPP-Parameters');
  const filter = operations.find((node: any) => node.data.operationCode === 'ACT-SLP-Filter');
  const drying = operations.find((node: any) => node.data.operationCode === 'ACT-SLP-Drying');
  const cppGroup = groups.find((node: any) => node.data.platformId === 2);
  const slpGroup = groups.find((node: any) => node.data.platformId === 3);

  // Moving the container moves its child in the browser while child coordinates stay relative.
  const title = page.locator(`.react-flow__node[data-id="${cppGroup.id}"] .wf-group-title`);
  const childBefore = await page.locator(`.react-flow__node[data-id="${cpp.id}"]`).boundingBox();
  const titleBox = (await title.boundingBox())!;
  await page.mouse.move(titleBox.x + titleBox.width / 2, titleBox.y + titleBox.height / 2);
  await page.mouse.down(); await page.mouse.move(titleBox.x + titleBox.width / 2 + 45, titleBox.y + titleBox.height / 2 + 30, { steps: 8 }); await page.mouse.up();
  await expect.poll(async () => (await draft(page)).nodes.find((node: any) => node.id === cppGroup.id).position.x).not.toBe(cppGroup.position.x);
  const childAfter = await page.locator(`.react-flow__node[data-id="${cpp.id}"]`).boundingBox();
  expect(childAfter!.x).toBeGreaterThan(childBefore!.x + 20);
  expect((await draft(page)).nodes.find((node: any) => node.id === cpp.id).position).toEqual(cpp.position);

  // Resize is an actual pointer interaction on the container handle.
  await selectNode(page, cppGroup.id);
  const resize = page.locator(`.react-flow__node[data-id="${cppGroup.id}"] .react-flow__resize-control.handle.bottom.right`);
  await expect(resize).toBeVisible();
  const resizeBox = (await resize.boundingBox())!;
  const widthBefore = (await draft(page)).nodes.find((node: any) => node.id === cppGroup.id).width;
  await page.mouse.move(resizeBox.x + resizeBox.width / 2, resizeBox.y + resizeBox.height / 2);
  await page.mouse.down(); await page.mouse.move(resizeBox.x + 50, resizeBox.y + 35, { steps: 8 }); await page.mouse.up();
  await expect.poll(async () => (await draft(page)).nodes.find((node: any) => node.id === cppGroup.id).width).toBeGreaterThan(widthBefore + 10);

  await page.getByRole('button', { name: '添加节点', exact: true }).click();
  await page.getByRole('button', { name: '开始节点', exact: true }).click();
  await page.getByRole('button', { name: '结束节点', exact: true }).click();
  await page.getByRole('button', { name: '流程图', exact: true }).click();
  await expect(canvasNodes(page)).toHaveCount(7);
  await page.getByRole('button', { name: '自动布局', exact: true }).click(); await fit(page);
  doc = await draft(page);
  const start = doc.nodes.find((node: any) => node.data.kind === 'start');
  const end = doc.nodes.find((node: any) => node.data.kind === 'end');
  const chain = [start, cpp, filter, drying, end];
  for (let index = 0; index < chain.length - 1; index++) {
    await selectNode(page, chain[index].id);
    await selectOption(page, '连接到下一操作', new RegExp(`^${chain[index + 1].data.operationName} ·`));
    await page.getByRole('button', { name: '连接操作', exact: true }).click();
  }
  await expect(page.locator('.wf-canvas .react-flow__edge')).toHaveCount(4);
  await page.getByRole('button', { name: '校验流程', exact: true }).click();
  await expect(page.locator('.wf-validation-pass')).toContainText('校验通过');
  await expect(page.locator('.wf-issue.error')).toHaveCount(0);

  await selectNode(page, cpp.id);
  await page.getByLabel(/进样流速/).fill('18.5');
  await selectOption(page, '过柱方法', 'ADH-GM-23208');
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await selectNode(page, cpp.id);
  await expect(page.getByRole('combobox', { name: '过柱方法', exact: true })).toContainText('Adh-gm-28759');
  await page.getByRole('button', { name: '重做', exact: true }).click();
  await selectNode(page, cpp.id);
  await expect(page.getByLabel(/进样流速/)).toHaveValue('18.5');
  await expect(page.getByRole('combobox', { name: '过柱方法', exact: true })).toContainText('ADH-GM-23208');
  // The reparent menu only exposes matching container types.
  await page.getByRole('combobox', { name: '所属平台容器', exact: true }).click();
  await expect(page.getByRole('option', { name: /固液提纯/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await selectNode(page, filter.id);
  await page.getByLabel(/物料名称/).first().fill('层级验收滤膜');

  // Deleting a platform must cascade to its operations and edges, then undo atomically.
  await selectNode(page, slpGroup.id);
  await page.getByRole('button', { name: '删除', exact: true }).click();
  await expect(canvasNodes(page)).toHaveCount(4);
  await expect(page.locator('.wf-canvas .react-flow__edge')).toHaveCount(1);
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expect(canvasNodes(page)).toHaveCount(7);
  await expect(page.locator('.wf-canvas .react-flow__edge')).toHaveCount(4);

  await page.getByRole('button', { name: '保存为模板', exact: true }).click();
  await page.getByLabel('模板名称', { exact: true }).fill('层级完整流程验收');
  await page.getByRole('button', { name: '保存模板', exact: true }).click();
  await expect(page.locator('.wf-saved-template')).toContainText('层级完整流程验收');
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出', exact: true }).click();
  const download = await downloadPromise;
  const exportPath = testInfo.outputPath('hierarchical-workflow.json');
  await download.saveAs(exportPath);
  const exported = JSON.parse(await readFile(exportPath, 'utf8'));
  expect(exported.schemaVersion).toBe(2);
  expect(exported.nodes.filter((node: any) => node.parentId)).toHaveLength(3);
  expect(exported.edges).toHaveLength(4);
  await page.locator('.wf-document-tools input[type=file]').setInputFiles(exportPath);
  await expect(page.getByRole('status').filter({hasText:'已导入流程，保存为独立实验草稿。'})).toBeVisible();
  expect((await draft(page)).id).not.toBe(exported.id);
  await page.reload();
  await page.getByRole('button', { name: '流程图', exact: true }).click();
  await expect(canvasNodes(page)).toHaveCount(7);
  await expect(page.locator('.wf-canvas .react-flow__edge')).toHaveCount(4);
  await fit(page);
  await selectNode(page, cpp.id);
  await expect(page.getByLabel(/进样流速/)).toHaveValue('18.5');
  await selectNode(page, filter.id);
  await expect(page.getByLabel(/物料名称/).first()).toHaveValue('层级验收滤膜');
  await page.getByRole('button', { name: '校验流程', exact: true }).click();
  await expect(page.locator('.wf-validation-pass')).toBeVisible();
  await page.getByRole('button', { name: '取消选择节点', exact: true }).click();
  await fit(page);
  const theme = await page.locator('.wf-designer').first().evaluate((element) => ({ background: getComputedStyle(element).backgroundColor, color: getComputedStyle(element).color }));
  expect(theme.background).not.toBe('rgb(255, 255, 255)');
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: testInfo.outputPath('glass-workflow-complete.png'), fullPage: true });
  expect(browserErrors).toEqual([]);
});
