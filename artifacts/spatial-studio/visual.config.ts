import { defineConfig } from '@playwright/test';
import base from '../../playwright.config';
const baseURL = 'http://127.0.0.1:4194';
export default defineConfig({
  ...base,
  testDir: '.',
  testMatch: 'visual.spec.ts',
  workers: 1,
  outputDir: '../../test-results/spatial-visual',
  webServer: { command: 'npm run preview -- --port 4194 --strictPort', url: baseURL, reuseExistingServer: true },
  use: { ...base.use, baseURL, viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 },
});
