import type { Answer } from '../assistant/logic';
import type { ParallelProject, Strategy } from './types';
import type { Intervention } from './governance';
import { strategies } from './types';
import { branchStatus } from './metrics';

export const phaseName = {
  planning: '规划分支',
  running: '分支研究',
  reviewing: '复核结果',
  recommending: '权衡推荐',
  paused: '决策已暂停',
  stopped: '研究已停止',
  error: '等待重试',
  complete: '研究已完成',
};
export const providerName = (p: ParallelProject) => {
  if (p.council?.pool) {
    const { chair, core, entries } = p.council.pool;
    return (
      chair +
      ' 主持 · ' +
      (core.length ? core.length + ' 位主研' : entries.filter((e) => e.enabled).length + ' 个可用模型')
    );
  }
  if (p.council?.seats) return p.council.seats.length + ' 个独立连接 · R1 主持';
  const d = p.director!;
  return d.provider ? (d.provider === 'local' ? '本机' : '内网') + ' · ' + d.model : '研究助理';
};
export const reasons = (p: ParallelProject) => {
  const d = p.director!;
  return d.history
    .slice(-8)
    .map(
      (h) =>
        (h.actor === 'model' ? '模型' : h.actor === 'user' ? '手动' : '系统') +
        ' · ' +
        h.title +
        '\n' +
        h.reason,
    )
    .reverse()
    .join('\n\n');
};
const strategyTerms: [Strategy, RegExp][] = [
  ['evidence', /文献|出处|证据|依据/],
  ['diverse', /结构差异|多样|不同结构/],
  ['shortest', /最短|步数最少|少步骤/],
  ['available', /原料|可得|易购/],
  ['score', /综合|评分/],
];
export function manual(text: string, selected: string): Intervention | undefined {
  const q = text
    .trim()
    .normalize('NFKC')
    .replace(/\s+/g, '')
    .replace(/^(?:请|帮我|请帮我)/, '')
    .replace(/[。!]+$/, '');
  if (/[?？]|假设|如果|(?<!特)别|不要|是否|能不能|能否|可以|为何|为什么|如何|吗|呢|取消(?!锁定)|暂不/.test(q))
    return;
  const pair =
    /^(?:把|将)?(?:分支)?([A-H])(?:分支)?合并(?:至|到|进)(?:分支)?([A-H])$|^合并(?:分支)?([A-H])(?:到|至|进)(?:分支)?([A-H])$/i.exec(
      q,
    );
  if (pair)
    return {
      kind: 'merge',
      id: (pair[1] || pair[3]).toUpperCase(),
      into: (pair[2] || pair[4]).toUpperCase(),
    };
  const change =
    /^(锁定|保护|解锁|取消锁定|淘汰|恢复已淘汰|恢复已合并|恢复退出|重新纳入)(?:分支)?([A-H])(?:分支)?$/i.exec(
      q,
    );
  if (change) {
    const id = change[2].toUpperCase();
    if (change[1] === '淘汰') return { kind: 'retire', id };
    if (/恢复|重新纳入/.test(change[1])) return { kind: 'revive', id };
    return { kind: 'lock', id, locked: ['锁定', '保护'].includes(change[1]) };
  }
  const fork =
    /^(?:从|由|基于)?(?:分支)?([A-H])?(?:分支)?(?:衍生|派生|新开|新增|分出)(?:一条|一个)?([\u4e00-\u9fff]+)$/i.exec(
      q,
    );
  if (fork) {
    const match = strategyTerms.filter(([, re]) => re.test(fork[2]));
    if (match.length === 1 && !/并|然后|停止|淘汰|暂停|取消|删除|锁定/.test(q))
      return { kind: 'fork', id: fork[1]?.toUpperCase() ?? selected, strategy: match[0][0] };
  }
  if (/^(?:直接给出最终推荐|立即推荐|现在推荐|结束探索并推荐|汇总推荐)$/.test(q)) return { kind: 'conclude' };
  if (/^(?:调整方向[：:]|新方向[：:]|接下来|改为侧重|优先考虑|重新评估[：:])/.test(q))
    return { kind: 'focus', text: text.trim() };
}
export function explain(p: ParallelProject, text: string): Answer | null {
  const d = p.director;
  if (!d) return null;
  if (/推荐|最佳|哪条更好|最值得|建议选/.test(text)) {
    const w = d.recommendation;
    return w
      ? {
          title: '建议优先评审 ' + w.id + ' · R' + w.revision,
          text: w.reason + '\n' + w.caveat,
          actions: [
            { kind: 'lens', label: '核对推荐依据', change: { type: 'study', op: 'evidence', id: w.id } },
          ],
        }
      : {
          title: phaseName[d.phase],
          text: d.message || '本轮尚未形成正式推荐。需要完成推理、依据核对和模型复盘。',
        };
  }
  if (/决策|为什么.*(合并|淘汰|衍生)|调整记录|哪些分支|谁决定|分支来源/.test(text)) {
    return {
      title: providerName(p) + ' · ' + phaseName[d.phase],
      text: reasons(p) || d.message || '正在根据研究目标组合策略。',
    };
  }
  if (/如何调整|怎么介入|怎么调整|如何介入/.test(text))
    return {
      title: '接管研究方向',
      text:
        '单独暂停或调整分支，也可以说“锁定 A”“从 A 衍生文献分支”“调整方向：优先关注专利结构匹配”。可选策略包括' +
        Object.values(strategies).join('、') +
        '。',
    };
  if (!p.branches.length)
    return {
      title: phaseName[d.phase],
      text: d.message || '正在等待模型规划。可暂停全部，或重新指定研究偏好。',
    };
  if (/进度|做到哪/.test(text) && !/[A-H]/i.test(text))
    return {
      title: phaseName[d.phase],
      text: p.branches.map((b) => b.id + ' · ' + b.name + ' · ' + branchStatus(b)).join('\n'),
    };
  return null;
}
