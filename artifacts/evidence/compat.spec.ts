import { test, expect } from '@playwright/test';
test('isolated canvas boot and scripts', async ({ page, baseURL }) => {
  const violations: string[] = [];
  const external: string[] = [];
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) =>
      console.warn('POLICY:', e.violatedDirective, e.sourceFile, e.lineNumber, e.blockedURI),
    );
  });
  page.on('console', (m) => {
    if (['error', 'warning'].includes(m.type())) {
      console.log(m.text().slice(0, 320));
      if (m.text().startsWith('POLICY')) violations.push(m.text().slice(0, 240));
    }
  });
  page.on('pageerror', (m) => console.log(m.message.slice(0, 180)));
  page.on('response', (m) => {
    if (m.status() >= 400) console.log(m.status(), m.url());
  });
  page.on('request', (r) => {
    if (/^https?:/.test(r.url()) && !r.url().startsWith(baseURL! + '/')) external.push(r.url());
  });
  await page.goto('/#editor');
  await page.waitForTimeout(4200);
  console.log(await page.locator('.structure-status').first().innerText());
  expect(external).toEqual([]);
  expect(violations).toEqual([]);
  await expect(page.getByText('编辑器就绪')).toBeVisible({ timeout: 5000 });
});
