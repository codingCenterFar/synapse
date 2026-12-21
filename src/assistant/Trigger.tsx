import { useEffect } from 'react';
import { useMission } from './mission/launch';
import { openStudy, useStudyBadge } from '../parallel/entry';
import { useLens } from '../research-lens/launch';
import { Sparkles, Orbit, GitFork } from 'lucide-react';
import { useAssistant } from './bridge';

function toggle() {
  const agent = useAssistant.getState();
  if (agent.open) agent.hide();
  else agent.show();
}
export function AssistantTrigger() {
  const study = useStudyBadge();
  const attached = useLens((s) => !!s.request?.parallel);
  const label = useMission((s) => s.label);
  const open = useAssistant((s) => s.open);
  useEffect(() => {
    const shortcut = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.code === 'Slash' && !e.isComposing && !e.repeat) {
        if (document.querySelector('[role="dialog"]:not(.agent-sheet)')) return;
        e.preventDefault();
        e.stopPropagation();
        toggle();
      }
    };
    window.addEventListener('keydown', shortcut, true);
    return () => window.removeEventListener('keydown', shortcut, true);
  }, []);
  return (
    <>
      <button
        type="button"
        className="research-launch"
        aria-label="自主研究"
        title={label || '打开自主研究工作室，先设定研究目标'}
        data-resume={!!label}
        onClick={() => useMission.getState().show()}
      >
        <Orbit size={16} />
        <span>{label ? '继续研究' : '研究目标'}</span>
      </button>
      {!!study.name && !attached && (
        <button
          className="research-launch ps-return"
          aria-label="返回多分支研究"
          title={study.name + ' · ' + study.running + ' 个分支运行中'}
          onClick={() => openStudy()}
        >
          <GitFork size={15} />
          <span>{study.total ? study.done + '/' + study.total : '决策'}</span>
        </button>
      )}
      <button
        id="assistant-launch"
        type="button"
        title="研究助理 · ⌘ / 或 Ctrl /"
        className="assistant-launch"
        aria-label={open ? '收起研究助理' : '打开研究助理'}
        aria-expanded={open}
        aria-controls={open ? 'assistant-panel' : undefined}
        aria-keyshortcuts="Meta+/ Control+/"
        onClick={toggle}
      >
        <span className="agent-gem">
          <Sparkles size={17} />
        </span>
        <span>研究助理</span>
      </button>
    </>
  );
}

export function FormTrigger({ label = '智能填表' }: { label?: string }) {
  return (
    <button
      type="button"
      className="form-trigger"
      aria-label={label}
      title={label + ' · 交给研究助理整理并预览'}
      onClick={() => useAssistant.getState().showForm()}
    >
      <Sparkles size={15} />
      <span>{label}</span>
    </button>
  );
}

export function AskHere({ question, label }: { question: string; label: string }) {
  return (
    <button
      className="ask-here"
      type="button"
      title={label}
      aria-label={label}
      onClick={() => useAssistant.getState().show(question)}
    >
      <Sparkles size={14} />
      <span>{label}</span>
    </button>
  );
}
