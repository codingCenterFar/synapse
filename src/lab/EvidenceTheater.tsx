import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Box, Check, Layers, LoaderCircle, Minus, Move3d, Plus, RotateCcw, X } from 'lucide-react';
import type { createEvidenceScene, Part } from './evidence-scene';
import './evidence-theater.css';

type Props = {
  progress: number;
  playing: boolean;
  stepIndex: number;
  onSeek: (t: number) => void;
  onPlayingChange: (playing: boolean) => void;
};

const phases = ['装置就绪', '液相示意', '混合示意', '观察记录'];
const components: Record<Part, [string, string]> = {
  vessel: ['玻璃视窗', '液面、颜色与示踪点仅供演示。'],
  drive: ['搅拌组件', '轴与桨叶的转动由播放进度驱动。'],
  coil: ['盘管组件', '螺旋结构与光带用于空间观察。'],
  sensor: ['观察面板', '灯带显示动画进度，无实测读数。'],
  base: ['支撑底座', '分解视图可查看各组件之间的关系。'],
};

export default function EvidenceTheater({ progress, playing, stepIndex, onSeek, onPlayingChange }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const viewer = useRef<ReturnType<typeof createEvidenceScene>>();
  const [retry, setRetry] = useState(0);
  const [state, setState] = useState<'pending' | 'ready' | 'fallback'>('pending');
  const [part, select] = useState<Part>();
  const [split, setSplit] = useState(false);
  const t = Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : 0;
  const phase = Math.min(3, Math.floor(t * 4));
  const current = useRef({ progress: t, playing, stepIndex, split });
  useLayoutEffect(() => {
    current.current = { progress: t, playing, stepIndex, split };
    viewer.current?.update(current.current);
  }, [t, playing, stepIndex, split]);
  useEffect(() => {
    const target = canvas.current;
    if (!target) return;
    let alive = true;
    const release = () => {
      viewer.current?.dispose();
      viewer.current = undefined;
    };
    const fail = () => {
      if (!alive) return;
      release();
      select(undefined);
      setState('fallback');
    };
    import('./evidence-scene').then(({ createEvidenceScene }) => {
      if (!alive) return;
      viewer.current = createEvidenceScene(target, select, fail);
      viewer.current.update(current.current);
      setState('ready');
    }).catch(fail);
    return () => {
      alive = false;
      release();
    };
  }, [retry]);

  function reset() {
    setSplit(false);
    viewer.current?.reset();
  }

  function shortcut(e: KeyboardEvent<HTMLCanvasElement>) {
    if (e.altKey || e.ctrlKey || e.metaKey || e.nativeEvent.isComposing) return;
    const scene = viewer.current;
    if (!scene) return;
    switch (e.key) {
      case 'ArrowLeft': scene.orbit(-0.18, 0); break;
      case 'ArrowRight': scene.orbit(0.18, 0); break;
      case 'ArrowUp': scene.orbit(0, 0.12); break;
      case 'ArrowDown': scene.orbit(0, -0.12); break;
      case '+': case '=': scene.zoom(1.16); break;
      case '-': scene.zoom(1 / 1.16); break;
      case 'Home': reset(); break;
      case 'Enter': scene.cycle(); break;
      case '[': onSeek(Math.max(0, t - 0.05)); break;
      case ']': onSeek(Math.min(1, t + 0.05)); break;
      case ' ': if (!e.repeat) onPlayingChange(!playing); break;
      default: return;
    }
    e.preventDefault();
    e.stopPropagation();
  }

  return <section className="evidence-theater" role="region" aria-label="三维过程示意" data-renderer={state}>
    <canvas key={retry} ref={canvas} hidden={state === 'fallback'} tabIndex={state === 'ready' ? 0 : -1}
      role="img" aria-label="通用玻璃反应器，拖动旋转，滚轮或双指缩放，点击组件查看说明。方向键旋转，加减键缩放，回车切换组件，空格播放或暂停，左右方括号调整进度。"
      onKeyDown={shortcut}/>
    {state === 'pending' && <div role="status" className="evt-loading"><LoaderCircle size={22}/>正在准备三维视图</div>}
    {state === 'ready' && <>
      <div className="evt-phase" data-playing={playing}><i/>{phases[phase]}</div>
      <div className="evt-actions" role="group" aria-label="三维视角">
        <button type="button" title="放大视图" aria-label="放大视图" onClick={()=>viewer.current?.zoom(1.18)}><Plus/></button>
        <button type="button" title="缩小视图" aria-label="缩小视图" onClick={()=>viewer.current?.zoom(1 / 1.18)}><Minus/></button>
        <button type="button" title="分解视图" aria-label="分解视图" aria-pressed={split} onClick={()=>setSplit(x=>!x)}><Layers/></button>
        <button type="button" title="重置视角" aria-label="重置视角" onClick={reset}><RotateCcw/></button>
      </div>
      <div className="evt-status" aria-live="polite">
        {part ? <div className="evt-info" key={part}><Box/><div><strong>{components[part][0]}</strong>
          <span>{components[part][1]}</span></div>
          <button type="button" aria-label="关闭组件说明" onClick={()=>viewer.current?.select(undefined)}><X/></button>
        </div> : <span className="evt-tip"><Move3d/>拖动旋转 · 点选组件</span>}
      </div>
    </>}
    {state === 'fallback' && <div className="evt-fallback">
      <strong>过程示意 · {phases[phase]}</strong>
      <ol>{phases.map((name, index) => <li key={name} aria-current={index === phase ? 'step' : undefined}>
        <span>{phase>index ? <Check size={13}/> : index+1}</span>{name}</li>)}</ol>
      <small>三维显示暂不可用，仍可使用下方时间线。</small>
      <button type="button" onClick={()=>{ setState('pending'); setRetry(x=>x+1); }}><RotateCcw/>重试三维视图</button>
    </div>}
  </section>;
}
