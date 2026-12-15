import { defineConfig } from '@playwright/test';
import base from './performance.config';
export default defineConfig({
  ...base,
  testMatch: 'layouts.spec.ts',
  reporter: [['list'], ['json', { outputFile: '../../artifacts/studio-2026-12-12/viewports.json' }]],
});
