import { defineConfig } from '@playwright/test';
import base from '../../playwright.config';

const baseURL = 'http://127.0.0.1:4193';
export default defineConfig({
  ...base,
  testDir: '.',
  testMatch: 'revision.spec.ts',
  workers: 1,
  webServer: {
    command: 'npm run preview -- --port 4193 --strictPort',
    url: baseURL,
    reuseExistingServer: false,
  },
  outputDir: '../../test-results/mission-review',
  reporter: [['list'], ['json', { outputFile: 'revision.json' }]],
  timeout: 180000,
  expect: { timeout: 15000 },
  use: { ...base.use, baseURL, viewport: { width: 1512, height: 960 } },
});
