import { useLayoutEffect, useMemo, useRef } from 'react';
import {
  ArrowDown,
  Activity,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  ChevronRight,
  CircleDot,
  FileSearch,
  FlaskConical,
  GitCompareArrows,
  LoaderCircle,
  Orbit,
  X,
} from 'lucide-react';
import {
  hasSources,
  impactLabels,
  papersOf,
  patentsOf,
  selectedRows,
  stepsOf,
  type Impact,
  type ImpactRow,
  type ImpactSide,
  type ImpactStep,
  type Selection,
} from './impact';
import { compareStructures } from '../routes/difference';
import './impact.css';

export interface ImpactPanelProps {
  archived?:boolean;
  impact: Impact;
  mode: 'overlay' | 'lab' | 'evidence';
  selected?: Selection;
  onSelect: (side: ImpactSide, id: string) => void;
  onClear?: () => void;
  onOpenDraft?: (draftId: string, nodeId?: string) => void;
  onRetrieve?: () => void;
  retrieving?: boolean;
}

const sideLabel = (side: ImpactSide) => (side === 'base' ? 'A' : 'B');
const stepLabel = (step: ImpactStep) => sideLabel(step.side) + String(step.index).padStart(2, '0');
const titles = { overlay: '切换影响', lab: '实验关联', evidence: '文献依据' };

function StepButton({ step, onSelect }: { step: ImpactStep; onSelect: ImpactPanelProps['onSelect'] }) {
  return (
    <button
      type="button"
      className="impact-locate"
      data-side={step.side}
      aria-label={'定位 ' + stepLabel(step) + ' ' + step.reaction.name + ' 的产物'}
      onClick={() => onSelect(step.side, step.reaction.output)}
    >
      {stepLabel(step)}
    </button>
  );
}

function RelatedExperiments({
  impact,
  rows,
  selected,
  onOpenDraft,
  onSelect,
  mode,
}: ImpactPanelProps & { rows: ImpactRow[] }) {
  const related = rows.flatMap((row) =>
    stepsOf(row).flatMap((step) =>
      step.operations.map((op) => ({ op, step, affected: row.affected && step.side === 'base' })),
    ),
  );
  const visible = impact.drafts
    .map((draft) => ({
      ...draft,
      ops: related.filter((x) => x.op.draftId === draft.id),
      unbound: impact.unmapped.filter((op) => op.draftId === draft.id),
    }))
    .filter((d) => !selected || d.ops.length)
    .sort(
      (a, b) => Number(b.ops.some((item) => item.affected)) - Number(a.ops.some((item) => item.affected)),
    );
  const detail = mode === 'lab';
  const show = (d: (typeof visible)[number]) => {
    const affected = d.ops.filter((x) => x.affected);
    const primary = affected.length ? affected : d.ops;
    return (
      <div key={d.id} className="impact-record" data-experiment={affected.length ? 'review' : 'mapped'}>
        <div className="impact-record-head">
          <b data-side={d.side}>{sideLabel(d.side)}</b>
          <strong>{d.name}</strong>
          {onOpenDraft && (
            <button
              type="button"
              onClick={() => onOpenDraft(d.id)}
              aria-label={'打开实验 ' + d.name}
              title="打开实验"
            >
              <ArrowUpRight size={15} />
            </button>
          )}
        </div>
        <p>
          {!d.count
            ? '此实验未添加操作'
            : !d.ops.length
              ? '尚未建立步骤映射'
              : (affected.length ? affected.length + ' 项需复核' : '已关联 ' + d.ops.length + ' 项') +
                ' · ' +
                primary
                  .slice(0, 2)
                  .map((x) => x.op.name)
                  .join('、') +
                (primary.length > 2 ? ' 等' : '')}
        </p>
        {d.unbound.length > 0 && !selected && (
          <p className="impact-attention">{d.unbound.length} 项未映射，影响未知</p>
        )}
        {(!!d.ops.length || !!d.unbound.length) && (
          <details open={detail || undefined}>
            <summary>查看操作与反应</summary>
            {d.ops.map(({ op, step, affected }) => (
              <div key={op.nodeId} className="impact-op">
                <StepButton step={step} onSelect={onSelect} />
                <span>
                  {op.index} · {op.name}
                  <small>
                    {step.reaction.name}
                    {affected ? ' · 需复核' : ''}
                  </small>
                </span>
                {onOpenDraft && (
                  <button
                    type="button"
                    aria-label={'打开 ' + d.name + ' 的操作 ' + op.index + ' ' + op.name}
                    title="前往操作"
                    onClick={() => onOpenDraft(d.id, op.nodeId)}
                  >
                    <ArrowUpRight size={15} />
                  </button>
                )}
              </div>
            ))}
            {!selected &&
              d.unbound.map((op) => (
                <div key={op.nodeId} className="impact-op">
                  <span>
                    {op.index} · {op.name}
                    <small>未关联或原始映射已失效</small>
                  </span>
                  {onOpenDraft && (
                    <button
                      type="button"
                      aria-label={'前往未映射操作 ' + op.name}
                      onClick={() => onOpenDraft(d.id, op.nodeId)}
                    >
                      <ArrowUpRight size={15} />
                    </button>
                  )}
                </div>
              ))}
          </details>
        )}
      </div>
    );
  };
  return (
    <section>
      <div className="impact-section-title">
        <FlaskConical />
        <h4>关联实验</h4>
        <span>{visible.length} 份</span>
      </div>
      {visible.slice(0, detail ? visible.length : 2).map(show)}
      {!detail && visible.length > 2 && (
        <details className="impact-more">
          <summary>其余 {visible.length - 2} 份实验</summary>
          {visible.slice(2).map(show)}
        </details>
      )}
      {!visible.length && (
        <p>{selected ? '选中结构的相邻反应暂无操作映射。' : '当前批次没有可追溯到所选路线的实验。'}</p>
      )}
      {detail && (
        <p>
          {impact.single ? '本路线' : 'B 路线'}有 {impact.stats.missingExperiments}{' '}
          步未映射。记录按反应编号归属，重复名称不自动合并。
        </p>
      )}
    </section>
  );
}

function sourceNote(step: ImpactStep) {
  if (!step.sources.length) return '未检索或无可核验的快照';
  if (!hasSources(step)) {
    const unavailable = step.sources.some(
      (s) => s.step.state === 'unavailable' || s.step.literature === 'offline',
    );
    return unavailable ? '部分索引不可用，未见出处' : '已检索，未命中出处';
  }
  const sources = step.sources.map((s) => s.step);
  return [
    sources.some((s) => s.literature === 'offline') ? '论文库不可用' : '',
    sources.some((s) => s.state === 'unavailable') ? '专利索引不可用' : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

function References({
  impact,
  rows,
  mode,
  onSelect,
  onRetrieve,
  retrieving,
}: ImpactPanelProps & { rows: ImpactRow[] }) {
  const steps = rows.flatMap(stepsOf);
  const papers = papersOf(steps),
    patents = patentsOf(steps);
  const detailed = mode === 'evidence';
  const needsReview = new Set(rows.filter((r) => r.affected && r.base).map((r) => r.base));
  const entries = steps
    .filter(hasSources)
    .sort((a, b) => Number(needsReview.has(b)) - Number(needsReview.has(a)));
  const gaps = steps.filter((step) => !hasSources(step));
  function list(step: ImpactStep) {
    const note = sourceNote(step);
    return (
      <div
        className="impact-record"
        data-references={needsReview.has(step) ? 'review' : 'mapped'}
        key={stepLabel(step)}
      >
        <div className="impact-record-head">
          <StepButton step={step} onSelect={onSelect} />
          <strong>{step.reaction.name}</strong>
          <small>
            {papersOf([step]).length} 篇 · {patentsOf([step]).length} 件
          </small>
        </div>
        {needsReview.has(step) && <p className="impact-attention">参照步骤受影响，以下出处需复核。</p>}
        {step.sources.map((source, i) => {
          const data = source.step;
          if (!data.papers.length && !data.patents.length) return null;
          return (
            <div className="impact-citations" key={i}>
              <small>
                {source.origin === 'lookup'
                  ? '本次检索'
                  : source.origin === 'version'
                    ? '版本检索记录'
                    : '实验快照 · ' + source.draftName}{' '}
                · {data.retrievedAt.slice(0, 10)}
              </small>
              {data.papers.map((paper) => (
                <details key={paper.doi} data-publication="paper">
                  <summary>{paper.title}</summary>
                  <p>
                    {paper.journal} · {paper.year}
                  </p>
                  <p>{paper.provider}</p>
                  <code>DOI {paper.doi}</code>
                </details>
              ))}
              {data.patents.length > 0 && (
                <details data-publication="patent">
                  <summary>
                    专利 · {data.patents[0].id}
                    {data.patents.length > 1 ? ' 等 ' + data.patents.length + ' 件' : ''}
                  </summary>
                  {data.patents.map((patent) => (
                    <p key={patent.id}>
                      <code>{patent.id}</code> · 第 {patent.row} 行 ·{' '}
                      {patent.match === 'exact' ? '相同结构' : '相似结构'}
                    </p>
                  ))}
                  <small>{data.model}</small>
                </details>
              )}
            </div>
          );
        })}
        {note && <p>{note}</p>}
      </div>
    );
  }
  return (
    <section>
      <div className="impact-section-title">
        <BookOpen />
        <h4>文献与专利</h4>
        {!impact.demo && onRetrieve && (
          <button type="button" className="impact-fetch" disabled={retrieving} onClick={onRetrieve}>
            {retrieving ? <LoaderCircle className="spin" /> : <FileSearch />}
            {retrieving ? '检索中' : '检索依据'}
          </button>
        )}
      </div>
      {impact.demo ? (
        <p>内置演示未附文献，模型批次可按步骤核对出处。</p>
      ) : (
        <>
          <p role="status">
            {entries.length
              ? '主题论文 ' + papers.length + ' 篇 · 专利 ' + patents.length + ' 件。'
              : '暂未找到可核验的论文或专利。'}
            {gaps.length > 0 && gaps.length + ' 步缺少出处。'}
          </p>
          {entries.slice(0, detailed ? entries.length : 1).map(list)}
          {!detailed && entries.length > 1 && (
            <details className="impact-more">
              <summary>其余 {entries.length - 1} 步的出处</summary>
              {entries.slice(1).map(list)}
            </details>
          )}
          {detailed &&
            gaps.map((step) => (
              <div className="impact-op" key={stepLabel(step)}>
                <StepButton step={step} onSelect={onSelect} />
                <span>
                  {step.reaction.name}
                  <small>{sourceNote(step)}</small>
                </span>
              </div>
            ))}
          {entries.length > 0 && <p>按 DOI 和专利号去重。题录与结构匹配仅供复核，不代表实验验证。</p>}
        </>
      )}
    </section>
  );
}

function Steps({ rows, impact, onSelect, mode }: ImpactPanelProps & { rows: ImpactRow[] }) {
  return (
    <section>
      <div className="impact-section-title">
        <GitCompareArrows />
        <h4>{impact.single ? '路线反应' : '反应对照'}</h4>
        <span>{rows.length} 组</span>
      </div>
      {rows.map((row) => (
        <div
          className="impact-reaction"
          key={row.key}
          data-change={row.affected}
          data-unlinked={(impact.single && !row.base?.operations.length) || undefined}
          data-uncited={(impact.single && !!row.base && !hasSources(row.base)) || undefined}
        >
          <div className="impact-tags">
            {stepsOf(row).map((step) => (
              <StepButton key={step.side} step={step} onSelect={onSelect} />
            ))}
            <strong>{row.candidate?.reaction.name ?? row.base?.reaction.name}</strong>
            {!impact.single && (
              <small>{row.affected && row.kind === 'shared' ? '需复核' : impactLabels[row.kind]}</small>
            )}
          </div>
          {!impact.single && <p>{row.reason}</p>}
          {(mode === 'lab' || impact.single) && (
            <p>
              {stepsOf(row)
                .map(
                  (step) =>
                    stepLabel(step) +
                    ' · ' +
                    (step.operations.length ? step.operations.length + ' 项映射' : '无操作映射') +
                    (impact.single && !hasSources(step) ? ' · 缺少出处' : ''),
                )
                .join('　')}
            </p>
          )}
          <details>
            <summary>查看结构关系</summary>
            {stepsOf(row).map((step) => (
              <div key={step.side} className="impact-structure">
                <small>
                  {stepLabel(step)} · {step.reaction.name}
                  {step.reaction.prediction ? ' · 模板 ' + step.reaction.prediction.template : ''}
                </small>
                <div>
                  {step.inputs.map((n) => (
                    <button type="button" key={n.id} onClick={() => onSelect(step.side, n.id)}>
                      {n.name}
                    </button>
                  ))}
                  <ArrowRight size={13} />
                  <button type="button" onClick={() => onSelect(step.side, step.output.id)}>
                    {step.output.name}
                  </button>
                </div>
              </div>
            ))}
          </details>
        </div>
      ))}
    </section>
  );
}

export function ImpactPanel(props: ImpactPanelProps) {
  const { impact, mode, selected, onClear } = props;
  const { stats, single, base, candidate } = impact;
  const focus = selected && impact[selected.side].nodes.find((n) => n.id === selected.id);
  const rows = useMemo(
    () => [...selectedRows(impact, selected)].sort((a, b) => Number(b.affected) - Number(a.affected)),
    [impact, selected?.id, selected?.side],
  );
  const root = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (root.current) root.current.scrollTop = 0;
  }, [base, candidate, mode, selected?.id, selected?.side]);
  // The totals describe the entire route. Once a structure filters the list,
  // don't offer a jump to a record hidden by that filter.
  function reveal(selector: string) {
    const item = root.current?.querySelector<HTMLElement>(selector);
    if (!item) return;
    const more = item.closest<HTMLDetailsElement>('details.impact-more');
    if (more) more.open = true;
    const details = item instanceof HTMLDetailsElement ? item : item.querySelector('details');
    if (details) details.open = true;
    const focus = details?.querySelector('summary') ?? item.querySelector('button');
    focus?.focus({ preventScroll: true });
    item.scrollIntoView({
      block: 'nearest',
      behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'instant' : 'smooth',
    });
  }
  const preview = impact.demo && !single && !impact.drafts.length;
  const structures = useMemo(
    () => (preview ? compareStructures(base, candidate) : undefined),
    [base, candidate, preview],
  );
  const metrics: [number, string, string?][] = structures
    ? [
        [structures.leftOnly, 'A 独有'],
        [structures.shared, '共有结构'],
        [structures.rightOnly, 'B 独有'],
      ]
    : single
      ? [
          [impact.drafts.length, '关联实验', '[data-experiment]'],
          [stats.missingExperiments, '无映射步骤', '[data-unlinked]'],
          [stats.missingEvidence, '无出处步骤', '[data-uncited]'],
        ]
      : [
          [stats.affectedDrafts, '实验待核对', '[data-experiment=review]'],
          [stats.affectedPapers, '论文待核对', '[data-references=review] [data-publication=paper]'],
          [stats.affectedPatents, '专利待核对', '[data-references=review] [data-publication=patent]'],
        ];
  const Icon = mode === 'overlay' ? Activity : mode === 'lab' ? FlaskConical : BookOpen;
  const experiments = <RelatedExperiments {...props} rows={rows} />;
  const references = <References {...props} rows={rows} />;
  const reactions = <Steps {...props} rows={rows} />;
  return (
    <aside className="impact-panel" ref={root} aria-label="路线影响分析">
      <header>
        <div className="impact-section-title">
          <Icon />
          <h3>{single && mode === 'overlay' ? '当前路线' : titles[mode]}</h3>
          <span className="impact-steps">
            {single ? (
              base.steps + ' 步'
            ) : (
              <>
                <b data-side="base">{base.steps} 步</b>
                <ChevronRight size={14} />
                <b data-side="candidate">{candidate.steps} 步</b>
              </>
            )}
          </span>
        </div>
        {props.archived&&<p className="impact-archive">历史版本 · 仅统计本版本保留的实验和依据</p>}
        <dl
          className="impact-metrics"
          data-structures={!!structures}
          aria-label={
            structures ? '两条路线的去重结构数量' : single ? '当前路线覆盖情况' : '参照路线中需复核的记录'
          }
        >
          {metrics.map(([n, label, selector]) => (
            <div key={label}>
              <dt>
                {n > 0 && !focus && selector ? (
                  <button type="button" aria-label={'定位首项 · ' + label} onClick={() => reveal(selector)}>
                    {label}
                    <ArrowDown size={11} />
                  </button>
                ) : (
                  label
                )}
              </dt>
              <dd>{n}</dd>
            </div>
          ))}
        </dl>
        {!single && (
          <p className="impact-total">
            <span>
              <CircleDot size={12} />
              {stats.shared} 步同结构
            </span>
            <span>{stats.changed} 步改变</span>
            <span>{stats.added} 新增</span>
            <span>{stats.removed} 移除</span>
          </p>
        )}
        {!!stats.upstream && (
          <p className="impact-attention">其中 {stats.upstream} 步需复核上游或角色变化。</p>
        )}
        {!!structures?.ambiguous && (
          <p className="impact-attention">{structures.ambiguous} 种结构有多个位置，图中分开显示。</p>
        )}
        {!!stats.ambiguous && (
          <p className="impact-attention">{stats.ambiguous} 项无法唯一配对，请人工核查。</p>
        )}
      </header>
      {focus && (
        <div className="impact-picked" role="status">
          <Orbit size={15} />
          <span>
            {focus.name} · {rows.length} 组关联反应
          </span>
          {onClear && (
            <button type="button" aria-label="清除结构筛选" onClick={onClear}>
              <X size={15} />
            </button>
          )}
        </div>
      )}
      <div
        className="impact-sections"
        key={JSON.stringify([base.id, candidate.id, mode, selected?.side, selected?.id])}
      >
        {mode === 'evidence' ? (
          <>
            {references}
            {reactions}
            {experiments}
          </>
        ) : mode === 'lab' ? (
          <>
            {experiments}
            {reactions}
            {references}
          </>
        ) : (
          <>
            {!impact.drafts.length && impact.demo ? (
              <>
                {reactions}
                {experiments}
                {references}
              </>
            ) : (
              <>
                {experiments}
                {references}
                {reactions}
              </>
            )}
          </>
        )}
      </div>
      {!single && (
        <p className="impact-foot">按反应输入、产物与模板对照。原实验及证据保留归属，不自动转移。</p>
      )}
    </aside>
  );
}
