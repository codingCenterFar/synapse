import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const cwd = fileURLToPath(new URL('.', import.meta.url));
const python = resolve(cwd, '.retro', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
const run = (bin, ...args) => execFileSync(bin, args, { cwd, stdio: 'inherit' });
if (process.argv.includes('--verify')) {
  run(python, '-B', 'retro/assets.py', '--verify');
  run(
    python,
    '-B',
    '-c',
    "import sys; sys.path.insert(0,'retro'); from predict import Predictor; engine=Predictor(); print(len(engine.templates),'templates /',len(engine.stock),'canonical stock structures')",
  );
} else {
  if (!existsSync(python)) run('uv', '--no-cache', 'venv', '--python', '3.12', '.retro');
  run('uv', '--no-cache', 'pip', 'install', '--python', python, '-r', 'retro/requirements.txt');
  run(python, '-B', 'retro/assets.py');
}
