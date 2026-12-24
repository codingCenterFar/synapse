import type { RefObject } from 'react';
import { ArrowRight, Box, ChevronLeft, ChevronRight, Compass, Send, Sparkles } from 'lucide-react';
import { spaceLevels, useAssistant, type SpaceLevel } from '../../assistant/bridge';
import { padTwo, type SpaceResolved } from '../space-labels';

export interface StripEntry {
  id: string;
  title: string;
  index: number;
  caption?: string;
}

export interface SpaceBottomDockProps {
  level: SpaceLevel;
  s: SpaceResolved;
  strip: StripEntry[];
  selectedId?: string;
  selectedText?: string;
  pictures: boolean;
  thumbs: Record<string, string>;
  nextLabel: string;
  searchLabel: string;
  text: string;
  full: boolean;
  askField: RefObject<HTMLInputElement>;
  onTextChange: (value: string) => void;
  onExitFull: () => void;
  onNextPage: (delta: number) => void;
  onPick: (id: string, enter: boolean) => void;
  onGo: () => void;
  onOpenHelp: () => void;
}

export function SpaceBottomDock({
  level,
  s,
  strip,
  selectedId,
  selectedText,
  pictures,
  thumbs,
  nextLabel,
  searchLabel,
  text,
  full,
  askField,
  onTextChange,
  onExitFull,
  onNextPage,
  onPick,
  onGo,
  onOpenHelp,
}: SpaceBottomDockProps) {
  return (
    <div className="rs-bottom">
      {strip.length > 1 && (
        <div className="rs-strip-wrap">
          <button className="rs-icon" aria-label="上一个对象" onClick={() => onNextPage(-1)}>
            <ChevronLeft />
          </button>
          <div className={pictures ? 'rs-strip with-photos' : 'rs-strip'}>
            {strip.map((row) => (
              <button
                key={row.id}
                onClick={() => onPick(row.id, selectedId === row.id && level !== 'equipment')}
                aria-pressed={selectedId === row.id}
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
                <b>{padTwo(row.index)}</b>
                <span>{row.title}</span>
              </button>
            ))}
          </div>
          <button className="rs-icon" aria-label="下一个对象" onClick={() => onNextPage(1)}>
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
            onGo();
          }}
          onKeyDown={(e) => {
            if (e.repeat && (e.key === 'Enter' || e.key === ' ')) e.preventDefault();
          }}
        >
          {nextLabel}
          <ArrowRight />
        </button>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (full) onExitFull();
            const agent = useAssistant.getState();
            if (text.trim()) agent.ask(text.trim());
            else agent.show(searchLabel);
            onTextChange('');
          }}
        >
          <Sparkles />
          <input
            ref={askField}
            aria-label="向空间助理提问"
            maxLength={2000}
            placeholder={searchLabel}
            value={text}
            onChange={(e) => onTextChange(e.target.value)}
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
        <button onClick={onOpenHelp}>空间操作指南</button>
      </div>
    </div>
  );
}
