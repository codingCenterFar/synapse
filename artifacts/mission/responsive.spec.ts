import { test, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
test('global launcher and autonomous research fit the target device', async ({ page }) => {
  await page.goto('/#editor');
  await expect(page.getByText('编辑器就绪')).toBeVisible();
  const sizes = [
    [1720, 1100],
    [1440, 960],
    [1310, 830],
    [1291, 840],
    [1260, 775],
    [1190, 810],
    [1161, 834],
    [1024, 768],
    [980, 912],
    [900, 600],
    [844, 390],
    [780, 1024],
    [768, 820],
    [740, 845],
    [721, 802],
    [720, 1000],
    [540, 770],
    [431, 873],
    [390, 844],
    [386, 844],
    [375, 812],
    [360, 760],
    [320, 640],
  ];
  const readings = [];
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(100);
    readings.push(
      await page.evaluate(() => {
        const h = document.querySelector('.studio-topbar')!;
        const children = [...h.children].map((c) => c.getBoundingClientRect()).filter((r) => r.width);
        const bar = h.querySelector('.topbar-right')!;
        return {
          width: innerWidth,
          header: h.scrollWidth - innerWidth,
          document: document.documentElement.scrollWidth - innerWidth,
          overlap: children.some((r, i) => i > 0 && r.x < children[i - 1].right - 1),
          bar: bar.scrollWidth - bar.clientWidth,
        };
      }),
    );
  }
  await page.getByRole('button', { name: '自主研究', exact: true }).click();
  await page.getByRole('button', { name: /完整研究/ }).click();
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(90);
    const during = await page.evaluate(() =>
      [
        ...document.querySelectorAll(
          '.ms-studio,.ms-head,.ms-run-tools,.ms-grid,.ms-visual,.ms-console,.ms-inputarea,.ms-timeline,.ms-planline',
        ),
      ]
        .filter((x) => x.scrollWidth - x.clientWidth > 1)
        .map((x) => x.className + '+' + (x.scrollWidth - x.clientWidth)),
    );
    Object.assign(readings.find((r) => r.width === width)!, { during });
  }
  await writeFile('artifacts/mission/layouts.json', JSON.stringify(readings, null, 2));
  expect(
    readings.filter((r: any) => r.header > 1 || r.document > 1 || r.overlap || r.bar > 1 || r.during.length),
  ).toEqual([]);
});
