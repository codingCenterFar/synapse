import { useMemo } from 'react';
import { ArrowUpRight, FlaskConical, BookOpen, GitCompare } from 'lucide-react';
import type { SynthesisRoute } from '../types';
import { useWorkspace } from '../store/useWorkspace';
import { useWorkflow } from '../workflow/store';
import { analyzeImpact } from './impact';
import { openLens } from './launch';

export function RouteNotice({
  batchId,
  base,
  candidate,
  compact = false,
}: {
  batchId: string;
  base: SynthesisRoute;
  candidate: SynthesisRoute;
  compact?: boolean;
}) {
  const batch = useWorkspace((s) => s.history.find((b) => b.id === batchId));
  const drafts = useWorkflow((s) => s.drafts);
  const report = useMemo(
    () => batch && base !== candidate && analyzeImpact({ batch, base, candidate, drafts }),
    [base, candidate, batch, drafts],
  );
  if (!report) return null;
  const { stats } = report;
  return (
    <button
      type="button"
      className="lens-route-notice"
      data-compact={compact}
      onClick={() => openLens({ batchId, baseId: base.id, candidateId: candidate.id })}
      aria-label="查看路线切换影响"
      title={report.summary}
    >
      <GitCompare size={16} />
      <strong>切换影响</strong>
      {!compact && <span>相对「{base.name}」</span>}
      <span>
        <FlaskConical size={14} />
        {stats.affectedDrafts} 份实验待复核
      </span>
      <span>
        <BookOpen size={14} />
        {stats.affectedPapers + stats.affectedPatents} 条出处待复核
      </span>
      {!!stats.unmapped && <span>{stats.unmapped} 项未映射</span>}
      {!!stats.missingEvidence && <span>对照缺依据 {stats.missingEvidence} 步</span>}
      <ArrowUpRight size={16} />
    </button>
  );
}
