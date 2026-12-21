import { ArrowLeft, Box, ChevronRight, Plus } from 'lucide-react';
import { OPERATIONS, platformById } from '../workflow/catalog';
import type { WorkflowNode } from '../workflow/types';
import { LabView } from './LabView';
import { WorkflowParameters } from '../components/WorkflowParameters';
import './gallery.css';

// Display-only instruments. No graph edges, material defaults or experiment
// metadata are carried into the user's document by selecting a station.
export const gallery: WorkflowNode[] = OPERATIONS.map((op) => ({
  id: op.code,
  type: 'workflow',
  position: { x: 0, y: 0 },
  data: {
    kind: 'operation',
    platformId: op.platformId,
    operationCode: op.code,
    operationName: op.name,
    fields: [],
    parameters: {},
    note: '',
  },
}));

export function GalleryIndex({
  code,
  query,
  preview,
}: {
  code: string;
  query: string;
  preview: (code: string) => void;
}) {
  const rows = OPERATIONS.map((op, index) => ({ op, index, group: platformById(op.platformId) })).filter(
    ({ op, group }) =>
      [op.code, op.name, group.name, group.code].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <div className="ac-trace gallery-index">
      {rows.map(({ op, group, index }, i) => (
        <div key={op.code}>
          {(!i || rows[i - 1].op.platformId !== op.platformId) && <h4>{group.name}</h4>}
          <button
            type="button"
            aria-label={'预览' + op.name + '参数'}
            aria-pressed={op.code === code}
            onClick={() => preview(op.code)}
          >
            <code>{String(index + 1).padStart(2, '0')}</code>
            <span>{op.name}</span>
            <ChevronRight size={14} />
          </button>
        </div>
      ))}
      {!rows.length && <p>没有找到匹配的设备</p>}
    </div>
  );
}

interface Props {
  code: string;
  preview: (code: string) => void;
  add: () => void;
  split: boolean;
  toggleSplit: () => void;
  onReturn?: () => void;
}
export function LabStart({ code, preview, add, split, toggleSplit, onReturn }: Props) {
  const current = OPERATIONS.find((op) => op.code === code) ?? OPERATIONS[0];
  return (
    <div className="lab-start lab-gallery">
      <LabView
        nodes={gallery}
        edges={[]}
        choice={current.code}
        onSelect={preview}
        split={split}
        toggleSplit={toggleSplit}
      />
      <div className="gallery-bottom">
        {onReturn ? (
          <button className="gallery-back" onClick={onReturn}>
            <ArrowLeft size={15} />
            返回实验
          </button>
        ) : (
          <span>
            <Box size={15} />
            设备预览 · {gallery.length} 种操作
          </span>
        )}
        <button type="button" className="gallery-add" onClick={add}>
          <Plus size={16} />
          添加「{current.name}」到实验
        </button>
      </div>
    </div>
  );
}

const noIssues = new Map<string, string[]>();

export function LabGuide({
  code,
  browse,
  load,
  blank,
  values,
  update,
}: {
  code: string;
  browse: () => void;
  load: (id: string) => void;
  blank: boolean;
  values?: Record<string, unknown>;
  update: (key: string, value: unknown) => void;
}) {
  const current = OPERATIONS.find((op) => op.code === code) ?? OPERATIONS[0];
  return (
    <div className="lab-guide lab-gallery-guide">
      <div className="wf-selected-hero lab-readout" key={current.code}>
        <span className="wf-station-number" aria-hidden="true">
          {String(OPERATIONS.indexOf(current) + 1).padStart(2, '0')}
        </span>
        <strong>
          {current.name} · {current.fields.length} 项参数
        </strong>
        <p>
          <code>{current.code}</code> · {platformById(current.platformId).name}
        </p>
      </div>
      <p>可以先填写参数。点击「添加到实验」后，设备和参数一起写入草稿。</p>
      <div key={current.code + '-form'}>
        <WorkflowParameters
          nodeId={'preview-' + current.code}
          fields={current.fields}
          values={values ?? current.defaults}
          issues={noIssues}
          onChange={update}
        />
      </div>
      {blank && (
        <div className="gallery-presets">
          <h3>从模板开始</h3>
          <button className="wf-button" onClick={() => load('reference')}>
            载入纯化流程
          </button>
          <button className="wf-button" onClick={() => load('user')}>
            应用用户示例
          </button>
          <button className="wf-button" onClick={browse}>
            浏览模板
            <ChevronRight size={14} />
          </button>
        </div>
      )}
    </div>
  );
}
