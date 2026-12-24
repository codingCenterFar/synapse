import { useState } from 'react';
import { FlaskConical, FolderOpen } from 'lucide-react';
import type { ExperimentRecord } from '../workflow/experiment';
import { affectedRouteMappings, routeLinksMatch } from '../workflow/route-link';
import { useWorkflow } from '../workflow/store';
import type { WorkflowDocument, WorkflowRouteLink } from '../workflow/types';
import { Modal } from './ui/Modal';
import { LibraryButton } from '../enterprise/Library';
import './route-handoff.css';

const formatDate = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Shanghai',
});
const strategyLabels = { balanced: '综合平衡', shortest: '优先最短路线', available: '优先原料可得性' };

export function RouteProvenance({ route }: { route: WorkflowRouteLink }) {
  const provenance = route.provenance;
  return <details className="route-provenance">
    <summary>关联路线与推理记录</summary>
    <dl>
      <dt>目标</dt><dd>{route.target.name} <code>{route.target.smiles}</code></dd>
      <dt>采用路线</dt><dd>{route.routeName}</dd>
      <dt>候选 ID</dt><dd>{route.routeId}</dd>
      {provenance ? <>
        <dt>推理批次</dt><dd>{provenance.batchId}</dd>
        <dt>结果 ID</dt><dd>{provenance.resultId}</dd>
        <dt>来源</dt><dd>{provenance.source === 'demo' ? '内置演示' : provenance.routeProvider==='intranet'?'内网路线服务':provenance.routeProvider==='local'?'内置推理模型':'模型接口'}</dd>
        <dt>结果时间</dt><dd>{formatDate.format(new Date(provenance.createdAt))}</dd>
        <dt>采用时间</dt><dd>{formatDate.format(new Date(provenance.adoptedAt))}</dd>
        <dt>推理设置</dt><dd>{strategyLabels[provenance.options.strategy]} · 最多 {provenance.options.maxRoutes} 条候选、{provenance.options.maxSteps} 步</dd>
      </> : <><dt>来源</dt><dd>旧版流程，未记录推理批次</dd></>}
      {route.scenarioBranch && <>
        <dt>推演分支</dt><dd>{route.scenarioBranch.branchName}（{route.scenarioBranch.totalSteps} 步 / LLS {route.scenarioBranch.lls}）</dd>
        <dt>目标规模</dt><dd>{route.scenarioBranch.targetScale}</dd>
        {route.scenarioBranch.manualSteps.length > 0 && <>
          <dt>人工经验步</dt><dd>{route.scenarioBranch.manualSteps.map((m) => `${m.name}(${m.estimatedSteps}步)`).join('、')}</dd>
        </>}
        {route.scenarioBranch.acceptedCritiques.length > 0 && <>
          <dt>已采纳挑刺</dt><dd>{route.scenarioBranch.acceptedCritiques.length} 条工艺优化建议（已写入备注）</dd>
        </>}
      </>}
    </dl>
  </details>;
}

export default function RouteHandoff({ route, onOpen,createReview }: { route: WorkflowRouteLink;createReview?:()=>Promise<string|null>; onOpen: () => void }) {
  const drafts = useWorkflow((state) => state.drafts);
  const [creating,setCreating]=useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [relinkDocument, setRelinkDocument] = useState<WorkflowDocument | null>(null);
  const [error, setError] = useState('');
  const mappings = relinkDocument ? affectedRouteMappings(relinkDocument) : [];

  function finish(message: string | null) {
    setError(message ?? '');
    if (message) return;
    setPickerOpen(false);
    setRelinkDocument(null);
    onOpen();
  }

  function openDraft(item: ExperimentRecord) {
    finish(useWorkflow.getState().openDraft(item.document.id));
  }

  return <div className="route-handoff">
    <div className="route-handoff-actions">
      <LibraryButton view="routes" route={route} onCreated={onOpen}/>
      <button type="button" className="route-secondary-button" onClick={() => { setError(''); setPickerOpen(true); }}><FolderOpen size={17} />打开已有实验</button>
      <button type="button" className="route-adopt-button" disabled={creating} onClick={async()=>{
        if(!createReview)return finish(useWorkflow.getState().createDraft(route));
        setCreating(true);
        try {setError((await createReview())??'');} finally {setCreating(false);}
      }}><FlaskConical size={17} />{createReview?'为该路线新建评审':'为该路线新建实验'}</button>
    </div>
    {error && !pickerOpen && <p role="alert">{error}</p>}
    <Modal open={pickerOpen} onClose={() => { setPickerOpen(false); setRelinkDocument(null); setError(''); }} title={relinkDocument ? '确认重新关联路线' : '打开已有实验'} className="route-handoff-dialog">
      {relinkDocument ? <>
        <p>将「{relinkDocument.name || '未命名实验'}」关联到「{route.target.name} · {route.routeName}」。</p>
        {mappings.length ? <>
          <p>以下 {mappings.length} 个反应映射将被清除，请在实验参数里重新关联。</p>
          <ul aria-label="受影响的反应映射">{mappings.map((mapping) => <li key={mapping.nodeId}>{mapping.nodeName} · {mapping.reactionName}</li>)}</ul>
        </> : <p>此实验没有受影响的反应映射。</p>}
        <div className="route-handoff-actions">
          <button type="button" className="button secondary" onClick={() => { setRelinkDocument(null); setError(''); }}>取消</button>
          <button type="button" className="button primary" onClick={() => finish(useWorkflow.getState().relinkDraft(relinkDocument.id, route, relinkDocument))}>确认重新关联</button>
        </div>
      </> : drafts.length ? <ul aria-label="已有实验列表" className="route-handoff-drafts">{drafts.map((item) => {
        const existingRoute = item.document.route;
        const matches = routeLinksMatch(existingRoute, route);
        return <li key={item.document.id}>
          <div><strong>{item.document.name || '未命名实验'}</strong><span>{existingRoute ? `${existingRoute.target.name} · ${existingRoute.routeName}` : '尚未关联路线'}{matches ? ' · 本次采用' : ''}</span></div>
          <div className="route-handoff-actions">
            <button type="button" className="button secondary" onClick={() => openDraft(item)}>打开实验</button>
            {!matches && <button type="button" className="button secondary" onClick={() => { setRelinkDocument(item.document); setError(''); }}>关联本路线</button>}
          </div>
        </li>;
      })}</ul> : <p>此浏览器尚无已保存的实验草稿。</p>}
      {error && <p role="alert">{error}</p>}
    </Modal>
  </div>;
}
