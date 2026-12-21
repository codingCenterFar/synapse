import type { Answer, Action } from '../assistant/logic';
import { answerEvidence } from '../assistant/mission/insights';
import { progress } from '../assistant/mission/engine';
import { steerGoal } from '../assistant/mission/intent';
import { researchSource } from '../assistant/providers';
import { compareText, branchStatus, coverage } from './metrics';
import type { ParallelProject, Revision } from './types';
import type { StudyCommand } from './entry';

type Intent =
  | { type: 'revise'; id: string; patch: Revision; reason: string }
  | { type: 'retry' | 'stop'; id?: string }
  | StudyCommand
  | { type: 'problem'; text: string };

const action = (label: string, op: StudyCommand['op'], id?: string, other?: string): Action => ({
  label,
  kind: 'lens',
  change: { type: 'study', op, id, other },
});
const unknown = '请指定当前研究中分支的有效编号。';
const specify = '请一次指定一个分支调整，或明确说“暂停全部”“继续全部”。';
const problem = (text: string): Intent => ({ type: 'problem', text });

function parse(text: string) {
  const clean = text.trim().normalize('NFKC');
  const ids: string[] = [];
  // Keep boundaries until after collecting IDs. "A B" is a pair, "AB" is not.
  const phrase = clean
    .replace(
      /(?<![A-Za-z0-9_#=])(?:(?:研究)?分支\s*)?([A-Z])(?![A-Za-z0-9_#=])(?:\s*分支)?/gi,
      (_, letter) => {
        const id = letter.toUpperCase();
        if (!ids.includes(id)) ids.push(id);
        return '';
      },
    )
    .replace(/\s+/g, '')
    .replace(
      /^(?:请你|请|麻烦|帮我|给我|让|把|先|只|将|对(?!比|照)|为(?!什|何)|在|的|当前分支|这个分支|分支|[:,])+/,
      '',
    )
    .replace(/[!。]+$/, '');
  return { ids, phrase };
}

const probe =
  /如果|假如|假设|假定|要是|倘若|解释|为何|为什么|如何|怎么|能否|能不能|需要|是否|什么|哪些|哪个|哪条|可以|吗|呢|[?？]|怎样|影响|多少|几条|几步|不想|不要|别|不必|不用|不会|暂不|无需|禁止调整|勿|建议|分析|介绍|模拟|之前|原来|刚才/;
const compare =
  /比较|差异|差别|区别|对比|优劣|优势|优缺|更好|哪个分支|哪条分支|各分支|所有分支|一样|相同|分歧|汇总/;
const control = /暂停|继续|恢复|停止|终止|重跑|重新运行|重新推理/;
const allBranches = /(?:全部|所有)(?!限制|文献|论文|专利|依据|证据)|全体|三个分支|三条分支|都/;
const evidence = /文献|论文|依据|专利|来源|引用|实验|证据|草稿|题录|DOI/i;

// Only complete imperatives can change a run. The mission interpreter also
// understands mentions of preferences in free text, including bare ordinals.
function direction(q: string) {
  const value = q.replace(/^(?:改为|换成|换为|改成|改用|调整为|切换到|设为|设置为)/, '');
  if (
    /^(?:选|选择|采用|用|指定|换|改|重新选|切换)/.test(q) &&
    /^(?:选|选择|采用|用|指定|换|改|重新选|切换到)?(?:原始)?第[+\-.\d零一二两三四五六七八九十百千]+(?:条|号|个)(?:候选|路线|方案|候选路线)?$/.test(
      value,
    )
  )
    return value.replace(/^原始第/, '第');
  if (
    /^(?:取消|撤销|解除|清除|移除|去掉)(?:(?:全部|所有|步数|前体|原料|外购|采购)?限制|步数上限|排除|禁用)$|^(?:不限步数|步数不限)$/.test(
      value,
    )
  )
    return value;
  if (
    /^(?:全程)?(?:排除|禁用|避开|禁止使用|不能外购|无法采购).+|.+(?:不能外购|无法采购|断供|缺货)$/.test(value)
  )
    return value;

  const policy =
    /^(?:按|优先|按优先)?(?:步数最少|步骤最少|最少步数|最短|步数优先|原料可得性?|可得性|原料易得|易购|综合评分|综合分|评分最高|最高分|得分最高|综合优先)(?:的?路线|的?路径|优先|策略)?$/;
  const limit =
    /^(?:(?:步数|步骤)?(?:最多|至多|最大步数|不超过|限制在?|限|上限|≤|<=)(?:为|到|是|设为|改为|:)?[负+\-.\d零一二两三四五六七八九十百千]+步|[\d一二两三四五六七八九十]+步(?:以内|之内|内|为限|封顶))$/;
  const parts = value.replace(/上限改为/, '上限为').split(/(?:[,、;]|并且|并|且|同时)+/);
  if (
    parts.length <= 2 &&
    parts.every((p) => policy.test(p) || limit.test(p)) &&
    parts.filter((p) => policy.test(p)).length <= 1 &&
    parts.filter((p) => limit.test(p)).length <= 1
  )
    return parts.join('，');
}

export function instruction(project: ParallelProject, selected: string, text: string): Intent | null {
  const { ids, phrase: q } = parse(text);
  if (probe.test(text) || probe.test(q) || /\b(?:SMILES|DOI)\b|https?:\/\//i.test(text)) return null;
  const id = ids[0] ?? selected;
  const branch = project.branches.find((b) => b.id === id);
  if (!branch || ids.some((i) => !project.branches.some((b) => b.id === i))) return problem(unknown);

  if (/三[个条]分支/.test(q) && project.branches.length !== 3 && control.test(q))
    return problem('当前分支数量已变化，请指定编号或明确使用“全部”。');
  const all = allBranches.test(q);
  const one = q.replace(allBranches, '').replace(/的?(?:研究分支|分支|任务|执行|研究)|一下|当前|都/g, '');
  if (/^(?:查看|回到|打开|返回)?(?:三维)?全景$/.test(q)) return { type: 'study', op: 'branches' };
  if (
    /^(?:查看|打开)?(?:和|与|及|、|,|\/|跟|路线|三维|全部|优势)*(?:对比|比较|叠合|重叠|对照)(?:和|与|及|、|,|\/|跟|的|路线|三维|全部|各|差异|优劣)*$/.test(
      one,
    )
  )
    return {
      type: 'study',
      op: 'compare',
      id: ids.length >= 3 ? undefined : ids[0],
      other: ids.length === 2 ? ids[1] : undefined,
    };
  const command = /^(暂停|继续|恢复|停止|终止|重新运行|重跑|重新推理)$/.exec(one)?.[1];
  const archive = /^(?:保留|保存|归档)(?:的|到工作台|到时间轴|结果|路线|和草稿)*$/.test(one);
  if (ids.length > 1 || (ids.length && all)) {
    if (
      control.test(q) ||
      archive ||
      /改|选第|优先|最多|至多|限制|切换|调整|排除|最短|归档|保留|保存/.test(q)
    )
      return problem(specify);
    return null;
  }
  if (command) {
    const target = all ? undefined : id;
    if (command.startsWith('重'))
      return all ? problem('重跑会更新该分支结果，请指定一个分支。') : { type: 'retry', id };
    if (command === '停止' || command === '终止') return { type: 'stop', id: target };
    return { type: 'study', op: command === '暂停' ? 'pause' : 'resume', id: target };
  }
  if (archive) return { type: 'study', op: 'archive', id: all ? undefined : id };
  if (all) return compare.test(q) || /进度|情况/.test(q) ? null : problem(specify);
  if (
    /^(?:查看|打开|切换到|聚焦|看|看下|看一下|展开|进入|定位)(?:的|所有|全部|研究|实验|方案|文献|依据|进度|分支|详情|草稿|结果|论文|专利|证据|调整|方向)*$/.test(
      q,
    ) ||
    q === '调整方向' ||
    (!q && ids.length === 1)
  )
    return {
      type: 'study',
      op: evidence.test(q) ? 'evidence' : /调整|方向/.test(q) ? 'tune' : 'inspect',
      id,
    };

  if (control.test(q) || /(?:或者|还是|或|然后)/.test(q)) return null;
  const requested = direction(q);
  if (!requested) return null;
  const { run } = branch;
  if (
    !run.result &&
    /第|排除|禁用|避开|禁止使用|不能外购|无法采购|缺货|断供/.test(requested) &&
    !/取消|撤销|解除|清除|移除|去掉/.test(requested)
  )
    return problem('请等该分支返回候选，再指定编号或前体。');
  const change = steerGoal(requested, run.goal, run.result);
  if (!change) return null;
  if ('error' in change) return problem(change.error);
  const { goal, number, reason } = change;
  // Do not turn a partially understood list such as “排除 X 和 Y” into
  // silently excluding only the one precursor that appeared in the batch.
  if (goal.constraint && /排除|禁用|避开|禁止使用|不能外购|无法采购|断供|缺货/.test(requested)) {
    const subject = requested
      .replace(/^(?:全程)?(?:排除|禁用|避开|禁止使用|不能外购|无法采购)/, '')
      .replace(/(?:不能外购|无法采购|断供|缺货)$/, '')
      .replace(/^(?:前体|原料)/, '')
      .replace(/[「」“”]/g, '');
    if (subject !== goal.constraint.name.normalize('NFKC').replace(/\s+/g, ''))
      return problem('请准确指定本分支的一种前体，每次只能设置一个前体限制。');
  }
  if (
    goal.target.smiles !== run.goal.target.smiles ||
    researchSource(goal) !== researchSource(run.goal) ||
    goal.scope !== 'full' ||
    goal.element !== run.goal.element
  )
    return problem('各分支共享同一目标、来源与流程。请用「新目标」另开一轮。');
  return {
    type: 'revise',
    id,
    reason,
    patch: {
      preference: goal.preference,
      ...(branch.strategy && goal.preference === run.goal.preference && !/评分|最高分/.test(q)
        ? { strategy: branch.strategy }
        : {}),
      limit: goal.limit ?? null,
      constraint: goal.constraint ?? null,
      preferred: number ?? null,
    },
  };
}

export function reply(project: ParallelProject, selected: string, text: string): Answer | null {
  const { ids, phrase } = parse(text);
  const id = ids[0] ?? selected;
  const b = project.branches.find((v) => v.id === id);
  if (!b || ids.some((key) => !project.branches.some((v) => v.id === key)))
    return { title: '核对分支', text: unknown };
  const list = ids.length ? ids.map((key) => project.branches.find((v) => v.id === key)!) : project.branches;
  const { run } = b;
  if (
    /进度|做到哪|到哪一步|现在在做|运行情况|当前阶段|什么阶段|状态|现状/.test(text) &&
    !evidence.test(phrase)
  ) {
    return {
      title: list.length === 1 ? id + ' · 研究进度' : '研究分支进度',
      text: list
        .map(
          (v) =>
            v.id +
            ' · ' +
            v.name +
            ' · ' +
            (v.queued ? branchStatus(v) + ' · ' : '') +
            progress(v.run) +
            (v.run.error ? ' · ' + v.run.error : ''),
        )
        .join('\n'),
    };
  }
  if (control.test(text) || /怎么调整|如何干预|能做什么|怎么用|怎么改/.test(text)) {
    const subject = allBranches.test(phrase) ? '全部分支' : '分支 ' + (ids.length ? ids.join('、') : id);
    const note = /暂停/.test(phrase)
      ? '暂停只影响运行中的分支，会中断当前阶段并保留已完成的步骤。继续后从中断阶段重新执行。'
      : /重跑|重新运行|重新推理/.test(phrase)
        ? '重跑会从头推理，生成新的分支版本，旧候选编号不会沿用。'
        : /停止|终止/.test(phrase)
          ? '停止会中断当前任务。要重新开始该分支，请使用“重跑”。'
          : '可以说“暂停 B”“继续 B”“C 最多两步”“A 改用第 2 条候选”。调整策略或步数会重新推理，指定候选会重新核对依据与草稿。';
    return {
      title: subject + ' · 操作说明',
      text: note + '本次未更改任务。',
      actions: [action('查看 ' + id, 'inspect', id)],
    };
  }
  const candidates = /第.+条|候选/.test(phrase);
  if (ids.length > 1 || (!candidates && (compare.test(text) || (!ids.length && /推荐|总结/.test(text))))) {
    const targets = ids.length > 1 ? list : project.branches;
    const pair = targets.length === 2;
    return {
      title: project.goal.target.name + ' · 分支比较',
      text: compareText({ ...project, branches: targets }),
      actions: [
        action(
          pair ? '叠合两条路线' : '查看优势对照',
          'compare',
          pair ? ids[0] : undefined,
          pair ? ids[1] : undefined,
        ),
        action('查看三维全景', 'branches'),
      ],
    };
  }
  const proof = evidence.test(phrase);
  const c = coverage(run);
  const detail = answerEvidence({ ...run, progress: progress(run) }, phrase);
  const info =
    detail ??
    (proof
      ? run.bundle
        ? '有出处的步骤 ' +
          c.covered +
          '/' +
          c.total +
          '，共 ' +
          c.papers +
          ' 篇论文、' +
          c.patents +
          ' 件专利。题录及相似反应需要逐步复核。'
        : run.goal.routeSource === 'demo'
          ? '内置演示使用参考模板，没有文献检索。'
          : '该分支暂时没有文献结果。'
      : /为什么|选中|理由|思路|策略|方向|优先/.test(text)
        ? (run.ranking?.explanation ?? '按' + b.name + '优先筛选。' + progress(run))
        : undefined);
  if (!info) return null;
  return {
    title: id + ' · ' + b.name + ' · R' + run.revision,
    text: info,
    actions: [
      action(proof ? '查看实验依据' : '查看分支进度', proof ? 'evidence' : 'inspect', id),
      action('调整方向', 'tune', id),
    ],
  };
}
