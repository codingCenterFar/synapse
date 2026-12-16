import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { updateData } from './update-data.mjs';
import { verifyPack, writeManifest } from './verify-pack.mjs';

const catalog = 'server/catalog/papers.json';
const dir = 'server/models/evidence/';
const list = 'synapse-data.json';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const read = async path => JSON.parse(await fs.readFile(path, 'utf8'));
const write = (path,data) => fs.writeFile(path, JSON.stringify(data));

// Tiny synthetic file-format fixtures. Nothing is loaded from the installed
// data, and the numeric arrays are never evaluated by Python.
function npy(type, count, seed) {
  const buf = Buffer.alloc(128 + Number(type.at(-1)) * count);
  Buffer.from('934e554d50590100','hex').copy(buf);
  buf.writeUInt16LE(118,8);
  const dims = type === '|u1' ? '1, 256' : count + ',';
  buf.write(("{'descr': '"+type+"', 'fortran_order': False, 'shape': ("+dims+"), }").padEnd(117)+'\n',10);
  buf[128] = seed;
  return buf;
}

async function files(root, edition) {
  const stamp = '2024-01-01T00:00:00.000Z';
  const doi = '10.0000/fixture.' + edition;
  await fs.mkdir(join(root,'server/catalog'),{recursive:true});
  await write(join(root,catalog),{
    version:1,collectedAt:stamp,provider:'Fixture',source:'Synthetic',license:'Test',
    entries:[{topic:'esterification',retrievedAt:stamp,papers:[{
      title:'Esterification sample '+edition,doi,url:'https://doi.org/'+doi,year:'2024',journal:'Fixture',provider:'Fixture',
    }]}],
  });
  const data = join(root,dir);
  await fs.mkdir(data,{recursive:true});
  const csv='source,canonical_rxn,catalyst1,solvent1,solvent2,reagent1,reagent2,dataset\nfixture-'+edition+',,,,,,,train\n';
  await fs.writeFile(join(data,'train.csv'),csv);
  const hashes={};
  for(const [key,type] of Object.entries({keys:'<u8',offsets:'<u4',postings:'<u4',positions:'<u4',rows:'<u4',lengths:'<u2',products:'|u1'})){
    const buf=npy(type,key==='products'?256:key==='offsets'?2:1,key==='products'?edition:0);
    hashes[key]=digest(buf);
    await fs.writeFile(join(data,key+'.npy'),buf);
  }
  await write(join(data,'manifest.json'),{
    model:'USPTO_Condition · RxnKNN 1.0',revision:String(edition).repeat(40),records:1,source:digest(csv),files:hashes,
  });
}
async function listen() {
  const server=createServer();
  await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok));
  return server;
}
async function fixture(t, catalogOnly=false) {
  const temp=await fs.mkdtemp(join(await fs.realpath(tmpdir()),'synapse-data-'));
  t.after(()=>fs.rm(temp,{recursive:true,force:true}));
  const publisher=join(temp,'publisher'),workbench=join(temp,'workbench'),bundle=join(temp,'更新 01');
  await files(publisher,2);
  await files(workbench,1);
  const portGuard=await listen();
  const {port}=portGuard.address();
  await new Promise(ok=>portGuard.close(ok));
  const manifest=await updateData(publisher,'export',bundle,{catalogOnly});
  const install=()=>updateData(workbench,'import',bundle,{port});
  const undo=()=>updateData(workbench,'rollback',undefined,{port});
  const hashes=base=>Promise.all(manifest.files.map(async row=>digest(await fs.readFile(join(base,row.path)))));
  return {publisher,workbench,bundle,temp,manifest,install,undo,hashes,port};
}

test('full update and rollback preserve existing documents and refresh only the original checksum roster', async t=>{
  const {temp,publisher,workbench,bundle,manifest,install,undo,hashes}=await fixture(t);
  assert.equal(manifest.files.length,10);
  const note=join(workbench,'记录.md');
  await fs.writeFile(note,'用户文档');
  await fs.writeFile(join(workbench,'server/UPDATE-DATA.md'),'安装说明');
  await writeManifest(workbench,[...manifest.files.map(f=>f.path),'server/UPDATE-DATA.md']);
  const checksum=join(workbench,'SHA256SUMS');
  const original=await fs.readFile(checksum,'utf8');
  const previous=await hashes(workbench);
  await install();
  assert.deepEqual(await hashes(workbench),await hashes(publisher));
  assert.equal((await verifyPack(workbench)).files,11);
  assert.doesNotMatch(await fs.readFile(checksum,'utf8'),/记录\.md|\.synapse-data/);
  await undo();
  assert.deepEqual(await hashes(workbench),previous);
  assert.equal(await fs.readFile(checksum,'utf8'),original);
  assert.equal(await fs.readFile(note,'utf8'),'用户文档');
  assert.equal(await fs.readFile(join(workbench,'server/UPDATE-DATA.md'),'utf8'),'安装说明');
  await verifyPack(workbench);
  await assert.rejects(undo,/找不到/);
  await assert.rejects(updateData(publisher,'export',bundle),/必须为空/);
  await assert.rejects(updateData(publisher,'export',temp),/必须为空/);
});

test('catalog-only imports never alter indexed data; a second import replaces exactly one backup',async t=>{
  const {workbench,publisher,bundle,install,undo,port}=await fixture(t,true);
  const before=await fs.readFile(join(workbench,dir,'train.csv'));
  assert.deepEqual(await fs.readdir(bundle),['server',list]);
  assert.deepEqual(await fs.readdir(join(bundle,'server')),['catalog']);
  await install();
  const saved=await read(join(workbench,catalog));
  await files(publisher,3);
  const third=bundle+'b';
  await updateData(publisher,'export',third,{catalogOnly:true});
  await updateData(workbench,'import',third,{port});
  assert.notDeepEqual(await read(join(workbench,catalog)),saved);
  await undo();
  assert.deepEqual(await read(join(workbench,catalog)),saved);
  assert.deepEqual(await fs.readFile(join(workbench,dir,'train.csv')),before);
});

test('invalid DOI and JSON are refused even when their manifest hashes are recomputed', async t=>{
  const {workbench,bundle,manifest,install,hashes}=await fixture(t,true);
  const before=await hashes(workbench);
  const papers=await read(join(bundle,catalog));
  papers.entries[0].papers[0].doi='10.0000/../other';
  papers.entries[0].papers[0].url='https://doi.org/10.0000/../other';
  for(const text of [JSON.stringify(papers),'{"version":1,"\\u0076ersion":1}','[', '{"version":2}']){
    await fs.writeFile(join(bundle,catalog),text);
    Object.assign(manifest.files[0],{bytes:Buffer.byteLength(text),sha256:digest(text)});
    await write(join(bundle,list),manifest);
    await assert.rejects(install);
    assert.deepEqual(await hashes(workbench),before);
  }
});

test('rejects unknown versions, traversal, duplicate filenames, extra executables and bad hashes',async t=>{
  const {workbench,bundle,manifest,install,hashes}=await fixture(t);
  const before=await hashes(workbench);
  for(const mutate of [
    m=>m.version=2,m=>m.scope='other',m=>m.files[0].path='../secrets',
    m=>m.files[1].path='server\\catalog\\papers.json',m=>m.files[0]=m.files[1],
    m=>m.files[0].sha256='0'.repeat(64),m=>m.files.pop(),
  ]){
    const bad=structuredClone(manifest);
    mutate(bad);
    await write(join(bundle,list),bad);
    await assert.rejects(install);
    assert.deepEqual(await hashes(workbench),before);
  }
  await write(join(bundle,list),manifest);
  await fs.writeFile(join(bundle,'server','update.cmd'),'not a program');
  await assert.rejects(install,/额外/);
  assert.deepEqual(await hashes(workbench),before);
});

test('refuses linked files, directory aliases and hard-linked installation targets', async t=>{
  const {workbench,bundle,publisher,temp,install,port}=await fixture(t,true);
  const alias=join(temp,'alias');
  await fs.symlink(bundle,alias,process.platform==='win32'?'junction':'dir');
  await assert.rejects(updateData(workbench,'import',alias,{port}),/链接/);
  await fs.link(join(workbench,catalog),join(temp,'shared'));
  await assert.rejects(install,/链接/);
  await fs.unlink(join(temp,'shared'));
  await fs.unlink(join(bundle,catalog));
  await fs.link(join(publisher,catalog),join(bundle,catalog));
  await assert.rejects(install,/链接/);
});

test('rejects altered model revision, broken internal index checksum or object array format',async t=>{
  const {publisher,bundle}=await fixture(t);
  const file=join(publisher,dir,'manifest.json');
  const meta=await read(file);
  for(const bad of [{...meta,revision:'../fake'}, {...meta,model:'2.0'}, {...meta,records:3}, {...meta,source:'0'.repeat(64)}]){
    await write(file,bad);
    await assert.rejects(updateData(publisher,'export',bundle+'-bad'));
  }
  const object=npy('|u1',256,9);
  object.write('|O8',21);
  await fs.writeFile(join(publisher,dir,'products.npy'),object);
  await write(file,{...meta,files:{...meta.files,products:digest(object)}});
  await assert.rejects(updateData(publisher,'export',bundle+'-invalid'),/索引类型/);
});

test('a busy loopback port blocks changes',async t=>{
  const {workbench,bundle}=await fixture(t,true);
  const service=await listen();
  try { await assert.rejects(updateData(workbench,'import',bundle,{port:service.address().port}),/停止工作台/); }
  finally { service.close(); }
});

test('failure after the first replacement restores both data and checksums, then permits a retry',async t=>{
  const {workbench,manifest,install,hashes}=await fixture(t);
  await writeManifest(workbench,manifest.files.map(item=>item.path));
  const previous=await hashes(workbench);
  const rename=fs.rename;
  const fail=t.mock.method(fs,'rename',async (from,to)=>{
    if(to===join(workbench,dir,'train.csv')) throw new Error('模拟写入失败');
    await rename(from,to);
  });
  syncBuiltinESMExports();
  try { await assert.rejects(install,/模拟写入失败/); }
  finally { fail.mock.restore();syncBuiltinESMExports(); }
  assert.deepEqual(await hashes(workbench),previous);
  await verifyPack(workbench);
  await install();
  await verifyPack(workbench);
});
