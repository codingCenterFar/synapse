import { test, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';

test('cold starts on three independent entry points', async ({ browser, baseURL }, info) => {
  test.setTimeout(100000);
  const runs = [];
  for (let round = 0; round < 3; round++) {
    for (const view of ['workflow', 'routes', 'editor']) {
      const ctx = await browser.newContext({ baseURL, viewport: { width: 1440, height: 900 } });
      const page = await ctx.newPage();
      const failures: string[] = [];
      page.on('pageerror', error => failures.push(error.message));
      await page.addInitScript(() => {
        performance.setResourceTimingBufferSize(2000);
        (window as any).longTasks = [];
        new PerformanceObserver(list => (window as any).longTasks.push(...list.getEntries().map(task => task.duration))).observe({ type: 'longtask', buffered: true });
      });
      await page.goto('/#' + view, { waitUntil: 'domcontentloaded' });
      const entry = view === 'workflow' ? page.locator('.wf-designer') : view === 'routes' ? page.locator('.empty-workspace') : page.getByText('编辑器就绪', { exact: true });
      await expect(entry).toBeVisible();
      const visibleMs = await page.evaluate(() => Math.round(performance.now()));
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(450);
      const actual = await page.evaluate(() => {
        const assets = (performance.getEntriesByType('resource') as PerformanceResourceTiming[]).filter(item => item.name.startsWith(location.origin));
        const javascript = assets.filter(item => item.name.endsWith('.js'));
        const tasks: number[] = (window as any).longTasks;
        return {
          jsBytes: javascript.reduce((sum, item) => sum + item.decodedBodySize, 0),
          loadedEditor: javascript.some(item => item.name.includes('ChemicalEditor-')),
          longestTaskMs: Math.max(0, ...tasks), blockingMs: tasks.reduce((sum, duration) => sum + Math.max(0, duration - 50), 0),
          modules: javascript.map(item => item.name.split('/').at(-1)),
        };
      });
      const row = { view, round, visibleMs, ...actual, failures };
      expect(failures).toHaveLength(0);
      runs.push(row);
      console.log(JSON.stringify({ ...row, modules: undefined }));
      await ctx.close();
    }
  }
  await writeFile(info.outputPath('cold-start.json'), JSON.stringify(runs, null, 2));
});
