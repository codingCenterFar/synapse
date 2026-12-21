import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Bookmark, BookOpen, Check, FlaskConical, GitFork, Orbit, Scan, Minus, Plus } from 'lucide-react';
import type { TimelineNode } from './history';
import { stamp, typeOf, trail } from './Timeline';
import './lineage.css';

const icon = {
  inference: Orbit,
  adoption: Check,
  draft: FlaskConical,
  evidence: BookOpen,
  snapshot: Bookmark,
  branch: GitFork,
};
interface Point {
  row: TimelineNode;
  depth: number;
  lane: number;
  parent?: Point;
}
export function lineageLayout(rows: TimelineNode[], cursor: TimelineNode) {
  const path = trail(rows, cursor);
  const id = [...path].at(-1) ?? cursor.id;
  const root = rows.find((n) => n.id === id) ?? cursor;
  const children = new Map<string, TimelineNode[]>();
  for (const n of [...rows].reverse())
    if (n.parentId) {
      const a = children.get(n.parentId) ?? [];
      a.push(n);
      children.set(n.parentId, a);
    }
  // Graph edges always come from saved parent IDs. Unrelated batches do
  // not become descendants merely because they occurred later.
  const points: Point[] = [{ row: root, depth: 0, lane: 0 }];
  const used = new Set([root.id]);
  const stack = [points[0]];
  let maxDepth = 0;
  while (stack.length) {
    const p = stack.pop()!;
    const next: Point[] = [];
    for (const child of children.get(p.row.id) ?? []) {
      if (used.has(child.id)) continue;
      used.add(child.id);
      const k = { row: child, depth: p.depth + 1, lane: 0, parent: p };
      next.push(k);
      points.push(k);
      maxDepth = Math.max(k.depth, maxDepth);
    }
    stack.push(...next.reverse());
  }
  const bounds = new Map<string, [number, number]>();
  let leaf = 0;
  for (const p of [...points].reverse()) {
    const range = bounds.get(p.row.id);
    p.lane = range ? (range[0] + range[1]) / 2 : leaf++;
    if (p.parent) {
      const last = bounds.get(p.parent.row.id);
      bounds.set(p.parent.row.id, [last?.[0] ?? p.lane, p.lane]);
    }
  }
  return { points, depth: maxDepth + 1, lanes: leaf, path };
}

export function Lineage({
  rows,
  cursor,
  onVisit,
}: {
  rows: TimelineNode[];
  cursor: TimelineNode;
  onVisit: (n: TimelineNode) => void;
}) {
  const map = useMemo(() => lineageLayout(rows, cursor), [rows, cursor]);
  const scroller = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLButtonElement>(null);
  function center(auto = false) {
    const root = scroller.current;
    const active = card.current;
    if (!root || !active) return;
    const a = active.getBoundingClientRect(),
      r = root.getBoundingClientRect();
    if (auto && a.x > r.x + 10 && a.right < r.right - 10 && a.top > r.top + 10 && a.bottom < r.bottom - 10)
      return;
    root.scrollBy({
      left: a.x + a.width / 2 - r.x - r.width / 2,
      top: a.top + a.height / 2 - r.top - r.height / 2,
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
  }
  const [size, setSize] = useState({ w: 900, h: 420 });
  const [scale, zoom] = useState<number>();
  useLayoutEffect(() => {
    const host = scroller.current;
    if (!host) return;
    const measure = () => setSize({ w: host.clientWidth, h: host.clientHeight });
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(host);
    return () => resize.disconnect();
  }, []);
  const vertical = size.w < 540;
  const x = (p: Point) => (vertical ? p.lane * 195 + 11 : p.depth * 215 + 23);
  const y = (p: Point) => (vertical ? p.depth * 114 + 13 : p.lane * 119 + 28);
  const width = vertical ? map.lanes * 195 + 3 : map.depth * 215 + 6;
  const height = vertical ? map.depth * 114 + 2 : map.lanes * 119 + 24;
  const fit = Math.max(vertical ? 0.77 : 0.64, Math.min(1.1, (size.w - 5) / width, (size.h - 5) / height));
  const k = scale ?? fit;
  useLayoutEffect(() => {
    center(true);
  }, [cursor, k, vertical]);
  return (
    <div className="rl-lineage">
      <div className="rl-tree-head">
        <b>
          <GitFork />
          分支来源
        </b>
        <span>{map.points.length} 个关联节点</span>
        <div className="rl-map-tools">
          <button
            type="button"
            aria-label="缩小分支图"
            disabled={k <= 0.5}
            onClick={() => zoom(Math.max(0.5, k - 0.15))}
          >
            <Minus size={15} />
          </button>
          <button type="button" aria-label="适应分支图" onClick={() => zoom(undefined)}>
            {Math.round(k * 100)}%
          </button>
          <button
            type="button"
            aria-label="放大分支图"
            disabled={k >= 1.4}
            onClick={() => zoom(Math.min(1.4, k + 0.15))}
          >
            <Plus size={15} />
          </button>
        </div>
        <button type="button" title="定位所选版本" aria-label="定位所选版本" onClick={() => center()}>
          <Scan size={15} />
        </button>
      </div>
      <div className="rl-network" ref={scroller} aria-label="研究分支图">
        <div style={{ width: width * k, height: height * k, overflow: 'clip' }}>
          <div
            style={{ width, height, transform: 'scale(' + k + ')', transformOrigin: 'top left' }}
            className="rl-tree-field"
          >
            <svg width={width} height={height} fill="none" aria-hidden="true">
              {map.points.map((p) => {
                if (!p.parent) return null;
                if (vertical) {
                  const a = x(p.parent) + 87,
                    b = y(p.parent) + 86,
                    c = x(p) + 87,
                    d = y(p),
                    m = (b + d) / 2;
                  return (
                    <path
                      key={p.row.id}
                      d={'M' + a + ' ' + b + ' C' + a + ' ' + m + ' ' + c + ' ' + m + ' ' + c + ' ' + d}
                      data-in={map.path.has(p.row.id)}
                    />
                  );
                }
                const left = x(p.parent) + 174,
                  top = y(p.parent) + 43,
                  right = x(p),
                  bottom = y(p) + 43,
                  mid = (left + right) / 2;
                return (
                  <path
                    key={p.row.id}
                    d={
                      'M' +
                      left +
                      ' ' +
                      top +
                      ' C' +
                      mid +
                      ' ' +
                      top +
                      ' ' +
                      mid +
                      ' ' +
                      bottom +
                      ' ' +
                      right +
                      ' ' +
                      bottom
                    }
                    data-in={map.path.has(p.row.id)}
                  />
                );
              })}
            </svg>
            {map.points.map((p) => {
              const item = p.row,
                Icon = icon[item.kind],
                current = cursor.id === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  ref={current ? card : undefined}
                  className="rl-vertex"
                  aria-current={current ? 'true' : undefined}
                  aria-label={'选择' + typeOf(item) + ' ' + item.title}
                  data-kind={item.kind}
                  data-in={map.path.has(item.id)}
                  style={{ left: x(p), top: y(p) }}
                  onClick={() => onVisit(item)}
                  title={item.title + ' · ' + item.summary}
                >
                  <span>
                    <Icon size={14} />
                    {typeOf(item)}
                    <time>{stamp(item).slice(-8)}</time>
                  </span>
                  <strong>{item.title}</strong>
                  <small>{item.summary}</small>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
