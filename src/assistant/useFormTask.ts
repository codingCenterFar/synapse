import { useCallback, useLayoutEffect, useMemo, useState } from 'react';
import type { Scope } from './bridge';
import { useContinuity } from './continuity';
import { formPage, matchesForm, reviewForm, type FormSession } from './form-plan';
import { included, problemText, stageInstruction, type FormBuffer } from './form-followup';

type Task = {
  session: FormSession;
  buffer: FormBuffer;
  view: Scope['view'];
  visible: boolean;
};

/** The editor can be detached from the conversation or move into a narrow
 * dialog. This in-memory draft belongs to the actual immutable record, never
 * to the most recent chat message, an operation name or a URL. */
export function useFormTask(scope: Scope, open: boolean) {
  const [task, setTask] = useState<Task>();
  const [version, refresh] = useState(0);
  const page = formPage(scope.page);
  const match = !!task && matchesForm(task.session, scope.page);
  const expired = !!task?.buffer.expired;
  const active = match && !expired;
  const waiting = !!task && !scope.page;
  const switched = !!task && task.view !== scope.view;
  // Top-level navigation may restore the previous material-review step
  // instead of the station. Keep a return handle but no write capability.
  const detached = !!(
    switched &&
    !match &&
    !expired &&
    task?.view === 'space' &&
    task.session.node &&
    scope.view === 'workflow' &&
    page?.document === task.session.record.document &&
    page.form.metadata === task.session.record.metadata &&
    page.stocks === task.session.record.stocks
  );
  const stale = !!task && !waiting && (expired || (!match && !switched));
  const visible = !!task && task.visible && open && (active || (stale && !switched));
  const parked = !!task && active && !visible;
  const session = task?.session;
  const proposal = task?.buffer.proposal;
  const prepared = useMemo(() => {
    if (!session || !proposal || !active) return {};
    try {
      return { review: reviewForm(session, included(proposal)) };
    } catch (e) {
      return { failure: problemText(e) };
    }
  }, [session, proposal, active]);

  // The page capability is briefly absent during lazy navigation. Hide any
  // submit controls until it reappears. A real object switch in the active
  // editor permanently invalidates the old proposal, including during chat.
  useLayoutEffect(() => {
    if (!task || waiting) return;
    if (stale && !expired) {
      setTask((old) => (old === task ? { ...old, buffer: { ...old.buffer, expired: true } } : old));
    } else if (switched && active) {
      setTask((old) => (old === task ? { ...old, view: scope.view } : old));
    } else if (switched && !match && task.visible && !detached) {
      setTask((old) => (old === task ? { ...old, visible: false } : old));
    }
  }, [task, waiting, match, stale, expired, switched, active, scope.view, detached]);

  useLayoutEffect(() => {
    const changes = prepared.review?.changes;
    useContinuity.setState({
      formOpen: visible && active,
      preview:
        session && changes?.length
          ? { document: session.record.document, nodeId: session.node?.id, kind: session.kind, changes }
          : undefined,
    });
  }, [visible, active, session, prepared]);
  useLayoutEffect(() => () => useContinuity.setState({ formOpen: false, preview: undefined }), []);

  function begin(next: FormSession, reset = false) {
    const previous =
      !reset &&
      active &&
      session?.kind === next.kind &&
      session.record.document === next.record.document &&
      session.record.metadata === next.record.metadata &&
      session.record.stocks === next.record.stocks &&
      session.selected === next.selected &&
      session.step === next.step &&
      session.gallery === next.gallery
        ? task?.buffer
        : undefined;
    const buffer = stageInstruction(next, previous);
    setTask({ session: next, buffer, visible: true, view: scope.view });
    refresh((n) => n + 1);
  }
  const pause = useCallback(() => {
    setTask((old) =>
      !old?.visible
        ? old
        : old.buffer.proposal || old.buffer.text.trim()
          ? { ...old, visible: false }
          : undefined,
    );
  }, []);
  const clear = useCallback(() => setTask(undefined), []);
  function returnToOperation() {
    if (!detached || !task?.session.node || !page) return;
    page.locate(task.session.node.id);
    setTask({ ...task, visible: true });
  }
  const change = useCallback(
    (patch: Partial<FormBuffer>) => {
      setTask((old) =>
        old && old.session === session && !old.buffer.expired
          ? { ...old, buffer: { ...old.buffer, ...patch } }
          : old,
      );
    },
    [session],
  );
  return {
    task,
    page,
    prepared,
    visible,
    parked,
    detached,
    returnToOperation,
    active,
    stale,
    version,
    begin,
    pause,
    clear,
    change,
  };
}
