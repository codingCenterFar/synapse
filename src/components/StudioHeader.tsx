import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { openLens } from '../research-lens/launch';
import { useLibrary } from '../enterprise/launch';
import * as Dialog from '@radix-ui/react-dialog';
import { Atom, ChevronRight, CircleHelp, GitBranch, Menu, Moon, Search, Sun, Workflow, Radar, Orbit, X } from 'lucide-react';
import { useWorkspace } from '../store/useWorkspace';
import { InferenceHistory } from './InferenceHistory';
import { Modal } from './ui/Modal';
import { Tip } from './ui/Tip';
import { AssistantTrigger } from '../assistant/Trigger';

import { warmWorkspace } from './workspaceTravel';

const sections = [
  { id: 'space', label: '科研空间', description: '在分子、路线、实验设备与证据之间连续探索', icon: Orbit },
  { id: 'editor', label: '分子设计', description: '画布或 SMILES 输入，3D 旋转、测距、4K 导出', icon: Atom },
  { id: 'routes', label: '路线探索', description: '对比候选、逐步聚焦、查看中间体与采用路线', icon: GitBranch },
  { id: 'workflow', label: '实验编排', description: '三维实验台、流程图、操作参数、物料核对与草稿', icon: Workflow },
  { id: 'strategy', label: '研究推演', description: '跨目标依赖、条件模拟、组合比较与决策记录', icon: Radar },
] as const;
export type View = typeof sections[number]['id'];

export function currentView(): View {
  if (location.hash.startsWith('#space/')) return 'space';
  return sections.find(section => section.id === location.hash.slice(1))?.id ?? 'editor';
}

interface NavigationProps {
  view: View;
  navigate: (next: View) => void;
}

function Navigation({ view, navigate }: NavigationProps) {
  return <nav aria-label="主导航" className="studio-navigation">
    <span className="navigation-light" aria-hidden="true" style={{ transform: `translateX(${sections.findIndex(s=>s.id===view)*100}%)` }}/>
    {sections.map(({ id, label, icon: Icon }) =>
      <button type="button" key={id} onPointerEnter={()=>{if(id!==view)warmWorkspace(id)}} onFocus={()=>{if(id!==view)warmWorkspace(id)}} onClick={() => navigate(id)} aria-current={view === id ? 'page' : undefined}>
        <Icon size={17} aria-hidden="true"/>{label}
      </button>
    )}
  </nav>;
}

function HistoryButton({ navigate }: Pick<NavigationProps, 'navigate'>) {
  const history = useWorkspace(state => state.history);
  const activeBatchId = useWorkspace(state => state.activeBatchId);
  const message = useWorkspace(state => state.historyMessage);
  return <InferenceHistory history={history} activeBatchId={activeBatchId} message={message} onOpen={id => {
    useWorkspace.getState().openBatch(id);
    navigate('routes');
  }}/>;
}

export function StudioHeader({ view, navigate }: NavigationProps) {
  const [preference, setTheme] = useState(() => document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');
  const [labTheme, setLabTheme] = useState(() => {
    try { return localStorage.getItem('synapse.lab.theme') === 'light' ? 'light' : 'dark'; }
    catch { return 'dark'; }
  });
  const [spaceTheme,setSpaceTheme] = useState(()=>{
    try {return localStorage.getItem('synapse.space.theme')==='dark'?'dark':'light';} catch {return 'light';}
  });
  const previewTheme = useLibrary(s=>s.previewTheme);
  const theme = view === 'space' ? spaceTheme : view === 'workflow' ? (previewTheme ?? labTheme) : preference;
  useLayoutEffect(()=>{document.documentElement.dataset.theme=theme;},[theme]);
  const [dialog, setDialog] = useState<'command' | 'help' | 'navigation' | null>(null);
  const [query, setQuery] = useState('');
  const searchInput = useRef<HTMLInputElement>(null);
  const themeLabel = theme === 'dark' ? '切换为浅色玻璃态' : '切换为深色玻璃态';
  const commands = sections.filter(({ label, description }) =>
    (label + description).toLowerCase().includes(query.trim().toLowerCase()));

  const discovery='自主发现 导入文献、专利、实验记录，挖掘方向与候选分子 科研知识树'.includes(query.trim());
  const discover=()=>{setDialog(null);openLens({frontier:true})};
  const changeView = (next: View) => {
    setDialog(null);
    navigate(next);
  };

  function toggleTheme() {
    const next = theme === 'dark' ? 'light' : 'dark';
    useLibrary.setState({previewTheme:undefined});
    const root = document.documentElement;
    root.dataset.themeChanging = '';
    root.dataset.theme = next;
    requestAnimationFrame(() => requestAnimationFrame(() => delete root.dataset.themeChanging));
    if(view==='space') setSpaceTheme(next);
    else if (view==='workflow') setLabTheme(next);
    else setTheme(next);
    try { localStorage.setItem(view==='space'?'synapse.space.theme':view==='workflow'?'synapse.lab.theme':'synapse.theme', next); } catch { /* Keep the current page usable in private mode. */ }
  }

  useEffect(() => {
    const openCommand = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k') return;
      if (document.querySelector('[role="dialog"]') && dialog !== 'command') return;
      event.preventDefault();
      setQuery('');
      setDialog(dialog === 'command' ? null : 'command');
    };
    window.addEventListener('keydown', openCommand);
    return () => window.removeEventListener('keydown', openCommand);
  }, [dialog]);

  return <header className="studio-topbar">
    <Dialog.Root open={dialog === 'navigation'} onOpenChange={open => setDialog(open ? 'navigation' : null)}>
      <Dialog.Trigger className="icon-button mobile-nav-trigger" aria-label="打开导航"><Menu size={20}/></Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="ui-modal-overlay"/>
        <Dialog.Content className="studio-drawer" aria-describedby={undefined} onKeyDownCapture={event=>{
          if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
            event.preventDefault();
            event.stopPropagation();
            setDialog(null);
          }
        }}>
          <div className="drawer-heading">
            <Dialog.Title>工作台</Dialog.Title>
            <Dialog.Close className="icon-button" aria-label="关闭导航"><X size={19}/></Dialog.Close>
          </div>
          <Navigation view={view} navigate={changeView}/>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
    <button type="button" className="studio-brand" onClick={() => navigate('editor')} aria-label="Synapse Studio 首页">
      <svg className="studio-symbol" width="36" height="36" viewBox="0 0 40 40" fill="none" aria-hidden="true">
        <defs><linearGradient id="studio-spectrum" x1=".05" y1=".8" x2=".95" y2=".12">
          <stop stopColor="#956aff"/><stop offset=".52" stopColor="#8b9cff"/><stop offset="1" stopColor="#73fdf4"/>
        </linearGradient></defs>
        <path d="M4 25 Q-1 16 10 10L20 4 Q29 1 34 9 Q37 15 30 19L11 28Q5 31 4 25 Z M36 15Q41 24 30 30L20 36Q11 39 6 31Q3 25 10 21L29 12Q35 9 36 15Z" stroke="url(#studio-spectrum)" strokeWidth="3.4"/>
        <circle cx="20" cy="20" r="3.2" fill="currentColor"/><circle cx="32" cy="10" r="3.2" fill="#6cf5e7"/>
      </svg>
      <span>synapse<span className="brand-period">.</span></span>
    </button>
    <Navigation view={view} navigate={changeView}/>
    <div className="topbar-right">
      <AssistantTrigger/>
      <HistoryButton navigate={changeView}/>
      <button className="command-trigger" aria-label="快速导航" aria-keyshortcuts="Meta+K Control+K"
        onClick={() => { setQuery(''); setDialog('command'); }}>
        <Search size={16}/><span>快速导航</span><kbd>⌘ K</kbd>
      </button>
      <Tip label={themeLabel}>
        <button className="icon-button theme-toggle" aria-label={themeLabel} onClick={toggleTheme}>
          {theme === 'dark' ? <Sun size={18}/> : <Moon size={18}/>}
        </button>
      </Tip>
      <Tip label="使用指南">
        <button className="icon-button" aria-label="打开使用指南" onClick={() => setDialog('help')}><CircleHelp size={18}/></button>
      </Tip>
    </div>
    <Modal open={dialog === 'help'} onClose={() => setDialog(null)} title="工作台指南">
      <div className="guide-grid">{sections.map(({ id, icon: Icon, label, description }) =>
        <button key={id} onClick={() => changeView(id)}>
          <span className="guide-icon"><Icon size={19}/></span>
          <div><h3>{label}</h3><p>{description}</p></div><ChevronRight size={16}/>
        </button>
      )}</div>
      <p className="guide-footnote">拖动模型旋转，点选两个原子测距。轮廓只示意几何外形。实验台的「镜头导览」仅切换观察视角。草稿保存在当前浏览器，可从物料核对页导出。</p>
    </Modal>
    <Modal open={dialog === 'command'} onClose={() => setDialog(null)} title="快速导航" className="command-modal" initialFocus={searchInput}>
      <div className="command-search">
        <Search size={19}/>
        <input ref={searchInput} aria-label="搜索工作区" placeholder="搜索页面或操作" value={query}
          onChange={event => setQuery(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {if(commands[0])changeView(commands[0].id);else if(discovery)discover()}
          }}/>
        <kbd>Esc</kbd>
      </div>
      <div className="command-results">
        {commands.map(({ id, icon: Icon, label, description }) =>
          <button key={id} onClick={() => changeView(id)}>
            <Icon size={19}/><div><strong>{label}</strong><span>{description}</span></div><ChevronRight size={17}/>
          </button>
        )}
        {discovery&&<button onClick={discover}><Orbit size={19}/><div><strong>自主发现</strong><span>导入资料，挖掘研究方向与候选分子</span></div><ChevronRight size={17}/></button>}
        {!discovery&&!commands.length && <p role="status">没有匹配的工作区</p>}
      </div>
    </Modal>
  </header>;
}
