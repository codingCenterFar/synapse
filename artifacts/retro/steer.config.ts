import { defineConfig } from '@playwright/test';
import base from '../../playwright.config';

const baseURL = 'http://127.0.0.1:4196';
export default defineConfig({
  ...base,
  testDir: '.',
  testMatch: 'steer.spec.ts',
  workers: 1,
  webServer: {
    command: 'npm run preview -- --port 4196 --strictPort',
    url: baseURL,
    reuseExistingServer: false,
  },
  outputDir: '../../test-results/retro-steer',
  reporter: [['list'], ['json', { outputFile: 'steer-tests.json' }]],
  timeout: 180000,
  expect: { timeout: 15000 },
  use: { ...base.use, baseURL, viewport: { width: 1512, height: 960 } },
});
