import type {View} from '../components/StudioHeader';
import {compareStructures} from '../routes/difference';
import {validateWorkflow} from '../workflow/validation';
import {assessMaterial,collectMaterialDemands,demandLabel} from '../workflow/materials';
import {buildAtlas,condition,objectives,relief,scanImpact,scopes,solve,type Rules,type Atlas,type Mode} from '../scenarios/engine';
import type {SynthesisRoute} from '../types';
import {concept,sceneAnswer} from './scene';
import type {Scope,ToolPage,SceneCommand} from './bridge';
import {names} from './bridge';

type Page<K extends View>=Extract<ToolPage,{view:K}>;

// Actions are constructed here, never deserialized from the model or a transcript.
export type Action={label:string;confirm?:boolean} & (
 | {kind:'navigate';to:View}
 | {kind:'infer';then?:string}
 | {kind:'scene';change:SceneCommand}
 | {kind:'draft'|'template'|'scan'|'source'}
 | {kind:'preview'|'adopt';route:string}
 | {kind:'compare';routes:string[]}
 | {kind:'step';step:1|2|3}
 | {kind:'locate';node:string;field?:string}
 | {kind:'scenario';rules?:Rules;focus?:string}
);
export interface Topic {batch?:string;route?:string;substance?:string;draft?:string;material?:string}
export interface Answer {
  title:string;
  text:string;
  facts?:[string,string][];
  rows?:[string,string][];
  actions?:Action[];
  topic?:Topic;
  follow?:string[];
  stage?:1|2|3|4;
  reference?:{name:string;url:string};
}
const tools={
  molecule:'核对当前结构、分子式与选取的原子',
  search:'查看逆合成推理设置与入口',
  candidates:'比较当前批次候选路线、步数和评分', 
  selected:'解释当前选中分子在路线中的角色',
  audit:'检查实验草稿的流程、参数与映射',
  materials:'核对物料用量、库存与缺口',
  portfolio:'解释当前研究推演结果和条件',
  risk:'查找受限会失去候选的关键前体',
  guide:'工作台四个页面的整体使用指引',
};
type Intent=keyof typeof tools;
const action=(to:View):Action=>({kind:'navigate',to,label:'打开'+names[to]});
const steps=(step:1|2|3):Action=>({kind:'step',step,label:['基本信息','流程与参数','物料核对'][step-1]});
function source(p:Page<'routes'>){return p.result.source==='demo'?'内置演示':'模型接口';}
export function menu(scope:Scope){
  const ids:Intent[]=!scope.page?['guide']:scope.view==='editor'?['molecule','search','guide']:scope.view==='routes'?['candidates','selected','guide']:scope.view==='workflow'?['audit','materials','guide']:['portfolio','risk','guide'];
  return ids.map(id=>({id,label:tools[id]}));
}

export function suggestions(scope:Scope):string[]{
  const p=scope.page;
  if(scope.loading)return ['推理完成后做什么？'];
  if(!p)return ['怎么开始逆合成推理？','工作台能做什么？'];
  if(p.view==='editor')return [scope.measurement?'解释这次测距':'解读当前分子','帮我开始逆合成推理','找出最短路线，带我建实验草稿'];
  if(p.view==='routes'){
    if(p.stress)return ['这里为什么不能采用路线？'];
    if(!p.ordered.length)return ['这次为什么没有路线？','如何更换目标？'];
    if(p.selected)return ['根据已采用路线创建实验','比较这些候选','带到研究推演'];
    return [scope.node?'这个节点有什么作用？':'比较这些候选','哪条路线最短？','采用当前预览路线'];
  }
  if(p.view==='workflow'){
    if(!p.document.nodes.length)return ['载入纯化参考流程','当前实验关联了哪条路线？','检查这份草稿'];
    return ['检查流程和缺失参数','哪些物料还要核对？',p.selected?'说明所选操作':'定位第一个问题'];
  }
  return ['解释当前推演','哪些前体最关键？',p.focus?'如果它不能外购呢？':'工作台能做什么？'];
}

function molecule(p:Page<'editor'>,scope:Scope,search:boolean,q:string):Answer {
  if(p.products>1)return {title:'先选定目标产物',text:'这条反应式包含 '+p.products+' 个产物。打开选择器后，确认其中一个产物才会提交。',actions:p.ready?[{kind:'infer',label:'选择目标产物'}]:[]};
  if(!p.smiles)return {title:'还没有有效目标',text:'请在画布绘制结构，或输入可识别的 SMILES。可以从右侧示例分子开始。'};
  const policy={balanced:'综合平衡',shortest:'优先最短路线',available:'优先原料可得性'}[p.options.strategy];
  const info=p.demo?'将使用本地演示数据，仅内置目标有预置候选。':'将向已配置的逆合成接口发送目标结构和推理设置。';
  const measure=scope.measurement;
  const then=/最短|步数最少|最少步骤/.test(q)?'哪条路线最短？':
    /最高分|评分最高|得分最高/.test(q)?'哪条路线评分最高？':
    /可得性最高|最好买|最易获取/.test(q)?'哪条路线可得性最高？':
    /对比|比较/.test(q)?'比较这些候选':undefined;
  const plan=/建.*实验|草稿|实验编排/.test(q)&&search;
  const summary=then?'拿到候选后先'+(then.includes('比较')?'比较路线':'找出'+then.replace(/哪条路线|？/g,'')+'的路线')+'。':'';
  return {title:plan?'从'+p.name+'到实验草稿':search?'准备探索路线':p.name+' · 结构摘要',
    text:(measure?'当前选择为 '+measure+'。距离来自当前计算构象，旋转视角不会改变它。':'当前目标是'+p.name+'。')+info+summary+(plan?'你可以改选路线。采用路线和创建草稿会分别确认。':''),
    stage:search?1:undefined,
    facts:[['分子式',p.formula??'未识别'],['候选上限',p.options.maxRoutes+' 条'],['步数上限',p.options.maxSteps+' 步']],
    rows:[['二维结构',(p.atoms??'未知')+' 个原子 · '+(p.bonds??'未知')+' 个键'],['当前策略',policy],['目标结构',p.smiles.slice(0,120)+(p.smiles.length>120?'…':'')]],
    actions:p.ready?[{kind:'infer',label:'开始逆合成推理',confirm:true,then}]:[],follow:scope.scene?['查看元素组成','什么是构象？']:['从分子到实验怎么走？']};
}

function identifyRoutes(page:Page<'routes'>,question:string,context?:Topic) {
  const ordered=page.ordered;
  const mentioned=ordered.filter(r=>question.includes(r.name));
  const numbers=[...question.matchAll(/(?:第\s*)?([0-9]{1,3}|[一二三四五六七八九十])\s*(?:条|号|个|与|和|、|及|跟|[，,]|$)/g)]
    .map(m=>Number(m[1])||'〇一二三四五六七八九十'.indexOf(m[1]));
  const explicit=numbers.map(i=>ordered[i-1]).filter((route):route is SynthesisRoute=>!!route);
  const previous=context?.batch===page.batch?ordered.find(r=>r.id===context.route):undefined;
  const focus=mentioned[0]??explicit[0]??(/最高分|评分最高|得分最高/.test(question)?[...ordered].sort((a,b)=>b.score-a.score)[0]:
    /最短|步数最少|最少步骤/.test(question)?[...ordered].sort((a,b)=>a.steps-b.steps||b.score-a.score)[0]:
    /可得性最高|最好买|最易获取/.test(question)?[...ordered].sort((a,b)=>b.availability-a.availability)[0]:
    /它|那条|这条|上面|刚才|就用|上一条/.test(question)&&!/当前|预览/.test(question)?previous:undefined)??page.preview??ordered[0];
  return {focus,previous,invalid:numbers.length!==explicit.length,explicit:[...new Set([...mentioned,...explicit])]};
}

function routes(p:Page<'routes'>,s:Scope,q:string,context?:Topic,intent?:string):Answer {
  if(p.stress)return {title:'当前是压力测试图',text:'这些节点用于检查图谱性能。退出复杂度验证后才能分析、采用真实批次里的候选。'};
  const all=p.ordered;
  if(!all.length)return {title:'本批次没有返回路线',text:'当前数据不足以进行比较。可以回到分子设计检查目标、最大步数与推理接口。',actions:[action('editor')]};
  const {focus,explicit,invalid,previous}=identifyRoutes(p,q,context);
  const adopted=all.find(r=>r.id===p.selected);
  const topic={batch:p.batch,route:focus.id};
  if(invalid)return {title:'候选编号超出范围',text:'当前批次共有 '+all.length+' 条路线，请按当前排序中的编号指定。'};
  if(!explicit.length&&(!p.preview&&/预览|当前|这条|采用/.test(q)||!previous&&/就用它|选它|采用它|刚才那条/.test(q)))
    return {title:'请指定一条候选',text:'当前无法确定你指的是哪条路线。可以直接告诉我当前批次的路线名称或编号。',follow:['列出本次候选路线']};
  if(/不要|先别|先不|不采用|取消|不用|暂不/.test(q)&&/采用|选定|创建|新建|草稿|实验/.test(q))
    return {title:'保留当前记录',text:'没有修改采用记录或实验草稿。',follow:['列出本次候选路线']};
  if(/建.*实验|实验草稿|实验编排|开始实验|往下走|下一步/.test(q)&&adopted&&(focus.id===adopted.id||(!explicit.length&&!/当前预览|这条|它|那条|最短|最高|最少/.test(q)))){
    return {title:'新建关联实验',text:'将为「'+p.name+'」新建空白实验草稿，保留批次与已采用路线。已有草稿和物料记录不会被覆盖。',
      rows:[['已采用',adopted.name],['来源',source(p)+' · '+p.batch.slice(0,8)],['待关联反应',adopted.reactions.length+' 项']],
      stage:3,actions:[{kind:'draft',label:'新建实验草稿',confirm:true}],topic:{batch:p.batch,route:adopted.id}};
  }
  if(/推演|压力分析|前体依赖/.test(q))return {title:'把本批次带入推演',text:'将使用「'+p.name+'」的 '+all.length+' 条候选开始一次新推演。此前未保存的推演条件会被替换，原采用记录不变。',actions:[{kind:'scenario',label:'开始本批次推演',confirm:true}]};
  if((intent==='selected'||/节点|中间体|上游|下游|前体|分子角色/.test(q))&&p.preview){
    const route=p.preview;
    const node=route.nodes.filter(n=>q.includes(n.name)).sort((a,b)=>b.name.length-a.name.length)[0]??s.node??route.nodes.find(n=>n.kind==='target')!;
    const name=(id:string)=>route.nodes.find(n=>n.id===id)?.name??id;
    const upstream=route.edges.filter(e=>e.target===node.id).map(e=>name(e.source));
    const downstream=route.edges.filter(e=>e.source===node.id).map(e=>name(e.target));
    return {title:node.name+' · '+({starting:'起始原料',intermediate:'中间体',target:'目标分子'}[node.kind]),
      text:'来自「'+route.name+'」的图谱连接。仅描述记录中已有的结构关系。',rows:[['上游',upstream.slice(0,8).join('、')||'未列出'],['下游',downstream.slice(0,8).join('、')||'未列出'],['结构',node.smiles.slice(0,100)]],follow:['比较这些候选','带到研究推演']};
  }
  const comparing=/比较|对比|区别|差异|怎么选|哪条更/.test(q);
  if(comparing&&all.length>=2){
    const picked=p.comparison.map(id=>all.find(r=>r.id===id)).filter((r):r is SynthesisRoute=>!!r);
    const choices=explicit.length>1?explicit:picked.length===2&&!explicit.length?picked:[focus,all.find(r=>r.id!==focus.id)!];
    const [a,b]=choices;
    const diff=compareStructures(a,b);
    const names=diff.changes.map(item=>item.before.name).slice(0,5);
    return {title:'两条候选的区别',stage:2,text:'共有 '+diff.shared+' 种结构，步数相差 '+Math.abs(a.steps-b.steps)+' 步。'+(names.length?'角色变化包括'+names.join('、')+'。':'')+'评分与可得性来自'+source(p)+'，不能代表实际成功率。',
      rows:[a,b].map(r=>[r.name,r.steps+' 步 · '+r.score+' 分 · 可得性 '+r.availability+'%']),
      actions:[{kind:'compare',label:'打开并排比较',routes:[a.id,b.id]}],
      follow:['哪条路线最短？','预览第 '+(all.indexOf(b)+1)+' 条路线']};
  }
  const adoption=/采用|选定|确定用|就用|新建实验|建.*草稿|下一步|开始实验/.test(q)&& !/不采用|不要|先别|已经采用|已采用了|哪条.*采用/.test(q);
  const orderedSummary= !adoption && !explicit.length && !/预览|最短|最高|最少|最易|这条|那条|它|最好买/.test(q);
  if(orderedSummary)return {title:'找到 '+all.length+' 条候选',stage:2,text:(adopted?'本批次已采用「'+adopted.name+'」。':'尚未采用路线。')+'以下按当前列表排序显示'+(all.length>5?'前五条':'')+'，分数来自'+source(p)+'。',
    rows:all.slice(0,5).map((r,i)=>[(i+1)+'. '+r.name,r.steps+' 步 · '+r.score+' 分']),
    actions:all.length>=2?[{kind:'compare',label:'对比前两条',routes:[all[0].id,all[1].id]}]:[{kind:'preview',label:'查看候选',route:focus.id}],
    follow:['哪条路线最短？','预览第 1 条路线','带到研究推演']};
  const isCurrent=p.preview?.id===focus.id;
  const actions:Action[]=[];
  if(!isCurrent)actions.push({kind:'preview',route:focus.id,label:'预览第 '+(all.indexOf(focus)+1)+' 条'});
  if(adopted?.id!==focus.id)actions.push({kind:'adopt',route:focus.id,label:'采用「'+focus.name+'」',confirm:true});
  else actions.push({kind:'draft',label:'新建实验草稿',confirm:true});
  const reason=/最短|步数最少|最少步骤/.test(q)?'在 '+all.length+' 条候选中步数最少，如果步数相同则优先显示高分路线。':
    /最高分|评分最高|得分最高/.test(q)?'在 '+all.length+' 条候选中评分最高。':
    /可得性最高|最好买|最易获取/.test(q)?'在 '+all.length+' 条候选中原料可得性最高。':'';
  return {title:'第 '+(all.indexOf(focus)+1)+' 条 · '+focus.name,stage:adopted?.id===focus.id?3:2,
    text:reason+(adopted?.id===focus.id?'这条路线已采用。':adoption?'确认后会更新本批次的采用记录，已有实验仍保留原来的关联。':'尚未更改采用记录。')+(p.result.source==='demo'?'数值为演示数据。':'数值来自模型接口。'),
    facts:[['反应',focus.steps+' 步'],['评分',focus.score+' 分'],['可得性',focus.availability+'%']],
    rows:[['起始原料',focus.nodes.filter(n=>n.kind==='starting').map(n=>n.name).slice(0,6).join('、')||'未提供']],
    topic,actions,follow:['与其他路线比较','带到研究推演']};
}

function workflow(p:Page<'workflow'>,q:string,context?:Topic,intent?:string):Answer {
  const doc=p.document;
  const operations=doc.nodes.filter(n=>n.data.kind==='operation');
  const reference=doc.route;
  if(/关联.*路线|来源|哪个目标|追溯/.test(q)){
    return {title:'实验来源',text:reference?'「'+doc.name+'」关联到 '+reference.target.name+' 的「'+reference.routeName+'」。':'这是独立草稿，目前没有关联路线。',
      rows:reference?[['推理批次',reference.provenance?.batchId.slice(0,8)??'未记录'],['关联操作',operations.filter(n=>n.data.reactionId).length+' / '+operations.length]]:undefined,
      stage:reference?4:undefined,follow:!doc.nodes.length?['载入纯化参考流程','检查这份草稿']:['检查流程和缺失参数','哪些物料还要核对？'],
      actions:reference?.provenance?[{kind:'source',label:'查看来源路线'}]:[action('routes')]};
  }
  if(/载入|加载|应用.*(示例|模板)|纯化流程|使用模板/.test(q)&&!/不要|取消/.test(q)){
    if(doc.nodes.length)return {title:'当前流程已有内容',text:'助理不会替换已有的 '+doc.nodes.length+' 个节点。可在流程模板中检查内容后手动选择是否替换。',actions:[steps(2)]};
    return {title:'载入纯化参考模板',text:'将向空白草稿「'+doc.name+'」写入 2 个平台、3 个示例操作、起止节点和 4 条参考连线。不会自动关联具体反应或下发设备任务。',actions:[{kind:'template',label:'载入参考流程',confirm:true}]};
  }
  const demands=collectMaterialDemands(doc);
  const materials=demands.map(d=>({d,a:assessMaterial(d,p.stocks[d.id])}));
  const selected=operations.find(n=>q.includes(n.data.operationName))??operations.find(n=>n.id===p.selected);
  const item=materials.find(m=>q.includes(m.d.name)||!!m.d.code&&q.includes(m.d.code)||m.d.references.some(ref=>ref.fieldLabel&&q.includes(ref.fieldLabel)))??
    (context?.draft===doc.id&&/它|这个|这项|刚才/.test(q)?materials.find(m=>m.d.id===context.material):undefined);
  if(intent==='materials'||item||/核料|物料|库存|缺口|缺多少|补料|够不够|缺货|还差|还缺|可用量/.test(q)){
    const shortage=materials.filter(m=>m.a.status==='shortage');
    const enough=materials.filter(m=>m.a.status==='sufficient');
    const rows= (item?[item]:[...shortage,...materials.filter(m=>m.a.status!=='shortage')]).slice(0,7);
    const first=item??materials.find(m=>m.d.references.some(r=>r.quantityState!=='specified'))??shortage[0]??materials[0];
    const ref=first?.d.references.find(r=>r.quantityState!=='specified')??first?.d.references[0];
    const actions:Action[]=p.step!==3?[steps(3)]:[];
    if(ref)actions.push({kind:'locate',node:ref.nodeId,field:ref.parameterKey,label:'定位'+ref.nodeName+'参数'});
    return {title:item?item.d.name+' · '+item.a.label:'物料核对',
      text:item?item.a.message:materials.length?'仅按本草稿的需求量与手工核对记录计算。未录入库存的物料保持未知。':'草稿还没有可识别的物料需求。先添加操作并填写参数。',
      facts:item?undefined:[['需补料',String(shortage.length)],['数量满足',String(enough.length)],['待核对',String(materials.length-shortage.length-enough.length)]],
      rows:rows.map(({d,a})=>[d.name,'需求 '+demandLabel(d)+' · '+(a.status==='shortage'?'缺 '+a.deficit+' '+a.unit:a.label)]),
      actions,topic:first?{draft:doc.id,material:first.d.id}:undefined,follow:['检查流程和缺失参数']};
  }
  if(selected&&/当前操作|所选|这个操作|有哪些参数|选中/.test(q))return {title:selected.data.operationName,text:'当前操作包含 '+selected.data.fields.length+' 个顶层字段。'+(selected.data.reactionId?'已建立反应来源关联。':'还没有关联具体反应。'),
    rows:selected.data.fields.slice(0,8).map(f=>[f.name||f.key,f.required?'必填':'选填']),actions:[{kind:'locate',node:selected.id,label:'打开操作参数'}]};
  const issues=validateWorkflow(doc);
  const errors=issues.filter(i=>i.severity==='error');
  const first=errors.find(i=>i.nodeId&&i.field)??issues.find(i=>i.nodeId);
  return {title:'流程与参数检查',text:doc.nodes.length?'检查了连接、归属和字段格式，实验可行性仍需独立评审。':'当前草稿为空，三维示例预览还没有写入实验。',
    facts:[['操作',String(operations.length)],['错误',String(errors.length)],['提醒',String(issues.length-errors.length)]],
    rows:issues.slice(0,6).map(i=>[doc.nodes.find(n=>n.id===i.nodeId)?.data.operationName??'流程',i.message]),
    actions:[...(first?.nodeId?[{kind:'locate' as const,label:'定位问题',node:first.nodeId,field:first.field}]:[]),steps(3)],
    follow:doc.nodes.length?['哪些物料还要核对？']:['载入纯化参考流程']};
}

function scenarios(page: Page<'strategy'>|Page<'routes'>,q:string,context?:Topic,intent?:string):Answer {
  const strategy=page.view==='strategy';
  const atlas:Atlas=strategy?page.atlas:buildAtlas([{id:'batch:'+page.batch,resultId:page.result.id,origin:page.result.source,name:page.name,
    smiles:page.result.routes[0]?.nodes.find(n=>n.kind==='target')?.smiles??page.result.input.targetSmiles??page.result.input.smiles,routes:page.result.routes}]);
  const rules:Rules=strategy?page.rules:{conditions:[],pins:[],limit:null,objective:'steps'};
  const base=strategy?page.result:solve(atlas,rules);
  const key=(strategy?page.focus:undefined);
  const named=atlas.substances.filter(s=>[s.name,...s.aliases].some(n=>q.includes(n))).sort((a,b)=>b.name.length-a.name.length)[0];
  const remembered=context?.batch===(strategy?atlas.groups.map(g=>g.target.id).join('|'):page.batch)?context?.substance:undefined;
  const substance=named??atlas.substances.find(s=>s.key===(/它|那|继续|这个|改成/.test(q)&&remembered?remembered:key));
  const topic={batch:strategy?atlas.groups.map(g=>g.target.id).join('|'):page.batch,substance:substance?.key};
  const mode:Mode|null|undefined=/全程|彻底|完全排除|完全禁用|任何阶段|不允许出现/.test(q)?'exclude':/不能外购|买不到|不采购|无法采购|不外购|断供|不可外购|无法外购|缺货|不买/.test(q)?'buy':/不限制|解除限制|取消限制/.test(q)?null:undefined;
  if(intent==='risk'||/单点|瓶颈|最关键|风险最大|影响最大|脆弱/.test(q)){
    const risks=scanImpact(atlas,base.groups,mode??'exclude').filter(x=>x.lostRoutes);
    return {title:'单点依赖扫描',text:'依次模拟每个前体「'+scopes[mode??'exclude']+'」，按新增受阻目标数排序。每次只改变一个条件。',
      rows:risks.slice(0,5).map(r=>[r.substance.name,r.lostTargets+' 个目标受阻 · 减少 '+r.lostRoutes+' 条']),
      actions:strategy?[{kind:'scan',label:'打开扫描面板'}]:[{kind:'scenario',label:'进入本批次推演',confirm:true}],
      follow:risks[0]?['如果'+risks[0].substance.name+'全程排除呢？']:undefined};
  }
  if(mode!==undefined){
    const rest=q.replace(/如果|假设|假如|让|把|对|要是|现在|那|它|完全|这个|改成|当前|前体|分子|呢|会怎样|怎么样|如何|有什么影响|怎么|办|不能外购|买不到|不采购|无法采购|不外购|断供|不可外购|无法外购|缺货|不买|全程|排除|禁用|不限制|解除限制|取消限制|[\s?？。！,，]/g,'');
    if(!substance||(!named&&rest.length>1))return {title:'请确认前体',text:'没有明确匹配到前体，请使用当前列表中的名称。',rows:atlas.substances.slice(0,5).map(s=>[s.name,'涉及 '+s.uses+' 条路线'])};
    const next=condition(rules,substance.key,mode);
    const after=solve(atlas,next);
    const lost=after.groups.filter(g=>!g.passing.length);
    return {title:substance.name+' · '+(mode?scopes[mode]:'解除限制'),
      text:'完整组合从 '+base.combinations+' 种变为 '+after.combinations+' 种。'+(lost.length?'无匹配候选的目标有 '+lost.map(g=>g.target.name).join('、')+'。':'每个目标仍有候选。')+(strategy?' 目前只是试算。':' 仅按当前批次试算，带入后会替换未保存的推演条件。'),
      facts:[['覆盖',after.covered+'/'+atlas.groups.length],['路线',after.remaining+'/'+atlas.total],['组合',String(after.combinations)]],
      rows:after.groups.map((g,i)=>[g.target.name,base.groups[i].passing.length+' → '+g.passing.length+' 条']),
      actions:[{kind:'scenario',label:strategy?'应用到当前推演':'带入研究推演',rules:next,focus:substance.key,confirm:true}],topic,
      follow:[mode==='buy'?'那全程排除它呢？':'如果它不能外购呢？']};
  }
  const blocked=base.groups.find(g=>!g.passing.length);
  const fix=blocked&&relief(blocked,rules);
  return {title:'推演结果',text:'每个目标各选一条，完整组合数按匹配数相乘。'+(base.plan?'按「'+objectives[rules.objective]+'」得到 '+base.plan.steps+' 个转化，涉及 '+base.plan.distinct+' 种起始原料。'+(!base.exact?'本次为近似搜索。':''):'未能覆盖所有目标。')+(fix?' 若要恢复「'+blocked?.target.name+'」的一个候选，可试算以下调整。':''),
    facts:[['覆盖',base.covered+'/'+atlas.groups.length],['候选',base.remaining+'/'+atlas.total],['组合',String(base.combinations)]],
    rows:fix?fix.actions.map((a,i)=>['调整 '+(i+1),a]):base.groups.map(g=>[g.target.name,g.passing.length+' / '+g.options.length+' 条']),
    actions:fix?[{kind:'scenario',rules:fix.next,label:'试算这组调整',confirm:true}]:undefined,topic,follow:['哪些前体最关键？']};
}

const overview=():Answer=>({title:'从目标到实验',text:'先确认结构和推理设置，比较候选后明确采用一条路线，再建立关联实验。推演用来测试假设，不会自动采用或修改草稿。',
  rows:[['01 分子设计','确认目标 · 获取候选'],['02 路线探索','比较与采用 · 记录来源'],['03 实验编排','检查流程 · 核对物料'],['04 研究推演','改变限制 · 比较影响']],
  actions:[action('editor'),action('strategy')]});

export function localAnswer(scope:Scope,question:string,context?:Topic,intent?:string):Answer|null {
  const p=scope.page,q=question.trim();
  if(/^(你好|嗨|hello|hi)[！!。\s]*$/i.test(q))return {title:'你好，我是研究助理',text:'正在跟随「'+scope.name+'」。可以直接问当前对象，也能用下方建议继续。',follow:suggestions(scope)};
  const term=concept(q);
  if(term)return term;
  if(intent==='guide'||/工作台能做什么|从分子到实验|整体流程|怎么使用工作台|你能做什么|使用指南/.test(q))return overview();
  if(scope.loading)return {title:'推理仍在进行',text:'结果返回后可以让我比较候选。需要中止时请点工作区的取消按钮。'};
  const destination=(Object.keys(names) as View[]).find(v=>q.includes(names[v]));
  if(destination&&destination!==scope.view&&/打开|进入|去|切换|回到/.test(q)&&!(p?.view==='routes'&&destination==='strategy'))return {title:'前往'+names[destination],text:'对话会保留，进入后会读取新工作区。',actions:[action(destination)]};
  if(!p)return {title:'先定义目标',text:'当前还没有路线。可以在分子设计中绘制或输入 SMILES，再让我检查目标。',actions:[action('editor')]};
  if(p.view==='editor'){
    const spatial=sceneAnswer(scope,q);
    if(spatial)return spatial;
    const start=intent==='search'||/开始|启动|生成路线|跑一下|推理|逆合成|搜索路线|规划路线|下一步|探索路线|最短路线|找.*路线|建.*实验|实验草稿|比较.*路线|评分最高|可得性最高/.test(q)&& !/什么是|原理|含义|解释一下|为什么/.test(q);
    if(start||intent==='molecule'||/当前分子|当前目标|这个分子|分子式|元素组成|测距|两点距离|几个原子|所选原子/.test(q)&&!/什么是|为什么|原理/.test(q))return molecule(p,scope,start,q);
  }
  if(p.view==='routes'){
    if(p.stress||!p.ordered.length)return routes(p,scope,q,context,intent);
    if(/不能外购|买不到|断供|禁用|全程排除|单点|最关键|前体依赖|不采购|无法采购/.test(q))return scenarios(p,q,context);
    if(intent||/路线|候选|备选方案|第.{1,4}条|最短|步数|节点|上游|下游|比较|对比|采用|选定|就用|新建实验|建.*草稿|推演|下一步|实验编排|这条|那条|选它|预览/.test(q)&&!/什么是|为什么|原理|含义/.test(q))return routes(p,scope,q,context,intent);
  }
  if(p.view==='workflow'&&(intent||/当前实验|草稿|流程|参数|模板|核料|物料|库存|缺口|缺多少|补料|缺失|定位|所选|当前操作|这个操作|检查|校验|载入|关联|出处|来源|下一步|还缺|够不够|还差|可用量|用量/.test(q)&&!/什么是|为什么|原理|含义/.test(q)))return workflow(p,q,context,intent);
  if(p.view==='strategy'&&(intent||/推演|组合|前体|关键|受限|外购|不买|买不到|采购|缺货|断供|禁用|排除|单点|影响最大|无解|放宽|限制|恢复|下一步|受阻|瓶颈|还剩/.test(q)&&!/什么是|原理/.test(q)))return scenarios(p,q,context,intent);
  return null;
}

export function contextText(scope:Scope) {
  const p=scope.page;
  if(!p)return scope.hint;
  const label=[names[p.view],p.name,scope.hint];
  if(p.view==='editor')label.push(p.formula??'',p.smiles,scope.scene?'计算构象含氢共 '+scope.scene.model.atoms.length+' 个原子':'',JSON.stringify(p.options),p.demo?'本地演示':'接口模式');
  if(p.view==='routes')label.push(source(p),'共 '+p.ordered.length+' 条，当前预览 '+(p.preview?.name??'无'),
    '已采用 '+(p.ordered.find(o=>o.id===p.selected)?.name??'无'),...p.ordered.slice(0,8).map((r,i)=>(i+1)+'. '+r.name+'，'+r.steps+'步，评分'+r.score+'，可得性'+r.availability+'%'));
  if(p.view==='workflow'){
    const check=workflow(p,'检查流程');
    const material=workflow(p,'物料核对');
    label.push('来源路线 '+(p.document.route?.routeName??'未关联'),JSON.stringify([check.facts,check.rows,material.facts,material.rows]));
  }
  if(p.view==='strategy')label.push('来源 '+p.atlas.groups[0].target.origin,'覆盖目标数 '+p.result.covered,'组合 '+p.result.combinations,
    '限制 '+p.rules.conditions.map(c=>p.atlas.substances.find(s=>s.key===c.key)?.name+scopes[c.mode]).join('、'),
    ...p.result.groups.map(g=>g.target.name+'剩余'+g.passing.length+'条'));
  return label.join(' · ').slice(0,2000);
}
