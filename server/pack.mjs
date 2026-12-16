// Cross-build for Windows x64. All inputs must have been staged locally.
// This script never downloads dependencies or executes the target binaries.
import { constants } from 'node:fs';
import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { coreFiles, requireRuntime, validatePath, verifyPack, writeManifest, vcRuntime } from './verify-pack.mjs';

const project = fileURLToPath(new URL('../', import.meta.url));
const staging = resolve(project, 'test-results/evidence/windows');
const { values } = parseArgs({
  options: {
    name: { type: 'string', default: 'Synapse-Windows-x64' },
    out: { type: 'string', default: join(project, 'offline') },
    runtime: { type: 'string', default: staging },
    node: { type: 'string' },
    python: { type: 'string' },
    'node-modules': { type: 'string' },
    help: { type: 'boolean', short: 'h' },
  },
});
if (values.help) {
  console.log(
    'node server/pack.mjs [--name Synapse-Windows-x64] [--out offline] [--runtime DIR] [--node DIR] [--python DIR] [--node-modules DIR]',
  );
  console.log('默认从 test-results/evidence/windows/{node,python,node_modules} 读取 Windows x64 运行时。');
  process.exit(0);
}
const node = resolve(values.node || join(values.runtime, 'node'));
const python = resolve(values.python || join(values.runtime, 'python'));
const modules = resolve(values['node-modules'] || join(values.runtime, 'node_modules'));

function launcher(mode) {
  // Keep the command file ASCII and relative. cmd.exe takes the quoted
  // Unicode path directly from %~dp0, including on drives with spaces.
  return [
    '@echo off',
    'setlocal EnableExtensions DisableDelayedExpansion',
    'chcp 65001 >nul',
    'pushd "%~dp0" || (echo Unable to access package directory. & pause & exit /b 1)',
    'set "NODE_OPTIONS="',
    'set "NODE_PATH="',
    'set "PYTHONHOME="',
    'set "PYTHONPATH="',
    'set "PYTHONNOUSERSITE=1"',
    'set "PATH=%CD%\\bin;%CD%\\server\\.retro\\Scripts;%SystemRoot%\\System32;%SystemRoot%"',
    ...(mode === '--start'
      ? [
          'if not defined SYNAPSE_PORT set "SYNAPSE_PORT=5188"',
          'echo Starting Synapse Studio - default http://127.0.0.1:5188/',
        ]
      : []),
    '"bin\\node.exe" "server\\verify-pack.mjs" ' + mode,
    'set "SYNAPSE_EXIT=%ERRORLEVEL%"',
    'popd',
    mode === '--start' ? 'if not "%SYNAPSE_EXIT%"=="0" pause' : 'pause',
    'exit /b %SYNAPSE_EXIT%',
    '',
  ].join('\r\n');
}

async function exists(file) {
  try {
    await lstat(file);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

const skip =
  /^(?:\.bin|\.cache|\.DS_Store|\.git(?:hub)?|__pycache__|tests?|__tests__|tests?data|testing-data|examples?|samples?|docs?|coverage|benchmarks?|\.pytest_cache|\.mypy_cache|\.npmrc|\.netrc|\.env(?:\..*)?|Thumbs\.db|desktop\.ini)$|\.(?:pyc|pyo|tmp|part|partial|log|map|bak|tsbuildinfo|key|pem|pfx|p12|crt)$|(?:^|\.)(?:test|spec)\.[cm]?[jt]sx?$/i;
const webAsset = /^assets\/.+\.(?:js|css|json|wasm|svg|png|ico|woff2?|ttf|webp|jpe?g|gif|txt|data)$/i;

// Python is the official embeddable distribution with a curated set of wheels.
// A host site-packages directory or an unrelated user's package is never cloned.
const wheelRoots = new Set([
  'numpy',
  'onnxruntime',
  'rdkit',
  'rdchiral',
  'pillow',
  'pil',
  'google',
  'protobuf',
  'sympy',
  'mpmath',
  'coloredlogs',
  'humanfriendly',
  'flatbuffers',
  'packaging',
  'pyreadline3',
  'msvc_runtime',
]);
function pythonFile(folder, entry) {
  const name = entry.name.toLowerCase();
  if (!folder)
    return entry.isDirectory()
      ? name === 'lib'
      : /^(?:python(?:w)?\.exe|python312\.(?:zip|_pth)|python\.cat|license\.txt|[\w.-]+\.(?:pyd|dll))$/.test(name);
  if (folder.toLowerCase() === 'lib') return name === 'site-packages';
  if (folder.toLowerCase() === 'lib/site-packages') {
    if (entry.isDirectory()) return wheelRoots.has(name.replace(/(?:-[\w.]+\.dist-info|\.libs)$/, ''));
    return ['coloredlogs.pth', 'msvc_runtime.cp312-win_amd64.pyd', 'isympy.py', 'readline.py'].includes(name);
  }
  return !/\.(?:whl|lib|pdb|pyi|pxd|f90|pyf|c|cpp|h)$/i.test(entry.name);
}

async function main() {
  if (!values.name || values.name !== values.name.trim() || values.name.includes('/'))
    throw Error('请输入单层离线包目录名。');
  validatePath('dist/assets/' + values.name);
  const output = resolve(values.out);
  const target = join(output, values.name);
  if (await exists(target)) throw Error('目标目录已存在，请通过 --name 指定新的版本目录。');
  const files = new Map();
  const checked = new Set();
  async function plainDirectory(dir) {
    if (checked.has(dir)) return;
    const info = await lstat(dir);
    if (info.isSymbolicLink() || !info.isDirectory()) throw Error('目录不能是外部链接 ' + dir);
    checked.add(dir);
  }
  async function add(sourceBase, local, name) {
    validatePath(name);
    const parts = local.split('/');
    let base = sourceBase;
    await plainDirectory(base);
    for (const segment of parts.slice(0, -1)) {
      base = join(base, segment);
      await plainDirectory(base);
    }
    const source = join(sourceBase, ...parts);
    const info = await lstat(source);
    if (info.isSymbolicLink() || !info.isFile()) throw Error('文件不能是外部链接 ' + name);
    if (files.has(name)) throw Error('打包输入重复 ' + name);
    files.set(name, source);
  }
  async function copyTree(base, destination, kind, folder = '') {
    const directory = join(base, folder);
    await plainDirectory(directory);
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const file = folder ? folder + '/' + entry.name : entry.name;
      if (entry.isSymbolicLink()) throw Error('打包输入含符号链接 ' + destination + '/' + file);
      if (skip.test(entry.name)) continue;
      if (entry.name.startsWith('.') && entry.name !== '.libs' && !entry.name.startsWith('.load-order-')) continue;
      if (/\.(?:dylib|so(?:\.\d+)*|bundle|dSYM)$/i.test(entry.name)) throw Error('发现非 Windows 原生文件 ' + file);
      if (kind === 'python' && !pythonFile(folder, entry)) continue;
      if (entry.isDirectory()) {
        if (kind === 'web' && !folder && file !== 'assets') continue;
        await copyTree(base, destination, kind, file);
        continue;
      }
      if (!entry.isFile()) throw Error('不接受特殊文件 ' + file);
      if (kind === 'web' && file !== 'index.html' && file !== 'favicon.svg' && !webAsset.test(file)) continue;
      if (
        kind === 'modules' &&
        !(
          /\.(?:js|cjs|mjs|json|wasm|dll|node|gbnf|bnf|txt|md)$/i.test(entry.name) ||
          /^(?:license|copying|notice)/i.test(entry.name)
        )
      )
        continue;
      await add(base, file, destination + '/' + file);
    }
  }

  // Fixed app/model paths only. Never copy the repository, host venv,
  // downloaded archives, .env files, test/validation CSVs or partial weights.
  for (const name of coreFiles) {
    if (name === 'start.cmd' || name === 'verify.cmd' || name.startsWith('dist/')) continue;
    if (name.startsWith('bin/')) await add(node, name.slice(4), name);
    else await add(project, ['update.cmd','WINDOWS.txt'].includes(name) ? 'server/'+name : name, name);
  }
  await copyTree(join(project, 'dist'), 'dist', 'web');
  await copyTree(python, 'server/.retro/Scripts', 'python');
  await copyTree(modules, 'server/node_modules', 'modules');

  // Both executables load MSVC-linked native extensions. Keep the three
  // app-local redistributables beside each executable, with no PATH reliance.
  const nodeFiles = await readdir(node);
  const pythonFiles = await readdir(python);
  for (const dll of vcRuntime) {
    const nodeCopy = nodeFiles.find((file) => file.toLowerCase() === dll);
    const pyCopy = pythonFiles.find((file) => file.toLowerCase() === dll);
    if (!nodeCopy && !pyCopy) throw Error('请在 Windows 运行时 node/ 或 python/ 目录放入 x64 ' + dll);
    await add(nodeCopy ? node : python, nodeCopy || pyCopy, 'bin/' + dll);
    if (!pyCopy) await add(node, nodeCopy, 'server/.retro/Scripts/' + dll);
  }

  // Prevent an embedded interpreter from falling back to the build host or
  // importing site packages from an existing desktop Python installation.
  const pth = (await readFile(join(python, 'python312._pth'), 'utf8'))
    .split(/\r?\n/)
    .map((s) => s.trim().replaceAll('\\', '/'))
    .filter((s) => s && !s.startsWith('#'));
  const resolved = pth
    .filter((s) => s !== 'import site')
    .map((s) => {
      if (s.includes(':') || s.startsWith('/') || s.startsWith('import '))
        throw Error('Python 路径必须为包内相对路径。');
      const path = posix.join('server/.retro/Scripts', s);
      if (path !== 'server/retro' && path !== 'server/.retro/Scripts' && !path.startsWith('server/.retro/Scripts/'))
        throw Error('Python 路径超出运行时目录。');
      return path;
    });
  if (!resolved.includes('server/retro') || !resolved.includes('server/.retro/Scripts/python312.zip'))
    throw Error('python312._pth 需要包含 python312.zip 和 ../../retro。');

  // Every npm package root must be present in the project's pinned lockfile.
  const lock = JSON.parse(await readFile(join(project, 'server/package-lock.json'), 'utf8'));
  const packages = new Set();
  for (const name of files.keys())
    if (name.startsWith('server/node_modules/')) {
      const match = name.slice(7).match(/^(.+\/)?node_modules\/(?:@[^/]+\/)?[^/]+(?=\/)/);
      if (!match) throw Error('未知的 npm 运行文件 ' + name);
      packages.add(match[0]);
    }
  for (const pkg of packages) {
    const file = files.get('server/' + pkg + '/package.json');
    if (!file || !lock.packages[pkg]) throw Error('依赖未锁定 ' + pkg);
    const info = JSON.parse(await readFile(file, 'utf8'));
    if (info.version !== lock.packages[pkg].version) throw Error('依赖版本与锁文件不匹配 ' + pkg);
  }

  const names = [...files.keys(), 'start.cmd', 'verify.cmd'];
  requireRuntime(names);
  await mkdir(output, { recursive: true });
  const draft = await mkdtemp(join(output, '.synapse-pack-'));
  console.log('正在组装 Windows x64 离线目录，共 ' + names.length + ' 个文件。');
  const entries = [...files];
  for (let i = 0; i < entries.length; i += 12)
    await Promise.all(
      entries.slice(i, i + 12).map(async ([name, source]) => {
        const path = join(draft, ...name.split('/'));
        await mkdir(dirname(path), { recursive: true });
        await copyFile(source, path, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
      }),
    );
  await writeFile(join(draft, 'start.cmd'), launcher('--start'), { flag: 'wx' });
  await writeFile(join(draft, 'verify.cmd'), launcher('--runtime'), { flag: 'wx' });
  await writeManifest(draft, names);
  const result = await verifyPack(draft);
  if (await exists(target)) throw Error('目标目录已出现，请换用新的版本目录。');
  await rename(draft, target);
  console.log('离线包已在构建机完成静态校验。' + target);
  console.log(
    'SHA-256 · ' + result.files + ' 个文件 · ' + result.bytes + ' 字节。请在目标 Windows 机器上运行 verify.cmd。',
  );
}

main().catch((error) => {
  console.error('打包失败。' + error.message);
  process.exitCode = 1;
});
