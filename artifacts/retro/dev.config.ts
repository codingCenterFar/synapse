import { defineConfig } from '@playwright/test';
import base from '../../playwright.config';
export default defineConfig({
  ...base,
  testDir: '.',
  testMatch: '*.spec.ts',
  outputDir: '../../test-results/retro-dev',
  timeout: 105000,
  expect: { timeout: 18000 },
  use: { ...base.use, viewport: { width: 1512, height: 960 } },
});
