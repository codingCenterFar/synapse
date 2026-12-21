import { flushSync } from 'react-dom';
import type { View } from './StudioHeader';
import './workspace-travel.css';

const order: View[] = ['space', 'editor', 'routes', 'workflow', 'strategy'];
let current: ViewTransition | undefined;
let visit = 0;

// Warm only the local view a user is heading toward, never its data or
// services. A failed optional preload must not prevent normal navigation.
const modules = {
  space: () => import('../research-space/ResearchSpace'),
  workflow: () => import('./ExperimentWizard'),
  strategy: () => import('../scenarios/ScenarioStudio'),
  routes: () => import('./RouteExplorer'),
};
export function warmWorkspace(view: View) {
  if (view !== 'editor') void modules[view]().catch(() => {});
}

// Hold the outgoing plate only while the incoming workspace is creating its
// first scene. Never wait on inference, the graphics driver or a remote call.
function firstSurface(signal: AbortSignal) {
  const main = document.getElementById('studio-main');
  if (!main || signal.aborted) return;
  const ready = () =>
    !main.querySelector(
      '.panel-loading, .rs-viewport[data-renderer="loading"], .exp-designer-stage .lab-scene[data-renderer="loading"]',
    );
  if (ready()) return;
  return new Promise<void>((resolve) => {
    function finish() {
      clearTimeout(timer);
      observer.disconnect();
      signal.removeEventListener('abort', finish);
      resolve();
    }
    const observer = new MutationObserver(() => {
      if (ready()) finish();
    });
    const timer = window.setTimeout(finish, 180);
    observer.observe(main, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-renderer'],
    });
    signal.addEventListener('abort', finish, { once: true });
  });
}

let waiting: AbortController | undefined;

export function travel(from: View, to: View, commit: () => void) {
  if (from === to) return;
  const token = ++visit;
  const root = document.documentElement;
  waiting?.abort();
  current?.skipTransition();
  current = undefined;
  delete root.dataset.travel;
  delete root.dataset.flight;
  if (
    !document.startViewTransition ||
    document.hidden ||
    matchMedia('(prefers-reduced-motion: reduce)').matches
  ) {
    commit();
    return;
  }
  root.dataset.nativeTravel = 'true';
  const gate = new AbortController();
  waiting = gate;
  root.dataset.travel = order.indexOf(to) > order.indexOf(from) ? 'forward' : 'back';
  const pair = [from, to];
  if (pair.includes('space') && pair.includes('workflow')) root.dataset.flight = 'equipment';
  else if (pair.includes('space') && pair.includes('editor')) root.dataset.flight = 'molecule';
  const finish = () => {
    if (visit !== token) return;
    delete root.dataset.travel;
    delete root.dataset.flight;
    current = undefined;
    waiting = undefined;
  };
  try {
    current = document.startViewTransition(async () => {
      if (visit !== token) return;
      flushSync(commit);
      await firstSurface(gate.signal);
    });
    // An interrupted transition is normal when a user navigates rapidly.
    current.ready.catch(() => {});
    current.finished.then(finish, finish);
  } catch {
    finish();
    commit();
  }
}
