import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import evidence from './server/evidence.mjs';
import retro from './server/retro.mjs';
import assistant from './server/assistant.mjs';
import routeProvider from './server/route-provider.mjs';
import accs from './server/accs.mjs';

export default defineConfig({
  plugins: [react(), assistant(), retro(), evidence(), routeProvider(), accs()],
  server: {
    watch: { usePolling: true, interval: 300, ignored: ['**/server/models/**', '**/server/.retro/**'] },
    fs: {
      deny: [
        '.env',
        '.env.*',
        '*.{crt,pem}',
        '**/.git/**',
        '**/server/models/**',
        '**/server/.retro/**',
        '**/offline/**',
        '**/test-results/**',
        '**/*.gguf',
        '**/*.onnx',
      ],
    },
  },
  // Ketcher imports CommonJS Babel/runtime and chemistry dependencies. Prebundle
  // the entire integration so dev mode never serves those files as raw ESM.
  optimizeDeps: { include: ['ketcher-react', 'ketcher-core', 'ketcher-standalone'] },
  build: {
    chunkSizeWarningLimit: 1800,
    // Ketcher core ships ESM with a conditional require('raphael'). Vite's
    // default node_modules include covers it, but mixed modules need opting in.
    commonjsOptions: { transformMixedEsModules: true },
  },
});
