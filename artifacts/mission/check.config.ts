import { defineConfig } from '@playwright/test';
import base from '../../playwright.config';
export default defineConfig({
  ...base,
  testDir: '.',
  testMatch: '*.spec.ts',
  outputDir: '../../test-results/mission-check',
  expect: { timeout: 12000 },
  use: { ...base.use, viewport: { width: 1470, height: 920 } },
});
