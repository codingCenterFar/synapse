import {defineConfig} from '@playwright/test';
import base from '../../playwright.config';
export default defineConfig({
  ...base,
  testDir:'.',
  testMatch:'*.spec.ts',
  outputDir:'../../test-results/assistant-visual',
  reporter:'list',
  timeout:180000,
  expect:{timeout:13000},
  use:{...base.use,viewport:{width:1512,height:982}},
});
