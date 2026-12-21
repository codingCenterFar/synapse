// Bundle the exact route, evidence, validation and draft code used in the UI.
// No browser, external runtime package or TS loader is required on the server.
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
const here = fileURLToPath(new URL('.', import.meta.url));
await build({
  absWorkingDir: here,
  entryPoints: ['station-kernel.ts'],
  outfile: 'station-kernel.mjs',
  platform: 'node',
  target: 'node22',
  format: 'esm',
  bundle: true,
  minify: true,
  define: { 'import.meta.hot': 'undefined', 'import.meta.env': '{}', 'process.env.NODE_ENV': '"production"' },
  banner: {
    js: "import {createRequire as nodeRequire} from 'node:module';const require=nodeRequire(import.meta.url);",
  },
  plugins: [
    {
      name: 'station-transport',
      setup(b) {
        b.onResolve({ filter: /\/network$/ }, (a) =>
          a.importer.includes('/src/') || a.importer.includes('\\src\\')
            ? { path: here + 'station-access.ts' }
            : null,
        );
      },
    },
  ],
});
