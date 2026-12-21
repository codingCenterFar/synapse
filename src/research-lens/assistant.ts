import type { Answer, Action } from '../assistant/logic';
import { routeNumber } from '../assistant/ordinal';
import type { TimelineNode } from './history';
import type { LensCommand, Picked } from './launch';
import { describeImpact, selectedRows, stepsOf, type Impact } from './impact';
import type { SynthesisRoute } from '../types';

interface Reading {
  rows: TimelineNode[];
  cursor?: TimelineNode;
  routes: SynthesisRoute[];
  impact?: Impact;
  selected?: Picked;
  sample: boolean;
}
const action = (label: string, change: LensCommand): Action => ({ kind: 'lens', change, label });
export const listTimeline = action('查看时间轴', { type: 'timeline' });
const fork = action('核对分支来源', { type: 'fork' });
const snapshot = action('命名并保存版本', { type: 'snapshot' });
const lab = action('查看实验影响', { type: 'mode', mode: 'lab' });
const evidence = action('查看文献依据', { type: 'mode', mode: 'evidence' });

export function lensAnswer(ctx: Reading, text: string): Answer | null {
  const { rows, cursor, routes, impact, selected, sample } = ctx;
  const q = text.trim();
  const active = cursor && rows.findIndex((r) => r.id === cursor.id);
  const parent = cursor?.parentId ? rows.find((r) => r.id === cursor.parentId) : undefined;
  const forkable = cursor?.canFork && !sample;
  const overview = cursor
    ? [
        cursor.title,
        cursor.summary,
        cursor.branchName ? '分支「' + cursor.branchName + '」' : '',
        parent ? '来自「' + parent.title + '」' : '',
        cursor.reason,
      ]
        .filter(Boolean)
        .join(' · ')
    : '当前没有可回溯的记录。';
  if (/(?:创建|开|建|派生|复制|分出|另起|另存).{0,12}分支|从此处分支/.test(q)) {
    return {
      title: '从所选节点创建分支',
      text: overview + (forkable ? '。可选历史版本或当前对照路线。分支独立保存，确认前不会写入。' : ''),
      actions: forkable ? [fork] : [listTimeline],
    };
  }
  if (/(?:保存|留存|记录|新建|创建).{0,8}(?:快照|版本)/.test(q)) {
    return { title: '保存研究版本', text: overview, actions: forkable ? [snapshot] : [listTimeline] };
  }
  if (/分支图|分支关系|研究脉络/.test(q))
    return {
      title: '研究分支',
      text: overview,
      actions: cursor ? [action('查看分支图', { type: 'tree' })] : [listTimeline],
    };
  if (/上个|上一|前一|下个|下一|父节点|父分支|来源节点/.test(q) && /节点|版本|记录|分支|上一步/.test(q)) {
    const match = /父|来源/.test(q)
      ? parent
      : active === undefined
        ? undefined
        : rows[active + (/下/.test(q) ? -1 : 1)];
    return match
      ? {
          title: '定位时间节点',
          text: match.title + ' · ' + match.summary,
          actions: [action('回看此节点', { type: 'visit', id: match.id })],
        }
      : { title: '当前已到边界', text: '这个方向没有其他可用节点。', actions: [listTimeline] };
  }
  if (/时间轴|版本|快照|研究历史|分支来源|来自哪|研究分支|最新记录/.test(q)) {
    const matches = rows.filter((row) => row.kind === 'branch' && q.includes(row.title));
    const target = matches.length === 1 ? matches[0] : undefined;
    return {
      title: '科研时间轴 · ' + rows.length + ' 个节点',
      text: overview,
      rows: rows.slice(0, 5).map((n) => [n.at.slice(0, 10), n.title]),
      actions: [
        ...(target ? [action('打开分支「' + target.title + '」', { type: 'visit', id: target.id })] : []),
        listTimeline,
        ...(forkable ? [fork] : []),
      ],
      follow: ['回到上一个版本', '从这个节点创建研究分支'],
    };
  }
  if (!impact) {
    if (/实验|草稿|当前|操作|研究|路线/.test(q))
      return { title: '当前记录', text: overview, actions: [listTimeline, ...(forkable ? [fork] : [])] };
    return null;
  }
  const base = impact.base;
  const numbered = [...q.matchAll(/(?:路线\s*|第\s*)([0-9零一二三四五六七八九十百两]+)(?:\s*条)?/g)].map(
    (m) => routeNumber(m[1]) - 1,
  );
  const named = routes.filter((r) => q.includes(r.name));
  if (
    /换|比较|叠合|改用|对比|对照|切到/.test(q) &&
    (numbered.length || named.length || /最短|最高分/.test(q))
  ) {
    if (numbered.some((i) => !routes[i]))
      return { title: '找不到候选', text: '此批次共有 ' + routes.length + ' 条路线，请按对比页的编号选择。' };
    const chosen = numbered.length
      ? numbered.map((i) => routes[i])
      : named.length
        ? named
        : [
            routes.reduce((a, b) =>
              /最短/.test(q) ? (a.steps <= b.steps ? a : b) : a.score >= b.score ? a : b,
            ),
          ];
    const a = chosen.length > 1 ? chosen[0] : base;
    const b = chosen.at(-1)!;
    if (a === b)
      return {
        title: '当前已是该参照',
        text: '「' + a.name + '」已是参照 A。可换另一条候选查看差异。',
        rows: routes.slice(0, 10).map((r, i) => [String(i + 1), r.name]),
      };
    return {
      title: '准备切换对照路线',
      text: 'A · ' + a.name + ' → B · ' + b.name + '。只改变比较视图，不更改采用记录。',
      actions: [action('叠合这两条路线', { type: 'compare', base: a.id, candidate: b.id })],
    };
  }
  if (/取消筛选|全部差异|清除选择|取消选中/.test(q))
    return {
      title: '返回完整对照',
      text: impact.summary,
      actions: [action('显示全部步骤', { type: 'clear' })],
    };
  if (/定位|聚焦|选中/.test(q)) {
    const side = /参照|A\s*路线/i.test(q) ? 'base' : 'candidate';
    const nodes = impact[side].nodes.filter((n) => q.includes(n.name));
    const step = q.match(/第([0-9零一二三四五六七八九十两]+)步/);
    const key = step
      ? impact[side].reactions[routeNumber(step[1]) - 1]?.output
      : nodes.length === 1
        ? nodes[0].id
        : undefined;
    if (key)
      return {
        title: '结构定位',
        text: '在' + (side === 'base' ? '参照 A' : '对照 B') + '中聚焦选中结构。',
        actions: [action('定位到三维图', { type: 'select', pick: { side, id: key } })],
      };
  }
  if (/查找|检索|查一下|补齐|刷新/.test(q) && /文献|证据|论文|依据|专利/.test(q)) {
    return {
      title: '检索文献依据',
      text: impact.demo
        ? '内置演示没有模型检索记录，请切换到真实推理批次。'
        : '按当前反应结构查询工作台的文献与专利索引。不会覆盖已保存的实验快照。',
      actions: impact.demo ? [listTimeline] : [action('查询当前路线依据', { type: 'retrieve' })],
    };
  }
  if (
    /实验|影响|差异|操作|映射|缺口|变化|不同|出处|证据|论文|文献|专利|反应|这条|复核|比较|区别|当前|结构|叠合|依据|你好|分子|切换/.test(
      q,
    )
  ) {
    const relevant = selectedRows(impact, selected);
    const op = relevant.flatMap(stepsOf).flatMap((s) => s.operations)[0];
    const actions = [...(/文献|依据|论文|专利|证据/.test(q) ? [evidence, lab] : [lab, evidence])];
    if (op && !cursor?.archived)
      actions.push(action('定位「' + op.name + '」', { type: 'draft', id: op.draftId, node: op.nodeId }));
    else if (forkable) actions.push(fork);
    return {
      title: selected ? '选中结构 · 关联影响' : '路线变更影响',
      text: describeImpact(impact, selected, q),
      actions,
      follow: ['哪些步骤缺少文献依据？', '回到上一个版本', '从这个节点创建研究分支'],
    };
  }
  return null;
}
