import { defineConfig } from '@playwright/test';
import base from '../../playwright.config';
const baseURL = 'http://127.0.0.1:4197';
export default defineConfig({
  ...base,
  testDir: '../../tests',
  outputDir: '../studio-browser',
  reporter: [['list'], ['json', { outputFile: '../../artifacts/studio-2026-12-12/playwright.json' }]],
  use: { ...base.use, baseURL, trace: 'retain-on-failure' },
  webServer: {
    cwd: '../..',
    command: 'npm run preview -- --port 4197 --strictPort',
    url: baseURL, reuseExistingServer: false,
  },
});
