import { defineConfig } from '@playwright/test';
import base from '../../playwright.config';

const baseURL = 'http://127.0.0.1:4196';
export default defineConfig({
  ...base,
  testDir: '.',
  testMatch: 'cold-start.spec.ts',
  use: { ...base.use, baseURL, viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' },
  webServer: {
    cwd: '../..',
    command: 'npm run preview -- --port 4196 --strictPort',
    url: baseURL, reuseExistingServer: false,
  },
});
