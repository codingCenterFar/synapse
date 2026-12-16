import { test, expect, type Locator } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { moleculeIdentity } from '../../src/lib/chemistry';
import type { InferenceResult } from '../../src/types';
import type { InferenceBatch } from '../../src/store/inference-history';
import type { ExperimentRecord } from '../../src/workflow/experiment';

const dir = 'artifacts/retro/';
const size = { width: 1512, height: 960 };
const sample = 'CCOC(=O)c1ccc(OC)c(OC)c1';

test('one local prediction, two 3D reviews, a revised ranking and a linked workspace draft', async ({
  browser,
  baseURL,
}, info) => {
  test.setTimeout(145000);
  if (!baseURL || !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(baseURL).hostname)) {
    throw new Error('录制仅允许使用本机工作台。');
  }
  const origin = new URL(baseURL).origin;
  const endpoint = origin + '/__synapse/retro';
  const context = await browser.newContext({
    baseURL,
    viewport: size,
    serviceWorkers: 'block',
    recordVideo: { dir: info.outputDir, size },
  });
  const errors: string[] = [];
  const blocked: string[] = [];
  const posts: string[] = [];
  // Forward only same-origin resources and one unmodified local inference request.
  await context.route(/^https?:\/\//, (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === 'POST') posts.push(req.url());
    if (
      url.origin !== origin ||
      !(
        ['GET', 'HEAD'].includes(req.method()) ||
        (req.method() === 'POST' && req.url() === endpoint && posts.length === 1)
      )
    ) {
      blocked.push(req.method() + ' ' + url.origin);
      return route.abort('blockedbyclient');
    }
    return route.continue();
  });
  await context.routeWebSocket(/.*/, (socket) => {
    if (new URL(socket.url()).host === new URL(origin).host) socket.connectToServer();
    else {
      blocked.push('external WebSocket');
      void socket.close();
    }
  });

  const started = Date.now();
  const page = await context.newPage();
  const video = page.video()!;
  const studio = page.getByRole('dialog', { name: '自主研究工作室', exact: true });
  const box = studio.getByRole('textbox', { name: '研究目标或问题', exact: true });
  const btn = (name: string) => studio.getByRole('button', { name, exact: true });
  const stage = (name: string) => expect(studio).toHaveAttribute('data-stage', name);
  const status = (name: string) => expect(studio).toHaveAttribute('data-status', name);
  const log = studio.locator('.ms-log');
  const chosen = studio.locator('.ms-candidates button[aria-pressed="true"] strong');
  const wait = (ms: number) => page.waitForTimeout(ms);
  const timeline: { step: string; atMs: number }[] = [];
  const mark = (step: string) => timeline.push({ step, atMs: Date.now() - started });
  const click = async (target: Locator) => {
    await target.hover();
    await wait(220);
    await target.click();
    await page.mouse.move(size.width - 6, size.height / 2);
  };
  const ask = async (...phrases: string[]) => {
    await box.fill('');
    await box.focus();
    for (const part of phrases) {
      await page.keyboard.insertText(part);
      await wait(270);
    }
    await expect(box).toHaveValue(phrases.join(''));
    await box.press('Enter');
    await expect(log).toContainText(phrases.join(''));
    mark(phrases.join(''));
  };
  const records = () =>
    page.evaluate(() => {
      const batches: InferenceBatch[] = Object.keys(localStorage)
        .filter((k) => k.startsWith('synapse.inference.batch.v1:'))
        .map((k) => JSON.parse(localStorage.getItem(k)!));
      const drafts: ExperimentRecord[] = JSON.parse(
        localStorage.getItem('synapse.experiment.drafts.v1') ?? '{"drafts":[]}',
      ).drafts;
      return { batches, drafts };
    });

  let prediction: Omit<InferenceResult, 'input'>;
  let saved: { batchId: string; draftId: string; routeId: string };
  const reviewed: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    await page.goto('/#editor');
    await click(page.getByRole('tab', { name: 'SMILES', exact: true }));
    await page.getByLabel('SMILES / Reaction SMILES', { exact: true }).fill(sample);
    await expect(page.getByLabel('推理来源', { exact: true })).toContainText('本机');
    await expect(page.locator('.spatial-orbit canvas').first()).toBeVisible();
    mark('custom molecule');
    await wait(1700);

    const response = page.waitForResponse((res) => res.url() === endpoint && res.request().method() === 'POST', {
      timeout: 65000,
    });
    await click(page.getByRole('button', { name: '自主研究当前分子', exact: true }));
    await expect(studio).toBeVisible();
    const result = await response;
    expect(result.ok()).toBe(true);
    expect(result.request().postDataJSON().input).toMatchObject({ mode: 'molecule', smiles: sample });
    prediction = await result.json();
    expect(prediction.source).toBe('api');
    expect(prediction.model?.name).toContain('AiZynthFinder');
    expect(prediction.routes).toHaveLength(5);
    for (const route of prediction.routes) {
      const target = route.nodes.find((node) => node.kind === 'target')!;
      expect(moleculeIdentity(target.smiles)).toBe(moleculeIdentity(sample));
      expect(route.reactions.every((r) => !!r.prediction)).toBe(true);
    }
    const first = prediction.routes[0];
    const shortest = prediction.routes[4];
    expect(first.reactions).toHaveLength(2);
    expect(shortest.steps).toBe(1);
    await stage('rank');
    await expect(chosen).toHaveText(first.name);
    await click(btn('暂停任务'));
    await status('paused');
    mark('first candidate');
    await wait(1450);
    await ask('为什么', '选这条？');
    await expect(log.locator('.ms-tool p').last()).toContainText('参考库');
    await wait(2350);
    await click(btn('继续任务'));
    await stage('lab');
    await click(btn('暂停任务'));
    await status('paused');
    const steps = studio.locator('.ms-review-steps');
    await expect(steps.getByRole('button')).toHaveCount(2);
    await expect(studio.locator('.lab-view')).toHaveCount(0);
    const canvas = studio.locator('.ms-orbit canvas');
    for (const [i, reaction] of first.reactions.entries()) {
      const select = btn('评审转化 ' + (i + 1));
      if ((await select.getAttribute('aria-pressed')) !== 'true') await click(select);
      await expect(select).toHaveAttribute('aria-pressed', 'true');
      await expect(steps.locator('strong')).toContainText(reaction.name);
      await expect(canvas).toBeVisible();
      await expect
        .poll(() => canvas.evaluate((el: HTMLCanvasElement) => el.width > 300 && el.height > 150))
        .toBe(true);
      mark('3D review ' + (i + 1));
      reviewed.push(reaction.id);
      await wait(875);
      await canvas.press('ArrowRight');
      await wait(1150);
    }

    await ask('改成', '最短', '路线');
    await expect(log).toContainText('研究计划 · R2');
    await expect(chosen).toHaveText(shortest.name);
    mark('fifth candidate');
    await wait(1100);
    await click(btn('加速执行'));
    await status('complete');
    await expect(studio.locator('.ms-result')).toContainText(shortest.name);
    await expect(studio.locator('.ms-result')).toContainText('1 步');
    await wait(1850);
    const download = page.waitForEvent('download');
    await click(btn('下载研究报告'));
    await (await download).saveAs(dir + 'report.md');
    const report = await readFile(dir + 'report.md', 'utf8');
    expect(report).toContain('第 5 条「' + shortest.name + '」');
    expect(report).toContain(prediction.model!.name);
    expect(report).toContain(prediction.id);
    expect(await records()).toEqual({ batches: [], drafts: [] });
    mark('report downloaded');
    await wait(1350);
    await click(btn('保留到工作台'));
    await expect(page).toHaveURL(/#workflow$/);
    await expect(page.locator('.wf-route-context')).toContainText(shortest.name);
    const { batches, drafts } = await records();
    expect(batches).toHaveLength(1);
    expect(drafts).toHaveLength(1);
    const [batch] = batches;
    const draft = drafts[0].document;
    expect(batch).toMatchObject({
      source: 'api',
      adoptedRouteId: shortest.id,
      result: { id: prediction.id, model: prediction.model },
    });
    expect(draft.route).toMatchObject({
      routeId: shortest.id,
      provenance: { source: 'api', batchId: batch.id, resultId: prediction.id },
    });
    saved = { batchId: batch.id, draftId: draft.id, routeId: shortest.id };
    mark('linked draft');
    await wait(1450);
    await click(page.getByRole('button', { name: '三维结构', exact: true }));
    const spatial = page.locator('.wf-review-focus .spatial-orbit canvas');
    await expect(spatial).toBeVisible();
    await expect(page.locator('.wf-canvas .lab-scene')).toHaveCount(0);
    mark('3D handoff');
    await wait(2250);
    expect(posts).toEqual([endpoint]);
    expect(blocked).toEqual([]);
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
          timeline,
          model: prediction.model,
          resultId: prediction.id,
          candidates: prediction.routes.length,
          first: prediction.routes[0].name,
          reviewed,
          final: prediction.routes[4].name,
          saved,
          report: 'report.md',
          posts,
          blocked,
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
