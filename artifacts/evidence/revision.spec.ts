import {test,expect} from '@playwright/test';
import {writeFile} from 'node:fs/promises';
test('mobile offline lookup, revision, source identity and no external data',async({page,baseURL})=>{
  const external:string[]=[],requests:string[]=[];
  const receipt:any[]=[];
  await page.route(/^https?:/,route=>{
    const request=route.request(),url=new URL(request.url());
    if(url.origin!==baseURL){external.push(url.origin);return route.abort();}
    if(request.method()==='POST')requests.push(url.pathname);
    return route.continue();
  });
  page.on('response',async r=>{
    if(r.url().endsWith('/__synapse/evidence')&&r.request().method()==='POST'){
      const d=await r.json();
      receipt.push({route:d.routeId,steps:d.steps.map((s:any)=>s.reactionId)});
    }
  });
  await page.setViewportSize({width:390,height:844});
  await page.goto('/#editor');
  await expect(page.getByText('编辑器就绪')).toBeVisible();
  await page.locator('.studio-topbar').getByRole('button',{name:'自主研究',exact:true}).click();
  const studio=page.getByRole('dialog',{name:'自主研究工作室'});
  await studio.getByRole('button',{name:'离线资料库'}).click();
  const library=page.getByRole('dialog',{name:'离线资料库'});
  await expect(library).toContainText('537,714');
  await expect(library).toContainText('193');
  await page.screenshot({path:'artifacts/evidence/library.png'});
  await library.getByRole('button',{name:'关闭资料库'}).click();
  const ask=async(t:string)=>{
    const box=studio.getByLabel('研究目标或问题');
    await box.fill(t);await box.press('Enter');
  };
  await ask('研究目标：SMILES CCOC(=O)c1ccc(OC)c(OC)c1，完成实验规划');
  await expect(studio.locator('.ev-live .ev-strip')).toBeVisible({timeout:35000});
  await studio.getByRole('button',{name:'暂停任务',exact:true}).click();
  await ask('第 1 步的实验依据是什么？');
  await expect(studio.locator('.ms-tool p').last()).toContainText('USPTO');
  await studio.getByRole('button',{name:'查看依据'}).click();
  const detail=page.getByRole('dialog',{name:'实验方案与依据'});
  await expect(detail.getByRole('button',{name:'条件预测'})).toBeVisible();
  expect(await detail.evaluate(e=>e.scrollWidth-e.clientWidth)).toBeLessThan(2);
  await page.waitForTimeout(700);
  await page.screenshot({path:'artifacts/evidence/mobile.png'});
  await detail.getByRole('button',{name:'关闭实验方案'}).click();
  await ask('改成最短路线');
  await studio.getByRole('button',{name:'加速执行',exact:true}).click();
  await expect(studio).toHaveAttribute('data-status','complete',{timeout:35000});
  expect(receipt).toHaveLength(2);
  expect(receipt[0].steps).toHaveLength(2);
  expect(receipt[1].steps).toHaveLength(1);
  expect(receipt[0].route).not.toEqual(receipt[1].route);
  await studio.getByRole('button',{name:'保留到工作台'}).click();
  await expect(page).toHaveURL(/#workflow/);
  const refs=await page.evaluate(()=>JSON.parse(localStorage.getItem('synapse.experiment.drafts.v1')!).drafts[0].document.nodes.map((n:any)=>n.data.sourceData?.evidence).filter(Boolean));
  expect(refs).toHaveLength(1);
  expect(refs[0].routeId).toBe(receipt[1].route);
  expect(refs[0].reactionId).toBe(receipt[1].steps[0]);
  expect(external).toEqual([]);
  expect(requests).toEqual(['/__synapse/retro','/__synapse/evidence','/__synapse/evidence']);
  await writeFile('artifacts/evidence/revision.json',JSON.stringify({receipt,external,requests},null,2));
});
