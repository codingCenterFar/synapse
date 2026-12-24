import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { GitBranch, LoaderCircle } from 'lucide-react';
import { useLens, lensHash } from './research-lens/launch';
import { travel } from './components/workspaceTravel';
import { InferenceProgress } from './components/InferenceProgress';
import { currentView, StudioHeader, type View } from './components/StudioHeader';
import { useWorkspace } from './store/useWorkspace';
import { routeLinkFor } from './workflow/route-link';
import type { WorkflowRouteLink } from './workflow/types';
import type { SpaceEntry } from './research-space/context';
import type { MoleculeInput } from './types';
import type { Session } from './scenarios/sources';
import type { Target } from './scenarios/engine';
import type { OpenScenario } from './assistant/actions';
import { useAssistant } from './assistant/bridge';
import './assistant/entry.css';
import './research-lens/entry.css';
import { useMission } from './assistant/mission/launch';
import { LoopSignal } from './parallel/LoopSignal';
import { useLibrary, hideLibrary } from './enterprise/launch';

const MoleculeDesigner = lazy(() =>
  import('./components/MoleculeDesigner').then((m) => ({ default: m.MoleculeDesigner })),
);
const SeminarDesk=lazy(()=>import('./seminar/SeminarDesk'));
const Frontier = lazy(() => import('./frontier/Frontier'));
const Station = lazy(() => import('./parallel/Station'));
const ParallelStudio = lazy(() => import('./parallel/ParallelStudio'));
const ResearchLens = lazy(() => import('./research-lens/ResearchLens'));
const ResearchSpace = lazy(() => import('./research-space/ResearchSpace'));
const RouteExplorer = lazy(() => import('./components/RouteExplorer'));
const RouteHandoff = lazy(() => import('./components/RouteHandoff'));
const ExperimentWizard = lazy(async () => {
  const [wizard, { prepareLabPreview }] = await Promise.all([
    import('./components/ExperimentWizard'),
    import('./enterprise/local-preview'),
  ]);
  await prepareLabPreview();
  return wizard;
});
const ScenarioStudio = lazy(() => import('./scenarios/ScenarioStudio'));
const MissionStudio = lazy(() => import('./assistant/mission/MissionStudio'));
const AssistantDock = lazy(() => import('./assistant/AssistantDock'));

function PanelLoading() {
  return (
    <div className="panel-loading" role="status">
      <LoaderCircle size={22} className="spin" />
      正在准备工作区…
    </div>
  );
}

interface RouteStageProps {
  navigate: (next: View) => void;
  sourceRoute?: string;
  onExplore: (id: string) => void;
}

function RouteStage({ navigate, sourceRoute, onExplore }: RouteStageProps) {
  const result = useWorkspace((state) => state.result);
  const batch = useWorkspace((state) => state.history.find((item) => item.id === state.activeBatchId));
  const selectedId = useWorkspace((state) => state.selectedRouteId);
  const selectRoute = useWorkspace((state) => state.selectRoute);
  const loading = useWorkspace((state) => state.step === 'loading');
  const back = () => navigate('editor');

  if (loading) return <InferenceProgress onCancel={back} />;
  if (!result) {
    return (
      <section className="empty-workspace surface">
        <GitBranch size={32} />
        <h2>还没有候选路线</h2>
        <p>先绘制目标分子或输入 SMILES，完成推理后在这里比较路线。</p>
        <button className="button primary" onClick={back}>
          定义目标分子
        </button>
      </section>
    );
  }

  const selected = result.routes.find((route) => route.id === selectedId);
  const link = selected && batch ? routeLinkFor(selected, batch) : null;
  const createReview = result.source === 'api' && !!(result.model?.stock || selected?.model);
  const createExperiment = async () => {
    try {
      if (!link || !batch) return '请先采用一条路线。';
      const [{ useWorkflow }, { emptyExperiment }, review] = await Promise.all([
        import('./workflow/store'),
        import('./workflow/experiment'),
        createReview ? import('./assistant/mission/proposal') : Promise.resolve(null),
      ]);
      let reviewed;
      if (review && selected) {
        const [{ retrieveEvidence }, { attachEvidence }] = await Promise.all([
          import('./evidence/client'),
          import('./evidence/record'),
        ]);
        const controller = new AbortController();
        const stop = () => controller.abort();
        const unsubscribe = useWorkspace.subscribe((s) => {
          if (s.activeBatchId !== batch.id || s.selectedRouteId !== link.routeId || s.step === 'loading')
            stop();
        });
        window.addEventListener('hashchange', stop);
        try {
          const doc = review.proposal(result, selected);
          const bundle = await retrieveEvidence(result, selected, controller.signal);
          controller.signal.throwIfAborted();
          reviewed = attachEvidence(doc, bundle);
        } finally {
          unsubscribe();
          window.removeEventListener('hashchange', stop);
        }
      }
      const current = useWorkspace.getState();
      if (current.activeBatchId !== batch.id || current.selectedRouteId !== link.routeId)
        return '批次或路线已变化，请重新确认。';
      if (currentView() !== 'routes' || current.result !== result || current.step === 'loading')
        return '当前批次已变化，请重新确认。';
      const message = reviewed
        ? useWorkflow.getState().importExperiment(emptyExperiment({ ...reviewed, route: link }))
        : useWorkflow.getState().createDraft(link);
      if (!message) navigate('workflow');
      return message;
    } catch (error) {
      return error instanceof Error ? error.message : '创建草稿失败。';
    }
  };
  return (
    <RouteExplorer
      key={batch?.id}
      result={result}
      batchId={batch?.id ?? ''}
      createExperiment={createExperiment}
      sourceRoute={sourceRoute}
      strategy={batch?.options.strategy}
      selectedRouteId={selectedId}
      onSelect={selectRoute}
      onBack={back}
      onExplore={batch ? () => onExplore(batch.id) : undefined}
      handoff={
        link && (
          <Suspense fallback={<span role="status">正在读取实验草稿…</span>}>
            <RouteHandoff
              key={link.routeId}
              route={link}
              createReview={createReview ? createExperiment : undefined}
              onOpen={() => navigate('workflow')}
            />
          </Suspense>
        )
      }
    />
  );
}

export default function App() {
  const [view, setView] = useState(currentView);
  const request = useLens((s) => s.request);
  const ticket = useLens((s) => s.ticket);
  const savedPosition = useRef<{ top: number; trigger: HTMLElement | null }>();
  const closeLens = useCallback(() => {
    useLens.getState().release();
    if (lensHash()) window.history.replaceState(null, '', '#' + previousView.current);
  }, []);
  const previousView = useRef(view);
  const origin = useRef<View>();
  const offsets = useRef(new Map<string, number>());
  const positionKey = (page: View) =>
    page === 'routes' ? 'routes-' + useWorkspace.getState().activeBatchId : page;
  const entry = useRef<SpaceEntry>({});
  const [transfer, setTransfer] = useState<{ smiles: string }>();
  const [sourceRoute, setSourceRoute] = useState<string>();
  const research = useRef<Session>();
  const missionVisible = useMission((s) => s.visible);
  const missionLaunched = useMission((s) => s.ticket > 0);
  const dockOpen = useAssistant((s) => s.open);
  const launched = useAssistant((s) => s.launch > 0);
  // Once opened, preserve the canvas, its selection and its native undo history across views.
  const [editorOpened, setEditorOpened] = useState(view === 'editor');
  const main = useRef<HTMLElement>(null);
  const historyMessage = useWorkspace((state) => state.historyMessage);

  const changeView = useCallback((next: View) => {
    const previous = previousView.current;
    if (previous === next) return;
    origin.current = previous;
    previousView.current = next;
    if (previous !== 'workflow' && previous !== 'space')
      offsets.current.set(positionKey(previous), window.scrollY);
    if (next === 'space' && previous !== 'space') {
      const page = useAssistant.getState().pages[previous];
      entry.current = {
        from: previous,
        ...(page?.view === 'editor' && page.smiles && page.ready
          ? { editor: { smiles: page.smiles, name: page.name, mode: 'molecule' } }
          : {}),
        ...(page?.view === 'routes' && page.preview ? { routeId: page.preview.id, batchId: page.batch } : {}),
        ...(page?.view === 'strategy' ? { strategyId: page.target } : {}),
      };
    }
    if (useLibrary.getState().active?.view !== next) hideLibrary();
    const store = useWorkspace.getState();
    if (next !== 'routes') setSourceRoute(undefined);
    if (next === 'editor') {
      setEditorOpened(true);
      if (!store.error) store.backToEditor();
    } else if (next !== 'routes' && next !== 'space' && store.step === 'loading') {
      store.cancelInference();
    }
    travel(previous, next, () => setView(next));
  }, []);

  const navigate = useCallback(
    (next: View) => {
      if (useLens.getState().request) closeLens();
      changeView(next);
      if (currentView() !== next) location.hash = next;
    },
    [changeView, closeLens],
  );

  useEffect(() => {
    const onHistoryChange = () => {
      const section = lensHash();
      if (section) {
        const old = useLens.getState().request;
        if (
          !old ||
          !!old.seminar!==(section==='seminar')||
          !!old.frontier !== (section === 'frontier') ||
          !!old.station !== (section === 'station') ||
          !!old.parallel !== (section === 'branches') ||
          !!old.timeline !== (section === 'timeline')
        )
          useLens
            .getState()
            .show(
              section==='seminar'?{seminar:true}:section === 'frontier' ? {frontier:true} : section === 'station'
                ? { station: true }
                : section === 'branches'
                  ? { parallel: {} }
                  : { timeline: section === 'timeline' },
            );
        return;
      }
      if (useLens.getState().request) useLens.getState().release();
      changeView(currentView());
    };
    window.addEventListener('hashchange', onHistoryChange);
    return () => window.removeEventListener('hashchange', onHistoryChange);
  }, [changeView]);

  useLayoutEffect(() => {
    // The wizard restores a separate offset for each draft and step.
    const key = positionKey(view);
    const host = main.current;
    host?.focus({ preventScroll: true });
    if (view === 'workflow' && host?.querySelector('.exp-wizard')) return;
    const offset = offsets.current.get(key) ?? 0;
    window.scrollTo({ top: offset, behavior: 'instant' });
    if (!host || !offset || !host.querySelector('.panel-loading')) return;
    const observer = new MutationObserver(() => {
      if (host.querySelector('.panel-loading')) return;
      observer.disconnect();
      window.scrollTo({ top: offset, behavior: 'instant' });
    });
    observer.observe(host, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [view]);

  // Inspect a comparison in place without losing the underlying workflow, camera or draft.
  useLayoutEffect(() => {
    const host = main.current;
    if (!host) return;
    if (request) {
      if (!savedPosition.current)
        savedPosition.current = { top: window.scrollY, trigger: document.activeElement as HTMLElement };
      host.hidden = true;
      window.scrollTo({ top: 0, behavior: 'instant' });
    } else {
      host.hidden = false;
      const saved = savedPosition.current;
      savedPosition.current = undefined;
      if (saved && previousView.current === view) {
        window.scrollTo({ top: saved.top, behavior: 'instant' });
        if (saved.trigger?.isConnected) saved.trigger.focus({ preventScroll: true });
      }
    }
  }, [request, view]);

  const infer = useCallback(
    async (input: MoleculeInput, source?: 'local' | 'demo' | 'remote') => {
      navigate('routes');
      await useWorkspace.getState().runInference(input, source);
      if (currentView() === 'routes' && useWorkspace.getState().error) navigate('editor');
    },
    [navigate],
  );

  const returnFromExperiment = (preview?: string) => {
    setSourceRoute(preview);
    navigate(useWorkspace.getState().result ? 'routes' : 'editor');
  };
  const exploreBatch: OpenScenario = (id, rules, focus) => {
    research.current = { ids: ['batch:' + id], rules, focus };
    navigate('strategy');
  };
  const adoptScenarioBranch = useCallback(
    async (routeLink: WorkflowRouteLink): Promise<string | null> => {
      const { useWorkflow } = await import('./workflow/store');
      const err = useWorkflow.getState().createDraft(routeLink);
      if (!err) navigate('workflow');
      return err;
    },
    [navigate],
  );
  const previewCandidate = (target: Target, routeId: string) => {
    const store = useWorkspace.getState();
    if (target.origin === 'examples') store.openExample(target.id.slice('preset:'.length));
    else store.openBatch(target.id.slice('batch:'.length));
    setSourceRoute(routeId);
    navigate('routes');
  };

  return (
    <div
      data-view={view}
      data-lens={!!request}
      className={'studio-shell' + (dockOpen ? ' with-assistant' : '')}
    >
      <a
        href="#studio-main"
        className="skip-link"
        onClick={(event) => {
          event.preventDefault();
          main.current?.focus();
        }}
      >
        跳到工作区
      </a>
      <LoopSignal visible={!request && !missionVisible && !dockOpen} />
      <StudioHeader view={view} navigate={navigate} />
      <main id="studio-main" ref={main} tabIndex={-1} className={`studio-main view-${view}`}>
        {view !== 'workflow' && view !== 'space' && historyMessage && (
          <p className="studio-storage-status" role="status">
            {historyMessage}
          </p>
        )}
        <Suspense fallback={<PanelLoading />}>
          {editorOpened && <MoleculeDesigner transfer={transfer} active={view === 'editor'} onInfer={infer} />}
          {view === 'space' && (
            <ResearchSpace
              design={(smiles) => {
                setTransfer({ smiles });
                navigate('editor');
              }}
              entry={entry.current}
              navigate={navigate}
              openRoute={returnFromExperiment}
              explore={exploreBatch}
            />
          )}
          {view === 'routes' && (
            <RouteStage navigate={navigate} sourceRoute={sourceRoute} onExplore={exploreBatch} />
          )}
          {view === 'workflow' && (
            <ExperimentWizard
              onBack={returnFromExperiment}
              returnToSpace={origin.current === 'space' ? () => navigate('space') : undefined}
            />
          )}
          {view === 'strategy' && (
            <ScenarioStudio
              session={research}
              onPreview={previewCandidate}
              onAdoptToWorkflow={adoptScenarioBranch}
            />
          )}
        </Suspense>
      </main>
      {request && (
        <Suspense fallback={<PanelLoading />}>
          {request.seminar ? (
            <SeminarDesk key={ticket} initial={request.seminarId} design={(smiles)=>{setTransfer({smiles});navigate('editor')}}/>
          ):request.frontier ? (
            <Frontier onClose={closeLens} design={(smiles)=>{setTransfer({smiles});navigate('editor')}} />
          ) : request.station ? (
            <Station onClose={closeLens} navigate={navigate} />
          ) : request.parallel ? (
            <ParallelStudio key={ticket} launch={request.parallel} onClose={closeLens} navigate={navigate} />
          ) : (
            <ResearchLens
              key={ticket}
              request={request}
              onClose={closeLens}
              navigate={navigate}
              onRoute={(routeId) => {
                setSourceRoute(routeId);
                navigate('routes');
              }}
            />
          )}
        </Suspense>
      )}
      {missionLaunched && (
        <Suspense
          fallback={
            <div className="agent-boot" role="status">
              正在打开自主研究…
            </div>
          }
        >
          <MissionStudio navigate={navigate} explore={exploreBatch} />
        </Suspense>
      )}
      {launched && (
        <Suspense
          fallback={
            <div className="agent-boot" role="status">
              正在打开研究助理…
            </div>
          }
        >
          <AssistantDock view={request ? 'space' : view} navigate={navigate} explore={exploreBatch} />
        </Suspense>
      )}
    </div>
  );
}
