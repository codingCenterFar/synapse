import { planGoal } from '../assistant/mission/intent';
import { EXAMPLES } from '../data/examples';
import { moleculeIdentity, validateInput } from '../lib/chemistry';
import type { MoleculeExample } from '../types';
import { containsCredential } from './seat-ref';
import type { CampaignInput } from './campaign-types';
import type { LoopMetric } from './loop-types';

type Parsed = Omit<CampaignInput, 'target' | 'maxRounds' | 'width'> & {
  target: MoleculeExample;
  maxRounds?: number;
  width?: number;
};
type Intent = { problem: string; target?: MoleculeExample } | Parsed;
export const campaignExamples = [
  '研究阿司匹林，收率达到 80%，预算 625 元',
  '研究 SMILES CCOC(=O)c1ccccc1，纯度至少 95%，预算 1200 元',
  '研究布洛芬，用时不超过 90 分钟，预算 1500 元，最多 3 轮',
];
export const privateCampaignText = (q: string) =>
  containsCredential(q) ||
  /(?:密钥|密码|口令|access[_ -]?token|cookie|token|passwd|password|secret)\s*[:=：]\s*\S+|(?:https?|file):\/\//i.test(
    q,
  );

// Routing is intentionally wider than parsing. Incomplete research and budget
// requests must not fall through to a language provider or a stored chat turn.
export function campaignIntent(q: string) {
  const text = q.replace(/\s+/g, '');
  if (
    /^(?:打开|新建|启动|开始|发起|创建)?(?:一句话研究|自主研究授权|自主研究项目|目标与预算|持续研究项目)[！!。]*$/.test(
      text,
    )
  )
    return true;
  const budget = /预算|经费|[¥￥]|人民币|\d+(?:\.\d+)?元/.test(text);
  const target = /收率|产率|纯度|费用|成本|用时|时长/.test(text);
  const research = /研究|自主|合成|推理|SMILES|分子|目标|实验|项目/i.test(text);
  if (
    /还剩|剩余|余量|已用|已花|用掉|花了|用了|支出|预算明细|预算使用/.test(text) &&
    !/(?:收率|产率|纯度|成本|用时|时长)\D{0,6}[\d０-９]/.test(text)
  )
    return false;
  return (
    (budget &&
      (target ||
        /[\d０-９一二三四五六七八九十零百千万两]/.test(text) ||
        (research && /SMILES|阿司匹林|布洛芬|对乙酰氨基酚|苯/i.test(text)))) ||
    (target && research && /[\d０-９]/.test(text))
  );
}
const maxBudget = 10_000_000_000;
// Do not use floating-point multiplication for currency or silently round a
// requested cap. Digits after the decimal are checked in the written unit.
function amount(raw: string, wan = false) {
  const decimals = wan ? 6 : 2;
  const [whole, fraction = ''] = raw.replace(/,/g, '').split('.');
  if (fraction.length > decimals) return NaN;
  const value = Number(whole + fraction.padEnd(decimals, '0'));
  return Number.isSafeInteger(value) && value <= maxBudget ? value : NaN;
}
function count(raw: string) {
  if (/^[一二两三四五六七八九]$/.test(raw)) return '零一二三四五六七八九'.indexOf(raw.replace('两', '二'));
  return Number(raw);
}
const names: Record<string, LoopMetric> = {
  收率: 'yield',
  产率: 'yield',
  纯度: 'purity',
  用时: 'duration',
  时长: 'duration',
  时间: 'duration',
  成本: 'cost',
  费用: 'cost',
};
const goalPattern =
  /(?:目标|要求|希望)?(?:单次|每次|本次|单轮|每轮|实验|反应|合成)?(收率|产率|纯度|用时|时长|时间|成本|费用)\s*(?:目标|要求)?\s*(?:为|是|[:：])?\s*(>=|<=|≥|≤|不少于|不低于|至少|达到|提高到|提升至|不超过|不高于|至多|最多|控制在|低至|降至|降低到)?\s*(\d+(?:\.\d+)?)\s*(%|分钟|min|小时|元|CNY)\s*(以上|以下|以内|之内)?/gi;
const budgetPattern =
  /(?:总|项目|研究|实验)?(?:预算|经费)\s*(?:上限)?\s*(?:为|是|[:：]|设为|控制在)?\s*(?:≤|<=|最多|不超过|不高于)?\s*(?:人民币|¥|CNY)?\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*(万)?\s*(?:元(?:人民币)?|人民币|CNY)?\s*(?:以内|以下|之内)?/gi;
const roundsPattern =
  /(?:共|总共|最多|至多|不超过|最大|上限)\s*([一二两三四五六七八九]|\d+)\s*(?:轮|代)(?:研究|迭代|实验)?/g;
const widthPattern =
  /(?:每[代轮]\s*)?(?:并行|同时|并发)\s*(?:上限|最多|至多|不超过)?\s*([一二两三四五六七八九]|\d+)\s*(?:条|个|份)?(?:分支|方向|草稿|路线|实验)/g;
function readTarget(remainder: string): MoleculeExample | undefined {
  const plain = remainder
    .trim()
    .replace(/^[，,。；;、\s]+|[，,。；;、！!\s]+$/g, '')
    .trim();
  const subject = plain
    .replace(
      /^(?:(?:请|帮我|我要|我想|想要|开始|启动|发起|自动|自主|持续|为我|对(?!乙酰)|以|把|研究一下|研究|合成|逆合成|分析|目标分子|目标结构|目标|分子|结构)\s*)+(?:为|是|[:：])?\s*/,
      '',
    )
    .replace(/(?:作为目标|为目标|的|进行研究|进行逆合成|，?自动研究|，?持续研究)\s*$/, '')
    .trim();
  const explicit = /^SMILES[=:：\s]/i.test(subject);
  const token = subject.replace(/^SMILES\s*[:：=]?\s*/i, '').trim();
  const named = EXAMPLES.find((e) => e.name === token || e.englishName.toLowerCase() === token.toLowerCase());
  if (named) return explicit ? undefined : named;
  if (!token || token.length > 4096 || token.includes('((') || !/^[A-Za-z0-9@+#%=()[\]\\/:-]+$/.test(token))
    return;
  // Reuse the project's strict one-structure target and valence checks.
  // Keep the customer's traversal order, case, maps and stereochemistry.
  const g = planGoal('SMILES ' + token, undefined, true, 'local');
  if (!g || 'error' in g || g.scope !== 'full') return;
  try {
    validateInput({ smiles: token, mode: 'molecule' });
    if (moleculeIdentity(g.target.smiles) !== moleculeIdentity(token)) return;
    return { ...g.target, smiles: token };
  } catch {
    return;
  }
}

export function parseCampaign(text: string): Intent {
  const problem = (message: string) => ({ problem: message });
  if (text.length > 5000) return problem('输入过长，请仅保留一个目标分子、指标和预算。');
  if (privateCampaignText(text)) return problem('请移除账号、密钥或服务地址。');
  if (!text.trim()) return problem('请填写目标分子、定量指标和总预算。');
  if (
    /取消|暂停|不要|请勿|不提交|不允许|不想|停止|避免|假如|如果|假设|为什么|能否|是否|如何|[？?]|吗[。!！]?$/.test(
      text.trim(),
    )
  )
    return problem('这里只接受明确的研究目标。提问、否定或暂停指令不会启动研究。');
  const q = text
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[０-９]/g, (s) => String(s.charCodeAt(0) - 0xff10))
    .replace(/％/g, '%')
    .replace(/￥/g, '¥');
  const budgets = [...q.matchAll(budgetPattern)],
    goals = [...q.matchAll(goalPattern)],
    rounds = [...q.matchAll(roundsPattern)],
    widths = [...q.matchAll(widthPattern)];
  if (budgets.length > 1 || goals.length > 1 || rounds.length > 1 || widths.length > 1)
    return problem('存在重复或冲突的条件。请只保留一个目标指标、一份预算和一组范围。');
  const target = readTarget(
    q
      .replace(budgetPattern, ' ')
      .replace(goalPattern, ' ')
      .replace(roundsPattern, ' ')
      .replace(widthPattern, ' '),
  );
  const fail = (message: string) => ({ problem: message, target });
  if (!goals.length)
    return fail(
      '请给出一个含单位的目标，如收率至少 80%、纯度至少 95%、用时不超过 60 分钟或成本不超过 100 元。',
    );
  if (!budgets.length) return fail('请写明总预算，如“预算 625 元”。');
  const budgetCents = amount(budgets[0][1], !!budgets[0][2]);
  if (!budgetCents || budgetCents <= 0) return fail('预算须在 0.01 元至 1 亿元之间，精确到分。');
  const [, name, prefix, raw, rawUnit, suffix] = goals[0];
  const metric = names[name];
  const unit = rawUnit.toLowerCase();
  const percentage = metric === 'yield' || metric === 'purity';
  if (
    percentage
      ? unit !== '%'
      : metric === 'duration'
        ? !['min', '分钟', '小时'].includes(unit)
        : !['元', 'cny'].includes(unit)
  )
    return fail('指标与单位不匹配。收率和纯度用百分比，用时用分钟或小时，费用用元。');
  const value = metric === 'cost' ? amount(raw) / 100 : unit === '小时' ? Number(raw) * 60 : Number(raw);
  if (
    !Number.isFinite(value) ||
    value < 0 ||
    value > (percentage ? 100 : Number.MAX_SAFE_INTEGER) ||
    (value === 0 && /[1-9]/.test(raw))
  )
    return fail('请核对目标值。百分比须在 0 到 100 之间，用时和成本不能为负。');
  const min = /^(?:>=|≥|不少于|不低于|至少|达到|提高到|提升至)$/.test(prefix);
  const max = /^(?:<=|≤|不超过|不高于|至多|最多|低至|降至|降低到)$/.test(prefix);
  if ((min && suffix && suffix !== '以上') || (max && suffix === '以上'))
    return fail('目标上下限冲突，请明确使用 ≥ 或 ≤。');
  const operator = min || suffix === '以上' ? 'gte' : max || suffix ? 'lte' : percentage ? 'gte' : 'lte';
  const maxRounds = rounds.length ? count(rounds[0][1]) : undefined;
  const width = widths.length ? count(widths[0][1]) : undefined;
  if (maxRounds !== undefined && !(maxRounds >= 1 && maxRounds <= 8))
    return fail('最大代数须为 1 到 8，包含首轮。');
  if (width !== undefined && !(width >= 1 && width <= 3)) return fail('每代并行上限须为 1 到 3。');
  if (!target)
    return fail('请只保留一个可识别分子或单分子 SMILES。其他约束无法自动解释时，请勿省略，改为手动研究。');
  return { target, metric, goal: { operator, value }, budgetCents, maxRounds, width };
}

// An explicit intervention can only open the live project's confirmation
// sheet. It carries no authority and cannot edit a historical frame.
export function campaignIntervention(raw: string) {
  const q = raw
    .trim()
    .replace(/[。！!]$/, '')
    .replace(/\s/g, '')
    .replace(/^请/, '');
  if (/^(?:暂停|继续|恢复|终止)(?:当前)?(?:研究)?项目$/.test(q))
    return {
      action: q.startsWith('暂停')
        ? ('pause' as const)
        : q.startsWith('终止')
          ? ('stop' as const)
          : ('resume' as const),
    };
  const branch = /^(淘汰|优先衍生|优先保留|优先)(?:分支)?([A-C][1-8])$/i.exec(q);
  if (branch)
    return {
      action: branch[1] === '淘汰' ? ('retire' as const) : ('prioritize' as const),
      branchId: branch[2].toUpperCase(),
    };
  const cap =
    /^(?:把|将)?(?:当前)?(?:项目)?(?:总)?预算(?:改到|调整到|调整为|调到|设为|改为)(?:￥|¥)?(\d{1,9}(?:\.\d{1,2})?)元?$/.exec(
      q,
    );
  if (cap) return { action: 'budget' as const, amount: cap[1] };
}
