import type { LensCommand } from '../research-lens/launch';
import type { View } from '../components/StudioHeader';
import { compareStructures } from '../routes/difference';
import { intranetRouteEnabled } from '../services/network';
import { bundledLocation, predictionSource } from './providers';
import { validateWorkflow } from '../workflow/validation';
import { hasExperimentName } from '../workflow/experiment';
import { assessMaterial, collectMaterialDemands, demandLabel } from '../workflow/materials';
import {
  buildAtlas,
  condition,
  objectives,
  relief,
  scanImpact,
  scopes,
  solve,
  type Rules,
  type Atlas,
  type Mode,
} from '../scenarios/engine';
import type { SynthesisRoute } from '../types';
import { concept, sceneAnswer } from './scene';
import type { Scope, ToolPage, SceneCommand, SpaceCommand } from './bridge';
import { routeNumber } from './ordinal';
import { spaceAnswer, spaceContext, spaceSuggestions } from './space';
import {
  coverageLabel,
  coverageNote,
  editorSource,
  hasReview,
  isReview,
  names,
  predictionNote,
  reviewsRoute,
  usesReference,
} from './bridge';

type Page<K extends View> = Extract<ToolPage, { view: K }>;

// Actions are constructed here, never deserialized from the model or a transcript.
export type Action = { label: string; confirm?: boolean } & (
  | { kind:'lens'; change:LensCommand }
  | { kind:'inspect'; timeline:boolean; mode?:'lab'|'evidence'|'overlay' }
  | { kind: 'navigate'; to: View }
  | { kind: 'infer'; then?: string }
  | { kind: 'scene'; change: SceneCommand }
  | { kind: 'space'; change: SpaceCommand }
  | { kind: 'draft' | 'template' | 'scan' | 'source' }
  | { kind: 'enterprise'; experimentId?: number }
  | { kind: 'preview' | 'adopt'; route: string }
  | { kind: 'compare'; routes: string[] }
  | { kind: 'step'; step: 1 | 2 | 3 }
  | { kind: 'lab'; node?: string }
  | { kind: 'locate'; node: string; field?: string }
  | { kind: 'scenario'; rules?: Rules; focus?: string }
);
export interface Topic {
  batch?: string;
  route?: string;
  substance?: string;
  draft?: string;
  material?: string;
}
export interface Answer {
  title: string;
  text: string;
  facts?: [string, string][];
  rows?: [string, string][];
  actions?: Action[];
  topic?: Topic;
  follow?: string[];
  stage?: 1 | 2 | 3 | 4;
  reference?: { name: string; url: string };
}
const tools = {
  molecule: '核对当前结构、分子式与选取的原子',
  search: '查看逆合成推理设置与入口',
  candidates: '比较当前批次候选路线、步数和评分',
  selected: '解释当前选中分子在路线中的角色',
  audit: '检查实验草稿的流程、参数与映射',
  materials: '核对物料用量、库存与缺口',
  portfolio: '解释当前研究推演结果和条件',
  risk: '查找受限会失去候选的关键前体',
  guide: '工作台各个页面的整体使用指引',
};
type Intent = keyof typeof tools;
const action = (to: View): Action => ({ kind: 'navigate', to, label: '打开' + names[to] });
const steps = (step: 1 | 2 | 3): Action => ({
  kind: 'step',
  step,
  label: ['基本信息', '流程与参数', '物料核对'][step - 1],
});
function source(p: Page<'routes'>) {
  const { model } = p.result;
  return p.result.source === 'demo' ? '内置演示' : predictionSource(p.result.routeProvider, model);
}
function routeNote(p: Page<'routes'>) {
  if (p.result.source === 'demo') return '数值为演示数据。';
  return predictionNote + (usesReference(p.result) ? coverageNote : '可得性为接口提供的指标，实际库存未知。');
}
function metric(p: Page<'routes'>, route: SynthesisRoute) {
  return reviewsRoute(p.result, route) ? '参考库命中率 ' + coverageLabel(route) : '可得性 ' + route.availability + '%';
}
function draftAction(p: Page<'routes'>, route: SynthesisRoute): Action {
  return {
    kind: 'draft',
    label: reviewsRoute(p.result, route) ? '新建评审草稿' : '新建实验草稿',
    confirm: true,
  };
}
function editorNote(p: Page<'editor'>) {
  if (p.demo) return '将使用本地演示数据，仅内置目标有预置候选。';
  if (p.localModel) return '将使用'+bundledLocation()+'逆合成模型检索候选。' + predictionNote + coverageNote;
  if (intranetRouteEnabled()) return '将通过工作台向内网路线服务提交目标结构和推理设置。服务异常时会停止。' + predictionNote;
  return '将向已配置的逆合成接口发送目标结构和推理设置。' + predictionNote;
}
export function menu(scope: Scope) {
  if(scope.lens)return [];
  if (scope.page?.view === 'space')
    return [
      { id: 'selected', label: '当前科研空间层级、选中的对象和可访问视图' },
      { id: 'molecule', label: '当前分子结构和编号' },
      { id: 'candidates', label: '当前推理批次与合成路线' },
      { id: 'audit', label: '实验的参数问题和反应证据缺口' },
      { id: 'materials', label: '草稿中有记录的物料与核对状态' },
      { id: 'guide', label: '使用科研空间的方法' },
    ];
  const ids: Intent[] = !scope.page
    ? ['guide']
    : scope.view === 'editor'
      ? ['molecule', 'search', 'guide']
      : scope.view === 'routes'
        ? ['candidates', 'selected', 'guide']
        : scope.view === 'workflow'
          ? ['audit', 'materials', 'guide']
          : ['portfolio', 'risk', 'guide'];
  return ids.map((id) => ({ id, label: tools[id] }));
}

export function suggestions(scope: Scope): string[] {
  if(scope.lens)return scope.lens.suggestions;
  const p = scope.page;
  if (p?.view === 'space') return spaceSuggestions(p);
  if (scope.loading) return ['推理完成后做什么？'];
  if (!p) return ['怎么开始逆合成推理？', '工作台能做什么？'];
  if (p.view === 'editor')
    return [
      scope.measurement ? '解释这次测距' : '解读当前分子',
      '帮我开始逆合成推理',
      '找出最短路线，带我建实验草稿',
    ];
  if (p.view === 'routes') {
    if (p.stress) return ['这里为什么不能采用路线？'];
    if (!p.ordered.length) return ['这次为什么没有路线？', '如何更换目标？'];
    if (p.listing && !p.listing.items.length)
      return [
        '列出全批次候选路线',
        p.selected ? '根据已采用路线创建实验' : '全批次哪条路线最短？',
        '带到研究推演',
      ];
    if (p.selected) return ['根据已采用路线创建实验', '比较这些候选', '带到研究推演'];
    return [scope.node ? '这个节点有什么作用？' : '比较这些候选', '哪条路线最短？', '采用当前预览路线'];
  }
  if (p.view === 'workflow') {
    if (p.document.accs) return ['当前企业实验来自哪里？', '哪些物料还要核对？', '在三维实验台选择操作'];
    if (hasReview(p.document))
      return [
        '检查流程和缺失参数',
        '哪些物料还要核对？',
        isReview(p.document.nodes.find((n) => n.id === p.selected)) ? '说明所选评审节点' : '在三维评审中选择节点',
      ];
    if (!p.document.nodes.length && p.document.route?.provenance?.source === 'api')
      return ['当前实验关联了哪条路线？', '检查这份草稿', '哪些物料还要核对？'];
    if (!p.document.nodes.length) return ['载入纯化参考流程', '当前实验关联了哪条路线？', '检查这份草稿'];
    return ['检查流程和缺失参数', '哪些物料还要核对？', p.selected ? '说明所选操作' : '在三维实验台选择操作'];
  }
  return ['解释当前推演', '哪些前体最关键？', p.focus ? '如果它不能外购呢？' : '工作台能做什么？'];
}

function molecule(p: Page<'editor'>, scope: Scope, search: boolean, q: string): Answer {
  if (p.products > 1)
    return {
      title: '先选定目标产物',
      text: '这条反应式包含 ' + p.products + ' 个产物。打开选择器后，确认其中一个产物才会提交。',
      actions: p.ready ? [{ kind: 'infer', label: '选择目标产物' }] : [],
    };
  if (!p.smiles)
    return {
      title: '还没有有效目标',
      text: '请在画布绘制结构，或输入可识别的 SMILES。可以从右侧示例分子开始。',
    };
  const policy = {
    balanced: '综合平衡',
    shortest: '优先最短路线',
    available: p.localModel ? '优先参考库命中率' : '优先原料可得性',
  }[p.options.strategy];
  const info = editorNote(p);
  const measure = scope.measurement;
  const then = /最短|步数最少|最少步骤/.test(q)
    ? '哪条路线最短？'
    : /最高分|评分最高|得分最高/.test(q)
      ? '哪条路线评分最高？'
      : /可得性最高|最好买|最易获取|命中率最高|覆盖率最高/.test(q)
        ? p.localModel
          ? '哪条路线参考库命中率最高？'
          : '哪条路线可得性最高？'
        : /对比|比较/.test(q)
          ? '比较这些候选'
          : undefined;
  const plan = /建.*实验|草稿|实验编排/.test(q) && search;
  const summary = then
    ? '拿到候选后先' +
      (then.includes('比较') ? '比较路线' : '找出' + then.replace(/哪条路线|？/g, '') + '的路线') +
      '。'
    : '';
  return {
    title: plan ? '从' + p.name + '到实验草稿' : search ? '准备探索路线' : p.name + ' · 结构摘要',
    text:
      (measure
        ? '当前选择为 ' + measure + '。距离来自当前计算构象，旋转视角不会改变它。'
        : '当前目标是' + p.name + '。') +
      info +
      summary +
      (plan ? '你可以改选路线。采用路线和创建草稿会分别确认。' : ''),
    stage: search ? 1 : undefined,
    facts: [
      ['分子式', p.formula ?? '未识别'],
      ['候选上限', p.options.maxRoutes + ' 条'],
      ['步数上限', p.options.maxSteps + ' 步'],
    ],
    rows: [
      ['二维结构', (p.atoms ?? '未知') + ' 个原子 · ' + (p.bonds ?? '未知') + ' 个键'],
      ['当前策略', policy],
      ['目标结构', p.smiles.slice(0, 120) + (p.smiles.length > 120 ? '…' : '')],
    ],
    actions: p.ready
      ? [{ kind: 'infer', label: '开始逆合成推理', confirm: true, then: then ? '全批次' + then : undefined }]
      : [],
    follow: scope.scene ? ['查看元素组成', '什么是构象？'] : ['从分子到实验怎么走？'],
  };
}

// An ordinal belongs to the visible page unless the user asks for the whole
// batch. Parse the entire token before indexing, including out-of-range values.
const wholeBatch =
  /全批次|全部批次|整个批次|本批次|本次候选|所有(?:的)?(?:候选|路线|方案)|全部(?:的)?(?:候选|路线|方案)|忽略筛选|不限本页/;
const routeOrdinal =
  /(?:第\s*)?([+−负-]?[0-9零〇一二两三四五六七八九十百千万亿]+(?:\.\d+)?)\s*(?=条|号|个|与|和|、|及|跟|[，,]|(?:呢|吧)?[。?？!！]?$)/g;
const negative = /不(?!限本页)|别|暂缓|取消|拒绝|无需|放弃|勿|禁止|仅预览|只预览/;

function identifyRoutes(page: Page<'routes'>, q: string, all: SynthesisRoute[], context?: Topic) {
  // Avoid treating numbers inside an API-supplied route name as ordinals.
  const named = page.ordered.filter((r) => q.includes(r.name)).sort((a, b) => b.name.length - a.name.length);
  const mentioned = named.filter(
    (r) => !named.some((other) => other.name !== r.name && other.name.includes(r.name)),
  );
  const text = mentioned
    .reduce((s, r) => s.replaceAll(r.name, ' '), q)
    .normalize('NFKC')
    .replace(/哪一条|每一条|有一条|上一条|下一条|这两条|那两条|前两条/g, '');
  const numbers = [...text.matchAll(routeOrdinal)].map((m) => routeNumber(m[1]));
  const chosen = numbers.map((i) => all[i - 1]).filter((r): r is SynthesisRoute => !!r);
  const explicit = [...new Set([...mentioned, ...chosen])];
  const previous = context?.batch === page.batch ? page.ordered.find((r) => r.id === context.route) : undefined;
  const current = /当前预览|当前这|正在预览|预览中|这条|这一条|这个|当前路线|当前候选|当前的路线/.test(q);
  const pronoun = !current && /它|那条|上面|刚才|上一条|就用这/.test(q);
  const rank = /最高分|评分最高|得分最高/.test(q)
    ? '评分最高'
    : /最短|步数最少|最少步骤/.test(q)
      ? '步数最少'
      : /可得性最高|最好买|最易获取|命中率最高|覆盖率最高/.test(q)
        ? usesReference(page.result)
          ? '参考库命中率最高'
          : '原料可得性最高'
        : undefined;
  const ranked =
    rank &&
    [...all].sort((a, b) =>
      rank === '步数最少'
        ? a.steps - b.steps || b.score - a.score
        : rank === '评分最高'
          ? b.score - a.score
          : b.availability - a.availability || b.score - a.score,
    )[0];
  const focus = explicit[0] ?? ranked ?? (current ? page.preview : pronoun ? previous : undefined);
  return { focus, rank, explicit, previous, pronoun, current, invalid: numbers.length !== chosen.length };
}

function routes(p: Page<'routes'>, s: Scope, q: string, context?: Topic, intent?: string): Answer {
  if (p.stress)
    return {
      title: '当前是压力测试图',
      text: '这些节点用于检查图谱性能。退出复杂度验证后才能分析、采用真实批次里的候选。',
    };
  if (!p.ordered.length)
    return {
      title: '本批次没有返回路线',
      text: source(p) + '未返回可比较的候选。可以回到分子设计检查目标、最大步数与推理来源。',
      actions: [action('editor')],
    };
  const full = wholeBatch.test(q);
  const listing = p.listing;
  const all = full || !listing ? p.ordered : listing.items;
  const adopted = p.ordered.find((r) => r.id === p.selected);
  const distinct = !!listing && listing.items.length !== p.ordered.length;
  const scopeLabel = distinct ? (full ? '全批次' : '本页') : '';
  const scopeNote = distinct
    ? full
      ? '按全批次排序，编号可能与本页不同。'
      : '按当前第 ' + listing.page + ' 页编号，整批共 ' + p.ordered.length + ' 条。'
    : '';
  const clarify: Answer = {
    title: '请指定一条候选',
    text: '请告诉我路线名称、当前页编号，或明确选择当前预览。',
    follow: ['列出本页候选路线', '列出全批次候选路线'],
  };
  if (negative.test(q) && /采用|选定|选它|就用|创建|新建|草稿|实验|评审|选择|使用/.test(q))
    return { title: '保留当前记录', text: '没有修改采用记录或实验草稿。', follow: ['列出本页候选路线'] };
  if (/推演|压力分析|前体依赖/.test(q))
    return {
      title: '把本批次带入推演',
      text:
        '将使用「' +
        p.name +
        '」的 ' +
        p.ordered.length +
        ' 条候选开始一次新推演。此前未保存的推演条件会被替换，原采用记录不变。' +
        (p.result.source === 'api' ? '只使用该模型批次。' + routeNote(p) : ''),
      actions: [{ kind: 'scenario', label: '开始本批次推演', confirm: true }],
    };

  const { focus, explicit, invalid, previous, rank, pronoun, current } = identifyRoutes(p, q, all, context);
  if (invalid)
    return {
      title: '候选编号超出范围',
      text:
        (scopeLabel || '本批次') +
        '共有 ' +
        all.length +
        ' 条路线。' +
        (distinct && !full ? '可用“全批次第几条”指定其他页的路线。' : '请按列表编号指定。'),
    };
  const comparing = /比较|对比|区别|差异|怎么选|哪条更/.test(q);
  if (explicit.length > (comparing ? 2 : 1)) return clarify;
  const wantsDraft = /建.*实验|建.*评审|评审草稿|实验草稿|实验编排|开始实验|往下走|下一步/.test(q);
  const useAdopted = /已采用|采用了哪|采用的是哪|采用的路线/.test(q);
  if (wantsDraft && adopted && (focus?.id === adopted.id || (!focus && !pronoun && !current))) {
    const review = reviewsRoute(p.result, adopted);
    return {
      title: review ? '新建路线评审草稿' : '新建关联实验',
      text:
        '将为「' +
        p.name +
        '」' +
        (review
          ? '建立独立评审草稿，按原始反应关联待核对的结构关系。未分配设备，反应条件、用量和库存待核实。'
          : '新建空白实验草稿，保留批次与已采用路线。') +
        '已有草稿和物料记录不会被覆盖。',
      rows: [
        ['已采用', adopted.name],
        ['来源', source(p) + ' · ' + p.batch.slice(0, 8)],
        [review ? '评审节点' : '待关联反应', adopted.reactions.length + ' 项'],
      ],
      stage: 3,
      actions: [draftAction(p, adopted)],
      topic: { batch: p.batch, route: adopted.id },
    };
  }
  if (useAdopted && !focus)
    return adopted
      ? {
          title: '已采用 · ' + adopted.name,
          text: '本批次的采用记录不受搜索与翻页影响。',
          topic: { batch: p.batch, route: adopted.id },
          actions: p.preview === adopted ? [] : [{ kind: 'preview', route: adopted.id, label: '定位已采用路线' }],
          follow: ['根据已采用路线创建实验'],
        }
      : {
          title: '尚未采用路线',
          text: '先预览并确认一条候选，再创建关联实验。',
          follow: ['列出全批次候选路线'],
        };
  if (!all.length)
    return {
      title: '当前筛选没有匹配路线',
      text: '本批次有 ' + p.ordered.length + ' 条候选。请调整搜索或筛选条件，也可以查询全批次。',
      follow: ['列出全批次候选路线'],
    };
  if (explicit.some((route) => !all.includes(route)))
    return {
      title: '指定路线不在本页',
      text: '请调整筛选条件或明确指定全批次范围。',
      follow: ['列出全批次候选路线'],
    };
  if ((pronoun || current) && !focus) return clarify;
  const reference = usesReference(p.result);
  if (
    /数据来源|推理来源|什么模型|哪个模型|来源是什么|命中率|参考库|覆盖率|未命中|库存|成功率|评分依据|评分含义/.test(
      q,
    ) &&
    !/比较|对比|最高|采用|选定|就用/.test(q)
  ) {
    const selected = focus ?? p.preview;
    const misses = selected?.nodes.filter((n) => n.kind === 'starting' && n.referenceStock === false) ?? [];
    const rows: [string, string][] = [['来源', source(p)]];
    if (p.result.source === 'api' && p.result.model)
      rows.push(['参考库', p.result.model.stock], ['数据集', p.result.model.dataset]);
    if (selected) {
      rows.push([selected.name, metric(p, selected)]);
      if (reference && misses.length)
        rows.push([
          '待展开或核查来源',
          misses
            .slice(0, 6)
            .map((n) => n.name)
            .join('、'),
        ]);
    }
    return {
      title: reference ? '起始结构与参考库' : '分数与来源',
      text: routeNote(p) + (p.result.source === 'demo' ? '演示不提供实际库存和成功率。' : '评分不能解释为实验成功率。'),
      rows,
      follow: ['比较这些候选'],
    };
  }
  if (intent === 'selected' || /节点|中间体|上游|下游|前体|分子角色/.test(q)) {
    const route = focus ?? p.preview;
    if (!route) return clarify;
    const node =
      route.nodes.filter((n) => q.includes(n.name)).sort((a, b) => b.name.length - a.name.length)[0] ??
      (route === p.preview ? s.node : undefined) ??
      route.nodes.find((n) => n.kind === 'target');
    if (!node) return { title: '找不到目标节点', text: '请在路线图中重新选择一个分子。' };
    const name = (id: string) => route.nodes.find((n) => n.id === id)?.name ?? id;
    const upstream = route.edges.filter((e) => e.target === node.id).map((e) => name(e.source));
    const downstream = route.edges.filter((e) => e.source === node.id).map((e) => name(e.target));
    return {
      title: node.name + ' · ' + { starting: '起始原料', intermediate: '中间体', target: '目标分子' }[node.kind],
      text:
        '来自「' +
        route.name +
        '」的图谱连接。仅描述记录中已有的结构关系。' +
        (reference && node.kind === 'starting' && typeof node.referenceStock === 'boolean'
          ? node.referenceStock
            ? '该起始结构命中参考库，实际库存未知。'
            : '该起始结构未命中参考库，仍待展开或核查来源。'
          : ''),
      rows: [
        ['上游', upstream.slice(0, 8).join('、') || '未列出'],
        ['下游', downstream.slice(0, 8).join('、') || '未列出'],
        ['结构', node.smiles.slice(0, 100)],
      ],
      follow: ['比较这些候选', '带到研究推演'],
    };
  }
  if (comparing) {
    if (all.length < 2)
      return {
        title: '需要两条候选',
        text: scopeNote + '当前只有一条可供比较。',
        follow: p.ordered.length > 1 ? ['比较全批次候选'] : ['解读当前预览路线'],
      };
    const picked = p.comparison.map((id) => all.find((r) => r.id === id)).filter((r): r is SynthesisRoute => !!r);
    const pair = /前两条/.test(q);
    const first = focus ?? (/其他/.test(q) ? previous : undefined) ?? (full || pair ? all[0] : p.preview) ?? all[0];
    if (!all.includes(first)) return clarify;
    const choices =
      explicit.length === 2
        ? explicit
        : picked.length === 2 && !focus && !pair && !/其他/.test(q)
          ? picked
          : [first, all.find((r) => r.id !== first.id)!];
    const [a, b] = choices;
    const diff = compareStructures(a, b);
    const names = diff.changes.map((item) => item.before.name).slice(0, 5);
    return {
      title: '两条候选的区别',
      stage: 2,
      text:
        scopeNote +
        '共有 ' +
        diff.shared +
        ' 种结构，步数相差 ' +
        Math.abs(a.steps - b.steps) +
        ' 步。' +
        (names.length ? '角色变化包括' + names.join('、') + '。' : '') +
        (p.result.source === 'demo' ? '评分与可得性来自内置演示，不能代表实际成功率。' : routeNote(p)),
      rows: [a, b].map((r) => [r.name, r.steps + ' 步 · ' + r.score + ' 分 · ' + metric(p, r)]),
      actions: [{ kind: 'compare', label: '打开并排比较', routes: [a.id, b.id] }],
      follow: [scopeLabel + '哪条路线最短？', '预览' + scopeLabel + '第 ' + (all.indexOf(b) + 1) + ' 条路线'],
    };
  }
  const adoption = /采用|选定|确定用|就用|选它|新建实验|建.*草稿|下一步|开始实验/.test(q);
  if (!focus && (adoption || wantsDraft || /预览/.test(q))) return clarify;
  if (!focus)
    return {
      title: '找到 ' + all.length + ' 条候选',
      stage: 2,
      text:
        scopeNote +
        (adopted ? '本批次已采用「' + adopted.name + '」。' : '尚未采用路线。') +
        '以下按当前排序显示' +
        (all.length > 8 ? '前八条' : '') +
        '，分数来自' +
        source(p) +
        '。' +
        (p.result.source === 'api' ? routeNote(p) : ''),
      rows: all
        .slice(0, 8)
        .map((r, i) => [
          i + 1 + '. ' + r.name,
          r.steps + ' 步 · ' + r.score + ' 分' + (reference ? ' · ' + metric(p, r) : ''),
        ]),
      actions:
        all.length >= 2
          ? [{ kind: 'compare', label: '对比前两条', routes: [all[0].id, all[1].id] }]
          : [{ kind: 'preview', label: '查看候选', route: all[0].id }],
      follow: [scopeLabel + '哪条路线最短？', '预览' + scopeLabel + '第 1 条路线', '带到研究推演'],
    };
  const topic = { batch: p.batch, route: focus.id };
  const offPage = !!listing && !listing.items.includes(focus);
  const ordinal = (offPage ? p.ordered : all).indexOf(focus) + 1;
  const actions: Action[] = [];
  if (p.preview?.id !== focus.id)
    actions.push({
      kind: 'preview',
      route: focus.id,
      label: '预览' + (offPage ? '全批次' : scopeLabel) + '第 ' + ordinal + ' 条',
    });
  if (!negative.test(q)) {
    if (adopted?.id !== focus.id)
      actions.push({ kind: 'adopt', route: focus.id, label: '采用「' + focus.name + '」', confirm: true });
    else actions.push(draftAction(p, focus));
  }
  const reason = rank && !explicit.length ? '在 ' + all.length + ' 条候选中' + rank + '。' : '';
  return {
    title: (offPage ? '全批次' : scopeLabel) + '第 ' + ordinal + ' 条 · ' + focus.name,
    stage: adopted?.id === focus.id ? 3 : 2,
    text:
      (offPage ? '该候选不在当前页，切换预览时可能清除筛选。' : scopeNote) +
      reason +
      (adopted?.id === focus.id
        ? '这条路线已采用。'
        : adoption
          ? '确认后会更新本批次的采用记录，已有实验仍保留原来的关联。'
          : '尚未更改采用记录。') +
      routeNote(p) +
      (reference && focus.model && !focus.model.solved ? '未命中的起始结构仍待展开或核查来源。' : ''),
    facts: [
      ['反应', focus.steps + ' 步'],
      ['评分', focus.score + ' 分'],
      [reference ? '参考库命中率' : '可得性', focus.availability + '%'],
    ],
    rows: [
      ...(reference && focus.model
        ? [['命中 / 起始结构', focus.model.matched + ' / ' + focus.model.total] as [string, string]]
        : []),
      [
        '起始原料',
        focus.nodes
          .filter((n) => n.kind === 'starting')
          .map((n) => n.name)
          .slice(0, 6)
          .join('、') || '未提供',
      ],
    ],
    topic,
    actions,
    follow: [(offPage ? '全批次' : scopeLabel) + '与其他路线比较', '带到研究推演'],
  };
}

function workflow(p: Page<'workflow'>, q: string, context?: Topic, intent?: string): Answer {
  const doc = p.document;
  const operations = doc.nodes.filter((n) => n.data.kind === 'operation');
  const reference = doc.route;
  const review = hasReview(doc);
  const modelDraft = review || reference?.provenance?.source === 'api';
  // Resolve the same operation for the inspector, 3D viewer and material links.
  // Codes are opaque identifiers, so e.g. MAT-1 must never match MAT-10.
  function mentions(code: string) {
    if (!code) return false;
    const token = code.startsWith('SMILES ') ? /[a-z0-9_@#=+()[\]\\/.-]/i : /[a-z0-9_.-]/i;
    for (let i = q.indexOf(code); i >= 0; i = q.indexOf(code, i + 1)) {
      if (!token.test(q.charAt(i - 1)) && !token.test(q.charAt(i + code.length))) return true;
    }
    return false;
  }
  const current = operations.find((n) => n.id === p.selected);
  const named = operations.filter(
    (n) => (n.data.operationName && q.includes(n.data.operationName)) || mentions(n.data.operationCode),
  );
  const number =
    q.match(/第\s*([0-9零一二两三四五六七八九十百千]+)\s*(?:步|(?:个|号)?(?:操作|节点|设备))/)?.[1] ??
    q.match(/(?:操作|步骤|设备|节点)\s*(?:编号|#)?\s*([0-9]+)/)?.[1];
  const ordinal = number ? operations[routeNumber(number) - 1] : undefined;
  if (number && !ordinal)
    return {
      title: '操作编号超出范围',
      text: '当前草稿共有 ' + operations.length + ' 个操作，请按操作列表的编号指定。',
    };
  if (ordinal && named.length && !named.includes(ordinal))
    return { title: '请确认操作编号', text: '指定的编号与操作名称不对应，请按当前操作列表核对。' };
  const bySelection = /当前操作|当前设备|当前节点|当前评审|所选|选中|这个操作/.test(q);
  const selected =
    ordinal ??
    (named.length === 1
      ? named[0]
      : current && (!named.length || named.includes(current))
        ? current
        : undefined);
  const describe = (n: (typeof operations)[number]) =>
    operations.indexOf(n) + 1 + ' · ' + n.data.operationName;
  const demands = collectMaterialDemands(doc);
  const byCode = demands.filter((d) => mentions(d.code));
  const materialQuestion =
    intent === 'materials' || /核料|物料|库存|缺口|缺多少|补料|够不够|缺货|还差|还缺|可用量|用量/.test(q);
  const byName = demands.filter((d) => d.names.some((name) => name && q.includes(name)));
  const byLabel = demands.filter((d) =>
    d.references.some(
      (r) => r.fieldLabel && !/^(物料|原料|名称|编码)$/.test(r.fieldLabel) && q.includes(r.fieldLabel),
    ),
  );
  const specifiedCode =
    /(?:物料(?:编码|编号|ID)?|编码|编号)\s*[#：:]?\s*[A-Z][A-Z0-9_.-]*\d|\bMI\d{4,}|\bMAT[-_]\w+/i.test(q);
  if (!byCode.length && specifiedCode && materialQuestion)
    return { title: '未找到对应的物料编码', text: '请核对当前草稿中的完整编码。', actions: [steps(3)] };
  const selectedItems = selected
    ? demands.filter((d) => d.references.some((r) => r.nodeId === selected.id))
    : [];
  let matches = byCode.length ? byCode : byName.length ? byName : byLabel;
  if (
    !byCode.length &&
    selected &&
    (matches.length > 1 || (materialQuestion && (bySelection || ordinal || named.length)))
  ) {
    const related = matches.length ? matches.filter((d) => selectedItems.includes(d)) : selectedItems;
    if (related.length) matches = related;
    else if (bySelection || ordinal)
      return {
        title: '该操作没有匹配的物料',
        text: describe(selected) + ' 里未找到对应的物料引用。',
        actions: [steps(3)],
      };
  }
  if (matches.length > 1)
    return {
      title: '请指定物料编码',
      text: '有 ' + matches.length + ' 项符合描述，请选择完整编码或指定操作编号。',
      rows: matches
        .slice(0, 7)
        .map((d) => [
          d.code || d.name,
          d.name +
            ' · ' +
            d.references.map((r) => operations.findIndex((n) => n.id === r.nodeId) + 1).join('、') +
            ' 号操作',
        ]),
      follow: matches
        .filter((d) => d.code)
        .slice(0, 3)
        .map((d) => '核对物料 ' + d.code + ' 的库存'),
      actions: [steps(3)],
    };
  const itemDemand =
    matches[0] ??
    (context?.draft === doc.id && /它|这个|这项|刚才/.test(q) && !bySelection
      ? demands.find((d) => d.id === context.material)
      : undefined);
  const itemNodes = itemDemand
    ? operations.filter((n) => itemDemand.references.some((r) => r.nodeId === n.id))
    : [];
  if (ordinal && itemDemand && !itemNodes.includes(ordinal))
    return {
      title: '该操作没有匹配的物料',
      text: '指定的物料与操作编号不对应，请核对后再定位。',
      actions: [steps(3)],
    };
  const reviewNote = '评审只记录模型预测的结构关系，未分配设备。反应条件、用量和库存需独立核实。';
  const showLab = (n: (typeof operations)[number], label?: string): Action => ({
    kind: 'lab',
    node: n.id,
    label: label ?? n.data.operationName,
  });
  const flow: Action = { kind: 'lab', label: '返回流程图' };
  if (
    p.showLab &&
    /三维实验台|3D实验台|三维设备|三维评审|3D评审|评审视图|打开流程图|返回流程图|切换到流程图/i.test(q)
  ) {
    if (!operations.length)
      return {
        title: '还没有可选操作',
        text: modelDraft
          ? '请先核对关联的模型来源，当前草稿没有可展示的操作。'
          : '先在流程图中添加操作，或在空白草稿中预览参考流程。',
        actions: [steps(2)],
        follow: modelDraft ? ['当前实验关联了哪条路线？'] : ['载入纯化参考流程'],
      };
    if (/流程图/.test(q)) return { title: '查看流程图', text: '将保留当前选择和全部参数。', actions: [flow] };
    const target = selected && (bySelection || ordinal || named.length) ? selected : undefined;
    const list = itemNodes.length
      ? target && itemNodes.includes(target)
        ? [target]
        : itemNodes
      : target
        ? [target]
        : named.length
          ? named
          : review && /评审/.test(q)
            ? operations.filter(isReview)
            : operations;
    const reviewing = list.some(isReview);
    return {
      title: reviewing ? '三维评审视图' : '在三维实验台查看操作',
      text:
        (reviewing
          ? '选择一个评审节点查看关联结构。' + reviewNote
          : '草稿中有 ' + operations.length + ' 个操作。选择一个操作，观察对应设备并查看参数。') +
        (list.length > 6 ? '下方列出前六项，可输入操作名称查找。' : '') +
        '仅切换视图，不执行实验。',
      actions: list
        .slice(0, 6)
        .map((n) =>
          showLab(
            n,
            operations.filter((m) => m.data.operationName === n.data.operationName).length > 1
              ? describe(n)
              : n.data.operationName,
          ),
        ),
    };
  }
  if (/关联.*路线|来源|哪个目标|追溯/.test(q) && !itemDemand) {
    return {
      title: review ? '评审草稿来源' : '实验来源',
      text: reference
        ? '「' +
          doc.name +
          '」关联到 ' +
          reference.target.name +
          ' 的「' +
          reference.routeName +
          '」。' +
          (review ? reviewNote : modelDraft ? predictionNote : '')
        : '这是独立草稿，目前没有关联路线。',
      rows: reference
        ? [
            ['推理批次', reference.provenance?.batchId.slice(0, 8) ?? '未记录'],
            [
              review ? '关联评审节点' : '关联操作',
              operations.filter((n) => n.data.reactionId).length + ' / ' + operations.length,
            ],
          ]
        : undefined,
      stage: reference ? 4 : undefined,
      follow: review
        ? ['在三维评审中选择节点', '哪些物料还要核对？']
        : !doc.nodes.length && !modelDraft
          ? ['载入纯化参考流程', '检查这份草稿']
          : ['检查流程和缺失参数', '哪些物料还要核对？'],
      actions: reference?.provenance ? [{ kind: 'source', label: '查看来源路线' }] : [action('routes')],
    };
  }
  if (/载入|加载|应用.*(示例|模板)|纯化流程|使用模板/.test(q) && !/不要|取消/.test(q)) {
    if (doc.nodes.length)
      return {
        title: '当前流程已有内容',
        text:
          '助理不会替换已有的 ' + doc.nodes.length + ' 个节点。可在流程模板中检查内容后手动选择是否替换。',
        actions: [steps(2)],
      };
    return {
      title: '载入纯化参考模板',
      text:
        '将向空白草稿「' +
        doc.name +
        '」写入 2 个平台、3 个示例操作、起止节点和 4 条参考连线。不会自动关联具体反应或下发设备任务。' +
        (modelDraft ? '该示例独立于模型预测，无法用于验证所选路线。' : ''),
      actions: [{ kind: 'template', label: '载入参考流程', confirm: true }],
    };
  }
  const materials = demands.map((d) => ({ d, a: assessMaterial(d, p.stocks[d.id]) }));
  const item = materials.find((m) => m.d === itemDemand);
  if (materialQuestion || item) {
    const shortage = materials.filter((m) => m.a.status === 'shortage');
    const enough = materials.filter((m) => m.a.status === 'sufficient');
    const rows = (item ? [item] : [...shortage, ...materials.filter((m) => m.a.status !== 'shortage')]).slice(
      0,
      7,
    );
    const first =
      item ??
      materials.find((m) => m.d.references.some((r) => r.quantityState !== 'specified')) ??
      shortage[0] ??
      materials[0];
    const preferred = item && selected ? item.d.references.filter((r) => r.nodeId === selected.id) : [];
    const refs = preferred.length ? preferred : (first?.d.references ?? []);
    const actions: Action[] = p.step !== 3 ? [steps(3)] : [];
    for (const ref of refs.slice(0, 6))
      actions.push({
        kind: 'locate',
        node: ref.nodeId,
        field: ref.parameterKey,
        label:
          '定位' +
          (refs.length > 1 || operations.filter((n) => n.data.operationName === ref.nodeName).length > 1
            ? describe(operations.find((n) => n.id === ref.nodeId)!) + ' · ' + ref.fieldLabel
            : ref.nodeName) +
          '参数',
      });
    return {
      title: item ? item.d.name + ' · ' + item.a.label : '物料核对',
      text:
        (review ? '模型起始结构的参考库匹配不能证明库存。' : '') +
        (item
          ? (item.d.code ? item.d.code + ' · ' : '') + item.a.message
          : materials.length
            ? '仅按本草稿的需求量与手工核对记录计算。未录入库存的物料保持未知。'
            : '草稿还没有可识别的物料需求。先添加操作并填写参数。'),
      facts: item
        ? undefined
        : [
            ['需补料', String(shortage.length)],
            ['数量满足', String(enough.length)],
            ['待核对', String(materials.length - shortage.length - enough.length)],
          ],
      rows: rows.map(({ d, a }) => [
        d.name,
        '需求 ' +
          demandLabel(d) +
          ' · ' +
          (a.status === 'shortage' ? '缺 ' + a.deficit + ' ' + a.unit : a.label),
      ]),
      actions,
      topic: item ? { draft: doc.id, material: item.d.id } : undefined,
      follow: ['检查流程和缺失参数'],
    };
  }
  if (!selected && named.length > 1 && /参数|定位|操作|设备|所选|选中/.test(q))
    return {
      title: '请选择同名操作',
      text: '有 ' + named.length + ' 个操作名称相同，请按操作列表中的编号选择。',
      actions: named.slice(0, 6).map((n) => ({ kind: 'locate', node: n.id, label: describe(n) })),
    };
  if (
    review &&
    /所选|选中|当前操作|当前设备|设备状态|当前评审|这个操作|有哪些参数|当前节点/.test(q) &&
    (!selected || isReview(selected))
  ) {
    if (!selected) return { title: '尚未选中评审节点', text: reviewNote, follow: ['在三维评审中选择节点'] };
    const state = selected.data.parameters.reviewStatus;
    return {
      title: selected.data.operationName,
      text: reviewNote,
      rows: [
        ['关联反应', selected.data.reactionId || '尚未关联'],
        ['核对状态', state === 'checked' ? '已标记核对' : state === 'revise' ? '需补充资料' : '待核对'],
      ],
      actions: [
        { kind: 'locate', node: selected.id, label: '查看评审记录' },
        ...(p.showLab ? [p.scene ? flow : showLab(selected, '在三维评审中查看')] : []),
      ],
      follow: ['哪些物料还要核对？', '在三维评审中选择节点'],
    };
  }
  if (
    selected &&
    (/当前操作|当前设备|所选|这个操作|有哪些参数|选中/.test(q) ||
      ((ordinal || named.length) && /定位|参数/.test(q)))
  )
    return {
      title: selected.data.operationName,
      text:
        (operations.filter((n) => n.data.operationName === selected.data.operationName).length > 1
          ? '第 ' + (operations.indexOf(selected) + 1) + ' 个操作包含 '
          : '当前操作包含 ') +
        selected.data.fields.length +
        ' 个顶层字段。' +
        (selected.data.reactionId ? '已建立反应来源关联。' : '还没有关联具体反应。'),
      rows: selected.data.fields.slice(0, 8).map((f) => [f.name || f.key, f.required ? '必填' : '选填']),
      actions: [
        { kind: 'locate', node: selected.id, label: '打开操作参数' },
        ...(p.showLab ? [p.scene ? flow : showLab(selected, '在三维实验台查看')] : []),
      ],
      follow: ['哪些物料还要核对？', '在三维实验台选择操作'],
    };
  const issues = validateWorkflow(doc);
  const missingName = !hasExperimentName(doc.name);
  if (missingName)
    issues.unshift({
      code: 'name',
      severity: 'error',
      message: '实验名称尚未完成，返回基本信息填写明确名称。',
    });
  const errors = issues.filter((i) => i.severity === 'error');
  const first = errors.find((i) => i.nodeId && i.field) ?? issues.find((i) => i.nodeId);
  return {
    title: '流程与参数检查',
    text: review
      ? reviewNote
      : doc.nodes.length
        ? '检查了连接、归属和字段格式，实验可行性仍需独立评审。'
        : modelDraft
          ? '当前模型关联草稿为空，尚未添加操作。'
          : '当前草稿为空，三维示例预览还没有写入实验。',
    facts: [
      [review && operations.every(isReview) ? '评审节点' : '操作', String(operations.length)],
      ['错误', String(errors.length)],
      ['提醒', String(issues.length - errors.length)],
    ],
    rows: issues
      .slice(0, 6)
      .map((i) => [
        i.code === 'name'
          ? '基本信息'
          : (doc.nodes.find((n) => n.id === i.nodeId)?.data.operationName ?? '流程'),
        i.message,
      ]),
    actions: [
      ...(missingName ? [steps(1)] : []),
      ...(first?.nodeId
        ? [{ kind: 'locate' as const, label: '定位问题', node: first.nodeId, field: first.field }]
        : []),
      ...(p.showLab && operations.length
        ? [
            p.scene && p.step === 2
              ? flow
              : showLab(
                  selected ?? operations[0],
                  isReview(selected ?? operations[0]) ? '查看三维评审' : '查看三维实验台',
                ),
          ]
        : []),
      ...(p.step === 3 ? [] : [steps(3)]),
    ],
    follow: doc.nodes.length || modelDraft ? ['哪些物料还要核对？'] : ['载入纯化参考流程'],
  };
}

function scenarios(
  page: Page<'strategy'> | Page<'routes'>,
  q: string,
  context?: Topic,
  intent?: string,
): Answer {
  const strategy = page.view === 'strategy';
  const atlas: Atlas = strategy
    ? page.atlas
    : buildAtlas([
        {
          id: 'batch:' + page.batch,
          resultId: page.result.id,
          origin: page.result.source,
          name: page.name,
          smiles:
            page.result.routes[0]?.nodes.find((n) => n.kind === 'target')?.smiles ??
            page.result.input.targetSmiles ??
            page.result.input.smiles,
          routes: page.result.routes,
        },
      ]);
  const rules: Rules = strategy ? page.rules : { conditions: [], pins: [], limit: null, objective: 'steps' };
  const base = strategy ? page.result : solve(atlas, rules);
  const model = atlas.groups.every((group) => group.target.origin === 'api');
  const reference =
    model &&
    (strategy
      ? atlas.groups.some((group) => group.target.routes.some((route) => route.model))
      : usesReference(page.result));
  const notice = model ? '仅使用模型候选。' + predictionNote + (reference ? coverageNote : '实际库存未知。') : '';
  const key = strategy ? page.focus : undefined;
  const named = atlas.substances
    .filter((s) => [s.name, ...s.aliases].some((n) => q.includes(n)))
    .sort((a, b) => b.name.length - a.name.length)[0];
  const remembered =
    context?.batch === (strategy ? atlas.groups.map((g) => g.target.id).join('|') : page.batch)
      ? context?.substance
      : undefined;
  const substance =
    named ?? atlas.substances.find((s) => s.key === (/它|那|继续|这个|改成/.test(q) && remembered ? remembered : key));
  const topic = {
    batch: strategy ? atlas.groups.map((g) => g.target.id).join('|') : page.batch,
    substance: substance?.key,
  };
  const mode: Mode | null | undefined = /全程|彻底|完全排除|完全禁用|任何阶段|不允许出现/.test(q)
    ? 'exclude'
    : /不能外购|买不到|不采购|无法采购|不外购|断供|不可外购|无法外购|缺货|不买/.test(q)
      ? 'buy'
      : /不限制|解除限制|取消限制/.test(q)
        ? null
        : undefined;
  if (intent === 'risk' || /单点|瓶颈|最关键|风险最大|影响最大|脆弱/.test(q)) {
    const risks = scanImpact(atlas, base.groups, mode ?? 'exclude').filter((x) => x.lostRoutes);
    return {
      title: '单点依赖扫描',
      text:
        '依次模拟每个前体「' + scopes[mode ?? 'exclude'] + '」，按新增受阻目标数排序。每次只改变一个条件。' + notice,
      rows: risks
        .slice(0, 5)
        .map((r) => [r.substance.name, r.lostTargets + ' 个目标受阻 · 减少 ' + r.lostRoutes + ' 条']),
      actions: strategy
        ? [{ kind: 'scan', label: '打开扫描面板' }]
        : [{ kind: 'scenario', label: '进入本批次推演', confirm: true }],
      follow: risks[0] ? ['如果' + risks[0].substance.name + '全程排除呢？'] : undefined,
    };
  }
  if (mode !== undefined) {
    const rest = q.replace(
      /如果|假设|假如|让|把|对|要是|现在|那|它|完全|这个|改成|当前|前体|分子|呢|会怎样|怎么样|如何|有什么影响|怎么|办|不能外购|买不到|不采购|无法采购|不外购|断供|不可外购|无法外购|缺货|不买|全程|排除|禁用|不限制|解除限制|取消限制|[\s?？。！,，]/g,
      '',
    );
    if (!substance || (!named && rest.length > 1))
      return {
        title: '请确认前体',
        text: '没有明确匹配到前体，请使用当前列表中的名称。',
        rows: atlas.substances.slice(0, 5).map((s) => [s.name, '涉及 ' + s.uses + ' 条路线']),
      };
    const next = condition(rules, substance.key, mode);
    const after = solve(atlas, next);
    const lost = after.groups.filter((g) => !g.passing.length);
    return {
      title: substance.name + ' · ' + (mode ? scopes[mode] : '解除限制'),
      text:
        '完整组合从 ' +
        base.combinations +
        ' 种变为 ' +
        after.combinations +
        ' 种。' +
        (lost.length
          ? '无匹配候选的目标有 ' + lost.map((g) => g.target.name).join('、') + '。'
          : '每个目标仍有候选。') +
        (strategy ? ' 目前只是试算。' : ' 仅按当前批次试算，带入后会替换未保存的推演条件。') +
        notice,
      facts: [
        ['覆盖', after.covered + '/' + atlas.groups.length],
        ['路线', after.remaining + '/' + atlas.total],
        ['组合', String(after.combinations)],
      ],
      rows: after.groups.map((g, i) => [
        g.target.name,
        base.groups[i].passing.length + ' → ' + g.passing.length + ' 条',
      ]),
      actions: [
        {
          kind: 'scenario',
          label: strategy ? '应用到当前推演' : '带入研究推演',
          rules: next,
          focus: substance.key,
          confirm: true,
        },
      ],
      topic,
      follow: [mode === 'buy' ? '那全程排除它呢？' : '如果它不能外购呢？'],
    };
  }
  const blocked = base.groups.find((g) => !g.passing.length);
  const fix = blocked && relief(blocked, rules);
  return {
    title: '推演结果',
    text:
      '每个目标各选一条，完整组合数按匹配数相乘。' +
      (base.plan
        ? '按「' +
          (reference && rules.objective === 'supply' ? '参考库命中率高' : objectives[rules.objective]) +
          '」得到 ' +
          base.plan.steps +
          ' 个转化，涉及 ' +
          base.plan.distinct +
          ' 种起始原料。' +
          (!base.exact ? '本次为近似搜索。' : '')
        : '未能覆盖所有目标。') +
      (fix ? ' 若要恢复「' + blocked?.target.name + '」的一个候选，可试算以下调整。' : '') +
      notice,
    facts: [
      ['覆盖', base.covered + '/' + atlas.groups.length],
      ['候选', base.remaining + '/' + atlas.total],
      ['组合', String(base.combinations)],
    ],
    rows: fix
      ? fix.actions.map((a, i) => ['调整 ' + (i + 1), a])
      : base.groups.map((g) => [g.target.name, g.passing.length + ' / ' + g.options.length + ' 条']),
    actions: fix ? [{ kind: 'scenario', rules: fix.next, label: '试算这组调整', confirm: true }] : undefined,
    topic,
    follow: ['哪些前体最关键？'],
  };
}

const overview = (): Answer => ({
  title: '从目标到实验',
  text: '先确认结构和推理设置，比较候选后明确采用一条路线，再建立关联实验。推演用来测试假设，不会自动采用或修改草稿。',
  rows: [
    ['01 分子设计', '确认目标 · 获取候选'],
    ['02 路线探索', '比较与采用 · 记录来源'],
    ['03 实验编排', '检查流程 · 核对物料'],
    ['04 研究推演', '改变限制 · 比较影响'],
    ['科研空间', '缩放层级 · 联动定位 · 追溯证据'],
  ],
  actions: [action('editor'), action('space'), action('strategy')],
});

export function localAnswer(scope: Scope, question: string, context?: Topic, intent?: string): Answer | null {
  const p = scope.page,
    q = question.trim();
  if(scope.lens) return scope.lens.answer(q);
  if(!scope.loading && !(p?.view==='routes'&&p.stress) && /科研时间轴|研究时间轴|三维路线对比|三维叠合|路线叠合|研究分支|对比路线影响|(?:切换|换一条|更换|改用).*路线.*影响/.test(q)){
    const timeline=/时间轴|研究分支/.test(q);
    return {title:timeline?'科研时间轴':'三维路线对比',text:timeline?'可以查看当前记录的来源，从历史节点创建独立分支。创建前需核对名称和复制范围。':'按结构对齐两条路线，查看实验、操作与出处的变化。原采用记录会保留。',
      actions:[{kind:'inspect',timeline,label:timeline?'打开科研时间轴':'打开三维对比',mode:/证据|文献/.test(q)?'evidence':/实验/.test(q)?'lab':'overlay'}]};
  }
  if (/^(你好|嗨|hello|hi)[！!。\s]*$/i.test(q))
    return {
      title: '你好，我是研究助理',
      text: '正在跟随「' + scope.name + '」。可以直接问当前对象，也能用下方建议继续。',
      follow: suggestions(scope),
    };
  if (
    p?.view === 'space' &&
    !/^(?:请|帮我)?(?:打开|进入|去|切换到|回到)(?:分子设计|路线探索|实验编排|研究推演)$/.test(q)
  ) {
    const answer = spaceAnswer(p, q, intent);
    if (answer) return answer;
  }
  const term = concept(q);
  if (term) return term;
  if (intent === 'guide' || /工作台能做什么|从分子到实验|整体流程|怎么使用工作台|你能做什么|使用指南/.test(q))
    return overview();
  if (scope.loading && scope.view !== 'space' && /(?:打开|进入|去|切换到|回到)科研空间/.test(q))
    return {
      title: '科研空间',
      text: '进入空间后可继续浏览已有记录，等待当前推理完成。',
      actions: [action('space')],
    };
  if (scope.loading && p?.view !== 'space')
    return { title: '推理仍在进行', text: '结果返回后可以让我比较候选。需要中止时请点工作区的取消按钮。' };
  if (/ACCS|企业实验|内网实验|实验库/i.test(q)) {
    if (p?.view === 'workflow' && p.document.accs && /来源|来自|追溯|当前.*编号/.test(q)) {
      const { accs, route, nodes, edges } = p.document;
      const ops = nodes.filter((n) => n.data.kind === 'operation');
      return {
        title: '企业实验 · '+accs.code,
        text: '当前为浏览器内的独立草稿。来源实验的状态和版本记录于导入时。',
        facts: [
          ['实验 ID', String(accs.id)],
          ['版本', 'V' + accs.version],
          ['来源状态', accs.status],
        ],
        rows: [
          ['当前流程', ops.length + ' 个操作 · ' + edges.length + ' 条连线'],
          [
            '路线关联',
            route
              ? route.routeName + ' · ' + ops.filter((n) => n.data.reactionId).length + ' 个操作已关联'
              : '独立实验',
          ],
        ],
        actions: [steps(2), steps(3)],
      };
    }
    if (p?.view === 'routes' && (!p.selected || p.stress))
      return { title: '请先采用路线', text: '在普通候选列表中采用一条路线后，可以从企业实验库选择流程。' };
    const id =
      Number(q.match(/(?:实验(?:库|编号)?|ACCS|ID|#)\s*[#：:]?\s*(\d{1,15})(?!\d)/i)?.[1]) || undefined;
    return {
      title: '企业实验库',
      text: '可从 ACCS 读取详情或导入离线文件。关联反应后创建独立草稿，原实验保持不变。',
      actions:
        p?.view === 'workflow' || p?.view === 'routes'
          ? [{ kind: 'enterprise', label: id ? '预览实验 #' + id : '打开企业实验库', experimentId: id }]
          : [action('workflow')],
    };
  }
  const destination = (Object.keys(names) as View[]).find((v) => q.includes(names[v]));
  if (
    destination &&
    destination !== scope.view &&
    /打开|进入|去|切换|回到/.test(q) &&
    !(p?.view === 'routes' && destination === 'strategy')
  )
    return {
      title: '前往' + names[destination],
      text: '对话会保留，进入后会读取新工作区。',
      actions: [action(destination)],
    };
  if (!p)
    return {
      title: '先定义目标',
      text: '当前还没有路线。可以在分子设计中绘制或输入 SMILES，再让我检查目标。',
      actions: [action('editor')],
    };
  if (p.view === 'editor') {
    if (
      /推理来源|模型来源|是什么模型|哪个模型|在本机|是演示|数据来源|本地模型|是否上传/.test(q) &&
      !/开始|启动|生成路线|规划路线/.test(q)
    )
      return { title: editorSource(p), text: editorNote(p), follow: ['解读当前分子', '帮我开始逆合成推理'] };
    const spatial = sceneAnswer(scope, q);
    if (spatial) return spatial;
    if (/画布目标|目标分子|当前目标|当前分子/.test(q) && /名称|叫什么|名字|是谁/.test(q) && !/路线|推理/.test(q)) {
      if (!p.smiles || p.name === '自定义目标')
        return { title: '未识别目标名称', text: '当前画布没有匹配到已命名的内置示例。' };
      return { title: '画布目标', text: p.name, follow: ['解读当前分子'] };
    }
    const start =
      intent === 'search' ||
      (/开始|启动|生成路线|跑一下|推理|逆合成|搜索路线|规划路线|下一步|探索路线|最短路线|找.*路线|建.*实验|实验草稿|比较.*路线|评分最高|可得性最高|命中率最高|覆盖率最高/.test(
        q,
      ) &&
        !/什么是|原理|含义|解释一下|为什么/.test(q));
    if (
      start ||
      intent === 'molecule' ||
      (/当前分子|当前目标|这个分子|分子式|元素组成|测距|两点距离|几个原子|所选原子/.test(q) &&
        !/什么是|为什么|原理/.test(q))
    )
      return molecule(p, scope, start, q);
  }
  if (p.view === 'routes') {
    if (p.stress || !p.ordered.length) return routes(p, scope, q, context, intent);
    if (/不能外购|买不到|断供|禁用|全程排除|单点|最关键|前体依赖|不采购|无法采购/.test(q))
      return scenarios(p, q, context);
    if (
      /数据来源|推理来源|什么模型|哪个模型|来源是什么|命中率|参考库|覆盖率|未命中|库存|成功率|评分依据|评分含义/.test(
        q,
      )
    )
      return routes(p, scope, q, context, intent);
    if (
      intent ||
      (/路线|候选|备选方案|评分|可得性|最好买|最易获取|全批次|第.{1,20}条|最短|步数|节点|上游|下游|比较|对比|采用|选定|就用|新建实验|建.*评审|建.*草稿|推演|下一步|实验编排|这条|那条|选它|预览/.test(
        q,
      ) &&
        !/什么是|为什么|原理|含义/.test(q))
    )
      return routes(p, scope, q, context, intent);
  }
  if (
    p.view === 'workflow' &&
    (intent ||
      /评审|当前设备|设备状态/.test(q) ||
      (/三维实验台|3[Dd]实验台|三维设备|当前实验|草稿|流程|参数|模板|核料|物料|库存|缺口|缺多少|补料|缺失|定位|所选|当前操作|这个操作|检查|校验|载入|关联|出处|来源|下一步|还缺|够不够|还差|可用量|用量/.test(
        q,
      ) &&
        !/什么是|为什么|原理|含义/.test(q)))
  )
    return workflow(p, q, context, intent);
  if (
    p.view === 'strategy' &&
    (intent ||
      (/推演|组合|前体|关键|受限|外购|不买|买不到|采购|缺货|断供|禁用|排除|单点|影响最大|无解|放宽|限制|恢复|下一步|受阻|瓶颈|还剩|参考库|命中率/.test(
        q,
      ) &&
        !/什么是|原理/.test(q)))
  )
    return scenarios(p, q, context, intent);
  return null;
}

export function contextText(scope: Scope) {
  if(scope.lens)return scope.lens.context;
  const p = scope.page;
  if (!p) return scope.hint;
  if (p.view === 'space') return spaceContext(p, scope.loading);
  const role = {
    editor: '当前画布目标分子的中文名称',
    routes: '本批次目标分子',
    workflow: '实验草稿名称',
    strategy: '当前推演对象',
  }[p.view];
  const label = [role + ' = ' + p.name, '页面栏目 = ' + names[p.view], '当前选择 = ' + scope.hint];
  if (p.view === 'editor')
    label.push(
      '分子式 = ' + (p.formula ?? '未知'),
      editorSource(p),
      editorNote(p),
      '目标 SMILES = ' + p.smiles,
      scope.scene ? '计算构象含氢共 ' + scope.scene.model.atoms.length + ' 个原子' : '',
      JSON.stringify(p.options),
    );
  if (p.view === 'routes') {
    if (p.stress) return '当前仅为压力测试图，无可采用的实际路线。';
    const visible = p.listing?.items ?? p.ordered;
    label.push(
      source(p),
      routeNote(p),
      p.result.source === 'api' && p.result.model
        ? '参考库 ' + p.result.model.stock + ' · 数据集 ' + p.result.model.dataset
        : '',
      '全批次共 ' + p.ordered.length + ' 条，当前预览 ' + (p.preview?.name ?? '无'),
      '已采用 ' + (p.ordered.find((o) => o.id === p.selected)?.name ?? '无'),
      '当前第 ' + (p.listing?.page ?? 1) + ' 页有 ' + visible.length + ' 条，编号从本页第一条开始',
      ...visible
        .slice(0, 8)
        .map((r, i) => i + 1 + '. ' + r.name + '，' + r.steps + '步，评分' + r.score + '，' + metric(p, r)),
    );
  }
  if (p.view === 'workflow') {
    const check = workflow(p, '检查流程');
    const material = workflow(p, '物料核对');
    label.push(
      '来源路线 ' + (p.document.route?.routeName ?? '未关联'),
      hasReview(p.document)
        ? '模型预测的评审节点仅用于结构核对，未分配设备。参考库命中不代表实际库存。'
        : p.document.route?.provenance?.source === 'api'
          ? predictionNote
          : '',
      JSON.stringify([check.facts, check.rows, material.facts, material.rows]),
    );
  }
  if (p.view === 'strategy')
    label.push(
      '来源 ' + p.atlas.groups[0].target.origin,
      p.atlas.groups[0].target.origin === 'api'
        ? predictionNote +
            (p.atlas.groups.some((g) => g.target.routes.some((r) => r.model)) ? coverageNote : '实际库存未知。')
        : '仅使用演示数据。',
      '覆盖目标数 ' + p.result.covered,
      '组合 ' + p.result.combinations,
      '限制 ' +
        p.rules.conditions
          .map((c) => p.atlas.substances.find((s) => s.key === c.key)?.name + scopes[c.mode])
          .join('、'),
      ...p.result.groups.map((g) => g.target.name + '剩余' + g.passing.length + '条'),
    );
  return label.filter(Boolean).join('\n').slice(0, 2000);
}
