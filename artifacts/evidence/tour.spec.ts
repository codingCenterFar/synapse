import { expect, test, type Locator } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { moleculeIdentity } from '../../src/lib/chemistry';
import type { EvidenceBundle, Paper } from '../../src/evidence/types';
import type { InferenceResult } from '../../src/types';
import type { InferenceBatch } from '../../src/store/inference-history';
import type { ExperimentRecord } from '../../src/workflow/experiment';

const dir = 'artifacts/evidence/';
const size = { width: 1512, height: 960 };
const sample = 'CCOC(=O)c1ccc(OC)c(OC)c1';
const button = (area: Locator, name: string) => area.getByRole('button', { name, exact: true });

test('offline study, interactive evidence, report and persisted 3D replay', async ({ browser, baseURL }, info) => {
  test.setTimeout(175000);
  if (!baseURL || !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(baseURL).hostname)) {
    throw new Error('录制仅允许使用本机工作台。');
  }
  const { origin, host } = new URL(baseURL);
  const retro = origin + '/__synapse/retro';
  const evidence = origin + '/__synapse/evidence';
  const catalog: { entries: { topic: string; papers: Paper[] }[] } = JSON.parse(
    await readFile('server/catalog/papers.json', 'utf8'),
  );
  const context = await browser.newContext({
    baseURL,
    viewport: size,
    serviceWorkers: 'block',
    reducedMotion: 'no-preference',
    recordVideo: { dir: info.outputDir, size },
  });
  const blocked: string[] = [];
  const errors: string[] = [];
  const posts: string[] = [];
  // Reload and replay must use the saved evidence. No stubs and no external requests.
  await context.route(/^https?:\/\//, (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const allowed =
      req.method() === 'POST'
        ? req.url() === [retro, evidence][posts.length]
        : ['GET', 'HEAD'].includes(req.method());
    if (req.method() === 'POST') posts.push(req.url());
    if (url.origin === origin && allowed) return route.continue();
    blocked.push(req.method() + ' ' + url.origin);
    return route.abort('blockedbyclient');
  });
  await context.routeWebSocket(/.*/, (socket) => {
    if (new URL(socket.url()).host === host) socket.connectToServer();
    else {
      blocked.push('external WebSocket');
      void socket.close();
    }
  });

  const started = Date.now();
  const timeline: { event: string; atMs: number }[] = [];
  const mark = (event: string) => timeline.push({ event, atMs: Date.now() - started });
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  const video = page.video()!;
  const studio = page.getByRole('dialog', { name: '自主研究工作室', exact: true });
  const detail = page.getByRole('dialog', { name: '实验方案与依据', exact: true });
  const live = studio.locator('.ev-live');
  const ready = '.evidence-theater[data-renderer="ready"]';
  const chapters = detail.getByRole('group', { name: '切换反应步骤' }).getByRole('button');
  const wait = (ms: number) => page.waitForTimeout(ms);
  const park = () => page.mouse.move(size.width - 5, size.height / 2);
  const click = async (locator: Locator) => {
    await locator.hover();
    await wait(135);
    await locator.click();
    await park();
  };
  const shot = async (name: string) => {
    await park();
    await wait(625);
    await page.screenshot({ path: dir + name + '.png' });
    mark(name + '.png');
  };
  const openDetail = async (trigger: Locator) => {
    await click(trigger);
    await expect(detail).toBeVisible();
    await expect(detail.locator('.ev-offline')).toHaveText('离线检索');
    await expect(detail.locator(ready + ' canvas')).toBeVisible();
    await expect(chapters).toHaveCount(bundle.steps.length);
  };
  const step = async (i: number) => {
    const tab = chapters.nth(i);
    if ((await tab.getAttribute('aria-pressed')) !== 'true') await click(tab);
    await expect(tab).toHaveAttribute('aria-pressed', 'true');
    await expect(detail.locator('.ev-top strong')).toContainText(String(i + 1).padStart(2, '0') + ' · ');
  };
  const slider = (area: Locator) => area.getByRole('slider', { name: '演示进度', exact: true });
  const seek = async (area: Locator) => {
    const control = slider(area);
    const bounds = (await control.boundingBox())!;
    await control.click({ position: { x: bounds.width * 0.64, y: bounds.height / 2 } });
    await expect(area.locator('.evt-phase')).toHaveText('混合示意');
    await expect(area.locator('.evt-phase')).toHaveAttribute('data-playing', 'false');
  };
  const showPapers = async (index: number) => {
    await step(index);
    const item = bundle.steps[index];
    await click(detail.locator('.ev-tabs').getByRole('button', { name: /^论文/ }));
    const articles = detail.locator('.ev-paper');
    await expect(articles).toHaveCount(item.papers.length);
    const local = catalog.entries.find((entry) => entry.topic === item.topic)!;
    expect(local).toBeDefined();
    for (const [i, paper] of item.papers.entries()) {
      expect(local.papers).toContainEqual(paper);
      expect(paper.url).toBe('https://doi.org/' + paper.doi);
      await expect(articles.nth(i).locator('h3')).toHaveText(paper.title);
      await expect(articles.nth(i).locator('.ev-source')).toHaveText(paper.doi);
      await expect(articles.nth(i)).toContainText('离线题录');
    }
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
  let bundle: EvidenceBundle;
  let saved: { batchId: string; draftId: string; routeId: string };
  try {
    await page.goto('/#editor');
    await click(page.getByRole('tab', { name: 'SMILES', exact: true }));
    await page.getByLabel('SMILES / Reaction SMILES', { exact: true }).fill(sample);
    await expect(page.getByLabel('推理来源', { exact: true })).toContainText('本机');
    await expect(page.locator('.spatial-orbit canvas').first()).toBeVisible();
    mark('custom molecule');
    await wait(1200);
    const response = (url: string) =>
      page.waitForResponse((r) => r.url() === url && r.request().method() === 'POST', { timeout: 96000 });
    const [model, sources] = await Promise.all([
      response(retro),
      response(evidence),
      click(page.getByRole('button', { name: '自主研究当前分子', exact: true })),
    ]);
    expect(model.ok()).toBe(true);
    expect(sources.ok()).toBe(true);
    expect(model.request().postDataJSON().input).toMatchObject({ mode: 'molecule', smiles: sample });
    prediction = await model.json();
    bundle = await sources.json();
    expect(prediction.source).toBe('api');
    expect(prediction.model?.name).toContain('AiZynthFinder');
    expect(bundle.resultId).toBe(prediction.id);
    const chosen = prediction.routes.find((r) => r.id === bundle.routeId)!;
    expect(chosen).toBeDefined();
    expect(moleculeIdentity(chosen.nodes.find((n) => n.kind === 'target')!.smiles)).toBe(moleculeIdentity(sample));
    expect(sources.request().postDataJSON()).toMatchObject({ resultId: prediction.id, routeId: chosen.id });
    expect(bundle.steps.map((s) => s.reactionId)).toEqual(chosen.reactions.map((r) => r.id));
    expect(bundle.steps.length).toBeGreaterThanOrEqual(2);

    await expect(studio).toHaveAttribute('data-stage', 'evidence');
    await expect(live.locator(ready + ' canvas')).toBeVisible();
    await expect(live.locator('.evt-phase')).toHaveAttribute('data-playing', 'true');
    await wait(1250);
    await click(button(studio, '暂停任务'));
    await expect(studio).toHaveAttribute('data-status', 'paused');
    await seek(live);
    await shot('lab');
    await wait(700);
    await openDetail(button(live, '查看依据'));
    const planStep = bundle.steps.findIndex((s) => s.predictions.length && s.patents.length);
    const paperStep = bundle.steps.findLastIndex((s) => s.papers.length && s.literature === 'ok');
    expect(planStep).toBeGreaterThanOrEqual(0);
    expect(paperStep).toBeGreaterThanOrEqual(0);
    await step(planStep);
    const current = bundle.steps[planStep];
    await expect(button(detail, '条件预测')).toHaveAttribute('aria-pressed', 'true');
    await expect(detail.locator('.ev-role code')).toHaveCount(current.predictions.length);
    await expect(detail.locator('.ev-meter button')).toHaveCount(current.patents.length);
    await expect(detail.locator('.ev-meta')).toContainText(current.model);
    await expect(detail.locator('.ev-limit').first()).toContainText('不能据此执行实验');
    await click(button(detail, '演示速度'));
    await expect(button(detail, '演示速度')).toHaveText('2×');
    await click(button(detail, '播放演示'));
    await expect(detail.locator('.evt-phase')).toHaveAttribute('data-playing', 'true');
    await expect(detail.locator('.evt-phase')).toHaveText('混合示意');
    await click(button(detail, '暂停演示'));
    mark('condition evidence');

    const support = current.predictions.find((p) => p.sources.length)!;
    expect(support).toBeDefined();
    const labels = { solvent: '溶剂', catalyst: '催化剂', reagent: '试剂' };
    const supportButton = button(detail, '查看' + labels[support.role] + '支持来源');
    await expect(supportButton).toHaveText(support.support + '/' + current.neighbors);
    await click(supportButton);
    const patents = detail.locator('.ev-patent');
    await expect(patents).toHaveCount(support.sources.length);
    expect((await patents.locator('.ev-source').allTextContents()).sort()).toEqual([...support.sources].sort());
    await wait(800);
    await click(button(detail, '显示全部专利'));
    await expect(patents).toHaveCount(current.patents.length);
    await expect(detail.locator('.ev-scroll')).toContainText('USPTO_Condition');
    for (const [i, patent] of current.patents.entries()) {
      await expect(patents.nth(i).locator('.ev-source')).toHaveText(patent.id);
      await expect(patents.nth(i)).toContainText('第 ' + patent.row + ' 行');
    }
    await shot('patents');
    await wait(700);

    await step((planStep + 1) % bundle.steps.length);
    await seek(detail);
    await showPapers(paperStep);
    await seek(detail);
    const canvas = detail.locator(ready + ' canvas');
    await canvas.press('ArrowRight');
    await canvas.press('Enter');
    await expect(detail.locator('.evt-info strong')).toBeVisible();
    await wait(850);
    await click(button(detail, '关闭组件说明'));
    await click(button(detail, '分解视图'));
    await expect(button(detail, '分解视图')).toHaveAttribute('aria-pressed', 'true');
    await shot('papers');
    await wait(1200);
    await click(button(detail, '关闭实验方案'));
    await expect(detail).toHaveCount(0);
    await expect(studio).toHaveAttribute('data-status', 'paused');
    await click(button(studio, '继续任务'));
    mark('resumed');
    await expect(studio).toHaveAttribute('data-stage', 'lab');
    await expect(studio.locator('.ms-review-steps')).toBeVisible();
    if (Date.now() - started > 31000) await click(button(studio, '加速执行'));
    await expect(studio).toHaveAttribute('data-status', 'complete');
    await expect(studio.locator('.ms-result')).toContainText(chosen.name);
    const download = page.waitForEvent('download');
    await click(button(studio, '下载研究报告'));
    await (await download).saveAs(dir + 'report.md');
    const report = await readFile(dir + 'report.md', 'utf8');
    expect(report).toContain(prediction.id);
    expect(report).toContain('## 实验评审方案');
    expect(report).toContain('USPTO_Condition');
    expect(report).toContain('条件模型');
    for (const s of bundle.steps) {
      for (const patent of s.patents) expect(report).toContain(patent.id);
      for (const paper of s.papers) expect(report).toContain(paper.doi);
    }
    expect(await records()).toEqual({ batches: [], drafts: [] });
    mark('report checked');
    await wait(1000);
    await click(button(studio, '保留到工作台'));
    await expect(page).toHaveURL(/#workflow$/);
    await expect(page.locator('.wf-route-context')).toContainText(chosen.name);
    const { batches, drafts } = await records();
    expect(batches).toHaveLength(1);
    expect(drafts).toHaveLength(1);
    const batch = batches[0];
    const draft = drafts[0].document;
    expect(batch).toMatchObject({ source: 'api', adoptedRouteId: chosen.id, result: { id: prediction.id } });
    expect(draft.route).toMatchObject({
      routeId: chosen.id,
      provenance: { resultId: prediction.id, batchId: batch.id, source: 'api' },
    });
    for (const s of bundle.steps) {
      const row = draft.nodes.find((n) => n.data.reactionId === s.reactionId)!;
      expect(row.data.sourceData?.evidence).toMatchObject({
        resultId: prediction.id,
        routeId: chosen.id,
        reactionId: s.reactionId,
      });
    }
    saved = { batchId: batch.id, draftId: draft.id, routeId: chosen.id };
    const savedButton = page.getByRole('button', { name: '实验方案', exact: true });
    await expect(savedButton).toBeVisible();
    await wait(950);
    await page.reload();
    await expect(page.locator('.wf-route-context')).toContainText(chosen.name);
    expect((await records()).drafts[0].document.id).toBe(saved.draftId);
    await openDetail(savedButton);
    mark('saved evidence reopened');
    await step(bundle.steps.length - 1);
    await slider(detail).press('End');
    await expect(slider(detail)).toHaveValue('1000');
    await click(button(detail, '播放演示'));
    await expect(chapters.first()).toHaveAttribute('aria-pressed', 'true');
    await expect(detail.locator('.evt-phase')).toHaveAttribute('data-playing', 'true');
    await click(button(detail, '分解视图'));
    await expect(button(detail, '分解视图')).toHaveAttribute('aria-pressed', 'true');
    await wait(1800);
    await click(button(detail, '暂停演示'));
    await seek(detail);
    await shot('replay');
    await wait(950);
    await showPapers(paperStep);
    await wait(950);
    expect(posts).toEqual([retro, evidence]);
    expect(blocked).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }

  await video.saveAs(dir + 'tour.webm');
  const check = await browser.newPage({ offline: true });
  try {
    await check.setContent('<input type="file"><video muted playsinline preload="auto"></video>');
    await check.locator('input').setInputFiles(dir + 'tour.webm');
    await check.locator('input').evaluate((input: HTMLInputElement) => {
      document.querySelector('video')!.src = URL.createObjectURL(input.files![0]);
    });
    const player = check.locator('video');
    await expect.poll(() => player.evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThanOrEqual(2);
    const playback = await player.evaluate(async (v: HTMLVideoElement) => {
      const c = document.createElement('canvas');
      c.width = 189;
      c.height = 120;
      const ctx = c.getContext('2d', { willReadFrequently: true })!;
      if (!Number.isFinite(v.duration)) throw new Error('录屏时长不可用');
      const frames = [];
      for (const ratio of [0.1, 0.34, 0.53, 0.8, 0.96]) {
        await new Promise<void>((resolve, reject) => {
          v.onseeked = () => resolve();
          v.onerror = () => reject(new Error('录屏解码失败'));
          v.currentTime = ratio * v.duration;
        });
        ctx.drawImage(v, 0, 0, c.width, c.height);
        const pixels = ctx.getImageData(0, 0, c.width, c.height).data;
        frames.push(pixels.reduce((sum, x, i) => (i % 4 === 3 ? sum : sum + x), 0));
      }
      return { width: v.videoWidth, height: v.videoHeight, duration: v.duration, frames };
    });
    expect(playback).toMatchObject(size);
    expect(playback.duration).toBeGreaterThan(25);
    expect(new Set(playback.frames).size).toBe(5);
    const summary = {
      browser: browser.version(),
      playback,
      timeline,
      model: prediction.model,
      resultId: prediction.id,
      candidates: prediction.routes.length,
      saved,
      report: 'report.md',
      posts,
      blocked,
      errors,
      steps: bundle.steps.map((s) => ({
        reactionId: s.reactionId,
        topic: s.topic,
        state: s.state,
        model: s.model,
        patents: s.patents.map((p) => p.id),
        doi: s.papers.map((p) => p.doi),
        predictedRoles: s.predictions.length,
      })),
    };
    await writeFile(dir + 'tour.json', JSON.stringify(summary, null, 2));
  } finally {
    await check.close();
  }
});
