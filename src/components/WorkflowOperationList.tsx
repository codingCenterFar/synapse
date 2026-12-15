import { ChevronRight } from 'lucide-react';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { WorkflowNode } from '../workflow/types';
import './workflow-operation-list.css';

interface WorkflowOperationListProps {
  nodes: WorkflowNode[];
  selectedNodeId: string | null;
  onSelect: (id: string) => void;
}

export const WorkflowOperationList = memo(function WorkflowOperationList({ nodes, selectedNodeId, onSelect }: WorkflowOperationListProps) {
  const list = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState(false);
  const hasOperations = nodes.some(({ data }) => data.kind === 'operation');
  useEffect(() => {
    if (!list.current) return;
    const observer = new ResizeObserver(([entry]) => setVisible(entry.contentRect.width > 0));
    observer.observe(list.current);
    return () => observer.disconnect();
  }, []);
  const operations = useMemo(() => {
    if (!visible) return [];
    const relevant = nodes.filter(({ data }) => data.kind === 'operation');
    const nameCounts = new Map<string, number>();
    for (const { data } of relevant) nameCounts.set(data.operationName, (nameCounts.get(data.operationName) ?? 0) + 1);
    return relevant.map(({ id, data }, index) => ({ id, label: nameCounts.get(data.operationName)! > 1 ? `${data.operationName} · ${index + 1}` : data.operationName }));
  }, [nodes, visible]);

  return <section ref={list} className="wf-operation-list" data-empty={!hasOperations} aria-labelledby={visible ? 'workflow-operation-list-title' : undefined}>
    {visible && <><h2 id="workflow-operation-list-title">操作列表</h2>
      <ul>{operations.map(({ id, label }) => <li key={id}>
        <button type="button" aria-pressed={id === selectedNodeId} onClick={() => onSelect(id)}>
          <span>{label}</span><ChevronRight size={16} aria-hidden="true"/>
        </button>
      </li>)}</ul></>}
  </section>;
});
