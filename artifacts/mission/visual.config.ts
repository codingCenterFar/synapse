import { defineConfig } from '@playwright/test';
import base from '../../playwright.config';

const baseURL = 'http://127.0.0.1:4191';
export default defineConfig({
  ...base,
  testDir: '.',
  testMatch: 'tour.spec.ts',
  workers: 1,
  webServer: {
    command: 'npm run preview -- --port 4191 --strictPort',
    url: baseURL,
    reuseExistingServer: false,
  },
  outputDir: '../../test-results/mission-visual',
  reporter: 'list',
  timeout: 180000,
  expect: { timeout: 15000 },
  use: { ...base.use, baseURL, viewport: { width: 1512, height: 960 } },
});
