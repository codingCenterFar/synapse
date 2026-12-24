/**
 * F5.2 / F5.3: 4-dimension pure-chemistry AI Critique service for Route Workbench.
 * Evaluates: convergence, selectivity, protecting_groups, workup.
 * Calls configured enterprise LLM when available; transparently falls back to
 * deterministic structural heuristics when no external/intranet LLM is configured.
 */
import { languageConfig, workbenchCompletion } from './enterprise-llm.mjs';

const DIMENSIONS = new Set(['convergence', 'selectivity', 'protecting_groups', 'workup']);
const SEVERITIES = new Set(['error', 'warn', 'info']);

export function buildCritiqueMessages(payload) {
  const { targetName, scale, ledger, molecules, reactions, issues, scaleAlerts, focusTopic } = payload;
  const molLines = (molecules || [])
    .slice(0, 60)
    .map((m) => `- [${m.id}] (${m.role}) ${m.name} | SMILES: ${m.smiles}`)
    .join('\n');
  const rxnLines = (reactions || [])
    .slice(0, 40)
    .map((r) => {
      const c = r.conditions || {};
      const cond = [
        c.catalyst && `催化:${c.catalyst}`,
        c.ligand && `配体:${c.ligand}`,
        c.solvent && `溶剂:${c.solvent}`,
        c.reagents && `试剂:${c.reagents}`,
        c.temperatureC != null && `${c.temperatureC}℃`,
        c.concentrationM != null && `${c.concentrationM}M`,
        c.purification && `纯化:${c.purification}`,
      ]
        .filter(Boolean)
        .join(', ');
      return `- [${r.id}] ${r.name} (${r.status}, ${r.estimatedSteps}步): (${(r.inputIds || []).join(' + ')}) -> ${r.outputId} | 条件: ${cond || '未指定'}`;
    })
    .join('\n');

  const diagLines = [
    ...(scaleAlerts || []).map((a) => `- [放大/${a.severity}] ${a.title}: ${a.detail}`),
    ...(issues || []).map((i) => `- [预检/${i.severity}] ${i.title}: ${i.detail}`),
  ]
    .slice(0, 20)
    .join('\n');

  const system = [
    '你是资深有机合成与工艺化学评审专家（纯化学视角，不涉及 ERP/库存/采购价格）。',
    '请严格从以下 4 个纯化学维度审视给定合成路线，指出真正影响路线成败或工艺可行性的问题并给出可执行化学替代思路：',
    '1. convergence（路线收敛性：线性步数、关键片段拼接时机）',
    '2. selectivity（化学/区域/立体选择性与潜在副反应）',
    '3. protecting_groups（保护基引入/脱除冗余度与无保护替代策略）',
    '4. workup（后处理、纯化方式、溶剂回收与放大可操作性）',
    '只输出一个合法 JSON 对象，禁止输出任何 Markdown 之外的废话，格式如下：',
    '{"critiques":[{"dimension":"convergence|selectivity|protecting_groups|workup","severity":"error|warn|info","title":"简短标题(<=28字)","rationale":"纯化学依据(<=120字)","suggestion":"具体替代建议(<=140字)","targetNodeId":"可选，必须来自输入分子ID","targetReactionId":"可选，必须来自输入反应ID"}]}',
    '每个维度最多 1–2 条，总数 3–6 条；若某反应/分子 ID 不确定则省略该字段，不得编造 ID。',
  ].join('\n');

  const user = [
    `目标分子：${targetName || '未命名'}`,
    `评估规模：${scale || 'g'}`,
    `当前账本：总步数 ${ledger?.totalSteps ?? '?'}，LLS ${ledger?.lls ?? '?'}，收敛度 ${ledger?.convergenceIndex ?? '?'}，外购原料 ${ledger?.startingCount ?? '?'}，保护基占比 ${ledger?.pgRatio ?? 0}%`,
    focusTopic ? `重点追问：${focusTopic}` : '',
    '',
    '【分子节点】',
    molLines || '无',
    '',
    '【反应节点】',
    rxnLines || '无',
    '',
    '【已有规则与放大诊断】',
    diagLines || '无',
  ]
    .filter(Boolean)
    .join('\n');

  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

export function parseCritiqueReply(raw, validNodeIds, validReactionIds) {
  const cleaned = String(raw || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  let parsed;
  try {
    parsed = JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    return null;
  }
  const rows = Array.isArray(parsed?.critiques) ? parsed.critiques : null;
  if (!rows) return null;

  const out = [];
  for (let i = 0; i < Math.min(rows.length, 8); i++) {
    const item = rows[i];
    if (!item || typeof item !== 'object') continue;
    const dimension = DIMENSIONS.has(item.dimension) ? item.dimension : 'selectivity';
    const severity = SEVERITIES.has(item.severity) ? item.severity : 'warn';
    const title = String(item.title || '').trim().slice(0, 60);
    const rationale = String(item.rationale || '').trim().slice(0, 260);
    const suggestion = String(item.suggestion || '').trim().slice(0, 280);
    if (!title || !rationale) continue;
    const targetNodeId =
      typeof item.targetNodeId === 'string' && validNodeIds.has(item.targetNodeId)
        ? item.targetNodeId
        : undefined;
    const targetReactionId =
      typeof item.targetReactionId === 'string' && validReactionIds.has(item.targetReactionId)
        ? item.targetReactionId
        : undefined;
    out.push({
      id: `crt-llm-${i + 1}-${Date.now().toString(36)}`,
      dimension,
      severity,
      title,
      rationale,
      suggestion: suggestion || '建议在小试阶段通过对照条件验证替代方案。',
      ...(targetNodeId && { targetNodeId }),
      ...(targetReactionId && { targetReactionId }),
      decision: 'pending',
    });
  }
  return out.length ? out : null;
}

export function heuristicCritiqueFallback(payload) {
  const { ledger, reactions = [], issues = [], scaleAlerts = [], scale = 'g', focusTopic } = payload;
  const cards = [];
  const stamp = Date.now().toString(36);
  const firstRxn = reactions[0];

  // 1. Convergence
  const totalSteps = Number(ledger?.totalSteps ?? reactions.length ?? 0);
  const lls = Number(ledger?.lls ?? totalSteps);
  if (totalSteps >= 3 && lls === totalSteps) {
    cards.push({
      id: `crt-h-conv-${stamp}`,
      dimension: 'convergence',
      severity: totalSteps >= 5 ? 'warn' : 'info',
      title: `路线呈纯线性推进（LLS = ${lls}/${totalSteps}）`,
      rationale: '当前所有转化串联在单一主链上，末步任何收率损失都会放大前序中间体的单耗。',
      suggestion: '考虑将后期引入的侧链改为独立合成片段后于倒数 1–2 步会聚拼接，或评估中间体直接外购截断。',
      ...(firstRxn && { targetReactionId: firstRxn.id }),
      decision: 'pending',
    });
  } else {
    cards.push({
      id: `crt-h-conv-${stamp}`,
      dimension: 'convergence',
      severity: 'info',
      title: `收敛度表现良好（总 ${totalSteps} 步 / LLS ${lls}）`,
      rationale: '当前骨架具备并行片段汇合特征，总线性长度较短，有利于控制单批周期。',
      suggestion: '优先核查会聚偶联步的过量比（eq）与双组分当量匹配，避免贵重片段浪费。',
      ...(firstRxn && { targetReactionId: firstRxn.id }),
      decision: 'pending',
    });
  }

  // 2. Selectivity & side reactions
  const fgIssues = issues.filter((i) => i.category === 'fg-conflict' || i.category === 'atom-balance');
  if (fgIssues.length > 0) {
    const top = fgIssues[0];
    cards.push({
      id: `crt-h-sel-${stamp}`,
      dimension: 'selectivity',
      severity: top.severity === 'error' ? 'error' : 'warn',
      title: top.title.slice(0, 48),
      rationale: top.detail,
      suggestion: '核查反应活性位点竞争顺序，必要时调整加料顺序、降低温度或切换更高化学选择性催化体系。',
      ...(top.nodeId && { targetNodeId: top.nodeId }),
      ...(top.reactionId && { targetReactionId: top.reactionId }),
      decision: 'pending',
    });
  } else {
    cards.push({
      id: `crt-h-sel-${stamp}`,
      dimension: 'selectivity',
      severity: 'info',
      title: '建议核验关键步骤的区域/立体选择性',
      rationale: '规则预检未发现显式官能团冲突，但模型预测路线尚未给出具体溶剂/配体对异构体比例的影响。',
      suggestion: '对含多官能团或手性中心的步骤补充温和碱/配体筛选条件，并在反应节点记录验证备注。',
      ...(firstRxn && { targetReactionId: firstRxn.id }),
      decision: 'pending',
    });
  }

  // 3. Protecting groups
  const pgSteps = Number(ledger?.pgSteps ?? 0);
  const pgRatio = Number(ledger?.pgRatio ?? 0);
  if (pgSteps > 0) {
    const pgRxn = reactions.find((r) => r.conditions?.isProtectingGroup === true) ?? firstRxn;
    cards.push({
      id: `crt-h-pg-${stamp}`,
      dimension: 'protecting_groups',
      severity: pgRatio >= 30 ? 'warn' : 'info',
      title: `包含 ${pgSteps} 步保护基操作（占比 ${pgRatio}%）`,
      rationale: '上/脱保护操作增加非成键步骤与三废排放，同时可能引入额外的脱保护条件兼容性风险。',
      suggestion: '评估是否可通过调整官能团转化顺序（如延迟还原或原位瞬态保护）削减保护基步数。',
      ...(pgRxn && { targetReactionId: pgRxn.id }),
      decision: 'pending',
    });
  } else {
    cards.push({
      id: `crt-h-pg-${stamp}`,
      dimension: 'protecting_groups',
      severity: 'info',
      title: '无显式保护基冗余步骤',
      rationale: '当前分支未标记保护/脱保护步骤，步骤经济性较好。',
      suggestion: '若底物存在游离氨基/羟基，仍需在小试中确认无保护条件下不会产生二聚或过酰化副产物。',
      decision: 'pending',
    });
  }

  // 4. Workup & purification
  const workupAlert = scaleAlerts.find((a) =>
    ['chromatography', 'solvent-class', 'high-dilution', 'cryogenic', 'low-temp'].includes(a.rule),
  );
  if (workupAlert) {
    cards.push({
      id: `crt-h-wk-${stamp}`,
      dimension: 'workup',
      severity: workupAlert.severity,
      title: workupAlert.title.slice(0, 48),
      rationale: workupAlert.detail,
      suggestion:
        workupAlert.rule === 'chromatography'
          ? '优先尝试成盐打浆、良/不良溶剂重结晶或活性炭脱色过滤以替代硅胶柱层析。'
          : workupAlert.rule === 'solvent-class'
            ? '建议在克级阶段并行筛选 2-MeTHF、EtOAc、EtOH 或庚烷等绿色工艺溶剂。'
            : '建议探索滴加控温、提高底物浓度或改用连续流微反应器以降低放大后处理与传热压力。',
      ...(workupAlert.reactionId && { targetReactionId: workupAlert.reactionId }),
      decision: 'pending',
    });
  } else {
    cards.push({
      id: `crt-h-wk-${stamp}`,
      dimension: 'workup',
      severity: 'info',
      title: `补充「${scale}」规模下的后处理与纯化方案`,
      rationale: focusTopic
        ? `针对「${focusTopic}」，当前反应节点尚未填全溶剂与纯化方式。`
        : '部分反应步尚未指定明确溶剂与纯化工艺，可能掩盖乳化、难滤或高沸点溶剂脱除问题。',
      suggestion: '建议在关键反应节点补齐溶剂、浓度与纯化方式（如重结晶/打浆），以便放大滑块精准预警。',
      ...(firstRxn && { targetReactionId: firstRxn.id }),
      decision: 'pending',
    });
  }

  return cards;
}

export async function runWorkbenchCritique(
  payload,
  { env = process.env, completionImpl = workbenchCompletion, signal } = {},
) {
  const validNodeIds = new Set((payload.molecules || []).map((m) => m.id));
  const validReactionIds = new Set((payload.reactions || []).map((r) => r.id));
  const config = languageConfig(env);

  if (['compatible', 'deepseek', 'deepseek-cloud'].includes(config.provider)) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 25_000);
    const onParentAbort = () => ctrl.abort();
    signal?.addEventListener('abort', onParentAbort, { once: true });
    try {
      const messages = buildCritiqueMessages(payload);
      const raw = await completionImpl(config, messages, ctrl.signal, 1600);
      const critiques = parseCritiqueReply(raw, validNodeIds, validReactionIds);
      if (critiques) {
        return {
          ok: true,
          engine: 'llm',
          model: config.model,
          critiques,
        };
      }
      return {
        ok: true,
        engine: 'heuristic-fallback',
        fallbackReason: 'LLM 返回未通过结构化 JSON 校验，已降级为规则辅助挑刺。',
        critiques: heuristicCritiqueFallback(payload),
      };
    } catch (err) {
      if (signal?.aborted) throw err;
      return {
        ok: true,
        engine: 'heuristic-fallback',
        fallbackReason: '内网 LLM 暂不可达或响应超时，已自动降级为纯化学规则辅助挑刺。',
        critiques: heuristicCritiqueFallback(payload),
      };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onParentAbort);
    }
  }

  return {
    ok: true,
    engine: 'heuristic-fallback',
    fallbackReason: '当前未配置内网/企业 LLM（SYNAPSE_LLM_PROVIDER），已基于当前拓扑与 RDKit 诊断生成规则挑刺。',
    critiques: heuristicCritiqueFallback(payload),
  };
}
