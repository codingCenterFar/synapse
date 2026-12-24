import type { RefObject } from 'react';
import { ArrowUp, BookOpen, Sparkles } from 'lucide-react';
import { useAssistant } from '../../assistant/bridge';
import { speakerName } from '../council';
import { TeamComposer } from '../CouncilDesk';
import type { Statement } from '../council-types';
import type { ParallelProject } from '../types';

type CouncilState = NonNullable<ParallelProject['council']>;
type DirectorState = NonNullable<ParallelProject['director']>;

export interface StudioCommandBarProps {
  composerRef: RefObject<HTMLInputElement>;
  council?: CouncilState;
  director?: DirectorState;
  desk: boolean;
  selected: string;
  selectedMember?: string;
  quote?: Statement;
  question: string;
  onQuestionChange: (v: string) => void;
  onPickMember: (id?: string) => void;
  onCancelQuote: () => void;
  onSubmit: (q: string) => void;
  onClearFeedback: () => void;
}

export function StudioCommandBar({
  composerRef,
  council: c,
  director: d,
  desk,
  selected,
  selectedMember,
  quote,
  question,
  onQuestionChange,
  onPickMember,
  onCancelQuote,
  onSubmit,
  onClearFeedback,
}: StudioCommandBarProps) {
  return (
    <form
      className="ps-command"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(question);
      }}
    >
      <button className="ps-button ps-ask" type="button" onClick={() => useAssistant.getState().show()}>
        <Sparkles size={17} />
        研究助理
      </button>
      {c && (
        <TeamComposer
          c={c}
          selected={selectedMember}
          reply={quote}
          changeMember={onPickMember}
          onCancel={onCancelQuote}
        />
      )}
      <input
        ref={composerRef}
        aria-label="分支指令或问题"
        autoComplete="off"
        value={question}
        onChange={(e) => onQuestionChange(e.target.value)}
        maxLength={c ? 500 : 2000}
        placeholder={
          c
            ? selectedMember
              ? '向' + speakerName(c, selectedMember) + '提问…'
              : '加入讨论，或输入“暂停 B”“锁定 A”'
            : d
              ? '试试“锁定 ' + selected + '”“从 ' + selected + ' 衍生文献分支”或“为什么推荐这条路线？”'
              : '告诉助理想法，例如“' + selected + ' 最多两步”或“比较 A 和 C”'
        }
      />
      <button
        type="button"
        className="ps-button ps-discuss"
        onClick={() => {
          onClearFeedback();
          useAssistant
            .getState()
            .ask(
              d?.recommendation && desk
                ? '为什么推荐这个分支？'
                : '分支 ' + selected + ' 有哪些文献依据？',
            );
        }}
      >
        <BookOpen size={14} />
        {d?.recommendation && desk ? '问推荐' : '问依据'}
      </button>
      <button className="ps-button ps-primary" aria-label="发送分支指令" disabled={!question.trim()}>
        <ArrowUp size={17} />
      </button>
    </form>
  );
}
