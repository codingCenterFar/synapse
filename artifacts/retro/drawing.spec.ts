import { expect, test, type Page } from '@playwright/test';
import { moleculeIdentity } from '../../src/lib/chemistry';
import type { InferenceResult } from '../../src/types';
import type { InferenceBatch } from '../../src/store/inference-history';
import type { ExperimentRecord } from '../../src/workflow/experiment';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const smilesTab = (page: Page) => page.getByRole('tab', { name: 'SMILES', exact: true });
const smilesBox = (page: Page) => page.getByLabel('SMILES / Reaction SMILES', { exact: true });
const source = (page: Page) => page.getByRole('combobox', { name: '推理来源', exact: true });
const isRetro = (url: string, method: string) => method === 'POST' && new URL(url).pathname === '/__synapse/retro';

test.use({ viewport: { width: 1512, height: 960 } });
test.beforeEach(async ({ page }) => {
  test.setTimeout(115_000);
  await page.goto('/#editor');
});

async function predict(page: Page, trigger: string, smiles: string) {
  const [response] = await Promise.all([
    page.waitForResponse((r) => isRetro(r.url(), r.request().method()), { timeout: 65_000 }),
    button(page, trigger).click(),
  ]);
  expect(response.request().postDataJSON().input).toMatchObject({ mode: 'molecule', smiles });
  expect(response.ok()).toBe(true);
  const result: Omit<InferenceResult, 'input'> = await response.json();
  expect(result.source).toBe('api');
  expect(result.model?.name).toContain('AiZynthFinder');
  for (const route of result.routes) {
    const target = route.nodes.find((node) => node.kind === 'target');
    expect(moleculeIdentity(target!.smiles)).toBe(moleculeIdentity(smiles));
    expect(route.reactions.length).toBeGreaterThan(0);
    expect(route.reactions.every((reaction) => !!reaction.prediction)).toBe(true);
  }
  return result;
}

async function records(page: Page) {
  return page.evaluate(() => {
    const batches: InferenceBatch[] = Object.keys(localStorage)
      .filter((key) => key.startsWith('synapse.inference.batch.v1:'))
      .map((key) => JSON.parse(localStorage.getItem(key)!));
    const drafts: ExperimentRecord[] = JSON.parse(
      localStorage.getItem('synapse.experiment.drafts.v1') || '{"drafts":[]}',
    ).drafts;
    return { batches, drafts };
  });
}

async function verifyReview(page: Page, prediction: Omit<InferenceResult, 'input'>, smiles: string) {
  await expect(page).toHaveURL(/#workflow$/);
  await expect(page.locator('.wf-route-context')).toContainText('模型路线');
  const { batches, drafts } = await records(page);
  expect(batches).toHaveLength(1);
  expect(drafts).toHaveLength(1);
  const [batch] = batches;
  const { document } = drafts[0];
  expect(batch).toMatchObject({
    source: 'api',
    status: 'succeeded',
    input: { smiles },
    result: { id: prediction.id, source: 'api' },
  });
  const chosen = prediction.routes.find((route) => route.id === batch.adoptedRouteId);
  expect(chosen).toBeDefined();
  expect(document.route).toMatchObject({
    routeId: chosen!.id,
    provenance: { batchId: batch.id, resultId: prediction.id, source: 'api' },
  });
  expect(moleculeIdentity(document.route!.target.smiles)).toBe(moleculeIdentity(smiles));
  const reviews = document.nodes.filter((node) => node.data.kind === 'operation');
  expect(reviews.map((node) => node.data.reactionId).sort()).toEqual(
    chosen!.reactions.map((step) => step.id).sort(),
  );
  expect(reviews.every((node) => node.data.operationCode === 'REVIEW-REACTION')).toBe(true);
  return document.id;
}

test('the latest hand drawing is submitted by the one-click research action and retained', async ({ page }) => {
  await expect(page.getByText('编辑器就绪', { exact: true })).toBeVisible({ timeout: 55_000 });
  await button(page, '清空画布').click();
  const status = page.locator('.structure-status');
  await expect(status).toContainText('尚未定义结构');
  const canvas = page.locator('[class*="StructEditor-module_canvas__"]').first();
  await canvas.scrollIntoViewIfNeeded();
  const bounds = (await canvas.boundingBox())!;
  const x = Math.round(bounds.width / 2);
  const y = Math.round(bounds.height / 2);
  const sites = [
    { x: x - 76, y: y + 22 },
    { x, y: y - 22 },
    { x: x + 76, y: y + 22 },
  ];
  // Use only the on-screen tools and pointer events. Never import a structure or fill the SMILES field.
  await button(page, '绘图工具：碳原子').click();
  await canvas.click({ position: sites[0] });
  await canvas.click({ position: sites[1] });
  await button(page, '绘图工具：氧原子').click();
  await canvas.click({ position: sites[2] });
  await expect(status).toContainText('3 个原子 · 0 个键');
  await button(page, '绘图工具：单键').click();
  for (const i of [0, 1]) {
    const box = (await canvas.boundingBox())!;
    await page.mouse.move(box.x + sites[i].x, box.y + sites[i].y);
    await page.mouse.down();
    await page.mouse.move(box.x + sites[i + 1].x, box.y + sites[i + 1].y, { steps: 16 });
    await page.mouse.up();
    await expect(status).toContainText('3 个原子 · ' + (i + 1) + ' 个键');
  }
  await button(page, '适应分子画布').click();
  await expect(page.locator('.design-stage .spatial-stage .view-formula')).toHaveText('C₂H₆O');
  await expect(page.locator('.design-stage .spatial-orbit canvas')).toBeVisible();
  await expect(source(page)).toContainText('自动 · 本机');
  await page.mouse.move(8, 64);
  await page.screenshot({ path: 'artifacts/retro/drawn.png', animations: 'disabled' });
  await smilesTab(page).click();
  const drawn = await smilesBox(page).inputValue();
  expect(moleculeIdentity(drawn)).toBe(moleculeIdentity('CCO'));
  await page.getByRole('tab', { name: '画布绘制', exact: true }).click();
  // Let the preview observe the disconnected graph, then launch immediately after redo.
  await button(page, '撤销绘图').click();
  await expect(status).toContainText('3 个原子 · 1 个键');
  await button(page, '重做绘图').click();
  const result = await predict(page, '自主研究当前分子', drawn);
  expect(result.routes.length).toBeGreaterThan(0);
  const studio = page.getByRole('dialog', { name: '自主研究工作室', exact: true });
  await expect(studio).toHaveAttribute('data-status', 'complete', { timeout: 35_000 });
  expect(await records(page)).toEqual({ batches: [], drafts: [] });
  await studio.getByRole('button', { name: '保留到工作台', exact: true }).click();
  await verifyReview(page, result, drawn);
});

test('ordinary SMILES inference opens the predicted graph and restores the adopted 3D review after refresh', async ({
  page,
}) => {
  const smiles = 'CCOC(=O)C';
  let submissions = 0;
  page.on('request', (r) => {
    if (isRetro(r.url(), r.method())) submissions++;
  });
  await smilesTab(page).click();
  await smilesBox(page).fill(smiles);
  await expect(source(page)).toContainText('自动 · 本机');
  const result = await predict(page, '开始逆合成推理', smiles);
  expect(result.routes.length).toBeGreaterThan(0);
  await expect(page).toHaveURL(/#routes$/);
  await expect(page.locator('.route-source-note')).toContainText('AiZynthFinder');
  await expect(page.locator('.route-candidate-card')).toHaveCount(result.routes.length);
  const choice = result.routes[0];
  await button(page, '预览' + choice.name).click();
  await expect(page.locator('.route-preview-summary h3')).toHaveText(choice.name);
  await expect(page.locator('.route-graph-panel .react-flow__node').first()).toBeVisible();
  await page.mouse.move(8, 64);
  await page.screenshot({ path: 'artifacts/retro/ordinary.png', animations: 'disabled' });
  await button(page, '采用此路线').click();
  await button(page, '为该路线新建评审').click();
  const draftId = await verifyReview(page, result, smiles);
  expect((await records(page)).batches[0].adoptedRouteId).toBe(choice.id);
  await button(page, '保存草稿').click();
  await page.reload();
  expect(await verifyReview(page, result, smiles)).toBe(draftId);
  await button(page, '三维结构').click();
  await expect(page.locator('.wf-review-focus .spatial-orbit canvas')).toBeVisible();
  await expect(page.locator('.wf-canvas .lab-view')).toHaveCount(0);
  expect(submissions).toBe(1);
});

test('an empty local prediction remains empty with no demo fallback or adoption action', async ({ page }) => {
  await smilesTab(page).click();
  await smilesBox(page).fill('C');
  await expect(source(page)).toContainText('自动 · 本机');
  const result = await predict(page, '开始逆合成推理', 'C');
  expect(result.routes).toEqual([]);
  await expect(page.locator('.route-source-note')).toContainText('AiZynthFinder');
  await expect(page.locator('.route-preview-empty')).toContainText('尚无候选路线');
  await expect(page.locator('.route-candidate-card')).toHaveCount(0);
  await expect(button(page, '采用此路线')).toHaveCount(0);
  const { batches, drafts } = await records(page);
  expect(drafts).toHaveLength(0);
  expect(batches).toHaveLength(1);
  expect(batches[0]).toMatchObject({
    adoptedRouteId: null,
    source: 'api',
    input: { smiles: 'C' },
    result: { id: result.id, source: 'api', routes: [] },
  });
});
