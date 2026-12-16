import { test, expect, type Locator } from '@playwright/test';
import { writeFile } from 'node:fs/promises';

const dir = 'artifacts/assistant/';
const size = { width: 1512, height: 960 };

test('follow a molecule through 3D inspection, route selection, an experiment and a scenario', async ({
  browser,
  baseURL,
}, info) => {
  const context = await browser.newContext({
    baseURL,
    viewport: size,
    recordVideo: { dir: info.outputDir, size },
  });
  const page = await context.newPage();
  const video = page.video()!;
  const errors: string[] = [];
  const questions: string[] = [];
  const confirmations: string[] = [];
  const images: { file: string; workspace: string | null }[] = [];
  const modelCalls: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/__synapse/assistant') {
      modelCalls.push(request.url());
    }
  });

  const dock = page.locator('#assistant-panel');
  const box = dock.getByRole('textbox', { name: '向研究助理提问', exact: true });
  const turn = dock.locator('.ai-turn').last();
  const wait = (ms: number) => page.waitForTimeout(ms);
  const click = async (target: Locator) => {
    await target.hover();
    await wait(200);
    await target.click();
  };
  const choose = (name: string) => click(turn.locator('.ai-actions').getByRole('button', { name, exact: true }));
  const confirm = async (name: string) => {
    await choose(name);
    await expect(turn.locator('.ai-confirm')).toContainText(name);
    await wait(600);
    await click(turn.getByRole('button', { name: '确认执行', exact: true }));
    confirmations.push(name);
  };
  const ask = async (...phrases: string[]) => {
    const text = phrases.join('');
    await box.click();
    await box.fill('');
    for (const phrase of phrases) {
      await page.keyboard.insertText(phrase);
      await wait(160);
    }
    await expect(box).toHaveValue(text);
    await box.press('Enter');
    await expect(turn.locator('.ai-question')).toHaveText(text);
    await expect(turn.locator('.ai-answer')).toBeVisible();
    questions.push(text);
    await wait(680);
  };
  const save = async (name: string, ms = 1000) => {
    await page.mouse.move(size.width - 6, 94);
    await wait(ms);
    await page.screenshot({ path: dir + name + '.png' });
    images.push({ file: name + '.png', workspace: await dock.getAttribute('data-view') });
  };

  let distance = '';
  let materials: string[] = [];
  let before = '';
  let after = '';
  try {
    await page.goto('/#editor');
    const oxygen = page.getByRole('button', { name: '高亮元素 O', exact: true });
    await expect(page.getByText('编辑器就绪', { exact: true })).toBeVisible();
    await expect(oxygen).toBeVisible();
    await wait(550);
    await click(page.getByRole('button', { name: '打开研究助理', exact: true }));
    await expect(dock.locator('.ai-context')).toContainText('阿司匹林');
    await save('editor', 1250);

    await ask('高亮', '氧原子');
    await expect(turn).toContainText('4 个原子');
    await choose('高亮全部 O 原子');
    await expect(oxygen).toHaveAttribute('aria-pressed', 'true');
    await wait(1200);
    await ask('测量 ', '1 号和 ', '5 号原子', '的距离');
    distance = (await turn.locator('h3').innerText()).match(/\d+\.\d{2} Å/)?.[0] ?? '';
    expect(distance).toBeTruthy();
    await choose('标出这段距离');
    await expect(page.locator('.spatial-caption strong')).toHaveText(distance);
    await save('measured', 1300);

    await ask('找出', '最短路线，', '带我建', '实验草稿');
    await confirm('开始逆合成推理');
    await expect(turn).toContainText('步数最少');
    await expect(turn).toContainText('直接乙酰化路线');
    await expect(page.locator('.route-graph-panel')).toBeVisible();
    await save('routes', 1600);
    await confirm('采用「直接乙酰化路线」');
    await expect(turn).toContainText('新建关联实验');
    await wait(1050);
    await confirm('新建实验草稿');
    await expect(page.locator('.wf-route-context')).toContainText('直接乙酰化路线');
    await expect(turn).toContainText('实验来源');
    await wait(1100);
    await click(dock.getByRole('button', { name: '载入纯化参考流程', exact: true }));
    await wait(750);
    await confirm('载入参考流程');
    await expect(turn).toContainText('流程与参数检查');
    await expect(page.locator('.wf-canvas .react-flow__node')).toHaveCount(7);
    await save('workflow', 1200);
    await choose('查看三维实验台');
    await expect(page.getByRole('button', { name: '定位设备 1 过柱', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(turn.locator('h3')).toHaveText('过柱');
    await wait(850);
    await ask('在三维实验台', '查看过滤');
    await choose('过滤');
    await expect(page.getByRole('button', { name: '定位设备 2 过滤', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(turn.locator('h3')).toHaveText('过滤');
    await save('lab', 1800);

    await ask('哪些物料', '还要核对？');
    await choose('物料核对');
    await expect(page.locator('.exp-material-card')).toHaveCount(3);
    await expect(turn.locator('.ai-rows dd')).toHaveCount(3);
    materials = await turn.locator('.ai-rows dt').allTextContents();
    await wait(1450);

    await ask('打开', '研究推演');
    await choose('打开研究推演');
    const combinations = page.locator('.sim-totals strong').nth(2);
    await expect(combinations).toHaveText('81 种');
    await expect(page.locator('.sim-satellite')).toHaveCount(4);
    await wait(1100);
    await ask('如果乙酸酐', '不能外购', '呢？');
    await expect(turn).toContainText('81 种变为 6 种');
    await expect(combinations).toHaveText('81 种');
    before = await combinations.innerText();
    await wait(1050);
    await confirm('应用到当前推演');
    await expect(combinations).toHaveText('6 种');
    await expect(turn).toContainText('推演结果');
    after = await combinations.innerText();
    await save('strategy', 1900);
    await wait(700);
    expect(modelCalls).toEqual([]);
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
      for (const ratio of [0.12, 0.39, 0.62, 0.95]) {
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
    expect(playback.duration).toBeGreaterThan(20);
    expect(new Set(playback.frames).size).toBe(4);
    await writeFile(
      dir + 'tour.json',
      JSON.stringify(
        {
          browser: browser.version(),
          playback,
          images,
          questions,
          confirmations,
          distance,
          materials,
          combinations: { before, after },
          modelCalls: modelCalls.length,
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
