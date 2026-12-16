// Offline data transfer. Only installed modules are imported; incoming files are never executed.
import { createHash } from 'node:crypto';
import { constants as F } from 'node:fs';
import { copyFile, lstat, mkdir, open, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { dirname, join, parse, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateCatalog } from './scholar.mjs';

const here = fileURLToPath(import.meta.url);
const installed = resolve(dirname(here), '..');
const catalog = 'server/catalog/papers.json';
const evidence = 'server/models/evidence/';
const matrices = { keys: '<u8', lengths: '<u2', offsets: '<u4', positions: '<u4', postings: '<u4', products: '|u1', rows: '<u4' };
const table = 'synapse-data.json';
const archive = '.synapse-data-backup';
const lock = '.synapse-data-transaction';
const full = [catalog, evidence + 'manifest.json', evidence + 'train.csv', ...Object.keys(matrices).map(n => evidence + n + '.npy')];
const namesFor = scope => scope === 'catalog' ? [catalog] : full;
const hash = /^[0-9a-f]{64}$/;
const limit = name => name === catalog ? 131072 : name.endsWith('.json') ? 32768 : 1536 * 1024 * 1024;
const obj = (v, fields) => v && typeof v === 'object' && !Array.isArray(v) &&
  Object.keys(v).length === fields.length && fields.every(k => Object.hasOwn(v, k));
function requireThat(ok, message) {
  if (!ok) throw new Error(message);
}
async function info(path) {
  try { return await lstat(path); }
  catch (e) { if (e.code !== 'ENOENT') throw e; }
}

// Never follow links, junctions, hard-linked files or network-share paths.
async function directory(path, create = false) {
  requireThat(typeof path === 'string' && path && !/^[\\/]{2}|(^|[\\/])\.\.([\\/]|$)|\0/.test(path),
    '请选择本机目录，路径不能包含网络共享或上级跳转。');
  const absolute = resolve(path);
  let part = parse(absolute).root;
  for (const leaf of absolute.slice(part.length).split(sep).filter(Boolean)) {
    requireThat(!leaf.includes(':'), '不允许使用备用数据流。');
    part = join(part, leaf);
    if (create && !await info(part)) await mkdir(part);
    const stat = await lstat(part);
    requireThat(stat.isDirectory() && !stat.isSymbolicLink(), '目录包含链接或不属于普通目录。');
  }
  requireThat(relative(absolute, await realpath(absolute)) === '', '目录解析结果有变化。');
  return absolute;
}
async function regular(path, maximum) {
  const stat = await lstat(path);
  requireThat(stat.isFile() && stat.nlink === 1 && stat.size > 0 && stat.size <= maximum, '文件无效、超限或包含链接 ' + path);
  return stat;
}
async function measure(root, name) {
  const path = join(root, name);
  const stat = await regular(path, limit(name));
  const file = await open(path, F.O_RDONLY | F.O_NOFOLLOW | F.O_NONBLOCK);
  try {
    const opened = await file.stat();
    requireThat(stat.dev === opened.dev && stat.ino === opened.ino && stat.size === opened.size, '读取前文件发生变化。');
    const digest = createHash('sha256');
    let bytes = 0;
    for await (const chunk of file.createReadStream({ autoClose: false })) {
      bytes += chunk.length;
      requireThat(bytes <= stat.size, '读取期间文件发生变化。');
      digest.update(chunk);
    }
    requireThat(bytes === stat.size, '文件长度不一致。');
    return { path: name, bytes, sha256: digest.digest('hex') };
  } finally { await file.close(); }
}
async function json(root, name) {
  const path = join(root, name);
  await regular(path, limit(name));
  const text = new TextDecoder('utf-8', { fatal: true }).decode(await readFile(path));
  // JSON.parse alone silently accepts repeated properties, including escaped duplicates.
  const fields = [];
  for (const match of text.matchAll(/"(?:[^"\\]|\\.)*"(\s*:)?|[{}\[\]]/g)) {
    const token = match[0];
    if (token === '{' || token === '[') fields.push(new Set());
    else if (token === '}' || token === ']') fields.pop();
    else if (match[1]) {
      const key = JSON.parse(token.slice(0, -match[1].length));
      const keys = fields.at(-1);
      requireThat(keys && !keys.has(key), 'JSON 含重复字段。');
      keys.add(key);
    }
    requireThat(fields.length <= 16, 'JSON 层级过深。');
  }
  return JSON.parse(text);
}
async function header(path, bytes) {
  const file = await open(path, F.O_RDONLY | F.O_NOFOLLOW);
  try {
    const buffer = Buffer.alloc(bytes);
    const { bytesRead } = await file.read(buffer, 0, bytes, 0);
    return buffer.subarray(0, bytesRead);
  } finally { await file.close(); }
}
async function shape(root, key, bytes) {
  const buffer = await header(join(root, evidence + key + '.npy'), 4096);
  requireThat(buffer.subarray(0,8).toString('hex') === '934e554d50590100', '不支持的 NumPy 格式 ' + key);
  const offset = 10 + buffer.readUInt16LE(8);
  const spec = buffer.subarray(10, offset).toString('latin1');
  const match = /^\{'descr': '([<|]u[1248])', 'fortran_order': False, 'shape': \((\d+),(?: (\d+))?\), \} *\n$/.exec(spec);
  requireThat(offset <= buffer.length && match && matrices[key] === match[1] &&
    (key === 'products' ? match[3] === '256' : !match[3]) && Number(match[2]) > 0 &&
    bytes === offset + Number(match[2]) * Number(match[3] ?? 1) * Number(match[1].at(-1)), '索引类型或长度错误 ' + key);
  return Number(match[2]);
}

async function inspect(root, scope) {
  const names = namesFor(scope);
  for (const parent of new Set(names.map(n => dirname(n)))) await directory(join(root, parent));
  const files = [];
  for (const path of names) files.push(await measure(root, path));
  validateCatalog(await json(root, catalog));
  if (scope === 'catalog') return files;
  const meta = await json(root, evidence + 'manifest.json');
  requireThat(obj(meta, ['model','revision','records','source','files']) && meta.model === 'USPTO_Condition · RxnKNN 1.0' &&
    typeof meta.revision === 'string' && /^[a-f0-9]{40}$/.test(meta.revision) && Number.isSafeInteger(meta.records) &&
    meta.records > 0 && obj(meta.files, Object.keys(matrices)), '证据库版本或清单格式无效。');
  const index = new Map(files.map(row => [row.path.slice(evidence.length), row]));
  requireThat(index.get('train.csv').sha256 === meta.source, '训练数据哈希不一致。');
  const first = await header(join(root, evidence + 'train.csv'), 192);
  requireThat(/^source,canonical_rxn,catalyst1,solvent1,solvent2,reagent1,reagent2,dataset\r?\n/.test(first.toString('latin1')),
    '训练数据字段不兼容。');
  const count = {};
  for (const key of Object.keys(matrices)) {
    const item = index.get(key + '.npy');
    requireThat(item.sha256 === meta.files[key], '索引哈希不一致 ' + key);
    count[key] = await shape(root, key, item.bytes);
  }
  requireThat(count.offsets === count.keys + 1 && count.postings >= count.keys &&
    ['products','rows','lengths','positions'].every(k => count[k] === meta.records), '索引维度不一致。');
  return files;
}

async function verifyDirectory(root) {
  await directory(root);
  const data = await json(root, table);
  requireThat(obj(data, ['format','version','createdAt','scope','files']) && data.format === 'synapse-data' && data.version === 1 &&
    ['catalog','full'].includes(data.scope) && typeof data.createdAt === 'string' && Number.isFinite(Date.parse(data.createdAt)) &&
    new Date(data.createdAt).toISOString() === data.createdAt && Array.isArray(data.files), '数据包版本或格式不支持。');
  const expected = namesFor(data.scope);
  requireThat(data.files.length === expected.length, '数据文件数量不匹配。');
  const seen = new Set();
  for (const f of data.files) {
    requireThat(obj(f, ['path','bytes','sha256']) && expected.includes(f.path) && !seen.has(f.path) &&
      Number.isSafeInteger(f.bytes) && f.bytes > 0 && f.bytes <= limit(f.path) &&
      typeof f.sha256 === 'string' && hash.test(f.sha256), '文件名、重复条目或 SHA-256 格式不正确。');
    seen.add(f.path);
  }
  // Enumerate the exact tree. Never interpret a package-supplied path as an OS path.
  const files = [table, ...expected];
  async function checkTree(parts = []) {
    const path = join(root,...parts);
    const children = await readdir(path);
    for (const entry of children) {
      const branch = [...parts,entry];
      const name = branch.join('/');
      if (files.includes(name)) continue;
      requireThat(files.some(file => file.startsWith(name + '/')), '数据包包含额外目录或文件。');
      await directory(join(root,...branch));
      await checkTree(branch);
    }
  }
  await checkTree();
  const measured = await inspect(root,data.scope);
  for (const f of measured) {
    const item = data.files.find(row => row.path === f.path);
    requireThat(item.sha256 === f.sha256 && item.bytes === f.bytes, '数据文件 SHA-256 或长度不匹配 ' + f.path);
  }
  return data;
}

async function copyData(source,dest,scope) {
  for (const name of namesFor(scope)) {
    const target=join(dest,name);
    await directory(dirname(target),true);
    await copyFile(join(source,name),target,F.COPYFILE_EXCL);
  }
}

async function snapshot(root, dest, scope) {
  const files = await inspect(root, scope);
  await directory(dest,true);
  requireThat(!(await readdir(dest)).length,'导出目录必须为空，以免覆盖原文件。');
  await copyData(root,dest,scope);
  const data={ format:'synapse-data', version:1, createdAt:new Date().toISOString(), scope, files };
  await writeFile(join(dest,table),JSON.stringify(data,null,2)+'\n',{flag:'wx'});
  return verifyDirectory(dest);
}

async function acquirePort(port) {
  requireThat(Number.isInteger(port) && port > 0 && port <= 65535, 'SYNAPSE_PORT 无效。');
  const guard = createServer(socket => socket.destroy());
  await new Promise((ok,fail) => {
    guard.once('error', () => fail(new Error('服务端口不可用，请先停止工作台并核对 SYNAPSE_PORT。')));
    guard.listen({ host:'127.0.0.1', port, exclusive:true }, ok);
  });
  return guard;
}

async function apply(root, source, rollback, verify, work) {
  const backup=join(root,archive);
  const incoming=await verifyDirectory(source);
  const {scope}=incoming;
  const stage=join(work,'next');
  const previous=join(work,'previous');
  const oldSums=join(work,'SHA256SUMS');
  const sums=join(root,'SHA256SUMS');
  if (verify) {
    await copyFile(sums,oldSums,F.COPYFILE_EXCL);
    const lines = new Set((await readFile(oldSums,'utf8')).trimEnd().split(/\r?\n/).map(line => line.slice(66)));
    requireThat(namesFor(scope).every(name => lines.has(name)), '离线包校验清单缺少受管数据。');
  }
  const hasBackup = !!await info(backup);
  if (hasBackup && !rollback) await verifyDirectory(backup);
  // A second check on a private copy prevents source changes after validation.
  await copyData(source,stage,scope);
  await writeFile(join(stage,table),JSON.stringify(incoming),{flag:'wx'});
  await verifyDirectory(stage);
  await snapshot(root,previous,scope);
  const moved=[];
  let retired=false;
  try {
    for (const name of namesFor(scope)) {
      await rename(join(stage,name), join(root,name));
      moved.push(name);
    }
    if (verify) {
      await verify.writeManifest(root);
      await verify.verifyPack(root);
    }
    if (hasBackup) {
      await rename(backup,join(work,'retired'));
      retired=true;
    }
    if (!rollback) await rename(previous,backup);
  } catch(e) {
    try {
      if (retired) await rename(join(work,'retired'),backup);
      for (const name of moved.reverse()) await rename(join(previous,name),join(root,name));
      if (verify) await rename(oldSums,sums);
    } catch {
      const recovery = new Error('恢复过程中发生错误，请保持服务停止并检查 '+work);
      recovery.recovery = true;
      throw recovery;
    }
    throw e;
  }
  return incoming;
}

export async function updateData(root,command,folder,{catalogOnly=false,port=Number(process.env.SYNAPSE_PORT || 5188)}={}) {
  requireThat(['export','import','rollback'].includes(command) && !(catalogOnly && command!=='export') &&
    (command==='rollback' ? !folder : !!folder), '用法 node server/update-data.mjs export <目录> [--catalog-only] | import <目录> | rollback');
  root=await directory(root);
  const dest=command==='rollback'?join(root,archive):folder;
  if(command!=='rollback'){
    const inside=relative(root,resolve(dest));
    requireThat(![archive,lock,'server','bin','dist',''].includes(inside.split(sep)[0].toLowerCase()),
      '数据目录不能是工作台或工作台的受管目录。');
  }
  const sums=join(root,'SHA256SUMS');
  const hasSums=!!await info(sums);
  if(hasSums)await regular(sums,16*1024*1024);
  const verify=hasSums?await import('./verify-pack.mjs'):undefined;
  if(command==='export') {
    if(verify)await verify.verifyPack(root);
    return snapshot(root,dest,catalogOnly?'catalog':'full');
  }
  const guard=await acquirePort(port);
  const work=join(root,lock);
  let cleanup=false;
  try {
    await mkdir(work);
    cleanup=true;
    if(verify)await verify.verifyPack(root);
    if(command==='rollback')requireThat(await info(dest),'找不到可回退的上一版。');
    return await apply(root,dest,command==='rollback',verify,work);
  } catch(e) {
    if(e.recovery)cleanup=false;
    throw e;
  } finally {
    try { if(cleanup)await rm(work,{recursive:true,force:true}); }
    finally { guard.close(); }
  }
}

if (process.argv[1] && resolve(process.argv[1])===here) {
  try {
    const [command,...args]=process.argv.slice(2);
    const options=args.filter(a=>a==='--catalog-only');
    const paths=args.filter(a=>a!=='--catalog-only');
    requireThat(options.length<=1 && paths.length<=1 && !paths.some(p=>p.startsWith('--')), '更新参数无效。');
    const result=await updateData(installed,command,paths[0],{catalogOnly:!!options.length});
    console.log('完成',command,result.scope, result.files.length+' 个文件',result.createdAt);
  } catch(e) {
    console.error('数据操作未完成：'+e.message);
    process.exitCode=1;
  }
}
