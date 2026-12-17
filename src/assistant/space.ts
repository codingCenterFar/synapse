import { readEvidence, validateBundle } from '../evidence/record';
import { moleculeIdentity, productSmiles } from '../lib/chemistry';
import type { StepEvidence } from '../evidence/types';
import { collectMaterialDemands, demandLabel } from '../workflow/materials';
import { validateWorkflow } from '../workflow/validation';
import { visibleFields } from '../workflow/parameter-schema';
import {
  catalogPreview,
  projectCounts,
  isReview,
  spaceLevels,
  spaceOperations,
  type SpaceCommand,
  type SpaceLevel,
  type SpacePage,
} from './bridge';
import type { Answer, Action } from './logic';
import { routeNumber } from './ordinal';
import { predictionSource } from './providers';

const levels = Object.keys(spaceLevels) as SpaceLevel[];
const ordinal = (i: number) => String(i + 1).padStart(2, '0');
const action = (label: string, change: SpaceCommand): Action => ({ kind: 'space', change, label });
const level = (to: SpaceLevel) => action('进入' + spaceLevels[to], { type: 'level', level: to });
const routeFor = (p: SpacePage) => p.result?.routes.find((r) => r.id === p.routeId);
const provenance = (p: SpacePage) =>
  p.result?.source === 'demo'
    ? '内置演示'
    : p.result
      ? predictionSource(p.result.routeProvider, p.result.model)
      : p.document?.accs
        ? 'ACCS 本地副本'
        : p.document
          ? '实验草稿'
          : '当前空间';
const available = (p: SpacePage, l: SpaceLevel) => !p.availableLevels || p.availableLevels.includes(l);
const editDraft = (): Action => ({
  kind: 'space',
  change: { type: 'editDraft' },
  label: '在实验编排中打开草稿',
  confirm: true,
});
const promptRecord: Record<SpaceLevel, string[]> = {
  overview: ['列出研究项目', '深入一层', '科研空间怎么操作？'],
  molecule: ['解读当前分子', '打开路线层', '返回研究全景'],
  routes: ['比较当前候选路线', '哪些反应缺少依据？', '进入实验全景'],
  lab: ['列出实验操作', '哪些参数待核对？', '聚焦当前设备'],
  equipment: ['说明当前设备', '展开设备层级', '当前操作有哪些依据？'],
  evidence: ['解释这一步的证据', '哪些反应缺少依据？', '返回上一层'],
};

export function spaceSuggestions(p: SpacePage) {
  const prompts = [...promptRecord[p.level]];
  if (p.level === 'molecule' && p.atom) prompts[0] = '解释选中原子';
  if (p.level === 'equipment' && p.split) prompts[1] = '合并设备层级';
  if (p.level === 'overview' && !p.projects?.length) prompts[0] = '说明当前空间';
  return prompts;
}

function routeMatchesDraft(p: SpacePage) {
  const link = p.document?.route,
    record = link?.provenance;
  if (
    !link ||
    !record ||
    record.resultId !== p.result?.id ||
    record.batchId !== p.batchId ||
    record.source !== p.result.source ||
    p.routeId !== link.routeId ||
    (record.routeProvider && p.result.routeProvider && record.routeProvider !== p.result.routeProvider) ||
    Date.parse(record.createdAt) !== Date.parse(p.result.createdAt)
  )
    return false;
  try {
    return moleculeIdentity(link.target.smiles) === moleculeIdentity(productSmiles(p.result.input));
  } catch {
    return false;
  }
}

/** An evidence item belongs to a specific result, route and reaction.
 * Never silently fall back to the last draft if a route is only previewed. */
function evidenceFor(p: SpacePage) {
  const route = routeFor(p);
  if (p.result?.source === 'demo' || (p.document?.route?.provenance?.source === 'demo' && !route)) return;
  if (!route || !p.result) {
    if ((p.routeId && p.routeId !== p.document?.route?.routeId) || p.result) return;
    return p.document ? readEvidence(p.document) : undefined;
  }
  const data = p.bundle ?? (p.document && routeMatchesDraft(p) ? readEvidence(p.document) : undefined);
  if (!data) return;
  try {
    return validateBundle(
      data,
      p.result.id,
      route.id,
      route.reactions.map((r) => r.id),
    );
  } catch {
    return;
  }
}

function stepSummary(step?: StepEvidence) {
  if (!step) return '尚无已核对的证据记录';
  const exact = step.patents.filter((item) => item.match === 'exact').length;
  return (
    '精确专利 ' +
    exact +
    ' · 类似 ' +
    (step.patents.length - exact) +
    ' · 论文题录 ' +
    step.papers.length +
    ' · 预测 ' +
    step.predictions.length
  );
}
function weak(step?: StepEvidence) {
  return (
    !step || step.state !== 'ok' || !step.patents.some((s) => s.match === 'exact') || !step.predictions.length
  );
}

function candidateReaction(p: SpacePage) {
  const selected = spaceOperations(p).find((op) => op.id === p.operationId);
  // In a lab/equipment view the actual operation mapping, not a stale reaction focus, wins.
  if (selected && (p.level === 'lab' || p.level === 'equipment')) {
    if (p.result && !routeMatchesDraft(p)) return;
    if (p.reactionId && p.reactionId !== selected.data.reactionId) return;
    return selected.data.reactionId;
  }
  return p.reactionId;
}

export function spaceContext(p: SpacePage, loading = false) {
  const ops = spaceOperations(p);
  const op = ops.find((n) => n.id === p.operationId);
  const route = routeFor(p);
  const node = route?.nodes.find((n) => n.id === p.nodeId);
  const stepId = candidateReaction(p);
  const step = evidenceFor(p)?.steps.find((s) => s.reactionId === stepId);
  const counts = projectCounts(p);
  const project = p.projects?.find((n) => n.id === p.projectId);
  // Only send the visible summary, never raw ACCS objects, user fields or a whole bundle.
  return [
    '当前位于科研空间 · ' + spaceLevels[p.level] + ' · ' + p.name,
    '来源 ' + provenance(p),
    '全景共 ' +
      counts.real +
      ' 个目标或实验，另有 ' +
      counts.previews +
      ' 个设备预览。' +
      (project ? '选中' + (catalogPreview(project.id) ? '目录预览 ' : '项目 ') + project.name : ''),
    loading ? '另有推理进行中，当前内容并非尚未完成的结果。' : '',
    '选中分子 ' + (node?.name ?? p.formula ?? '未指定') + ' ' + (node?.smiles ?? p.smiles ?? ''),
    p.level === 'molecule' && p.atom
      ? '当前计算构象的选中原子 ' + p.atom.element + ' · ' + (p.atom.index + 1)
      : '',
    '预览路线 ' +
      (route?.name ?? '无') +
      '，已采用 ' +
      (p.result?.routes.find((r) => r.id === p.adoptedRouteId)?.name ?? '无'),
    '当前草稿 ' +
      (p.document?.name ?? '无') +
      '，已确认与当前批次路线关联 ' +
      (routeMatchesDraft(p) ? '是' : '否'),
    op
      ? '当前操作 ' +
        ordinal(ops.indexOf(op)) +
        ' ' +
        op.data.operationName +
        '，' +
        (isReview(op) ? '仅作结构评审' : '仅作演示，不控制实际设备')
      : '',
    '证据 ' +
      stepSummary(step) +
      (step
        ? ' · ' +
          step.patents.map((item) => item.id).join('、') +
          ' · ' +
          step.papers.map((item) => item.doi).join('、')
        : ''),
    '题录只提供检索线索，预测未验证。没有匹配记录时请明确说明。',
  ]
    .filter(Boolean)
    .join('\n')
    .slice(0, 2000);
}

type Item = { id: string; name: string };
type Group = 'project' | 'operation' | 'route' | 'reaction' | 'molecule';
const noun = { project: '项目', operation: '操作', route: '路线', reaction: '反应', molecule: '分子' };
const groupLevel: Record<Group, SpaceLevel> = {
  project: 'overview',
  operation: 'lab',
  route: 'routes',
  reaction: 'routes',
  molecule: 'molecule',
};
function items(p: SpacePage, group: Group): readonly Item[] {
  switch (group) {
    case 'project':
      return p.projects ?? [];
    case 'route':
      return p.result?.routes ?? [];
    case 'reaction':
      return routeFor(p)?.reactions ?? [];
    case 'molecule':
      return routeFor(p)?.nodes ?? [];
    case 'operation':
      return spaceOperations(p).map((n) => ({ id: n.id, name: n.data.operationName }));
  }
}

export function spaceCanApply(p: SpacePage, cmd: SpaceCommand) {
  if (cmd.type === 'level') return available(p, cmd.level);
  if (cmd.type === 'editDraft') return !!p.document;
  if ('id' in cmd) return items(p, cmd.type).some((n) => n.id === cmd.id);
  return true;
}

function locate(p: SpacePage, group: Group, q: string, index?: number): Answer {
  const list = items(p, group);
  const name = noun[group];
  if (!list.length)
    return { title: '没有可定位的' + name, text: '当前对象未提供相应数据。', actions: [level('overview')] };
  const specific = index !== undefined;
  const first = list[index ?? 0];
  if (specific && !first)
    return {
      title: name + '编号超出范围',
      text: '当前共有 ' + list.length + ' 项，请按屏幕上的编号重新选择。',
    };
  const rank =
    group === 'route'
      ? /最短|步数最少/.test(q)
        ? 'steps'
        : /最高分|评分最高/.test(q)
          ? 'score'
          : null
      : null;
  const routes = p.result?.routes ?? [];
  const named = list.filter((row) => row.name.length > 1 && q.includes(row.name));
  const chosen = specific
    ? [first]
    : rank
      ? [
          routes.reduce((best, r) =>
            rank === 'steps' ? (r.steps < best.steps ? r : best) : r.score > best.score ? r : best,
          ),
        ]
      : named.length
        ? named
        : list;
  const label = (item: Item) =>
    ordinal(list.indexOf(item)) +
    ' · ' +
    (group === 'project' && catalogPreview(item.id) && !item.name.includes('预览') ? '设备预览 · ' : '') +
    item.name;
  const inventory = group === 'project' && !specific && !named.length;
  const { real, previews } = projectCounts(p);
  const described = (inventory && real ? chosen.filter((row) => !catalogPreview(row.id)) : chosen).slice(
    0,
    6,
  );
  return {
    title: inventory
      ? '研究全景 · ' + real + ' 个目标或实验'
      : specific || rank
        ? label(chosen[0])
        : spaceLevels[groupLevel[group]] + ' · ' + chosen.length + ' 项',
    text:
      (group === 'route'
        ? provenance(p) + ' · 选择后只切换预览，已采用路线保持不变。'
        : '按屏幕编号定位' + name + '。') +
      (group === 'project' && previews ? '全景另有 ' + previews + ' 个设备预览，不计入已保存研究。' : '') +
      ((inventory ? real : chosen.length) > 6 ? '下方显示前六项，可按编号指定其余项目。' : ''),
    rows:
      group === 'route'
        ? described.map((r) => {
            const row = routes.find((n) => n.id === r.id)!;
            return [
              label(r),
              row.steps + ' 步 · 评分 ' + row.score + (row.id === p.adoptedRouteId ? ' · 已采用' : ''),
            ];
          })
        : undefined,
    actions: described.map((item) => action('定位 ' + label(item), { type: group, id: item.id })),
  };
}

function evidence(p: SpacePage, q: string, index?: number): Answer {
  const bundle = evidenceFor(p);
  const reactions = routeFor(p)?.reactions ?? (!p.result ? p.document?.route?.reactions : undefined) ?? [];
  if (index !== undefined && !reactions[index])
    return { title: '反应编号超出范围', text: '请核对当前路线的反应步骤。' };
  const selected = index === undefined ? candidateReaction(p) : reactions[index]?.id;
  const current = /当前(?:操作|设备|反应|步骤)|所选|这个|这一步|这步/.test(q);
  const all = !current && index === undefined && /哪些|缺口|缺少|不足|薄弱|所有|各步|全部/.test(q);
  if (!all && current && !selected && p.operationId)
    return {
      title: '当前操作缺少匹配的反应',
      text: '先在实验编排核对所属路线与反应映射，再查看这一步的依据。',
      actions: p.document ? [editDraft()] : [],
    };
  if (!bundle)
    return {
      title: '当前路线暂无可核对的证据',
      text:
        p.result?.source === 'demo'
          ? '演示路线未提供实验依据。'
          : '未找到与当前模型结果、候选路线和反应均相符的快照。不能从其他实验借用记录。',
      actions: available(p, 'evidence') ? [level('evidence')] : [level('overview')],
    };
  if (selected && !bundle.steps.some((s) => s.reactionId === selected))
    return { title: '当前反应未匹配', text: '没有与此反应对应的快照，请核对原始关联。' };
  const rows = reactions.map((r, i) => ({ r, i, step: bundle.steps.find((s) => s.reactionId === r.id) }));
  const gaps = /缺口|缺少|不足|薄弱/.test(q);
  const shown = rows.filter(
    ({ r, step }) => (all || !selected || r.id === selected) && (!gaps || weak(step)),
  );
  const single = shown.length === 1 ? shown[0].step : undefined;
  return {
    title: gaps ? '待核对的反应 · ' + shown.length + ' 步' : '研究证据 · ' + shown.length + ' 步',
    text:
      (shown.length ? '' : '当前各步均有直接匹配和模型记录。') +
      '按反应编号核对。类似专利和论文题录只提供线索，预测结果仍需核实。' +
      (shown.length > 6 ? '列出前六项，可继续按反应编号查询。' : ''),
    rows: [
      ...shown
        .slice(0, 6)
        .map(({ r, i, step }): [string, string] => [ordinal(i) + ' ' + r.name, stepSummary(step)]),
      ...(single?.patents.map((patent): [string, string] => [
        patent.match === 'exact' ? '精确匹配' : '结构类似',
        patent.id,
      ]) ?? []),
      ...(single?.papers.map((paper): [string, string] => [paper.title, 'DOI ' + paper.doi]) ?? []),
    ],
    actions: [
      ...shown
        .filter(({ r }) => routeFor(p)?.reactions.some((item) => item.id === r.id))
        .slice(0, 3)
        .map(({ r, i }) => action('定位反应 ' + ordinal(i), { type: 'reaction', id: r.id })),
      ...(available(p, 'evidence') ? [level('evidence')] : []),
    ],
  };
}

function audit(p: SpacePage, materials: boolean): Answer {
  if (!p.document)
    return {
      title: '尚未选择实验',
      text: '先选择一份已关联草稿，或在实验编排中打开独立实验。',
      actions: [{ kind: 'navigate', to: 'workflow', label: '打开实验编排' }],
    };
  if (materials) {
    const entries = collectMaterialDemands(p.document);
    return {
      title: '草稿物料 · ' + entries.length + ' 组',
      text: '汇总自当前草稿的显式需求。库存和缺口请在物料核对页查看。',
      rows: entries.slice(0, 8).map((d) => [d.name, demandLabel(d)]),
      actions: [editDraft()],
    };
  }
  const issues = validateWorkflow(p.document);
  const stations = spaceOperations(p);
  const matches = stations.filter((op) => issues.some((issue) => issue.nodeId === op.id));
  return {
    title: '流程检查 · ' + issues.length + ' 项',
    text: '核对当前草稿的参数与连接。通过格式检查也需要人工评审。',
    rows: issues.slice(0, 6).map((issue) => [issue.severity === 'error' ? '待修正' : '提醒', issue.message]),
    actions: [
      ...matches.slice(0, 4).map((op) =>
        action('定位 ' + ordinal(stations.indexOf(op)) + ' ' + op.data.operationName, {
          type: 'operation',
          id: op.id,
        }),
      ),
      editDraft(),
    ],
  };
}

const shortLevels: Record<string, SpaceLevel> = {
  设备: 'equipment',
  仪器: 'equipment',
  分子: 'molecule',
  路线: 'routes',
  实验: 'lab',
  证据: 'evidence',
  依据: 'evidence',
  全景: 'overview',
};
const layers: [SpaceLevel, RegExp][] = [
  [
    'overview',
    /研究全景|空间全景|研究总览|全局总览|项目总览|返回全景|最外层|回到全局|回到全景|^全景$|^总览$/,
  ],
  ['equipment', /设备特写|仪器特写|设备层|仪器层|设备内部/],
  ['lab', /实验全景|实验层|实验空间|实验台|实验室/],
  ['routes', /路线层|路线空间|合成路线|路线网络|路线图|候选层/],
  ['molecule', /分子层|分子空间|分子世界|分子结构|结构层/],
  ['evidence', /证据层|证据空间|依据层|研究证据|文献层|实验依据/],
];
const digits = '([+负.0-9零一二两三四五六七八九十百千万-]+)';
const indices: [Group, RegExp][] = [
  ['project', new RegExp('第' + digits + '(?:个|项)?(?:项目|研究|实验$)|(?:项目|研究目标)#?' + digits)],
  ['route', new RegExp('第?' + digits + '条(?:路线|候选|$)|(?:路线|候选)#?' + digits)],
  [
    'operation',
    new RegExp('第?' + digits + '(?:个|号|项)?(?:操作|设备|仪器)|(?:操作|设备|仪器)(?:编号|#)?' + digits),
  ],
  ['molecule', new RegExp('第?' + digits + '(?:个|号)?(?:分子|结构)|(?:分子|结构节点)#?' + digits)],
  ['reaction', new RegExp('第?' + digits + '(?:个|项|步)?反应|反应(?:步骤|#)?' + digits)],
];

export function spaceAnswer(p: SpacePage, question: string, intent?: string): Answer | null {
  const q = question.normalize('NFKC').replace(/\s+/g, '');
  const jump = (to: SpaceLevel): Answer =>
    available(p, to)
      ? {
          title: spaceLevels[to],
          text: '将定位至当前研究的「' + spaceLevels[to] + '」。',
          actions: [level(to)],
        }
      : {
          title: '暂时无法进入' + spaceLevels[to],
          text: '当前选择缺少相应的数据关联，请先切换研究对象。',
          actions: [level('overview')],
        };
  if (/^(?:不要|先别|不用|取消|别|停止)/.test(q))
    return { title: '保持当前视图', text: '没有修改研究记录。' };
  if (
    /(?:编辑|打开|修改|继续).*?(?:草稿|当前实验)|(?:这份草稿|当前实验).*?(?:编辑|修改)|在实验编排中打开/.test(
      q,
    )
  ) {
    return p.document
      ? {
          title: p.document.name,
          text: '将打开这份草稿的实验编排。已有参数与映射保持不变。',
          actions: [editDraft()],
        }
      : { title: '未选择实验草稿', text: '先在研究全景中选择一份实验。', actions: [level('overview')] };
  }
  if (/返回上一层|后退一层|返回上层|退回上层|上一级|上一层|退一层|拉远一层/.test(q))
    return {
      title: '返回上一层',
      text: '回到上一个空间视角。',
      actions: [action('返回上一层', { type: 'back' })],
    };
  if (/深入一层|下一层|下一级/.test(q)) {
    const next = levels.slice(levels.indexOf(p.level) + 1).find((l) => available(p, l));
    return next
      ? jump(next)
      : {
          title: '已到达当前研究的最深层',
          text: '可以回到上一层继续探索。',
          actions: [action('返回上一层', { type: 'back' })],
        };
  }
  const wantsEvidence = /证据|依据|专利|论文|文献|题录|DOI|条件预测|预测条件/i.test(q);
  for (const [group, pattern] of indices) {
    const match = q.match(pattern);
    if (!match) continue;
    const index = routeNumber(match[1] ?? match[2]) - 1;
    if (group === 'reaction' && wantsEvidence) return evidence(p, q, index);
    if (group === 'operation' && wantsEvidence) {
      const op = spaceOperations(p)[index];
      if (op)
        return evidence(
          { ...p, level: 'equipment', operationId: op.id, reactionId: undefined },
          '当前操作' + q,
        );
    }
    return locate(p, group, q, index);
  }
  const step = q.match(new RegExp('第' + digits + '步|步骤' + digits));
  if (step) {
    const index = routeNumber(step[1] ?? step[2]) - 1;
    if (wantsEvidence) return evidence(p, q, index);
    return locate(p, p.level === 'equipment' || p.level === 'lab' ? 'operation' : 'reaction', q, index);
  }
  if (
    /^(?:请|帮我|请帮我)?(?:还原|复位|重置|恢复)(?:视图|空间|视角|镜头|相机|初始视角|默认视角)?[。!]*$/.test(
      q,
    )
  )
    return {
      title: '复位视角',
      text: '保留选择和研究数据。',
      actions: [action('复位视角', { type: 'reset' })],
    };
  if (/拆分|拆开|展开.*设备|分解设备|展开层级|合并.*层级|合并.*设备|收拢部件|收起设备/.test(q)) {
    const split = !/合并|收拢|收起/.test(q);
    const label = split ? '拆分层级' : '合并层级';
    return {
      title: label,
      text: '只改变设备的展示方式。',
      actions: [action(label, { type: split ? 'split' : 'merge' })],
    };
  }
  if (/聚焦|拉近镜头|放大当前/.test(q))
    return {
      title: '聚焦当前对象',
      text: '将镜头移向当前选择。',
      actions: [action('聚焦', { type: 'focus' })],
    };
  const destination = q.match(
    /(?:打开|进入|查看|前往|切换到|回到|返回)(设备|仪器|分子|路线|实验|证据|依据|全景)$/,
  )?.[1];
  if (destination) return jump(shortLevels[destination]);
  if (
    /进入|查看|打开|前往|回到|切换到|带我去|返回|定位/.test(q) ||
    /^(?:.{0,5}(?:层|全景|总览|特写)|总览|全景|研究证据|合成路线|分子结构|实验台)$/.test(q)
  ) {
    const to = layers.find(([, pattern]) => pattern.test(q));
    if (to) return jump(to[0]);
  }
  if (wantsEvidence) return evidence(p, q);
  if (/(?:选中|所选|选取|当前|这个|该|点击).{0,4}原子|原子编号|什么元素/.test(q)) {
    const atom = p.level === 'molecule' ? p.atom : undefined;
    if (!atom)
      return {
        title: '尚未选中原子',
        text: '进入分子结构后点选一个原子，再询问元素和编号。',
        actions: available(p, 'molecule') ? [level('molecule')] : [],
      };
    return {
      title: '选中原子 · ' + atom.element + ' · ' + (atom.index + 1),
      text: '编号对应当前计算构象中的显示顺序。重新计算或切换结构时，编号可能改变。该三维构象未经实测验证。',
      facts: [
        ['元素', atom.element],
        ['显示编号', String(atom.index + 1)],
        ...(p.formula ? [['分子式', p.formula] as [string, string]] : []),
      ],
      actions: [action('聚焦', { type: 'focus' })],
    };
  }
  if (intent === 'materials' || /物料|库存|缺货|补料/.test(q)) return audit(p, true);
  if (intent === 'audit' || /检查|待核对|未填|缺少参数|缺口|问题|待确认/.test(q)) return audit(p, false);
  if (/列出研究项目|有哪些实验|哪些(?:研究)?项目|研究列表|实验列表|项目列表/.test(q))
    return locate(p, 'project', q);
  if (/操作列表|设备列表|列出实验操作|哪些设备|列出操作/.test(q)) return locate(p, 'operation', q);
  if (/列出反应|哪些反应|反应列表/.test(q)) return locate(p, 'reaction', q);
  if (/节点列表|列出分子|哪些分子/.test(q)) return locate(p, 'molecule', q);
  if (intent === 'candidates' || /比较.*路线|最短路线|评分最高|路线列表|候选路线|路线对比/.test(q))
    return locate(p, 'route', q);
  if (intent === 'molecule' || /这个分子|当前分子|分子式|当前结构|目标结构|分子名称/.test(q)) {
    const node = routeFor(p)?.nodes.find((n) => n.id === p.nodeId);
    return {
      title: node?.name ?? p.name,
      text: node?.smiles ?? p.smiles ?? '尚未选择结构。',
      facts: p.formula ? [['分子式', p.formula]] : undefined,
      actions: [level('molecule'), level('routes')].filter((_, i) => available(p, i ? 'routes' : 'molecule')),
    };
  }
  if (/当前设备|当前操作|所选设备|所选操作|当前步骤|当前仪器|操作参数|设备参数/.test(q)) {
    const ops = spaceOperations(p),
      op = ops.find((n) => n.id === p.operationId);
    if (!op) return locate(p, 'operation', q);
    const fields = visibleFields(op.data.fields, op.data.parameters);
    return {
      title: ordinal(ops.indexOf(op)) + ' · ' + op.data.operationName,
      text: isReview(op)
        ? '当前为结构评审，未关联实体设备。'
        : (p.document?.name ?? '设备预览') + ' · ' + fields.length + ' 个可见字段。',
      rows: fields.slice(0, 6).map((f) => [f.name || f.key, f.required ? '必填' : '选填']),
      actions: [
        action('聚焦', { type: 'focus' }),
        ...(available(p, 'equipment') && p.level !== 'equipment' ? [level('equipment')] : []),
        ...(p.document ? [editDraft()] : []),
      ],
    };
  }
  if (/(?:当前|这条|所选|采用的)路线|路线来源|推理来源|哪个模型/.test(q)) {
    const r = routeFor(p);
    return r
      ? {
          title: r.name,
          text:
            provenance(p) +
            ' · ' +
            (r.id === p.adoptedRouteId ? '已采用' : '预览中') +
            '。评分不代表实验成功率。',
          facts: [
            ['步骤', String(r.steps)],
            ['评分', String(r.score)],
          ],
          actions: [level('routes')],
        }
      : locate(p, 'route', q);
  }
  if (/(?:带我|定位|选择|点击|切换|查看|打开)/.test(q)) {
    for (const group of ['project', 'operation', 'route', 'molecule', 'reaction'] as Group[])
      if (items(p, group).some((n) => n.name.length > 1 && q.includes(n.name))) return locate(p, group, q);
  }
  if (
    intent === 'selected' ||
    intent === 'guide' ||
    /在哪|哪一层|说明当前空间|科研空间|怎么操作|空间导航|当前层级|当前对象/.test(q)
  ) {
    const destinations = levels.filter((l) => l !== p.level && available(p, l));
    return {
      title: spaceLevels[p.level] + ' · ' + p.name,
      text: '选择层级就能定位，也可以说“返回上一层”或按屏幕编号指定操作。',
      actions: destinations.map(level),
    };
  }
  return null;
}
