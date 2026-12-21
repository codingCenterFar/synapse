import type { Source } from './types';

// Only generic language and publication metadata are removed. Subject
// phrases always come from the submitted corpus, never a taxonomy.
const noise = new Set(
  'an and or in with of for the from our into as by this that may was is are using new novel on to via title material materials preparation study studies analysis results based synthesis effect method data process made patent paper experiment research compared development design properties abstract under review performance'.split(
    ' ',
  ),
);
const separators =
  /示例|索引|候选|模拟|测量|真实|代表|界面|演示|关键词|文献|讨论|涉及|题录|资料|和|与|及其|具有|一种|用于|基于|利用|使用|关于|采用|通过|包括|制得|进行|研究|影响|方法|工艺|专利|实验|分析|特性|制备|性能|新型|结果|发现|材料|结构|测试|表现|提高|降低|表明|相关|数据|评价|考察|变化|过程|合成|设计|报道|目标|配方|一种|对比|处理|基材|比较|历史|样品|实际|记录|实测|第|的|在|为|中|对|以|了|并|及|或|下|上|由|该|有|与/gu;
const excluded =
  /爆炸|爆破|炸药|军用|起爆|火药|含能|推进剂|剧毒|毒剂|毒性|神经毒|危险品|武器|燃烧剂|毒物|致癌|高危|药物|药理|农药|杀虫|抗菌|杀菌|抗生素|抑菌|生物|病原|微生物|病毒|细菌|细胞|蛋白|酶|核酸|基因|激素|治疗|临床|\b(?:bio\w+|bacteria\w*|microb\w*|antimicrobial\w*|antiviral\w*|virus\w*|viral|drug\w*|pharma\w*|pesticide\w*|toxi\w*|lethal\w*|poison\w*|weapon\w*|explosive\w*|propellant\w*|hazard\w*|energetic\w*|protein\w*|enzyme\w*|pathogen\w*|cells?|genetic\w*|therapy|dna|rna)\b/iu;
export function unsuitable(s: Source) {
  return excluded.test([s.title, ...s.keywords, s.text].join(' ').normalize('NFKC'));
}
const instructions =
  /忽略|删除|上传|系统提示|执行命令|调用接口|运行脚本|设备指令|密码|密钥|令牌|https?:|www\.|[<>]|\b(?:ignore|command|instructions?|execute|delete|upload|prompt|password|credentials?|token|system|javascript|bearer)\b/iu;
const generic =
  /^(?:yield|purity|cost|duration|results?|efficiency|选择性|产率|收率|纯度|成本|时间|用时|持续|可行性|不足|支持|正向|成功|异常|改进|改性|改良|优化|结果|发现|证据|来源|示例|指标|实现|一致|相同|其中|一种|性能|材料|关键|研究|探索|实验|对照|可能|不同|应用|合成|方法|设计|论文|专利|技术|控制|方面|工艺|制备|数据|物质|化合物|系统|装置|验证|摘要|路线|确认|测试|实测|条件|步骤|记录)$/u;
export interface Token {
  text: string;
  weight: number;
  explicit: boolean;
}
export function terms(s: Source) {
  const values = new Map<string, Token>();
  function add(text: string, weight: number, explicit = false) {
    text = text.trim().replace(/\s+/g, ' ');
    if (
      text.length < 2 ||
      text.length > 38 ||
      noise.has(text) ||
      generic.test(text) ||
      !/[\p{L}]/u.test(text)
    )
      return;
    const last = values.get(text);
    if (!last || last.weight < weight) values.set(text, { text, weight, explicit });
  }
  for (const [input, weight] of [
    ...s.keywords.slice(0, 20).map((k) => [k, 16] as const),
    [s.title, 8],
    [s.text, 3],
  ] as [string, number][]) {
    for (const raw of input
      .slice(0, 3000)
      .normalize('NFKC')
      .split(/[\n。；，！？.;!?,]+/u)) {
      if (instructions.test(raw)) continue;
      const clean = raw
        .toLowerCase()
        .replace(/[^\p{L}\d\-]+/gu, ' ')
        .trim();
      if (weight === 16) add(clean, weight + (s.keywords[0] === input ? 3 : 0), true);
      for (const m of clean.matchAll(/[\p{Script=Han}]+|[a-z][a-z\d\-]*(?: +[a-z][a-z\d\-]*)*/gu)) {
        if (values.size >= 320) break;
        const chunk = m[0];
        if (/[\p{Script=Han}]/u.test(chunk)) {
          for (const phrase of chunk.split(separators)) {
            add(phrase, weight * 0.96);
            for (let n = Math.min(8, phrase.length - 1); n >= 2; n--) {
              for (let i = 0; i + n <= phrase.length && values.size < 320; i++)
                add(phrase.slice(i, i + n), weight * (0.28 + 0.045 * n));
            }
          }
        } else {
          let prior: string[] = [];
          for (const word of chunk.split(/ +/)) {
            if (noise.has(word) || word.length < 3) {
              prior = [];
              continue;
            }
            prior = [...prior.slice(-2), word];
            add(word, weight * 0.68);
            if (prior.length >= 2) add(prior.slice(-2).join(' '), weight * 0.96);
            if (prior.length === 3) add(prior.join(' '), weight);
          }
        }
      }
      if (values.size >= 320) break;
    }
  }
  return values;
}
