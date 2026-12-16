import {defineConfig} from '@playwright/test';
import base from './production.config';

const baseURL='http://127.0.0.1:4197';
export default defineConfig({
  ...base,workers:2,
  testDir:'../../tests',
  outputDir:'../../test-results/retro-final',
  webServer:{command:'npm run preview -- --port 4197 --strictPort',url:baseURL,reuseExistingServer:false},
  use:{...base.use,baseURL,screenshot:'off'},
  reporter:[['list'],['./checkpoint.ts'],['json',{outputFile:'final.json'}]]
});
