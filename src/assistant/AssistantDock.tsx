import {useCallback,useEffect,useLayoutEffect,useRef,useState,type KeyboardEvent} from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import {ArrowDown,ArrowRight,ArrowUp,Atom,Check,ChevronLeft,ChevronRight,Copy,Database,FlaskConical,GitBranch,History,LoaderCircle,Maximize2,Minimize2,Plus,Radio,Radar,RefreshCw,ShieldCheck,Sparkles,Square,Trash2,X} from 'lucide-react';
import {currentView,type View} from '../components/StudioHeader';
import {useWorkspace} from '../store/useWorkspace';
import {names,scopeFor,useAssistant,type Scope} from './bridge';
import {dispatchAction,type OpenScenario} from './actions';
import {localStatus,respond,sourceLabel,type Mode} from './client';
import {localAnswer,suggestions,type Action,type Answer} from './logic';
import {emptyThread,memoryOf,readThreads,remember,storeThreads,textOf,type Turn} from './threads';
import {Orb} from './Orb';
import './dock.css';

interface Props {view:View;navigate:(v:View)=>void;explore:OpenScenario}
const icons={editor:Atom,routes:GitBranch,workflow:FlaskConical,strategy:Radar};
const narrow='(max-width:1259px)';
const kinds={model:'Qwen3 · 本机生成',tool:'工作台工具',routed:'本机模型 · 调用工具',help:'使用提示'};
const scopeNow=()=>scopeFor(currentView(),useWorkspace.getState().step==='loading',useAssistant.getState());

function answerTitle(view:View){
  return {editor:'从这个分子开始',routes:'一起读懂候选路线',workflow:'一起核对实验草稿',strategy:'试试不同的研究假设'}[view];
}

function AnswerBody({answer}:{answer:Answer}){
  return <div className="ai-answer">
    {answer.title&&<h3>{answer.title}</h3>}
    <p>{answer.text}</p>
    {answer.reference&&<a className="ai-ref" href={answer.reference.url} target="_blank" rel="noopener noreferrer">{answer.reference.name} ↗</a>}
    {!!answer.facts?.length&&<div className="ai-facts">{answer.facts.map(([title,value],i)=><div key={i}><span>{title}</span><strong>{value}</strong></div>)}</div>}
    {!!answer.rows?.length&&<dl className="ai-rows">{answer.rows.map(([key,val],i)=><div key={i}><dt>{key}</dt><dd>{val}</dd></div>)}</dl>}
  </div>;
}

export default function AssistantDock({view,navigate,explore}:Props){
  const agent=useAssistant();
  const {open,launch,seed,hide}=agent;
  const loading=useWorkspace(s=>s.step==='loading');
  const here=scopeFor(view,loading,agent);
  const [threads,setThreads]=useState(readThreads);
  const [mode,setMode]=useState<Mode>('auto');
  const [available,setAvailable]=useState(false);
  const [checking,setChecking]=useState(true);
  const [question,setQuestion]=useState('');
  const [busy,setBusy]=useState(false);
  const [applying,setApplying]=useState(false);
  const [pending,setPending]=useState<{id:string;action:Action}>();
  const [history,setHistory]=useState(false);
  const [deleting,setDeleting]=useState('');
  const [copied,setCopied]=useState('');
  const [warning,setWarning]=useState('');
  const [compact,setCompact]=useState(()=>matchMedia(narrow).matches);
  const [expanded,setExpanded]=useState(false);
  const [detached,setDetached]=useState(false);
  const [probe,setProbe]=useState(0);
  const input=useRef<HTMLTextAreaElement>(null);
  const feed=useRef<HTMLDivElement>(null);
  const bottom=useRef(true);
  const controller=useRef<AbortController>();
  const lastLaunch=useRef(0);
  const lastFocus=useRef<HTMLElement|null>(null);
  const active=threads[0];
  const turns=active.turns;
  const latest=turns.at(-1);
  const floating=compact||expanded;
  const Icon=icons[view];
  const used=latest?.key===here.key&&latest?.answer&&!latest.receipt&&!latest.problem;
  const follow=[...new Set([...(used?latest?.answer?.follow??[]:[]),...suggestions(here)])].filter(x=>x!==latest?.question).slice(0,3);
  const patch=useCallback((id:string,updates:Partial<Turn>)=>setThreads(t=>remember(t,t[0].turns.map(m=>m.id===id?{...m,...updates}:m))),[]);
  const add=useCallback((turn:Turn)=>{
    bottom.current=true;setDetached(false);
    setThreads(t=>remember(t,[...t[0].turns,turn]));
  },[]);
  const scrollEnd=()=>{
    if(feed.current)feed.current.scrollTop=feed.current.scrollHeight;
    bottom.current=true;setDetached(false);
  };
  const restoreFocus=()=>{
    if(lastFocus.current?.isConnected)lastFocus.current.focus({preventScroll:true});
    else document.getElementById('assistant-launch')?.focus({preventScroll:true});
  };
  function close(){
    setExpanded(false);hide();
    requestAnimationFrame(restoreFocus);
  }
  useEffect(()=>{
    const mq=matchMedia(narrow);
    const sync=()=>setCompact(mq.matches);
    mq.addEventListener('change',sync);
    return ()=>{mq.removeEventListener('change',sync);controller.current?.abort();};
  },[]);
  useEffect(()=>{
    if(!open)return;
    const check=new AbortController();
    const timer=setTimeout(()=>check.abort(),4500);
    setChecking(true);
    localStatus(check.signal).then(online=>{if(!check.signal.aborted)setAvailable(online);})
      .catch(()=>setAvailable(false)).finally(()=>{clearTimeout(timer);setChecking(false);});
    return ()=>check.abort();
  },[open,probe]);
  useLayoutEffect(()=>{
    if(!open||lastLaunch.current===launch)return;
    lastLaunch.current=launch;lastFocus.current=document.activeElement as HTMLElement;
    setHistory(false);setDeleting('');
    if(seed)setQuestion(seed);
    requestAnimationFrame(()=>{
      if(!compact)input.current?.focus({preventScroll:true});
      scrollEnd();
    });
  },[open,launch,seed,compact]);
  useEffect(()=>{
    if(!open||floating)return;
    const key=(e:globalThis.KeyboardEvent)=>{
      if(e.key!=='Escape'||e.isComposing||e.defaultPrevented||document.querySelector('[role="dialog"],[role="listbox"]'))return;
      if(document.activeElement?.closest('.assistant-panel select'))return;
      if(!document.activeElement?.closest('.assistant-panel'))return;
      e.preventDefault();
      if(pending)setPending(undefined);else if(history)setHistory(false);else close();
    };
    window.addEventListener('keydown',key);
    return ()=>window.removeEventListener('keydown',key);
  },[open,floating,history,pending]);
  useLayoutEffect(()=>{
    if(open&&bottom.current&&!history)scrollEnd();
  },[turns,pending,busy,open,history,expanded,view]);
  useLayoutEffect(()=>{
    const el=input.current;
    if(el){el.style.height='auto';el.style.height=Math.min(el.scrollHeight,130)+'px';}
  },[question,open,expanded,history,compact]);
  useEffect(()=>{
    if(!busy&&!applying&&!storeThreads(threads))setWarning('浏览器存储不可用，刷新后对话可能丢失。');
  },[threads,busy,applying]);
  useEffect(()=>{setPending(undefined);},[here.key]);

  async function send(value:string,force?:Mode){
    const q=value.trim();
    if(!q||busy||controller.current||applying||q.length>2000)return;
    const scope=scopeNow();
    const run=new AbortController();controller.current=run;
    const id=crypto.randomUUID();
    const topic=[...turns].reverse().find(t=>t.answer?.topic)?.answer?.topic;
    setPending(undefined);setBusy(true);setQuestion('');
    add({id,question:q,key:scope.key,source:sourceLabel(scope),progress:'正在读取当前工作区'});
    const deadline=setTimeout(()=>run.abort('timeout'),93000);
    try{
      const response=await respond({scope,question:q,topic,history:memoryOf(turns),mode:force??mode,available,signal:run.signal,
        status:progress=>patch(id,{progress}),chunk:chunk=>patch(id,{chunk,progress:''})});
      run.signal.throwIfAborted();
      patch(id,{...response,chunk:'',progress:''});
    }catch(error){
      const problem=run.signal.aborted?(run.signal.reason==='timeout'?'回答超时，请稍后重试。':'已停止生成。'):error instanceof Error?error.message:'回答未完成。';
      patch(id,{problem,progress:''});
    }finally{
      clearTimeout(deadline);controller.current=undefined;setBusy(false);
      if(!compact)requestAnimationFrame(()=>input.current?.focus({preventScroll:true}));
    }
  }
  function askKey(event:KeyboardEvent<HTMLTextAreaElement>){
    if(event.key==='Enter'&&!event.shiftKey&&!event.nativeEvent.isComposing&&event.keyCode!==229){
      event.preventDefault();void send(question);
    }
  }
  function switchThread(id?:string){
    if(busy||applying)return;
    setHistory(false);setQuestion('');setPending(undefined);setDeleting('');
    bottom.current=true;setDetached(false);
    setThreads(all=>{
      const thread=all.find(t=>t.id===id)??emptyThread();
      return [thread,...all.filter(t=>t!==thread&&t.turns.length>0)].slice(0,10);
    });
    requestAnimationFrame(()=>{input.current?.focus({preventScroll:true});scrollEnd();});
  }
  async function apply(turn:Turn,cmd:Action){
    if(busy||applying||turn!==latest||turn.receipt||!turn.key)return;
    if(cmd.confirm&&pending?.action!==cmd){setPending({id:turn.id,action:cmd});return;}
    setApplying(true);setPending(undefined);bottom.current=true;
    try{
      const result=await dispatchAction(cmd,turn.key,scopeNow(),navigate,explore);
      patch(turn.id,{receipt:result.note});
      if(result.hide||cmd.kind==='scene'&&floating){hide();setExpanded(false);return;}
      if(result.ask&&result.next){
        // Wait for the new workspace to publish its state; never answer using the previous page.
        for(let i=0;i<50;i++){
          await new Promise(resolve=>setTimeout(resolve,40));
          const next=scopeNow();
          if(next.view!==result.next)break;
          if(!next.page||next.loading||next.key===turn.key)continue;
          const reply=localAnswer(next,result.ask);
          if(reply)add({id:crypto.randomUUID(),question:'',source:sourceLabel(next),key:next.key,answer:reply,kind:'tool'});
          break;
        }
      }
    }catch(error){patch(turn.id,{problem:error instanceof Error?error.message:'操作未完成，请重试。'});}
    finally{setApplying(false);}
  }
  async function copy(t:Turn){
    try{
      await navigator.clipboard.writeText(textOf(t.answer!));setCopied(t.id);
      setTimeout(()=>setCopied(prev=>prev===t.id?'':prev),1700);
    }catch{setWarning('无法访问剪贴板，可选择回答文字手动复制。');}
  }
  if(!open)return null;
  const inner=<div className="assistant-panel" id="assistant-panel" data-view={view}>
    <div className="ai-top">
      <div className="ai-id"><Orb small/><div><strong>研究助理</strong><span>Synapse</span></div></div>
      <div className="ai-nav">
        <button type="button" title="新对话" aria-label="新对话" disabled={busy||applying} onClick={()=>switchThread()}><Plus/></button>
        <button type="button" title="本页对话" aria-label="查看对话历史" aria-pressed={history} disabled={busy||applying} onClick={()=>setHistory(!history)}><History/></button>
        {!compact&&<button type="button" title={expanded?'恢复侧栏':'展开对话'} aria-label={expanded?'恢复侧栏':'展开对话'} onClick={()=>setExpanded(!expanded)}>{expanded?<Minimize2/>:<Maximize2/>}</button>}
        <button type="button" aria-label="关闭研究助理" title="关闭研究助理" onClick={close}><X/></button>
      </div>
    </div>
    {history?<div className="ai-histories">
      <button className="ai-link" onClick={()=>setHistory(false)}><ChevronLeft/>返回对话</button>
      <h3>本页对话</h3><p>仅保留在此标签页。最多 10 个对话，每个保留最近 40 轮。刷新后历史操作需重新提问。</p>
      {threads.map(t=><article key={t.id} className={t===active?'is-current':''}>
        <button type="button" className="ai-thread" onClick={()=>switchThread(t.id)}>
          <strong>{t.turns.find(m=>m.question)?.question||'新对话'}</strong><span>{t.turns.at(-1)?.source||'尚无消息'}</span></button>
        {deleting===t.id?<div className="ai-delete"><button onClick={()=>setDeleting('')}>取消</button><button onClick={()=>{
          const rest=threads.filter(item=>item.id!==t.id);setThreads(rest.length?rest:[emptyThread()]);
          setQuestion('');setPending(undefined);setDeleting('');
        }}>确认删除</button></div>:<button className="ai-trash" aria-label="删除此对话" onClick={()=>setDeleting(t.id)}><Trash2/></button>}
      </article>)}
    </div>:<>
      <div className="ai-context">
        <span className="ai-context-icon"><Icon size={16}/></span>
        <div><small>{names[view]}<ChevronRight/>{here.name}</small><strong title={here.hint}>{here.hint}</strong></div>
        <span className="ai-sync"><i/>跟随中</span>
      </div>
      <div className="ai-flow" role="log" aria-label="研究对话" ref={feed} onScroll={e=>{
        const el=e.currentTarget;bottom.current=el.scrollHeight-el.scrollTop-el.clientHeight<58;setDetached(!bottom.current);
      }}>
        {!turns.length?<div className="ai-welcome">
          <div className="ai-emblem"><Orb/></div>
          <h2>{answerTitle(view)}</h2>
          <p>直接提问，或从当前页面继续。<br/>涉及数据变更的操作将先请你确认。</p>
          <div className="ai-prompts">{suggestions(here).map((text,i)=>{
            const Mark=[Icon,Database,Sparkles][i]??Sparkles;
            return <button key={text} onClick={()=>send(text,'auto')}><Mark/>{text}<ArrowRight/></button>;
        })}</div>
        </div>:turns.map((turn,i)=>{
          const recent=turn===latest;
          const enabled=recent&&!turn.receipt&&!turn.problem&&turn.key===here.key;
          const a=turn.answer;
          return <article className="ai-turn" key={turn.id}>
            {turn.question&&<div className="ai-question">{turn.question}</div>}
            <div className="ai-label"><Orb small/><strong>{turn.kind?kinds[turn.kind]:turn.chunk?'Qwen3 · 本机生成':'研究助理'}</strong>
              {a&&<button aria-label="复制回答" onClick={()=>copy(turn)}>{copied===turn.id?<Check/>:<Copy/>}</button>}</div>
            {turn.progress&&<div className="ai-progress" role="status"><LoaderCircle className="spin"/>{turn.progress}</div>}
            {turn.chunk&&<p className="ai-stream">{turn.chunk}</p>}
            {a?.stage&&recent&&!turn.receipt&&turn.key===here.key&&<ol className="ai-path" aria-label="实验准备进度">
              {['获取候选','选定路线','新建草稿','核对实验'].map((name,index)=>
                <li key={name} aria-current={index+1===a.stage?'step':undefined} data-done={index+1<a.stage!}>
                  <span>{index+1<a.stage!?<Check size={11}/>:index+1}</span>{name}
                </li>)}
            </ol>}
            {a&&<AnswerBody answer={a}/>}
            <div className="ai-citation" title={turn.source}><Database/>{turn.source}</div>
            {turn.problem&&<div className="ai-problem" role="status">{turn.problem}</div>}
            {turn.receipt&&<div className="ai-receipt"><Check/>{turn.receipt}</div>}
            {recent&&a?.actions?.length&&!enabled&&!turn.receipt&&!turn.problem?<small className="ai-changed">页面对象已变化，重新提问后可继续操作。</small>:null}
            {enabled&&pending?.id===turn.id?<div className="ai-confirm">
              <strong><ShieldCheck/>请确认操作</strong><p>{pending.action.label} · {here.name}</p>
              <div><button onClick={()=>setPending(undefined)}>取消</button><button className="ai-primary" onClick={()=>apply(turn,pending.action)}>确认执行</button></div>
            </div>:enabled&&a?.actions?.length?<div className="ai-actions">
              {a.actions.map((cmd,idx)=><button key={idx} disabled={applying||busy} onClick={()=>apply(turn,cmd)} className={cmd.confirm?'ai-primary':''}>
                {cmd.label}<ArrowRight/></button>)}
            </div>:null}
            {recent&&!applying&&!busy&&!pending&&turn.question&&<div className="ai-retry">
              <button className="ai-link" onClick={()=>send(turn.question)}><RefreshCw/>重新提问</button>
              {available&&turn.kind!=='model'&&<button className="ai-link" onClick={()=>send(turn.question,'chat')}><Sparkles/>让模型解释</button>}
            </div>}
          </article>;
        })}
        {applying&&<div className="ai-progress" role="status"><LoaderCircle className="spin"/>等待工作台返回结果</div>}
      </div>
      {detached&&<button className="ai-jump" aria-label="回到最新消息" onClick={scrollEnd}><ArrowDown size={16}/></button>}
      <div className="ai-foot">
        {!!turns.length&&!pending&&!busy&&!applying&&<div className="ai-follow">
          {follow.map(text=><button key={text} title={text} onClick={()=>send(text,'auto')}>{text}</button>)}
        </div>}
        {warning&&<div className="ai-problem">{warning}</div>}
        <form className="ai-composer" onSubmit={e=>{e.preventDefault();void send(question);}}>
          <textarea ref={input} rows={2} maxLength={2000} aria-label="向研究助理提问" placeholder={busy?'可以继续输入下一个问题…':'问问当前'+names[view]+'，或输入研究问题…'}
            onKeyDown={askKey} value={question} onChange={e=>setQuestion(e.target.value)}/>
          <div>
            <Radio size={15}/>
            <select aria-label="回答模式" value={available?mode:'tools'} disabled={busy||!available} onChange={e=>setMode(e.target.value as Mode)}>
              {available&&<option value="auto">智能选择</option>}
              {available&&<option value="chat">模型问答</option>}
              <option value="tools">工作台工具</option>
            </select>
            {question.length>1700&&<small>{question.length}/2000</small>}
            {busy?<button type="button" className="ai-send" title="停止生成" aria-label="停止生成" onClick={()=>controller.current?.abort()}><Square size={14}/></button>:
              <button className="ai-send" aria-label="发送问题" type="submit" disabled={!question.trim()||applying}><ArrowUp size={18}/></button>}
          </div>
        </form>
        <div className="ai-privacy">
          <span><i data-ready={available}/>{checking?'检查连接':available?'Qwen3 1.7B · 本机':'仅本地工具'}</span>
          {available?<span>模型回答需核对</span>:<button className="ai-link" onClick={()=>setProbe(n=>n+1)}>重新检测</button>}
        </div>
      </div>
    </>}
  </div>;
  if(!floating)return <aside role="complementary" aria-label="研究助理" className="assistant-dock">{inner}</aside>;
  return <Dialog.Root open onOpenChange={v=>{if(!v)close();}}><Dialog.Portal>
    <Dialog.Overlay className="agent-mask"/>
    <Dialog.Content className={'agent-sheet'+(expanded?' agent-wide':'')} aria-describedby={undefined}
      onOpenAutoFocus={e=>{if(!compact){e.preventDefault();input.current?.focus();}}}
      onCloseAutoFocus={e=>e.preventDefault()}
      onEscapeKeyDown={e=>{if(pending||history){e.preventDefault();setPending(undefined);setHistory(false);}}}>
      <Dialog.Title className="ai-sr">研究助理</Dialog.Title>{inner}
    </Dialog.Content>
  </Dialog.Portal></Dialog.Root>;
}
