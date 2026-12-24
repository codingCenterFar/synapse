import { conditionDiffEntries, formatConditionSummary } from './adapter';
import { SCALE_TIERS } from './scale-rules';
import type { ProcessLedger } from './metrics';
import type {
  BranchRecord,
  MoleculeNode,
  PrecheckResult,
  ReactionCondition,
  ReactionNode,
  ScaleAlert,
  WorkbenchGraph,
  WorkbenchWorkspace,
} from './types';

export interface MoleculeDiffItem {
  identity: string;
  status: 'shared' | 'added' | 'removed' | 'roleChanged';
  left?: MoleculeNode;
  right?: MoleculeNode;
}

export interface ConditionDiffBadge {
  field: keyof ReactionCondition;
  label: string;
  before: string;
  after: string;
}

export interface ReactionDiffItem {
  signature: string;
  status: 'unchanged' | 'modified' | 'added' | 'removed';
  left?: ReactionNode;
  right?: ReactionNode;
  conditionDiffs: ConditionDiffBadge[];
  statusChanged: boolean;
  stepsChanged: boolean;
}

export interface BranchDiff {
  molecules: MoleculeDiffItem[];
  reactions: ReactionDiffItem[];
  summary: {
    sharedMolecules: number;
    addedMolecules: number;
    removedMolecules: number;
    roleChangedMolecules: number;
    modifiedReactions: number;
    addedReactions: number;
    removedReactions: number;
    brokenDelta: number;
  };
}

function reactionSignature(graph: WorkbenchGraph, rxn: ReactionNode): string {
  const inputs = rxn.inputIds
    .map((id) => graph.molecules[id]?.identity ?? id)
    .sort()
    .join('+');
  const output = graph.molecules[rxn.outputId]?.identity ?? rxn.outputId;
  return `${inputs}=>${output}`;
}

/**
 * F6.1: General bipartite branch diff aligning shared molecules by canonical
 * structure identity and matching reactions by (input identities => output identity)
 * with full condition-level diff badges.
 */
export function diffBranches(left: WorkbenchGraph, right: WorkbenchGraph): BranchDiff {
  const leftMols = new Map<string, MoleculeNode>();
  const rightMols = new Map<string, MoleculeNode>();

  for (const m of Object.values(left.molecules)) {
    if (!leftMols.has(m.identity)) leftMols.set(m.identity, m);
  }
  for (const m of Object.values(right.molecules)) {
    if (!rightMols.has(m.identity)) rightMols.set(m.identity, m);
  }

  const molecules: MoleculeDiffItem[] = [];
  const allIdentities = new Set([...leftMols.keys(), ...rightMols.keys()]);
  let sharedMolecules = 0;
  let addedMolecules = 0;
  let removedMolecules = 0;
  let roleChangedMolecules = 0;

  for (const identity of allIdentities) {
    const l = leftMols.get(identity);
    const r = rightMols.get(identity);
    if (l && r) {
      if (l.role !== r.role) {
        roleChangedMolecules++;
        molecules.push({ identity, status: 'roleChanged', left: l, right: r });
      } else {
        sharedMolecules++;
        molecules.push({ identity, status: 'shared', left: l, right: r });
      }
    } else if (r) {
      addedMolecules++;
      molecules.push({ identity, status: 'added', right: r });
    } else if (l) {
      removedMolecules++;
      molecules.push({ identity, status: 'removed', left: l });
    }
  }

  const leftRxns = new Map<string, ReactionNode>();
  const rightRxns = new Map<string, ReactionNode>();
  for (const r of Object.values(left.reactions)) {
    leftRxns.set(reactionSignature(left, r), r);
  }
  for (const r of Object.values(right.reactions)) {
    rightRxns.set(reactionSignature(right, r), r);
  }

  const reactions: ReactionDiffItem[] = [];
  const allSigs = new Set([...leftRxns.keys(), ...rightRxns.keys()]);
  let modifiedReactions = 0;
  let addedReactions = 0;
  let removedReactions = 0;

  for (const signature of allSigs) {
    const l = leftRxns.get(signature);
    const r = rightRxns.get(signature);
    if (l && r) {
      const conditionDiffs = conditionDiffEntries(l.conditions, r.conditions);
      const statusChanged = l.status !== r.status;
      const stepsChanged = l.estimatedSteps !== r.estimatedSteps;
      const modified = conditionDiffs.length > 0 || statusChanged || stepsChanged || l.name !== r.name;
      if (modified) modifiedReactions++;
      reactions.push({
        signature,
        status: modified ? 'modified' : 'unchanged',
        left: l,
        right: r,
        conditionDiffs,
        statusChanged,
        stepsChanged,
      });
    } else if (r) {
      addedReactions++;
      reactions.push({
        signature,
        status: 'added',
        right: r,
        conditionDiffs: [],
        statusChanged: false,
        stepsChanged: false,
      });
    } else if (l) {
      removedReactions++;
      reactions.push({
        signature,
        status: 'removed',
        left: l,
        conditionDiffs: [],
        statusChanged: false,
        stepsChanged: false,
      });
    }
  }

  const order = { modified: 0, added: 1, removed: 2, unchanged: 3 };
  reactions.sort((a, b) => order[a.status] - order[b.status]);

  return {
    molecules,
    reactions,
    summary: {
      sharedMolecules,
      addedMolecules,
      removedMolecules,
      roleChangedMolecules,
      modifiedReactions,
      addedReactions,
      removedReactions,
      brokenDelta: Object.keys(right.brokenLinks).length - Object.keys(left.brokenLinks).length,
    },
  };
}

function escapeMd(text: string): string {
  return text.replace(/[\r\n\t]+/g, ' ').replace(/([\\`*_[\]<>#|!])/g, '\\$1');
}

export function formatWorkbenchMarkdown(params: {
  workspace: WorkbenchWorkspace;
  branch: BranchRecord;
  baseline: BranchRecord;
  ledger: ProcessLedger;
  baselineLedger: ProcessLedger;
  diff: BranchDiff;
  scaleAlerts: ScaleAlert[];
  precheck: PrecheckResult | null;
}): string {
  const { workspace, branch, baseline, ledger, baselineLedger, diff, scaleAlerts, precheck } = params;
  const targetMeta = workspace.targets.find((t) => t.id === branch.targetId);
  const scaleMeta = SCALE_TIERS.find((s) => s.id === workspace.scale);
  const lines: string[] = [
    `# 路线沙盘评审报告 · ${escapeMd(branch.name)}`,
    '',
    `- 目标分子：${escapeMd(targetMeta?.name ?? '未知')}（\`${targetMeta?.smiles ?? ''}\`）`,
    `- 基准路线（只读）：${escapeMd(baseline.name)}`,
    `- 评估规模：${scaleMeta?.label ?? workspace.scale}（${scaleMeta?.range ?? ''}）`,
    `- 导出时间：${new Date().toISOString()}`,
    '',
    '> 本报告仅基于当前沙盘二分图拓扑、结构化反应条件与规则引擎计算，不代表库存、收率或实验室安全验收结论。',
    '',
    '## 一、工艺账本对比（vs Baseline）',
    '',
    '| 指标 | Baseline | 当前分支 | 增量 |',
    '| --- | ---: | ---: | ---: |',
    `| 总步数 | ${baselineLedger.totalSteps} | ${ledger.totalSteps} | ${ledger.totalSteps - baselineLedger.totalSteps >= 0 ? '+' : ''}${ledger.totalSteps - baselineLedger.totalSteps} |`,
    `| 最长线性步数 (LLS) | ${baselineLedger.lls} | ${ledger.lls} | ${ledger.lls - baselineLedger.lls >= 0 ? '+' : ''}${ledger.lls - baselineLedger.lls} |`,
    `| 收敛度 (总步数/LLS) | ${baselineLedger.convergenceIndex} | ${ledger.convergenceIndex} | ${(ledger.convergenceIndex - baselineLedger.convergenceIndex).toFixed(2)} |`,
    `| 起始原料数 | ${baselineLedger.startingCount} | ${ledger.startingCount} | ${ledger.startingCount - baselineLedger.startingCount >= 0 ? '+' : ''}${ledger.startingCount - baselineLedger.startingCount} |`,
    `| 保护基步骤占比 | ${baselineLedger.pgRatio}% | ${ledger.pgRatio}% | ${ledger.pgRatio - baselineLedger.pgRatio >= 0 ? '+' : ''}${ledger.pgRatio - baselineLedger.pgRatio}% |`,
    `| 主底物估算原子经济性 | ${baselineLedger.estimatedAtomEconomy ?? '—'}% | ${ledger.estimatedAtomEconomy ?? '—'}% | ${baselineLedger.estimatedAtomEconomy !== null && ledger.estimatedAtomEconomy !== null ? (ledger.estimatedAtomEconomy - baselineLedger.estimatedAtomEconomy).toFixed(1) + '%' : '—'} |`,
    `| 未闭合断链 / 人工经验步 | ${baselineLedger.brokenCount} / ${baselineLedger.manualCount} | ${ledger.brokenCount} / ${ledger.manualCount} | — |`,
    '',
    `*口径说明：${ledger.atomEconomyNote}。*`,
  ];

  lines.push('', '## 二、分支二分图差异（Diff）', '');
  lines.push(
    `共有分子 ${diff.summary.sharedMolecules} 个，角色变更 ${diff.summary.roleChangedMolecules} 个，新增 ${diff.summary.addedMolecules} 个，移除 ${diff.summary.removedMolecules} 个；反应步变更 ${diff.summary.modifiedReactions} 项，新增 ${diff.summary.addedReactions} 项，移除 ${diff.summary.removedReactions} 项。`,
  );
  for (const r of diff.reactions) {
    if (r.status === 'unchanged') continue;
    if (r.status === 'modified' && r.right) {
      const badges = r.conditionDiffs.map((d) => `${d.label}: ${escapeMd(d.before)} → ${escapeMd(d.after)}`);
      if (r.statusChanged) badges.push(`状态: ${r.left?.status} → ${r.right.status}`);
      if (r.stepsChanged) badges.push(`估算步数: ${r.left?.estimatedSteps} → ${r.right.estimatedSteps}`);
      lines.push(`- [变更] ${escapeMd(r.right.name)}：${badges.join('；') || '名称或备注已修改'}`);
    } else if (r.status === 'added' && r.right) {
      lines.push(`- [新增] ${escapeMd(r.right.name)}（${escapeMd(formatConditionSummary(r.right.conditions))}）`);
    } else if (r.status === 'removed' && r.left) {
      lines.push(`- [移除] ${escapeMd(r.left.name)}`);
    }
  }

  lines.push('', '## 三、放大压力风险点', '');
  if (!scaleAlerts.length) {
    const hasBlank = Object.values(branch.graph.reactions).some(
      (r) =>
        r.status !== 'manual' &&
        (!r.conditions.solvent.trim() ||
          r.conditions.temperatureC === null ||
          !r.conditions.purification.trim()),
    );
    lines.push(
      hasBlank
        ? '未检出结构固有高危放大红线，但部分步骤尚未指定完整溶剂、温度或纯化方式（条件待补全，暂不判定为循证通过）。'
        : '当前规模下所有反应机理与已设定条件均通过 ICH Q3C / Q3D / CHEM21 规则核验。',
    );
  } else {
    for (const a of scaleAlerts) {
      const std = a.standard ? `（${escapeMd(a.standard)}）` : '';
      lines.push(
        `- [${a.severity === 'error' ? '瓶颈' : '提醒'}] ${escapeMd(a.title)}${std}：${escapeMd(a.detail)}`,
      );
    }
  }

  if (precheck) {
    lines.push('', `## 四、化学规则预检（${precheck.engine === 'rdkit' ? 'RDKit SMARTS' : '离线快速预检'} · ${precheck.elapsedMs}ms）`, '');
    if (!precheck.issues.length) {
      lines.push('未检出结构解析、黑名单或官能团冲突问题。');
    } else {
      for (const issue of precheck.issues) {
        lines.push(`- [${issue.severity}] ${escapeMd(issue.title)}：${escapeMd(issue.detail)}`);
      }
    }
  }

  const manualSteps = Object.values(branch.graph.reactions).filter((r) => r.status === 'manual');
  if (manualSteps.length) {
    lines.push('', '## 五、人工经验步记录', '');
    for (const m of manualSteps) {
      lines.push(`- ${escapeMd(m.name)}（估算 ${m.estimatedSteps} 步）：${escapeMd(m.manualNotes || m.description || '未填备注')}`);
    }
  }

  const critiques = branch.critiques ?? [];
  if (critiques.length) {
    const dimLabels: Record<string, string> = {
      convergence: '收敛性',
      selectivity: '选择性与副反应',
      protecting_groups: '保护基冗余',
      workup: '后处理难度',
    };
    const decLabels: Record<string, string> = {
      accepted: '已采纳',
      dismissed: '已忽略',
      pending: '待决定',
    };
    lines.push(
      '',
      `## 六、AI 化学挑刺处理记录（${branch.critiqueEngine === 'llm' ? `LLM: ${escapeMd(branch.critiqueModel ?? 'enterprise')}` : '规则辅助挑刺'}）`,
      '',
    );
    for (const c of critiques) {
      const dim = dimLabels[c.dimension] ?? c.dimension;
      const dec = decLabels[c.decision] ?? c.decision;
      const reason = c.decision === 'dismissed' && c.dismissReason ? ` · 忽略理由：${escapeMd(c.dismissReason)}` : '';
      lines.push(
        `- [${dec}][${dim}] ${escapeMd(c.title)}：${escapeMd(c.rationale)}（建议：${escapeMd(c.suggestion)}${reason}）`,
      );
    }
  }

  return lines.join('\n') + '\n';
}
