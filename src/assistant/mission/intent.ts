import { Molecule } from 'openchemlib';
import { EXAMPLES } from '../../data/examples';
import { DEMO_ROUTES } from '../../data/routes';
import { moleculeIdentity, productSmiles } from '../../lib/chemistry';
import type { InferenceResult, MoleculeExample, SynthesisRoute } from '../../types';
import type { Constraint, Preference } from './analysis';
import { intranetRouteEnabled } from '../../services/network';
import { researchSource, routeLabel, sourcePreference, type ResearchSource } from '../providers';

export type Goal = {
  text: string;
  target: MoleculeExample;
  preference: Preference;
  constraint?: Constraint;
  limit?: number;
  scope: 'full' | 'routes' | 'structure';
  element?: string;
  real?: boolean;
  routeSource?: ResearchSource;
};
type Problem = { error: string };
type Direction = { goal: Goal; number?: number; reason: string };

const unknown = { error: '请在画布上绘制一个分子、输入有效的单分子 SMILES，或选择内置示例。' };
const invalid = { error: '无法识别目标。请检查单分子 SMILES，暂不接受反应式或多个片段。' };
const pending = { error: '请等待当前目标的推理结果，再指定候选编号或前体限制。' };
const multiple = { error: '一次只能研究一个目标，请选一个分子。' };
const current =
  /当前(?:画布上?的?)?(?:分子|结构|目标|化合物|SMILES)|画布(?:上|中|里)?的?(?:分子|结构|目标)|这(?:个|种|一)?(?:分子|目标|结构)|当前画布|自定义分子|(?:我|刚才|刚刚|自己)(?:刚刚?)?(?:画|绘制|输入)(?:好|完)?的(?:这个)?(?:分子|结构|目标|SMILES)/i;
const question =
  /如果|假如|假设|要是|倘若|为什么|为何|能否|能不能|会不会|是否|是不是|如何|怎么|怎样|哪些|哪个|哪种|什么|几个|多少|哪条|几步|吗|呢[?？。]?$|[?？]|解释|说明一下|告诉我|分析一下原因|评分依据|对比一下区别/;
const research =
  /研究(?!推演|报告|助理|记录|结果|文献|方法|历史|进度|笔记|总结|功能|方向|项目)|目标(?:分子)?(?:[:：]|为|是|设为)|以.+为目标/;
const run =
  /自主(?:规划|执行|分析)|自动(?:规划|执行|分析)|跑(?:通|完|一遍|一轮|一下)|全流程|完整(?:的|个)?流程|完成实验规划|从.+到实验/;
const switchTarget = /(?:目标|分子)(?:换|改|切换|更换|调整|设)|换(?:成|为|到)|改(?:用|成|为)|切换到|重新研究/;
const control =
  /^(?:请|帮我)?(?:暂停|继续|恢复|停止|终止|取消|结束|重启|重新开始)(?:当前|本轮|这次)?(?:自主)?(?:研究|任务|研究任务)?[!！。]?$/;
const buy = /不能外购|不可外购|不能采购|不采购|无法采购|不外购|买不到|禁止外购|外购受限|断供|缺货|不买/;
const exclude = /排除|禁用|避开|不允许(?:使用|出现)|禁止使用|不使用/;
const settingOnly =
  /^(?:(?:请|帮我|给我|我想|想要|自主|自动|为我|研究目标[:：]?|研究一下|研究|开始|规划|执行|完成|挑选?|找出?|选择?|跑|一个|一条|走|按|做)\s*)*(?:最短|评分|综合|步数|原料|优先|最多|仅|只|完整|全流程|比较|对比|逆合成|路线|高亮|结构观察|三维结构|分子结构|观察结构)/;

// An explicit request may end in a question mark. Keep exploratory "如果" and
// "能否" questions separate from controls that start or redirect a mission.
function instruction(text: string, explicit = false) {
  let q = text.trim();
  // Requests to explain or rewrite the current study should never start a
  // new one or change its ranking policy.
  if (/介绍|总结|概括|复述|改写|润色|写一段|写一句|写一份|用一句话|打个比方|向我说明|讲解/.test(q)) return '';
  if (
    /^(?:请问)?(?:能|可以|方便|麻烦|请)?(?:请?你)?(?:帮我|帮忙|替我|给我|为我)/.test(q) &&
    /研究|规划|分析|推理|逆合成|挑|改|换|优先|重新选|(?:降|压|减)(?:到|至)|少(?:走|用)?几步|只看/.test(q)
  ) {
    q = q.replace(/(?:好吗|可以吗|吗)?[?？。!！]*$/, '').trimEnd();
  }
  const probe = q.replace(/少(?:走|用)?几步/g, '少走步骤');
  if (question.test(probe) || control.test(q)) return '';
  if (!explicit && /^(?:查看|查查|看下|看一下|列出|说说|讲讲|解读|总结|查询)/.test(q)) return '';
  return q;
}

const smilesMarker = /\bSMILES(?:\s|[:=：]|$)/i;
const realRequest =
  /检索文献|查找文献|查文献|查找依据|实验依据|预测条件|条件预测|生成.{0,5}实验方案|真实(?:推理|模型|逆合成|研究|路线|计算)?|本机推理|本地推理|模型/;
const selection = /第([+\-.\d零一二两三四五六七八九十百千]+)(?:条|号|个)/g;
function wantsReal(q: string) {
  return realRequest.test(q.replace(/(?:分子|填充|球棍|三维|3D)模型|真实库存/g, ''));
}
const rankRules: [Preference, RegExp, string][] = [
  [
    'shortest',
    /最短|步数(?:最少|优先|少)|步骤(?:最少|少)|最少(?:的)?步|少(?:走|用)?几步|(?:步数|步骤)(?:降|压|减|降低|减少)(?:到|至)(?:最低|最少)|步数越少越好/,
    '优先步数少的路线',
  ],
  [
    'available',
    /可得性?|好买|好采购|易购|容易(?:买到|采购|获取)|原料易得|易获取|采购(?:便利|方便|便捷|容易|难度)/,
    '优先原料可得性',
  ],
  ['score', /评分|综合分|最高分|分数最高|得分|综合优先/, '优先综合评分'],
];
// OCL accepts some incomplete input. Reject malformed tokens and branches
// before calling it, without changing case, stereochemistry or atom maps.
function structure(value?: string): MoleculeExample | undefined {
  const smiles = value?.trim();
  if (!smiles || smiles.length > 4096 || !/^[A-Za-z0-9@+#%=()[\]\\/:-]+$/.test(smiles)) return;
  const tokens = smiles.replace(
    /\[\d*(?:[A-Z][a-z]?|[bcnops]|se|as)(?:@@?)?(?:H\d*)?(?:[+-]+\d*)?(?::\d+)?\]/g,
    'C',
  );
  if (!/^(?:Br|Cl|[BCNOPSFIconspb]|%\d\d|[\d()=#\\/:-])+$/.test(tokens)) return;
  if (/^[\d%()=#\\/:-]|[(=#\\/:-]$|[=#\\/:-][=#\\/():-]|\(\)/.test(tokens)) return;
  if (/[bcnops]/.test(tokens) && !/\d/.test(tokens)) return;
  let depth = 0;
  for (const c of smiles) {
    if (c === '(') depth++;
    if (c === ')' && --depth < 0) return;
  }
  if (depth) return;
  try {
    const mol = Molecule.fromSmiles(smiles);
    const count = mol.getAllAtoms();
    if (!count || count > 128 || mol.getFragments().length !== 1) return;
    mol.ensureHelperArrays(Molecule.cHelperRings);
    for (let i = 0; i < count; i++)
      if (!mol.getAtomicNo(i) || mol.getAtomicNo(i) > 118 || mol.getFreeValence(i) < 0) return;
    const id = mol.getIDCode();
    return (
      EXAMPLES.find((example) => moleculeIdentity(example.smiles) === id) ?? {
        id: 'custom',
        name: '自定义分子',
        englishName: 'Custom',
        smiles,
        formula: mol.getMolecularFormula().formula,
        complexity: '',
      }
    );
  } catch {
    return;
  }
}

// Treat a chemical name as a whole unit. In particular, 苯 cannot be matched
// inside 苯酚, 苯甲酸 or 异丁基苯. Preserve case and bonds in SMILES.
type Identified = { target: MoleculeExample; typed: boolean };
function identify(q: string, readSmiles = false): Identified | Problem | undefined {
  const found = new Set<MoleculeExample>();
  let typed = false;
  for (const example of EXAMPLES) {
    const english = new RegExp('\\b' + example.englishName + '\\b', 'i');
    if (english.test(q)) found.add(example);
    for (const match of q.matchAll(new RegExp(example.name, 'g'))) {
      const left = q.slice(0, match.index).trimEnd();
      const right = q.slice(match.index + match[0].length).trimStart();
      if (
        left &&
        !/(?:[，,、：:。；;「“‘"'（(]|研究下?|分析|规划|计算|推理|比较|选择|评估|目标|分子|模型|真实|逆合成|一下|以|用|把|让|从|对|给|为|是|成|到|和|与|或|及|看|做|跑|查|的)$/u.test(
          left,
        )
      )
        continue;
      if (
        right &&
        !/^(?:[，,、。；;：:」”’"'（(）)!！]|的|为|做|挑|选|找|设计|制定|尽量|最|路线|路径|全程|只|仅|规划|对比|比较|优先|按|分子|结构|研究|逆合成|合成|和|与|或|及|并|高亮|自动|自主|跑|完成|上限|吧|实验|评分|步数|原料|从|开始)/u.test(
          right,
        )
      )
        continue;
      found.add(example);
    }
  }
  // Match whole tokens. A valid prefix of a malformed structure is not a target.
  for (const token of q.split(/[\s\u3400-\u9fff，,、。；;：（）「」“”‘’"'！!]+/u)) {
    const smiles = token.replace(/^SMILES[:=]?/i, '').replace(/^:/, '');
    if (
      !/[A-Za-z]/.test(smiles) ||
      /^(?:[234]D|[234]K)$/i.test(smiles) ||
      EXAMPLES.some((e) => e.englishName.toLowerCase() === smiles.toLowerCase())
    )
      continue;
    if (
      /^(?:[A-Z][a-z]?)$/.test(smiles) &&
      new RegExp('(?:高亮|标出|突出显示)(?:元素)?\\s*' + smiles).test(q)
    )
      continue;
    if (!readSmiles) continue;
    const match = structure(smiles);
    if (!match) return invalid;
    found.add(match);
    typed = true;
  }
  if (found.size > 1) return multiple;
  if (readSmiles && smilesMarker.test(q) && !typed && !/(?:当前|输入的)SMILES$/i.test(q)) return invalid;
  const target = [...found][0];
  return target ? { target, typed } : undefined;
}

// A live result takes precedence over a demo list. Never carry a candidate
// number or name into a different molecule or a different inference source.
function candidates(goal: Goal, result?: InferenceResult): SynthesisRoute[] | undefined {
  const real = researchSource(goal) !== 'demo';
  if (!result) return real ? undefined : DEMO_ROUTES[goal.target.id];
  if ((result.source !== 'demo') !== real) return;
  try {
    if (moleculeIdentity(productSmiles(result.input)) !== moleculeIdentity(goal.target.smiles)) return;
    return result.routes;
  } catch {
    return;
  }
}

function quantity(token: string) {
  if (/^\d+$/.test(token)) return Number(token);
  const digits = '零一二三四五六七八九';
  const m = /^([一二三四五六七八九])?(十)?([一二三四五六七八九])?$/.exec(token.replace('两', '二'));
  if (!m || (!m[2] && m[1] && m[3])) return NaN;
  const digit = (s: string) => (s ? digits.indexOf(s) : 0);
  return (m[2] ? 10 * (digit(m[1]) || 1) : digit(m[1])) + digit(m[3]);
}

function settings(q: string, goal: Goal, routes?: SynthesisRoute[]): string[] | Problem {
  const reasons: string[] = [];
  const rank = rankRules.find(([, pattern]) => pattern.test(q));
  if (rank) {
    goal.preference = rank[0];
    reasons.push(rank[2]);
  }
  if (
    /(?:只|仅)(?:做|看|要|检查|分析|研究|展示|查看|到|观察)?.{0,24}?(?:三维|3D|分子结构|结构|高亮|构象)|(?:观察|查看).*(?:三维|结构|构象)|结构观察|不(?:用|做|要|需要)逆合成/i.test(
      q,
    )
  ) {
    goal.scope = 'structure';
    reasons.push('只看分子结构');
  } else if (
    /(?:只|仅)(?:做|看|要|到|进行|分析|研究|保留|规划)?(?:路线|逆合成|候选|对比|比较|比选)|不(?:要|需要|用|建|做|创建|生成|新建|进入|继续)(?:新建|创建|生成|建)?(?:实验|草稿)|停在路线/.test(
      q,
    )
  ) {
    goal.scope = 'routes';
    reasons.push('只比较路线');
  } else if (
    /全流程|完整(?:的|个)?流程|全程运行|继续(?:到|做)?实验|完成实验|创建实验|新建实验|建立实验|建草稿|实验编排/.test(
      q,
    )
  ) {
    goal.scope = 'full';
    reasons.push('继续完整流程');
  }

  const clear = /撤销|取消|解除|清除|移除|去掉|不再限制/.test(q);
  const all = clear && /(?:所有|全部|一切)限制|^(?:取消|撤销|解除|清除)限制[。！!]?$/.test(q);
  if (all || (clear && /步数|步长|步的限制|步上限/.test(q)) || /不限步数|步数不限/.test(q)) {
    delete goal.limit;
    reasons.push('移除步数上限');
  } else {
    const count =
      q.match(
        /(?:最多|至多|上限|最大步数|不超过|限制在|≤|<=)(?:允许|为|到|是|设为|[:：])?([负+\-.\d零一二两三四五六七八九十百千]+)/,
      )?.[1] ??
      q.match(/(?:限|限制)([负+\-.\d零一二两三四五六七八九十百千]+)步/)?.[1] ??
      q.match(/([负+\-.\d零一二两三四五六七八九十百千]+)步(?:以内|之内|内|为限|封顶)/)?.[1];
    if (count) {
      const n = quantity(count);
      if (!Number.isSafeInteger(n) || n < 1 || n > 12) return { error: '步数上限请填 1 到 12 的整数。' };
      goal.limit = n;
      reasons.push('最多 ' + n + ' 步');
    }
  }

  if (all || (clear && /外购|前体|采购|禁用|排除|原料|限制/.test(q) && !/步数|步上限/.test(q))) {
    delete goal.constraint;
    reasons.push('移除前体限制');
  } else if (buy.test(q) || exclude.test(q)) {
    if (!routes) return pending;
    const names = new Set(
      routes.flatMap((r) =>
        r.nodes
          .filter((n) => n.kind !== 'target')
          .map((n) => n.name.trim())
          .filter(Boolean),
      ),
    );
    if (!names.size) return { error: '本批次没有可限制的前体。' };
    const distinct = [...names].filter((name) => {
      const term = name.replace(/\s+/g, '');
      for (let index = q.indexOf(term); index >= 0; index = q.indexOf(term, index + term.length)) {
        const before = q.slice(0, index);
        if (
          before &&
          !/(?:[，,、。;；！!「“'"]|把|让|对|排除|禁用|避开|不用|使用|外购|采购|限制|禁止|前体|原料|和|与|或|及)$/.test(
            before,
          )
        )
          continue;
        const after = q.slice(index + term.length).replace(/^(?:改成|改为|换成|设为|设成)/, '');
        if (
          !after ||
          buy.exec(after)?.index === 0 ||
          exclude.exec(after)?.index === 0 ||
          /^(?:[和与或及，,、。;；！!」”'"]|全程|完全|不再|作为|的|从|来|在)/.test(after)
        )
          return true;
      }
      return false;
    });
    const name =
      distinct[0] ??
      (/它|该前体|这个前体/.test(q) && goal.constraint && names.has(goal.constraint.name)
        ? goal.constraint.name
        : undefined);
    if (distinct.length > 1 || (buy.test(q) && exclude.test(q)))
      return { error: '每次可限制一种前体，请指定一种限制方式。' };
    if (!name) return { error: '请指定当前目标的一种前体，例如' + [...names].slice(0, 2).join('或') + '。' };
    const mode = exclude.test(q) ? 'exclude' : 'buy';
    goal.constraint = { name, mode };
    reasons.push(mode === 'buy' ? name + '不能外购' : '全程排除' + name);
  }

  const element = q.match(/(?:高亮|突出显示|标出)(?:所有|全部)?(?:元素)?([氢碳氧氮]|[A-Z][a-z]?)/)?.[1];
  if (element) {
    const symbols: Record<string, string> = { 氢: 'H', 碳: 'C', 氮: 'N', 氧: 'O' };
    const symbol = symbols[element] ?? element;
    if (!goal.target.formula.match(/[A-Z][a-z]?/g)?.includes(symbol))
      return { error: goal.target.name + '中没有该元素。' };
    goal.element = symbol;
    reasons.push('高亮 ' + symbol);
  }
  return reasons;
}

function directInput(q: string) {
  return (
    /^[!-~]+$/.test(q) &&
    /[A-Za-z]/.test(q) &&
    !EXAMPLES.some((e) => q.toLowerCase() === e.englishName.toLowerCase())
  );
}

/** A pasted structure is itself a goal. A bare sample name still needs goal mode. */
export function planGoal(
  text: string,
  currentSmiles?: string,
  explicit = false,
  preference?: ResearchSource,
): Goal | Problem | null {
  const q = instruction(text, explicit);
  if (!q || /(?:别|不要|停止|取消|暂停|不用)(?:自主|自动)?研究/.test(q)) return null;
  const raw = directInput(q);
  const mission = research.test(q) || run.test(q) || smilesMarker.test(q);
  const requested =
    mission ||
    raw ||
    wantsReal(q) ||
    /路线|逆合成|最短路径|只看结构|只比较|优先|实验规划|分析|推理|运行|执行|作为目标|目标分子|原料可得|按步数/.test(
      q,
    );
  if (!explicit && !requested) return null;
  const found = identify(q, true);
  if (found && 'error' in found) {
    if (!explicit && raw && /^[A-Za-z]+$/.test(q)) return null;
    return found;
  }
  const fromCanvas = !found && (current.test(q) || (explicit && settingOnly.test(q)));
  if (!explicit && !found && !mission && !fromCanvas) return null;
  const target = found?.target ?? (fromCanvas ? structure(currentSmiles) : undefined);
  if (!target) return unknown;
  const goal: Goal = { text: text.trim(), target, preference: 'score', scope: 'full' };
  if (target.id === 'custom' || found?.typed || fromCanvas || wantsReal(q)) goal.real = true;
  const selected = sourcePreference(q) ?? preference ?? (intranetRouteEnabled() ? 'intranet' : undefined);
  if (selected === 'intranet' && !intranetRouteEnabled())
    return { error: '未配置内网路线服务，请联系管理员。' };
  if (selected === 'demo' && target.id === 'custom')
    return { error: '仅演示支持四个内置示例。请切换推理来源后再研究自定义分子。' };
  if (selected) {
    goal.routeSource = selected;
    if (selected === 'demo') delete goal.real;
    else goal.real = true;
  }
  const compact = q.replace(/\s+/g, '');
  if (goal.real && compact.match(selection) && /(?:选|用|换|改|指定|采用)/.test(compact)) return pending;
  const changes = settings(compact, goal, candidates(goal));
  if ('error' in changes) return changes;
  return goal;
}

/** Steering is pure. Candidate numbers refer to original, unsorted batch positions. */
export function steerGoal(
  text: string,
  currentGoal: Goal,
  result?: InferenceResult,
): Direction | Problem | null {
  const phrase = instruction(text);
  const q = phrase.replace(/\s+/g, '');
  if (!q || /^(?:不要|先别|别|不想|不要再)(?:改|选|切换|换|用)/.test(q)) return null;
  if (/^(?:请|帮我|给我)?(?:比较|对比)/.test(q) && !/重新选|改为|改成/.test(q)) return null;
  const goal = { ...currentGoal };
  const restricting = buy.test(q) || exclude.test(q);
  if (
    restricting &&
    (smilesMarker.test(phrase) || /(?:目标|分子)(?:换|改|切换|更换|调整|设)|重新研究/.test(q))
  )
    return pending;
  const pasted =
    !restricting &&
    (smilesMarker.test(phrase) || directInput(phrase) || switchTarget.test(q) || research.test(q));
  const found = identify(phrase, pasted);
  if (found && 'error' in found) {
    if (directInput(phrase) && /^[a-z]+$/i.test(phrase)) return null;
    return found;
  }
  const named = found?.target;
  const selected = sourcePreference(q);
  if (
    !named &&
    !wantsReal(q) &&
    !selected &&
    /(?:研究目标|目标分子|换成|换为|改为|改成|改用|切换到)/.test(q)
  ) {
    const subject = q
      .split(/[，,；;。]/)[0]
      .replace(/^.*(?:研究目标|目标分子|换成|换为|改为|改成|改用|切换到)/, '');
    if (
      subject &&
      !buy.test(subject) &&
      !exclude.test(subject) &&
      !/^(?:最|优先|步数|步骤|原料|可得|得分|综合|评分|分数|只|仅|全|完整|第|原始|限制|高亮|按|不超过|采购|尽量)/.test(
        subject,
      )
    )
      return unknown;
  }
  const targetChange =
    named &&
    !restricting &&
    (found?.typed ||
      switchTarget.test(q) ||
      research.test(q) ||
      /(?:为|给|帮我|希望|想).+(?:挑|选|找|规划|制定).*(?:路线|路径)/.test(q) ||
      q === named.name ||
      q.toLowerCase() === named.englishName.toLowerCase());
  const previousSource = researchSource(currentGoal);
  const previousReal = previousSource !== 'demo';
  if (targetChange) {
    if (goal.target.id !== named.id || goal.target.smiles !== named.smiles) {
      delete goal.element;
      delete goal.constraint;
      delete goal.limit;
    }
    goal.target = named;
    goal.text = text.trim();
    if (previousReal || found.typed || named.id === 'custom' || wantsReal(q)) goal.real = true;
    else delete goal.real;
  }
  if (goal.target.id === 'custom' || wantsReal(q)) goal.real = true;
  if (selected) goal.routeSource = selected;
  const source = researchSource(goal);
  if (source === 'intranet' && !intranetRouteEnabled())
    return { error: '未配置内网路线服务，请联系管理员。' };
  if (source === 'demo' && goal.target.id === 'custom')
    return { error: '仅演示不支持自定义分子。请先切换推理来源。' };
  if (source === 'demo') delete goal.real;
  else goal.real = true;
  const sourceChanged = source !== previousSource;
  if (sourceChanged) delete goal.constraint;
  const routes = candidates(goal, sourceChanged ? undefined : result);
  const reasons = settings(q, goal, routes);
  if ('error' in reasons) return reasons;
  if (targetChange) reasons.unshift('目标改为' + goal.target.name);
  if (sourceChanged) reasons.push('改用' + routeLabel(source));
  const indices = [...q.matchAll(selection)];
  let number: number | undefined;
  if (
    indices.length === 1 &&
    /(?:选|用|换|改|指定|采用|^第)/.test(q) &&
    !/比较|对比|不选|不要|不用/.test(q)
  ) {
    if (!routes) return pending;
    number = quantity(indices[0][1]);
    if (!Number.isSafeInteger(number) || number < 1 || number > routes.length)
      return { error: '请使用原始候选列表中的有效编号。' };
    reasons.push('改用原始列表第 ' + number + ' 条');
  }
  if (!reasons.length) return switchTarget.test(q) || research.test(q) ? unknown : null;
  return { goal, number, reason: reasons.join('，') };
}
