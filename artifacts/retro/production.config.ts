import { defineConfig } from '@playwright/test';
import base from '../../playwright.config';

const baseURL = 'http://127.0.0.1:4195';
export default defineConfig({
  ...base,
  testDir: '../../tests',
  workers: 1,
  outputDir: '../../test-results/retro-production',
  webServer: { command: 'npm run preview -- --port 4195 --strictPort', url: baseURL, reuseExistingServer: true },
  use: { ...base.use, baseURL },
  reporter: [['list'], ['json', { outputFile: 'playwright.json' }]],
});
