import { useEffect, useState } from 'react';
import { Link2 } from 'lucide-react';
import { connectionError } from '../workflow/validation';
import { REVIEW_PLATFORM_ID } from '../workflow/adapter';
import type { WorkflowDocument, WorkflowNode } from '../workflow/types';

export function LabLinks({
  doc,
  current,
  select,
  connect,
}: {
  doc: WorkflowDocument;
  current: WorkflowNode;
  select: (id: string) => void;
  connect: (source: string, target: string) => void;
}) {
  const [from, setFrom] = useState<string>();
  const operations = doc.nodes.filter((n) => n.data.kind === 'operation');
  const equipment = operations.filter((n) => n.data.platformId !== REVIEW_PLATFORM_ID);
  const label = (n: WorkflowNode) =>
    String(operations.indexOf(n) + 1).padStart(2, '0') + ' ' + n.data.operationName;
  const origin = equipment.find((n) => n.id === from);
  const next = equipment.filter((n) => doc.edges.some((e) => e.source === current.id && e.target === n.id));
  useEffect(() => {
    if (!from) return;
    if (!origin) {
      setFrom(undefined);
      return;
    }
    const cancel = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setFrom(undefined);
    };
    window.addEventListener('keydown', cancel);
    return () => window.removeEventListener('keydown', cancel);
  }, [from, origin]);
  if (equipment.length < 2) return null;
  if (origin) {
    const error = origin === current ? '点选下一个设备' : connectionError(doc, origin.id, current.id);
    return (
      <div className="lab-links is-linking">
        <span aria-live="polite">
          {label(origin)} → {error ?? label(current)}
        </span>
        <button type="button" onClick={() => setFrom(undefined)}>
          取消
        </button>
        <button
          type="button"
          className="link-action"
          disabled={!!error}
          onClick={() => {
            connect(origin.id, current.id);
            setFrom(undefined);
          }}
        >
          确认连线
        </button>
      </div>
    );
  }
  return (
    <div className="lab-links">
      {next.slice(0, 2).map((n) => (
        <button type="button" key={n.id} title={'定位下游操作 ' + label(n)} onClick={() => select(n.id)}>
          → {label(n)}
        </button>
      ))}
      <button type="button" className="link-action" onClick={() => setFrom(current.id)}>
        <Link2 size={13} />
        从此连接
      </button>
    </div>
  );
}
