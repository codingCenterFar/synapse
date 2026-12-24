import { lazy, Suspense, useMemo } from 'react';
import { ArrowRight, GitCompareArrows, Wrench } from 'lucide-react';
import { MoleculeView } from '../../components/MoleculeView';
import { SelectField } from '../../components/ui/SelectField';
import { formatConditionSummary } from './adapter';
import { diffBranches } from './diff';
import { computeLedger, diffLedgers, molecularFormula, molecularWeight } from './metrics';
import type { BranchRecord, ReactionNode } from './types';

const Thumbnail = lazy(() => import('../../spatial/Thumbnail'));

interface DiffCompareViewProps {
  branches: BranchRecord[];
  leftId: string;
  rightId: string;
  onChangeLeft: (id: string) => void;
  onChangeRight: (id: string) => void;
}

const MOL_STATUS_LABEL = {
  shared: '共有分子',
  roleChanged: '角色变化',
  added: '右侧新增',
  removed: '右侧移除',
};

const ROLE_TEXT = { target: '目标', intermediate: '中间体', starting: '外购起点' };

function describeReactionDetail(rxn: ReactionNode): string {
  if (rxn.status === 'manual') {
    const note = rxn.manualNotes || rxn.description;
    return `人工经验步（估算 ${rxn.estimatedSteps} 步）${note ? ` · ${note}` : ''}`;
  }
  return formatConditionSummary(rxn.conditions);
}

function DeltaTag({
  delta,
  suffix = '',
  lowerIsBetter = true,
}: {
  delta: number | null;
  suffix?: string;
  lowerIsBetter?: boolean;
}) {
  if (delta === null || delta === 0) return <em className="wb-delta flat">持平</em>;
  const good = lowerIsBetter ? delta < 0 : delta > 0;
  return (
    <em className={`wb-delta ${good ? 'good' : 'bad'}`}>
      {delta > 0 ? `+${delta}` : delta}
      {suffix}
    </em>
  );
}

export function DiffCompareView({
  branches,
  leftId,
  rightId,
  onChangeLeft,
  onChangeRight,
}: DiffCompareViewProps) {
  const left = branches.find((b) => b.id === leftId) ?? branches[0];
  const right = branches.find((b) => b.id === rightId) ?? branches[1] ?? branches[0];

  const diff = useMemo(
    () => (left && right ? diffBranches(left.graph, right.graph) : null),
    [left, right],
  );
  const leftLedger = useMemo(() => (left ? computeLedger(left.graph) : null), [left]);
  const rightLedger = useMemo(() => (right ? computeLedger(right.graph) : null), [right]);
  const ledgerDelta = useMemo(
    () => (leftLedger && rightLedger ? diffLedgers(leftLedger, rightLedger) : null),
    [leftLedger, rightLedger],
  );

  const branchOptions = useMemo(
    () =>
      branches.map((b) => ({
        value: b.id,
        label: b.isBaseline ? `${b.name}（基准）` : b.name,
      })),
    [branches],
  );

  if (!left || !right || !diff || !leftLedger || !rightLedger || !ledgerDelta) {
    return (
      <div className="wb-diff-empty">
        <GitCompareArrows size={28} />
        <p>请先派生至少一个推演分支，即可与 Baseline 或其他分支进行二分图条件级对比。</p>
      </div>
    );
  }

  return (
    <div className="wb-diff-view wb-view-enter">
      <div className="wb-diff-pickers">
        <div className="wb-diff-picker">
          <SelectField
            label="左侧基准分支"
            value={left.id}
            onChange={onChangeLeft}
            options={branchOptions}
          />
        </div>
        <span className="wb-diff-arrow" aria-hidden="true">
          <ArrowRight size={17} />
        </span>
        <div className="wb-diff-picker">
          <SelectField
            label="右侧对比分支"
            value={right.id}
            onChange={onChangeRight}
            options={branchOptions}
          />
        </div>
      </div>

      <div className="wb-diff-metrics">
        <div>
          <span>总步数</span>
          <strong>
            {leftLedger.totalSteps} → {rightLedger.totalSteps}
            <DeltaTag delta={ledgerDelta.totalSteps} lowerIsBetter />
          </strong>
        </div>
        <div>
          <span>最长线性步 (LLS)</span>
          <strong>
            {leftLedger.lls} → {rightLedger.lls}
            <DeltaTag delta={ledgerDelta.lls} lowerIsBetter />
          </strong>
        </div>
        <div>
          <span>外购原料</span>
          <strong>
            {leftLedger.startingCount} → {rightLedger.startingCount}
            <DeltaTag delta={ledgerDelta.startingCount} lowerIsBetter />
          </strong>
        </div>
        <div>
          <span>保护基占比</span>
          <strong>
            {leftLedger.pgRatio}% → {rightLedger.pgRatio}%
            <DeltaTag delta={ledgerDelta.pgRatio} suffix="%" lowerIsBetter />
          </strong>
        </div>
        <div>
          <span>反应与条件变更</span>
          <strong>
            {diff.summary.modifiedReactions} 改 · +{diff.summary.addedReactions} / -
            {diff.summary.removedReactions}
          </strong>
        </div>
      </div>

      <section className="wb-diff-section">
        <h3>反应节点与条件差异（Condition Diff）</h3>
        <div className="wb-diff-cards">
          {diff.reactions.map((item) => {
            const activeRxn = item.right ?? item.left;
            return (
              <article key={item.signature} className={`wb-diff-rxn status-${item.status}`}>
                <header>
                  <span className={`wb-diff-badge status-${item.status}`}>
                    {item.status === 'modified'
                      ? '条件/属性变更'
                      : item.status === 'added'
                        ? '新增反应步'
                        : item.status === 'removed'
                          ? '移除反应步'
                          : '无变化'}
                  </span>
                  {activeRxn?.status === 'manual' && (
                    <span className="wb-diff-manual-tag">
                      <Wrench size={11} /> 人工经验步
                    </span>
                  )}
                  <strong>{activeRxn?.name}</strong>
                </header>

                {item.status === 'modified' && (
                  <div className="wb-diff-badges">
                    {item.conditionDiffs.map((d) => (
                      <span
                        key={d.field}
                        className="wb-cond-chip"
                        title={`修改前: ${d.before}\n修改后: ${d.after}`}
                      >
                        <b>{d.label}:</b> {d.before} → {d.after}
                      </span>
                    ))}
                    {item.statusChanged && (
                      <span className="wb-cond-chip">
                        <b>状态:</b> {item.left?.status} → {item.right?.status}
                      </span>
                    )}
                    {item.stepsChanged && (
                      <span className="wb-cond-chip">
                        <b>估算步数:</b> {item.left?.estimatedSteps} → {item.right?.estimatedSteps}
                      </span>
                    )}
                  </div>
                )}

                {item.status === 'added' && item.right && (
                  <p className="wb-diff-sub">{describeReactionDetail(item.right)}</p>
                )}
                {item.status === 'removed' && item.left && (
                  <p className="wb-diff-sub">原方案：{describeReactionDetail(item.left)}</p>
                )}
              </article>
            );
          })}
        </div>
      </section>

      <section className="wb-diff-section">
        <h3>共有与变更分子节点对齐</h3>
        <div className="wb-diff-mol-grid">
          {diff.molecules.map((m) => {
            const sample = m.right ?? m.left!;
            return (
              <div key={m.identity} className={`wb-diff-mol status-${m.status}`}>
                <div className="wb-diff-mol-head">
                  <span className={`wb-diff-badge status-${m.status}`}>
                    {MOL_STATUS_LABEL[m.status]}
                  </span>
                  {m.status === 'roleChanged' && m.left && m.right && (
                    <small>
                      {ROLE_TEXT[m.left.role]} → {ROLE_TEXT[m.right.role]}
                    </small>
                  )}
                </div>
                <Suspense fallback={<MoleculeView smiles={sample.smiles} width={142} height={74} suppressChiralText />}>
                  <div className="wb-3d-thumb-wrap">
                    <Thumbnail smiles={sample.smiles} />
                  </div>
                </Suspense>
                <strong title={sample.smiles}>{sample.name}</strong>
                <small className="wb-mw-badge">
                  {molecularFormula(sample.smiles) ?? ''} · MW{' '}
                  {molecularWeight(sample.smiles)?.toFixed(1) ?? '—'}
                </small>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
