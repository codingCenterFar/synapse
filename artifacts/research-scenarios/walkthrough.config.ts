import { defineConfig } from '@playwright/test';
import base from '../../playwright.config';
const baseURL = 'http://127.0.0.1:4197';
export default defineConfig({
  ...base,
  testDir: '.',
  testMatch: 'walkthrough.spec.ts',
  outputDir: '../../test-results/scenarios-recording',
  timeout: 90000,
  webServer: { command: 'npm run preview -- --port 4197 --strictPort', url: baseURL, reuseExistingServer: true },
  use: { ...base.use, baseURL, actionTimeout: 8500 },
});
