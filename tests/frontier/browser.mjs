// Run after npm run build and python tests/frontier/paper.py. No enterprise endpoints.
import { chromium, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { once } from 'node:events';
import { resolve } from 'node:path';
const port = process.env.QA_PORT || 4381,
  root = 'http://127.0.0.1:' + port;
const out = 'test-results/frontier/' + (process.env.QA_RUN || 'check');
await mkdir(out, { recursive: true });
const child = spawn(process.execPath, ['server/intranet.mjs'], {
  env: {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    TMPDIR: process.env.TMPDIR,
    SYNAPSE_PORT: String(port),
    SYNAPSE_NO_OPEN: '1',
  },
});
child.stderr.on('data', (x) => console.log(x.toString().slice(0, 160)));
let browser, ctx, page;
const steps = [],
  errors = [],
  calls = [];
const size = { width: 1480, height: 950 };
const button = (name, context = page) => context.getByRole('button', { name, exact: true }).first();
const hit = async (name, c = page) => {
  await button(name, c).click();
  await wait(350);
};
const field = (name) => page.getByLabel(name, { exact: true }).first();
async function shot(id, ms = 710) {
  await wait(ms);
  const s = await page.evaluate(() => ({
    width: innerWidth,
    overflow: document.documentElement.scrollWidth - innerWidth,
    renderer: document.querySelector('.frontier-tree')?.dataset.renderer,
    models: document.querySelector('.frontier-tree')?.dataset.models,
    counts: document.querySelector('.uf-inspector nav')?.innerText,
    frame: document.querySelector('.uf-history b')?.innerText,
  }));
  console.log(new Date().toISOString(), id, JSON.stringify(s));
  steps.push({ id, ...s });
  await page.screenshot({ path: out + '/' + id + '.png' });
  expect(s.overflow).toBeLessThanOrEqual(0);
}
try {
  await Promise.race([
    once(child.stdout, 'data'),
    once(child, 'exit').then(() => {
      throw Error('station failed to start');
    }),
  ]);
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.QA_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    args: ['--enable-unsafe-swiftshader'],
  });
  ctx = await browser.newContext({
    viewport: size,
    deviceScaleFactor: process.env.QA_HIDPI ? 1.5 : 1,
    ...(process.argv.includes('--record') ? { recordVideo: { dir: out, size } } : {}),
  });
  await ctx.route('**/*', (route) => {
    const req = route.request(),
      url = new URL(req.url());
    if (url.protocol === 'blob:' || url.protocol === 'data:') return route.continue();
    if (url.origin !== root || (req.method() !== 'GET' && url.pathname !== '/__synapse/retro')) {
      errors.push('blocked ' + url.pathname);
      return route.abort();
    }
    if (req.method() === 'POST') calls.push(url.pathname);
    return route.continue();
  });
  page = await ctx.newPage();
  page.setDefaultTimeout(11000);
  page.on('pageerror', (e) => {
    errors.push(e.message);
    console.log('error', e.message);
  });
  page.on('console', (m) => {
    if (m.type() === 'error' || (m.type() === 'warning' && !m.text().includes('GPU')))
      console.log('console', m.text().slice(0, 160));
  });
  await page.goto(root + '/#space', { waitUntil: 'domcontentloaded' });
  await hit('自主发现');
  await button('添加研究资料').waitFor();
  if (await button('切换为深色玻璃态').isVisible()) await hit('切换为深色玻璃态');
  await shot('01-start');
  await hit('添加研究资料');
  await field('选择资料文件').setInputFiles(
    ['tests/frontier/materials.csv', 'tmp/pdfs/frontier.pdf'].map((s) => resolve(s)),
  );
  const preview = page.locator('.fi-preview li[data-kind]');
  await expect(preview).toHaveCount(7, { timeout: 17000 });
  await shot('02-import');
  await hit('确认导入');
  const side = page.locator('.uf-inspector'),
    tree = page.locator('.frontier-tree');
  await expect(side.locator('.uf-topic')).toHaveCount(2, { timeout: 18000 });
  await expect
    .poll(async () => Number(await tree.getAttribute('data-models')), { timeout: 22000 })
    .toBeGreaterThan(1);
  await shot('03-research', 1400);
  expect(calls).toHaveLength(0);
  await side.locator('nav button').nth(2).click();
  await side.locator('.uf-row').filter({ hasText: 'Waterborne coating resins' }).click();
  await side.locator('summary').click();
  await expect(side).toContainText('Comparison of polymer film materials');
  await shot('04-paper');
  await hit('发现记录', side);
  await side.locator('nav button').first().click();
  await side.locator('.uf-topic').first().click();
  await shot('05-hypothesis');
  await side.locator('.uf-design').first().click();
  await hit('深入分支', tree);
  await shot('06-molecule', 1250);
  await hit('继续衍生');
  await expect(side.locator('.uf-design').first()).toBeVisible({ timeout: 15000 });
  await shot('07-growth', 1400);
  await hit('设为优先');
  await expect(button('取消优先')).toBeVisible({ timeout: 13000 });
  await shot('08-pin');
  await hit('本机复核');
  await expect(side.locator('.uf-result')).toBeVisible({ timeout: 75000 });
  await shot('09-model');
  expect(calls).toEqual(['/__synapse/retro']);
  await hit('暂存并排除');
  await expect(side.locator('nav')).toBeVisible();
  await side.locator('nav button').last().click();
  await side.locator('.uf-row').first().click();
  await expect(side.locator('nav button').last().locator('b')).toHaveText('0');
  await hit('暂停发现');
  await hit('导入资料');
  await field('粘贴资料').fill(
    JSON.stringify([
      {
        kind: 'paper',
        title: '模拟论文 · 透明树脂耐磨性评测',
        keywords: ['透明树脂', '涂层磨耗'],
        smiles: ['CCOC(=O)CC(=O)OCC'],
        reference: 'QA-CLEAR-1',
      },
      {
        kind: 'experiment',
        reference: 'QA-CLEAR-2',
        title: '模拟记录 · 透明树脂',
        keywords: ['透明树脂', '涂层磨耗'],
        smiles: ['CCOC(=O)CC(=O)OCC'],
        purity: '88%',
      },
    ]),
  );
  await hit('解析文本');
  await hit('确认导入');
  await expect(page.locator('.uf-note')).toContainText('2 条新增');
  await shot('10-hold');
  await page.reload();
  await hit('继续发现');
  await expect(side.locator('.uf-topic')).toHaveCount(3, { timeout: 15000 });
  await shot('11-new', 2200);
  await hit('问助理');
  await field('向研究助理提问').fill('有哪些新方向？');
  await hit('发送问题');
  await shot('12-assistant');
  await page.reload();
  await expect(side.locator('.uf-topic')).toHaveCount(3);
  await hit('上一版');
  await expect(side.locator('.uf-topic')).toHaveCount(2);
  await shot('13-history', 1700);
  await hit('最新');
  await page.setViewportSize({ width: 390, height: 844 });
  await shot('14-mobile', 1550);
  await side.locator('.uf-topic').first().click();
  await side.scrollIntoViewIfNeeded();
  await shot('15-detail');
  await page.setViewportSize(size);
  await page.evaluate(() => scrollTo(0, 0));
  await hit('发现记录', side);
  await hit('切换为浅色玻璃态');
  await shot('16-light', 1150);
  await hit('设置推演范围');
  await shot('17-autonomy');
  await hit('开始自主推演');
  await expect(page.locator('.uf-note')).toContainText('自主推演完成', { timeout: 135000 });
  await expect(page.locator('.uf-note')).not.toContainText('新增 0 个结构');
  await shot('18-automatic', 1400);
  expect(calls.length).toBeGreaterThan(1);
  expect(calls.length).toBeLessThanOrEqual(7);
  await page.reload();
  await expect(side.locator('.uf-topic')).toHaveCount(3);
  await side.locator('.uf-topic').first().click();
  await hit('按此方向立项');
  await field('发现方向总预算').fill('625');
  await shot('19-preview');
  await expect(button('确认并启动探索')).toBeDisabled();
  expect(errors).toEqual([]);
  console.log('PASS', steps.length, calls);
  await writeFile(out + '/result.json', JSON.stringify({ steps, calls, errors }, null, 2));
} catch (e) {
  console.log((e.stack || e).toString().slice(0, 900));
  if (page) {
    console.log((await page.locator('body').innerText()).slice(-850));
    await page.screenshot({ path: out + '/failure.png' });
  }
  process.exitCode = 1;
} finally {
  await ctx?.close();
  await browser?.close();
  child.kill('SIGTERM');
  if (child.exitCode === null) {
    const timeout = setTimeout(() => {
      if (child.exitCode === null) child.kill('SIGKILL');
    }, 4500);
    timeout.unref();
  }
}
