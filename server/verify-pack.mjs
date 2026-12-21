// Uses only Node built-ins until the full package has passed integrity checks.
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readFile, realpath, rename, writeFile } from 'node:fs/promises';
import { spawn, spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const manifestName = 'SHA256SUMS';
export const coreFiles = [
  'start.cmd',
  'verify.cmd',
  'update.cmd',
  'WINDOWS.txt',
  'server/SOURCES.md',
  'server/STATION.md',
  'server/DISCOVERY.md',
  'server/FRONTIER.md',
  'server/SEMINAR.md',
  'server/STATION-API.md',
  'server/ACCS-MONITOR.md',
  'server/station-release/station.ps1',
  'server/ENTERPRISE.md',
  'server/RESEARCH-SPACE.md',
  'server/catalog/README.md',
  'bin/node.exe',
  'bin/LICENSE',
  'dist/index.html',
  ...[
    'intranet',
    'station',
    'station-submit',
    'station-program',
    'station-frontier',
    'station-seminar',
    'seminar-model',
    'seminar-read',
    'station-discovery',
    'station-campaign',
    'station-autonomy',
    'station-dispatch',
    'station-service',
    'station-db',
    'station-kernel',
    'station-models',
    'station-notify',
    'station-release/station-start',
    'access',
    'retro',
    'evidence',
    'assistant',
    'route-provider',
    'accs',
    'assistant-prompts',
    'enterprise-llm',
    'model-sessions',
    'language-worker',
    'scholar',
    'update-data',
    'verify-pack',
  ].map((f) => 'server/' + f + '.mjs'),
  'server/catalog/papers.json',
  'server/catalog/targets.json',
  'server/UPDATE-DATA.md',
  ...['assets', 'predict', 'evidence', 'evidence_index'].map((f) => 'server/retro/' + f + '.py'),
  'server/models/Qwen3-1.7B-Q8_0.gguf',
  ...[
    'model.onnx',
    'uspto_filter_model.onnx',
    'uspto_templates.csv.gz',
    'stock.smi',
    'n1-stock.txt',
    'n5-stock.txt',
  ].map((f) => 'server/models/retro/' + f),
  ...[
    'train.csv',
    'manifest.json',
    'keys.npy',
    'lengths.npy',
    'offsets.npy',
    'positions.npy',
    'postings.npy',
    'products.npy',
    'rows.npy',
  ].map((f) => 'server/models/evidence/' + f),
];
export const vcRuntime = ['msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll'];
const managed = new Set(coreFiles);
for (const dll of vcRuntime) managed.add('bin/' + dll);
const forbidden =
  /(?:^|\/)(?:\.env(?:\..*)?|\.git|\.npmrc|\.netrc|\.ssh|\.aws|\.cache|__pycache__|\.DS_Store|Thumbs\.db|credentials(?:\..*)?|secrets?(?:\..*)?)$|\.(?:key|pem|pfx|p12|crt|log|part|partial|tmp|pyc|pyo)$/i;
export function validatePath(name) {
  if (typeof name !== 'string' || !name || name.length > 4096 || /[\x00-\x1f<>:"\\|?*]/.test(name))
    throw Error('离线包文件名无效。');
  for (const segment of name.split('/')) {
    if (
      !segment ||
      /[. ]$/.test(segment) ||
      /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(segment) ||
      forbidden.test(segment)
    )
      throw Error('离线包路径含保留名称或禁止内容。');
  }
  if (
    !managed.has(name) &&
    !/^dist\/(?:assets\/|favicon\.svg$)|^server\/(?:\.retro\/Scripts|node_modules)\//.test(name)
  )
    throw Error('文件不在离线包白名单中。');
  if (
    /\.(?:dylib|so(?:\.\d+)*|bundle|a|dSYM)$/i.test(name) ||
    /(?:^|\/)(?:@node-llama-cpp\/(?!win-x64\/)|@reflink\/reflink-(?:darwin|linux))/.test(name)
  )
    throw Error('不允许打包其他平台的文件 ' + name);
}

function paths(names) {
  if (!names.length) throw Error('离线包清单为空。');
  const folded = new Set();
  for (const name of names) {
    validatePath(name);
    const key = name.normalize('NFC').toLowerCase();
    if (folded.has(key)) throw Error('重复或大小写冲突的清单路径 ' + name);
    folded.add(key);
  }
  return names;
}

// Check native image signatures too. A renamed Mach-O, ELF or ARM/32-bit
// Windows binary must not silently pass a cross-build on a different host.
function binary(header, name) {
  const magic = header.subarray(0, 4).toString('hex');
  if (
    [
      '7f454c46',
      'feedface',
      'feedfacf',
      'cefaedfe',
      'cffaedfe',
      'cafebabe',
      'bebafeca',
      'cafebabf',
      'bfbafeca',
    ].includes(magic)
  )
    throw Error('非 Windows 原生文件 ' + name);
  if (!/\.(?:dll|exe|node|pyd)$/i.test(name) && !magic.startsWith('4d5a')) return;
  const offset = header.length >= 64 ? header.readUInt32LE(60) : 0;
  if (
    !magic.startsWith('4d5a') ||
    offset < 64 ||
    offset + 26 > header.length ||
    header.readUInt32LE(offset) !== 0x4550 ||
    header.readUInt16LE(offset + 4) !== 0x8664 ||
    header.readUInt16LE(offset + 24) !== 0x20b
  )
    throw Error('需要 Windows x64 PE32+ 文件 ' + name);
}

async function inspect(root, name, checked) {
  const parts = name.split('/');
  let directory = root;
  for (const segment of parts.slice(0, -1)) {
    directory = join(directory, segment);
    if (!checked.has(directory)) {
      const info = await lstat(directory);
      if (!info.isDirectory() || info.isSymbolicLink()) throw Error('目录不是实际目录 ' + name);
      checked.add(directory);
    }
  }
  const path = join(root, ...parts);
  const info = await lstat(path);
  if (!info.isFile() || info.isSymbolicLink()) throw Error('不接受符号链接或特殊文件 ' + name);
  const hash = createHash('sha256');
  if (info.size <= 262144) {
    const data = await readFile(path);
    binary(data, name);
    hash.update(data);
  } else {
    let first = true;
    for await (const chunk of createReadStream(path, { highWaterMark: 1048576 })) {
      if (first) {
        binary(chunk, name);
        first = false;
      }
      hash.update(chunk);
    }
  }
  return { name, size: info.size, hash: hash.digest('hex') };
}

async function measure(root, names, expected) {
  const checked = new Set();
  const rows = [];
  for (let i = 0; i < names.length; i += 12) {
    const group = await Promise.all(names.slice(i, i + 12).map((name) => inspect(root, name, checked)));
    for (const row of group) {
      if (expected && expected.get(row.name) !== row.hash) throw Error('SHA-256 不匹配 ' + row.name);
      rows.push(row);
    }
  }
  return rows;
}

async function readManifest(root) {
  const path = join(root, manifestName);
  const info = await lstat(path);
  if (!info.isFile() || info.size > 16 * 1024 * 1024) throw Error('离线校验清单无效。');
  const raw = await readFile(path, 'utf8');
  const rows = raw
    .replace(/\r?\n$/, '')
    .split(/\r?\n/)
    .map((line) => {
      const match = /^([a-f0-9]{64})  (.+)$/.exec(line);
      if (!match) throw Error('离线校验清单格式无效。');
      return [match[2], match[1]];
    });
  paths(rows.map(([name]) => name));
  return new Map(rows);
}

function summary(rows) {
  return { files: rows.length, bytes: rows.reduce((sum, row) => sum + row.size, 0) };
}

/** Create from a packer's explicit list, or refresh exactly the old list during
 * an approved data update. Never discover files by scanning the user's folder. */
export async function writeManifest(directory, initialNames) {
  const root = await realpath(directory);
  let names;
  try {
    names = [...(await readManifest(root)).keys()];
  } catch (err) {
    if (err.code !== 'ENOENT' || !initialNames) throw err;
    names = paths([...initialNames].sort());
  }
  const rows = await measure(root, names);
  const contents = rows.map((row) => row.hash + '  ' + row.name + '\n').join('');
  const temporary = join(root, '.sha256-' + randomUUID());
  await writeFile(temporary, contents, { flag: 'wx' });
  await rename(temporary, join(root, manifestName));
  return summary(rows);
}

export async function verifyPack(directory) {
  const root = await realpath(directory);
  const hashes = await readManifest(root);
  const rows = await measure(root, [...hashes.keys()], hashes);
  return summary(rows);
}

export function requireRuntime(names) {
  const files = new Set(names);
  for (const worker of ['pdf.worker', 'analyst.worker']) {
    if (!names.some((name) => name.startsWith('dist/assets/' + worker) && name.endsWith('.js'))) {
      throw Error('离线包缺少本地工作线程 ' + worker);
    }
  }
  for (const name of [
    ...coreFiles,
    ...vcRuntime.flatMap((dll) => ['bin/' + dll, 'server/.retro/Scripts/' + dll]),
    'server/.retro/Scripts/python.exe',
    'server/.retro/Scripts/python312.dll',
    'server/.retro/Scripts/python312.zip',
    'server/.retro/Scripts/python312._pth',
    'server/node_modules/node-llama-cpp/package.json',
    'server/node_modules/@node-llama-cpp/win-x64/package.json',
    'server/node_modules/@node-llama-cpp/win-x64/dist/index.js',
    'server/node_modules/@node-llama-cpp/win-x64/bins/win-x64/_nlcBuildMetadata.json',
    'server/node_modules/@node-llama-cpp/win-x64/bins/win-x64/ggml-cpu-x64.dll',
  ]) {
    if (!files.has(name) && !(name.endsWith('.dll') && names.some((n) => n.toLowerCase() === name.toLowerCase())))
      throw Error('离线包缺少 ' + name);
  }
  for (const suffix of [
    '/llama-addon.node',
    '/rdkit/__init__.py',
    '/onnxruntime/__init__.py',
    '/numpy/__init__.py',
    '/rdchiral/main.py',
  ]) {
    if (!names.some((name) => name.endsWith(suffix))) throw Error('离线包缺少必需的运行库 ' + suffix);
  }
}

async function runtime(root) {
  // Only a Windows target can perform these checks. No pip/npm, remote API or
  // dynamic native-language build is needed.
  const dir = join(root, 'server');
  const python = join(dir, '.retro', 'Scripts', 'python.exe');
  const run = (args, input) => {
    const result = spawnSync(python, ['-X', 'utf8', '-B', '-u', ...args], {
      cwd: dir,
      input,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 180000,
      maxBuffer: 8 * 1024 * 1024,
      env: { ...process.env, PYTHONUTF8: '1', PYTHONNOUSERSITE: '1', OPENBLAS_NUM_THREADS: '1', OMP_NUM_THREADS: '1' },
    });
    if (result.error || result.status !== 0)
      throw Error(result.error?.message || result.stderr.slice(-1000) || 'Python 自检失败。');
    return result.stdout;
  };
  const options = { maxSteps: 2, maxRoutes: 1, strategy: 'balanced' };
  const sample = { input: { smiles: 'CC(=O)Oc1ccccc1C(=O)O', mode: 'molecule' }, options };
  const { result: response } = JSON.parse(run(['retro/predict.py'], JSON.stringify(sample) + '\n'));
  if (response?.source !== 'api' || !response.routes?.length) throw Error('本地预测没有返回测试结果。');
  console.log('本机逆合成模型已返回测试候选。');
  run(['retro/evidence_index.py', '--verify']);
  const route = response.routes[0],
    first = route.reactions[0];
  const structure = (id) => route.nodes.find((n) => n.id === id).smiles;
  const step = { reactionId: first.id, inputs: first.inputs.map(structure), output: structure(first.output) };
  const record = JSON.parse(run(['retro/evidence.py'], JSON.stringify({ steps: [step] }) + '\n'));
  if (record.reactionId !== step.reactionId || record.state === 'unavailable') throw Error('条件索引自检失败。');
  const { validateCatalog } = await import('./scholar.mjs');
  validateCatalog(JSON.parse(await readFile(join(dir, 'catalog/papers.json'), 'utf8')));
  console.log('条件索引和本地论文题录已核对。');
  const { getLlama } = await import('node-llama-cpp');
  const llama = await getLlama({ gpu: false, build: 'never', skipDownload: true, progressLogs: false });
  try {
    const model = await llama.loadModel({ modelPath: join(dir, 'models/Qwen3-1.7B-Q8_0.gguf') });
    await model.dispose();
  } finally {
    await llama.dispose();
  }
  console.log('本机语言模型载入成功。');
}

async function main() {
  const args = process.argv.slice(2);
  const mode = args[0] || '';
  if (args.length > 1 || (mode.startsWith('--') && !['--start', '--runtime'].includes(mode)))
    throw Error('用法 node server/verify-pack.mjs [离线包目录 | --runtime | --start]');
  const root = await realpath(mode && !mode.startsWith('--') ? mode : resolve(here, '..'));
  const names = [...(await readManifest(root)).keys()];
  requireRuntime(names);
  console.log('正在核对 Windows x64 离线包，请稍候…');
  const { files, bytes } = await verifyPack(root);
  console.log('SHA-256 通过，共 ' + files + ' 个文件，' + bytes + ' 字节。');
  if (mode !== '--start' && mode !== '--runtime') return;
  if (process.platform !== 'win32' || process.arch !== 'x64') throw Error('运行时自检与启动需要 Windows x64。');
  if (mode === '--runtime') return runtime(root);
  await import('./intranet.mjs');
  if (!process.env.SYNAPSE_ORIGIN && process.env.SYNAPSE_NO_OPEN !== '1') {
    const url = 'http://127.0.0.1:' + Number(process.env.SYNAPSE_PORT || 5188) + '/';
    setTimeout(() => {
      const browser = spawn(join(process.env.SystemRoot, 'explorer.exe'), [url], { detached: true, stdio: 'ignore' });
      browser.on('error', () => console.log('请在浏览器打开 ' + url));
      browser.unref();
    }, 500).unref();
  }
}

if (import.meta.main)
  main().catch((error) => {
    console.error('离线校验失败。' + error.message);
    process.exitCode = 1;
  });
