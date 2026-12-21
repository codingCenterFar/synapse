import { useCallback, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import {
  ArrowRight,
  Check,
  CircleAlert,
  Focus,
  Layers3,
  Orbit,
  PanelLeftOpen,
  Sparkles,
  Redo2,
  Undo2,
} from 'lucide-react';
import { useContinuity, type DeviceEdit } from '../assistant/continuity';
import { useAssistant } from '../assistant/bridge';
import { parameterInputs } from '../assistant/form-parameters';
import { useWorkflow } from '../workflow/store';
import { workspacePosition } from '../workflow/session';
import { parameterId } from '../workflow/parameter-schema';
import { validateWorkflow } from '../workflow/validation';
import type { WorkflowDocument, WorkflowNode } from '../workflow/types';
import { REVIEW_OPERATION_CODE } from '../workflow/adapter';
import './workflow-continuity.css';

function locate(inspector: HTMLElement, nodeId: string, path: string) {
  const el = document.getElementById(parameterId(nodeId, path));
  if (!el || !inspector.contains(el)) return;
  const row = el.closest<HTMLElement>('.wf-field, .wf-number-list') ?? el;
  row.dataset.inspected = 'true';
  const parent = inspector.getBoundingClientRect();
  const rect = row.getBoundingClientRect();
  if (rect.top < parent.top + 80 || rect.bottom > parent.bottom - 38)
    inspector.scrollBy({
      top: rect.top - parent.top - parent.height * 0.37,
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
  return () => {
    delete row.dataset.inspected;
  };
}

export function useEquipmentEditing(
  doc: WorkflowDocument,
  node: WorkflowNode | undefined,
  active: boolean,
  gallery: boolean,
  scene: boolean,
  inspector: RefObject<HTMLDivElement>,
) {
  const position = workspacePosition(doc.id);
  const entry = useRef(useContinuity.getState().destination);
  const [detailId, setDetailId] = useState(() =>
    entry.current?.draftId === doc.id ? entry.current.nodeId : position.detail,
  );
  const [wide, setWide] = useState(false);
  const preview = useContinuity((s) => s.preview);
  const handoff = useContinuity((s) => s.handoff);
  const open = useContinuity((s) => s.formOpen);
  const focus = useContinuity((s) => s.focus);
  const op = !gallery && node?.data.kind === 'operation' ? node : undefined;
  const device = op && op.data.operationCode !== REVIEW_OPERATION_CODE;
  const changes =
    preview?.document === doc && preview.kind === 'parameters' && preview.nodeId === op?.id
      ? preview.changes
      : undefined;
  const incoming = handoff?.document.id === doc.id ? handoff : undefined;
  const carried = op && incoming?.nodeId === op.id ? incoming : undefined;
  const detail = !!device && detailId === op.id;
  const focused = !!(active && device && scene && !wide && (detail || open || changes?.length || carried));
  const nodeId = op?.id;
  const changeDetail = useCallback(
    (show: boolean) => {
      const id = show ? nodeId : undefined;
      position.detail = id;
      setDetailId(id);
      if (show) setWide(false);
    },
    [nodeId, position],
  );
  useLayoutEffect(() => {
    if (entry.current?.draftId === doc.id && entry.current.nodeId === nodeId) {
      position.detail = nodeId;
      entry.current = undefined;
    }
    if (active && nodeId && position.detail !== nodeId) {
      position.detail = undefined;
      setDetailId(undefined);
    }
    setWide(false);
  }, [active, nodeId, position, open]);
  useLayoutEffect(() => {
    if (!active || !inspector.current || !focus || focus.draftId !== doc.id || focus.nodeId !== nodeId)
      return;
    return locate(inspector.current, nodeId, focus.path);
  }, [focus, active, nodeId, doc.id, inspector]);
  const point = useCallback(
    (id: string, path: string) => {
      if (id !== nodeId) return;
      useContinuity.getState().point(doc.id, id, path);
    },
    [nodeId, doc.id],
  );
  function toggle() {
    if (focused) {
      changeDetail(false);
      setWide(true);
    } else changeDetail(true);
  }
  const indicators = useMemo(
    () => new Map(changes?.map((row) => [row.path ?? row.id, row.after])),
    [changes],
  );
  return { focused, detail, changeDetail, toggle, device, changes, incoming, carried, indicators, point };
}

type Editing = ReturnType<typeof useEquipmentEditing>;
export function FocusBar({
  editing,
  node,
  returnToSpace,
}: {
  editing: Editing;
  node: WorkflowNode;
  returnToSpace?: () => void;
}) {
  const undo = useWorkflow((s) => s.past.length > 0);
  const redo = useWorkflow((s) => s.future.length > 0);
  const count = editing.changes?.length ?? 0;
  const reviewing = useContinuity((s) => s.formOpen);
  const unsaved = useWorkflow((s) => s.hasUnsavedChanges);
  return (
    <div className="wf-focus-bar">
      <button className="wf-focus-toggle" type="button" onClick={editing.toggle} aria-label="退出专注模式">
        <PanelLeftOpen size={16} />
        完整工具
      </button>
      <span className="wf-focus-caption">
        <Focus size={15} />
        专注编辑 <i /> <strong>{node.data.operationName}</strong>
      </span>
      <div className="wf-focus-history">
        <button
          type="button"
          aria-label="撤销"
          title="撤销 · ⌘Z"
          disabled={!undo || !!editing.incoming}
          onClick={() => useWorkflow.getState().undo()}
        >
          <Undo2 size={15} />
        </button>
        <button
          type="button"
          aria-label="重做"
          title="重做 · ⌘⇧Z"
          disabled={!redo || !!editing.incoming}
          onClick={() => useWorkflow.getState().redo()}
        >
          <Redo2 size={15} />
        </button>
      </div>
      {count && !reviewing ? (
        <button className="wf-focus-status" onClick={() => useAssistant.getState().showForm()} type="button">
          <Sparkles size={14} />
          {count} 项建议待确认 <ArrowRight size={13} />
        </button>
      ) : (
        <span className="wf-focus-status" role="status">
          {count ? (
            <>
              <Sparkles size={14} />
              {count} 项建议待确认
            </>
          ) : editing.carried || unsaved ? (
            '修改待保存'
          ) : (
            '正在编辑本地草稿'
          )}
        </span>
      )}
      {returnToSpace && (
        <button className="wf-focus-return" type="button" onClick={returnToSpace}>
          <Orbit size={15} />
          返回科研空间
        </button>
      )}
    </div>
  );
}

export function CarryReview({
  item,
  doc,
  onSelect,
  onSaved,
}: {
  item: DeviceEdit;
  doc: WorkflowDocument;
  onSelect: (id: string) => void;
  onSaved: () => void;
}) {
  const [error, setError] = useState('');
  const selected = useWorkflow((s) => s.selectedNodeId);
  const original = item.document.nodes.find((n) => n.id === item.nodeId);
  const live = doc.nodes.find((n) => n.id === item.nodeId);
  const link = doc.route && original?.data.operationCode !== REVIEW_OPERATION_CODE;
  // Editing an unrelated field may replace the document. Reuse an edit only
  // when the very same node data and route are still present in this tab.
  const stale = !original || !live || original.data !== live.data || item.document.route !== doc.route;
  const staged = useMemo(
    () =>
      original && {
        ...original,
        data: {
          ...original.data,
          parameters: item.parameters,
          ...(link ? { reactionId: item.reactionId } : {}),
        },
      },
    [original, item, link],
  );
  const diffs = useMemo(() => {
    if (!staged || !original) return [];
    const before = new Map(parameterInputs(original).map((f) => [f.id, f]));
    const rows = parameterInputs(staged).flatMap((field) => {
      const prev = before.get(field.id);
      if (prev?.value === field.value && prev?.unit === field.unit) return [];
      return [
        {
          id: field.id,
          label: field.label,
          before: [prev?.value, prev?.unit].filter(Boolean).join(' '),
          after: [field.value, field.unit].filter(Boolean).join(' '),
        },
      ];
    });
    if (link && original.data.reactionId !== item.reactionId) {
      const name = (id?: string) => doc.route?.reactions.find((r) => r.id === id)?.name ?? '暂不关联';
      rows.push({
        id: 'reaction',
        label: '关联反应',
        before: name(original.data.reactionId),
        after: name(item.reactionId),
      });
    }
    return rows;
  }, [staged, original, item, doc.route, link]);
  function save() {
    const store = useWorkflow.getState();
    if (
      stale ||
      store.document !== doc ||
      store.selectedNodeId !== item.nodeId ||
      !staged ||
      useContinuity.getState().handoff !== item
    )
      return;
    const issue = validateWorkflow({
      ...doc,
      nodes: doc.nodes.map((n) => (n.id === item.nodeId ? staged : n)),
    }).find(
      (i) =>
        i.nodeId === item.nodeId &&
        i.field &&
        i.severity === 'error' &&
        (diffs.some((row) => row.id === i.field) || i.code === 'review-evidence'),
    );
    if (issue) {
      setError(issue.message);
      return;
    }
    const message = store.submitReviewed(store, {
      kind: 'parameters',
      nodeId: item.nodeId,
      parameters: item.parameters,
      ...(link ? { link: { reactionId: item.reactionId } } : {}),
    });
    if (message) {
      setError(message);
      return;
    }
    useContinuity.getState().discard();
    onSaved();
  }
  return (
    <section className="wf-carry" aria-label="科研空间未保存的修改">
      <div>
        <Layers3 size={16} />
        <strong>科研空间 · {original?.data.operationName ?? '操作'}</strong>
        <span>未保存</span>
      </div>
      {diffs.map((row) => (
        <div className="wf-carry-row" key={row.id}>
          <span>{row.label}</span>
          <span>{row.before || '空'}</span>
          <ArrowRight size={13} />
          <b>{row.after || '空'}</b>
        </div>
      ))}
      {(stale || error) && (
        <p role="alert">
          <CircleAlert size={15} />
          {stale ? '原操作已变化，旧值不会覆盖新草稿。' : error}
        </p>
      )}
      <div className="wf-carry-actions">
        <button type="button" onClick={() => useContinuity.getState().discard()}>
          放弃修改
        </button>
        {!stale &&
          (selected === item.nodeId ? (
            <button type="button" onClick={save}>
              <Check size={14} />
              保存到草稿
            </button>
          ) : (
            <button type="button" onClick={() => onSelect(item.nodeId)}>
              继续核对
            </button>
          ))}
      </div>
    </section>
  );
}
