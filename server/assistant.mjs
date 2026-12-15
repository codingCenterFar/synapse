import {fork} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {existsSync,statSync} from 'node:fs';
import {resolve} from 'node:path';

const endpoint='/__synapse/assistant';
const filename='Qwen3-1.7B-Q8_0.gguf';
const root=resolve(process.cwd(),'server');
const modelPath=resolve(root,'models',filename);

function ready() {
  try{return existsSync(resolve(root,'node_modules/node-llama-cpp/package.json'))&&statSync(modelPath).size===1834426016;}
  catch{return false;}
}
function localRequest(req){
  const host=req.headers.host??'';
  if(!/^(localhost|127[.]0[.]0[.]1|\[::1\])(:[0-9]+)?$/i.test(host))return false;
  if(req.headers['sec-fetch-site']&&req.headers['sec-fetch-site']!=='same-origin')return false;
  if(req.method==='POST' && !['http://'+host,'https://'+host].includes(req.headers.origin))return false;
  return true;
}
function valid(body){
  const text=(s,max)=>typeof s==='string'&&s.length<=max;
  return body && text(body.question,2000)&&body.question.trim()&&text(body.history,3000)&&text(body.context,3600)&&
    Array.isArray(body.choices)&&body.choices.length<=12&&body.choices.every(c=>c&&text(c.id,24)&&/^[a-z][a-zA-Z]+$/.test(c.id)&&text(c.label,90));
}

function mount(server){
  let child=null,flight=null,timeout,idle;
  function shutdown(){
    clearTimeout(idle);
    const target=child;child=null;
    if(target) target.kill();
  }
  function finish(error){
    if(!flight)return;
    const {res}=flight;flight=null;clearTimeout(timeout);
    if(!res.destroyed&&!res.writableEnded){
      if(error)res.write(JSON.stringify({type:'error',text:error})+'\n');
      res.end();
    }
    clearTimeout(idle);idle=setTimeout(shutdown,240000);idle.unref();
  }
  function spawn(){
    const worker=fork(resolve(root,'language-worker.mjs'),[],{execArgv:[],stdio:['ignore','ignore','ignore','ipc'],env:{
      HOME:process.env.HOME,PATH:process.env.PATH,TMPDIR:process.env.TMPDIR,
    }});
    child=worker;
    worker.on('message',({id,type,text})=>{
      if(!flight||flight.id!==id)return;
      if(!flight.res.destroyed)flight.res.write(JSON.stringify({type,text})+'\n');
      if(type==='done'||type==='error')finish();
    });
    const exited=()=>{
      if(child!==worker)return;
      child=null;finish('本机模型进程已退出，可重试或使用工作台工具。');
    };
    worker.once('exit',exited);worker.once('error',exited);
    return worker;
  }
  server.httpServer?.once('close',()=>{finish('服务已关闭。');shutdown();});
  server.middlewares.use(async(req,res,next)=>{
    if(req.url!==endpoint)return next();
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Content-Type','application/json; charset=utf-8');
    const reject=(code)=>{res.statusCode=code;res.end('{}');};
    if(!localRequest(req))return reject(403);
    if(req.method==='GET')return res.end(JSON.stringify({available:ready(),model:'Qwen3 1.7B',local:true}));
    if(req.method!=='POST')return reject(405);
    if(!ready())return reject(503);
    if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']??''))return reject(415);
    let body;
    try{
      let data='';req.setEncoding('utf8');
      for await(const chunk of req){data+=chunk;if(data.length>32768)return reject(413);}
      body=JSON.parse(data);
    }catch{return reject(400);}
    if(!valid(body))return reject(400);
    if(flight)return reject(429);
    clearTimeout(idle);
    res.setHeader('Content-Type','application/x-ndjson; charset=utf-8');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.write(JSON.stringify({type:'status',text:child?'正在整理上下文':'正在加载本机模型'})+'\n');
    const id=randomUUID();flight={id,res};
    timeout=setTimeout(()=>{if(flight?.id===id){finish('回答超时，请缩短问题后重试。');shutdown();}},90000);
    res.on('close',()=>{
      if(flight?.id===id&&child?.connected)child.send({id,type:'cancel'});
    });
    try{
      (child??spawn()).send({id,type:'ask',question:body.question,context:body.context,history:body.history,choices:body.choices.map(({id,label})=>({id,label}))});
    }catch{finish('本机模型暂不可用。');shutdown();}
  });
}

export default function assistant(){
  return {name:'synapse-local-assistant',configureServer:mount,configurePreviewServer:mount};
}
