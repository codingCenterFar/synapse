import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  Bookmark,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Clock3,
  FlaskConical,
  GitFork,
  History,
  Orbit,
  Pause,
  Play,
  Search,
  X,
} from 'lucide-react';
import type { TimelineNode } from './history';
import { parameterInputs } from '../assistant/form-parameters';
import { readEvidence } from '../evidence/record';

const kinds = {
  inference: '推理',
  adoption: '采用',
  draft: '实验',
  evidence: '依据',
  snapshot: '快照',
  branch: '分支',
};
const icons = {
  inference: Orbit,
  adoption: CircleCheck,
  draft: FlaskConical,
  evidence: BookOpen,
  snapshot: Bookmark,
  branch: GitFork,
};
const formatter = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});
export const stamp = (node: TimelineNode) =>
  Number.isFinite(Date.parse(node.at)) ? formatter.format(new Date(node.at)) : '时间未知';
export const typeOf = (node: TimelineNode) =>
  node.kind === 'draft' && node.archived ? '编辑版本' : kinds[node.kind];

export function trail(rows: TimelineNode[], node?: TimelineNode) {
  const seen = new Set<string>();
  const byId = new Map(rows.map((n) => [n.id, n]));
  while (node && !seen.has(node.id)) {
    seen.add(node.id);
    node = node.parentId ? byId.get(node.parentId) : undefined;
  }
  return seen;
}

type Props = {
  rows: TimelineNode[];
  cursor?: TimelineNode;
  onVisit: (node: TimelineNode) => void;
  expanded: boolean;
  toggle: () => void;
  paused?: boolean;
  canClose?: boolean;
};
export function Timeline({ rows, cursor, onVisit, expanded, toggle, paused, canClose }: Props) {
  const [running, setRunning] = useState(false);
  const rail = useRef<HTMLDivElement>(null);
  const active = rows.findIndex((n) => n.id === cursor?.id);
  const path = useMemo(() => trail(rows, cursor), [rows, cursor]);
  const order = useMemo(() => [...rows].reverse(), [rows]);
  const current = rows.length - 1 - active;
  const visit = useRef(onVisit);
  visit.current = onVisit;
  const choose = (row?: TimelineNode) => {
    setRunning(false);
    if (row) onVisit(row);
  };
  useEffect(() => {
    if (!running) return;
    if (paused) {
      setRunning(false);
      return;
    }
    if (active <= 0) {
      setRunning(false);
      return;
    }
    const timer = window.setTimeout(() => visit.current(rows[active - 1]), 2350);
    return () => clearTimeout(timer);
  }, [running, rows, active, paused]);
  useEffect(() => {
    const pause = () => {
      if (document.hidden) setRunning(false);
    };
    document.addEventListener('visibilitychange', pause);
    return () => document.removeEventListener('visibilitychange', pause);
  }, []);
  useLayoutEffect(() => {
    const track = rail.current;
    const pin = track?.querySelector<HTMLButtonElement>('[aria-current="step"]');
    if (!track || !pin) return;
    const reveal = (instant: boolean) => {
      const x = pin.getBoundingClientRect().left - track.getBoundingClientRect().left;
      if (x < 0 || x + pin.clientWidth > track.clientWidth)
        track.scrollBy({
          left: x - (track.clientWidth - pin.clientWidth) / 2,
          behavior: instant || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
        });
    };
    reveal(false);
    let width = track.clientWidth;
    const observer = new ResizeObserver(() => {
      if (track.clientWidth === width) return;
      width = track.clientWidth;
      reveal(true);
    });
    observer.observe(track);
    return () => observer.disconnect();
  }, [cursor?.id, rows.length, expanded]);
  return (
    <section className="rl-timeline" aria-label="科研时间轴">
      <div className="rl-time-tools">
        <button
          className="rl-open-history"
          type="button"
          disabled={!canClose && expanded}
          aria-expanded={expanded}
          onClick={toggle}
        >
          <History size={16} />
          科研时间轴 <b>{rows.length}</b>
        </button>
        <div>
          <button
            title="上一节点"
            aria-label="上一时间节点"
            disabled={active < 0 || active >= rows.length - 1}
            onClick={() => choose(rows[active + 1])}
          >
            <ChevronLeft />
          </button>
          <button
            aria-label={running ? '暂停时间轴' : '播放时间轴'}
            title={running ? '暂停时间轴' : '播放时间轴'}
            aria-pressed={running}
            disabled={rows.length < 2}
            onClick={() => {
              if (!running && active <= 0) onVisit(order[0]);
              setRunning(!running);
            }}
          >
            {running ? <Pause /> : <Play />}
          </button>
          <button
            title="下一节点"
            aria-label="下一时间节点"
            disabled={active <= 0}
            onClick={() => choose(rows[active - 1])}
          >
            <ChevronRight />
          </button>
        </div>
      </div>
      {rows.length ? (
        <div className="rl-time-field">
          <div ref={rail} className="rl-rail">
            {order.map((node, i) => {
              const Icon = icons[node.kind];
              return (
                <button
                  type="button"
                  key={node.id}
                  className="rl-event"
                  data-kind={node.kind}
                  data-lineage={path.has(node.id)}
                  title={stamp(node) + ' · ' + node.title + ' · ' + node.summary}
                  aria-label={'回看' + typeOf(node) + ' ' + node.title}
                  aria-current={node.id === cursor?.id ? 'step' : undefined}
                  onClick={() => choose(node)}
                >
                  <span className="rl-stamp">
                    <Icon />
                    {typeOf(node)} <time dateTime={node.at}>{stamp(node).slice(-8)}</time>
                  </span>
                  <span className="rl-track">
                    <i />
                    {node.kind === 'branch' && <GitFork />}
                  </span>
                  <strong>{node.title}</strong>
                </button>
              );
            })}
          </div>
          <input
            type="range"
            aria-label="按时间回看研究节点"
            min={0}
            max={Math.max(1, order.length - 1)}
            disabled={order.length < 2}
            value={Math.min(Math.max(0, current), order.length - 1)}
            aria-valuetext={cursor ? typeOf(cursor) + ' ' + cursor.title : ''}
            onChange={(e) => choose(order[Number(e.target.value)])}
          />
        </div>
      ) : (
        <div className="rl-no-history">
          还没有已保存的研究记录。完成一次推理或保存实验后，就能从这里回看。
        </div>
      )}
    </section>
  );
}

export function ArchivePanel({
  rows,
  cursor,
  onVisit,
  toggle,
  onFork,
  onOpenDraft,
  onOpenRoute,
  canClose,
}: Props & {
  onFork: () => void;
  onOpenDraft: (id: string) => void;
  onOpenRoute: () => void;
}) {
  const [query, search] = useState('');
  const [only, setOnly] = useState(false);
  const parent = rows.find((n) => n.id === cursor?.parentId);
  const lineage = useMemo(() => trail(rows, cursor), [rows, cursor]);
  const record = cursor?.draft;
  const doc = record?.document;
  const ops = doc?.nodes.filter((n) => n.data.kind === 'operation') ?? [];
  const evidence = doc && readEvidence(doc);
  const branch = cursor?.branchId ? rows.find((n) => n.id === cursor.branchId) : undefined;
  const entries = rows.filter((row) => {
    const text = [typeOf(row), row.title, row.summary, row.branchName, row.batch?.input.name, row.batch?.id]
      .join(' ')
      .toLowerCase();
    return (
      (!only || lineage.has(row.id) || row.parentId === cursor?.id) &&
      text.includes(query.trim().toLowerCase())
    );
  });
  return (
    <aside className="rl-archive" aria-label="历史节点详情">
      <header>
        <History />
        <h3>科研时间轴</h3>
        {canClose && (
          <button type="button" aria-label="收起历史详情" title="收起历史详情" onClick={toggle}>
            <X />
          </button>
        )}
      </header>
      <div className="rl-archive-body">
        {cursor && (
          <section className="rl-current" key={cursor.id}>
            <div>
              <span>
                <Clock3 />
                {typeOf(cursor)}
              </span>
              <time dateTime={cursor.at}>{stamp(cursor)}</time>
            </div>
            <h3>{cursor.title}</h3>
            <p>{cursor.summary}</p>
            {cursor.route && <p>记录路线 · {cursor.route.name}</p>}
            {cursor.batch && (
              <p>
                批次 {cursor.batch.id.slice(0, 8)} ·{' '}
                {cursor.batch.source === 'demo' ? '内置演示' : '模型推理'}
              </p>
            )}
            {branch && branch !== cursor && (
              <button type="button" onClick={() => onVisit(branch)}>
                <GitFork />
                分支 · {branch.title}
              </button>
            )}
            {parent && (
              <button type="button" onClick={() => onVisit(parent)} title={parent.title}>
                <ArrowLeft />
                来源 · {parent.title}
              </button>
            )}
            {!parent && cursor.parentId && <p>源节点不在当前记录中</p>}
            {doc && (
              <details>
                <summary>查看此时的实验内容</summary>
                <dl>
                  {Object.entries({
                    实验名称: doc.name,
                    所属项目: record?.metadata.project,
                    负责人: record?.metadata.owner,
                    实验目的: record?.metadata.purpose,
                    备注: record?.metadata.notes,
                  })
                    .filter(([, v]) => v)
                    .map(([label, value]) => (
                      <div key={label}>
                        <dt>{label}</dt>
                        <dd>{value}</dd>
                      </div>
                    ))}
                </dl>
                {ops.map((n, i) => (
                  <details key={n.id}>
                    <summary>
                      {i + 1} · {n.data.operationName}
                    </summary>
                    <dl>
                      {parameterInputs(n)
                        .filter((f) => f.value)
                        .map((f) => (
                          <div key={f.id}>
                            <dt>{f.label}</dt>
                            <dd>
                              {f.value} {f.unit}
                            </dd>
                          </div>
                        ))}
                    </dl>
                    {n.data.note && <p>{n.data.note}</p>}
                  </details>
                ))}
                {record &&
                  Object.entries(record.stocks)
                    .filter(([, s]) => s.available.trim())
                    .map(([id, s]) => (
                      <p key={id}>
                        {id.replace(/^material:/, '')} · {s.available} {s.unit}
                      </p>
                    ))}
                {evidence && <p>含 {evidence.steps.length} 步依据快照</p>}
              </details>
            )}
            {cursor.reason && <p role="status">{cursor.reason}</p>}
            <div className="rl-node-actions">
              {cursor.canFork && (
                <button type="button" className="rl-fork" onClick={onFork}>
                  <GitFork />
                  从此处分支
                </button>
              )}
              {doc && (!cursor.archived || cursor.kind === 'branch') ? (
                <button type="button" onClick={() => onOpenDraft(doc.id)}>
                  {cursor.kind === 'branch' ? '打开分支实验' : '打开实验'}
                  <ArrowUpRight />
                </button>
              ) : (
                cursor.batch?.result && (
                  <button type="button" onClick={onOpenRoute}>
                    查看路线
                    <ArrowUpRight />
                  </button>
                )
              )}
            </div>
          </section>
        )}
        <p className="rl-note">自动编辑版本仅在此标签页内保留，重要节点请保存命名版本。</p>
        {!rows.length && <p>还没有推理或实验记录。可以先从一批示例了解对比过程。</p>}
        {!!rows.length && (
          <>
            <div className="rl-find">
              <label>
                <Search size={15} />
                <input
                  type="search"
                  aria-label="搜索研究记录"
                  placeholder="搜索记录、分支或批次"
                  value={query}
                  onChange={(e) => search(e.target.value)}
                />
              </label>
              <button
                type="button"
                aria-pressed={only}
                onClick={() => setOnly(!only)}
                title="只看来源和直接分支"
              >
                <GitFork />
                关联
              </button>
            </div>
            <div className="rl-tree">
              {entries.map((row) => {
                const Icon = icons[row.kind];
                return (
                  <button
                    key={row.id}
                    aria-current={row.id === cursor?.id ? 'true' : undefined}
                    data-kind={row.kind}
                    data-lineage={lineage.has(row.id)}
                    data-child={!!row.branchId && row.id !== row.branchId}
                    type="button"
                    onClick={() => onVisit(row)}
                  >
                    <span className="rl-tree-icon">
                      <Icon />
                    </span>
                    <span>
                      <small>
                        {typeOf(row)} · {stamp(row)}
                      </small>
                      <strong>{row.title}</strong>
                      <small>{row.summary}</small>
                    </span>
                    <ChevronRight />
                  </button>
                );
              })}
              {!entries.length && <p>没有匹配的研究记录。</p>}
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
