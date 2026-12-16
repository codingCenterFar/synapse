import { defineConfig } from '@playwright/test';
import base from '../../playwright.config';

const baseURL = 'http://127.0.0.1:4194';
export default defineConfig({
  ...base,
  testDir: '.',
  testMatch: '*.spec.ts',
  workers: 1,
  webServer: {
    command: 'npm run preview -- --port 4194 --strictPort',
    url: baseURL,
    reuseExistingServer: false,
  },
  outputDir: '../../test-results/retro-visual',
  reporter: [['list'], ['json', { outputFile: 'model-tests.json' }]],
  timeout: 180000,
  expect: { timeout: 15000 },
  use: { ...base.use, baseURL, viewport: { width: 1512, height: 960 } },
});
