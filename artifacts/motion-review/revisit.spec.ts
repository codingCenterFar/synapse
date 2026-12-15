import { test, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
const folder = 'artifacts/motion-review/';
test.beforeEach(async ({page})=> {
  await page.route('**/*',route => {
    const url = new URL(route.request().url());
    return (url.origin==='http://127.0.0.1:5173'||['blob:','data:'].includes(url.protocol)) ? route.continue() : route.abort();
  });
});

test('Inspect context after revisiting two targets and one experiment', async({page})=>{
  const report:Record<string,unknown> = {};
  const click = (name:string) => page.getByRole('button',{name,exact:true}).click();
  const target = () => page.locator('.route-explorer-intro h2').innerText();
  await page.goto('/#editor');
  await expect(page.getByText(/当前使用内置示例/)).toBeVisible();
  await expect(page.getByText('编辑器就绪',{exact:true})).toBeVisible();
  await page.getByRole('tab',{name:'SMILES',exact:true}).click();
  await click('开始逆合成推理');
  await expect(page.locator('.route-graph-panel')).toHaveAttribute('data-layout-ready','true');
  report.first=await target();
  const counts:Record<string,number> = {};
  for (const filter of ['全部','短路线','多分支','全部']) {
    await click(filter);
    counts[filter] = await page.locator('.route-candidate-card').count();
  }
  report.counts=counts;
  await click('预览双分支汇聚路线');
  await click('采用此路线');
  await click('为该路线新建实验');
  await expect(page.locator('.wf-empty-canvas')).toBeVisible();
  await click('分子设计');
  await click('布洛芬');
  await expect(page.locator('.design-target h1')).toHaveText('布洛芬');
  await click('开始逆合成推理');
  await expect(page.locator('.route-graph-panel')).toHaveAttribute('data-layout-ready','true');
  report.second=await target();
  await click('实验编排');
  await expect(page.locator('.wf-empty-canvas')).toBeVisible();
  report.draft=await page.locator('.exp-current-draft').innerText();
  await click('返回合成路线');
  await expect(page.locator('.route-graph-panel')).toHaveAttribute('data-layout-ready','true');
  report.fromDraft=await target();
  await click('推理历史');
  await click('打开推理结果：阿司匹林');
  await expect(page.locator('.route-explorer-intro h2')).toContainText('阿司匹林');
  report.openedHistory=await target();
  await click('返回编辑');
  report.editor=await page.locator('.design-target h1').innerText();
  await page.screenshot({path:folder+'history-editor.png'});
  await page.getByRole('textbox',{name:'SMILES / Reaction SMILES'}).fill('CCO');
  await click('开始逆合成推理');
  await expect(page.locator('.error-banner')).toBeVisible();
  report.unknown=await page.locator('.error-banner').innerText();
  await page.screenshot({path:folder+'other-target.png'});
  console.log(report);
  await writeFile(folder+'context.json',JSON.stringify(report,null,2));
});
test('Mobile first viewport without scrolling or any input',async({page})=>{
  const report=[];
  for (const [width,height] of [[390,844],[768,1024],[390,844]]) {
    await page.setViewportSize({width,height});
    await page.goto('/#editor');
    await expect(page.getByText('编辑器就绪',{exact:true})).toBeVisible();
    await page.waitForTimeout(500);
    report.push(await page.evaluate(()=>({
      width:innerWidth, height:innerHeight, scrollY, active:document.activeElement?.tagName,
      actionTop:document.querySelector('.infer-button')?.getBoundingClientRect().top
    })));
    await page.screenshot({path:folder+'ready-'+width+'.png'});
    await page.goto('about:blank');
  }
  console.log(report);
  await writeFile(folder+'mobile.json',JSON.stringify(report,null,2));
});
