import { useMemo, useState } from 'react';
import { AlertTriangle, ArrowRight, Compass, Eye, Filter, GitFork, ShieldAlert } from 'lucide-react';
import { Modal } from '../components/ui/Modal';
import {
  scopes,
  type Atlas,
  type Candidate,
  type Mode,
  type PortfolioChemistryIntel,
  type Result,
  type Rules,
  type Target,
} from './engine';
import {
  rankCheckQuestions,
  scanDoubleDisruptions,
  type CheckQuestion,
  type DoubleDisruption,
  type QuestionPriority,
} from './sensitivity';

export type AuditTab = 'questions' | 'double';

interface DecisionAuditPanelProps {
  atlas: Atlas;
  rules: Rules;
  result: Result;
  intel?: PortfolioChemistryIntel | null;
  initialTab: AuditTab;
  onApplyRules: (nextRules: Rules, focusKey?: string, targetId?: string) => void;
  onInspectRoute: (target: Target, candidate: Candidate) => void;
  onClose: () => void;
}

const priorityLabels: Record<QuestionPriority, string> = {
  critical: '必查',
  high: '改选',
  low: '可延后',
};

const count = (n: number) => n.toLocaleString('zh-CN');

export function DecisionAuditPanel({
  atlas,
  rules,
  result,
  intel,
  initialTab,
  onApplyRules,
  onInspectRoute,
  onClose,
}: DecisionAuditPanelProps) {
  const [tab, setTab] = useState<AuditTab>(initialTab);
  const [onlyChanges, setOnlyChanges] = useState(false);
  const [doubleMode, setDoubleMode] = useState<Mode>('buy');
  const [limit, setLimit] = useState(12);

  const questionReport = useMemo(
    () => (tab === 'questions' ? rankCheckQuestions(atlas, rules, result, { intel }) : null),
    [atlas, rules, result, intel, tab],
  );
  const doubleReport = useMemo(
    () => (tab === 'double' ? scanDoubleDisruptions(atlas, rules, doubleMode, result) : null),
    [atlas, rules, result, doubleMode, tab],
  );

  const counts = useMemo(() => {
    const items = questionReport?.questions ?? [];
    let critical = 0;
    let high = 0;
    let low = 0;
    for (const q of items) {
      if (q.priority === 'critical') critical++;
      else if (q.priority === 'high') high++;
      else low++;
    }
    return { critical, high, low };
  }, [questionReport]);

  const visibleQuestions = useMemo(() => {
    const items = questionReport?.questions ?? [];
    return onlyChanges ? items.filter((q) => q.priority !== 'low') : items;
  }, [questionReport, onlyChanges]);

  function inspect(targetId: string, routeId: string) {
    const group = atlas.groups.find((g) => g.target.id === targetId);
    const candidate = group?.options.find((o) => o.route.id === routeId);
    if (group && candidate) onInspectRoute(group.target, candidate);
  }

  function applyQuestion(q: CheckQuestion) {
    const lostTargetId =
      q.lostTargets > 0
        ? atlas.groups.find((g) => q.lostTargetNames.includes(g.target.name))?.target.id
        : q.changedRoutes[0]?.targetId;
    onApplyRules(q.nextRules, q.substance.key, lostTargetId);
  }

  function applyDouble(pair: DoubleDisruption) {
    onApplyRules(pair.nextRules, pair.a.key, pair.newlyBlockedTargets[0]?.id);
  }

  const description =
    tab === 'questions'
      ? '逐项对比「前提成立」与「若该前体受限」两个情景，优先列出真正会改选组合或阻断目标的待查证问题。'
      : '扫描任意两个前体同时受限的耦合风险：单点受限时仍有备选，但两者同时受限会令至少一个目标失去全部候选。';

  return (
    <Modal
      open
      onClose={onClose}
      title={tab === 'questions' ? '下一条最值得查证的问题' : '双重中断测试'}
      className="scenario-dialog sim-audit-modal"
      description={description}
    >
      <div className="sim-segment sim-audit-tabs" role="tablist" aria-label="决策审计视角">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'questions'}
          aria-pressed={tab === 'questions'}
          onClick={() => {
            setTab('questions');
            setLimit(12);
          }}
        >
          <Compass size={14} />
          下一条查证
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'double'}
          aria-pressed={tab === 'double'}
          onClick={() => {
            setTab('double');
            setLimit(12);
          }}
        >
          <GitFork size={14} />
          双重中断测试
        </button>
      </div>

      {tab === 'questions' && questionReport && (
        <>
          <div className="sim-audit-bar">
            <div className="sim-audit-pills">
              <span className="sim-audit-pill" data-priority="critical">
                必查 {counts.critical}
              </span>
              <span className="sim-audit-pill" data-priority="high">
                改选 {counts.high}
              </span>
              <span className="sim-audit-pill" data-priority="low">
                可延后 {counts.low}
              </span>
            </div>
            <button
              type="button"
              className="sim-audit-filter"
              aria-pressed={onlyChanges}
              onClick={() => {
                setOnlyChanges((v) => !v);
                setLimit(12);
              }}
            >
              <Filter size={13} />
              仅看改变选择的项
            </button>
          </div>

          {questionReport.truncated && (
            <p className="sim-audit-notice">
              前体较多，本次优先测算前 {questionReport.evaluated} 项高频前体假设。
            </p>
          )}

          <div className="sim-audit-list">
            {!visibleQuestions.length && (
              <p className="sim-empty">
                {questionReport.questions.length
                  ? '当前条件下没有会改选或阻断组合的单点假设，可关闭筛选查看次要项。'
                  : '当前条件已无会进一步影响剩余候选的前体假设。'}
              </p>
            )}
            {visibleQuestions.slice(0, limit).map((q) => (
              <article key={q.id} className="sim-audit-card" data-priority={q.priority}>
                <header className="sim-audit-card-head">
                  <div className="sim-audit-tags">
                    <span className="sim-audit-badge" data-priority={q.priority}>
                      {priorityLabels[q.priority]}
                    </span>
                    <span className="sim-audit-scope" data-scope={q.mode}>
                      {scopes[q.mode]}
                    </span>
                    {q.stockVerified === false && q.mode === 'buy' && (
                      <span className="sim-audit-nonstock">非标前体 · 未命中 PaRoutes</span>
                    )}
                    {q.stockVerified === true && q.mode === 'buy' && (
                      <span className="sim-audit-stockok">PaRoutes 命中</span>
                    )}
                  </div>
                  <h3>{q.question}</h3>
                </header>

                <div className="sim-audit-compare">
                  <div>
                    <small>若成立（当前）</small>
                    <strong>
                      覆盖 {result.covered}/{atlas.groups.length} · {count(q.combinationsBefore)} 种组合
                    </strong>
                    <span>最优总步数 {q.stepsBefore ?? '—'}</span>
                  </div>
                  <div>
                    <small>若{scopes[q.mode]}</small>
                    <strong>
                      覆盖 {result.covered - q.lostTargets}/{atlas.groups.length} · {count(q.combinationsAfter)} 种组合
                    </strong>
                    {q.lostTargets > 0 ? (
                      <span className="sim-audit-danger">
                        {q.lostTargetNames.join('、')} 失去全部候选
                      </span>
                    ) : q.planChanged ? (
                      <span className="sim-audit-warn">
                        改选 {q.changedRoutes.length} 个目标
                        {q.stepDelta !== null && q.stepDelta !== 0
                          ? `（总步数 ${q.stepDelta > 0 ? '+' : ''}${q.stepDelta}）`
                          : '（总步数持平）'}
                      </span>
                    ) : (
                      <span>最优方案不变（减少 {q.lostRoutes} 条备选）</span>
                    )}
                  </div>
                </div>

                {q.changedRoutes.length > 0 && (
                  <div className="sim-audit-shifts">
                    {q.changedRoutes.map((shift) => (
                      <div key={shift.targetId} className="sim-audit-shift">
                        <b>{shift.targetName}</b>
                        <button
                          type="button"
                          className="sim-route-chip"
                          onClick={() => inspect(shift.targetId, shift.beforeRouteId)}
                          title="查看原候选路线图"
                        >
                          <Eye size={12} />
                          {shift.beforeRouteName}
                        </button>
                        <ArrowRight size={12} aria-hidden />
                        {shift.afterRouteId && shift.afterRouteName ? (
                          <button
                            type="button"
                            className="sim-route-chip alt"
                            onClick={() => inspect(shift.targetId, shift.afterRouteId!)}
                            title="查看替换候选路线图"
                          >
                            <Eye size={12} />
                            {shift.afterRouteName}
                          </button>
                        ) : (
                          <span className="sim-route-chip lost">无候选</span>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                <footer className="sim-audit-foot">
                  <span title={q.substance.smiles}>
                    影响 {q.lostRoutes} 条候选 · <code>{q.substance.smiles}</code>
                  </span>
                  <button
                    type="button"
                    className="sim-btn"
                    onClick={() => applyQuestion(q)}
                  >
                    模拟{scopes[q.mode]}
                    <ArrowRight size={13} />
                  </button>
                </footer>
              </article>
            ))}
            {limit < visibleQuestions.length && (
              <button
                type="button"
                className="sim-audit-more"
                onClick={() => setLimit((n) => n + 12)}
              >
                显示更多（剩余 {visibleQuestions.length - limit} 项）
              </button>
            )}
          </div>

          <p className="sim-hint">
            按「若该前提不成立，组合是否归零或改选路线」排序；仅基于当前候选集计算，不代表真实库存或采购结论。点击试算可撤销。
          </p>
        </>
      )}

      {tab === 'double' && doubleReport && (
        <>
          <div className="sim-segment">
            {(['buy', 'exclude'] as const).map((id) => (
              <button
                key={id}
                type="button"
                aria-pressed={doubleMode === id}
                onClick={() => {
                  setDoubleMode(id);
                  setLimit(12);
                }}
              >
                同时{scopes[id]}
              </button>
            ))}
          </div>

          {doubleReport.pairs.length > 0 && (
            <div className="sim-scan-summary sim-audit-summary">
              {doubleReport.pairs.some((p) => p.breaksPortfolio) ? (
                <ShieldAlert size={20} />
              ) : (
                <AlertTriangle size={20} />
              )}
              <div>
                <strong>
                  发现 {doubleReport.pairs.length} 组耦合双重中断（已排除单点冗余配对）
                </strong>
                <p>
                  已测算 {doubleReport.evaluatedPairs} 组前体配对
                  {doubleReport.truncated ? '（已达单次预算上限，优先展示高频前体）' : ''}。其中{' '}
                  {doubleReport.pairs.filter((p) => p.breaksPortfolio).length} 组会在单点均不归零的情况下直接令组合归零。
                </p>
              </div>
            </div>
          )}

          <div className="sim-audit-list">
            {!doubleReport.pairs.length && (
              <p className="sim-empty">
                在「同时{scopes[doubleMode]}」口径下，未发现单点仍有备选但两者同时受限会令目标归零的耦合组合。
              </p>
            )}
            {doubleReport.pairs.slice(0, limit).map((pair) => (
              <article
                key={pair.id}
                className="sim-audit-card"
                data-priority={pair.breaksPortfolio ? 'critical' : 'high'}
              >
                <header className="sim-audit-card-head">
                  <div className="sim-audit-tags">
                    <span
                      className="sim-audit-badge"
                      data-priority={pair.breaksPortfolio ? 'critical' : 'high'}
                    >
                      {pair.breaksPortfolio ? '组合归零' : '目标归零'}
                    </span>
                    <span className="sim-audit-scope" data-scope={pair.mode}>
                      同时{scopes[pair.mode]}
                    </span>
                  </div>
                  <h3>
                    {pair.a.name} + {pair.b.name}
                  </h3>
                </header>

                <p className="sim-audit-target-hit">
                  同时受限将令{' '}
                  <strong>{pair.newlyBlockedTargets.map((t) => t.name).join('、')}</strong>{' '}
                  失去全部候选
                </p>

                <div className="sim-audit-trio">
                  <div>
                    <small>仅限 {pair.a.name}</small>
                    <strong>少 {pair.singleA.lostRoutes} 条</strong>
                    <span>
                      {pair.singleA.lostTargets
                        ? `另阻断 ${pair.singleA.lostTargets} 目标`
                        : '该目标仍有备选'}
                    </span>
                  </div>
                  <div>
                    <small>仅限 {pair.b.name}</small>
                    <strong>少 {pair.singleB.lostRoutes} 条</strong>
                    <span>
                      {pair.singleB.lostTargets
                        ? `另阻断 ${pair.singleB.lostTargets} 目标`
                        : '该目标仍有备选'}
                    </span>
                  </div>
                  <div className="sim-audit-trio-hit">
                    <small>两者同时受限</small>
                    <strong>共少 {pair.combinedLostRoutes} 条</strong>
                    <span>新归零 {pair.newlyBlockedTargets.length} 个目标</span>
                  </div>
                </div>

                <footer className="sim-audit-foot">
                  <span>
                    {pair.a.name} / {pair.b.name} 协同失效
                  </span>
                  <button
                    type="button"
                    className="sim-btn"
                    onClick={() => applyDouble(pair)}
                  >
                    同时试算此组合
                    <ArrowRight size={13} />
                  </button>
                </footer>
              </article>
            ))}
            {limit < doubleReport.pairs.length && (
              <button
                type="button"
                className="sim-audit-more"
                onClick={() => setLimit((n) => n + 12)}
              >
                显示更多（剩余 {doubleReport.pairs.length - limit} 组）
              </button>
            )}
          </div>

          <p className="sim-hint">
            仅列出单个受限时目标仍有备选、但两者同时受限时该目标失去全部候选的耦合前体对。点击试算可撤销。
          </p>
        </>
      )}
    </Modal>
  );
}
