import { test, expect, type Page } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
const dir = 'artifacts/studio-v2/';
const btn = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const wait = async (page: Page, ms = 850) => page.waitForTimeout(ms);
test('HD workbench and visual checks', async ({ browser, baseURL }) => {
  const report: Record<string, unknown> = { browser: browser.version() };
  const page = await browser.newPage({ baseURL, viewport: { width: 1440, height: 960 }, deviceScaleFactor: 2 });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/#editor');
  await expect(page.locator('.spatial-orbit canvas')).toBeVisible();
  await expect(page.getByText('编辑器就绪', { exact: true })).toBeVisible();
  const snap = async (name: string, delay = 910) => {
    await wait(page, delay);
    await page.screenshot({ path: dir + name + '-2x.png' });
  };
  await snap('studio');
  await btn(page, '展开三维观察器').click();
  await wait(page);
  await page.locator('.spatial-detail select').selectOption('2');
  await page.locator('.spatial-detail select').selectOption('11');
  await snap('measure');
  await page.keyboard.press('Escape');
  await btn(page, '实验编排').click();
  await expect(page.locator('.lab-scene')).toHaveAttribute('data-renderer', 'ready');
  await snap('lab', 2100);
  await btn(page, '载入纯化流程').click();
  await expect(page.locator('.lab-scene')).toHaveAttribute('data-renderer', 'ready');
  await btn(page, '定位设备 2 过滤').click();
  await snap('linked', 1800);
  await btn(page, '平台空间').click();
  const modal = page.getByRole('dialog');
  await expect(modal.locator('.lab-scene')).toHaveAttribute('data-renderer', 'ready');
  await modal.getByRole('button', { name: '干燥实验', exact: true }).click();
  await modal.getByRole('button', { name: '拆分层级' }).click();
  await snap('layers', 2200);
  await page.keyboard.press('Escape');
  await btn(page, '流程图').click();
  await snap('flow');
  await btn(page, '分子设计').click();
  await btn(page, '开始逆合成推理').click();
  await btn(page, '预览双分支汇聚路线').click();
  await expect(page.locator('.route-3d-thumbnail')).toHaveCount(6);
  await btn(page, '逐步聚焦').click();
  await page.evaluate(() => scrollTo(0, 0));
  await snap('route');
  report.errors = errors;
  await page.close();
  expect(errors).toEqual([]);
  const phone = await browser.newPage({
    baseURL,
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 3,
    viewport: { width: 390, height: 844 },
  });
  const checks: unknown[] = [];
  for (const screen of ['editor', 'workflow']) {
    await phone.goto('/#' + screen);
    if (screen === 'editor') await expect(phone.getByText('编辑器就绪', { exact: true })).toBeVisible();
    else await expect(phone.locator('.lab-scene')).toHaveAttribute('data-renderer', 'ready');
    await wait(phone, 1800);
    await phone.screenshot({ path: dir + screen + '-mobile.png' });
    for (const width of [320, 360, 390, 430, 768, 820, 1024, 1200, 1440]) {
      await phone.setViewportSize({ width, height: 844 });
      await wait(phone, 160);
      const item = await phone.evaluate(() => {
        const measure = (selector: string) => {
          const box = document.querySelector(selector)?.getBoundingClientRect();
          return box ? [box.x, box.y, box.width, box.height].map(Math.round) : null;
        };
        return {
          width: innerWidth,
          scrollWidth: document.documentElement.scrollWidth,
          scrollY,
          stage: measure('.spatial-orbit canvas,.lab-scene canvas'),
          go: measure('.design-stage .infer-button,.lab-start-actions .wf-primary'),
        };
      });
      checks.push({ screen, ...item });
      expect.soft(item.scrollWidth).toBe(width);
    }
    await phone.setViewportSize({ width: 390, height: 844 });
  }
  report.sizes = checks;
  await phone.close();
  await writeFile(dir + 'inspection.json', JSON.stringify(report, null, 2));
});

test('record a tour of the actual application in an isolated context', async ({ browser, baseURL }, info) => {
  const viewport = { width: 1440, height: 960 };
  const context = await browser.newContext({
    baseURL,
    viewport,
    deviceScaleFactor: 1,
    recordVideo: { dir: info.outputDir, size: viewport },
  });
  const page = await context.newPage();
  const video = page.video()!;
  const click = async (name: string, ms = 820) => {
    await btn(page, name).click();
    await wait(page, ms);
  };
  await page.goto('/#editor');
  await expect(page.locator('.optics')).toBeVisible();
  await wait(page, 1050);
  await click('自动旋转', 1700);
  await click('暂停旋转', 370);
  await click('填充示意', 1250);
  await click('球棍模型', 580);
  await click('重置三维视角', 470);
  await click('高亮元素 O', 920);
  await click('展开三维观察器', 750);
  const picker = page.locator('.spatial-detail select');
  await picker.selectOption('2');
  await wait(page, 550);
  await picker.selectOption('11');
  await wait(page, 1200);
  await page.keyboard.press('Escape');
  await wait(page, 480);
  await click('开始逆合成推理', 1250);
  await click('预览双分支汇聚路线', 700);
  await expect(page.locator('.route-3d-thumbnail')).toHaveCount(6);
  await page.evaluate(() => scrollTo(0, 0));
  await wait(page, 510);
  await click('播放路线', 3550);
  await click('暂停播放', 240);
  await click('下一个转化', 1300);
  await click('看全图', 540);
  await click('采用此路线', 850);
  await click('为该路线新建实验', 800);
  await expect(page.locator('.lab-scene')).toHaveAttribute('data-renderer', 'ready');
  await wait(page, 900);
  await click('定位设备 3 干燥实验');
  await click('载入纯化流程', 1450);
  await click('平台空间', 1200);
  const modal = page.getByRole('dialog');
  await expect(modal.locator('.lab-scene')).toHaveAttribute('data-renderer', 'ready');
  await modal.getByRole('button', { name: '拆分层级' }).click();
  await wait(page, 1600);
  await modal.getByRole('button', { name: '合并层级' }).click();
  await wait(page, 920);
  await modal.getByRole('button', { name: '镜头导览' }).click();
  await wait(page, 10900);
  await context.close();
  await video.saveAs(dir + 'synapse-tour.webm');
  const check = await browser.newPage();
  await check.goto('file://' + process.cwd() + '/' + dir + 'synapse-tour.webm');
  await check.locator('video').waitFor();
  await expect.poll(() => check.locator('video').evaluate((v: HTMLVideoElement) => v.videoWidth)).toBe(1440);
  const capture = await check
    .locator('video')
    .evaluate((v: HTMLVideoElement) => ({ duration: v.duration, width: v.videoWidth, height: v.videoHeight }));
  await writeFile(dir + 'video.json', JSON.stringify(capture, null, 2));
  await check.close();
});

test('escape from freshly mounted dialogs, phone graph navigation & video playback', async({page,baseURL,browser},info)=>{
  await page.goto('/#editor');
  const launcher=btn(page,'打开使用指南');
  for(let i=0;i<5;i++){
    await launcher.click();
    await expect(btn(page,'关闭对话框')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0,{timeout:2500});
    await expect(launcher).toBeFocused();
  }
  const phone=await browser.newPage({baseURL,viewport:{width:320,height:844},hasTouch:true,isMobile:true,deviceScaleFactor:1});
  await phone.goto('/#workflow');
  await expect(phone.locator('.lab-scene')).toHaveAttribute('data-renderer','ready');
  await wait(phone,1250);
  await phone.screenshot({path:info.outputPath('narrow.png')});
  await expect(btn(phone,'载入纯化流程')).toBeInViewport({ratio:1});
  await phone.goto('/#editor');
  await phone.getByRole('tab',{name:'SMILES',exact:true}).tap();
  await btn(phone,'开始逆合成推理').tap();
  await btn(phone,'预览双分支汇聚路线').tap();
  await btn(phone,'查看图谱').tap();
  await expect(phone.locator('.route-graph-canvas')).toBeInViewport({ratio:.9});
  expect(await phone.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
  await phone.close();
  await page.goto('about:blank');
  await page.setContent('<input type="file"><video controls muted></video>');
  await page.locator('input').setInputFiles(dir+'synapse-tour.webm');
  await page.locator('input').evaluate((input:HTMLInputElement)=>{
    document.querySelector('video')!.src=URL.createObjectURL(input.files![0]);
  });
  const player=page.locator('video');
  await expect.poll(()=>player.evaluate((v:HTMLVideoElement)=>v.videoWidth)).toBe(1440);
  const stats=await player.evaluate(async(v:HTMLVideoElement)=>{
    v.pause();
    const canvas=document.createElement('canvas');canvas.width=144;canvas.height=96;
    const ctx=canvas.getContext('2d')!;
    const frames=[];
    for(const fraction of [.1,.25,.47,.68,.94]){
      await new Promise<void>(ok=>{v.onseeked=()=>ok();v.currentTime=v.duration*fraction;});
      ctx.drawImage(v,0,0,144,96);
      const bytes=ctx.getImageData(0,0,144,96).data;
      frames.push(bytes.reduce((acc,value,i)=>i%4===3?acc:acc+value,0));
    }
    return {width:v.videoWidth,height:v.videoHeight,duration:v.duration,frames};
  });
  expect(new Set(stats.frames).size).toBe(5);
  expect(Math.min(...stats.frames)).toBeGreaterThan(10000);
  await writeFile(dir+'video-check.json',JSON.stringify(stats,null,2));
});
