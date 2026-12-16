import { test, expect, type Page } from '@playwright/test';

const entry = { id: 42, name: '流程副本测试', code: 'TEST-42', status: 'DRAFT', current_version: 2 };
const steps = [1, 2].map((i) => ({
  id: 'step-' + i,
  type: 'child',
  parentNode: 'platform',
  position: { x: 75, y: i * 80 },
  data: {
    name: '记录',
    code: 'TEST-STEP',
    module_node_id: 5,
    preset: {
      properties: [
        { properties: [{ key: 'data', name: '读数', value: i, category: 'INTEGER', meta_data: null }] },
      ],
    },
  },
}));
const detail = {
  ...entry,
  created_by: { email: 'discard-me' },
  nodes: [
    { type: 'start', id: 'start', data: { name: '开始' } },
    { type: 'FRP', id: 'platform', data: { name: '平台', code: 'NOD-FRP', id: 5 } },
    ...steps,
    { type: 'end', id: 'end', data: { name: '结束' } },
  ],
  edges: ['start', 'step-1', 'step-2'].map((source, i) => ({
    id: 'edge-' + i,
    source,
    target: ['step-1', 'step-2', 'end'][i],
  })),
};
const summary = {
  data: [entry, { ...entry, id: 43, code: 'TEST-43', name: '摘要' }],
  total: 2,
  success: true,
};
const file = (data: unknown, i: number) => ({
  name: i + '.txt',
  mimeType: 'text/plain',
  buffer: Buffer.from(JSON.stringify(data)),
});
const select = (page: Page) =>
  page.getByLabel('选择 ACCS 文件').setInputFiles([summary, summary, detail, { data: steps }].map(file));
const btn = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test('离线文件预览、切换、核对和重新打开副本', async ({ page }) => {
  await page.goto('/#workflow');
  await btn(page, '企业实验库').click();
  await select(page);
  await expect(page.locator('.ac-rows button')).toHaveCount(2);
  await expect(page.locator('.ac-preview')).toContainText('2 步与遍历一致');
  await page.getByLabel('搜索企业实验').fill('43');
  await expect(btn(page, '新建独立草稿')).toBeDisabled();
  await page.locator('.ac-rows button').click();
  await expect(page.locator('.ac-error')).toContainText('列表摘要');
  await page.getByLabel('搜索企业实验').fill('42');
  await page.locator('.ac-rows button').click();
  await btn(page, '新建独立草稿').click();
  await expect(btn(page, '三维实验台')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.ac-source')).toContainText('ACCS #42');
  await expect(page.locator('.lab-pin').first()).toHaveAttribute('aria-pressed', 'true');
  await btn(page, '流程图').click();
  await expect(page.locator('.wf-node')).toHaveCount(2);
  await page.locator('.ac-trace button').filter({ hasText: '02' }).click();
  await expect(page.locator('.wf-inspector input[type=number]')).toHaveValue('2');
  await page.locator('.wf-inspector input[type=number]').fill('3');
  await page.reload();
  await expect(page.locator('.ac-source')).toContainText('TEST-42');
  await expect(btn(page, '流程图')).toHaveAttribute('aria-pressed', 'true');
  await btn(page, '三维实验台').click();
  await page.reload();
  await expect(btn(page, '三维实验台')).toHaveAttribute('aria-pressed', 'true');
  const downloaded = page.waitForEvent('download');
  await btn(page, '导出校验 JSON').click();
  const graph = JSON.parse((await import('node:fs')).readFileSync(await (await downloaded).path(), 'utf8'));
  expect(graph.nodes[3].data.preset.properties[0].properties[0].value).toBe(3);
  expect(graph.edges[1].targetNode).toEqual(graph.nodes[3]);
  await page.getByRole('button', { name: /物料核对与补料建议/ }).click();
  await btn(page, '企业实验库').click();
  await select(page);
  await btn(page, '新建独立草稿').click();
  await expect(page.locator('.ac-source')).toHaveCount(1);
  expect(await page.evaluate(() => localStorage.getItem('synapse.experiment.drafts.v1'))).not.toContain(
    'discard-me',
  );
});

test('研究任务保留后转入企业实验，关联反应并保留独立草稿', async ({ page }) => {
  await page.goto('/#workflow');
  await page.locator('.studio-topbar').getByRole('button', { name: '自主研究', exact: true }).click();
  await page
    .getByRole('textbox', { name: '研究目标或问题' })
    .fill('研究阿司匹林，优先原料可得性，完成实验规划');
  await btn(page, '发送研究指令').click();
  await btn(page, '加速执行').click();
  await btn(page, '保留并选择企业实验').click();
  await select(page);
  await expect(page.locator('.ac-route')).toContainText('阿司匹林');
  await page.getByLabel('操作 2 关联反应').selectOption({ index: 1 });
  await btn(page, '关联并新建草稿').click();
  await expect(page.locator('.mapping-count')).toContainText('已关联 1');
  await page.reload();
  const records = await page.evaluate(
    () => JSON.parse(localStorage.getItem('synapse.experiment.drafts.v1')!).drafts,
  );
  expect(records).toHaveLength(2);
  expect(records[0].document.route.provenance.batchId).toBe(records[1].document.route.provenance.batchId);
  expect(records[0].document.nodes.find((n: any) => n.id === 'step-2').data.reactionId).toBe(
    records[0].document.route.reactions[0].id,
  );
  expect(records[1].document.accs).toBeUndefined();
});
