import { useEffect } from 'react';
import { useMission } from './mission/launch';
import { Sparkles, Orbit } from 'lucide-react';
import { useAssistant } from './bridge';

function toggle() {
  const agent = useAssistant.getState();
  if (agent.open) agent.hide();
  else agent.show();
}
export function AssistantTrigger() {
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
