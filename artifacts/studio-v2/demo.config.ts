import { defineConfig } from '@playwright/test';
import base from '../../playwright.config';
const baseURL = 'http://127.0.0.1:4199';
export default defineConfig({
  ...base,
  testDir: '.',
  testMatch: 'demo.spec.ts',
  timeout: 110000,
  workers: 1,
  outputDir: '../../test-results/studio-v2-demo',
  webServer: { command: 'npm run preview -- --port 4199 --strictPort', url: baseURL, reuseExistingServer: true },
  use: { ...base.use, baseURL, viewport: { width: 1440, height: 900 }, actionTimeout: 12000 },
});
