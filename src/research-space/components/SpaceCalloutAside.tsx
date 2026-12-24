import { ArrowUpRight, BookOpen, Box, ChevronRight, Focus, GitBranch, Layers3 } from 'lucide-react';
import type { SpaceLevel } from '../../assistant/bridge';
import type { StepEvidence } from '../../evidence/types';
import type { SpatialModel } from '../../spatial/model';
import { AtomInspector } from '../AtomInspector';
import type { useDeviceFields } from '../device-fields';
import { padTwo, type SpaceResolved } from '../space-labels';

export type DeviceDetail = ReturnType<typeof useDeviceFields>;

export interface SpaceCalloutAsideProps {
  level: SpaceLevel;
  s: SpaceResolved;
  model?: SpatialModel;
  atom?: SpatialModel['atoms'][number];
  atomIndex?: number;
  conformerIssue?: string | null;
  envelope: boolean;
  canSplit: boolean;
  split: boolean;
  part: string;
  chosen: boolean;
  focus: boolean;
  canEdit: boolean;
  review: boolean;
  number: number;
  pending: number;
  fieldsCount?: number;
  detail: DeviceDetail;
  step?: StepEvidence;
  busy: boolean;
  secondary: string;
  selectedText?: string;
  onToggleEnvelope: () => void;
  onToggleSplit: () => void;
  onToggleFocus: () => void;
  onCatalogView: () => void;
  onOpenDesign: () => void;
  onOpenRoutes: () => void;
  onOpenField: (path: string) => void;
  onOpenAllParams: () => void;
  onSelectAtom: (index: number) => void;
  onFetchEvidence: () => void;
  onOpenSecondary: () => void;
}

export function SpaceCalloutAside({
  level,
  s,
  model,
  atom,
  atomIndex,
  conformerIssue,
  envelope,
  canSplit,
  split,
  part,
  chosen,
  focus,
  canEdit,
  review,
  number,
  pending,
  fieldsCount,
  detail,
  step,
  busy,
  secondary,
  selectedText,
  onToggleEnvelope,
  onToggleSplit,
  onToggleFocus,
  onCatalogView,
  onOpenDesign,
  onOpenRoutes,
  onOpenField,
  onOpenAllParams,
  onSelectAtom,
  onFetchEvidence,
  onOpenSecondary,
}: SpaceCalloutAsideProps) {
  return (
    <>
      <div className="rs-object-tools">
        {level === 'molecule' && !!model && model.atoms.length <= 300 && (
          <button
            aria-pressed={envelope}
            onClick={onToggleEnvelope}
            title="根据球棍构象绘制的几何轮廓，仅用于观察形状"
          >
            <Layers3 />
            几何包络
          </button>
        )}
        {canSplit && (
          <button aria-pressed={split} onClick={onToggleSplit}>
            <Layers3 />
            {split ? '合并层级' : '拆分层级'}
          </button>
        )}
        {chosen && (
          <button aria-pressed={focus} onClick={onToggleFocus}>
            <Focus />
            {focus || part ? '还原全景' : '聚焦'}
          </button>
        )}
        {level === 'overview' && (
          <button onClick={onCatalogView}>
            <Box />
            仪器图鉴
          </button>
        )}
        {level === 'molecule' && (
          <button onClick={onOpenDesign}>
            <ArrowUpRight />
            送往画布
          </button>
        )}
        {level === 'routes' && s.route?.route && (
          <button onClick={onOpenRoutes}>
            <GitBranch />
            路线探索
          </button>
        )}
      </div>
      {canEdit && (
        <aside className="rs-device-readout" aria-label="设备参数联动">
          <div>
            <small>操作 {padTwo(number)}</small>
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
                onClick={() => onOpenField(row.id)}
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
          <button className="rs-live-more" onClick={onOpenAllParams} aria-label="展开操作参数">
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
                  : '操作 ' + padTwo(number)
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
                    ? '图鉴 · ' + fieldsCount + ' 项参数'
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
          {level === 'molecule' && atom && model && atomIndex !== undefined && (
            <AtomInspector model={model} index={atomIndex} onSelect={onSelectAtom} />
          )}
          {level === 'evidence' && step?.papers[0] && (
            <small className="rs-lead-paper">{step.papers[0].title}</small>
          )}
          {level === 'evidence' && !step && s.result?.source === 'api' && s.reaction && (
            <button disabled={busy} onClick={onFetchEvidence}>
              {busy ? '正在检索…' : '检索依据'}
              <BookOpen />
            </button>
          )}
          {level !== 'molecule' && (
            <button onClick={onOpenSecondary} aria-label={'展开' + secondary}>
              {secondary}
              <ArrowUpRight />
            </button>
          )}
        </aside>
      )}
    </>
  );
}
