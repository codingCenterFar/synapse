import { Check, Link2, Scan } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { WorkflowNode } from '../workflow/types';

export function Trace({
  nodes,
  stations,
  selected,
  onSelect,
  query,
  onReset,
}: {
  nodes: WorkflowNode[];
  stations: WorkflowNode[];
  selected: string | null;
  onSelect: (node: WorkflowNode) => void;
  query: string;
  onReset: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const names = new Map(
    nodes.filter((n) => n.data.kind === 'platform').map((n) => [n.id, n.data.operationName]),
  );
  const rows = stations
    .map((node, i) => ({ node, i, platform: names.get(node.parentId ?? '') ?? '待配置平台' }))
    .filter(({ node, i, platform }) =>
      [platform, node.data.operationName, node.data.operationCode, String(i + 1).padStart(2, '0')]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
    );
  useEffect(() => {
    const picked = box.current?.querySelector<HTMLElement>('button[aria-pressed=true]');
    const outer = box.current?.closest('.wf-library-scroll');
    if (!picked || !outer) return;
    const a = picked.getBoundingClientRect(),
      b = outer.getBoundingClientRect();
    if (a.top < b.top || a.bottom > b.bottom) outer.scrollTop += a.top - b.top - (b.height - a.height) / 2;
  }, [selected]);
  return (
    <div className="ac-trace" ref={box}>
      <button type="button" className="ac-reset" onClick={onReset}>
        <Scan size={15} />
        查看全图
      </button>
      {rows.map(({ node, i, platform }, k) => (
        <div key={node.id}>
          {(!k || rows[k - 1].node.parentId !== node.parentId) && <h4>{platform}</h4>}
          <button type="button" title={platform+" · "+node.data.operationName} onClick={() => onSelect(node)} aria-pressed={node.id === selected}>
            <code>{String(i + 1).padStart(2, '0')}</code>
            <span>{node.data.operationName}</span>
            {node.data.reactionId ? (
              <Link2 size={14} aria-label="已关联" />
            ) : node.id === selected ? (
              <Check size={14} />
            ) : null}
          </button>
        </div>
      ))}
      {!rows.length && <p>当前流程没有匹配的操作</p>}
    </div>
  );
}
