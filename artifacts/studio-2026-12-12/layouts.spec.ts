import { test, expect, type Page, type TestInfo } from '@playwright/test';
import { writeFile } from 'node:fs/promises';

const viewports = [[1440,900],[1280,800],[1080,800],[1024,768],[920,768],[820,1024],[768,1024],[721,980],[690,900],[560,864],[430,932],[390,844],[360,780],[320,640]];
async function check(page: Page, info: TestInfo, screen: string) {
  const samples = [];
  for (const [width,height] of viewports) {
    await page.setViewportSize({width,height});
    if (['workflow','routes'].includes(screen) && [1440,768,390].includes(width)) {
      const fit = screen === 'workflow' ? page.locator('.wf-canvas .react-flow__controls-fitview') : page.getByRole('button',{name:'展示完整路线图'});
      await fit.click();
      await page.waitForTimeout(260);
    }
    const sample = await page.evaluate(async () => {
      window.scrollTo(0,0);
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      const measure = (selector: string) => {
        const el = document.querySelector<HTMLElement>(selector);
        if (!el?.offsetWidth) return;
        const {top,bottom,left,right,width,height} = el.getBoundingClientRect();
        return { top, bottom, left, right, width, height, visibleHeight: Math.max(0,Math.min(innerHeight,bottom)-Math.max(0,top)) };
      };
      const outside = [...document.querySelectorAll<HTMLElement>('button,input:not([type="hidden"]),textarea')].filter(el=>{
        const rect = el.getBoundingClientRect();
        return el.getClientRects().length && rect.width && (rect.right > innerWidth + 1 || rect.left < -1) &&
          !el.closest('.react-flow,.chemical-editor-host,.wf-library-scroll,.wf-template-library,.route-candidate-items');
      }).map(el => el.getAttribute('aria-label') || el.textContent?.slice(0,30)).slice(0,12);
      return {
        width: innerWidth, height: innerHeight, scrollWidth: document.documentElement.scrollWidth, outside,
        editor: measure('.custom-sketch .chemical-editor-host'), infer: measure('.design-stage .infer-button'),
        route: measure('.route-graph-canvas'), adopt: measure('.route-preview-summary__actions .route-adopt-button'),
        inspector: measure('.wf-inspector'), panel: measure('.wf-inspector .wf-field input'), next: measure('.exp-designer-footer .exp-primary'),
        settings: measure('#strategy'),
      };
    });
    samples.push(sample);
    expect.soft(sample.scrollWidth, screen + ' at ' + width).toBe(width);
    expect.soft(sample.outside, screen + ' at ' + width).toEqual([]);
    if (sample.width < sample.scrollWidth || sample.outside.length) console.log(screen, JSON.stringify(sample));
    if ([1440,768,390].includes(width)) await page.screenshot({path:info.outputPath(screen+'-'+width+'.png')});
  }
  await writeFile(info.outputPath(screen+'.json'),JSON.stringify(samples,null,2));
}

test('all stage widths, final adoption and light mode', async ({page},info)=>{
  test.setTimeout(120000);
  const errors: string[] = [];
  page.on('pageerror', e=>errors.push(e.message));
  await page.goto('/#editor');
  await expect(page.getByText('编辑器就绪',{exact:true})).toBeVisible();
  await check(page,info,'editor');
  await page.setViewportSize({width:1440,height:900});
  await page.getByRole('button',{name:'切换为浅色玻璃态'}).click();
  await page.screenshot({path:info.outputPath('editor-light.png')});
  await page.getByRole('tab',{name:'SMILES',exact:true}).click();
  await expect(page.getByLabel('SMILES / Reaction SMILES',{exact:true})).toBeVisible();
  await check(page,info,'smiles');
  await page.getByRole('button',{name:'切换为深色玻璃态'}).click();
  await page.getByRole('button',{name:'开始逆合成推理'}).click();
  await expect(page.locator('.route-graph-panel')).toHaveAttribute('data-layout-ready','true');
  await check(page,info,'routes');
  await page.setViewportSize({width:390,height:844});
  await page.getByRole('button',{name:'采用此路线',exact:true}).click();
  const create = page.getByRole('button',{name:'为该路线新建实验'});
  await expect(create).toBeInViewport({ratio: 1});
  await page.screenshot({path:info.outputPath('adopt-mobile.png')});
  await create.click();
  await page.setViewportSize({width:1440,height:900});
  await page.getByRole('button',{name:'应用用户示例'}).click();
  await page.getByRole('button',{name:'自动布局'}).click();
  await page.locator('.wf-canvas .wf-node').filter({hasText:'干燥实验'}).click();
  await check(page,info,'workflow');
  await page.getByRole('button',{name:'下一步：物料核对'}).click();
  await check(page,info,'materials');
  expect(errors).toEqual([]);
});
