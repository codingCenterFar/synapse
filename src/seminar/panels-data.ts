import type { Source } from '../frontier/types';
import { parseMaterial } from '../frontier/mine-structure';
import { containsCredential } from '../parallel/seat-ref';
import type { Citation, Passage, Proposal } from './types';

export function sourceProblem(picked: Source[]) {
  if (!picked.length || picked.length > 100) return '请选择 1 至 100 条资料。';
  if (!picked.some((s) => s.kind !== 'experiment' && s.text.trim().length >= 8))
    return '请至少选一份含 8 个字符以上正文的文献或专利。';
  if (picked.reduce((sum, s) => sum + new TextEncoder().encode(s.text).byteLength, 0) > 3 * 1024 * 1024)
    return '选中正文合计不能超过 3 MiB。';
  if (!picked.some((s) => s.smiles.some((x) => !!parseMaterial(x))))
    return '所选资料需包含可核对的中性含氧材料小分子 SMILES。';
  return '';
}
export function grantProblem({
  goal,
  limit,
  period,
  team,
  links,
}: {
  goal: string;
  limit: string | null;
  period: string;
  team: number;
  links: number;
}) {
  if (team < 2 || team > 5) return '需要 2 至 5 个独立部署的评审模型。';
  if (links > 4) return '最多绑定 4 个同站点研究方向。';
  if (!/^\d{1,4}$/.test(period) || +period < 1 || +period > 1440) return '间隔请填 1 至 1440 的整数分钟。';
  if (limit !== null && (!/^\d{1,3}$/.test(limit) || +limit < 1 || +limit > 100))
    return '轮数请填 1 至 100 的整数。';
  if (goal.trim().length < 2 || goal.trim().length > 200) return '请填写 2 至 200 字的研讨目标。';
  if (
    containsCredential(goal) ||
    /[\p{Cc}\p{Cf}<>]|:\/\/|www\.|(?:密钥|口令|密码|token|cookie)\s*[:=：]/iu.test(goal)
  )
    return '目标请使用普通文字，不含账号、密钥或网址。';
  return '';
}
export function latestById(items: Proposal[]) {
  return [...new Map(items.map((p) => [p.id, p])).values()];
}
export function locateQuote(passages: Passage[], citation: Citation) {
  const passage = passages.find((p) => p.id === citation.passageId);
  if (!passage || !citation.quote.trim()) return;
  const start = passage.text.indexOf(citation.quote);
  if (start === -1) return;
  const end = start + citation.quote.length;
  return {
    passage,
    start,
    end,
    from: passage.offset + start + 1,
    to: passage.offset + end,
    repeated: passage.text.indexOf(citation.quote, start + 1) !== -1,
  };
}
