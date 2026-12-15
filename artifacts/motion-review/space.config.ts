import {defineConfig} from '@playwright/test';
import base from '../../playwright.config';

export default defineConfig({
  ...base, testDir: '.', testMatch: 'space.spec.ts', outputDir: '../../test-results/motion-space',
  use: { ...base.use, viewport: { width: 880, height: 520 } },
});
