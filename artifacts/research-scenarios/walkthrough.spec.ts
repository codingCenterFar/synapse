import { test, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
const dir = 'artifacts/research-scenarios/';

test('show local portfolio decisions in an isolated context', async ({ browser, baseURL }, info) => {
  const size = { width: 1440, height: 950 };
  const context = await browser.newContext({ baseURL, viewport: size, recordVideo: { dir: info.outputDir, size } });
  const page = await context.newPage();
  const video = page.video()!;
  const wait = (ms: number) => page.waitForTimeout(ms);
  const btn = (name: string) => page.getByRole('button', { name, exact: true });
  const steps = [];
  const sample = async (name: string, ms = 1150) => {
    await wait(ms);
    steps.push({ name, ratings: await page.locator('.sim-totals strong').allTextContents() });
    await page.screenshot({ path: dir + name + '.png' });
  };
  await page.goto('/#strategy');
  await expect(page.locator('.sim-map .route-3d-thumbnail')).toHaveCount(4);
  await sample('network');
  await btn('不能外购').click();
  await sample('purchasing', 1850);
  await btn('全程排除').click();
  await sample('excluded', 2050);
  await btn('试算这组调整').click();
  await wait(1420);
  await btn('重置').click();
  await wait(950);
  await btn('单点依赖扫描').click();
  await sample('scan', 1540);
  const modal = page.getByRole('dialog');
  await modal.getByRole('button', { name: '全程排除', exact: true }).click();
  await wait(1420);
  await btn('模拟乙酸酐全程排除').click();
  await wait(900);
  await btn('撤销').click();
  await wait(700);
  await btn('查看多目标组合').click();
  await wait(1200);
  await page.getByRole('button', { name: /分散依赖/ }).click();
  await sample('alternatives', 1500);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
  await wait(1100);
  await btn('不能外购').click();
  await wait(700);
  await btn('保存推演').click();
  await page.getByLabel('推演名称').fill('外购受限 · 组合评审');
  await page.getByLabel('评审备注').fill('保留四个目标，记录对总步数与共用原料的影响。');
  await wait(1250);
  await btn('保存为新记录').click();
  await wait(1100);
  await page.getByRole('button', { name: /推演记录/ }).click();
  await wait(1480);
  await context.close();
  await video.saveAs(dir + 'tour.webm');
  const check = await browser.newPage();
  await check.setContent('<input type="file"><video controls muted></video>');
  await check.locator('input').setInputFiles(dir + 'tour.webm');
  await check.locator('input').evaluate((input: HTMLInputElement) => {
    document.querySelector('video')!.src = URL.createObjectURL(input.files![0]);
  });
  const player = check.locator('video');
  await expect.poll(() => player.evaluate((v: HTMLVideoElement) => v.videoWidth)).toBe(1440);
  const playback = await player.evaluate(async (v: HTMLVideoElement) => {
    const canvas = document.createElement('canvas');
    canvas.width = 144;
    canvas.height = 95;
    const ctx = canvas.getContext('2d')!;
    const frames = [];
    for (const ratio of [0.15, 0.39, 0.64, 0.9]) {
      await new Promise<void>((resolve) => {
        v.onseeked = () => resolve();
        v.currentTime = v.duration * ratio;
      });
      ctx.drawImage(v, 0, 0, 144, 95);
      frames.push(ctx.getImageData(0, 0, 144, 95).data.reduce((acc, x, i) => (i % 4 === 3 ? acc : acc + x), 0));
    }
    return { width: v.videoWidth, height: v.videoHeight, duration: v.duration, frames };
  });
  expect(new Set(playback.frames).size).toBe(4);
  await check.close();
  await writeFile(
    dir + 'walkthrough.json',
    JSON.stringify({ browser: browser.version(), steps, playback }, null, 2),
  );
});
