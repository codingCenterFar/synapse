import { useMemo } from 'react';
import { useContinuity, type DeviceEdit } from '../assistant/continuity';
import { parameterInputs } from '../assistant/form-parameters';
import type { FormInput } from '../assistant/form-types';
import { partFor, pathsForPart } from '../lab/device-parts';
import type { WorkflowDocument, WorkflowNode } from '../workflow/types';

const display = (field: FormInput) =>
  field.value ? [field.value, field.unit].filter(Boolean).join(' ') : '未填写';

// A rename or the movement of a different node creates a new document but
// does not change the original operation. Match the editor's conflict guard.
export function pendingDeviceEdit(
  handoff: DeviceEdit | undefined,
  doc: WorkflowDocument | undefined,
  op: WorkflowNode | undefined,
) {
  if (
    handoff &&
    doc &&
    op &&
    handoff.document.id === doc.id &&
    handoff.nodeId === op.id &&
    handoff.document.route === doc.route &&
    handoff.document.nodes.find((node) => node.id === op.id)?.data === op.data
  )
    return handoff;
}

/** Labels live on the current operation only. Never attach parameters to a
 * nearby part by index or infer a measurement from the illustrative model. */
export function useDeviceFields(
  doc: WorkflowDocument | undefined,
  op: WorkflowNode | undefined,
  part: string,
) {
  const handoff = useContinuity((state) => state.handoff);
  const preview = useContinuity((state) => state.preview);
  const focus = useContinuity((state) => state.focus);
  const staged = pendingDeviceEdit(handoff, doc, op);
  const blocked = !!handoff && handoff.document.id === doc?.id;
  const active = preview?.kind === 'parameters' && preview.document === doc && preview.nodeId === op?.id;
  const selected = focus && focus.draftId === doc?.id && focus.nodeId === op?.id ? focus : undefined;
  return useMemo(() => {
    const fields = op ? parameterInputs(op) : [];
    const code = op?.data.operationCode ?? '';
    const pending = new Map<string, string>();
    if (staged && op) {
      const edited = parameterInputs({ ...op, data: { ...op.data, parameters: staged.parameters } });
      for (const field of edited) pending.set(field.id, display(field));
    } else if (active) {
      for (const change of preview.changes) pending.set(change.path ?? change.id, change.after);
    }
    const rows = fields.map((field) => {
      const name = partFor(code, field.id);
      const before = display(field),
        value = pending.get(field.id) ?? before;
      return {
        id: field.id,
        label: field.label,
        part: name,
        before,
        value,
        changed: before !== value,
        shortBefore: field.unit && value.endsWith(' ' + field.unit) && field.value ? field.value : before,
        priority: name ? pathsForPart(code, name).indexOf(field.id) : 0,
      };
    });
    const ranked = [...rows].sort(
      (a, b) =>
        Number(b.id === selected?.path) - Number(a.id === selected?.path) ||
        Number(b.changed) - Number(a.changed) ||
        a.priority - b.priority,
    );
    const tags = new Map<string, { detail: string; changed: boolean }>();
    for (const row of ranked) {
      if (!row.part || tags.has(row.part)) continue;
      const label = row.label.split(' / ').at(-1);
      tags.set(row.part, {
        detail: row.changed ? row.shortBefore + ' → ' + row.value : label + ' · ' + row.value,
        changed: row.changed,
      });
    }
    return {
      fields,
      selected,
      tags,
      staged,
      blocked,
      changed: rows.filter((row) => row.changed).length,
      rows: (part ? ranked.filter((row) => row.part === part) : ranked).slice(0, 3),
    };
  }, [op, staged, blocked, active, preview, part, selected]);
}
