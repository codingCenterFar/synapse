import { ArrowDownRight, ArrowUpLeft } from 'lucide-react';
import type { SpaceContext } from './navigation';
import type { SpaceLevel } from '../assistant/bridge';

// Follow actual ids even when a neighboring item is in a different 3D group.
export function Connections({
  context: s,
  level,
  selected,
  pick,
}: {
  context: SpaceContext;
  level: SpaceLevel;
  selected: string;
  pick: (id: string) => void;
}) {
  const edges = level === 'routes' ? s.route?.route?.edges : s.doc?.edges;
  const rows =
    level === 'routes'
      ? s.route?.route?.nodes?.map((n) => ({ id: n.id, title: n.name }))
      : s.operations.map((n) => ({ id: n.id, title: n.data.operationName }));
  if (!edges?.length || !rows) return null;
  const upstream = new Set(edges.filter((e) => e.target === selected).map((e) => e.source));
  const downstream = new Set(edges.filter((e) => e.source === selected).map((e) => e.target));
  const links = rows
    .map((row, i) => ({ ...row, index: i + 1, prior: upstream.has(row.id) }))
    .filter((n) => n.prior || downstream.has(n.id));
  if (!links.length) return null;
  return (
    <nav className="rs-connections" aria-label="已关联的上下游">
      {links.map((n) => (
        <button key={n.id} onClick={() => pick(n.id)} title={(n.prior ? '上游 · ' : '下游 · ') + n.title}>
          {n.prior ? <ArrowUpLeft /> : <ArrowDownRight />}
          <small>
            {n.prior ? '上游' : '下游'} {String(n.index).padStart(2, '0')}
          </small>
          <span>{n.title}</span>
        </button>
      ))}
    </nav>
  );
}
