import { contextText,localAnswer,menu,type Answer,type Topic } from './logic';
import {names,type Scope} from './bridge';

const url='/__synapse/assistant';
export async function localStatus(signal:AbortSignal){
  const res=await fetch(url,{signal,cache:'no-store',credentials:'omit'});
  if(!res.ok||!res.headers.get('content-type')?.includes('application/json'))return false;
  const data=await res.json();
  return data.local===true&&data.available===true&&data.model==='Qwen3 1.7B';
}

export type Mode='auto'|'chat'|'tools';
export type Kind='tool'|'model'|'routed'|'help';
interface Request {
  scope:Scope;question:string;topic?:Topic;history:string;mode:Mode;available:boolean;
  signal:AbortSignal;status:(msg:string)=>void;chunk:(msg:string)=>void;
}

export async function respond({scope,question,topic,history,mode,available,signal,status,chunk}:Request):Promise<{answer:Answer;kind:Kind}>{
  if(mode!=='chat'){
    const direct=localAnswer(scope,question,topic);
    if(direct)return {answer:direct,kind:'tool'};
  }
  if(!available||mode==='tools')return {kind:'help',answer:{
    title:available?'当前为工具模式':'本机模型不可用',
    text:available?'这个问题需要自由问答。可从输入框下方选择「模型问答」后重新发送。':'此页面只启用了工作台工具，可提问当前分子、路线差异、物料或推演结果。要使用自由问答，请在项目环境运行本地模型服务。',
  }};
  const choices=mode==='auto'?menu(scope):[];
  const res=await fetch(url,{method:'POST',signal,cache:'no-store',credentials:'omit',redirect:'error',headers:{'content-type':'application/json'},
    body:JSON.stringify({question,context:contextText(scope),history:history.slice(-1800),choices})});
  if(!res.ok||!res.body||!res.headers.get('content-type')?.includes('application/x-ndjson')){
    throw new Error(res.status===429?'模型正忙，请稍后重试。':'本地模型服务暂不可用，可先使用工作台工具。');
  }
  const reader=res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer='',content='',answer:Answer|null=null,done=false;
  try{
    for(;;){
      const next=await reader.read();
      if(next.done)break;
      buffer+=next.value;
      const lines=buffer.split('\n');
      buffer=lines.pop()!;
      for(const line of lines){
        if(!line)continue;
        const event=JSON.parse(line);
        if(typeof event.text!=='string')continue;
        if(event.type==='error')throw new Error(event.text);
        if(event.type==='status')status(event.text);
        if(event.type==='tool'&&choices.some(c=>c.id===event.text)){
          answer=localAnswer(scope,question,topic,event.text);
        }
        if(event.type==='delta'&&!answer){
          content+=event.text;chunk(content);
        }
        if(event.type==='done')done=true;
      }
    }
  }finally{reader.releaseLock();}
  signal.throwIfAborted();
  if(!done||(!answer&&!content.trim()))throw new Error('没有收到完整回答，可以重新发送。');
  return answer?{answer,kind:'routed'}:{answer:{title:'',text:content.trim()},kind:'model'};
}

export function sourceLabel(scope:Scope){
  const p=scope.page;
  const source=p?.view==='routes'?(p.stress?'压力测试':(p.result.source==='demo'?'演示':'接口')+' · '+p.batch.slice(0,8)):
    p?.view==='editor'?(p.demo?'演示模式':'模型接口'):
    p?.view==='workflow'?'草稿 '+p.document.id.slice(0,8):
    p?.view==='strategy'?(p.atlas.groups[0].target.origin==='api'?'模型历史':'演示数据'):'';
  return [names[scope.view],scope.name,scope.hint,source].filter(Boolean).join(' · ');
}
