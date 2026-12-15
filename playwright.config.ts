import { defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';
const baseURL = process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:5173';
const chromePath = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
export default defineConfig({
  testDir: './tests',
  timeout: 90000,
  expect: { timeout: 30000 },
  workers: 1,
  webServer: { command: process.env.PLAYWRIGHT_BASE_URL ? 'npm run preview -- --port 4173' : 'npm run dev -- --port 5173', url: baseURL, reuseExistingServer: true, timeout: 60000 },
  reporter: 'list',
  use: {
    baseURL,
    viewport: { width: 1440, height: 1100 },
    headless: true,
    launchOptions: existsSync(chromePath) ? { executablePath: chromePath } : {},
    screenshot: 'only-on-failure',
  },
});
