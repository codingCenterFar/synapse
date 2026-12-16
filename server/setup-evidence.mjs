import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { validateCatalog } from './scholar.mjs';
const cwd = fileURLToPath(new URL('.', import.meta.url));
const python = resolve(cwd, '.retro', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
const data = JSON.parse(readFileSync(resolve(cwd, 'catalog/papers.json'), 'utf8'));
validateCatalog(data);
console.log(
  'DOI records:',
  data.entries.reduce((count, e) => count + e.papers.length, 0),
);
execFileSync(python, ['-B', 'retro/evidence_index.py', ...process.argv.slice(2)], { cwd, stdio: 'inherit' });
