import { useId, useMemo, useState } from 'react';
import { Box, ChevronRight, Layers3, SlidersHorizontal } from 'lucide-react';
import { LabView } from '../lab/LabView';
import { labProjection } from '../lab/workbench';
import { visibleFields } from '../workflow/parameter-schema';
import type { WorkflowNode, WorkflowEdge } from '../workflow/types';
import { Modal } from './ui/Modal';
import './platform-space.css';

export function Apparatus({ code, small }: { code: string; small?: boolean }) {
  const id = useId().replace(/:/g, '');
  const glass = 'url(#' + id + '-glass)',
    steel = 'url(#' + id + '-steel)';
  const cylinder = (x: number, y: number, r: number, h: number, paint: string) => (
    <g>
      <path
        d={`M${x - r} ${y}v${h}a${r} ${r * 0.39} 0 0 0 ${r * 2} 0v-${h}Z`}
        fill={paint}
        stroke="#9cb4cd"
        strokeWidth=".55"
      />
      <ellipse cx={x} cy={y} rx={r} ry={r * 0.39} fill={paint} stroke="#daf4ff" strokeWidth=".9" />
    </g>
  );
  return (
    <svg viewBox="0 0 176 175" className={small ? 'wf-miniature' : 'apparatus'} aria-hidden="true">
      <defs>
        <linearGradient id={id + '-glass'}>
          <stop stopColor="#237fa5" />
          <stop offset=".17" stopColor="#68e3ec" />
          <stop offset=".25" stopColor="#d0faff" />
          <stop offset=".39" stopColor="#85d4ea" />
          <stop offset=".87" stopColor="#2a7899" />
          <stop offset="1" stopColor="#6ec8d2" />
        </linearGradient>
        <linearGradient id={id + '-steel'}>
          <stop stopColor="#5a7399" />
          <stop offset=".21" stopColor="#b8d6ef" />
          <stop offset=".3" stopColor="#effaff" />
          <stop offset=".6" stopColor="#99b2d0" />
          <stop offset=".89" stopColor="#445c80" />
          <stop offset="1" stopColor="#7692b9" />
        </linearGradient>
      </defs>
      <g className="platform-foot" stroke="#718cb1" strokeLinejoin="round">
        <path fill="#334967" d="M9 119 88 152 167 119V132L88 166 9 132Z" />
        <path fill="#1c3153" d="M88 152 167 119V132L88 166Z" />
        <path className="platform-surface" fill="#4b6589" d="M9 119 88 86 167 119 88 152Z" />
        <path stroke="#b0cdf1" strokeWidth="1.2" fill="none" d="M10 119 88 152 166 119" />
        <path d="M20 128 36 135" stroke="#aaf4ec" strokeWidth="2" strokeLinecap="round" />
      </g>
      <g className="apparatus-lines" strokeDasharray="3 3" stroke="currentColor">
        <path d="M39 117v-30M88 138v-30M137 117v-30" />
      </g>
      <ellipse fill="#0b182a" opacity=".28" cx="90" cy="118" rx="49" ry="15" />
      <g className="apparatus-unit">
        {code === 'ACT-CPP-Parameters' ? (
          <>
            {[0, 1].map((i) => (
              <g key={i} transform={`translate(${i * 41} ${i * 12})`}>
                {cylinder(66, 97, 16, 13, steel)}
                {cylinder(66, 53, 10, 46, glass)}
                {cylinder(66, 52, 12, 6, steel)}
                {cylinder(66, 42, 5, 10, steel)}
                <path d="M74 65h-4m4 6h-6m6 6h-4m4 6h-6" stroke="#173c60" opacity=".7" />
              </g>
            ))}
          </>
        ) : code === 'ACT-SLP-Filter' ? (
          <>
            {cylinder(88, 87, 27, 29, glass)}
            {cylinder(88, 70, 39, 16, steel)}
            {cylinder(88, 60, 35, 10, glass)}
            <ellipse cx="88" cy="60" rx="28" ry="11" fill="#3d6a83" stroke="#e2f9ff" />
            <path d="M63 60h50M70 55h36M70 65h36M88 50v20m-11-18v16m22-16v16" fill="none" stroke="#9ddde4" />
          </>
        ) : (
          <g>
            <path d="M44 67 87 50 132 68 89 85Z" fill="#c0d3ed" stroke="#e8f2ff" />
            <path d="M44 67 89 85V134L44 115Z" fill="#7590b3" stroke="#abc2e0" />
            <path d="M89 85 132 68V117L89 134Z" fill="#405b80" stroke="#92abc7" />
            {code === 'ACT-SLP-Drying' && (
              <>
                {cylinder(88, 62, 16, 5, steel)}
                <path d="M50 77 82 90V119L50 106Z" fill="#132e4e" stroke="#d2e1fa" />
                <path d="M54 85 78 95M54 92 78 102M54 99 78 109" stroke="#64bfc9" strokeWidth="1.8" />
                <path d="M100 87 123 78M100 93 123 84M100 99 123 90" stroke="#254065" strokeWidth="2" />
              </>
            )}
          </g>
        )}
      </g>
    </svg>
  );
}

export default function PlatformSpace({
  nodes,
  edges,
  current,
  onSelect,
}: {
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  current: string | null;
  onSelect: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [separate, setSeparate] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);
  const groups = useMemo(() => {
    if (!open) return [];
    const stacks = nodes
      .filter((n) => n.data.kind === 'platform')
      .map((n) => ({ id: n.id, name: n.data.operationName, children: [] as WorkflowNode[] }));
    const index = new Map(stacks.map((group) => [group.id, group]));
    const loose = { id: '', name: '尚未归入平台', children: [] as WorkflowNode[] };
    for (const n of nodes) if (n.data.kind === 'operation') (index.get(n.parentId ?? '') ?? loose).children.push(n);
    return loose.children.length ? [...stacks, loose] : stacks;
  }, [nodes, open]);
  const operations = groups.flatMap((group) => group.children);
  const { stations } = useMemo(() => labProjection(nodes), [nodes]);
  const target = stations.find((n) => n.id === chosen) ?? stations[0];
  const emptyPlatform = target && nodes.some(n=>n.id===target.id && n.data.kind==='platform');
  return (
    <>
      <button
        className="lab-launch"
        type="button"
        onClick={() => {
          setChosen(current);
          setOpen(true);
        }}
      >
        <Box size={15} />
        平台空间
      </button>
      {open && (
        <Modal
          open
          onClose={() => setOpen(false)}
          title="平台空间"
          className="lab-modal"
          description="设备为三维示意，仅展示已记录的操作与关联，不控制设备。"
        >
          <div className="lab-full">
            {target ? (
              <LabView
                nodes={stations}
                edges={edges}
                choice={target.id}
                onSelect={setChosen}
                split={separate}
                toggleSplit={() => setSeparate(!separate)}
              />
            ) : (
              <div className="lab-unavailable">请选择平台并添加操作。</div>
            )}
            <div className="lab-side">
              <div className="lab-side-title">
                <Layers3 size={16} />
                操作与归属 <small>{operations.length} 项</small>
              </div>
              <div className="lab-space" data-separate={separate}>
                {groups.map((group) => (
                  <section className="lab-island" key={group.id}>
                    <h3>
                      {group.name}
                      <small>{group.children.length} 项</small>
                    </h3>
                    <div className="lab-platform">
                      {group.children.length ? (
                        group.children.map((n) => (
                          <button
                            key={n.id}
                            type="button"
                            aria-pressed={target?.id === n.id}
                            onClick={() => setChosen(n.id)}
                          >
                            <Apparatus code={n.data.operationCode} />
                            <span>{n.data.operationName}</span>
                          </button>
                        ))
                      ) : (
                        <button type="button" aria-pressed={target?.id===group.id} onClick={()=>setChosen(group.id)}>
                          <Box size={20}/> 查看空平台
                        </button>
                      )}
                    </div>
                  </section>
                ))}
              </div>
              {target && (
                <div className="lab-readout" key={target.id}>
                  <strong>
                    <SlidersHorizontal size={15} />
                    {target.data.operationName}
                  </strong>
                  {visibleFields(target.data.fields, target.data.parameters).slice(0, 5).map((field) => {
                    const value = target.data.parameters[field.key];
                    const display =
                      value && typeof value === 'object' ? ((value as { name?: string }).name ?? '对象') : value;
                    return (
                      <div key={field.key}>
                        <span>{field.name || field.key}</span>
                        <b>
                          {display == null || display === '' ? '待填写' : typeof display==='boolean' ? (display?'是':'否') : String(display)}{' '}
                          {field.meta_data?.unit ?? ''}
                        </b>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
          {target && (
            <div className="lab-bottom">
              <div>
                <strong>{target.data.operationName}</strong> · {target.data.fields.length} 项参数{' '}
                <span>{emptyPlatform ? '尚未配置操作' : target.data.reactionId ? '已关联反应' : '未关联反应'}</span>
              </div>
              <button
                className="button primary"
                type="button"
                onClick={() => {
                  setOpen(false);
                  onSelect(target.id);
                }}
              >
                {emptyPlatform?'查看所选平台':'编辑所选操作'}
                <ChevronRight size={15} />
              </button>
            </div>
          )}
        </Modal>
      )}
    </>
  );
}
