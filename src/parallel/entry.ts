import { poolPreferred } from './pool-registry';
import { create } from 'zustand';
import { openLens } from '../research-lens/launch';
import type { ResearchSource } from '../assistant/providers';
import type { Goal } from '../assistant/mission/intent';

export interface BranchLaunch {
  /** The goal and SMILES stay in memory, never in the hash or navigation history. */
  text?: string;
  target?: string;
  source?: ResearchSource;
  start?: boolean;
  command?: string;
}
export type StudyCommand = {
  type: 'study';
  op: 'inspect' | 'compare' | 'evidence' | 'tune' | 'pause' | 'resume' | 'archive' | 'branches';
  id?: string;
  other?: string;
};
export const useStudyBadge = create<{ running: number; total: number; done: number; name: string }>(() => ({
  running: 0,
  total: 0,
  done: 0,
  name: '',
}));
export const openStudy = (request: BranchLaunch = {}) => openLens({ parallel: request });

export function multiRequest(text: string) {
  return (
    /(?:多|各|不同|多个|一起|[一二两三四五1-5]个?|并行|并发|几[个条种])(?:条|种|个)?(?:研究)?(?:分支|策略|方向)|模型池.*研究|自动组队|自主组队|模型自主决策|自主分支|动态分支|五策略模式|多角色研讨|多智能体研究|多角色研究|并行研究|分头研究|多路研究|多线研究|分支研究/.test(
      text,
    ) &&
    !/^(?:假设|如果|要是|倘若|比较|对比|解释|总结|查看|哪些|如何|介绍|分析|继续|恢复|保存|保留)|不要|别|禁止|请勿|不想|不需要|暂停|停止|取消|[?？]|如何|怎么|哪些|为什么|能否|什么|吗$/.test(
      text,
    )
  );
}
/** A bare research goal can request an adaptive study. Preserve single-policy,
 * structure-only and explicitly scoped single runs. */
export function defaultStudy(q: string, goal: Goal) {
  const multiple =
    [/文献|专利|证据/, /评分|综合分/, /可得性|采购|原料/, /步数|最短|少走/, /结构差异|多样/].filter((re) =>
      re.test(q),
    ).length > 1;
  return (
    goal.scope === 'full' &&
    !goal.constraint &&
    (!goal.limit || multiple || /文献|证据|多样|分支|结构差异/.test(q)) &&
    !/单分支|单条|一个方案|排除|内置演示|仅演示|先只/.test(q) &&
    (poolPreferred() ||
      multiple ||
      !/优先|限制|最短|最高分|综合评|可得性|只要|更看重|更倾向|尽量|希望|在意/.test(q) ||
      /文献|证据|分支|结构差异|多样|专利|策略|自主决策|角色|讨论|交叉验证|质疑|研究组/.test(q)) &&
    !/假如|假设|如果|举例|不要|别|取消|先不|停止|暂停|暂不|单独|仅需|模仿|示范/.test(q) &&
    (/^(?:请|请你|帮我|请帮我|给我|我要|我想|替我|想要|想)*(?:自主|自动|开始|开展)*(?:研究|目标(?:分子)?[是为：:]|以.+为目标|规划|分析|设计|探索|寻找|SMILES)/i.test(
      q.trim(),
    ) ||
      [goal.target.name, goal.target.smiles, goal.target.englishName].includes(q.trim()))
  );
}

// While the studio is minimized, require a branch reference before rerouting a message.
export function parkedCommand(q: string) {
  return /^(?:查看研究团队|查看模型池|打开研究团队|查看组队依据|(?:邀请|常驻|撤回)\s*P[1-8](?:复核|加入复核)?)$|(?:分支\s*[A-H](?![a-z0-9])|(?<![a-z0-9])[A-H]\s*分支)|(?:暂停|继续|重跑|停止)\s*[A-H](?![a-z0-9])|^[A-H]\s*(?:改为|改成|优先|最多|改用)/i.test(
    q,
  );
}
