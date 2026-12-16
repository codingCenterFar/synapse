import { defineConfig } from '@playwright/test';
import base from './offline.config';
const baseURL = 'http://127.0.0.1:4272';
export default defineConfig({
  ...base,
  workers: 2,
  testDir: '../../tests',
  outputDir: '../../test-results/evidence-all',
  webServer: {
    command: 'node ../../server/intranet.mjs',
    url: baseURL,
    reuseExistingServer: false,
    env: { SYNAPSE_PORT: '4272', SYNAPSE_NO_OPEN: '1' },
  },
  use: { ...base.use, baseURL, viewport: { width: 1440, height: 1100 } },
  reporter: [['list'], ['./checkpoint.ts'], ['json', { outputFile: 'all.json' }]],
});
