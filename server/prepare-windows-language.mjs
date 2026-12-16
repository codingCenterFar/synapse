// Run on the connected build host only. The Windows distribution just needs
// the generated node_modules next to language-worker.mjs, Node, and the GGUF.
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const server = dirname(fileURLToPath(import.meta.url));
const artifacts = resolve(server, '../test-results/evidence');
const cache = join(artifacts, 'npm-cache');
const archives = join(cache, 'win32-x64');
const destination = join(artifacts, 'windows', 'node_modules');
const cpu = '@node-llama-cpp/win-x64';
const reflink = '@reflink/reflink-win32-x64-msvc';
const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'));
const manifest = await readJson(join(server, 'package.json'));
const lock = await readJson(join(server, 'package-lock.json'));
const version = manifest.dependencies['node-llama-cpp'];
if (
  lock.lockfileVersion !== 3 ||
  lock.packages['node_modules/node-llama-cpp'].version !== version ||
  lock.packages['node_modules/' + cpu]?.version !== version
)
  throw new Error('语言包与锁文件版本不一致。');

// Some Windows ARM and CUDA packages also declare cpu=x64. Explicitly select
// the two x64 packages we need before resolving or downloading any archive.
const portable = (name) =>
  (!name.startsWith('@node-llama-cpp/') || name === cpu) &&
  (!name.startsWith('@reflink/reflink-') || name === reflink);
for (const [path, entry] of Object.entries(lock.packages)) {
  const name = path.split('node_modules/').at(-1);
  if (!portable(name)) {
    if (!entry.optional) throw new Error('意外的平台依赖 ' + name);
    delete lock.packages[path];
    continue;
  }
  if (entry.optionalDependencies) {
    for (const optional of Object.keys(entry.optionalDependencies)) {
      if (!portable(optional)) delete entry.optionalDependencies[optional];
    }
  }
}
const packages = Object.entries(lock.packages).filter(([name]) => name);
const sha512 = (bytes) => 'sha512-' + createHash('sha512').update(bytes).digest('base64');

async function checkedArchive([path, entry]) {
  const { integrity, version, resolved } = entry;
  const name = path.split('node_modules/').at(-1);
  if (
    !/^sha512-[A-Za-z0-9+/]{86}==$/.test(integrity) ||
    !version ||
    !resolved ||
    !/^(?:node_modules\/(?:@[a-z0-9-]+\/)?[a-z0-9._-]+\/?)+$/i.test(path) ||
    path.split('/').includes('..')
  )
    throw new Error('未锁定的 npm 依赖 ' + path);
  const original = new URL(resolved);
  if (
    !['https://registry.npmmirror.com', 'https://registry.npmjs.org'].includes(original.origin) ||
    !original.pathname.endsWith('.tgz') ||
    original.search ||
    original.hash ||
    original.username ||
    original.password
  )
    throw new Error('不支持的 npm 依赖地址 ' + name);
  const cached = join(archives, Buffer.from(integrity.slice(7), 'base64').toString('hex') + '.tgz');
  entry.resolved = 'file:' + relative(stage, cached).replaceAll('\\', '/');
  try {
    if (sha512(await readFile(cached)) === integrity) return;
    throw new Error('本地缓存 SHA-512 不匹配 ' + name);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  let problem;
  for (const host of new Set([original.origin, 'https://registry.npmjs.org'])) {
    try {
      const res = await fetch(new URL(original.pathname, host), {
        signal: AbortSignal.timeout(60_000),
        credentials: 'omit',
      });
      if (!res.ok || !res.url.startsWith('https://')) throw new Error('HTTP ' + res.status);
      const data = Buffer.from(await res.arrayBuffer());
      if (sha512(data) !== integrity) throw new Error('npm 归档 SHA-512 不匹配');
      const temp = cached + '.' + process.pid;
      await writeFile(temp, data);
      await rename(temp, cached);
      return;
    } catch (error) {
      problem = error;
    }
  }
  throw new Error('无法校验 ' + name + '@' + version, { cause: problem });
}

const nativeBase = cpu + '/bins/win-x64/';
async function inspect(root) {
  if (!(await lstat(root)).isDirectory()) throw new Error('目标不是普通目录。');
  const { buildOptions } = await readJson(join(root, nativeBase, '_nlcBuildMetadata.json'));
  if (buildOptions?.platform !== 'win' || buildOptions.arch !== 'x64' || buildOptions.gpu !== false)
    throw new Error('语言模块编译信息不是 Windows x64 CPU。');
  for (const [path, entry] of packages) {
    const local = await readJson(join(root, path.slice('node_modules/'.length), 'package.json'));
    if (local.name !== path.split('node_modules/').at(-1) || local.version !== entry.version)
      throw new Error('npm 安装产物版本不符 ' + path);
  }
  const native = [];
  const hash = createHash('sha256');
  let files = 0,
    bytes = 0;
  async function visit(prefix = '') {
    const entries = await readdir(join(root, prefix), { withFileTypes: true });
    for (const item of entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const path = prefix + item.name;
      if (item.isDirectory()) {
        await visit(path + '/');
        continue;
      }
      if (!item.isFile()) throw new Error('拒绝符号链接或特殊文件 ' + path);
      if (/\.(?:so(?:\.\d+)*|dylib|exe|a|lib)$/i.test(path)) throw new Error('意外二进制 ' + path);
      const data = await readFile(join(root, path));
      files++;
      bytes += data.length;
      hash.update(path + '\0' + data.length + '\0').update(data);
      if (
        data.subarray(0, 4).equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46])) ||
        ['feedfacf', 'cffaedfe', 'feedface', 'cefaedfe'].includes(data.subarray(0, 4).toString('hex'))
      )
        throw new Error('发现 Mac 或 Linux 二进制文件 ' + path);
      if (!/\.(?:dll|node)$/i.test(path)) continue;
      if (
        !(path.startsWith(nativeBase) || path.startsWith(reflink + '/')) ||
        /cuda|vulkan|metal|arm64|linux/i.test(path)
      )
        throw new Error('非 CPU 模块 ' + path);
      const offset = data.readUInt32LE(60);
      if (
        data.readUInt16LE(0) !== 0x5a4d ||
        data.readUInt32LE(offset) !== 0x4550 ||
        data.readUInt16LE(offset + 4) !== 0x8664 ||
        data.readUInt16LE(offset + 24) !== 0x20b
      )
        throw new Error('不是 Windows AMD64 PE32+ 文件 ' + path);
      native.push(path);
    }
  }
  await visit();
  if (
    !['llama-addon.node', 'ggml-base.dll', 'ggml-cpu-x64.dll', 'llama-common.dll'].every((name) =>
      native.includes(nativeBase + name),
    ) ||
    !native.some((path) => path.startsWith(nativeBase + 'llama.v') && path.endsWith('.dll')) ||
    !native.some((path) => path.startsWith(nativeBase + 'ggml.v') && path.endsWith('.dll'))
  )
    throw new Error('缺少 Windows x64 CPU 语言模块。');
  return { version, packages: packages.length, files, bytes, sha256: hash.digest('hex'), native };
}

await mkdir(archives, { recursive: true });
await mkdir(dirname(destination), { recursive: true });
const stage = await mkdtemp(join(artifacts, 'language-build-'));
try {
  const unique = new Map();
  for (const pair of packages) {
    const [path, entry] = pair;
    const prior = unique.get(entry.integrity);
    if (prior && (prior[1].resolved !== entry.resolved || prior[1].version !== entry.version))
      throw new Error('同一归档有多个来源 ' + path);
    unique.set(entry.integrity, pair);
  }
  const jobs = [...unique.values()];
  let next = 0;
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      while (next < jobs.length) await checkedArchive(jobs[next++]);
    }),
  );
  for (const [, entry] of packages) entry.resolved = unique.get(entry.integrity)[1].resolved;
  console.log('已验证 SHA-512', jobs.length, '个归档，覆盖', packages.length, '个依赖路径');
  await writeFile(join(stage, 'package.json'), JSON.stringify(manifest));
  await writeFile(join(stage, 'package-lock.json'), JSON.stringify(lock));
  // All resolved tarballs are local and pinned to their original integrity.
  const npm = process.env.npm_execpath;
  const args = [
    'ci',
    '--offline',
    '--os=win32',
    '--cpu=x64',
    '--include=optional',
    '--ignore-scripts',
    '--no-bin-links',
    '--no-audit',
    '--no-fund',
    '--no-update-notifier',
    '--cache=' + cache,
  ];
  await promisify(execFile)(npm ? process.execPath : 'npm', npm ? [npm, ...args] : args, {
    cwd: stage,
    env: { ...process.env, npm_config_cache: cache, NODE_LLAMA_CPP_SKIP_DOWNLOAD: 'true' },
  });
  const modules = join(stage, 'node_modules');
  // Do not ship the build host's cache paths or the optional source archive.
  await rm(join(modules, '.package-lock.json'), { force: true });
  await rm(join(modules, 'node-llama-cpp', 'llama', 'gitRelease.bundle'), { force: true });
  await rm(join(modules, nativeBase, 'llama-addon.lib'), { force: true });
  const info = await inspect(modules);
  // A second invocation verifies the installed tree without removing it.
  const existing = await lstat(destination).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!existing) await rename(modules, destination);
  else if ((await inspect(destination)).sha256 !== info.sha256)
    throw new Error('已有 Windows 依赖与重建结果不同，已保留原目录。请先移走 ' + destination);
  console.log(JSON.stringify({ destination, ...info }, null, 2));
} finally {
  await rm(stage, { recursive: true, force: true });
}
