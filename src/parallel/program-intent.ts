import { planGoal } from '../assistant/mission/intent';
import { EXAMPLES } from '../data/examples';
import { campaignIntervention, privateCampaignText } from './campaign-intent';
import type { LoopMetric } from './loop-types';
import type { ProgramInput } from './program-types';

export const programExamples = [
  '探索芳香酯的绿色合成，总预算 625 元',
  '探索酰胺类的合成路线，目标纯度 95%，预算 750 元',
  '探索芳香醚的低成本合成，总预算 1000 元',
];

type ParsedProgram = Omit<ProgramInput, 'maxRounds' | 'maxProjects'> & {
  suggested: boolean;
  maxProjects?: number;
  maxRounds?: number;
};

const normalized = (text: string) =>
  text
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[０-９]/g, (x) => String(x.charCodeAt(0) - 0xff10))
    .replace(/％/g, '%')
    .replace(/￥/g, '¥');
const entry =
  /^(?:请|帮我)?(?:打开|发起|创建|开始|进入|新建)?(?:从方向开始研究|研究方向授权|方向探索|方向研究|研究方向探索|宽方向研究|自主探索方向)[。!！]?$/;
const price =
  /(?:总|项目|研究|实验)?(?:预算|经费)\s*(?:上限)?\s*(?:为|是|[:：]|设为|控制在)?\s*(?:≤|<=|最多|不超过|不高于)?\s*(?:人民币|¥|CNY)?\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*(万)?\s*(?:元(?:人民币)?|人民币|CNY)?\s*(?:以内|以下|之内)?/gi;
const outcome =
  /(?:目标|要求|希望)?(?:单次|每次|本次|单轮|每轮|实验|反应|合成)?(收率|产率|纯度|用时|时长|时间|成本|费用)\s*(?:目标|要求)?\s*(?:为|是|[:：])?\s*(>=|<=|≥|≤|不少于|不低于|至少|达到|提高到|提升至|不超过|不高于|至多|最多|控制在|降至|降低到)?\s*(\d+(?:\.\d+)?)\s*(%|分钟|min|小时|元|CNY)\s*(以上|以下|以内|之内)?/gi;
const projects = /(?:共|最多|上限|至多|不超过|并行)\s*([一二两三四五六七八九]|\d+)\s*(?:个)?(?:研究)?项目/g;
const rounds = /(?:每(?:个)?项目)?(?:共|最多|上限|至多|不超过)\s*([一二两三四五六七八九]|\d+)\s*(?:轮|代)/g;
const prefix =
  /^(?:(?:请|我想|帮我|为我|试着|启动|发起|开始|开展|针对|关于|围绕|聚焦|自主|持续|自动|探索一下|探索|寻找|筛选|发现|研究方向|研究一下|研究|调研|探究|研发|方向)\s*)+(?:为|是|[:：])?\s*/;
const strip = (s: string) => s.replace(/^[，,。;；、\s]+|[，,。;；、！!\s]+$/g, '').trim();
const topicOf = (text: string) =>
  strip(
    strip(text.replace(price, ' ').replace(outcome, ' ').replace(projects, ' ').replace(rounds, ' ')).replace(
      prefix,
      '',
    ),
  );

export function existingStudyCommand(raw: string) {
  const q = raw.replace(/\s/g, '');
  return (
    !!campaignIntervention(q) ||
    /取消|暂停|停止|结束|终止|撤销|不要|不想|暂不|先别|别再|禁止|请勿|不允许|不提交|不需要|不用|别启动|别研究|别探索|如果|假如|假设|能否|是否|为什么|为何|如何|怎么|什么|哪个|多少|哪些|哪种|几轮|几个|还剩|剩余|余量|已花|已用|已预留|支出|用了|花了|预算使用|预算明细|[?？]|吗[。!！]?$/.test(
      q,
    ) ||
    /^(?:请|帮我|替我)?(?:查询|查看|解释|总结|介绍|恢复|继续|调整|修改|增加|减少|追加|缩减|调低|提高|下调|更新|削减|重设|取消|淘汰|优先)/.test(
      q,
    ) ||
    /(?:预算|经费)(?:改|调|增|补|追加|如何|修改|减|降|还|用|重新|剩|变更|提升|提高)/.test(q)
  );
}

function specific(topic: string) {
  if (/SMILES|目标分子|具体分子|当前分子|这个分子|画布|逆合成推理|当前实验|多分支研究/i.test(topic))
    return true;
  const simple = topic
    .replace(/^(?:以|把|分析|合成|逆合成)\s*/, '')
    .replace(/(?:为目标|作为目标|的)$/, '')
    .trim();
  if (EXAMPLES.some((e) => e.name === simple || e.englishName.toLowerCase() === simple.toLowerCase()))
    return true;
  if (/阿司匹林|布洛芬|对乙酰氨基酚|^苯(?:的|$)|\b(?:aspirin|benzene|ibuprofen|paracetamol)\b/i.test(topic))
    return true;
  // Use the same local structure parser as the single-target entry. Do not
  // interpret invalid/partial SMILES or reaction strings as keyword searches.
  for (const token of topic.split(/[\s，,；;、\u3400-\u9fff]+/)) {
    if (!/[A-Za-z]/.test(token)) continue;
    if (/[()[\]@=#$>\\/]/.test(token)) return true;
    const parsed = planGoal('SMILES ' + token, undefined, true, 'local');
    if (parsed && !('error' in parsed)) return true;
  }
  return false;
}

// Only explicit discovery or a clearly described family may claim this entry.
// Progress queries and interventions belong to the currently open project.
export function programIntent(raw: string) {
  const text = normalized(raw);
  if (!text || text.length > 5000 || existingStudyCommand(text)) return false;
  if (entry.test(text)) return true;
  if (!/预算|经费/.test(text)) return false;
  const topic = topicOf(text);
  if (specific(topic)) return false;
  return (
    /探索|探究|方向|寻找|发现|筛选|调研|研发/.test(text) ||
    /(?:类|系列|衍生物|绿色合成|合成路线|候选分子|化合物家族|催化体系|芳香(?:族|酸)?[酯醚]|酰胺|芳基醚|芳醚|醇的?氧化|酯化|醚化|\b(?:esters?|esterification|amides?|amidation|ethers?|oxidation)\b)/i.test(
      topic,
    )
  );
}

function amount(raw: string, wan = false) {
  const [integer, fraction = ''] = raw.replace(/,/g, '').split('.');
  const dp = wan ? 6 : 2;
  if (fraction.length > dp) return NaN;
  const fen = Number(integer + fraction.padEnd(dp, '0'));
  return Number.isSafeInteger(fen) && fen <= 10_000_000_000 ? fen : NaN;
}
const metricByName: Record<string, LoopMetric> = {
  收率: 'yield',
  产率: 'yield',
  纯度: 'purity',
  成本: 'cost',
  费用: 'cost',
  用时: 'duration',
  时长: 'duration',
  时间: 'duration',
};
function count(raw: string) {
  return /^\d+$/.test(raw) ? Number(raw) : '零一二三四五六七八九'.indexOf(raw.replace('两', '二'));
}
export function parseProgram(raw: string): ParsedProgram | { problem: string } {
  const problem = (message: string) => ({ problem: message });
  if (!raw.trim()) return problem('请写一个研究方向和共享总预算。');
  if (raw.length > 2000 || /[\p{Cf}\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(raw))
    return problem('请使用 2000 字以内的普通文本。');
  if (
    privateCampaignText(raw) ||
    /www\.|:\/\/|(?:key|token|cookie|授权码|密码|密钥|口令)\s*[:=：]|Bearer\s/i.test(raw)
  )
    return problem('请移除密钥、口令和服务地址。');
  const text = normalized(raw);
  if (existingStudyCommand(text)) return problem('这里只能发起新方向。查询或修改请回到当前项目。');
  const prices = [...text.matchAll(price)],
    metrics = [...text.matchAll(outcome)],
    limits = [...text.matchAll(rounds)],
    caps = [...text.matchAll(projects)];
  if (prices.length !== 1 || Array.from(text.matchAll(/预算|经费/g)).length !== 1)
    return problem('请明确一份共享总预算，如“总预算 625 元”。');
  const budgetCents = amount(prices[0][1], !!prices[0][2]);
  if (!budgetCents) return problem('总预算须在 0.01 元至 1 亿元之间，精确到分。');
  if (metrics.length > 1 || limits.length > 1 || caps.length > 1)
    return problem('目标或范围重复，请只保留一个指标和一组上限。');
  const topic = topicOf(text);
  if (!topic || topic.length < 2 || topic.length > 120 || !/[\p{L}]/u.test(topic))
    return problem('请写明 2 至 120 字的研究方向。');
  if (specific(topic)) return problem('已指定具体分子，请使用“一句话研究”入口核对目标。');
  if (
    /[，,。；;、%¥<>≥≤]|\d\s*(?:元|轮|份|次|个|代|万|分钟|小时|CNY)|(?:产率|收率|费用|成本|纯度|时间|用时|时长)\D{0,6}\d|至少|不低于|不超过|最多|限定|仅限|不高于|收率达到|目标(?:产率|收率|费用|成本|纯度|时间|用时)|设备|排程|下发|执行实验|启动实验/i.test(
      topic,
    )
  )
    return problem('方向中含未识别的限制或多余条件。请核对单位与范围，避免遗漏。');
  const maxRounds = limits.length ? count(limits[0][1]) : undefined;
  const maxProjects = caps.length ? count(caps[0][1]) : undefined;
  if (maxRounds !== undefined && !(maxRounds >= 1 && maxRounds <= 8))
    return problem('每个项目的代数须为 1 至 8，包含首轮。');
  if (maxProjects !== undefined && !(maxProjects >= 1 && maxProjects <= 3))
    return problem('项目数须为 1 至 3。');
  const scope = { topic, budgetCents, maxProjects, maxRounds };
  if (!metrics.length)
    return { ...scope, suggested: true, metric: 'yield', goal: { operator: 'gte', value: 80 } };
  const [, label, head, number, unit, tail] = metrics[0];
  const metric = metricByName[label];
  const percent = metric === 'yield' || metric === 'purity';
  if (
    percent
      ? unit !== '%'
      : metric === 'cost'
        ? !/^(?:元|CNY)$/i.test(unit)
        : !/^(?:分钟|min|小时)$/i.test(unit)
  )
    return problem('指标和单位不匹配。收率与纯度用百分比，成本用元，用时用分钟或小时。');
  const value = metric === 'cost' ? amount(number) / 100 : Number(number) * (unit === '小时' ? 60 : 1);
  if (
    !Number.isFinite(value) ||
    value < 0 ||
    value > (percent ? 100 : Number.MAX_SAFE_INTEGER) ||
    (value === 0 && /[1-9]/.test(number))
  )
    return problem('请核对目标数值，百分比应为 0 至 100，金额最多两位小数。');
  const min = /^(?:达到|至少|提高到|提升至|不少于|不低于|>=|≥)$/.test(head);
  const max = /^(?:至多|最多|不超过|不高于|控制在|降低到|降至|<=|≤)$/.test(head);
  if ((min && tail && tail !== '以上') || (max && tail === '以上'))
    return problem('目标上下限有冲突，请使用 ≥ 或 ≤ 明确条件。');
  const operator = min || tail === '以上' ? 'gte' : max || tail ? 'lte' : percent ? 'gte' : 'lte';
  return { ...scope, suggested: false, metric, goal: { operator, value } };
}
