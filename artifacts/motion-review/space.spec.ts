import {test, expect} from '@playwright/test';
import {writeFile, stat} from 'node:fs/promises';
import {EXAMPLES} from '../../src/data/examples';
import {DEMO_ROUTES} from '../../src/data/routes';

const dir='artifacts/motion-review/';
const ocl='node_modules/openchemlib/dist/';
const workerSource = `
import {ConformerGenerator, Resources, Molecule} from './ocl.js';
onmessage=async ({data})=>{
  try {
    const t=performance.now();
    await Resources.registerFromUrl(new URL('resources.json',location.href).href);
    const registerMs=performance.now()-t;
    const results=data.map(({name,smiles})=>{
      const start=performance.now();
      try{
        const origin=Molecule.fromSmiles(smiles);
        origin.ensureHelperArrays(Molecule.cHelperCIP);
        const originalId=origin.getIDCode();
        const unknownAtoms=Array.from({length:origin.getAllAtoms()},(_,i)=>i).filter(i=>origin.getAtomParity(i)===Molecule.cAtomParityUnknown);
        const unknownBonds=Array.from({length:origin.getAllBonds()},(_,i)=>i).filter(i=>origin.getBondParity(i)===Molecule.cBondParityUnknown);
        const copy=Molecule.fromSmiles(smiles);
        const model=new ConformerGenerator(41).getOneConformerAsMolecule(copy);
        if(!model) return {name,generated:false,error:'no coordinates'};
        const positions=Array.from({length:model.getAllAtoms()},(_,i)=>[model.getAtomLabel(i), ...[model.getAtomX(i),model.getAtomY(i),model.getAtomZ(i)].map(v=>+v.toFixed(3))]);
        const links=Array.from({length:model.getAllBonds()},(_,i)=>[model.getBondAtom(0,i),model.getBondAtom(1,i),model.getBondOrder(i)]);
        const valid=positions.every(a=>a.slice(1).every(Number.isFinite))&&new Set(positions.map(a=>a.slice(1).join(','))).size===positions.length;
        const sameId=originalId===model.getIDCode();
        const preserveSource=originalId===origin.getIDCode();
        return {name,generated:valid,atoms:model.getAllAtoms(),bonds:model.getAllBonds(),is3D:model.is3D(),unknownAtoms,unknownBonds,sameId,preserveSource,
          ms:Math.round((performance.now()-start)*10)/10,...(name==='阿司匹林'?{positions,links,mol:model.toMolfile()}:{})};
      } catch(e) {return {name,generated:false,error:String(e)}}
    });
    postMessage({registerMs,results});
  } catch(e){postMessage({error:String(e)})}
};`;

test('Isolated local conformers in a worker and one Miew WebGL display', async ({page,browser})=>{
  const targets = EXAMPLES.map(({name,smiles})=>({name,smiles}));
  const routes=Object.values(DEMO_ROUTES).flat();
  const all = Array.from(new Map([...targets,...routes.flatMap(r=>r.nodes)].map(({name,smiles})=>[smiles,{name,smiles}])).values());
  const blocked:string[]=[];
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin==='http://127.0.0.1:5173'){
      if(url.pathname==='/probe') return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><style>html,body{height:100%;margin:0}body .miew-container{width:880px;height:520px}</style><div class="miew-container"></div>'});
      if(url.pathname==='/generator.js')return route.fulfill({contentType:'text/javascript',body:workerSource});
      if(url.pathname==='/ocl.js')return route.fulfill({contentType:'text/javascript',path:ocl+'openchemlib.js'});
      if(url.pathname==='/resources.json')return route.fulfill({contentType:'application/json',path:ocl+'resources.json'});
    }
    blocked.push(url.pathname);
    return route.abort();
  });
  await page.goto('http://127.0.0.1:5173/probe');
  const report:any=await page.evaluate(async inputs=>{
    const started=performance.now();
    const worker=new Worker('/generator.js',{type:'module'});
    const result=await new Promise<any>((resolve,reject)=>{
      worker.onmessage=e=>resolve(e.data);
      worker.onerror=e=>reject(new Error(e.message));
      worker.postMessage(inputs);
    });
    worker.terminate();
    return {...result,totalWorkerMs:Math.round(performance.now()-started)};
  },all);
  if(report.error) throw new Error(report.error);
  const aspirin=report.results.find(x=>x.name==='阿司匹林');
  const mol = aspirin.mol;
  delete aspirin.mol;
  report.browser=browser.version();
  report.nTargets=targets.length;
  report.nRoutes=routes.length;
  report.uniqueInputs=all.length;
  report.resourcesBytes=(await stat(ocl+'resources.json')).size;
  report.errors=errors;
  report.blocked=blocked;
  console.log(report.results.map(x=>[x.name,x.atoms,x.generated,x.sameId,x.ms,x.error??''].join(' ')).join('\n'));
  await writeFile(dir+'conformers.json',JSON.stringify(report,null,2));
  expect(report.results.slice(0,targets.length).every(x=>x.generated && x.preserveSource)).toBe(true);
  await page.addStyleTag({path:'node_modules/miew/dist/Miew.min.css'});
  for(const path of ['node_modules/lodash/lodash.min.js','node_modules/three/build/three.min.js','node_modules/miew/dist/Miew.min.js']) await page.addScriptTag({path});
  report.webgl=await page.evaluate(async source=>{
    const webgl=!!document.createElement('canvas').getContext('webgl2');
    try{
      const viewer=new (window as any).Miew({settings:{autoPreset:false,editing:false,axes:false,fps:false,bg:{color:0x10192c}},reps:[{mode:'BS'}]});
      if(!viewer.init()) return {webgl,init:false};
      viewer.run();
      const loaded=await viewer.load(source,{sourceType:'immediate',fileType:'mol'});
      (window as any).probeViewer=viewer;
      const {atoms,bonds}=viewer.info();
      return {webgl,init:true,loaded,atoms,bonds};
    } catch(e){return {webgl,error:String(e).slice(0,400)}}
  },mol);
  console.log('WebGL',report.webgl,'worker ms',report.totalWorkerMs);
  await page.waitForTimeout(950);
  const viewerCanvas = page.locator('.miew-canvas > canvas').first();
  const box=await viewerCanvas.boundingBox();
  expect(box?.height).toBe(520);
  const before=await page.screenshot({path:dir+'miew.png'});
  await page.mouse.move(420,260);
  await page.mouse.down();
  await page.mouse.move(584,334,{steps:16});
  await page.mouse.up();
  await page.waitForTimeout(500);
  const after=await page.screenshot({path:dir+'miew-turned.png'});
  report.webgl.canvas = box;
  report.webgl.changedAfterDrag = !after.equals(before);
  expect(report.webgl.changedAfterDrag).toBe(true);
  await page.evaluate(()=>(window as any).probeViewer?.term());
  await writeFile(dir+'conformers.json',JSON.stringify(report,null,2));
  expect(report.webgl.atoms).toBe(aspirin.atoms);
  expect(report.webgl.bonds).toBe(aspirin.bonds);
  expect(report.results.every(x=>x.generated && x.preserveSource)).toBe(true);
  expect(report.results.filter(x=>!x.sameId).every(x=>x.unknownAtoms.length>0 || x.unknownBonds.length>0)).toBe(true);
  expect(errors).toEqual([]);
});
