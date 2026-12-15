import {test,expect} from '@playwright/test';
test('Look at the assistant panel and header',async({page})=>{
  page.on('pageerror',e=>console.log('err',e.message));
  page.on('console',e=>{if(e.type()==='error')console.log('console',e.text().slice(0,120));});
  await page.goto('/#editor');
  await page.getByRole('button',{name:'打开研究助理'}).click();
  await expect(page.locator('.ai-prompts')).toBeVisible();
  await page.waitForTimeout(1800);
  console.log(await page.locator('.assistant-panel').innerText());
  await page.screenshot({path:'artifacts/assistant/editor.png'});
  await page.locator('.ai-prompts button').nth(1).click();
  console.log(await page.locator('.ai-turn').last().innerText());
  if(await page.locator('.ai-actions').count()){
    await page.locator('.ai-actions button').first().click();
    await page.locator('.ai-confirm .ai-primary').click();
    await page.waitForTimeout(3700);
    console.log(await page.locator('.assistant-panel').innerText());
    await page.screenshot({path:'artifacts/assistant/routes.png'});
  }
  for(const width of [1720,1440,1260,1190,1161,1110,1024,980,900,840,785,740,721,720,540,390,360,320]){
    await page.setViewportSize({width,height:850});
    await page.waitForTimeout(120);
    console.log(width,await page.evaluate(()=>{
      const h=document.querySelector('.studio-topbar')!;
      const children=[...h.children].map(c=>c.getBoundingClientRect()).filter(r=>r.width);
      const nav=h.querySelector('nav')!;
      return [document.documentElement.scrollWidth-innerWidth,h.scrollWidth-innerWidth,nav?.scrollWidth-nav?.clientWidth,children.map(x=>[x.x,x.right].map(n=>Math.round(n)).join('-')).join(',')].join(' | ');
    }));
  }
});
