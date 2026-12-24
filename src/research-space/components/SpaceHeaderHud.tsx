import type { RefObject } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  Atom,
  BookOpen,
  Box,
  Database,
  FlaskConical,
  GitBranch,
  GitCompare,
  History,
  Maximize2,
  Minimize2,
  Minus,
  Move3d,
  Network as FrontierIcon,
  Orbit,
  Plus,
  Radio as StationIcon,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import { spaceLevels, useAssistant, type SpaceLevel } from '../../assistant/bridge';
import type { EvidenceBundle } from '../../evidence/types';
import { openStudy } from '../../parallel/entry';
import { openLens } from '../../research-lens/launch';
import { RouteNotice } from '../../research-lens/RouteNotice';
import type { SpaceNode } from '../data';
import type { Panel } from '../Panels';
import { padTwo, SPACE_ENGLISH_TITLE, SPACE_LEVEL_ORDER, type SpaceResolved } from '../space-labels';

const glyphs = {
  overview: Orbit,
  molecule: Atom,
  routes: GitBranch,
  lab: FlaskConical,
  equipment: Box,
  evidence: BookOpen,
};

export interface SpaceHeaderHudProps {
  level: SpaceLevel;
  s: SpaceResolved;
  title?: string;
  guide?: string;
  sceneAllCount: number;
  sceneItemCount: number;
  sceneOffset: number;
  secondary: string;
  staged: boolean;
  canGoBack: boolean;
  focusedInput?: string;
  bundle?: EvidenceBundle;
  isLab: boolean;
  hasFormPage: boolean;
  formOpen: boolean;
  spin: boolean;
  full: boolean;
  zoomDisplay: RefObject<HTMLSpanElement>;
  onBack: () => void;
  onLevelTo: (to: SpaceLevel) => void;
  onOpenSecondary: () => void;
  onOpenPanel: (panel: Panel) => void;
  onExitFull: () => void;
  onToggleFull: () => void;
  onMission: () => void;
  onEditDraft: () => void;
  onCreateDevice: () => void;
  onSelectRoute: (node: SpaceNode) => void;
  onReset: () => void;
  onControl: (cmd: 'top' | 'farther' | 'closer' | 'spin') => void;
}

export function SpaceHeaderHud({
  level,
  s,
  title,
  guide,
  sceneAllCount,
  sceneItemCount,
  sceneOffset,
  secondary,
  staged,
  canGoBack,
  focusedInput,
  bundle,
  isLab,
  hasFormPage,
  formOpen,
  spin,
  full,
  zoomDisplay,
  onBack,
  onLevelTo,
  onOpenSecondary,
  onOpenPanel,
  onExitFull,
  onToggleFull,
  onMission,
  onEditDraft,
  onCreateDevice,
  onSelectRoute,
  onReset,
  onControl,
}: SpaceHeaderHudProps) {
  return (
    <>
      <nav aria-label="空间层级" className="rs-levels">
        <button
          className="rs-icon"
          title="返回上一层 · Esc"
          aria-label="返回上一层"
          onClick={onBack}
          disabled={!canGoBack}
        >
          <ArrowLeft />
        </button>
        {SPACE_LEVEL_ORDER.map((l, i) => {
          const Icon = glyphs[l];
          return (
            <button
              key={l}
              aria-current={level === l ? 'step' : undefined}
              data-related={s.available.includes(l)}
              onClick={() => onLevelTo(l)}
              aria-label={spaceLevels[l]}
              title={spaceLevels[l]}
            >
              <Icon />
              <span>{spaceLevels[l]}</span>
              <small>{padTwo(i + 1)}</small>
            </button>
          );
        })}
      </nav>
      <div className="rs-titles">
        <div className="rs-eyebrow">
          <i /> {SPACE_ENGLISH_TITLE[level]} <span> / {padTwo(SPACE_LEVEL_ORDER.indexOf(level) + 1)}</span>
        </div>
        <h1 key={title} title={title} data-long={(title?.length ?? 0) > 13}>
          {title || spaceLevels[level]}
        </h1>
        <p>
          {guide}
          {sceneAllCount > sceneItemCount && (
            <span>
              {' '}
              ·{' '}
              {sceneItemCount === 1
                ? sceneOffset + 1
                : sceneOffset + 1 + '–' + (sceneOffset + sceneItemCount)}{' '}
              / {sceneAllCount}
            </span>
          )}
        </p>
        <div className="rs-subactions">
          <button aria-label={secondary} onClick={onOpenSecondary}>
            <SlidersHorizontal />
            {staged && level === 'equipment' ? '操作参数 · 暂存' : secondary}
          </button>
          {level === 'overview' && (
            <button onClick={() => onOpenPanel('target')}>
              <Plus />
              新目标
            </button>
          )}
          {(level === 'overview' || level === 'molecule') && (
            <button
              className="rs-inspect-history rs-multi"
              aria-label="多分支研究"
              onClick={() => {
                onExitFull();
                openStudy({ target: focusedInput });
              }}
            >
              <GitBranch />
              多分支研究
            </button>
          )}
          {level === 'overview' && (
            <button
              className="rs-inspect-history rs-multi"
              onClick={() => {
                onExitFull();
                openLens({ frontier: true });
              }}
            >
              <FrontierIcon />
              自主发现
            </button>
          )}
          {level === 'overview' && (
            <button
              className="rs-inspect-history"
              onClick={() => {
                onExitFull();
                openLens({ station: true });
              }}
            >
              <StationIcon />
              服务器值守
            </button>
          )}
          {level === 'overview' && (
            <button
              className="rs-inspect-history"
              onClick={() => {
                onExitFull();
                openLens({ timeline: true, batchId: s.batch?.batchId });
              }}
            >
              <History />
              科研时间轴
            </button>
          )}
          {(level === 'routes' || level === 'evidence') && !!s.result?.routes.length && (
            <button
              className="rs-inspect-history"
              onClick={() => {
                onExitFull();
                const active = s.route?.routeId;
                const adopted = s.batch?.batch?.adoptedRouteId;
                openLens({
                  batchId: s.batch?.batchId,
                  baseId: adopted || active,
                  candidateId: adopted && active !== adopted ? active : undefined,
                  mode: level === 'evidence' ? 'evidence' : 'overlay',
                  evidence: bundle,
                });
              }}
            >
              <GitCompare />
              三维对比
            </button>
          )}
          {level === 'molecule' && (
            <button onClick={onMission}>
              <Orbit />
              自主研究
            </button>
          )}
          {level === 'routes' && (
            <button onClick={() => onOpenPanel('link')}>
              <FlaskConical />
              关联实验
            </button>
          )}
          {level === 'lab' && !s.fromLibrary && (
            <button onClick={onEditDraft}>
              <ArrowUpRight />
              编辑草稿
            </button>
          )}
          {s.fromLibrary && isLab && (
            <button onClick={onCreateDevice}>
              <Plus />
              新建实验
            </button>
          )}
          {level === 'equipment' && !s.fromLibrary && (
            <button onClick={onEditDraft}>
              <ArrowUpRight />
              编辑操作
            </button>
          )}
          {hasFormPage && (
            <button
              className="rs-device-assist"
              onClick={() => {
                onExitFull();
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
                onClick={() => onSelectRoute(r)}
                title={r.label}
              >
                路线 {padTwo(i + 1)}
              </button>
            ))}
          </div>
        )}
        {level === 'routes' &&
          s.route?.route &&
          s.result &&
          s.batch?.batch &&
          s.batch.batch.adoptedRouteId &&
          s.route.route.id !== s.batch.batch.adoptedRouteId &&
          s.result.routes
            .filter((r) => r.id === s.batch!.batch!.adoptedRouteId)
            .map((base) => (
              <RouteNotice
                key={base.id}
                compact
                batchId={s.batch!.batch!.id}
                base={base}
                candidate={s.route!.route!}
              />
            ))}
      </div>
      <div className="rs-tools">
        <button aria-label="项目与批次" title="项目与批次" onClick={() => onOpenPanel('projects')}>
          <Database />
        </button>
        <button aria-label="复位视角" title="复位视角 · Home" onClick={onReset}>
          <RotateCcw />
        </button>
        <button aria-label="俯视" title="俯视" onClick={() => onControl('top')}>
          <Move3d />
        </button>
        <button aria-label="拉远" title="拉远" onClick={() => onControl('farther')}>
          <Minus />
        </button>
        <span className="rs-magnification" ref={zoomDisplay} title="当前视角倍率">
          1.00×
        </span>
        <button aria-label="拉近" title="拉近" onClick={() => onControl('closer')}>
          <Plus />
        </button>
        <button aria-label="自动环绕" title="自动环绕" aria-pressed={spin} onClick={() => onControl('spin')}>
          <Orbit />
        </button>
        <button
          aria-label={full ? '退出沉浸' : '沉浸视图'}
          title={full ? '退出沉浸' : '沉浸视图'}
          onClick={onToggleFull}
        >
          {full ? <Minimize2 /> : <Maximize2 />}
        </button>
      </div>
    </>
  );
}
