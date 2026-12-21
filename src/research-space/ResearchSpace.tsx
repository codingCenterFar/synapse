import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { Molecule } from 'openchemlib';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Atom,
  BookOpen,
  Box,
  ChevronLeft,
  ChevronRight,
  Compass,
  Radio as StationIcon, Network as FrontierIcon,
  Database,
  FlaskConical,
  Focus,
  History, GitCompare, GitBranch,
  Layers3,
  Maximize2,
  Minimize2,
  Minus,
  Move3d,
  Orbit,
  Plus,
  RotateCcw,
  Send,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import {
  spaceLevels,
  useAssistant,
  useAssistantPage,
  useSpaceTarget,
  type SpaceLevel,
  type SpaceCommand,
  type ToolPage,
} from '../assistant/bridge';
import { RouteNotice } from '../research-lens/RouteNotice';
import { openStudy } from '../parallel/entry';
import { openLens, useLens } from '../research-lens/launch';
import { useContinuity } from '../assistant/continuity';
import { partFor } from '../lab/device-parts';
import { useMission } from '../assistant/mission/launch';
import { planGoal } from '../assistant/mission/intent';
import { useWorkspace } from '../store/useWorkspace';
import { useWorkflow } from '../workflow/store';
import { routeLinkFor } from '../workflow/route-link';
import { emptyExperiment } from '../workflow/experiment';
import { emptyWorkflow, REVIEW_OPERATION_CODE } from '../workflow/adapter';
import { createOperationNode, createPlatformNode, platformById, OPERATIONS } from '../workflow/catalog';
import { validateWorkflow } from '../workflow/validation';
import { gallery } from '../lab/Gallery';
import { showLibrary } from '../enterprise/launch';
import { useConformer } from '../spatial/preview';
import { atomName } from '../spatial/model';
import { validateInput } from '../lib/chemistry';
import { intranetRouteEnabled } from '../services/network';
import { retrieveEvidence } from '../evidence/client';
import { attachEvidence } from '../evidence/record';
import type { EvidenceBundle } from '../evidence/types';
import { proposal } from '../assistant/mission/proposal';
import type { View } from '../components/StudioHeader';
import type { MoleculeInput } from '../types';
import { buildSpace, type SpaceNode } from './data';
import { cursorFor, entrance, missionCursor, resolve, present, catalog, type Cursor } from './navigation';
import { Connections } from './Connections';
import { Viewport } from './Viewport';
import { lastSpaceView, rememberSpace, validReturn, type ViewFrame } from './return-view';
import { useDeviceFields } from './device-fields';
import { AtomInspector } from './AtomInspector';
import type { Aim, Direction, Destination } from './wheel';
import { Panels, type Panel } from './Panels';
import type { SpaceEntry } from './context';
import type { World, CameraFrame } from './world';
import type { Exhibit } from './layout';
import './space.css';

interface Props {
  entry: SpaceEntry;
  navigate: (view: View) => void;
  openRoute: (id?: string) => void;
  explore: (id: string) => void;
  design: (smiles: string) => void;
}
const levels = Object.keys(spaceLevels) as SpaceLevel[];
const glyphs = {
  overview: Orbit,
  molecule: Atom,
  routes: GitBranch,
  lab: FlaskConical,
  equipment: Box,
  evidence: BookOpen,
};
const english = {
  overview: 'RESEARCH ATLAS',
  molecule: 'MOLECULAR STRUCTURE',
  routes: 'SYNTHESIS PATHWAYS',
  lab: 'EXPERIMENT MAP',
  equipment: 'INSTRUMENT VIEW',
  evidence: 'EVIDENCE',
};
const num = (n: number) => String(n).padStart(2, '0');
const errorText = (error: unknown) => (error instanceof Error ? error.message : '请检查当前研究记录。');
function formula(smiles?: string) {
  try {
    return smiles ? Molecule.fromSmiles(smiles).getMolecularFormula().formula : undefined;
  } catch {
    return;
  }
}
function useNight() {
  const [night, set] = useState(document.documentElement.dataset.theme === 'dark');
  useEffect(() => {
    const root = document.documentElement;
    const read = () => set(root.dataset.theme === 'dark');
    read();
    const observer = new MutationObserver(read);
    observer.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, []);
  return night;
}

export default function ResearchSpace({ entry, navigate, openRoute, explore, design }: Props) {
  const workspace = useWorkspace(
    useShallow((s) => ({
      history: s.history,
      result: s.result,
      activeBatchId: s.activeBatchId,
      selectedRouteId: s.selectedRouteId,
    })),
  );
  const workflow = useWorkflow(
    useShallow((s) => ({
      drafts: s.drafts,
      document: s.document,
      hasUnsavedChanges: s.hasUnsavedChanges,
      selectedNodeId: s.selectedNodeId,
    })),
  );
  const loading = useWorkspace((s) => s.step === 'loading');
  const modelError = useWorkspace((s) => s.error);
  const [bookmark] = useState(() =>
    entry.from === 'workflow' && !loading && !useSpaceTarget.getState().target
      ? lastSpaceView(workflow.document, workflow.selectedNodeId)
      : undefined,
  );
  const [editor, setEditor] = useState<MoleculeInput | undefined>(() =>
    entry.from === 'editor' ? entry.editor : (bookmark?.editor ?? useWorkspace.getState().input),
  );
  const graph = useMemo(() => buildSpace(workspace, workflow, { editor }), [workspace, workflow, editor]);
  const [resume] = useState(() => validReturn(graph, bookmark));
  const [cursor, setCursor] = useState<Cursor>(() => {
    const running = loading && graph.nodes.find((n) => n.kind === 'batch' && n.batch?.status === 'running');
    if (running) return cursorFor(running, 'molecule');
    if (resume) return resume.cursor;
    if (entry.from === 'workflow' && !graph.nodes.some((n) => n.current && n.kind === 'experiment'))
      return { project: catalog + gallery[0].id, op: gallery[0].id, level: 'lab' };
    return entrance(graph, entry);
  });
  const [panel, setPanel] = useState<Panel>();
  const [fieldPath, setFieldPath] = useState<string>();
  const [focus, setFocus] = useState(resume?.focus ?? false),
    [split, setSplit] = useState(resume?.split ?? false);
  const [spin, setSpin] = useState(false),
    [full, setFull] = useState(false);
  const [text, setText] = useState(''),
    [notice, setNotice] = useState('');
  const [envelope, setEnvelope] = useState(true);
  const inspectedAtom = useRef<{ previous?: number }>();
  const zoomDisplay = useRef<HTMLSpanElement>(null);
  const [part, setPart] = useState(resume?.part ?? '');
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [retrieved, setRetrieved] = useState<{ key: string; bundle: EvidenceBundle }>();
  const engine = useRef<World>(),
    reverse = useRef<boolean | CameraFrame>(resume?.frame ?? false),
    stack = useRef<ViewFrame[]>(resume?.stack.slice() ?? []);
  const askField = useRef<HTMLInputElement>(null),
    root = useRef<HTMLElement>(null);
  const started = useRef<string | undefined>(workspace.history.find((n) => n.status === 'running')?.id),
    request = useRef<AbortController>();
  const deferred = useSpaceTarget((s) => s.target);
  const dark = useNight();
  const s = useMemo(() => resolve(graph, cursor), [graph, cursor]);
  const [compact, setCompact] = useState(() => innerWidth < 620);
  useEffect(() => {
    const host = root.current;
    if (!host) return;
    const observer = new ResizeObserver(([box]) => setCompact(box.contentRect.width < 620));
    observer.observe(host);
    return () => observer.disconnect();
  }, []);
  const scene = useMemo(
    () => present(s, cursor, compact ? 4 : cursor.level === 'lab' && !s.fromLibrary ? 6 : 9),
    [s, cursor, compact],
  );
  const { level } = cursor;
  const isLab = level === 'lab' || level === 'equipment';
  const rememberView = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    rememberView.current = () => {
      if (!s.doc || !s.op || !(isLab || (level === 'evidence' && cursor.op))) {
        rememberSpace();
        return;
      }
      rememberSpace({
        cursor: { ...cursor, draft: s.draft?.id, op: s.op.id },
        split,
        editor,
        focus,
        part,
        frame: engine.current?.snapshot() ?? resume?.frame,
        stack: stack.current.slice(),
        draft: s.doc.id,
        route: s.doc.route?.routeId,
        batch: s.doc.route?.provenance?.batchId,
        operation: s.op.id,
        code: s.op.data.operationCode,
      });
    };
  });
  useLayoutEffect(() => () => rememberView.current(), []);
  const chosen = scene.all.find((it) => it.id === scene.selected);
  const sourceKey = JSON.stringify([s.route?.id, s.doc?.id]);
  const review = s.op?.data.operationCode === REVIEW_OPERATION_CODE;
  const device =
    level === 'equipment' &&
    !review &&
    !s.fromLibrary &&
    s.doc === workflow.document &&
    s.op?.data.kind === 'operation'
      ? s.op
      : undefined;
  const detail = useDeviceFields(s.doc, device, part);
  const canEdit = !!device && detail.fields.length > 0;
  // Field focus in the editor should light the instrument, not move it.
  // Only a direct pick or the assistant's explicit locate action changes
  // the camera. A temporary focus highlight is never bookmarked.
  const highlightedPart =
    panel === 'parameters' && device && detail.selected
      ? (partFor(device.data.operationCode, detail.selected.path) ?? part)
      : part;
  const formOpen = useContinuity((state) => state.formOpen);
  const metadata = useWorkflow((state) => state.metadata);
  const stocks = useWorkflow((state) => state.stocks);
  const seenFocus = useRef(useContinuity.getState().focus);
  useEffect(() => {
    const current = detail.selected;
    if (!device || !current || current === seenFocus.current) return;
    seenFocus.current = current;
    if (panel === 'parameters') return;
    const name = partFor(device.data.operationCode, current.path);
    if (!name || name === part) return;
    const index = engine.current?.partIndex(name);
    if (index === undefined || index < 0) return;
    engine.current?.inspect(index);
    setPart(name);
  }, [detail.selected, device, part, panel]);
  const fields = s.fromLibrary
    ? OPERATIONS.find((n) => n.code === s.op?.data.operationCode)?.fields.length
    : s.op?.data.fields.length;
  const pending = useMemo(
    () =>
      s.doc && s.op ? validateWorkflow(s.doc).filter((i) => i.nodeId === s.op?.id && i.field).length : 0,
    [s.doc, s.op],
  );
  const pictures = isLab && s.operations.some((op) => op.data.operationCode !== REVIEW_OPERATION_CODE);
  useEffect(() => {
    if (!pictures) return;
    const designs = new Map<string, number>();
    for (const { data } of s.operations) {
      if (data.operationCode !== REVIEW_OPERATION_CODE && !thumbs[data.operationCode] && designs.size < 16)
        designs.set(data.operationCode, data.platformId);
    }
    if (!designs.size) return;
    let handle = 0;
    const tasks = [...designs.entries()];
    const paint = () => {
      if (engine.current?.moving()) {
        handle = requestAnimationFrame(paint);
        return;
      }
      const work = tasks.shift();
      if (!engine.current || !work) return;
      const [code, platform] = work;
      try {
        const img = engine.current.thumbnail(code, platform);
        if (img) setThumbs((old) => ({ ...old, [code]: img }));
      } catch {
        return;
      }
      if (tasks.length) handle = requestAnimationFrame(paint);
    };
    // Let the depth change start before reading back thumbnail pixels.
    handle = requestAnimationFrame(paint);
    return () => cancelAnimationFrame(handle);
  }, [pictures, s.operations]);
  const branch = level === 'molecule' && s.member && s.member.kind !== 'target';
  const focusedInput = level === 'molecule' && chosen?.smiles ? chosen.smiles : s.target?.smiles;
  const number = s.op ? s.operations.indexOf(s.op) + 1 : 0;
  const bundle = (retrieved?.key === sourceKey ? retrieved.bundle : undefined) ?? s.evidenceSource;
  const step = bundle?.steps.find((e) => e.reactionId === s.reaction?.reactionId);
  const smiles = level === 'molecule' || level === 'routes' ? chosen?.smiles : s.target?.smiles;
  const sum = useMemo(() => formula(smiles), [smiles]);
  const { model, error: conformerIssue } = useConformer(level === 'molecule' ? (smiles ?? '') : '');
  const atom = cursor.atom !== undefined ? model?.atoms[cursor.atom] : undefined;
  function describe(
    at: Cursor,
    context: typeof s,
    frame: typeof scene,
    detail: boolean,
    exploded: boolean,
  ): Exhibit {
    const { level } = at;
    const key = JSON.stringify([
      level,
      level === 'equipment' ? false : compact,
      level === 'overview' ? '' : at.project,
      level === 'overview' ? null : context.route?.id,
      level === 'overview' ? null : context.doc?.id,
      level === 'equipment' || level === 'evidence' ? context.op?.id : undefined,
      level === 'molecule' ? frame.items.find((it) => it.id === frame.selected)?.smiles : undefined,
      frame.offset,
    ]);
    return {
      key,
      level,
      items: frame.items,
      selected: frame.selected,
      wires: frame.wires,
      focus: detail,
      split: exploded,
      dark,
      atom: at.atom,
      part: at.level === 'equipment' ? highlightedPart : undefined,
      envelope,
    };
  }
  const exhibit = useMemo(
    () => describe(cursor, s, scene, focus, split),
    [cursor, s, scene, compact, focus, split, dark, envelope, highlightedPart],
  );
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 4200);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(
    () => () => {
      request.current?.abort();
    },
    [],
  );
  useEffect(() => {
    request.current?.abort();
    setBusy(false);
    setRetrieved(undefined);
  }, [sourceKey]);
  const move = useCallback(
    (to: Cursor, mode: 'go' | 'select' | 'back' = 'go') => {
      reverse.current = mode === 'back';
      if (mode === 'go' && JSON.stringify(cursor) !== JSON.stringify(to)) {
        stack.current.push({ cursor, split, editor, focus, part, frame: engine.current?.snapshot() });
      }
      setPanel(undefined);
      setFieldPath(undefined);
      setNotice('');
      setPart('');
      inspectedAtom.current = undefined;
      setFocus(false);
      if (to.level !== level) setSplit(to.level === 'equipment');
      setCursor(to);
    },
    [cursor, level, split, editor, focus, part],
  );
  useEffect(() => {
    if (!deferred || useSpaceTarget.getState().target !== deferred) return;
    const next = missionCursor(graph, deferred);
    if (next) {
      stack.current = [];
      move(next, 'select');
    } else setNotice('未找到这个研究任务的关联记录，请在推理历史中核对。');
    useSpaceTarget.getState().clear(deferred);
  }, [deferred, graph, move]);
  const priorLoading = useRef(loading);
  useEffect(() => {
    const complete = priorLoading.current && !loading;
    priorLoading.current = loading;
    if (!complete) return;
    const row = started.current
      ? graph.nodes.find((n) => n.kind === 'batch' && n.batchId === started.current)
      : undefined;
    started.current = undefined;
    if (row?.batch?.status === 'cancelled') {
      setNotice('本次推理已取消。');
      return;
    }
    if (modelError) {
      setNotice(modelError);
      return;
    }
    if (row?.batch?.status !== 'succeeded' || !row.result) return;
    if (row?.result && row.targetId === s.target?.id) {
      move(cursorFor(row, row.result.routes.length ? 'routes' : 'molecule'));
      if (!row.result.routes.length) setNotice('本次推理未返回候选，可调整目标或设置。');
    } else if (workspace.result) setNotice('推理完成，可在研究目录查看新批次。');
  }, [loading, modelError, graph, move, s.target, workspace.result]);
  function back() {
    if (panel) {
      setPanel(undefined);
      return;
    }
    if (part) {
      engine.current?.leavePart();
      setPart('');
      return;
    }
    if (focus) {
      if (inspectedAtom.current) {
        setCursor({ ...cursor, atom: inspectedAtom.current.previous });
        inspectedAtom.current = undefined;
      }
      setFocus(false);
      return;
    }
    let previous = stack.current.pop();
    while (previous) {
      const available =
        previous.editor === editor ? graph : buildSpace(workspace, workflow, { editor: previous.editor });
      if (available.byId.has(previous.cursor.project) || previous.cursor.project.startsWith(catalog)) {
        setEditor(previous.editor);
        move(previous.cursor, 'back');
        reverse.current = previous.frame ?? true;
        setPart(previous.part);
        setFocus(previous.focus);
        setSplit(previous.split);
        return;
      }
      previous = stack.current.pop();
    }
    if (level === 'overview') {
      engine.current?.control('home');
      return;
    }
    move({ ...cursor, level: level === 'equipment' ? 'lab' : 'overview', atom: undefined }, 'back');
  }
  function project(node: SpaceNode, enter = false) {
    const next = cursorFor(node, enter ? (node.kind === 'experiment' ? 'lab' : 'molecule') : 'overview');
    move(next, enter ? 'go' : 'select');
  }
  function selectRoute(node: SpaceNode) {
    move(
      { ...cursorFor(node, 'routes'), node: node.route?.nodes.find((n) => n.kind === 'target')?.id },
      level === 'routes' ? 'select' : 'go',
    );
  }
  function selectReaction(node: SpaceNode, where: SpaceLevel = 'routes') {
    move(
      {
        ...cursor,
        level: where,
        op: undefined,
        reaction: node.reactionId,
        node: node.reaction?.output,
        atom: undefined,
      },
      where === level ? 'select' : 'go',
    );
  }
  function selectOp(id: string, where: SpaceLevel = level === 'equipment' ? 'equipment' : 'lab') {
    move(
      { ...cursor, level: where, op: id, atom: undefined, node: undefined, reaction: undefined },
      level === where ? 'select' : 'go',
    );
  }
  function catalogView(id = gallery[0].id, where: SpaceLevel = 'lab') {
    move({ project: catalog + id, op: id, level: where });
  }
  function levelTo(to: SpaceLevel) {
    const destination = planLevel(to);
    if (typeof destination === 'function') destination();
    else move(destination);
  }
  function planLevel(to: SpaceLevel): Cursor | (() => void) {
    if (to === level) return () => command({ type: 'reset' });
    if (to === 'overview') {
      if (s.fromLibrary && !s.projects.some((n) => n.id === cursor.project))
        return cursorFor(s.projects.find((n) => !n.operation) ?? s.projects[0], 'overview');
      const n = s.draft && (isLab || (level === 'evidence' && cursor.op)) ? s.draft : (s.target ?? s.project);
      return n ? cursorFor(n, to) : entrance(graph, {});
    }
    if (to === 'lab' && !s.doc && !s.fromLibrary)
      return () => (s.route ? setPanel('link') : catalogView('ACT-REP-TASK'));
    if (to === 'routes' && !s.route) return () => setPanel('target');
    if (to === 'equipment' && !s.op)
      return () => (!s.route && !s.doc ? catalogView('ACT-REP-TASK', 'equipment') : setPanel('link'));
    if (to === 'molecule' && !s.target?.smiles) return () => setPanel('target');
    if (to === 'evidence' && !s.reaction && (!isLab || !s.op))
      return () => setNotice('请选择一条反应或实验操作，再查阅依据。');
    // A reaction can map to many instruments. Preserve the selected instance
    // between lab and detail, only reverse-map from a reaction view.
    const mapped = s.operations.filter(
      (n) => s.reaction && s.operationsById.get(n.id)?.reactionKey === s.reaction.id,
    );
    const sourceIsOp = isLab || (level === 'evidence' && !!cursor.op);
    const operation =
      to === 'lab' || to === 'equipment' ? (sourceIsOp ? s.op : (mapped[0] ?? s.op)) : undefined;
    if (!sourceIsOp && (to === 'lab' || to === 'equipment') && s.reaction && s.doc && !mapped.length) {
      return () => setPanel('link');
    }
    return {
      ...cursor,
      level: to,
      atom: undefined,
      op: operation?.id ?? (to === 'evidence' && isLab ? s.op?.id : undefined),
      node: to === 'molecule' || to === 'routes' ? (cursor.node ?? s.reaction?.reaction?.output) : undefined,
      reaction: to === 'routes' || to === 'evidence' ? s.reaction?.reactionId : undefined,
    };
  }
  function planForward(): Cursor | (() => void) {
    if (level === 'overview')
      return s.project
        ? cursorFor(s.project, s.project.kind === 'experiment' ? 'lab' : 'molecule')
        : () => setPanel('projects');
    if (level === 'molecule') return branch ? () => setPanel('target') : planLevel('routes');
    if (level === 'routes') {
      if (s.doc) return planLevel('lab');
      if (s.reaction && s.result?.source === 'api') return planLevel('evidence');
      return () => setPanel('link');
    }
    if (level === 'lab') return s.op ? planLevel('equipment') : () => setPanel('link');
    if (level === 'equipment') return planLevel('evidence');
    return () => setPanel('evidence');
  }
  const destination = planForward();
  function forward() {
    if (typeof destination === 'function') destination();
    else move(destination);
  }
  // Wheel travel is read-only. Use the object under the pointer, even when
  // another one is selected. Never dispatch an action that opens a modal,
  // starts inference, creates a draft, or adopts a route.
  function wheelDestination(direction: Direction, hit?: Aim): Destination | undefined {
    if (panel || busy || loading || useAssistant.getState().open || document.querySelector('[role=dialog]'))
      return;
    const prior = stack.current.at(-1);
    if (direction === 'out') {
      if (part) return { label: '设备全貌', go: back };
      if (focus) return { label: spaceLevels[level], go: back };
      if (prior) return { label: spaceLevels[prior.cursor.level], go: back };
      return;
    }
    if (!hit) return;
    const item = scene.items.find((it) => it.id === hit.id);
    if (!item) return;
    if (level === 'routes' && s.doc) {
      // A linked reaction may belong to a different object than the one in
      // the dock. Follow the hit's output, never the previous selection.
      const reaction = s.reactions.find((n) => n.reaction?.output === item.id);
      const op =
        reaction && s.operations.find((n) => s.operationsById.get(n.id)?.reactionKey === reaction.id);
      if (op)
        return {
          label: op.data.operationName,
          go: () =>
            move({
              ...cursor,
              level: 'lab',
              op: op.id,
              node: undefined,
              reaction: undefined,
              atom: undefined,
            }),
        };
    }
    if (level === 'overview' || level === 'routes' || level === 'lab') {
      return { label: item.title, go: () => pick(item.id, true) };
    }
    if (level === 'molecule' && !focus) {
      if (!branch && prior?.cursor.level !== 'routes' && s.route?.route?.nodes.length) {
        const route = planLevel('routes');
        if (typeof route !== 'function') return { label: spaceLevels.routes, go: () => move(route) };
      }
      const index = hit.atom;
      const target = index === undefined ? undefined : model?.atoms[index];
      if (target && index !== undefined)
        return {
          label: atomName(target, index),
          go: () => {
            inspectedAtom.current = { previous: cursor.atom };
            engine.current?.focusFromWheel();
            pick(item.id, true, index);
          },
        };
    }
    if (level === 'equipment') {
      const anchor = hit.anchor;
      if (!part && anchor)
        return {
          label: anchor.name,
          go: () => {
            engine.current?.inspect(anchor.index);
            setPart(anchor.name);
          },
        };
      if (s.reaction && step && typeof destination !== 'function')
        return { label: spaceLevels.evidence, go: () => move(destination) };
    }
  }
  function pick(id: string, enter: boolean, atomIndex?: number) {
    if (level === 'overview') {
      const selected = s.projects.find((p) => p.id === id);
      if (selected) project(selected, enter);
    } else if (level === 'routes') {
      const reaction = s.reactions.find((n) => n.reaction?.output === id);
      move(
        {
          ...cursor,
          level: enter ? 'molecule' : 'routes',
          node: id,
          reaction: reaction?.reactionId,
          atom: undefined,
        },
        enter ? 'go' : 'select',
      );
    } else if (isLab) {
      if (level === 'equipment' && enter) forward();
      else selectOp(id, enter ? 'equipment' : level);
    } else if (level === 'molecule' && typeof atomIndex === 'number') {
      setCursor({ ...cursor, atom: atomIndex });
      if (enter) setFocus(true);
    } else if (enter) forward();
  }
  function editDraft() {
    if (busy || loading) return '请等待当前任务完成。';
    const store = useWorkflow.getState();
    if (s.doc) {
      if (store.document.id !== s.doc.id) {
        const error = store.openDraft(s.doc.id);
        if (error) return error;
      }
      if (s.op?.id && useWorkflow.getState().document.nodes.some((n) => n.id === s.op?.id)) {
        useWorkflow.getState().select(s.op.id);
        const transfer = useContinuity.getState();
        if (transfer.destination?.draftId !== s.doc.id || transfer.destination.nodeId !== s.op.id)
          transfer.enter(s.doc.id, s.op.id);
      }
    }
    navigate('workflow');
  }
  function activateBatch() {
    if (!s.batch?.batchId || !s.result || loading) return false;
    const ws = useWorkspace.getState();
    if (ws.activeBatchId !== s.batch.batchId) ws.openBatch(s.batch.batchId);
    const live = useWorkspace.getState();
    return (
      live.activeBatchId === s.batch.batchId &&
      live.result?.id === s.result.id &&
      live.result.createdAt === s.result.createdAt
    );
  }
  function adopt() {
    if (!activateBatch() || !s.route?.routeId) {
      setNotice('批次已变化，请重新选择。');
      return;
    }
    useWorkspace.getState().selectRoute(s.route.routeId);
    if (useWorkspace.getState().selectedRouteId !== s.route.routeId) {
      setNotice('未能采用路线，请核对当前批次。');
      return;
    }
    setNotice('已采用当前路线，可选择实验或新建草稿。');
  }
  function infer(input: MoleculeInput, source: 'demo' | 'remote' | 'local') {
    if (loading) return;
    try {
      const valid = validateInput(input);
      setEditor(valid);
      const g = buildSpace(workspace, workflow, { editor: valid });
      const target = g.nodes.find((n) => n.editor);
      if (!target) throw Error('无法读取目标分子。');
      move(cursorFor(target, 'molecule'));
      const ws = useWorkspace.getState();
      if (source === 'local' && (ws.options.maxRoutes > 12 || ws.options.maxSteps > 12))
        ws.setOptions({
          maxRoutes: Math.min(12, ws.options.maxRoutes),
          maxSteps: Math.min(12, ws.options.maxSteps),
        });
      void ws.runInference(valid, source);
      started.current = useWorkspace.getState().history.find((n) => n.status === 'running')?.id;
    } catch (e) {
      setNotice(errorText(e));
    }
  }
  function observe(input: MoleculeInput) {
    try {
      const valid = validateInput(input);
      const node = buildSpace(workspace, workflow, { editor: valid }).nodes.find((n) => n.editor);
      if (!node) throw Error('结构无效，请检查 SMILES。');
      setEditor(valid);
      move(cursorFor(node, 'molecule'));
    } catch (e) {
      setNotice(errorText(e));
    }
  }
  function mission() {
    const target = focusedInput;
    const goal = planGoal(
      '研究当前分子，完成实验规划',
      target,
      true,
      intranetRouteEnabled() ? 'intranet' : 'local',
    );
    if (!target || !goal || 'error' in goal) {
      setNotice('请先选择一个有效的目标分子。');
      return;
    }
    useMission.getState().show(goal);
  }
  async function evidence() {
    if (!s.result || !s.route?.route || s.result.source !== 'api' || !s.reaction || busy) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    try {
      const data = await retrieveEvidence(s.result, s.route.route, controller.signal);
      if (controller.signal.aborted) return;
      setRetrieved({ key: sourceKey, bundle: data });
    } catch (e) {
      if (!controller.signal.aborted) setNotice(errorText(e));
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  function create(kind: 'empty' | 'review' | 'library' | 'device') {
    try {
      const store = useWorkflow.getState();
      if (loading || store.hasUnsavedChanges) throw Error('请先完成推理或保存当前改动。');
      let link;
      if (kind !== 'device' && s.route && !(kind === 'library' && panel === 'projects')) {
        if (!s.route.adopted || !s.route.route || !s.batch?.batch || !activateBatch())
          throw Error('请先采用这条路线。');
        const saved = useWorkspace.getState().history.find((b) => b.id === s.batch!.batchId);
        link = saved && routeLinkFor(s.route.route, saved);
        if (!link) throw Error('路线关联已变化，请核对采用记录。');
      }
      if (kind === 'library') {
        if (link && s.route?.routeId) openRoute(s.route.routeId);
        else navigate('workflow');
        showLibrary(link ? 'routes' : 'workflow');
        return;
      }
      let error: string | null;
      if (kind === 'device' && s.fromLibrary && s.op) {
        const op = createOperationNode(s.op.data.operationCode, { x: 36, y: 72 });
        const group = createPlatformNode(op.data.platformId, { x: 150, y: 108 });
        op.parentId = group.id;
        op.extent = 'parent';
        const doc = { ...emptyWorkflow(s.op.data.operationName + ' · 实验草稿'), nodes: [group, op] };
        error = store.importExperiment(emptyExperiment(doc));
      } else if (kind === 'review' && s.route?.route && s.result?.source === 'api' && link) {
        const sheet = proposal(s.result, s.route.route);
        const doc = bundle ? attachEvidence(sheet, bundle) : sheet;
        error = store.importExperiment(emptyExperiment({ ...doc, route: link }));
      } else error = store.createDraft(link ?? undefined);
      if (error) throw Error(error);
      if (kind === 'empty') navigate('workflow');
      else {
        const doc = useWorkflow.getState().document;
        const next = buildSpace(useWorkspace.getState(), useWorkflow.getState(), { editor }).nodes.find(
          (n) => n.kind === 'experiment' && n.draftId === doc.id,
        );
        if (next) move(cursorFor(next, 'lab'));
      }
    } catch (e) {
      setPanel(undefined);
      setNotice(errorText(e));
    }
  }
  function command(cmd: SpaceCommand): void | string | null {
    switch (cmd.type) {
      case 'back':
        back();
        return;
      case 'level':
        levelTo(cmd.level);
        return;
      case 'reset':
        inspectedAtom.current = undefined;
        engine.current?.control('home');
        setPart('');
        setFocus(false);
        return;
      case 'focus':
        if (level === 'lab' && s.op) levelTo('equipment');
        else setFocus(true);
        return;
      case 'split':
      case 'merge':
        setSplit(cmd.type === 'split');
        return;
      case 'project': {
        const p = s.projects.find((n) => n.id === cmd.id);
        if (p) project(p);
        else return '项目已变化';
        return;
      }
      case 'route': {
        const n = s.routes.find((r) => r.routeId === cmd.id);
        if (n) selectRoute(n);
        else return '路线已变化';
        return;
      }
      case 'operation':
        selectOp(cmd.id, level === 'equipment' ? 'equipment' : 'lab');
        return;
      case 'reaction': {
        const n = s.reactions.find((r) => r.reactionId === cmd.id);
        if (n) selectReaction(n);
        else return '反应已变化';
        return;
      }
      case 'molecule':
        move({ ...cursor, level: 'molecule', node: cmd.id, atom: undefined, op: undefined });
        return;
      case 'editDraft':
        return editDraft();
    }
  }
  const title =
    level === 'overview'
      ? '研究全景'
      : level === 'molecule'
        ? chosen?.title
        : level === 'routes'
          ? s.route?.label
          : level === 'lab'
            ? s.fromLibrary
              ? '仪器图鉴'
              : s.doc?.name
            : level === 'equipment'
              ? s.op?.data.operationName
              : (s.reaction?.label ?? s.op?.data.operationName);
  const guide =
    level === 'overview'
      ? [
          graph.counts.target + ' 个目标',
          graph.counts.route + ' 条路线',
          graph.counts.experiment + ' 份实验',
        ].join('   /   ')
      : level === 'molecule'
        ? [sum, model ? model.atoms.length + ' 原子 · ' + model.bonds.length + ' 键' : '计算构象']
            .filter(Boolean)
            .join('   /   ')
        : level === 'routes'
          ? s.route?.route
            ? [
                s.result?.source === 'demo'
                  ? '内置演示'
                  : s.result?.routeProvider === 'intranet'
                    ? '内网预测'
                    : '模型预测',
                s.route?.route?.steps + ' 步',
                s.route.adopted ? '已采用' : '预览',
              ].join('   /   ')
            : '关联快照 · 无完整模型图'
          : level === 'lab'
            ? (s.fromLibrary
                ? '设备预览 · 未写入草稿'
                : s.doc?.accs
                  ? 'ACCS · 本地副本'
                  : review
                    ? '结构评审 · 模型预测'
                    : '本地实验') +
              '   /   ' +
              s.operations.length +
              ' 项'
            : level === 'equipment'
              ? (s.op ? platformById(s.op.data.platformId)?.name : '') +
                '   /   ' +
                (s.fromLibrary ? '设备预览' : review ? '结构评审' : '三维示意')
              : step
                ? step.papers.length + ' 篇论文 · ' + step.patents.length + ' 件专利'
                : '证据状态';
  function formForDevice(): Extract<ToolPage, { view: 'workflow' }> | undefined {
    if (!device || !canEdit || detail.blocked || !s.doc || busy || loading) return;
    const doc = s.doc,
      nodeId = device.id;
    return {
      view: 'workflow',
      name: doc.name,
      document: doc,
      selected: nodeId,
      step: 2,
      scene: true,
      stocks,
      form: {
        metadata,
        gallery: false,
        submit: (expected, edit) => {
          const store = useWorkflow.getState();
          if (
            doc !== store.document ||
            doc !== expected.document ||
            (edit.kind !== 'save' && (edit.kind !== 'parameters' || edit.nodeId !== nodeId)) ||
            useContinuity.getState().handoff?.document.id === doc.id
          )
            return '当前草稿有变动，请重新核对。';
          store.select(nodeId);
          return store.submitReviewed(expected, edit);
        },
      },
      locate: (id, path) => {
        if (path && id === nodeId) useContinuity.getState().point(doc.id, nodeId, path);
      },
      gotoStep: () => {},
      apply: () => '请前往实验编排查看模板。',
      back,
    };
  }
  const formPage = formForDevice();
  useAssistantPage({
    formPage,
    view: 'space',
    name: title || '科研空间',
    level,
    apply: command,
    availableLevels: s.available,
    projects: s.projects.map((n) => ({ id: n.id, name: n.label })),
    projectId: cursor.project,
    smiles,
    atom: atom && cursor.atom !== undefined ? { index: cursor.atom, element: atom.element } : undefined,
    formula: sum,
    batchId: s.batch?.batchId,
    result: s.result,
    routeId: s.route?.routeId,
    adoptedRouteId: s.batch?.batch?.adoptedRouteId ?? undefined,
    document: s.doc,
    nodeId: s.member?.id,
    operationId: isLab || cursor.op ? s.op?.id : undefined,
    operations: s.fromLibrary
      ? s.operations.map((op) => {
          const item = OPERATIONS.find((o) => o.code === op.data.operationCode);
          return item ? { ...op, data: { ...op.data, fields: item.fields, parameters: item.defaults } } : op;
        })
      : s.operations,
    reactionId: s.reaction?.reactionId,
    bundle,
    split,
  });
  const shortcuts = useRef({ back, forward, apply: command });
  shortcuts.current = { back, forward, apply: command };
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if(useLens.getState().request)return;
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        document.querySelector('[role=dialog]') ||
        useAssistant.getState().open
      )
        return;
      const t = e.target as HTMLElement;
      if (t.closest('input,textarea,select,[contenteditable=true]')) return;
      if (e.repeat && (e.key === 'Enter' || e.key === 'Escape')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        if (full) setFull(false);
        else shortcuts.current.back();
      } else if (e.code === 'Space' && !t.closest('button')) {
        e.preventDefault();
        askField.current?.focus();
      } else if (e.key === 'Enter' && !t.closest('button')) {
        e.preventDefault();
        shortcuts.current.forward();
      } else if (e.key === 'Home') {
        e.preventDefault();
        shortcuts.current.apply({ type: 'reset' });
      } else if (e.key === '+' || e.key === '-') {
        e.preventDefault();
        engine.current?.control(e.key === '+' ? 'closer' : 'farther');
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [full]);
  const actions = {
    move,
    saveEvidence: () => {
      if (!s.doc || !bundle) return;
      const error = useWorkflow.getState().saveEvidence(s.doc, bundle);
      setPanel(undefined);
      setNotice(error ?? '证据已保存到当前评审草稿，可在实验编排中撤销。');
      if (!error) setRetrieved(undefined);
    },
    design: (smiles: string) => {
      if (loading) return;
      design(smiles);
    },
    selectRoute,
    selectReaction,
    selectOp,
    project,
    catalogView,
    levelTo,
    create,
    infer,
    observe,
    adopt,
    evidence,
    mission,
    editDraft: () => {
      const msg = editDraft();
      if (msg) {
        setPanel(undefined);
        setNotice(msg);
      }
    },
    show: setPanel,
    notice: setNotice,
    explore: () => {
      if (s.batch?.batchId) explore(s.batch.batchId);
    },
    routes: () => {
      if (activateBatch()) openRoute(s.route?.routeId);
      else setNotice('此来源缺少可用的推理记录。');
    },
    navigate,
  };
  const next =
    level === 'overview'
      ? s.project?.kind === 'target'
        ? '探索分子'
        : s.fromLibrary
          ? '打开仪器图鉴'
          : '进入实验'
      : level === 'molecule'
        ? branch
          ? '从此分子继续'
          : s.route
            ? '展开路线'
            : '推理路线'
        : level === 'routes'
          ? s.doc
            ? '进入实验'
            : s.reaction && s.result?.source === 'api'
              ? '查看证据'
              : '关联实验'
          : level === 'lab'
            ? s.op
              ? review
                ? '聚焦结构'
                : '聚焦设备'
              : '编辑实验'
            : level === 'equipment'
              ? '查看依据'
              : '查阅来源';
  const canSplit = isLab && !!s.op && !review;
  const strip =
    level === 'equipment'
      ? s.operations.map((n, i) => ({
          id: n.id,
          title: n.data.operationName,
          index: i + 1,
          caption: n.data.operationCode,
        }))
      : scene.all;
  const secondary =
    level === 'overview'
      ? '研究目录'
      : level === 'molecule'
        ? '更换目标'
        : level === 'routes'
          ? '路线与反应'
          : level === 'lab'
            ? '操作列表'
            : level === 'equipment'
              ? '操作参数'
              : '证据详情';
  const selectedText =
    atom && cursor.atom !== undefined
      ? atomName(atom, cursor.atom)
      : level === 'overview'
        ? (s.fromLibrary ? '设备库 · ' : '') + (chosen?.title ?? '选择项目')
        : level === 'molecule'
          ? sum
          : level === 'routes'
            ? (s.reaction?.label ?? chosen?.title)
            : level === 'lab'
              ? (s.op?.data.operationName ?? '尚无操作')
              : level === 'equipment'
                ? (s.linked?.detail ?? s.op?.data.operationName)
                : (step?.topic ?? '未关联有效依据');
  const openSecondary = () =>
    setPanel(
      (
        {
          overview: 'projects',
          molecule: 'target',
          routes: 'routes',
          lab: 'projects',
          equipment: 'parameters',
          evidence: 'evidence',
        } as const
      )[level],
    );
  function openField(path: string) {
    if (!device || !s.doc) return;
    useContinuity.getState().point(s.doc.id, device.id, path);
    setFieldPath(path);
    setPanel('parameters');
  }
  const nextPage = (delta: number) => {
    const i = strip.findIndex((it) => it.id === scene.selected),
      row = strip[(i + delta + strip.length) % strip.length];
    if (row) pick(row.id, false);
  };
  const follow = useRef(nextPage);
  follow.current = nextPage;
  useEffect(() => {
    function keyboard(e: KeyboardEvent) {
      if (
        e.target !== root.current?.querySelector('canvas') ||
        e.defaultPrevented ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey
      )
        return;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        follow.current(e.key === 'ArrowLeft' ? -1 : 1);
      }
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        if (e.repeat) return;
        if (e.key === 'ArrowUp') shortcuts.current.forward();
        else shortcuts.current.back();
      }
    }
    window.addEventListener('keydown', keyboard);
    return () => window.removeEventListener('keydown', keyboard);
  }, []);
  const searchLabel =
    level === 'overview'
      ? '有哪些研究项目？'
      : level === 'equipment'
        ? '说明当前设备'
        : level === 'routes'
          ? '比较候选路线'
          : level === 'evidence'
            ? '哪些反应缺少依据？'
            : level === 'lab'
              ? '列出实验操作'
              : '解读当前分子';
  useEffect(() => {
    const el = root.current?.querySelector<HTMLElement>('.rs-strip [aria-pressed=true]');
    if (!el) return;
    const parent = el.parentElement!;
    const center = () => {
      parent.scrollLeft = el.offsetLeft - parent.clientWidth / 2 + el.offsetWidth / 2;
    };
    center();
    const observer = new ResizeObserver(center);
    observer.observe(parent);
    return () => observer.disconnect();
  }, [level, scene.selected, compact]);
  return (
    <section
      ref={root}
      className={'research-space' + (full ? ' rs-full' : '')}
      aria-label="科研空间"
      data-level={level}
      data-photos={pictures || undefined}
      data-device={canEdit || undefined}
      data-part={part || undefined}
    >
      <div className="rs-grid" />
      <nav aria-label="空间层级" className="rs-levels">
        <button
          className="rs-icon"
          title="返回上一层 · Esc"
          aria-label="返回上一层"
          onClick={back}
          disabled={!stack.current.length && level === 'overview' && !focus}
        >
          <ArrowLeft />
        </button>
        {levels.map((l, i) => {
          const Icon = glyphs[l];
          return (
            <button
              key={l}
              aria-current={level === l ? 'step' : undefined}
              data-related={s.available.includes(l)}
              onClick={() => levelTo(l)}
              aria-label={spaceLevels[l]}
              title={spaceLevels[l]}
            >
              <Icon />
              <span>{spaceLevels[l]}</span>
              <small>{num(i + 1)}</small>
            </button>
          );
        })}
      </nav>
      <div className="rs-titles">
        <div className="rs-eyebrow">
          <i /> {english[level]} <span> / {num(levels.indexOf(level) + 1)}</span>
        </div>
        <h1 key={title} title={title} data-long={(title?.length ?? 0) > 13}>
          {title || spaceLevels[level]}
        </h1>
        <p>
          {guide}
          {scene.all.length > scene.items.length && (
            <span>
              {' '}
              ·{' '}
              {scene.items.length === 1
                ? scene.offset + 1
                : scene.offset + 1 + '–' + (scene.offset + scene.items.length)}{' '}
              / {scene.all.length}
            </span>
          )}
        </p>
        <div className="rs-subactions">
          <button
            aria-label={secondary}
            onClick={() => {
              setFieldPath(undefined);
              openSecondary();
            }}
          >
            <SlidersHorizontal />
            {detail.staged && level === 'equipment' ? '操作参数 · 暂存' : secondary}
          </button>
          {level === 'overview' && (
            <button onClick={() => setPanel('target')}>
              <Plus />
              新目标
            </button>
          )}
          {(level==='overview'||level==='molecule')&&<button className="rs-inspect-history rs-multi" aria-label="多分支研究" onClick={()=>{setFull(false);openStudy({target:focusedInput})}}><GitBranch/>多分支研究</button>}
          {level==='overview' && <button className="rs-inspect-history rs-multi" onClick={()=>{setFull(false);openLens({frontier:true})}}><FrontierIcon/>自主发现</button>}
          {level==='overview' && <button className="rs-inspect-history" onClick={()=>{setFull(false);openLens({station:true})}}><StationIcon/>服务器值守</button>}
          {level==='overview' && <button className="rs-inspect-history" onClick={()=>{setFull(false);openLens({timeline:true,batchId:s.batch?.batchId})}}><History/>科研时间轴</button>}
          {(level==='routes' || level==='evidence') && !!s.result?.routes.length && <button className="rs-inspect-history" onClick={()=>{
            setFull(false);
            const active=s.route?.routeId;
            const adopted=s.batch?.batch?.adoptedRouteId;
            openLens({batchId:s.batch?.batchId,baseId:adopted || active,candidateId:adopted && active!==adopted?active:undefined,
              mode:level==='evidence'?'evidence':'overlay', evidence:bundle});
          }}><GitCompare/>三维对比</button>}
          {level === 'molecule' && (
            <button onClick={mission}>
              <Orbit />
              自主研究
            </button>
          )}
          {level === 'routes' && (
            <button onClick={() => setPanel('link')}>
              <FlaskConical />
              关联实验
            </button>
          )}
          {level === 'lab' && !s.fromLibrary && (
            <button onClick={actions.editDraft}>
              <ArrowUpRight />
              编辑草稿
            </button>
          )}
          {s.fromLibrary && isLab && (
            <button onClick={() => create('device')}>
              <Plus />
              新建实验
            </button>
          )}
          {level === 'equipment' && !s.fromLibrary && (
            <button onClick={actions.editDraft}>
              <ArrowUpRight />
              编辑操作
            </button>
          )}
          {formPage && (
            <button
              className="rs-device-assist"
              onClick={() => {
                setFull(false);
                useAssistant.getState().showForm();
              }}
              disabled={formOpen}
              aria-label="智能填参"
            >
              <Sparkles />
              {formOpen ? '正在核对' : '智能填参'}
            </button>
          )}
        </div>
        {level === 'routes' && s.routes.length > 1 && (
          <div className="rs-candidates" aria-label="路线预览">
            {s.routes.slice(0, 5).map((r, i) => (
              <button
                key={r.id}
                aria-pressed={s.route?.id === r.id}
                onClick={() => selectRoute(r)}
                title={r.label}
              >
                路线 {num(i + 1)}
              </button>
            ))}
          </div>
        )}
        {level==='routes' && s.route?.route && s.result && s.batch?.batch && s.batch.batch.adoptedRouteId && s.route.route.id!==s.batch.batch.adoptedRouteId && s.result.routes.filter(r=>r.id===s.batch!.batch!.adoptedRouteId).map(base=>
          <RouteNotice key={base.id} compact batchId={s.batch!.batch!.id} base={base} candidate={s.route!.route!}/>
        )}
      </div>
      <div className="rs-tools">
        <button aria-label="项目与批次" title="项目与批次" onClick={() => setPanel('projects')}>
          <Database />
        </button>
        <button aria-label="复位视角" title="复位视角 · Home" onClick={() => command({ type: 'reset' })}>
          <RotateCcw />
        </button>
        <button aria-label="俯视" title="俯视" onClick={() => engine.current?.control('top')}>
          <Move3d />
        </button>
        <button aria-label="拉远" title="拉远" onClick={() => engine.current?.control('farther')}>
          <Minus />
        </button>
        <span className="rs-magnification" ref={zoomDisplay} title="当前视角倍率">
          1.00×
        </span>
        <button aria-label="拉近" title="拉近" onClick={() => engine.current?.control('closer')}>
          <Plus />
        </button>
        <button
          aria-label="自动环绕"
          title="自动环绕"
          aria-pressed={spin}
          onClick={() => engine.current?.control('spin')}
        >
          <Orbit />
        </button>
        <button
          aria-label={full ? '退出沉浸' : '沉浸视图'}
          title={full ? '退出沉浸' : '沉浸视图'}
          onClick={() => setFull(!full)}
        >
          {full ? <Minimize2 /> : <Maximize2 />}
        </button>
      </div>
      <div className="rs-field">
        <Viewport
          engine={engine}
          exhibit={exhibit}
          back={reverse}
          pick={pick}
          zoomDisplay={zoomDisplay}
          onSpin={setSpin}
          destination={wheelDestination}
          onAnchor={setPart}
          tags={canEdit ? detail.tags : undefined}
        />
        {!scene.items.length && (
          <div className="rs-void">
            <FlaskConical />
            <strong>等待添加操作</strong>
            <button onClick={actions.editDraft}>到实验编排添加设备</button>
          </div>
        )}
      </div>
      <div className="rs-object-tools">
        {level === 'molecule' && !!model && model.atoms.length <= 300 && (
          <button
            aria-pressed={envelope}
            onClick={() => setEnvelope(!envelope)}
            title="根据球棍构象绘制的几何轮廓，仅用于观察形状"
          >
            <Layers3 />
            几何包络
          </button>
        )}
        {canSplit && (
          <button
            aria-pressed={split}
            onClick={() => {
              if (part) command({ type: 'reset' });
              setSplit(!split);
            }}
          >
            <Layers3 />
            {split ? '合并层级' : '拆分层级'}
          </button>
        )}
        {!!chosen && (
          <button
            aria-pressed={focus}
            onClick={() => {
              if (part) back();
              else if (focus) back();
              else setFocus(true);
            }}
          >
            <Focus />
            {focus || part ? '还原全景' : '聚焦'}
          </button>
        )}
        {level === 'overview' && (
          <button onClick={() => catalogView('ACT-REP-TASK')}>
            <Box />
            仪器图鉴
          </button>
        )}
        {level === 'molecule' && (
          <button onClick={() => setPanel('design')}>
            <ArrowUpRight />
            送往画布
          </button>
        )}
        {level === 'routes' && s.route?.route && (
          <button onClick={actions.routes}>
            <GitBranch />
            路线探索
          </button>
        )}
      </div>
      {canEdit && (
        <aside className="rs-device-readout" aria-label="设备参数联动">
          <div>
            <small>操作 {num(number)}</small>
            <span data-pending={detail.changed > 0 || !!detail.staged}>
              {detail.staged
                ? '手动暂存'
                : detail.changed
                  ? detail.changed + ' 项待确认'
                  : pending
                    ? pending + ' 项待核对'
                    : '本地草稿'}
            </span>
          </div>
          <strong>{part || '操作参数'}</strong>
          <div className="rs-live-fields">
            {detail.rows.map((row) => (
              <button
                type="button"
                key={row.id}
                onClick={() => openField(row.id)}
                aria-label={'编辑参数 ' + row.label}
                data-field={row.id}
                data-changed={row.changed}
                title={row.label + ' · ' + row.value}
              >
                <span>{row.label.split(' / ').at(-1)}</span>
                <b>
                  {row.changed && <del>{row.shortBefore}</del>}
                  {row.value}
                </b>
                <ChevronRight />
              </button>
            ))}
          </div>
          <button
            className="rs-live-more"
            onClick={() => {
              setFieldPath(undefined);
              openSecondary();
            }}
            aria-label="展开操作参数"
          >
            {detail.staged ? '继续编辑' : '全部参数'} · {detail.fields.length}
            <ArrowUpRight />
          </button>
        </aside>
      )}
      {((level === 'equipment' && !canEdit) ||
        level === 'evidence' ||
        (level === 'molecule' && (atom || model?.ambiguous || conformerIssue))) && (
        <aside className="rs-callout">
          <span>
            {level === 'evidence'
              ? '来源核对'
              : level === 'equipment'
                ? review
                  ? '反应与结构'
                  : '操作 ' + num(number)
                : '构象观察'}
          </span>
          <strong>
            {level === 'evidence'
              ? step
                ? step.papers.length + ' 篇论文 / ' + step.patents.length + ' 件专利'
                : '尚无可用来源'
              : level === 'equipment'
                ? part ||
                  (s.fromLibrary
                    ? '图鉴 · ' + fields + ' 项参数'
                    : pending
                      ? pending + ' 项待确认'
                      : (s.linked?.reaction?.name ?? '未映射反应'))
                : selectedText}
          </strong>
          <small>
            {level === 'molecule'
              ? conformerIssue ||
                (model?.ambiguous ? '未指定的立体构型仅为一种示意' : '计算构象 · 悬停其他原子测距')
              : level === 'equipment'
                ? review
                  ? '结构评审 · 未分配设备'
                  : part
                    ? '部件特写 · 点击还原全景返回'
                    : '点选标注可查看部件特写'
                : step
                  ? '文献与专利需独立复核'
                  : '关联反应后可追溯来源'}
          </small>
          {level === 'molecule' && atom && model && cursor.atom !== undefined && (
            <AtomInspector
              model={model}
              index={cursor.atom}
              onSelect={(atom) => {
                setCursor({ ...cursor, atom });
                setFocus(true);
              }}
            />
          )}
          {level === 'evidence' && step?.papers[0] && (
            <small className="rs-lead-paper">{step.papers[0].title}</small>
          )}
          {level === 'evidence' && !step && s.result?.source === 'api' && s.reaction && (
            <button disabled={busy} onClick={evidence}>
              {busy ? '正在检索…' : '检索依据'}
              <BookOpen />
            </button>
          )}
          {level !== 'molecule' && (
            <button onClick={openSecondary} aria-label={'展开' + secondary}>
              {secondary}
              <ArrowUpRight />
            </button>
          )}
        </aside>
      )}
      {(level === 'routes' || level === 'equipment' || level === 'lab') && (
        <Connections context={s} level={level} selected={scene.selected} pick={(id) => pick(id, false)} />
      )}
      <div className="rs-status" role="status">
        {loading ? (
          <>
            <i />
            推理中 · 保留当前视角
            <button onClick={() => useWorkspace.getState().cancelInference()}>取消推理</button>
          </>
        ) : (
          notice || ''
        )}
      </div>
      <div className="rs-bottom">
        {strip.length > 1 && (
          <div className="rs-strip-wrap">
            <button className="rs-icon" aria-label="上一个对象" onClick={() => nextPage(-1)}>
              <ChevronLeft />
            </button>
            <div className={pictures ? 'rs-strip with-photos' : 'rs-strip'}>
              {strip.map((row) => (
                <button
                  key={row.id}
                  onClick={() => pick(row.id, scene.selected === row.id && level !== 'equipment')}
                  aria-pressed={scene.selected === row.id}
                  title={row.caption}
                >
                  {pictures && (
                    <div className="rs-stamp">
                      {thumbs[s.operations[row.index - 1]?.data.operationCode] ? (
                        <img src={thumbs[s.operations[row.index - 1]?.data.operationCode]} alt="" />
                      ) : (
                        <Box />
                      )}
                    </div>
                  )}
                  <b>{num(row.index)}</b>
                  <span>{row.title}</span>
                </button>
              ))}
            </div>
            <button className="rs-icon" aria-label="下一个对象" onClick={() => nextPage(1)}>
              <ChevronRight />
            </button>
          </div>
        )}
        <div className="rs-dock">
          <div className="rs-identity">
            <span>{level === 'overview' ? '当前选择' : spaceLevels[level]}</span>
            <strong title={selectedText}>{selectedText}</strong>
          </div>
          <button
            type="button"
            className="rs-go"
            onClick={(e) => {
              if (e.detail > 1) return;
              if (level === 'lab' && !s.op) actions.editDraft();
              else forward();
            }}
            onKeyDown={(e) => {
              if (e.repeat && (e.key === 'Enter' || e.key === ' ')) e.preventDefault();
            }}
          >
            {next}
            <ArrowRight />
          </button>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (full) setFull(false);
              const agent = useAssistant.getState();
              if (text.trim()) agent.ask(text.trim());
              else agent.show(searchLabel);
              setText('');
            }}
          >
            <Sparkles />
            <input
              ref={askField}
              aria-label="向空间助理提问"
              maxLength={2000}
              placeholder={searchLabel}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <button aria-label="发送给研究助理" type="submit">
              <Send />
            </button>
          </form>
        </div>
        <div className="rs-foot">
          <span>
            <Compass /> 对准对象滚动缩放 · 到边界停一下，再同向滚动进入或返回 · Esc 返回
          </span>
          <button onClick={() => setPanel('help')}>空间操作指南</button>
        </div>
      </div>
      <Panels
        fieldPath={fieldPath}
        currentSmiles={focusedInput}
        panel={panel}
        s={s}
        cursor={cursor}
        graph={graph}
        actions={actions}
        bundle={bundle}
        step={step}
        busy={busy}
        loading={loading}
      />
    </section>
  );
}
