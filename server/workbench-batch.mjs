/**
 * F3.3 (P2): Global Batch Natural-Language Command engine for Route Workbench.
 * Deterministic chemical query matcher runs in <5ms for zero-hallucination node selection,
 * optionally enriched by configured enterprise LLM for deeper alternative recommendations.
 */
import { languageConfig, workbenchCompletion } from './enterprise-llm.mjs';

const PATTERNS = [
  {
    id: 'palladium',
    queryRe: /钯|pd\b|贵金属|precious|rh\b|ir\b|pt\b|ru\b/i,
    matchRxn: (r, text) => /(?:^|[\s,+/;(])(Pd|Rh|Ir|Pt|Au|Ru|钯|铑|铱|铂)(?:[\s,+/;()0-9]|$)/i.test(text),
    title: '含钯/贵金属催化步骤',
    suggestion: '评估 Ni/Cu/Fe 廉价金属催化体系、无金属偶联或提前引入对应键以减少贵金属成本与重金属残留。',
    patchConditions: { catalyst: 'NiCl2(dppp)（无钯候选）' },
  },
  {
    id: 'chromatography',
    queryRe: /柱层析|过柱|硅胶|纯化|chromatograph|hplc/i,
    matchRxn: (r, text) => /柱层析|硅胶柱|过柱|prep-?hplc|chromatograph|column/i.test(text),
    title: '依赖柱层析纯化步骤',
    suggestion: '优先探索重结晶、打浆、成盐析晶或减压蒸馏工艺替代过柱纯化。',
    patchConditions: { purification: '重结晶' },
  },
  {
    id: 'cryogenic',
    queryRe: /低温|深冷|-20|-78|超低温|cryo/i,
    matchRxn: (r) => r.conditions?.temperatureC != null && Number(r.conditions.temperatureC) <= -20,
    title: '低于 -20℃ 深冷控制步骤',
    suggestion: '考察滴加控温升温至 0–10℃ 的选择性耐受窗口，或改用连续流微反应器缓解传热限制。',
    patchConditions: { temperatureC: 0 },
  },
  {
    id: 'restricted_solvent',
    queryRe: /溶剂|dcm|dmf|二氯甲烷|氯仿|苯|乙醚|二氧六环|绿色/i,
    matchRxn: (r) =>
      /(?:^|[\s,+/;，；])(DCM|CH2Cl2|二氯甲烷|乙醚|Et2O|DMF|NMP|HMPA|CCl4|氯仿|CHCl3|二氧六环|dioxane|纯苯)(?:$|[\s,+/;，；])/i.test(
        String(r.conditions?.solvent || ''),
      ),
    title: '使用受限/高危溶剂步骤',
    suggestion: '建议替换为 2-MeTHF、EtOAc、EtOH、IPAc 或 DMSO/水等工艺友好溶剂。',
    patchConditions: { solvent: '2-MeTHF / EtOAc' },
  },
  {
    id: 'protecting_group',
    queryRe: /保护基|脱保护|上保护|pg\b|boc|cbz|tbs/i,
    matchRxn: (r, text) =>
      r.conditions?.isProtectingGroup === true ||
      /保护|脱保护|protect|deprotect|boc|cbz|fmoc|tbs|thp|mom/i.test(text),
    title: '保护/脱保护步骤',
    suggestion: '检查是否可通过调整官能团转化顺序或采用原位瞬态保护消除冗余保护基操作。',
  },
  {
    id: 'manual',
    queryRe: /人工|经验步|manual/i,
    matchRxn: (r) => r.status === 'manual',
    title: '人工经验步',
    suggestion: '进入中试/实验编排前请补全中间体结构、投料比及关键中控指标（IPC）。',
  },
  {
    id: 'dilution',
    queryRe: /稀释|浓度|高稀|dilution/i,
    matchRxn: (r) => r.conditions?.concentrationM != null && Number(r.conditions.concentrationM) < 0.1,
    title: '高稀释度反应步骤',
    suggestion: '在小试阶段验证 0.25–0.5 M 较高浓度下的收率与副产物变化，以提升釜效。',
    patchConditions: { concentrationM: 0.3 },
  },
];

function rxnText(r) {
  const c = r.conditions || {};
  return [
    r.name,
    r.description,
    c.catalyst,
    c.ligand,
    c.solvent,
    c.reagents,
    c.purification,
    c.notes,
    r.manualNotes,
  ]
    .filter(Boolean)
    .join(' ');
}

export function deterministicBatchCommand(payload) {
  const instruction = String(payload.instruction || '').trim();
  const reactions = Array.isArray(payload.reactions) ? payload.reactions : [];
  const molecules = Array.isArray(payload.molecules) ? payload.molecules : [];
  const issues = Array.isArray(payload.issues) ? payload.issues : [];
  const scaleAlerts = Array.isArray(payload.scaleAlerts) ? payload.scaleAlerts : [];

  const matchedRxns = new Set();
  const matchedMols = new Set();
  const suggestions = [];

  const activePatterns = PATTERNS.filter((p) => p.queryRe.test(instruction));

  // Hazard / blacklist / conflict query support
  const wantsHazards = /高危|冲突|黑名单|警告|瓶颈|风险|问题|异常/i.test(instruction);
  if (wantsHazards) {
    for (const alert of scaleAlerts) {
      if (alert.reactionId) {
        matchedRxns.add(alert.reactionId);
        suggestions.push({
          id: `bat-sc-${alert.id}`,
          targetReactionId: alert.reactionId,
          title: alert.title,
          currentSummary: alert.detail,
          alternativeSuggestion: '建议优先优化条件参数或替换为放大友好工艺。',
        });
      }
    }
    for (const issue of issues) {
      if (issue.nodeId) matchedMols.add(issue.nodeId);
      if (issue.reactionId) matchedRxns.add(issue.reactionId);
      suggestions.push({
        id: `bat-is-${issue.id}`,
        ...(issue.nodeId && { targetNodeId: issue.nodeId }),
        ...(issue.reactionId && { targetReactionId: issue.reactionId }),
        title: issue.title,
        currentSummary: issue.detail,
        alternativeSuggestion: '请核对反应选择性、官能团兼容顺序或替换对应前体。',
      });
    }
  }

  for (const pat of activePatterns) {
    for (const r of reactions) {
      const text = rxnText(r);
      if (pat.matchRxn(r, text)) {
        matchedRxns.add(r.id);
        suggestions.push({
          id: `bat-${pat.id}-${r.id}`,
          targetReactionId: r.id,
          title: `${r.name} · ${pat.title}`,
          currentSummary: text.slice(0, 140),
          alternativeSuggestion: pat.suggestion,
          ...(pat.patchConditions && { patchConditions: pat.patchConditions }),
        });
      }
    }
  }

  // Fallback literal keyword search across molecule/reaction names & conditions
  if (!activePatterns.length && !wantsHazards && instruction) {
    const tokens = instruction
      .split(/[\s,，。；;、/]+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2 && !/^(标出|列出|找出|所有|全部|检查|建议|步骤|分子|以及|并给)$/.test(s));
    for (const r of reactions) {
      const text = rxnText(r).toLowerCase();
      if (tokens.some((tok) => text.includes(tok.toLowerCase()))) {
        matchedRxns.add(r.id);
        suggestions.push({
          id: `bat-kw-r-${r.id}`,
          targetReactionId: r.id,
          title: `命中关键词：${r.name}`,
          currentSummary: rxnText(r).slice(0, 140),
          alternativeSuggestion: '可在画布选中该反应节点进一步编辑条件或启动 AI 挑刺团。',
        });
      }
    }
    for (const m of molecules) {
      const text = `${m.name} ${m.smiles}`.toLowerCase();
      if (tokens.some((tok) => text.includes(tok.toLowerCase()))) {
        matchedMols.add(m.id);
        suggestions.push({
          id: `bat-kw-m-${m.id}`,
          targetNodeId: m.id,
          title: `命中分子：${m.name}`,
          currentSummary: `SMILES: ${m.smiles}`,
          alternativeSuggestion: '可在画布点击该分子节点进行结构替换、剪枝或加入黑名单。',
        });
      }
    }
  }

  const deduped = [];
  const seen = new Set();
  for (const s of suggestions) {
    const key = `${s.targetReactionId || ''}|${s.targetNodeId || ''}|${s.title}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(s);
  }

  const summary =
    deduped.length > 0
      ? `已定位 ${matchedRxns.size} 个反应步、${matchedMols.size} 个分子节点，生成 ${deduped.length} 条可核查建议。`
      : '当前分支未命中与该指令匹配的反应步或分子节点；请确认对应步骤已填写催化剂/溶剂/纯化条件。';

  return {
    ok: true,
    engine: 'rule-batch',
    summary,
    matchedReactionIds: [...matchedRxns],
    matchedMoleculeIds: [...matchedMols],
    suggestions: deduped.slice(0, 20),
  };
}

export async function runWorkbenchBatchCommand(
  payload,
  { env = process.env, completionImpl = workbenchCompletion, signal } = {},
) {
  const base = deterministicBatchCommand(payload);
  const config = languageConfig(env);
  if (!['compatible', 'deepseek', 'deepseek-cloud'].includes(config.provider)) {
    return base;
  }

  // Enrich with enterprise LLM pure-chemistry alternatives when configured
  const validRxns = new Set((payload.reactions || []).map((r) => r.id));
  const validMols = new Set((payload.molecules || []).map((m) => m.id));
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20_000);
  const onAbort = () => ctrl.abort();
  signal?.addEventListener('abort', onAbort, { once: true });

  try {
    const rxnList = (payload.reactions || [])
      .slice(0, 35)
      .map((r) => `- [${r.id}] ${r.name}: ${rxnText(r)}`)
      .join('\n');
    const messages = [
      {
        role: 'system',
        content:
          '你是工艺化学批量诊断助手。根据用户指令筛选给定路线中匹配的反应或分子，并给出具体纯化学替代方案。仅输出 JSON：{"summary":"简短总结","suggestions":[{"targetReactionId":"可选真实ID","targetNodeId":"可选真实ID","title":"标题","currentSummary":"现状","alternativeSuggestion":"替代建议"}]}。严禁编造不存在的 ID。',
      },
      {
        role: 'user',
        content: `用户指令：${payload.instruction}\n目标规模：${payload.scale || 'g'}\n反应列表：\n${rxnList || '无'}`,
      },
    ];
    const raw = await completionImpl(config, messages, ctrl.signal, 1200);
    const cleaned = String(raw || '')
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    const s = cleaned.indexOf('{');
    const e = cleaned.lastIndexOf('}');
    if (s !== -1 && e > s) {
      const parsed = JSON.parse(cleaned.slice(s, e + 1));
      if (Array.isArray(parsed?.suggestions) && parsed.suggestions.length > 0) {
        const llmSugs = parsed.suggestions
          .slice(0, 12)
          .map((item, idx) => {
            const targetReactionId =
              typeof item.targetReactionId === 'string' && validRxns.has(item.targetReactionId)
                ? item.targetReactionId
                : undefined;
            const targetNodeId =
              typeof item.targetNodeId === 'string' && validMols.has(item.targetNodeId)
                ? item.targetNodeId
                : undefined;
            if (!item.title || (!targetReactionId && !targetNodeId)) return null;
            return {
              id: `bat-llm-${idx + 1}-${Date.now().toString(36)}`,
              ...(targetReactionId && { targetReactionId }),
              ...(targetNodeId && { targetNodeId }),
              title: String(item.title).slice(0, 64),
              currentSummary: String(item.currentSummary || '').slice(0, 160),
              alternativeSuggestion: String(item.alternativeSuggestion || '').slice(0, 260),
            };
          })
          .filter(Boolean);
        if (llmSugs.length) {
          const rxnSet = new Set([...base.matchedReactionIds, ...llmSugs.map((x) => x.targetReactionId).filter(Boolean)]);
          const molSet = new Set([...base.matchedMoleculeIds, ...llmSugs.map((x) => x.targetNodeId).filter(Boolean)]);
          return {
            ok: true,
            engine: 'llm',
            model: config.model,
            summary: String(parsed.summary || base.summary).slice(0, 200),
            matchedReactionIds: [...rxnSet],
            matchedMoleculeIds: [...molSet],
            suggestions: llmSugs,
          };
        }
      }
    }
  } catch (err) {
    if (signal?.aborted) throw err;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
  return base;
}
