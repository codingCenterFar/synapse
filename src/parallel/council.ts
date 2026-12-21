import { containsCredential } from './seat-ref';
import { readEvidence } from '../evidence/record';
import { retrieveEvidence } from '../evidence/client';
import type { EvidenceBundle } from '../evidence/types';
import { measures, type Council, type Member, type Metric, type Statement, type Turn } from './council-types';
import { parseMembers, withheldOpinion } from './council-checkpoint';
import { basis, formula } from './council-policy';
import { branchStatus, coverage, samePath } from './metrics';
import { contested, active, askFor, eligible, facts, rated, MAX_ROUNDS, type Option } from './decisions';
import type { CouncilQuery, ModelIdentity } from './study-model';
import type { ParallelProject, ParallelBranch, Strategy } from './types';
import { record } from './governance';

export const newCouncil = (): Council => ({
  members: [],
  messages: [],
  agenda: [],
  cycle: 0,
  stage: 'design',
});
export const roles = (p: ParallelProject, id?: string) => p.council?.members.find((x) => x.id === id);
export const speakerName = (c: Council, id: string) =>
  id === 'user' ? '你' : (c.members.find((m) => m.id === id)?.role ?? '研究成员');
type Factory = (p: ParallelProject, strategy: Strategy, parent?: ParallelBranch) => ParallelBranch;
export function setupCouncil(
  p: ParallelProject,
  payload: unknown,
  model: ModelIdentity,
  make: Factory,
  assign?: (members: Member[]) => Pick<Council, 'pool' | 'seats' | 'members'>,
): ParallelProject {
  const list = (payload as { members?: unknown })?.members;
  if (!Array.isArray(list)) throw Error('模型没有返回可执行的研究分工。');
  const proposed = parseMembers(list.map((m, i) => ({ ...m, id: 'R' + (i + 1) })));
  const team = assign?.(proposed);
  const members = team?.members ?? proposed;
  if (p.council?.seats && members.length !== p.council.seats.length)
    throw Error('模型返回的成员人数与已绑定席位不符。');
  const branches: ParallelBranch[] = [];
  for (const m of members) {
    const b = make({ ...p, branches }, basis(m));
    branches.push({ ...b, author: m.id, name: m.strategy });
  }
  return {
    ...p,
    branches,
    council: { ...p.council!, ...team, members, stage: 'research', speaking: undefined },
    director: record(
      {
        ...p.director!,
        provider: model.provider,
        model: model.model,
        phase: 'running',
        resumePhase: undefined,
        message: undefined,
      },
      {
        actor: 'model',
        kind: 'plan',
        title: '组建 ' + members.length + ' 人研究组',
        ids: branches.map((b) => b.id),
        choice: 'Design',
        reason: members.map((m) => m.role + ' · ' + m.strategy + '（' + formula(m) + '）').join('，'),
      },
    ),
  };
}

export function redact(text: string, p: ParallelProject) {
  return text
    .replaceAll(p.goal.target.smiles, '[目标结构]')
    .replace(/(?:SMILES\s*[:：=]?\s*)?[a-zA-Z0-9#@()\[\]\/#+%:=\\.-]{2,}/gi, (t) =>
      /^(?:Br|Cl|[BCNOPSFIconspb]|[0-9@#()%/\[\]\\+=.-])+$/.test(t) ||
      /^SMILES/i.test(t) ||
      /^(?:https?:|sk-|Bearer)/i.test(t)
        ? '[输入]'
        : t,
    );
}
export function designQuery(p: ParallelProject): CouncilQuery {
  return {
    phase: 'design',
    ...(p.council?.seats ? { seatCount: p.council.seats.length } : {}),
    question: redact(p.director?.instruction || p.goal.text, p).slice(0, 1900),
    choices: [],
    summary:
      '目标 ' +
      p.goal.target.name +
      ' ' +
      p.goal.target.formula +
      (p.goal.limit ? '，最多 ' + p.goal.limit + ' 步' : '') +
      '。按需组建互补的研究角色，每人制定一套可以核对的独立评价策略。',
  };
}

export function discuss(c: Council, p?: ParallelProject): Council {
  const cycle = c.cycle + 1;
  const lineup = c.members.slice();
  const touched = p?.director?.history
    .slice()
    .reverse()
    .find((x) => ['adjust', 'fork', 'revive'].includes(x.kind));
  const responsible = p?.branches.find((b) => b.id === touched?.ids.at(-1))?.author;
  const leader = lineup.findIndex((m) => m.id === responsible);
  const lead = leader < 0 ? (cycle - 1) % lineup.length : leader;
  const agenda: Turn[] =
    cycle === 1
      ? lineup.map((m) => ({ phase: 'propose', speaker: m.id }))
      : [{ phase: 'propose', speaker: lineup[lead].id }];
  for (const i of cycle === 1 ? lineup.map((_, index) => index) : [lead]) {
    agenda.push(
      { phase: 'challenge', speaker: lineup[(i + 1) % lineup.length].id },
      { phase: 'verify', speaker: lineup[(i + 2) % lineup.length].id },
    );
  }
  return { ...c, stage: 'discussion', cycle, agenda };
}
export function addQuestion(
  p: ParallelProject,
  value: string,
  target?: string,
  replyTo?: string,
): ParallelProject {
  const c = p.council,
    d = p.director;
  if (!c || !d || d.phase === 'stopped') throw Error('请进入正在进行或已完成的研究讨论。');
  const text = value.trim().replace(/[\p{Cc}\p{Cf}]/gu, ' ');
  if (containsCredential(text)) throw Error('请仅在「成员模型」设置中填写密钥。');
  if (!text || text.length > 500) throw Error('请输入 1 至 500 字的讨论内容。');
  if (c.agenda.length >= 20 || c.messages.length + c.agenda.length >= 148)
    throw Error('讨论记录已接近上限，请先导出本轮报告。');
  const previous = c.messages.find((m) => m.id === replyTo);
  if ((replyTo && !previous) || (target && !roles(p, target))) throw Error('对话对象已改变，请重新选择。');
  const addressed = target ?? (previous && previous.speaker !== 'user' ? previous.speaker : undefined);
  const id = crypto.randomUUID();
  const message: Statement = {
    id,
    text,
    speaker: 'user',
    at: new Date().toISOString(),
    cycle: c.cycle,
    phase: 'user',
    replyTo,
    target: addressed,
  };
  const next: Turn = {
    phase: 'respond',
    speaker:
      addressed ??
      c.members[c.messages.filter((m) => m.phase === 'user').length % Math.max(1, c.members.length)]?.id ??
      'R1',
    replyTo: id,
  };
  const agenda = c.agenda.slice();
  const end = agenda.findIndex((t) => t.phase !== 'respond');
  agenda.splice(end < 0 ? agenda.length : end, 0, next);
  return { ...p, council: { ...c, speaking: undefined, messages: [...c.messages, message], agenda } };
}

type Anchor = { id: string; label: string; branch?: ParallelBranch; metric?: Metric };
const stamp = (b: ParallelBranch) => b.id + ' · R' + b.run.revision;
function anchors(b: ParallelBranch): Anchor[] {
  const r = b.run.ranking?.chosen;
  const head = stamp(b);
  if (!r)
    return [
      { id: 'State' + b.id, label: head + ' · ' + branchStatus(b) + '，暂时没有选路数据', branch: b },
      {
        id: b.id + '_stock',
        metric: 'stock',
        label: head + ' · 尚未选路。参考库命中仅表示能找到对应结构，实际库存未知。',
        branch: b,
      },
      {
        id: b.id + '_score',
        metric: 'score',
        label: head + ' · 尚未选路。模型评分不能证明实际实验成功率。',
        branch: b,
      },
      {
        id: b.id + '_papers',
        metric: 'papers',
        label: head + ' · 尚未完成检索。题录仅供线索，不能直接证明实验可行。',
        branch: b,
      },
    ];
  const c = coverage(b.run);
  const data: Partial<Record<Metric, string>> = {
    score: '模型评分 ' + r.score + ' 分，非成功率',
    steps: r.steps + ' 步，实际工艺待验证',
    stock: (b.run.result?.model?.stock ? '参考库命中率 ' : '可得性指标 ') + r.availability + '%，未连接库存',
    simplicity:
      new Set(r.nodes.filter((n) => n.kind === 'starting').map((n) => n.smiles)).size +
      ' 种起始结构，采购待核实',
    diversity:
      '当前路径含 ' + r.nodes.filter((n) => n.kind !== 'target').length + ' 个非目标节点，需比较路径重合',
  };
  if (b.run.bundle)
    Object.assign(data, {
      coverage:
        '有出处 ' +
        c.covered +
        '/' +
        c.total +
        ' 步，检索专利 ' +
        c.patents +
        ' 件' +
        (c.offline ? '，检索不完整' : ''),
      exact: '结构匹配专利覆盖 ' + c.exact + '/' + c.total + ' 步',
      papers: '论文题录 ' + c.papers + ' 篇，适用性待核对',
      support:
        '条件模型支持较强 ' +
        b.run.bundle.steps.filter((s) => s.state === 'ok').length +
        '/' +
        c.total +
        ' 步，尚未验证',
    });
  return (Object.keys(data) as Metric[]).map((metric) => ({
    id: b.id + '_' + metric,
    metric,
    branch: b,
    label: head + ' · ' + data[metric],
  }));
}
// A fresh lookup may reorder the same records or change timestamps.
// Compare the underlying sources and predictions, not their display order.
function sourceKeys(bundle: EvidenceBundle) {
  return bundle.steps
    .map((s) =>
      JSON.stringify([
        s.reactionId,
        s.state,
        s.literature,
        s.model,
        s.neighbors,
        s.patents
          .map((p) =>
            JSON.stringify([
              p.id,
              p.row,
              p.match,
              p.similarity,
              p.conditions.solvent,
              p.conditions.catalyst,
              p.conditions.reagent,
            ]),
          )
          .sort(),
        s.papers
          .map((p) => JSON.stringify([p.doi.toLowerCase(), p.title, p.journal, p.year, p.provider]))
          .sort(),
        s.predictions
          .map((q) => JSON.stringify([q.role, q.value, q.support, q.sources.slice().sort()]))
          .sort(),
      ]),
    )
    .sort()
    .join('|');
}
function missingObservation(text: string) {
  const missing: string[] = [];
  if (/工时|时长|耗时|用时|实际时间|需要多久/.test(text)) missing.push('实际工时');
  if (/实际库存|现货|到货|库存|实际采购/.test(text)) missing.push('实时库存');
  if (/真实成本|价格|报价|采购成本/.test(text)) missing.push('采购报价');
  if (/成功率|收率|产率|实验验证|实测/.test(text)) missing.push('实验实测结果');
  if (/论文全文|原文|题录.*适用|文献.*适用/.test(text)) missing.push('文献全文核对结果');
  return missing.length ? '缺少' + missing.join('、') + '，不能据此下结论。' : '';
}
export interface CrossCheck {
  verification: NonNullable<Statement['verification']>;
  fact: string;
}
export async function crossCheck(
  b: ParallelBranch,
  signal: AbortSignal,
  lookup = retrieveEvidence,
  metric?: Metric,
  concern = '',
): Promise<CrossCheck> {
  const { result, ranking, bundle, draft } = b.run;
  const route = ranking?.chosen;
  const label = stamp(b) + ' · ';
  const source = draft && readEvidence(draft);
  if (!result || !route || !bundle || !draft)
    return { verification: 'gap', fact: label + '缺少路线、依据或评审草稿，无法交叉核对。' };
  const original = result.routes.find((r) => r.id === route.id);
  const ids = route.reactions.map((r) => r.id).sort();
  if (
    !source ||
    !original ||
    !samePath(original, route) ||
    original.steps !== route.steps ||
    original.availability !== route.availability ||
    original.score !== route.score ||
    ids.length !== route.steps ||
    [source, bundle].some(
      (x) =>
        x.resultId !== result.id ||
        x.routeId !== route.id ||
        JSON.stringify(x.steps.map((s) => s.reactionId).sort()) !== JSON.stringify(ids),
    ) ||
    sourceKeys(source) !== sourceKeys(bundle)
  )
    return { verification: 'conflict', fact: label + '推理记录、检索记录与草稿无法相互对应，暂缓推荐。' };
  const fresh = await lookup(result, original, signal);
  signal.throwIfAborted();
  if (
    fresh.resultId !== result.id ||
    fresh.routeId !== route.id ||
    JSON.stringify(fresh.steps.map((s) => s.reactionId).sort()) !== JSON.stringify(ids)
  )
    return { verification: 'conflict', fact: label + '复查批次、路线或反应编号与当前版本不符。' };
  if (fresh.steps.some((s) => s.state === 'unavailable' || s.literature === 'offline'))
    return { verification: 'gap', fact: label + '独立复查时索引不完整，暂不能确认来源一致。' };
  if (sourceKeys(fresh) !== sourceKeys(bundle)) {
    const lookup = new Map(fresh.steps.map((s) => [s.reactionId, s]));
    const originals = new Map(bundle.steps.map((s) => [s.reactionId, s]));
    const changed = route.reactions.flatMap((r, i) => {
      const saved = originals.get(r.id),
        found = lookup.get(r.id);
      return !saved ||
        !found ||
        sourceKeys({ ...bundle, steps: [saved] }) !== sourceKeys({ ...fresh, steps: [found] })
        ? [i + 1]
        : [];
    });
    return {
      verification: 'conflict',
      fact:
        label + '第 ' + changed.slice(0, 12).join('、') + ' 步重新检索的来源与草稿记录存在差异，请复查版本。',
    };
  }
  const c = coverage(b.run);
  const limits: Partial<Record<Metric, string>> = {
    stock: '库命中不能核实实际库存。',
    score: '评分不能验证收率或成功率。',
    papers: '题录未核对全文。',
    support: '条件支持仍需实验验证。',
    diversity: '结构差异不能证明可行性。',
    simplicity: '原料种类不等于采购成本。',
    steps: '步骤数不代表实际工时。',
  };
  const exact = fresh.steps.flatMap((s) => s.patents).find((x) => x.match === 'exact');
  const ref = exact ? '可查 ' + exact.id + '。' : '';
  const limit = missingObservation(concern);
  const gap =
    !!limit ||
    c.exact < c.total ||
    metric === 'stock' ||
    metric === 'papers' ||
    (metric === 'support' && fresh.steps.some((s) => s.state !== 'ok'));
  return {
    verification: gap ? 'gap' : 'match',
    fact:
      label +
      '重新检索与草稿的 ' +
      ids.length +
      ' 步来源一致。结构匹配专利覆盖 ' +
      c.exact +
      '/' +
      c.total +
      ' 步。' +
      ref +
      (limit || (metric && limits[metric]) || '尚未实验验证。'),
  };
}
export function transcript(p: ParallelProject, n = 5, reviewOnly = false) {
  const c = p.council!;
  return c.messages
    .filter((m) => !reviewOnly || (m.phase !== 'user' && m.phase !== 'respond' && !m.withheld))
    .slice(-n)
    .map(
      (m) =>
        speakerName(c, m.speaker) +
        '（' +
        m.phase +
        '）' +
        redact(m.text, p).slice(0, 160) +
        (m.fact ? ' · ' + m.fact : ''),
    )
    .join('\n');
}
export function turnsFor(p: ParallelProject, t: Turn, check?: CrossCheck) {
  const c = p.council!,
    member = roles(p, t.speaker)!;
  const last = (phase: string) =>
    c.messages
      .slice()
      .reverse()
      .find((m) => m.cycle === c.cycle && m.phase === phase && m.speaker !== member.id);
  const proposed = c.messages.filter((m) => m.cycle === c.cycle && m.phase === 'propose');
  const challenged = c.members[(c.members.indexOf(member) + c.members.length - 1) % c.members.length];
  const ref = t.replyTo
    ? c.messages.find((m) => m.id === t.replyTo)
    : t.phase === 'challenge'
      ? (proposed.find((m) => m.speaker === challenged.id) ?? last('propose'))
      : t.phase === 'verify'
        ? last('challenge')
        : t.phase === 'decide'
          ? last('verify')
          : undefined;
  const parent = ref?.replyTo && c.messages.find((m) => m.id === ref.replyTo);
  const target = c.members.find((m) => m.id === ref?.speaker);
  const live = p.branches.filter(active);
  const done = live.filter(eligible);
  const changed = p.director?.history
    .slice()
    .reverse()
    .find((h) => ['fork', 'adjust', 'revive'].includes(h.kind));
  const own =
    done.find((b) => b.author === member.id && b.id === changed?.ids.at(-1)) ??
    done.find((b) => b.author === member.id);
  const partner = ref?.branch ? live.find((b) => b.id === ref.branch) : undefined;
  const board =
    t.phase === 'decide' ? live.filter((b) => rated(b) && !contested(p, b)) : done.length ? done : live;
  let menu: Anchor[];
  if (t.phase === 'decide') menu = board.map((b) => ({ id: 'Pick' + b.id, label: facts(b), branch: b }));
  else if (t.phase === 'verify' && check && partner)
    menu = [{ id: 'Check' + partner.id, label: check.fact, branch: partner, metric: ref?.metric }];
  else {
    const ids =
      t.phase === 'respond'
        ? [
            ...new Set(
              (ref?.text ?? '')
                .normalize('NFKC')
                .match(/(?<![A-Za-z0-9])(?:[A-H])(?![A-Za-z0-9])/gi)
                ?.map((x) => x.toUpperCase()) ?? [],
            ),
          ]
        : [];
    if (!ids.length && t.phase === 'respond' && parent && parent.branch) ids.push(parent.branch);
    if (
      !ids.length &&
      t.phase === 'respond' &&
      ref?.target &&
      !/其他|所有|全部|对比|比较|各条/.test(ref.text)
    ) {
      const assigned = live.filter((b) => b.author === t.speaker);
      if (assigned.length) ids.push(...assigned.map((b) => b.id));
    }
    const options = ids.length
      ? p.branches.filter((b) => ids.includes(b.id))
      : t.phase === 'propose' && own
        ? [own]
        : t.phase === 'challenge' && partner
          ? [partner]
          : board;
    menu = options
      .flatMap((b) =>
        anchors(b)
          .sort((a, z) => {
            const priority = (v: Anchor) =>
              v.metric === member.primary
                ? 0
                : v.metric === member.secondary
                  ? 1
                  : v.metric === 'exact'
                    ? 2
                    : 3;
            return priority(a) - priority(z);
          })
          .slice(0, options.length > 5 ? 6 : 9),
      )
      .slice(0, 48);
    if (t.phase === 'propose' && own) {
      const ownPoints = menu.filter((a) => a.metric === member.primary || a.metric === member.secondary);
      if (ownPoints.length) menu = ownPoints;
    }
    if (t.phase === 'challenge' && partner) {
      const past = new Set(c.messages.filter((m) => m.phase === 'challenge').map((m) => m.metric));
      const available = menu.filter((a) => !past.has(a.metric) && a.metric !== ref?.metric);
      if (available.length) menu = available.slice(0, 4);
    }
  }
  if (!menu.length && t.phase !== 'decide')
    menu = [{ id: 'Team', label: member.role + ' · ' + formula(member) }];
  const requested = t.phase === 'verify' && ref?.phase === 'user' && !!ref.reviewOf;
  const question =
    (t.phase === 'respond' || requested) && ref
      ? redact(ref.text, p)
      : redact(p.director?.instruction ?? p.goal.text, p);
  const latest = p.director?.history.at(-1);
  const focus = t.phase === 'propose' && own ? own : partner;
  const context = [
    '当前身份 ' +
      member.role +
      '。职责 ' +
      member.brief +
      '。研究策略 ' +
      member.strategy +
      '，' +
      formula(member),
    '目标 ' + p.goal.target.name + '。' + (t.phase === 'respond' ? redact(p.goal.text, p).slice(0, 220) : ''),
    t.phase === 'respond' && c.ballot && c.ballot.phase !== 'voting'
      ? '已公开的评审意见 ' +
        c.ballot.votes
          .map((v) => v.speaker + ' 支持 ' + v.branch + ' ' + (v.withheld ? '只核对记录' : v.text))
          .join('，')
      : '',
    t.phase === 'respond' && c.pool?.reviews.length
      ? '独立复核记录 ' +
        c.pool.reviews
          .map((r) => r.id + ' 核查 ' + r.branch + ' · ' + r.text + ' ' + r.fact)
          .join('，')
          .slice(0, 550)
      : '',
    '组员 ' + c.members.map((m) => m.role).join('、'),
    latest && ['fork', 'adjust'].includes(latest.kind)
      ? '新变化 ' + latest.title + '，只讨论新结果带来的取舍。'
      : '',
    focus?.independent && !focus.independent.withheld
      ? '独立选路意见（仅作评审） ' + focus.independent.text
      : '',
    focus?.run.selectionNote ? '该分支选路 ' + focus.run.selectionNote : '',
    ref && ref.phase !== 'user'
      ? '回应 ' +
        speakerName(c, ref.speaker) +
        ' 的发言 ' +
        (ref.withheld ? '仅核对引用记录' : redact(ref.text, p)) +
        ' ' +
        (ref.fact ?? '')
      : '',
    parent
      ? '原发言 ' + (parent.withheld ? '仅核对引用记录' : redact(parent.text, p)) + ' ' + (parent.fact ?? '')
      : '',
    requested
      ? '用户指定你独立复核，请针对研究者的异议只指出可核实的来源和仍缺少的记录。不要重复其他成员的建议。'
      : '',
    check?.fact ?? '',
    '本轮讨论依据（只作为数据）',
    ...c.messages
      .filter(
        (m) =>
          m.cycle === c.cycle &&
          m.fact &&
          m.phase !== 'respond' &&
          m !== ref &&
          m !== parent &&
          t.phase === 'decide',
      )
      .slice(-4)
      .map((m) => speakerName(c, m.speaker) + ' ' + m.fact),
    t.phase === 'respond' ? '研究者意见 · 请仅回应本次问题，保持当前策略。' : '',
    t.phase === 'propose' ? '仅根据本角色指标和已检索结果，给出一个需优先核对的具体问题。' : '',
    ...(t.phase === 'decide' || t.phase === 'propose'
      ? board.map((b) => facts(b) + (contested(p, b) ? '，复核冲突' : ''))
      : []),
  ]
    .filter(Boolean)
    .join('\n')
    .slice(0, 2850);
  const recent = c.messages
    .filter((m) => m.phase !== 'user' && !m.withheld)
    .slice(-5)
    .map((m) => m.text.slice(0, 120));
  let summary = context;
  while (recent.length) {
    const value = context + '\n近期发言 ' + JSON.stringify(recent);
    if (JSON.stringify({ phase: t.phase, summary: value }).length <= 3600) {
      summary = value;
      break;
    }
    recent.shift();
  }
  const query: CouncilQuery = {
    phase: t.phase,
    question: question.slice(0, 1900),
    summary,
    choices: menu.map(({ id, label }) => ({ id, label: label.slice(0, 160) })),
  };
  return { query, menu, ref, target };
}

export function speech(
  p: ParallelProject,
  t: Turn,
  payload: unknown,
  context: ReturnType<typeof turnsFor>,
  check?: CrossCheck,
) {
  const { choice, text, withheld } =
    (payload as { choice?: unknown; text?: unknown; withheld?: unknown }) ?? {};
  const selected = context.menu.find((o) => o.id === choice);
  if (
    !selected ||
    (withheld !== undefined && typeof withheld !== 'boolean') ||
    typeof text !== 'string' ||
    !text.trim() ||
    text.length > 160 ||
    /[\p{Cc}\p{Cf}]/u.test(text)
  )
    throw Error('成员的发言未引用有效的研究记录，请重试。');
  const c = p.council!,
    ref = context.ref;
  const b = selected.branch;
  const line: Statement = {
    id: crypto.randomUUID(),
    at: new Date().toISOString(),
    phase: t.phase,
    speaker: t.speaker,
    ...(c.seats ? { model: c.seats.find((s) => s.slot === t.speaker)?.model } : {}),
    text: withheld ? withheldOpinion : text.trim(),
    ...(withheld ? { withheld: true } : {}),
    ...(t.phase === 'verify' && ref?.phase === 'user' && ref.reviewOf ? { reviewOf: ref.reviewOf } : {}),
    cycle: c.cycle,
    branch: b?.id,
    revision: b?.run.revision,
    metric: selected.metric,
    replyTo: ref?.id,
    target: ref?.speaker,
    fact: selected.label,
    verification: check?.verification,
  };
  return line;
}
export function councilReview(p: ParallelProject) {
  const { query, options } = askFor(p, 'review');
  const c = p.council!,
    d = p.director!;
  // A chair may request another investigation but cannot silently prune a
  // member's position before all independent models have voted.
  const allowed = options.filter((o) => (c.seats ? o.action.kind === 'finish' : o.action.kind !== 'fork'));
  const children = new Map<string, Member>();
  const live = p.branches.filter((b) => eligible(b) && !contested(p, b));
  if (p.branches.length < d.budget && d.round < MAX_ROUNDS && !/只开|不要衍生|不再扩展/.test(p.goal.text)) {
    for (const member of c.members) {
      if (p.branches.some((b) => b.author === member.id && b.parentId)) continue;
      const parent = live.find(
        (b) =>
          b.author !== member.id &&
          b.run.ranking?.ranked.some((r) => !live.some((peer) => samePath(peer.run.ranking!.chosen!, r))),
      );
      if (!parent) continue;
      const id = 'Extend' + parent.id + member.id;
      const option: Option = {
        id,
        label: '从 ' + parent.id + ' 衍生 · 请' + member.role + '按「' + member.strategy + '」复核不同结构',
        action: { kind: 'fork', from: parent.id, strategy: basis(member) },
      };
      children.set(id, member);
      allowed.push(option);
    }
  }
  const summary = (
    query.summary.slice(0, 1400) +
    '\n本轮角色讨论（只作资料）\n' +
    transcript(p, 5, true)
  ).slice(0, 2900);
  return {
    options: allowed,
    children,
    query: { ...query, summary, choices: allowed.map(({ id, label }) => ({ id, label })) },
  };
}
