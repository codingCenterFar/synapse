import { expect, test, type Page } from '@playwright/test';
import { build } from 'esbuild';
import { EXAMPLES } from '../src/data/examples';
const desk = (p: Page) => p.getByRole('main', { name: '科研轨迹与三维对比' });
const btn = (p: Page, name: string) => p.getByRole('button', { name, exact: true });
const click = (p: Page, name: string) => btn(p, name).click();
const select = (p: Page, side: string) =>
  p.getByRole('combobox', { name: side === 'A' ? '参照路线 A' : '对照路线 B' });
const draft = (p: Page) =>
  p.evaluate(() => JSON.parse(localStorage.getItem('synapse.experiment.drafts.v1') ?? '{"drafts":[]}'));
const batches = (p: Page) =>
  p.evaluate(() =>
    Object.keys(localStorage)
      .filter((k) => k.startsWith('synapse.inference.batch.v1:'))
      .map((k) => JSON.parse(localStorage[k])),
  );
const storage = (p: Page) =>
  p.evaluate(() =>
    Object.fromEntries(
      Object.keys(localStorage)
        .filter((k) => /synapse\.(inference|experiment|research)/.test(k))
        .map((k) => [k, localStorage[k]]),
    ),
  );
async function saveVersion(p: Page, name: string) {
  await click(p, '保存版本');
  await p.getByLabel('版本名称', { exact: true }).fill(name);
  await click(p, '确认保存版本');
  await expect(p.locator('.rl-current h3')).toHaveText(name);
}
async function setup(p: Page) {
  // Bundle the native operation catalog (including its JSON) exactly as the client would.
  const built = await build({
    entryPoints: ['tests/fixtures/lens-record.ts'],
    bundle: true,
    platform: 'node',
    write: false,
    format: 'esm',
  });
  const { batch, item } = await import(
    'data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].contents).toString('base64')
  );
  await p.addInitScript(
    ({ batch, item }) => {
      if (localStorage.getItem('synapse.inference.batch.v1:t-1')) return;
      localStorage.setItem('synapse.inference.batch.v1:' + batch.id, JSON.stringify(batch));
      localStorage.setItem(
        'synapse.experiment.drafts.v1',
        JSON.stringify({ version: 1, activeId: item.document.id, drafts: [item] }),
      );
    },
    { batch, item },
  );
}
test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1366, height: 768 });
});
test('lock common structure, switch candidate, isolate overlay, adjust perspective and resume route preview', async ({
  page,
}) => {
  await page.goto('/#editor');
  await page.getByRole('tab', { name: 'SMILES', exact: true }).click();
  await page.getByLabel('SMILES / Reaction SMILES', { exact: true }).fill(EXAMPLES[0].smiles);
  await click(page, '开始逆合成推理');
  await click(page, '采用此路线');
  await click(page, '预览双分支汇聚路线');
  const original = await batches(page);
  await click(page, '查看路线切换影响');
  await expect(page.locator('.lens-overlay')).toHaveAttribute('data-renderer', 'webgl');
  await expect(select(page, 'A')).toHaveValue('aspirin-direct');
  await expect(select(page, 'B')).toHaveValue('aspirin-convergent');
  const shared = page.locator('.ol-pin[data-base=salicylic]');
  await expect(shared).toContainText('原料');
  await expect(shared).toContainText('中间体');
  await expect(page.locator('.ol-spot[data-shape=spatial] .ol-pin').first()).toBeVisible();
  await page.waitForTimeout(370);
  const before = await shared.boundingBox();
  await select(page, 'B').selectOption({ index: 1 });
  await expect(select(page, 'B')).toHaveValue('aspirin-phenol');
  await expect.poll(async () => Math.abs((await shared.boundingBox())!.x - before!.x)).toBeLessThan(2);
  await shared.click();
  await expect(page.locator('.impact-picked')).toContainText('水杨酸');
  await click(page, '仅显示参照 A');
  await expect(page.getByLabel('叠合比例')).toHaveValue('0');
  await click(page, '叠合');
  await click(page, '放大叠合图');
  await expect(page.locator('.ol-zoom')).not.toHaveText('100%');
  await click(page, '复位叠合视角');
  await click(page, '返回工作区');
  await expect(page.locator('.route-preview-summary h3')).toHaveText('双分支汇聚路线');
  expect(await batches(page)).toEqual(original);
});

test('read a mapped operation and its source, isolate offline evidence, and open the exact draft', async ({
  page,
}) => {
  await setup(page);
  await page.route('**/__synapse/evidence', (r) => r.fulfill({ status: 503, body: 'offline' }));
  await page.goto('/#space/compare');
  const before = await storage(page);
  await click(page, '定位首项 · 论文待核对');
  await expect(page.locator('.impact-citations code').first()).toBeVisible();
  await expect(page.locator('.impact-panel')).toContainText('10.1234/original');
  await click(page, '文献依据');
  await click(page, '检索依据');
  await expect(page.locator('.rl-toast')).toContainText('索引暂不可用');
  await expect(page.locator('.impact-panel')).toContainText('示例题录');
  await click(page, '实验关联');
  expect(await storage(page)).toEqual(before);
  await page
    .locator('.impact-op')
    .getByRole('button', { name: /打开 对照前的实验 的操作/ })
    .first()
    .click();
  await expect(page).toHaveURL(/#workflow$/);
  await expect(page.locator('.wf-selected-hero')).toContainText('评审');
  expect((await draft(page)).drafts).toHaveLength(1);
});

test('a named version restores the comparison and forks an isolated editable experiment with evidence', async ({
  page,
}) => {
  await setup(page);
  await page.goto('/#space/compare');
  const first = (await draft(page)).drafts[0];
  await select(page, 'B').selectOption({ index: 1 });
  await click(page, '文献依据');
  await saveVersion(page, '来源冻结');
  await click(page, '返回工作区');
  await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '实验编排' }).click();
  await page
    .getByRole('navigation', { name: '实验创建步骤' })
    .getByRole('button', { name: /实验基本信息/ })
    .click();
  await page.getByLabel('负责人', { exact: true }).fill('新负责人');
  await click(page, '推理历史');
  await page.getByRole('dialog', { name: '推理历史' }).getByRole('button', { name: '科研时间轴' }).click();
  await click(page, '回看快照 来源冻结');
  await expect(select(page, 'B')).toHaveValue('aspirin-phenol');
  await click(page, '从此处分支');
  await page.getByLabel('分支名称', { exact: true }).fill('冻结版本分支');
  await click(page, '确认创建分支');
  await expect(page.locator('.rl-current h3')).toHaveText('冻结版本分支');
  await expect(page.locator('.rl-vertex[aria-current]')).toContainText('冻结版本分支');
  const copied = await draft(page);
  expect(copied.drafts).toHaveLength(2);
  const child = copied.drafts[0],
    source = copied.drafts[1];
  expect(child.document.id).not.toBe(first.document.id);
  expect(child.metadata.owner).toBe('');
  expect(source.metadata.owner).toBe('新负责人');
  expect(child.document.route.provenance.batchId).not.toBe(source.document.route.provenance.batchId);
  expect(child.document.nodes).toEqual(first.document.nodes);
  await page.reload();
  await click(page, '回看快照 来源冻结');
  await expect(select(page, 'B')).toHaveValue('aspirin-phenol');
  await click(page, '文献依据');
  await expect(page.locator('.impact-panel')).toContainText('示例题录');
  await click(page, '分支图');
  await expect(page.locator('.rl-vertex').first()).toContainText('样例研究');
  await click(page, '选择分支 冻结版本分支');
  await click(page, '打开分支实验');
  await expect(page.locator('.exp-current-draft strong')).toHaveText('冻结版本分支');
});

test('assistant follows timeline, invalidates stale actions and branches from B without copying A', async ({
  page,
}) => {
  await page.goto('/#space/compare');
  await click(page, '载入演示批次');
  await click(page, '问研究助理');
  const ask = async (q: string) => {
    const box = page.getByLabel('向研究助理提问');
    await box.fill(q);
    await box.press('Enter');
    await expect(page.locator('.ai-turn').last()).toContainText(q);
  };
  await ask('比较第一条和第二条路线');
  await expect(btn(page, '叠合这两条路线')).toBeVisible();
  await select(page, 'A').selectOption({ index: 1 });
  await expect(btn(page, '叠合这两条路线')).toHaveCount(0);
  await ask('比较第一条和第二条路线');
  await click(page, '叠合这两条路线');
  await expect(select(page, 'B')).toHaveValue('aspirin-phenol');
  await ask('从这里创建研究分支');
  await click(page, '核对分支来源');
  await page.locator('.rl-dialog label').filter({ hasText: '对照 B' }).click();
  await page.getByLabel('分支名称', { exact: true }).fill('候选 B 复核');
  expect(await batches(page)).toHaveLength(1);
  await click(page, '确认创建分支');
  await expect(page.locator('.rl-vertex[aria-current]')).toContainText('候选 B 复核');
  const all = await batches(page);
  expect(all.find((i) => i.branch)?.adoptedRouteId).toBe('aspirin-phenol');
  expect(all.find((i) => !i.branch)?.adoptedRouteId).toBeNull();
  expect((await draft(page)).drafts).toHaveLength(0);
  await ask('回到上一个版本');
  await click(page, '回看此节点');
  await expect(page.locator('.rl-current h3')).toHaveText('阿司匹林');
});

test('timeline navigation and independent workflow branch at phone width', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#workflow');
  await click(page, '应用用户示例');
  await page.locator('.exp-designer-footer').getByRole('button', { name: '科研时间轴' }).click();
  await expect(desk(page)).toBeVisible();
  await saveVersion(page, '旧配置信息');
  await click(page, '从此处分支');
  await page.getByLabel('分支名称', { exact: true }).fill('独立实验副本');
  await click(page, '确认创建分支');
  await expect(page.locator('.rl-current h3')).toHaveText('独立实验副本');
  await click(page, '上一时间节点');
  await expect(btn(page, '下一时间节点')).toBeEnabled();
  await click(page, '下一时间节点');
  expect((await draft(page)).drafts).toHaveLength(2);
  await page.setViewportSize({ width: 320, height: 812 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.reload();
  await expect(btn(page, '回看分支 独立实验副本')).toBeVisible();
});

test('preview only, fallback without WebGL and keyboard time travel create no unintended record', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const old = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type: string, ...args: unknown[]) {
      return /webgl/i.test(type) ? null : Reflect.apply(old, this, [type, ...args]);
    } as typeof old;
  });
  await page.goto('/#space/compare');
  await expect(page.locator('.lens-overlay')).toHaveAttribute('data-renderer', 'flat');
  await expect(page.locator('.ol-pin').first()).toBeVisible();
  expect(await batches(page)).toHaveLength(0);
  await click(page, '载入演示批次');
  await saveVersion(page, '保存测试');
  const stored = await storage(page);
  const slider = page.getByRole('slider', { name: '按时间回看研究节点' });
  await slider.press('Home');
  await expect(page.locator('.rl-current h3')).toHaveText('阿司匹林');
  await click(page, '播放时间轴');
  await expect(page.locator('.rl-current h3')).toHaveText('保存测试');
  expect(await storage(page)).toEqual(stored);
});

test('at 320px each route has its own line, labels remain separate and the latest event is visible', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 790 });
  await page.goto('/#space/compare');
  await click(page, '载入演示批次');
  await expect(btn(page, '分支图')).toBeVisible();
  const a = await select(page, 'A').boundingBox(),
    b = await select(page, 'B').boundingBox();
  expect(a!.width).toBeGreaterThan(205);
  expect(b!.y).toBeGreaterThanOrEqual(a!.y + a!.height);
  const boxes = await page
    .locator('.rl-bar button:visible')
    .evaluateAll((nodes) => nodes.map((n) => n.getBoundingClientRect().toJSON()));
  expect(boxes).toHaveLength(4);
  for (let i = 1; i < boxes.length; i++) expect(boxes[i].left).toBeGreaterThanOrEqual(boxes[i - 1].right - 1);
  await expect(page.locator('.rl-event[aria-current]')).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});
