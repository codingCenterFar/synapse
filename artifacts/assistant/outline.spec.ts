import { test, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';

test('check the header, assistant, light theme and mobile tool list', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const folder = 'artifacts/assistant/';
  const viewport = async (width: number, height = 850) => {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(280);
  };
  const input = page.getByRole('textbox', { name: '向研究助理提问' });
  await page.goto('/#editor');
  await page.getByRole('button', { name: '打开研究助理' }).click();
  await expect(page.getByRole('button', { name: '在模型中高亮 O' })).toBeVisible();
  await page.getByRole('button', { name: '切换为浅色玻璃态' }).click();
  await page.waitForTimeout(700);
  await input.fill('/');
  await expect(page.getByRole('listbox', { name: '快捷提问' })).toBeVisible();
  await page.waitForTimeout(400);
  await page.screenshot({ path: folder + 'tools-light.png' });
  await input.press('Escape');
  await input.fill('');
  await page.getByRole('button', { name: '切换为深色玻璃态' }).click();
  const sizes = [];
  for (const width of [
    1720, 1440, 1260, 1190, 1161, 1110, 1024, 980, 900, 840, 785, 740, 721, 720, 540, 390, 360, 320,
  ]) {
    await viewport(width);
    const dims = await page.evaluate(() => {
      const h = document.querySelector('.studio-topbar')!;
      const children = [...h.children].map((c) => c.getBoundingClientRect()).filter((r) => r.width);
      const overflow = (sel: string) => {
        const el = document.querySelector(sel)!;
        return el.scrollWidth - el.clientWidth;
      };
      const nav = h.querySelector('nav')!;
      return {
        width: innerWidth,
        document: document.documentElement.scrollWidth - innerWidth,
        nav: nav?.scrollWidth - nav?.clientWidth,
        header: h.scrollWidth - innerWidth,
        overlap: children.some((r, i) => i > 0 && r.x < children[i - 1].right - 1),
        panel: overflow('.ai-flow'),
        input: overflow('.ai-composer'),
      };
    });
    sizes.push(dims);
  }
  await writeFile(folder + 'layouts.json', JSON.stringify(sizes, null, 2));
  expect(
    sizes.filter((s) => s.document > 1 || s.header > 1 || s.overlap || s.nav > 1 || s.panel > 1 || s.input > 1),
  ).toEqual([]);
  await viewport(390, 844);
  await page.screenshot({ path: folder + 'mobile.png' });
  await page.getByRole('button', { name: '在模型中高亮 O' }).click();
  await expect(page.getByRole('button', { name: '高亮元素 O', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('button', { name: '打开研究助理' }).click();
  await input.fill('测量 1 号和 5 号原子的距离');
  await input.press('Enter');
  await expect(page.locator('.ai-turn h3')).toContainText('Å');
  await page.waitForTimeout(350);
  await page.screenshot({ path: folder + 'mobile-distance.png' });
  await viewport(844, 390);
  await input.fill('/');
  await page.waitForTimeout(500);
  await page.screenshot({ path: folder + 'landscape.png' });
  expect(errors).toEqual([]);
});
