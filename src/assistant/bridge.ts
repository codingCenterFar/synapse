import {useLayoutEffect} from 'react';
import {create} from 'zustand';
import type {View} from '../components/StudioHeader';
import type {InferenceOptions,InferenceResult,SynthesisNode,SynthesisRoute} from '../types';
import type {WorkflowDocument} from '../workflow/types';
import type {ManualStockEntry} from '../workflow/materials';
import type {Atlas,Rules,Result} from '../scenarios/engine';

import type {SpatialModel} from '../spatial/model';

export type SceneCommand = {type:'highlight';element:string|null}|{type:'measure';indices:[number,number]}|{type:'style';fill:boolean};
export type Scene = {smiles:string;model:SpatialModel;measurement:string;highlight:string|null;fill:boolean;apply:(cmd:SceneCommand)=>void};

export type ToolPage =
  | {view:'editor'; name:string; smiles:string; raw:string; formula?:string; atoms?:number; bonds?:number; products:number; mode:'draw'|'smiles'; options:InferenceOptions; ready:boolean; demo:boolean; start:()=>Promise<void>}
  | {view:'routes'; name:string; batch:string; result:InferenceResult; preview?:SynthesisRoute; selected?:string|null; comparison:string[]; stress:boolean; ordered:SynthesisRoute[]; previewRoute:(id:string)=>void;compare:(ids:string[])=>void; explore?:()=>void;adopt:(id:string)=>void;create:()=>Promise<string|null>}
  | {view:'workflow'; name:string; document:WorkflowDocument;step:number; selected?:string|null;stocks:Record<string,ManualStockEntry>;gotoStep:(n:1|2|3)=>void;locate:(id:string,field?:string)=>void;apply:()=>string|null;back:()=>void;}
  | {view:'strategy';name:string;atlas:Atlas;rules:Rules;result:Result;focus?:string;target:string;apply:(next:Rules,focus?:string)=>void; scan:()=>void;};
export type Scope = {view:View;name:string;key:string;hint:string;page?:ToolPage;node?:SynthesisNode;scene?:Scene;measurement?:string;loading?:boolean;};
export const names:Record<View,string>={editor:'分子设计',routes:'路线探索',workflow:'实验编排',strategy:'研究推演'};

interface Bridge {
  open:boolean;
  launch:number;
  seed?:string;
  pages:Partial<Record<View,ToolPage>>;
  selection?:{route:SynthesisRoute;node:SynthesisNode};
  scene?:Scene;
  show:(seed?:string)=>void;
  hide:()=>void;
}

export const useAssistant=create<Bridge>(set=>({
  open:false,launch:0,pages:{},
  show:seed=>set(s=>({open:true,launch:s.launch+1,seed})),
  hide:()=>set({open:false,seed:undefined}),
}));

// Each workspace publishes a read-only view of its actual state and a short
// list of explicit UI capabilities. Nothing is fetched or serialized here.
export function useAssistantPage(page:ToolPage,active=true) {
  useLayoutEffect(()=>{
    if(!active)return;
    useAssistant.setState(s=>({pages:{...s.pages,[page.view]:page}}));
    return ()=>{
      const live=useAssistant.getState();
      if(live.pages[page.view]===page)useAssistant.setState({pages:{...live.pages,[page.view]:undefined}});
    };
  },[page,active]);
}
export function useRouteSelection(route:SynthesisRoute,node:SynthesisNode|undefined,enabled:boolean){
  useLayoutEffect(()=>{
    if(!enabled||!node)return;
    const selection={route,node};
    useAssistant.setState({selection});
    return ()=>{if(useAssistant.getState().selection===selection)useAssistant.setState({selection:undefined});};
  },[route,node,enabled]);
}
export function useSpatialTools(scene:Scene|undefined){
  useLayoutEffect(()=>{
    if(!scene)return;
    useAssistant.setState({scene});
    return ()=>{if(useAssistant.getState().scene===scene)useAssistant.setState({scene:undefined});};
  },[scene]);
}

// A recalculated conformer can have different coordinates for the same SMILES.
const modelIds = new WeakMap<SpatialModel,number>();
let revision=0;
function modelId(model:SpatialModel){
  if(!modelIds.has(model))modelIds.set(model,++revision);
  return modelIds.get(model);
}

const keyOf=(...parts:unknown[])=>JSON.stringify(parts);
export function scopeFor(view:View,loading:boolean,b:Bridge):Scope{
  const page=b.pages[view];
  if(!page||loading){
    const name=loading?'正在推理':view==='routes'?'还没有候选路线':'工作区准备中';
    return {view,name,key:keyOf(view,name),hint:names[view],loading};
  }
  const {name}=page;
  switch(page.view){
    case 'editor':{
      const scene=page.smiles===b.scene?.smiles?b.scene:undefined;
      const measurement=scene?.measurement;
      return {view,name,page,scene,measurement,key:keyOf(view,page.raw,page.options,page.mode,page.ready,measurement,scene&&modelId(scene.model),scene?.highlight,scene?.fill),hint:[page.formula,measurement|| (page.mode==='draw'?'绘图画布':'SMILES')].filter(Boolean).join(' · ')};
    }
    case 'routes':{
      const node=b.selection?.route===page.preview?b.selection?.node:undefined;
      return {view,name,page,node,key:keyOf(view,page.batch,page.result.id,page.preview?.id,page.selected,page.stress,page.comparison,node?.id,page.ordered.map(r=>r.id)),hint:page.stress?'压力测试':node?.name??page.preview?.name??'候选列表'};
    }
    case 'workflow':{
      const doc=page.document;
      const selected=doc.nodes.find(n=>n.id===page.selected);
      return {view,name,page,key:keyOf(view,doc.id,doc.updatedAt,Object.entries(page.stocks).map(([k,v])=>[k,v.updatedAt,v.unit,v.available]),page.step,page.selected,doc.route?.provenance?.batchId,doc.route?.routeId),hint:page.step===3?'物料核对':page.step===1?'基本信息':selected?.data.operationName||doc.route?.routeName||'流程与参数'};
    }
    case 'strategy':return {view,name,page,key:keyOf(view,page.atlas.groups.map(g=>[g.target.id,g.target.resultId]),page.rules,page.focus,page.target),hint:page.atlas.groups.length+' 个目标 · '+page.result.combinations+' 种组合'};
  }
}
