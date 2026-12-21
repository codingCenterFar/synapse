import { Check, ChevronDown, LocateFixed, Sparkles, X } from 'lucide-react';
import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { useAssistant } from '../assistant/bridge';
import { useContinuity } from '../assistant/continuity';
import { prepareParameters } from '../assistant/form-parameters';
import type { FormInput } from '../assistant/form-types';
import { useWorkflow } from '../workflow/store';
import type { WorkflowNode } from '../workflow/types';
import type { Project, Pin } from './anchors';
import { labelCenters } from './anchors';
import { partFor } from './device-parts';
import './device-lens.css';

export interface LensSelection {
  pins: Pin[];
  path: string;
  locate: (path: string) => void;
}

const compactLabel = (field: FormInput) => field.label.split(' / ').at(-1) ?? field.label;

// Camera updates bypass React. Labels occupy two protected side lanes, while
// their leaders follow the actual projection of each moving component.
export const DevicePins = forwardRef<Project, LensSelection>(function DevicePins(
  { pins, path, locate },
  ref,
) {
  const layer = useRef<HTMLDivElement>(null);
  useImperativeHandle(
    ref,
    () => (points, width, height, settled) => {
      if (!layer.current || points.length !== pins.length) return;
      // Opening focus also resizes the inspector and canvas. Never expose
      // origin coordinates or hit targets from the pre-resize frame.
      if (!layer.current.dataset.ready && (!settled ||
        layer.current.parentElement?.clientWidth !== width ||
        layer.current.parentElement?.clientHeight !== height)) return;
      const tiny = height < 178 || width < 345;
      const h = tiny ? 43 : 54;
      const edge = width < 420 ? 7 : Math.max(14, Math.round((width - 780) / 2));
      const w = Math.min(165, Math.max(76, Math.floor(width * (width < 410 ? 0.295 : 0.275))));
      const centers = labelCenters(pins, points, height, h);
      const panel = layer.current;
      if (panel.dataset.dimensions !== width + 'x' + height) {
        panel.dataset.dimensions = width + 'x' + height;
        panel.dataset.compact = String(tiny);
        panel.style.setProperty('--lens-w', w + 'px');
        panel.style.setProperty('--lens-h', h + 'px');
      }
      points.forEach((p, i) => {
        const pin = pins[i];
        const slot = panel.children[i] as HTMLElement;
        const card = slot.lastElementChild as HTMLElement;
        const line = slot.firstElementChild as SVGSVGElement;
        const left = pin.side === 'left';
        const x = left ? edge : width - edge - w;
        // Keep labels readable in top views where separate parts project
        // onto one another. Off-screen anchors have no misleading leader.
        const mid = centers[i];
        card.style.transform = 'translate3d(' + x + 'px,' + Math.round(mid - h / 2) + 'px,0)';
        line.style.visibility = p.visible ? 'visible' : 'hidden';
        if (p.visible) {
          const sx = left ? x + w : x;
          const bend = sx + (p.x - sx) * 0.42;
          line.children[0].setAttribute('d', 'M' + sx + ' ' + mid + ' H' + bend + ' L' + p.x + ' ' + p.y);
          line.children[1].setAttribute('transform', 'translate(' + p.x + ' ' + p.y + ')');
        }
      });
      panel.dataset.ready = 'true';
      panel.dataset.settled = String(settled);
    },
    [pins],
  );
  return (
    <div className="lab-lens-pins" ref={layer} role="group" aria-label="三维部件参数">
      {pins.map((pin) => {
        const active = path === pin.field.id;
        const unit = pin.field.unit;
        const shortBefore =
          unit && pin.after?.endsWith(' ' + unit) && pin.before.endsWith(' ' + unit)
            ? pin.before.slice(0, -unit.length).trim()
            : pin.before;
        const title =
          pin.part +
          ' · ' +
          pin.field.label +
          ' · ' +
          (pin.before || '未填写') +
          (pin.after !== undefined ? ' → ' + pin.after + '（待确认）' : '');
        return (
          <div
            className="lab-lens-mark"
            key={pin.part}
            data-active={active}
            data-pending={pin.after !== undefined}
          >
            <svg width="100%" height="100%" aria-hidden="true" fill="none">
              <path stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round" />
              <g>
                <circle
                  r="8"
                  fill="currentColor"
                  fillOpacity=".16"
                  stroke="currentColor"
                  strokeOpacity=".6"
                />
                <circle r="3.7" fill="currentColor" stroke="#0c1a2a" strokeWidth="1.25" />
              </g>
            </svg>
            <button
              type="button"
              className="lab-lens-pin"
              data-part={pin.part}
              data-path={pin.field.id}
              title={title}
              aria-pressed={active}
              aria-label={'编辑' + pin.part + ' · ' + pin.field.label}
              onClick={() => locate(pin.field.id)}
            >
              <span>{compactLabel(pin.field)}</span>
              <strong>
                {pin.after !== undefined ? (
                  <>
                    <s>{shortBefore || '空'}</s>
                    <span>{pin.after || '空'}</span>
                  </>
                ) : (
                  pin.before || '未填写'
                )}
              </strong>
            </button>
          </div>
        );
      })}
    </div>
  );
});

type LensEditorProps = {
  node: WorkflowNode;
  fields: FormInput[];
  draftId: string;
  selection: LensSelection;
  blocked?: string;
  proposed?: string;
  resume: boolean;
};

// Keep unsubmitted text separate from persisted values across a temporary
// workspace switch. A new parameter object cannot resurrect an old proposal.
const pending = new WeakMap<WorkflowNode['data']['parameters'], Map<string, string>>();
function valueMap(node: WorkflowNode) {
  const key = node.data.parameters;
  const edits = pending.get(key) ?? new Map<string, string>();
  pending.set(key, edits);
  return edits;
}
export function DeviceInput({
  node,
  fields,
  draftId,
  selection,
  blocked,
  proposed,
  resume,
}: LensEditorProps) {
  const field = fields.find((f) => f.id === selection.path)!;
  const part = partFor(node.data.operationCode, field.id);
  const [text, setText] = useState(() => pending.get(node.data.parameters)?.get(field.id) ?? field.value);
  const [message, setMessage] = useState('');
  const [saved, setSaved] = useState(false);
  const savedParameters = useRef<WorkflowNode['data']['parameters']>();
  useLayoutEffect(() => {
    setText(pending.get(node.data.parameters)?.get(field.id) ?? field.value);
    setMessage('');
    setSaved(savedParameters.current === node.data.parameters);
  }, [node.data.parameters, field.id, field.value]);
  const changed = text !== field.value;
  function edit(value: string) {
    setSaved(false);
    setMessage('');
    setText(value);
    const edits = valueMap(node);
    if (value === field.value) edits.delete(field.id);
    else edits.set(field.id, value);
  }
  function apply() {
    if (!changed || blocked) return;
    const store = useWorkflow.getState();
    const live = store.document.nodes.find((n) => n.id === node.id);
    const { preview, handoff, formOpen } = useContinuity.getState();
    if (store.document.id !== draftId || live !== node || store.selectedNodeId !== node.id) {
      setMessage('操作已变化，请重新核对。');
      return;
    }
    if (formOpen || preview?.document === store.document || handoff?.document === store.document) {
      setMessage('请先处理待确认的修改。');
      return;
    }
    try {
      const parameters = prepareParameters(node, { [field.id]: text });
      savedParameters.current = parameters;
      const error = store.submitReviewed(store, { kind: 'parameters', nodeId: node.id, parameters });
      if (error) {
        setMessage(error);
        return;
      }
      const edits = valueMap(node);
      edits.delete(field.id);
      if (edits.size) pending.set(parameters, new Map(edits));
      setMessage('');
      setSaved(true);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '请核对此项。');
    }
  }
  const label = '就地调整' + field.label;
  const showAgent = () => useAssistant.getState().showForm();
  return (
    <div className="lab-lens-edit" role="group" aria-label="设备就地编辑" data-saved={saved && !changed}>
      <div className="lab-lens-strip">
        <div className="lab-lens-chooser">
          <LocateFixed size={15} aria-hidden />
          <select
            aria-label="选择设备参数"
            value={field.id}
            onChange={(e) => selection.locate(e.target.value)}
          >
            {fields.map((f) => (
              <option value={f.id} key={f.id}>
                {f.label}
              </option>
            ))}
          </select>
          <span title={field.label}>
            {part && <small>{part}</small>}
            <b>{compactLabel(field)}</b>
          </span>
          <ChevronDown size={13} aria-hidden />
        </div>
        {blocked ? (
          <div className="lab-lens-hold" title={blocked}>
            {proposed !== undefined ? (
              <strong>
                {[field.value, field.unit].filter(Boolean).join(' ') || '空'} → {proposed}
              </strong>
            ) : (
              blocked
            )}
          </div>
        ) : (
          <>
            <div className="lab-lens-control" data-edited={changed}>
              {field.options ? (
                <select aria-label={label} value={text} onChange={(e) => edit(e.target.value)}>
                  <option value="" disabled>
                    请选择
                  </option>
                  {field.options.map((option, i) => (
                    <option key={i} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  aria-label={label}
                  type="text"
                  value={text}
                  placeholder="未填写"
                  autoComplete="off"
                  maxLength={2000}
                  inputMode={field.hint?.startsWith('数值') ? 'decimal' : undefined}
                  onChange={(e) => edit(e.target.value)}
                  onFocus={(e) => e.currentTarget.select()}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                    if (e.key === 'Enter' || e.key === 'Escape') {
                      e.stopPropagation();
                      e.preventDefault();
                      if (e.key === 'Enter') apply();
                      else edit(field.value);
                    }
                  }}
                />
              )}
              {!!field.unit && <small title={field.unit}>{field.unit}</small>}
            </div>
            {changed && (
              <button
                type="button"
                title="还原此项"
                aria-label="还原就地编辑"
                onClick={() => edit(field.value)}
              >
                <X />
              </button>
            )}
            <button
              type="button"
              className="lab-lens-commit"
              aria-label="保存到当前草稿"
              title="写入本地实验草稿"
              disabled={!changed}
              onClick={apply}
            >
              <Check />
              <span>{!changed && saved ? '已保存' : '保存'}</span>
            </button>
          </>
        )}
        <button
          type="button"
          className="lab-lens-ask"
          disabled={(changed || !!blocked) && !resume}
          aria-label={resume ? '继续核对设备参数' : '让助理填写设备参数'}
          title={resume ? '继续核对待确认的修改' : changed ? '请先保存或还原此项' : '让助理填写设备参数'}
          onClick={showAgent}
        >
          <Sparkles />
          <span>{resume ? '继续核对' : '助理'}</span>
        </button>
      </div>
      {message && !blocked && (
        <div role="alert" className="lab-lens-warning">
          {message}
        </div>
      )}
    </div>
  );
}
