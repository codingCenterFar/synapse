import * as Dialog from '@radix-ui/react-dialog';
import { useState } from 'react';
import { openLens } from '../research-lens/launch';
import { ChevronRight, Clock3, Search, X, GitFork, History } from 'lucide-react';
import { productSmiles } from '../lib/chemistry';
import { predictionSource } from '../assistant/providers';
import type { InferenceBatch } from '../store/inference-history';
import './inference-history.css';

interface InferenceHistoryProps {
  history: InferenceBatch[];
  activeBatchId: string | null;
  message: string | null;
  onOpen: (id: string) => void;
}

const statusLabel: Record<InferenceBatch['status'], string> = {
  running: '推理中',
  succeeded: '已完成',
  cancelled: '已取消',
  failed: '推理失败',
  interrupted: '已中断',
  unavailable: '候选未保存',
};
const strategyLabel = { balanced: '综合平衡', shortest: '优先最短路线', available: '优先原料可得性' };
const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
});

export function InferenceHistory(props: InferenceHistoryProps) {
  return <Dialog.Root>
    <Dialog.Trigger type="button" className="button secondary inference-history-open" aria-label="推理历史">
      <Clock3 size={17} /><span>推理历史</span>{props.history.length > 0 && <span>{props.history.length}</span>}
    </Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="ui-modal-overlay" />
      <Dialog.Content className="ui-modal inference-history-dialog">
        <div className="ui-modal-heading">
          <Dialog.Title>推理历史</Dialog.Title>
          <Dialog.Close type="button" className="icon-button" aria-label="关闭推理历史"><X size={20} /></Dialog.Close>
        </div>
        <Dialog.Description className="ui-modal-description">按时间查看推理目标、候选和采用记录。</Dialog.Description>
        <Dialog.Close asChild>
          <button type="button" className="button secondary history-lens" onClick={()=>openLens({timeline:true,batchId:props.activeBatchId??undefined})}>
            <History size={16}/>科研时间轴 <ChevronRight size={14}/>
          </button>
        </Dialog.Close>
        <HistoryRecords {...props}/>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

// Mount the list only while the dialog is open, including its search and date formatting.
function HistoryRecords({ history, activeBatchId, message, onOpen }: InferenceHistoryProps) {
  const [query, setQuery] = useState('');
  const term = query.trim().toLowerCase();
  const records = term ? history.filter(batch => {
    const adopted = batch.result?.routes.find(route => route.id === batch.adoptedRouteId);
    return [batch.input.name, productSmiles(batch.input), batch.id, adopted?.name, statusLabel[batch.status]]
      .some(value => value?.toLowerCase().includes(term));
  }) : history;
  return <>
        {message && <p className="inference-history-message" role="status">{message}</p>}
        {history.length > 0 && <label className="history-search">
          <Search size={16} aria-hidden="true"/>
          <input type="search" aria-label="搜索推理历史" placeholder="搜索目标、批次或已采用路线"
            value={query} onChange={event => setQuery(event.target.value)}/>
        </label>}
        {!records.length ? <p className="inference-history-empty" role="status">{term ? '没有匹配的推理记录。' : '暂无推理记录。'}</p> :
          <ul className="inference-history-list" aria-label="推理批次">{records.map((batch) => {
            const target = batch.input.name || productSmiles(batch.input) || '未填写目标';
            const adopted = batch.result?.routes.find((route) => route.id === batch.adoptedRouteId);
            return <li key={batch.id}>
              <div className="inference-history-record" data-current={batch.id === activeBatchId}>
                <div className="inference-history-record-text">
                  <strong>{target}</strong>
                  {batch.branch && <span className="history-branch"><GitFork size={13}/>研究分支 · {batch.branch.name}</span>}
                  <span>{dateFormat.format(new Date(batch.startedAt))} · 批次 {batch.id.slice(0, 8)}</span>
                  <span>{batch.source === 'demo' ? '演示' : predictionSource(batch.result?.routeProvider)} · {statusLabel[batch.status]}{batch.result && ` · ${batch.result.routes.length} 条候选`}</span>
                  <span>{strategyLabel[batch.options.strategy]} · 最多 {batch.options.maxRoutes} 条候选 / {batch.options.maxSteps} 步</span>
                  {batch.result && <span>{adopted ? `已采用：${adopted.name}` : '未采用路线'}</span>}
                  {batch.error && <span>{batch.error}</span>}
                </div>
                {batch.result && <Dialog.Close asChild>
                  <button type="button" className="button secondary inference-history-record-button"
                    aria-label={`打开推理结果：${target}`} aria-current={batch.id === activeBatchId ? 'true' : undefined}
                    onClick={() => onOpen(batch.id)}>
                    {batch.id === activeBatchId ? '当前结果' : '打开结果'}<ChevronRight size={15} />
                  </button>
                </Dialog.Close>}
              </div>
            </li>;
          })}</ul>}
  </>;
}
