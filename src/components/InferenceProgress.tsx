import { lazy, Suspense, useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { productSmiles } from '../lib/chemistry';
import { useWorkspace } from '../store/useWorkspace';
import { intranetRouteEnabled } from '../services/network';
import { bundledLocation } from '../assistant/providers';
import { MoleculeView } from './MoleculeView';
const Thumbnail = lazy(()=>import('../spatial/Thumbnail'));

export function InferenceProgress({ onCancel }: { onCancel: () => void }) {
  const input = useWorkspace(state => state.input);
  const [elapsed, setElapsed] = useState(0);
  const source=useWorkspace(state=>state.inferenceSource);
  const demo=source==='demo';

  useEffect(() => {
    if (demo) return;
    const started = performance.now();
    const timer = window.setInterval(() => setElapsed(Math.floor((performance.now() - started) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, [demo]);

  return <section className="inference-stage surface" aria-label="正在推理">
    <div className="inference-lens">
      <div className="inference-target">
        <Suspense fallback={<MoleculeView smiles={productSmiles(input)} width={174} height={100}/>}>
          <Thumbnail smiles={productSmiles(input)}/>
        </Suspense>
      </div>
    </div>
    <h2 role="status">正在探索合成空间</h2>
    <p>{input.name || '当前目标'} · {demo ? '本地演示' : source==='local'?'AiZynthFinder · '+bundledLocation()+'预测':intranetRouteEnabled()?'内网路线服务':'模型接口'}</p>
    <div className="inference-progress" role="progressbar" aria-label="推理进度"><span/></div>
    {!demo && <p>已等待 {elapsed} 秒 · 最长等待 {source==='local'?55:120} 秒</p>}
    <button type="button" className="button secondary" onClick={onCancel}><X size={16}/>取消并返回编辑</button>
  </section>;
}
