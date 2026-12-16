import { defineConfig } from '@playwright/test';
import base from '../../playwright.config';
const baseURL = 'http://127.0.0.1:4270';
export default defineConfig({
  ...base,
  workers: 1,
  testDir: '.',
  testMatch: '*.spec.ts',
  timeout: 145000,
  webServer: {
    command: 'npm run intranet',
    url: baseURL,
    reuseExistingServer: false,
    env: { SYNAPSE_PORT: '4270', SYNAPSE_NO_OPEN: '1' },
  },
  outputDir: '../../test-results/evidence-offline',
  reporter: [['list'], ['json', { outputFile: 'intranet.json' }]],
  expect: { timeout: 18000 },
  use: { ...base.use, baseURL, viewport: { width: 1512, height: 960 } },
});
