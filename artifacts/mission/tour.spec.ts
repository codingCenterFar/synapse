import { test, expect, type Locator } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';

const dir = 'artifacts/mission/';
const size = { width: 1512, height: 960 };

test('inspect a live demo mission, ask for evidence, revise the goal and retain the result', async ({
  browser,
  baseURL,
}, info) => {
  const context = await browser.newContext({
    baseURL,
    viewport: size,
    serviceWorkers: 'block',
    recordVideo: { dir: info.outputDir, size },
  });
  const errors: string[] = [];
  const denied: string[] = [];
  // Only the local preview and bundled tools participate in this recording.
  await context.route(/^https?:\/\//, (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== baseURL || request.method() === 'POST') {
      denied.push(request.method() + ' ' + url.origin + url.pathname);
      return route.abort('blockedbyclient');
    }
    if (url.pathname === '/__synapse/assistant') return route.abort('blockedbyclient');
    return route.continue();
  });

  const start = Date.now();
  const page = await context.newPage();
  const video = page.video()!;
  const studio = page.getByRole('dialog', { name: '自主研究工作室', exact: true });
  const log = studio.locator('.ms-log');
  const box = studio.getByRole('textbox', { name: '研究目标或问题', exact: true });
  const btn = (name: string) => studio.getByRole('button', { name, exact: true });
  const stage = (step: string) => expect(studio).toHaveAttribute('data-stage', step);
  const status = (value: string) => expect(studio).toHaveAttribute('data-status', value);
  const wait = (ms: number) => page.waitForTimeout(ms);
  const images: { file: string; stage: string; atMs: number }[] = [];
  const questions: string[] = [];
  const selected: string[] = [];
  const click = async (locator: Locator) => {
    await locator.hover();
    await wait(240);
    await locator.click();
    await page.mouse.move(size.width - 5, size.height / 2);
  };
  const send = async (...parts: string[]) => {
    await box.fill('');
    await box.focus();
    for (const part of parts) {
      await page.keyboard.insertText(part);
      await wait(260);
    }
    await expect(box).toHaveValue(parts.join(''));
    await click(btn('发送研究指令'));
    await expect(log).toContainText(parts.join(''));
    questions.push(parts.join(''));
  };
  const prompt = async (question: string) => {
    await click(btn(question));
    await expect(log).toContainText(question);
    questions.push(question);
  };
  const save = async (name: string, step: string, dwell: number) => {
    await wait(dwell);
    await stage(step);
    images.push({ file: name + '.png', stage: step, atMs: Date.now() - start });
    await page.screenshot({ path: dir + name + '.png' });
  };
  const records = () =>
    page.evaluate(() => {
      const batches = Object.keys(localStorage)
        .filter((key) => key.startsWith('synapse.inference.batch.v1:'))
        .map((key) => JSON.parse(localStorage.getItem(key)!));
      const drafts = JSON.parse(localStorage.getItem('synapse.experiment.drafts.v1') ?? '{"drafts":[]}').drafts;
      return { batches, drafts };
    });
  const answers: string[] = [];
  let saved: { batchId: string; draftId: string; routeId: string } | undefined;
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    await page.goto('/#editor');
    await expect(page.getByText('编辑器就绪', { exact: true })).toBeVisible();
    await expect(page.locator('.spatial-orbit canvas').first()).toBeVisible();
    await wait(1050);
    await click(page.locator('.studio-topbar').getByRole('button', { name: '自主研究', exact: true }));
    await status('ready');
    const canvas = studio.locator('.ms-orbit canvas');
    await expect(canvas).toBeVisible();
    await expect
      .poll(() => canvas.evaluate((el: HTMLCanvasElement) => el.width > 300 && el.height > 150))
      .toBe(true);
    await save('welcome', 'structure', 1800);

    await send('研究', '阿司匹林，', '优先', '原料可得性，', '完成', '实验规划');
    await status('running');
    await expect(log).toContainText('原料可得性');
    await save('molecule', 'structure', 1000);
    await stage('search');
    await stage('rank');
    const chosen = studio.locator('.ms-candidates button[aria-pressed="true"] strong');
    await expect(chosen).toHaveText('双分支汇聚路线');
    selected.push(await chosen.innerText());
    await save('routes', 'rank', 950);

    await click(btn('暂停任务'));
    await status('paused');
    await wait(950);
    await prompt('为什么选这条？');
    const latest = log.locator('.ms-tool p').last();
    await expect(latest).toContainText('99%');
    await expect(latest).toContainText('双分支汇聚路线');
    answers.push(await latest.innerText());
    await wait(2550);
    await send('改成', '最短', '路线');
    await status('running');
    await expect(chosen).toHaveText('直接乙酰化路线');
    selected.push(await chosen.innerText());

    await stage('lab');
    await expect(studio.locator('.ms-lab .lab-scene[data-renderer="ready"] canvas')).toBeVisible();
    await save('lab', 'lab', 1150);
    await stage('check');
    await expect(studio.locator('.ms-materials strong')).toHaveCount(3);
    await status('complete');
    await expect(canvas).toBeVisible();
    await expect(studio.locator('.ms-result')).toContainText('直接乙酰化路线');
    await save('report', 'report', 1900);
    await prompt('风险在哪里？');
    await expect(latest).toContainText('全程排除');
    answers.push(await latest.innerText());
    await wait(2650);

    const downloaded = page.waitForEvent('download');
    await click(btn('下载研究报告'));
    const file = await downloaded;
    await file.saveAs(dir + 'report.md');
    const markdown = await readFile(dir + 'report.md', 'utf8');
    expect(markdown).toMatch(/## 研究结论\s+第 1 条「直接乙酰化路线」/);
    expect(markdown).toContain('内置演示候选');
    expect(markdown).toContain('实验与物料核对');
    expect(await records()).toEqual({ batches: [], drafts: [] });
    await wait(1400);

    await click(btn('保留到工作台'));
    await expect(page).toHaveURL(/#workflow$/);
    await expect(page.locator('.wf-route-context')).toContainText('直接乙酰化路线');
    await expect(page.locator('.wf-canvas .react-flow__node')).toHaveCount(7);
    const { batches, drafts } = await records();
    expect(batches).toHaveLength(1);
    expect(drafts).toHaveLength(1);
    const [batch] = batches;
    const draft = drafts[0].document;
    expect(batch).toMatchObject({ source: 'demo', adoptedRouteId: 'aspirin-direct' });
    expect(draft.route).toMatchObject({
      routeId: batch.adoptedRouteId,
      provenance: { source: 'demo', batchId: batch.id, resultId: batch.result.id },
    });
    saved = { batchId: batch.id, draftId: draft.id, routeId: draft.route.routeId };
    await wait(2650);
    expect(denied).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }

  await video.saveAs(dir + 'tour.webm');
  const check = await browser.newPage();
  try {
    await check.setContent('<input type="file"><video muted playsinline preload="auto"></video>');
    await check.locator('input').setInputFiles(dir + 'tour.webm');
    await check.locator('input').evaluate((input: HTMLInputElement) => {
      document.querySelector('video')!.src = URL.createObjectURL(input.files![0]);
    });
    const player = check.locator('video');
    await expect.poll(() => player.evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThanOrEqual(2);
    const playback = await player.evaluate(async (v: HTMLVideoElement) => {
      const canvas = document.createElement('canvas');
      canvas.width = 189;
      canvas.height = 120;
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
      if (!Number.isFinite(v.duration)) throw new Error('录屏时长不可用');
      const frames: number[] = [];
      for (const ratio of [0.12, 0.39, 0.63, 0.82, 0.97]) {
        await new Promise<void>((resolve, reject) => {
          v.onseeked = () => resolve();
          v.onerror = () => reject(new Error('录屏解码失败'));
          v.currentTime = ratio * v.duration;
        });
        ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
        const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        frames.push(pixels.reduce((sum, x, i) => (i % 4 === 3 ? sum : sum + x), 0));
      }
      return { width: v.videoWidth, height: v.videoHeight, duration: v.duration, frames };
    });
    expect(playback).toMatchObject(size);
    expect(playback.duration).toBeGreaterThan(25);
    expect(new Set(playback.frames).size).toBe(5);
    await writeFile(
      dir + 'tour.json',
      JSON.stringify(
        {
          browser: browser.version(),
          playback,
          images,
          questions,
          answers,
          selected,
          saved,
          report: 'report.md',
          requestsBlocked: denied,
          errors,
        },
        null,
        2,
      ),
    );
  } finally {
    await check.close();
  }
});
