import { chromium } from '@playwright/test';
import { existsSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const browser = await chromium.launch(existsSync(chrome) ? {executablePath: chrome} : {});
const out = name => fileURLToPath(new URL(name, import.meta.url));
const address = 'http://127.0.0.1:5173';
const report = { browser: browser.version(), address, errors: [], measurements: [] };
try {
  for (const [width, height] of [[1440,900],[390,844]]) {
    const page = await browser.newPage({ viewport: { width, height }, reducedMotion: 'no-preference' });
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      return (url.origin === address || ['blob:','data:'].includes(url.protocol)) ? route.continue() : route.abort();
    });
    page.setDefaultTimeout(12000);
    page.on('pageerror',error=> report.errors.push(error.message));
    const record = {width,height};
    report.measurements.push(record);
    const save = async name => page.screenshot({path:out(name+'-'+width+'.png')});
    const button = name=>page.getByRole('button',{name,exact:true});
    const click = name=>button(name).click();
    const waitForGraph = async () => {
      await page.locator('.route-graph-panel[data-layout-ready="true"]').waitFor();
      await page.waitForTimeout(380);
    };
    const snapshot = () => page.evaluate(() => {
      function box(selector) {
        const el = document.querySelector(selector);
        if (!el || !el.getClientRects().length) return null;
        const {x,y,width,height}=el.getBoundingClientRect();
        return [x,y,width,height].map(Math.round);
      }
      const text = s=>document.querySelector(s)?.innerText;
      return {scrollY, graph:box('.route-graph-canvas'), preview:text('.route-preview-summary h3'),
        adopted:text('.route-selection-footer strong'), handoff:box('.route-handoff-actions'),
        compare:text('.route-candidates__heading button'), mode:text('.route-density-control .is-active'),
        orientation:text('.route-orientation-control span'), zoom:text('.route-view-controls__zoom'),
        target:box('.route-molecule--target'), selected:text('.route-node-inspector__title'),
        inspector:box('.route-node-inspector'), candidates:box('.route-candidate-items'),
        reactFlowNodes:document.querySelectorAll('.route-graph-canvas .react-flow__node').length,
        svgInNodes:document.querySelectorAll('.route-graph-canvas .react-flow__node .molecule-view svg').length};
    });
    await page.goto(address+'/#editor');
    await page.getByText('编辑器就绪',{exact:true}).waitFor({timeout:45000});
    await page.getByText(/当前使用内置示例/).waitFor({state:'attached'});
    await save('editor');
    if (width===1440) {
      await click('切换为浅色玻璃态');
      await save('light');
      await click('切换为深色玻璃态');
      await click('快速导航');
      await page.getByRole('textbox',{name:'搜索工作区'}).fill('导出');
      record.command=await page.locator('.command-results').innerText();
      await page.keyboard.press('Escape');
      await page.locator('.command-results').waitFor({state:'hidden'});
      await click('开始逆合成推理');
      await click('取消并返回编辑');
      await page.locator('.design-stage').waitFor();
    }
    await page.evaluate(()=>{
      window.starts=[];
      document.addEventListener('animationstart', e=>window.starts.push([e.animationName,e.target.tagName]),true);
    });
    await click('开始逆合成推理');
    await page.locator('.inference-progress').waitFor();
    if(width===1440) await save('wait');
    await waitForGraph();
    record.direct=await snapshot();
    if(width===1440) await save('direct');
    await click('预览双分支汇聚路线');
    await waitForGraph();
    record.convergent=await snapshot();
    await save('branches');
    if(width===1440) {
      await page.locator('.route-graph-canvas [data-id="salicylic"]').click();
      record.focus=await snapshot();
      await save('selected');
      await click('折叠上游');
      await waitForGraph();
      record.collapsed=await snapshot();
      await click('还原完整路线');
      await waitForGraph();
      await click('切换为纵向布局');
      await waitForGraph();
      await click('概览');
      await waitForGraph();
      record.custom=await snapshot();
      await click('预览芳环羧化路线');
      await waitForGraph();
      record.switched=await snapshot();
      await click('预览双分支汇聚路线');
      await waitForGraph();
      record.backToBranch=await snapshot();
    }
    await click('加入对比：直接乙酰化路线');
    await click('加入对比：双分支汇聚路线');
    await click('比较路线（2/2）');
    await page.getByRole('dialog',{name:'比较两条路线'}).waitFor();
    await page.waitForTimeout(225);
    await save('comparison');
    await click('关闭对话框');
    await page.getByRole('dialog').waitFor({state:'hidden'});
    await page.evaluate(()=>window.scrollTo(0,0));
    record.beforeAdopt=await snapshot();
    await click('采用此路线');
    await button('为该路线新建实验').waitFor();
    await page.waitForTimeout(280);
    record.afterAdopt=await snapshot();
    await save('adopted');
    await click('为该路线新建实验');
    await button('应用用户示例').waitFor();
    await page.waitForTimeout(250);
    record.handoff=await page.locator('.wf-empty-canvas').innerText();
    await save('empty');
    await click('应用用户示例');
    await page.locator('.wf-empty-canvas').waitFor({state:'hidden'});
    await page.waitForTimeout(400);
    if(width===1440) {
      await click('自动布局');
      await page.waitForTimeout(420);
      await page.locator('.wf-canvas .wf-node').filter({hasText:'干燥实验'}).click();
    } else {
      await page.getByRole('region',{name:'操作列表'}).getByRole('button',{name:'干燥实验',exact:true}).click();
    }
    const amount=page.getByRole('spinbutton',{name:/干燥剂用量/});
    await amount.fill('8');
    await save('configure');
    await click('下一步：物料核对');
    const mat=page.locator('.exp-material-card').filter({hasText:'MI251000000004'});
    await mat.getByRole('spinbutton',{name:/可用量/}).fill('2');
    record.shortage=await mat.locator('.exp-material-result').innerText();
    assert(record.shortage.includes('补齐 6 g'));
    await save('materials');
    await page.locator('.exp-review-overview button').filter({hasText:'需补料'}).click();
    await mat.locator('summary').click();
    await mat.locator('.exp-reference-list button').first().click();
    record.refFocused=await amount.evaluate(el=>el===document.activeElement);
    await amount.fill('10');
    await click('下一步：物料核对');
    record.afterReturn={filter:await page.locator('.exp-review-overview [aria-pressed="true"]').innerText(), shortage:await mat.locator('.exp-material-result').innerText(),sourceExpanded:await mat.locator('details').evaluate(el=>el.open)};
    assert(record.afterReturn.shortage.includes('补齐 8 g'));
    await click('返回设置参数');
    await click('返回合成路线');
    await waitForGraph();
    record.fromWorkflow=await snapshot();
    await save('return');
    record.cssAnimationStarts=await page.evaluate(()=>window.starts);
    await page.emulateMedia({reducedMotion:'reduce'});
    record.reducedZoom=await page.evaluate(async () => {
      const el = document.querySelector('.route-graph-canvas .react-flow__viewport');
      const transforms = new Set([el.style.transform]);
      document.querySelector('[aria-label="放大路线图"]').click();
      const start=performance.now();
      while(performance.now()-start<380){
        await new Promise(requestAnimationFrame);
        transforms.add(el.style.transform);
      }
      return {reduce:matchMedia('(prefers-reduced-motion: reduce)').matches, uniqueTransforms:transforms.size, start:[...transforms][0], end:[...transforms].at(-1)};
    });
    await page.close();
    console.log(JSON.stringify(record));
  }
  assert.deepEqual(report.errors, []);
} finally {
  writeFileSync(out('results.json'),JSON.stringify(report,null,2)+'\n');
  await browser.close();
}
