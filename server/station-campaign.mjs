import { programRunner } from './station-program.mjs';
// A campaign has a single budget across the whole tree. Each immutable
// proposal is stored separately; a browser never supplies a plan or receipt.
import { monitorConfigured } from './accs.mjs';
import { createHash, randomUUID } from 'node:crypto';

const choices = {
  Evidence: '优先核查证据覆盖和出处',
  Steps: '优先比较更少步骤的路线',
  Materials: '优先核对起始结构可得性',
  Alternate: '探索反应结构不同的候选',
};
const range = (n, a, b) => Number.isSafeInteger(n) && n >= a && n <= b;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const hash = (data) => createHash('sha256').update(JSON.stringify(data)).digest('hex');
const active = (p) => ['planning', 'exploring', 'tracking', 'reviewing'].includes(p.state);
const final = (p) => p.state === 'stopped' || p.state === 'achieved';
const wave = (p) => p.branches.filter((b) => b.round === p.round);
const sent = (b) => ['sending', 'uncertain', 'verifying'].includes(b.stage);
const held = (b) => ['reserved', 'sending', 'uncertain'].includes(b.stage);
const free = (p) => Math.floor((p.budgetCents - p.committedCents - p.reservedCents) / p.roundCents);
const meets = (p, b) =>
  b.actual !== undefined && (p.goal.operator === 'gte' ? b.actual >= p.goal.value : b.actual <= p.goal.value);
const distance = (p, b) => (p.goal.value - b.actual) * (p.goal.operator === 'gte' ? 1 : -1);
const branch = (p, id) => p.branches.find((b) => b.id === id);
const request = (p, b) => p.requests[b.id];
const manualWait = '项目状态已更新，请核对最新进展。';
const fee = (v) => '¥' + (v / 100).toFixed(2);
function summary(p) {
  const { state, round, team, branches, at, title, committedCents, reservedCents } = p;
  return {
    state,
    round,
    team,
    branches,
    at,
    title,
    committedCents,
    reservedCents,
    maxRounds: p.maxRounds,
    budgetCents: p.budgetCents,
  };
}
function project(p) {
  const {
    id,
    target,
    goal,
    metric,
    unit,
    maxRounds,
    width,
    budgetCents,
    roundCents,
    rev,
    frames,
    priority,
    issue,
    source,
  } = p;
  return {
    ...summary(p),
    programId: p.programId,
    id,
    target: { name: target.name, smiles: target.smiles },
    goal,
    metric,
    unit,
    maxRounds,
    width,
    budgetCents,
    roundCents,
    rev,
    frames,
    priority,
    issue,
    source,
  };
}
function account(p) {
  p.committedCents = p.reservedCents = 0;
  for (const b of p.branches) {
    const d = request(p, b);
    b.allocationCents = d && !d.released ? p.roundCents : 0;
    if (d?.receipt) p.committedCents += b.allocationCents;
    else p.reservedCents += b.allocationCents;
  }
  if (p.committedCents + p.reservedCents > p.budgetCents) throw Error('项目额度冲突');
}
function rank(p) {
  return wave(p)
    .filter((b) => b.stage === 'measured')
    .sort(
      (a, b) =>
        Number(b.id === p.priority) - Number(a.id === p.priority) ||
        distance(p, a) - distance(p, b) ||
        b.exact / b.steps - a.exact / a.steps ||
        b.score - a.score,
    );
}
function roster(p, members) {
  const skills = [
    [p.round === 1 ? 'planning' : 'review', p.round === 1 ? '研究规划' : '独立复核'],
    p.metric === 'cost'
      ? ['materials', '原料评审']
      : p.metric === 'duration'
        ? ['reasoning', '路线评审']
        : ['process', '结果评审'],
    ['literature', '证据核查'],
  ];
  const chosen = [];
  for (const [skill, role] of skills.slice(0, Math.min(3, members.length))) {
    const score = (m) => Number(m.skills.includes(skill)) * 4 + Number(!p.team.some((t) => t.id === m.id));
    const pick = members
      .filter((m) => !chosen.some((t) => t.id === m.id))
      .sort((a, b) => score(b) - score(a))[0];
    chosen.push({ id: pick.id, model: pick.model, role });
  }
  return chosen;
}
function reviewQuery(p, m, metric) {
  const previous = p.branches.filter((b) => b.round === p.round - 1 && b.actual !== undefined);
  const results = previous
    .map(
      (b, i) =>
        '候选 ' +
        (i + 1) +
        ' · ' +
        choices[b.direction] +
        ' · ' +
        b.steps +
        ' 步，精确匹配 ' +
        b.exact +
        '/' +
        b.steps +
        '，实测 ' +
        b.actual +
        ' ' +
        p.unit +
        (b.stage === 'retired' ? '，停止追加' : '，保留研究'),
    )
    .join('。');
  return {
    phase: p.round === 1 ? 'opening' : 'retrospect',
    question:
      p.round === 1
        ? '独立选择首轮研究方向。不得虚构已有实验或实测。'
        : '根据上一代结果选择下一轮核查方向，独立说明依据。',
    summary: [
      '职责 ' +
        m.role +
        '。指标 ' +
        metric +
        '，目标 ' +
        (p.goal.operator === 'gte' ? '≥' : '≤') +
        p.goal.value +
        ' ' +
        p.unit,
      '第 ' + p.round + ' 代，可新增 ' + free(p) + ' 份草稿。',
      ...(p.screening
        ? [
            '方向预筛有 ' +
              p.screening.references +
              ' 篇同主题题录。预筛优先项为' +
              choices[p.screening.strategy] +
              '，筛选得分 ' +
              p.screening.score +
              '，不代表成功率。',
          ]
        : []),
      results || '尚无实测，优先比较互补候选。',
      '只评审研究方向，不提供操作条件。',
    ].join('\n'),
    choices: Object.entries(choices).map(([id, label]) => ({ id, label })),
  };
}

export function campaignRunner({
  env,
  api,
  models,
  members,
  store,
  engine,
  bound,
  roundCents,
  read,
  notify,
  changed,
  requireThat,
  capacity,
  inUse,
  signal,
}) {
  const enabled = !!(
    env.SYNAPSE_STATION_CAMPAIGN_ENABLED === '1' &&
    api.configured &&
    roundCents &&
    members.length &&
    monitorConfigured(env)
  );
  const source = bound?.intranet ? 'intranet' : 'local';
  const monitorKeys = ['RESULT_PATH', 'RESULT_FIELDS', 'FORECAST_FIELDS', 'UTC_OFFSET', 'COMPLETED_STATUSES'];
  const policy = hash([
    api.identity,
    source,
    env.SYNAPSE_ROUTE_API_URL || '',
    monitorKeys.map((k) => env['SYNAPSE_ACCS_' + k]),
    roundCents,
    members.map((m) => [m.profileId, m.id, m.skills]),
  ]);
  const durable = new Map();
  const all = new Map(),
    running = new Map(),
    due = new Map();
  const list = () => [...all.values()].reverse().map(project);
  const occupies = (p) =>
    p.branches.filter(
      (b) => sent(b) || (!final(p) && ['candidate', 'reserved', 'tracking'].includes(b.stage)),
    ).length;
  const slots = () => [...all.values()].reduce((n, p) => n + occupies(p), 0);
  const owns = (id) => [...all.values()].some((p) => p.branches.some((b) => b.experimentId === id));
  const configured = (p) => enabled && policy === p.policy;
  function persist(p, title, alarm, records = [], resolve = false) {
    signal.throwIfAborted();
    account(p);
    if (title) {
      p.rev++;
      p.at = Date.now();
      p.title = title;
      p.frames.push({ ...structuredClone(summary(p)), id: randomUUID() });
    }
    try {
      store.saveCampaign(p, records, p.programId ? undefined : alarm, notify, resolve);
    } catch (e) {
      // Never continue from uncommitted branch IDs, votes or reservations.
      const last = durable.get(p.id);
      if (last) {
        const restored = structuredClone(last);
        for (const b of restored.branches) if (b.stage === 'sending') b.stage = 'uncertain';
        all.set(p.id, restored);
        due.set(p.id, Date.now() + 10000);
      }
      throw e;
    }
    durable.set(p.id, structuredClone(p));
    all.set(p.id, p);
    if (title) changed();
  }
  function block(p, issue, message) {
    if (final(p)) {
      persist(p, message);
      return;
    }
    if (p.state === 'attention' && p.issue === issue && p.title === message) return;
    p.resume = active(p) ? p.state : p.resume;
    p.issue = issue;
    p.state = 'attention';
    persist(p, message, issue === 'conflict' ? 'decision' : 'scope');
  }
  function release(p, b, message) {
    const d = request(p, b);
    if (d && !d.requestedAt) d.released = true;
    b.stage = 'retired';
    b.reason = message;
  }
  function cancelUnsent(p, message) {
    for (const b of p.branches) if (['candidate', 'reserved'].includes(b.stage)) release(p, b, message);
  }
  for (const p of store.campaigns()) {
    all.set(p.id, p);
    durable.set(p.id, structuredClone(p));
    for (const b of p.branches)
      if (b.stage === 'sending') {
        b.stage = 'uncertain';
        b.reason = '提交中断，按原请求号对账。';
        persist(p, b.id + ' · ' + b.reason);
      }
    if (active(p) && !configured(p)) block(p, 'service', '授权时的模型、单价或创建通道已变，已冻结派发。');
  }
  function launch({ input, id, confirmed, price }, owner) {
    requireThat(
      enabled && price === roundCents && confirmed === true && typeof id === 'string' && uuid.test(id),
      '首轮草稿通道未启用、额度变化或尚未授权。',
    );
    requireThat(
      input && typeof input === 'object' && !Array.isArray(input) && !inUse(id) && !programs.owns(id),
      '项目输入无效。',
    );
    const saved = all.get(id);
    if (saved) {
      requireThat(saved.requestHash === hash(input), manualWait);
      return { id };
    }
    const { metric, goal, budgetCents, maxRounds, width } = input || {};
    requireThat(
      Object.keys(input).every((k) =>
        ['target', 'metric', 'goal', 'budgetCents', 'maxRounds', 'width'].includes(k),
      ) &&
        Object.keys(goal ?? {}).every((k) => ['value', 'operator'].includes(k)) &&
        Object.keys(input.target ?? {}).every((k) => ['smiles', 'name'].includes(k)),
      '包含不可识别的研究约束。',
    );
    requireThat(
      typeof metric === 'string' && Object.hasOwn(engine.outcomeMetrics, metric),
      '无效的实测指标。',
    );
    const { unit } = engine.outcomeMetrics[metric];
    requireThat(
      ['gte', 'lte'].includes(goal?.operator) &&
        Number.isFinite(goal.value) &&
        goal.value >= 0 &&
        goal.value <= (unit === '%' ? 100 : Number.MAX_SAFE_INTEGER),
      '目标值超出范围。',
    );
    requireThat(
      range(budgetCents, roundCents, 10000000000) && range(maxRounds, 1, 8) && range(width, 1, 3),
      '请核对预算、代数和并行上限。',
    );
    const smiles = input?.target?.smiles;
    requireThat(
      typeof smiles === 'string' && smiles.length > 0 && smiles.length <= 4096,
      '请提供一个有效的目标结构。',
    );
    let target;
    try {
      target = engine.campaignTarget(smiles);
    } catch {}
    requireThat(target?.smiles, '无法识别目标结构。');
    requireThat(
      ![...all.values()].some(
        (p) =>
          !final(p) &&
          engine.moleculeIdentity(p.target.smiles) === engine.moleculeIdentity(target.smiles) &&
          p.metric === metric &&
          p.goal.value === goal.value &&
          p.goal.operator === goal.operator,
      ),
      '同一目标已在运行，请进入现有项目调整。',
    );
    requireThat(
      capacity() > 0 && [...all.values()].filter((p) => !final(p)).length < 12,
      '值守容量不足，请先结束其他项目。',
    );
    const p = {
      id,
      requestHash: hash(input),
      policy,
      endpoint: api.identity,
      source,
      target,
      metric,
      unit,
      goal: { operator: goal.operator, value: goal.value },
      budgetCents,
      maxRounds,
      width,
      roundCents,
      rev: 0,
      round: 1,
      team: [],
      branches: [],
      frames: [],
      requests: {},
      watches: {},
      state: 'planning',
      parents: [],
      strategy: [],
    };
    if (owner) {
      p.programId = owner.id;
      p.target.name = owner.name;
      return p;
    }
    persist(p, '研究已授权 · 共享额度 ' + fee(budgetCents) + '，正在匹配模型');
    return { id };
  }
  const available = (p) => Math.max(0, Math.min(free(p), p.width, capacity()));
  function buildBody(p, b) {
    const { plan, seed } = store.campaignPlan(p.id, b.id);
    const content = engine.submission(plan, seed);
    requireThat(
      content.target.smiles === p.target.smiles && content.steps.length === b.steps,
      '候选结构或路线不匹配。',
    );
    if (p.programId) {
      content.target = { ...content.target, name: p.target.name };
      content.name = p.target.name + ' · 第 ' + b.round + ' 代 · ' + b.id + ' · ' + p.id.slice(0, 8);
    }
    let origin = { campaign_id: p.id, branch_id: b.id };
    if (b.parent) {
      const parent = branch(p, b.parent),
        w = p.watches[b.parent];
      requireThat(
        parent?.stage === 'advanced' && w?.reading && w.batch && w.reading.value === parent.actual,
        '来源实验未完成核对。',
      );
      origin = {
        experiment_id: w.latest.experimentId,
        code: w.latest.code,
        current_version: w.latest.version,
        batch_id: w.batch,
        record_id: w.reading.recordId,
        update_id: w.reading.updateId,
      };
    }
    return { ...content, origin, round: b.round };
  }
  function queueNext(p) {
    const winners = rank(p);
    if (!winners.length) {
      p.state = 'stopped';
      persist(p, '本代分支均已停止，研究已结束。');
      return;
    }
    if (p.programId && !free(p)) {
      p.state = 'paused';
      p.waiting = true;
      p.resume = 'tracking';
      persist(p, '实测已回传，等待方向内资源分配。');
      return;
    }
    if (p.round >= p.maxRounds) return block(p, 'limit', '本代未达标，已到授权代数上限。');
    if (!free(p)) return block(p, 'budget', '剩余额度不足以预留下份草稿，等待调整。');
    if (!capacity()) return block(p, 'capacity', '等待释放值守容量。');
    const top = winners[0],
      previous = branch(p, top.parent);
    const lostGround = previous && distance(p, top) >= distance(p, previous);
    // Concentrate when observations regress. Otherwise keep at most the
    // leading half, assign the first and any spare slot to the strongest.
    const width = lostGround ? 1 : available(p);
    const keep = winners.slice(0, Math.min(width, Math.ceil(winners.length / 2)));
    for (const b of winners) {
      b.stage = keep.includes(b) ? 'advanced' : 'retired';
      b.reason = keep.includes(b)
        ? (b.id === p.priority
            ? '研究者指定优先'
            : '实测距目标 ' +
              Number(distance(p, b).toPrecision(6)) +
              (p.unit === '%' ? ' 个百分点' : p.unit)) + '，保留并衍生。'
        : (p.priority ? '研究者优先选择 ' + p.priority : '同代 ' + top.id + ' 更接近目标或排序优先') +
          '，停止追加额度。';
    }
    p.parents = Array.from({ length: width }, (_, i) => keep[i % keep.length].id);
    p.priority = undefined;
    p.round++;
    p.state = 'reviewing';
    p.strategy = [];
    p.ruling = undefined;
    persist(
      p,
      '保留 ' +
        keep.map((b) => b.id).join('、') +
        ' · ' +
        (lostGround ? '实测未改善，收窄探索。' : '') +
        '第 ' +
        p.round +
        ' 代可分配 ' +
        fee(width * p.roundCents),
    );
  }
  // All newly seen results pass the same binding and revision checks,
  // including observations first found while funding a different project.
  function observe(p, b, old, snap) {
    if (['unconfigured', 'invalid-config'].includes(snap.resultState)) {
      block(p, 'service', '实测映射不可用，已暂停后续提交。');
      return false;
    }
    if (snap.resultState === 'unavailable') throw Error('monitor');
    let next;
    try {
      next = engine.acceptMonitor(old, snap);
    } catch {
      block(p, 'source', b.id + ' · 记录身份、版本或批次冲突，禁止继续提交。');
      return false;
    }
    p.watches[b.id] = next;
    if (
      !next.reading &&
      old.latest.status === next.latest.status &&
      (next.batch !== old.batch ||
        next.locked !== old.locked ||
        next.latest.updatedAt !== old.latest.updatedAt)
    )
      persist(p);
    if (next.reading !== old.reading && old.reading) {
      b.actual = next.reading?.value;
      b.reason = '实测已更正，原分配依据失效。';
      cancelUnsent(p, '来源更正，未发出的额度已释放。');
      block(p, 'source', b.id + ' · ' + b.reason);
      return false;
    }
    if (b.stage !== 'tracking') return true;
    if (b.status !== snap.status) {
      b.status = snap.status;
      persist(p, b.id + ' · ' + b.status);
    }
    if (
      ['FAILED', 'ERROR', 'ABORTED', 'CANCELLED', 'CANCELED', 'STOPPED', 'REJECTED', 'DELETED'].includes(
        snap.status,
      )
    ) {
      b.stage = 'blocked';
      b.reason = '实验未能完成。';
      block(p, 'source', b.id + ' · ' + b.reason);
      return false;
    }
    if (next.reading) {
      b.actual = next.reading.value;
      const hit = meets(p, b);
      b.stage = hit ? 'winner' : 'measured';
      b.reason = hit
        ? '达到目标'
        : '距目标 ' + Number(distance(p, b).toFixed(4)) + (p.unit === '%' ? ' 个百分点' : p.unit);
      if (hit) {
        p.state = 'achieved';
        cancelUnsent(p, '同代已达标，释放尚未提交的额度。');
      }
      persist(p, b.id + ' 实测 ' + b.actual + p.unit + ' · ' + b.reason + (hit ? '，已停止新增实验。' : ''));
      if (hit) return false;
    }
    return true;
  }
  async function cycle(p, ctrl) {
    const token = ctrl.signal;
    const check = () => {
      token.throwIfAborted();
      signal.throwIfAborted();
      if (all.get(p.id) !== p) throw Error('changed');
    };
    function wait(ms) {
      due.set(p.id, Date.now() + ms);
    }
    async function scan(list) {
      // Re-read every prior observation before allocating or sending on
      // its basis. Never infer a result from status, a model, or a draft.
      for (const b of list) {
        const old = p.watches[b.id];
        if (!old) continue;
        const snap = await read(b.experimentId, token);
        check();
        if (!observe(p, b, old, snap)) return false;
      }
      return true;
    }
    function accept(b, receipt, owner = p) {
      const d = request(owner, b);
      if (inUse(receipt.experimentId) || owns(receipt.experimentId)) {
        d.receipt = receipt;
        b.stage = 'blocked';
        b.reason = '回执编号已关联其他实验。';
        block(owner, 'source', b.id + ' · ' + b.reason);
        return;
      }
      d.receipt = receipt;
      b.experimentId = receipt.experimentId;
      b.code = receipt.code;
      b.stage = 'verifying';
      b.reason = '正在核对回执和企业详情。';
      persist(owner, b.id + ' · 收到 ACCS #' + b.experimentId + '，预留转为已用。');
    }
    async function issue(b) {
      const d = request(p, b);
      if (b.stage === 'verifying') {
        if (!configured(p)) {
          wait(60000);
          return;
        }
        const snap = await read(b.experimentId, token);
        check();
        if (
          snap.code !== d.receipt.code ||
          snap.version !== d.receipt.version ||
          snap.resultState === 'mismatch' ||
          inUse(b.experimentId)
        ) {
          b.stage = 'blocked';
          b.reason = '企业详情与创建回执不匹配。';
          block(p, 'source', b.id + ' · ' + b.reason);
          return;
        }
        const w = engine.bindWatch(
          engine.validateWatch({
            snapshot: snap,
            metric: p.metric,
            targetId: d.planId,
            interval: 10,
            goal: p.goal,
            auto: false,
          }),
        );
        p.watches[b.id] = w;
        b.stage = 'tracking';
        b.status = snap.status;
        b.reason = '已验证回执，等待企业实测。';
        if (p.issue === 'receipt' && p.missingLookup) {
          p.issue = 'service';
          p.missingLookup = false;
          b.reason = '回执已核对，可以恢复。';
        }
        persist(p, b.id + ' · 已自动关联 #' + b.experimentId);
        return;
      }
      if (b.stage === 'reserved') {
        if (!active(p)) return;
        if (p.programId && !(await programs.verify(p, token))) return;
        check();
        if (
          !(await scan(
            p.branches.filter((x) => (p.watches[x.id] && x.stage !== 'retired') || x.actual !== undefined),
          ))
        )
          return;
        check();
        if (
          !active(p) ||
          !configured(p) ||
          (p.programId && !programs.allowed(p)) ||
          d.released ||
          d.requestedAt ||
          p.committedCents + p.reservedCents > p.budgetCents
        )
          return;
        const body = buildBody(p, b);
        if (d.digest !== hash(body)) {
          block(p, 'source', '来源记录或方案已变化，未发出请求。');
          return;
        }
        b.stage = 'sending';
        b.requestKey = d.key;
        d.requestedAt = Date.now();
        b.reason = '已登记唯一请求号，正在发送。';
        persist(p, b.id + ' · 正在创建 ACCS 待审草稿');
        let receipt;
        try {
          receipt = await api.create({ key: d.key, body }, signal);
        } catch (e) {
          if (signal.aborted) return;
          const live = all.get(p.id),
            item = branch(live, b.id);
          if (request(live, item)?.key !== d.key) return;
          if (e?.rejected === true) {
            request(live, item).released = true;
            item.stage = 'blocked';
            item.reason = '创建请求明确被拒绝，预留已释放。';
            if (final(live)) persist(live, item.reason);
            else block(live, 'receipt', item.reason);
            return;
          }
          item.stage = 'uncertain';
          item.reason = '提交结果未知，保留额度，仅查原回执。';
          persist(live, b.id + ' · ' + item.reason);
          wait(5000);
          return;
        }
        if (signal.aborted) return;
        const live = all.get(p.id);
        if (request(live, branch(live, b.id))?.key === d.key) await recordReceipt(live, b.id, receipt);
        return;
      }
      if (b.stage === 'uncertain') {
        if (!api.canLookup) {
          if (!final(p) && p.state !== 'paused') {
            p.missingLookup = true;
            block(p, 'receipt', '未启用回执查询，请根据原请求号核对。');
          }
          wait(60000);
          return;
        }
        let receipt;
        try {
          receipt = await api.lookup(d.key, token);
        } catch (e) {
          check();
          if (e?.rejected === true) {
            d.released = true;
            b.stage = 'blocked';
            b.reason = '原请求明确被拒绝，释放预留。';
            if (final(p)) persist(p, b.reason);
            else block(p, 'receipt', b.reason);
            return;
          }
          throw e;
        }
        check();
        await accept(b, receipt);
      }
    }
    function recordReceipt(live, id, receipt) {
      // A pause, a stop or a budget edit can overtake the network response.
      // Retain the charge and apply the same identity checks in every case.
      accept(branch(live, id), receipt, live);
    }
    const pending = p.branches.find(sent);
    if (pending) {
      await issue(pending);
      return;
    }
    if (!active(p)) return;
    if (p.state === 'planning' || p.state === 'reviewing') {
      if (p.round > 1 && !(await scan(p.branches.filter((b) => b.actual !== undefined)))) return;
      check();
      p.team = roster(p, members);
      persist(p, '第 ' + p.round + ' 代 · ' + p.team.map((m) => m.role + ' ' + m.id).join(' / '));
      const answers = await Promise.all(
        p.team.map(async (m) => {
          const r = await models.review(
            m.id,
            reviewQuery(p, m, engine.outcomeMetrics[p.metric].label),
            token,
          );
          check();
          if (!Object.hasOwn(choices, r.choice) || r.withheld) throw Error('opinion');
          return { ...m, choice: r.choice, opinion: r.text };
        }),
      );
      check();
      p.team = answers;
      const votes = [...new Set(answers.map((a) => a.choice))];
      if (votes.length > 1 && p.round > 1) {
        block(p, 'conflict', '复盘方向存在分歧，请裁决下一代研究方向。');
        return;
      }
      const extra = p.metric === 'cost' ? 'Materials' : p.metric === 'duration' ? 'Steps' : 'Evidence';
      const carry = p.parents.map((id) => branch(p, id).direction);
      p.strategy = [
        ...new Set([
          ...(p.round === 1 && p.screening ? [p.screening.strategy] : []),
          ...votes,
          ...carry,
          extra,
          'Steps',
          'Materials',
        ]),
      ];
      p.state = 'exploring';
      persist(p, '成员已独立决策，开始并行探索与结构去重。');
      return;
    }
    if (p.state === 'exploring') {
      const limit = Math.min(available(p), p.round === 1 ? p.width : p.parents.length);
      if (!limit) {
        block(p, 'capacity', '可用额度或值守容量不足。');
        return;
      }
      const exclude = p.branches.map((x) => x.path);
      const parents = p.parents.slice(0, limit).map((id) => store.campaignPlan(p.id, id).plan);
      const results = await engine.exploreCampaign(
        {
          parents,
          target: p.target,
          source: p.source,
          directions: p.strategy,
          round: p.round,
          limit,
          exclude,
        },
        token,
        (text) => {
          check();
          if (p.title !== text) persist(p, text);
        },
        bound,
      );
      check();
      if (!results.length) {
        block(p, 'routes', '没有新的、结构不同且可核对的候选。请调整方向或结束项目。');
        return;
      }
      if (capacity() < results.length) {
        block(p, 'capacity', '并行名额已变化，等待释放。');
        return;
      }
      const additions = [],
        seen = new Set(exclude);
      for (const r of results.slice(0, limit)) {
        if (!r.path || seen.has(r.path) || !p.strategy.includes(r.direction)) continue;
        const i = additions.length,
          id = 'ABC'[i] + p.round;
        const member = p.team.find((m) => m.choice === r.direction) ?? p.team[i % p.team.length];
        const b = {
          id,
          shared: r.shared,
          parent: p.parents[i],
          round: p.round,
          stage: 'candidate',
          member: member.id,
          direction: r.direction,
          path: r.path,
          title: r.title,
          steps: r.steps,
          score: r.score,
          exact: r.exact,
          reason: '结构去重与证据核对通过。',
          allocationCents: 0,
        };
        additions.push([id, { plan: r.plan, seed: r.seed }]);
        seen.add(r.path);
        p.branches.push(b);
      }
      if (!additions.length) {
        block(p, 'routes', '本轮候选均与既有结构重复，请调整方向。');
        return;
      }
      p.state = 'tracking';
      persist(p, '筛得 ' + additions.length + ' 条不同路线，准备分配共享额度。', undefined, additions);
      return;
    }
    const present = wave(p);
    const candidates = present.filter((b) => b.stage === 'candidate');
    if (candidates.length) {
      if (candidates.length > free(p)) {
        block(p, 'budget', '剩余额度不足，请调整预算。');
        return;
      }
      const checked = candidates.map((b) => {
        const body = buildBody(p, b),
          key = randomUUID();
        api.validate({ key, body });
        return { b, key, body };
      });
      for (const { b, key, body } of checked) {
        p.requests[b.id] = { key, planId: body.plan_id, digest: hash(body) };
        b.stage = 'reserved';
        b.reason = '预留 ' + fee(p.roundCents) + ' 等待提交。';
      }
      persist(
        p,
        '第 ' +
          p.round +
          ' 代预留 ' +
          fee(p.roundCents * candidates.length) +
          ' · ' +
          candidates.map((x) => x.id).join(' / '),
      );
      return;
    }
    const allocating = present.find((b) => b.stage === 'reserved');
    if (allocating) {
      await issue(allocating);
      return;
    }
    if (!(await scan(p.branches.filter((b) => b.stage === 'tracking' || b.actual !== undefined)))) return;
    check();
    if (present.some((b) => b.stage === 'tracking')) {
      wait(10000);
      return;
    }
    queueNext(p);
  }
  const programs = programRunner({
    env,
    enabled,
    policy,
    roundCents,
    members,
    models,
    source,
    engine,
    bound,
    signal,
    requireThat,
    store,
    notify,
    changed,
    all,
    running,
    read,
    capacity,
    inUse,
    observe,
    build: (input, g, name) =>
      launch({ input, confirmed: true, id: randomUUID(), price: roundCents }, { id: g.id, name }),
    stage: (p, title, stop = false) => {
      if (stop) {
        cancelUnsent(p, '所属研究方向已停止追加。');
        if (p.state !== 'achieved') p.state = 'stopped';
      }
      account(p);
      p.rev++;
      p.at = Date.now();
      p.title = title;
      p.frames.push({ ...structuredClone(summary(p)), id: randomUUID() });
    },
    install: (p) => {
      running.get(p.id)?.abort();
      due.delete(p.id);
      all.set(p.id, p);
      durable.set(p.id, structuredClone(p));
    },
  });
  let lastScheduled;
  function tick() {
    if (signal.aborted) return;
    programs.tick();
    // Rotate the first slot as well as limiting concurrency. If a polling
    // cycle takes longer than the interval, the same two projects must not
    // keep the other projects waiting indefinitely.
    const queue = [...all.values()];
    const first = queue.findIndex((p) => p.id === lastScheduled) + 1;
    for (let i = 0; i < queue.length; i++) {
      if (running.size >= 2) break;
      const p = queue[(first + i) % queue.length];
      const needsReceipt = p.branches.some((b) => b.stage === 'uncertain' || b.stage === 'verifying');
      const reconcileOnly = needsReceipt && api.configured && p.endpoint === api.identity;
      if (
        running.has(p.id) ||
        (p.programId && !needsReceipt && !programs.allowed(p)) ||
        (!active(p) && !needsReceipt) ||
        (!configured(p) && !reconcileOnly) ||
        Date.now() < (due.get(p.id) ?? 0)
      )
        continue;
      const ctrl = new AbortController();
      lastScheduled = p.id;
      running.set(p.id, ctrl);
      cycle(p, ctrl)
        .then(() => {
          p.failures = 0;
        })
        .catch((e) => {
          if (signal.aborted || ctrl.signal.aborted || all.get(p.id) !== p) return;
          const n = (p.failures || 0) + 1;
          p.failures = n;
          due.set(p.id, Date.now() + Math.min(300000, 3000 * 2 ** Math.min(7, n - 1)));
          if (n >= 3 && !final(p) && p.state !== 'attention')
            block(
              p,
              p.state === 'exploring'
                ? 'routes'
                : p.state === 'planning' || p.state === 'reviewing'
                  ? 'models'
                  : 'service',
              '连续三次未取得可靠结果，已暂停新增实验。',
            );
        })
        .catch(() => {
          due.set(p.id, Date.now() + 30000);
          console.error('项目检查点写入失败，请检查站点存储。');
        })
        .finally(() => running.delete(p.id));
    }
  }
  function action(id, body) {
    const before = all.get(id);
    requireThat(before && (before.rev === body.rev || ['pause', 'stop'].includes(body.action)), manualWait);
    const p = structuredClone(before),
      b = branch(p, body.branchId);
    const { action } = body;
    if (action === 'plan') {
      requireThat(b, '没有对应候选。');
      const { plan, seed } = store.campaignPlan(id, b.id);
      return { seed, data: plan };
    }
    requireThat(!p.programId, '该项目由研究方向统一管理，请返回知识树介入。');
    requireThat(!final(p) && body.confirmed === true, '项目已结束或操作尚未确认。');
    let message;
    if (action === 'stop') {
      cancelUnsent(p, '项目已终止，释放未发出的额度。');
      p.state = 'stopped';
      message = '已终止项目。已发出的请求保留回执。';
    } else if (action === 'pause') {
      requireThat(active(p), manualWait);
      p.resume = p.state;
      p.state = 'paused';
      message = '已暂停自主研究，保留实验与预算记录。';
    } else {
      requireThat(configured(p), '原授权配置已变。请联系管理员核对后再继续。');
      if (action === 'budget') {
        requireThat(
          range(
            body.budgetCents,
            p.committedCents +
              p.reservedCents +
              p.roundCents * wave(p).filter((x) => x.stage === 'candidate').length,
            10000000000,
          ) && body.budgetCents >= roundCents,
          '预算不能低于已用、已预留或本轮所需额度。',
        );
        requireThat(range(body.maxRounds, p.round, 8), '代数不得低于当前代或超过 8 代。');
        p.budgetCents = body.budgetCents;
        p.maxRounds = body.maxRounds;
        message = '研究者调整预算至 ' + fee(p.budgetCents) + ' · 最多 ' + p.maxRounds + ' 代';
      } else if (action === 'resume') {
        requireThat(
          p.state === 'paused' ||
            (p.state === 'attention' &&
              ['budget', 'limit', 'capacity', 'service', 'models'].includes(p.issue)),
          manualWait,
        );
        p.state = p.resume;
        p.issue = undefined;
        message = '研究者恢复自主研究。';
      } else if (action === 'retire' || action === 'prioritize') {
        requireThat(
          b && b.round === p.round && ['tracking', 'measured', 'candidate', 'reserved'].includes(b.stage),
          manualWait,
        );
        if (action === 'retire') {
          release(p, b, '研究者主动淘汰，停止追加。');
          if (p.priority === b.id) p.priority = undefined;
          message = b.id + ' · ' + b.reason;
        } else {
          p.priority = b.id;
          message = '下一代优先从 ' + b.id + ' 衍生。';
        }
      } else if (action === 'resolve') {
        requireThat(
          !wave(p).length &&
            ['conflict', 'routes'].includes(p.issue) &&
            Object.hasOwn(choices, body.direction) &&
            typeof body.direction === 'string',
          manualWait,
        );
        p.strategy = [body.direction];
        p.state = 'exploring';
        p.issue = undefined;
        message = '研究者指定下一代方向 · ' + choices[body.direction];
      } else requireThat(false, '未知项目操作。');
    }
    running.get(id)?.abort();
    due.delete(id);
    persist(p, message, undefined, [], !p.issue);
    return { id };
  }
  return {
    list,
    programs,
    // Internal only. The seminar can observe a prior verified program, never
    // create an experiment, or use a browser's reading as station evidence.
    seminarEvidence(ids) {
      const evidence = [];
      for (const p of all.values()) {
        if (!ids.includes(p.programId)) continue;
        if (!configured(p) || p.issue === 'source') throw Error('source');
        for (const b of p.branches) {
          if (
            !b.experimentId ||
            b.actual === undefined ||
            !['measured', 'advanced', 'winner'].includes(b.stage)
          )
            continue;
          const watch = p.watches[b.id];
          if (
            !watch?.reading ||
            watch.reading.value !== b.actual ||
            watch.latest.experimentId !== b.experimentId
          )
            throw Error('source');
          evidence.push({
            watch,
            smiles: p.target.smiles,
            experimentId: b.experimentId,
            metric: p.metric,
            value: b.actual,
            unit: p.unit,
          });
        }
      }
      return evidence.sort(
        (a, b) => b.watch.reading.updatedAt - a.watch.reading.updatedAt || b.experimentId - a.experimentId,
      );
    },
    slots,
    owns,
    launch,
    action,
    tick,
    info: () => ({ campaignsEnabled: enabled, campaignProvider: source, programsEnabled: programs.enabled }),
    close() {
      programs.close();
      for (const c of running.values()) c.abort();
    },
  };
}
