import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import evidence from './server/evidence.mjs';
import retro from './server/retro.mjs';
import assistant from './server/assistant.mjs';
import routeProvider from './server/route-provider.mjs';
import accs from './server/accs.mjs';
import workbench from './server/workbench.mjs';

export default defineConfig({
  plugins: [react(), assistant(), retro(), evidence(), workbench(), routeProvider(), accs()],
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
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return;
          if (id.includes('/openchemlib/')) return 'vendor-chemistry';
          if (id.includes('/three/')) return 'vendor-three';
          if (id.includes('/@xyflow/') || id.includes('/@dagrejs/')) return 'vendor-flow';
          if (id.includes('/@radix-ui/') || id.includes('/lucide-react/')) return 'vendor-ui';
          if (
            id.includes('/react/') ||
            id.includes('/react-dom/') ||
            id.includes('/scheduler/') ||
            id.includes('/zustand/')
          ) {
            return 'vendor-react';
          }
        },
      },
    },
  },
});
