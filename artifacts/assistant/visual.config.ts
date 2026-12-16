import { defineConfig } from '@playwright/test';
import base from '../../playwright.config';

const baseURL = 'http://127.0.0.1:4187';
export default defineConfig({
  ...base,
  testDir: '.',
  testMatch: '*.spec.ts',
  webServer: { command: 'npm run preview -- --port 4187 --strictPort', url: baseURL, reuseExistingServer: true },
  outputDir: '../../test-results/assistant-visual',
  reporter: [['list'], ['json', { outputFile: 'visual.json' }]],
  timeout: 180000,
  expect: { timeout: 15000 },
  use: { ...base.use, baseURL, viewport: { width: 1512, height: 982 } },
});
