import { observeEvolution } from './evolution-runner';
import { observeStudy } from './pool-learning';
import { create } from 'zustand';
import { loadStudy, saveStudy } from './archive-session';
import { useParallel } from './engine';
import { useStudyBadge } from './entry';
import { finished } from './metrics';

export const useStudyWarning = create<{ text: string | null }>(() => ({ text: null }));
function sync() {
  const project = useParallel.getState().project;
  if (!project) return;
  const { branches, goal } = project;
  useStudyBadge.setState({
    name: goal.target.name,
    total: branches.length,
    done: branches.filter(finished).length,
    running: branches.filter((b) => b.run.status === 'running').length,
  });
  useStudyWarning.setState({ text: saveStudy(project) });
}
// Persist stage boundaries even while the researcher is in another module.
const unsubscribe = useParallel.subscribe((state, previous) => {
  sync();
  // Completed, published rounds only. Restoring a snapshot has no predecessor.
  if (state.project) {
    observeStudy(state.project, previous.project);
    observeEvolution(state.project, previous.project);
  }
});
const previous = loadStudy();
if (previous && !useParallel.getState().project) {
  try {
    useParallel.getState().restore(previous);
  } catch {
    useStudyWarning.setState({ text: '上次进度无法恢复，请重新核对目标。' });
  }
}
if (import.meta.hot) import.meta.hot.dispose(unsubscribe);
