// A program is the only writer of its children's spending ceilings. One
// funded slot buys one review draft. A transfer never moves a paid charge,
// an in-flight reservation, or an experiment into another project.
import { createHash, randomUUID } from 'node:crypto';
import { searchDirection, screenDirection } from './station-discovery.mjs';

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const within = (n, a, b) => Number.isSafeInteger(n) && n >= a && n <= b;
const hash = (x) => createHash('sha256').update(JSON.stringify(x)).digest('hex');
const money = (x) => '¥' + (x / 100).toFixed(2);
const stale = '研究方向已更新，请重新核对。';
const final = (p) => p.state === 'stopped' || p.state === 'achieved';
const running = (p) => !final(p) && !['paused', 'attention'].includes(p.state);
const stepNames = {
  Evidence: '优先比较逐步精确匹配与论据强度',
  Steps: '优先比较更短的结构路线',
  Materials: '优先核对原料参考记录',
  Alternate: '优先比较结构多样性',
};
const sum = (list, key) => list.reduce((n, item) => n + item[key], 0);
const children = (g) => g.targets.filter((t) => t.campaignId);
const distance = (g, t) => (g.goal.value - t.latest) * (g.goal.operator === 'gte' ? 1 : -1);
const cost = (p) => p.committedCents + p.reservedCents;
function frame(g, allocation) {
  const { state, title, at, committedCents, reservedCents, budgetCents, papers, hypotheses, targets } = g;
  return {
    id: randomUUID(),
    state,
    title,
    at,
    allocation,
    priority: g.priority,
    committedCents,
    reservedCents,
    budgetCents,
    papers,
    hypotheses,
    targets,
  };
}
function visible(g) {
  const {
    id,
    rev,
    topic,
    metric,
    unit,
    goal,
    maxProjects,
    maxRounds,
    source,
    priority,
    issue,
    roundCents,
    frames,
    opinions,
  } = g;
  return {
    ...frames.at(-1),
    findingId: g.imported?.findingId,
    id,
    rev,
    topic,
    metric,
    unit,
    goal,
    maxProjects,
    maxRounds,
    source,
    priority,
    issue,
    roundCents,
    frames,
    opinions,
  };
}
function candidates(g, all) {
  return children(g)
    .filter(
      (t) =>
        t.latest !== undefined &&
        !t.held &&
        t.status !== 'retired' &&
        all.get(t.campaignId).round < g.maxRounds,
    )
    .sort(
      (a, b) =>
        Number(g.priority === b.id) - Number(g.priority === a.id) ||
        distance(g, a) - distance(g, b) ||
        b.score - a.score ||
        a.id.localeCompare(b.id),
    );
}
function summarize(g, p, t) {
  const experiments = p.branches.map((b) => ({
    id: t.id + '-' + b.id,
    branchId: b.id,
    round: b.round,
    stage: b.stage,
    experimentId: b.experimentId,
    actual: b.actual,
    steps: b.steps,
    exact: b.exact,
    reason: b.reason,
  }));
  const latest = experiments.filter((b) => b.actual !== undefined).at(-1)?.actual;
  const status =
    p.state === 'achieved'
      ? 'winner'
      : p.state === 'stopped'
        ? 'retired'
        : p.state === 'attention'
          ? 'attention'
          : t.held
            ? 'held'
            : p.waiting
              ? 'waiting'
              : 'funded';
  const reason = status === 'held' ? '研究者暂停此项目。' : p.title;
  return {
    ...t,
    status,
    reason,
    issue: p.issue,
    grantedCents: p.budgetCents,
    experiments,
    latest,
    committedCents: p.committedCents,
    reservedCents: p.reservedCents,
    allocatedCents: Math.max(t.allocatedCents, cost(p)),
  };
}

export function programRunner({
  env,
  enabled: campaigns,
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
  running: jobs,
  read,
  capacity,
  inUse,
  observe,
  build,
  stage,
  install,
}) {
  const enabled = campaigns && env.SYNAPSE_STATION_PROGRAM_ENABLED === '1';
  const records = new Map(store.programs().map((g) => [g.id, g]));
  const workers = new Map();
  const retryStorage = new Set();
  const recoverable = ['service', 'capacity', 'models'];
  function freeze(id) {
    const current = records.get(id);
    if (!current || signal.aborted) return;
    interrupt(current);
    if (!retryStorage.has(id)) {
      retryStorage.add(id);
      changed();
      console.error('方向检查点保存失败，暂停方向内新增提交。');
    }
  }
  const list = () =>
    [...records.values()].reverse().map((g) =>
      retryStorage.has(g.id)
        ? {
            ...visible(g),
            state: 'attention',
            issue: 'storage',
            title: '方向检查点保存失败，已冻结新增提交。请检查存储。',
          }
        : visible(g),
    );
  const configured = (g) => enabled && policy === g.policy;
  const get = (g, t) => all.get(t.campaignId);
  const member = (g, p) => g.targets.find((t) => t.campaignId === p.id);
  function allowed(p) {
    const g = records.get(p.programId);
    if (
      !g ||
      retryStorage.has(g.id) ||
      !configured(g) ||
      g.state !== 'running' ||
      g.issue ||
      all.get(p.id) !== p ||
      p.waiting ||
      final(p)
    )
      return false;
    const own = member(g, p);
    if (
      !own ||
      own.held ||
      own.smiles !== p.target.smiles ||
      p.width !== 1 ||
      p.round > g.maxRounds ||
      p.roundCents !== g.roundCents ||
      p.budgetCents > own.allocatedCents
    )
      return false;
    const group = children(g).map((t) => get(g, t));
    return (
      group.every(
        (x) =>
          x &&
          x.programId === g.id &&
          x.state !== 'attention' &&
          x.state !== 'achieved' &&
          cost(x) <= x.budgetCents,
      ) && sum(group, 'budgetCents') <= g.budgetCents
    );
  }
  function clone(g) {
    // Previous frames are immutable. Copy the moving part only.
    return { ...structuredClone({ ...g, frames: [] }), frames: g.frames.slice() };
  }
  function save(g, title, updates = [], alarm, resolve = false, allocation) {
    signal.throwIfAborted();
    const projects = children(g).map((t) => updates.find((p) => p.id === t.campaignId) ?? get(g, t));
    requireThat(
      projects.every((p) => p && p.programId === g.id && p.budgetCents >= cost(p)) &&
        sum(projects, 'budgetCents') <= g.budgetCents,
      '跨项目额度不一致，已阻止写入。',
    );
    g.targets = g.targets.map((t) => {
      if (!t.campaignId) return t;
      const p = projects.find((x) => x.id === t.campaignId);
      g.seen[p.id] = p.rev;
      return summarize(g, p, t);
    });
    g.committedCents = sum(projects, 'committedCents');
    g.reservedCents = sum(projects, 'reservedCents');
    requireThat(
      sum(g.targets, 'allocatedCents') <= g.budgetCents &&
        children(g).every((t) => t.allocatedCents >= cost(t)),
      '项目分配超过授权上限。',
    );
    g.at = Date.now();
    g.title = title;
    g.rev++;
    g.frames.push(structuredClone(frame(g, allocation)));
    try {
      store.saveProgram(g, updates, alarm, notify, resolve);
    } catch (e) {
      freeze(g.id);
      throw e;
    }
    retryStorage.delete(g.id);
    records.set(g.id, g);
    for (const p of updates) install(p);
    changed();
  }
  function interrupt(g) {
    workers.get(g.id)?.abort();
    for (const t of children(g)) jobs.get(t.campaignId)?.abort();
  }
  function stop(g, reason, achieved = false) {
    interrupt(g);
    g.state = achieved ? 'achieved' : 'stopped';
    g.issue = undefined;
    const updates = children(g).map((t) => {
      const p = structuredClone(get(g, t));
      stage(p, p.state === 'achieved' ? p.title : reason, true);
      p.budgetCents = cost(p);
      t.allocatedCents = cost(p);
      return p;
    });
    save(g, reason, updates, undefined, true);
  }
  function block(g, issue, message, alarm = 'scope') {
    if (final(g)) return;
    if (g.state === 'attention' && g.issue === issue && g.title === message) return;
    interrupt(g);
    if (running(g)) g.resume = g.state;
    g.issue = issue;
    g.state = 'attention';
    save(g, message, [], alarm);
  }
  function launch({ input, id, price, confirmed }, imported) {
    requireThat(
      enabled &&
        price === roundCents &&
        confirmed === true &&
        typeof id === 'string' &&
        uuid.test(id) &&
        input &&
        typeof input === 'object',
      '请核对方向授权与站点配置。',
    );
    const requestHash = hash(imported ? [input, imported] : input);
    if (imported)
      requireThat(
        imported.title === input.topic && input.maxProjects <= imported.targets.length,
        '来源、方向或并行上限不匹配。',
      );
    const prior = records.get(id);
    if (prior) {
      requireThat(prior.requestHash === requestHash, stale);
      return { id };
    }
    requireThat(
      !all.has(id) &&
        !inUse(id) &&
        Object.keys(input).every((k) =>
          ['topic', 'budgetCents', 'metric', 'goal', 'maxRounds', 'maxProjects'].includes(k),
        ),
      '不可由浏览器指定候选、证据或分配。',
    );
    const { topic, metric, goal, budgetCents, maxRounds, maxProjects } = input;
    requireThat(
      typeof topic === 'string' &&
        topic.trim() === topic &&
        topic.length >= 2 &&
        topic.length <= 120 &&
        !/[\p{Cc}\p{Cf}<>]|:\/\/|www\.|(?:key|apikey|token|cookie|密码|口令|密钥)\s*[:=：]|Bearer\s|sk-[a-z0-9_-]{10,}/iu.test(
          topic,
        ),
      '研究方向应为不含账号或链接的普通文本。',
    );
    requireThat(typeof metric === 'string' && Object.hasOwn(engine.outcomeMetrics, metric), '目标指标无效。');
    const unit = engine.outcomeMetrics[metric].unit;
    requireThat(
      Object.keys(goal ?? {}).every((k) => k === 'operator' || k === 'value') &&
        ['lte', 'gte'].includes(goal?.operator) &&
        Number.isFinite(goal.value) &&
        goal.value >= 0 &&
        goal.value <= (unit === '%' ? 100 : Number.MAX_SAFE_INTEGER),
      '目标范围无效。',
    );
    requireThat(
      within(budgetCents, roundCents, 10000000000) && within(maxRounds, 1, 8) && within(maxProjects, 1, 3),
      '请核对总预算和项目上限。',
    );
    requireThat(
      [...records.values()].filter((x) => !final(x)).length < 6 &&
        ![...records.values()].some(
          (x) => !final(x) && x.topic.toLowerCase() === topic.toLowerCase() && x.metric === metric,
        ),
      '该方向正在探索或站点已满。',
    );
    const g = {
      id,
      policy,
      requestHash,
      imported,
      rev: 0,
      state: 'searching',
      topic,
      goal: { operator: goal.operator, value: goal.value },
      metric,
      unit,
      budgetCents,
      roundCents,
      maxRounds,
      maxProjects,
      papers: [],
      hypotheses: [],
      targets: [],
      frames: [],
      seen: {},
      source: '本机离线题录',
      opinions: [],
    };
    save(g, '已授权研究方向 · 从离线文献寻找证据');
    return { id };
  }
  function startTargets(g) {
    const n = Math.min(g.maxProjects, Math.floor(g.budgetCents / roundCents), g.targets.length);
    if (capacity() < n || [...all.values()].filter((p) => !final(p)).length + n > 12)
      return block(g, 'capacity', '可用并行名额不足，请释放后继续。');
    const updates = [];
    const identities = new Set();
    for (const t of g.targets) {
      if (updates.length >= n) break;
      const key = engine.moleculeIdentity(t.smiles);
      if (identities.has(key)) continue;
      let p;
      try {
        p = build(
          {
            target: { smiles: t.smiles, name: t.name },
            goal: g.goal,
            metric: g.metric,
            maxRounds: g.maxRounds,
            width: 1,
            budgetCents: roundCents,
          },
          g,
          t.name,
        );
      } catch {
        t.reason = '已有相同目标或不满足建项条件。';
        continue;
      }
      const h = g.hypotheses.find((h) => h.id === t.hypothesisId);
      if (h && Object.hasOwn(stepNames, h.strategy))
        p.screening = { strategy: h.strategy, references: h.paperIds.length, score: t.score };
      identities.add(key);
      t.campaignId = p.id;
      t.smiles = p.target.smiles;
      stage(p, '已从研究方向获配首轮名额 · ' + money(roundCents));
      updates.push(p);
    }
    if (!updates.length) return block(g, 'targets', '没有可新建的独立目标，请核对重复项目和候选。');
    const slots = Math.min(Math.floor(g.budgetCents / roundCents), updates.length * g.maxRounds);
    for (const [i, t] of children(g).entries())
      t.allocatedCents =
        (Math.floor(slots / updates.length) + Number(i < slots % updates.length)) * roundCents;
    g.state = 'running';
    g.issue = undefined;
    save(
      g,
      '已筛选 ' +
        g.targets.length +
        ' 个候选 · 并行启动 ' +
        updates.length +
        ' 个项目，首代各授权 ' +
        money(roundCents),
      updates,
    );
  }
  async function discover(initial, ctrl) {
    let g = clone(initial);
    const token = ctrl.signal;
    const check = () => {
      token.throwIfAborted();
      signal.throwIfAborted();
      if (records.get(g.id) !== g && records.get(g.id) !== initial) throw Error('expired');
    };
    const search = engine.searchDirection ?? searchDirection;
    const screen = engine.screenDirection ?? screenDirection;
    try {
      if (g.state === 'searching') {
        const result = g.imported ?? (await search(g.topic, token));
        check();
        if (!result?.papers?.length)
          return block(g, 'papers', '没有命中可核对的离线题录。请补充数据包或调整研究方向。');
        g.papers = result.papers.slice(0, 6);
        g.source = result.source;
        g.catalog = result.revision;
        g.state = 'hypothesizing';
        save(
          g,
          g.imported
            ? '已复现候选 · ' + g.papers.length + ' 条导入依据，正在独立评审'
            : '离线检索命中 ' + g.papers.length + ' 篇题录 · 正在提出可检验假设',
        );
      }
      if (g.state === 'hypothesizing') {
        const team = members
          .slice()
          .sort((a, b) => Number(b.skills.includes('literature')) - Number(a.skills.includes('literature')))
          .slice(0, 2);
        const opinions = await Promise.all(
          team.map(async (m) => {
            const response = await models.review(
              m.id,
              {
                phase: 'opening',
                question: '依据给定题录主题和评审目标，为待验证的假设选择筛选方向。不得声称已验证。',
                summary:
                  '题录主题 ' +
                  [...new Set(g.papers.map((p) => p.topic))]
                    .map((topic) => topic + ' ' + g.papers.filter((p) => p.topic === topic).length + ' 篇')
                    .join('、') +
                  '。其中 ' +
                  g.papers.filter((p) => /review|advance|developments/i.test(p.title)).length +
                  ' 条题名包含综述或进展线索，不能代替实测' +
                  '。' +
                  engine.outcomeMetrics[g.metric].label +
                  '目标 ' +
                  (g.goal.operator === 'gte' ? '≥' : '≤') +
                  g.goal.value +
                  ' ' +
                  g.unit +
                  '。尚无实测。',
                choices: Object.entries(stepNames).map(([id, label]) => ({ id, label })),
              },
              token,
            );
            if (response.withheld || !Object.hasOwn(stepNames, response.choice))
              throw Error('无有效筛选方向');
            return { id: m.id, choice: response.choice, text: response.text };
          }),
        );
        check();
        g = clone(g);
        g.opinions = opinions;
        g.state = 'screening';
        save(g, '独立评审完成 · 核对候选结构与逐步来源');
      }
      if (g.state === 'screening' && !g.targets.length) {
        const result = await screen(
          { papers: g.papers, source: g.source, revision: g.catalog },
          {
            topic: g.topic,
            metric: g.metric,
            goal: g.goal,
            budgetCents: g.budgetCents,
            maxProjects: g.maxProjects,
            maxRounds: g.maxRounds,
          },
          token,
          (text) => {
            check();
            if (g.title !== text) {
              g = clone(g);
              save(g, text);
            }
          },
          { engine, bound, imported: g.imported, directions: [...new Set(g.opinions.map((x) => x.choice))] },
        );
        check();
        g = clone(g);
        if (!result?.targets?.length || !result.hypotheses.length)
          return block(g, 'targets', '未找到结构和路线依据齐全的候选，未创建实验。');
        g.hypotheses = result.hypotheses;
        g.targets = result.targets.map((t) => ({
          ...t,
          campaignId: undefined,
          status: 'shortlist',
          experiments: [],
          committedCents: 0,
          reservedCents: 0,
          allocatedCents: 0,
        }));
        requireThat(
          g.targets.length <= 6 &&
            g.hypotheses.length <= 3 &&
            new Set(g.targets.map((t) => t.id)).size === g.targets.length &&
            g.targets.every((t) =>
              g.hypotheses.some(
                (h) =>
                  h.id === t.hypothesisId &&
                  h.paperIds.length &&
                  h.paperIds.every((id) => g.papers.some((p) => p.id === id)),
              ),
            ),
          '证据链缺失。',
        );
        save(g, '形成 ' + g.hypotheses.length + ' 条待验证假设，筛得 ' + g.targets.length + ' 种不同结构。');
      }
      check();
      startTargets(clone(g));
    } catch {
      const current = records.get(initial.id);
      // Mutating commands abort the worker. If validation failed on a
      // not-yet-persisted clone, freeze the last committed snapshot.
      if (!signal.aborted && !token.aborted && current && running(current))
        block(clone(current), 'discovery', '检索、筛选或评审未完成，未继续创建，请核对本地索引与模型。');
    }
  }
  function sync(g) {
    const rows = children(g);
    const updated = rows.filter((t) => g.seen[t.campaignId] !== get(g, t)?.rev);
    const winner = rows.find((t) => get(g, t)?.state === 'achieved');
    if (winner && !final(g)) return stop(g, winner.name + ' 实测达标 · 全方向停止追加额度。', true);
    const failed = rows.find((t) => get(g, t)?.state === 'attention');
    if (
      failed &&
      !final(g) &&
      (running(g) || (g.issue === 'receipt' && get(g, failed).issue !== 'receipt'))
    ) {
      const child = get(g, failed);
      return block(
        g,
        child.issue || 'service',
        failed.name + ' · ' + child.title,
        child.issue === 'conflict' ? 'decision' : 'scope',
      );
    }
    if (updated.length) {
      const t = updated.at(-1);
      return save(g, g.state === 'attention' ? g.title : t.name + ' · ' + get(g, t).title);
    }
    if (g.state !== 'running') return;
    const usable = rows.filter((t) => !t.held && !final(get(g, t)));
    if (!usable.length) {
      if (rows.some((t) => t.held && !final(get(g, t)))) return;
      block(g, 'capacity', '所有项目已暂停或停止，请重新选择可用项目。');
      return;
    }
    if (usable.some((t) => !get(g, t).waiting)) return;
    const remaining =
      g.budgetCents -
      sum(
        rows.map((t) => get(g, t)),
        'budgetCents',
      );
    const ranking = candidates(g, all);
    if (!ranking.length && rows.some((t) => t.held && !final(get(g, t)))) return;
    if (!ranking.length) return block(g, 'limit', '各项目已到授权代数上限，停止新增实验。');
    if (remaining < roundCents) return block(g, 'budget', '剩余额度不能覆盖一份新草稿，等待调整总预算。');
    const target = ranking[0];
    const p = structuredClone(get(g, target));
    const prior = target.allocatedCents;
    const funds = Math.min(Math.floor(remaining / roundCents), g.maxRounds - p.round) * roundCents;
    for (const t of rows) t.allocatedCents = get(g, t).budgetCents;
    target.allocatedCents += funds;
    p.budgetCents += roundCents;
    p.state = 'tracking';
    p.waiting = false;
    const values = ranking.map((t) => t.id + ' ' + t.latest + g.unit).join(' / ');
    const reason =
      (g.priority === target.id
        ? '研究者指定优先'
        : ranking.length === 1
          ? '当前可追加项目'
          : distance(g, ranking[0]) === distance(g, ranking[1])
            ? '实测持平，按预筛顺序'
            : '实测更接近目标') +
      ' · ' +
      values;
    g.priority = undefined;
    const transfer = Math.max(0, target.allocatedCents - prior);
    stage(p, '获配下一轮 ' + money(roundCents) + ' · ' + reason);
    save(
      g,
      reason +
        ' · ' +
        target.name +
        ' 追加 ' +
        money(roundCents) +
        (transfer ? '，可用份额增加 ' + money(transfer) : ''),
      [p],
      undefined,
      false,
      { target: target.id, roundCents, transfer, reason },
    );
  }
  async function verify(p, token) {
    const g = records.get(p.programId);
    if (!allowed(p)) return false;
    for (const t of children(g)) {
      const peer = get(g, t);
      if (peer === p || peer.state === 'stopped') continue;
      for (const b of peer.branches) {
        const old = peer.watches[b.id];
        if (!old) continue;
        const snap = await read(b.experimentId, token);
        token.throwIfAborted();
        const live = records.get(g.id);
        if (!allowed(p) || live.rev !== g.rev || get(g, t) !== peer) return false;
        if (snap.resultState === 'unavailable') throw Error('monitor');
        // Never race the project's own reader. Defer a pending change to
        // its active worker, or adopt it here if that project is on hold.
        if (jobs.has(peer.id)) {
          if (['unconfigured', 'invalid-config'].includes(snap.resultState)) return false;
          try {
            if (engine.acceptMonitor(old, snap).reading !== old.reading) return false;
          } catch {
            return false;
          }
        } else if (!observe(peer, b, old, snap) || peer.watches[b.id].reading !== old.reading) return false;
      }
    }
    return allowed(p);
  }
  function tick() {
    if (signal.aborted) return;
    for (const old of records.values()) {
      try {
        const g = clone(old);
        if (retryStorage.has(g.id)) {
          if (running(g)) block(g, 'service', '方向检查点曾保存失败，已暂停。请核对后继续。');
          else save(g, g.title);
          continue;
        }
        if (!configured(g)) {
          if (running(g)) block(g, 'service', '方向授权时的服务、费率或模型已变化，请核对。');
          else if (children(g).length) sync(g);
          continue;
        }
        if (g.state === 'searching' || g.state === 'hypothesizing' || g.state === 'screening') {
          if (workers.has(g.id)) continue;
          const ctrl = new AbortController();
          workers.set(g.id, ctrl);
          void discover(old, ctrl)
            .catch(() => freeze(g.id))
            .finally(() => workers.delete(g.id));
          continue;
        }
        if (children(g).length) sync(g);
      } catch {
        freeze(old.id);
      }
    }
  }
  function action(id, body) {
    const old = records.get(id);
    requireThat(
      old && (body.rev === old.rev || ['pause', 'stop'].includes(body.action)) && body.confirmed === true,
      stale,
    );
    requireThat(!final(old), '研究方向已结束。');
    const g = clone(old);
    const { action, targetId } = body;
    const t = g.targets.find((t) => t.id === targetId);
    const p = t && t.campaignId && get(g, t);
    if (action === 'stop') {
      stop(g, '研究者终止方向，释放未送出的预留。');
      return { id };
    }
    if (action === 'pause') {
      requireThat(running(g), stale);
      interrupt(g);
      g.resume = g.state;
      g.state = 'paused';
      save(g, '研究者已暂停 · 不再发出新的草稿。');
      return { id };
    }
    requireThat(configured(g), '请先恢复原服务配置。');
    if (action === 'resume') {
      requireThat(
        g.state === 'paused' ||
          (g.state === 'attention' && ['budget', 'discovery', ...recoverable].includes(g.issue)),
        stale,
      );
      const updates = [];
      for (const row of children(g)) {
        const q = get(g, row);
        if (q.state !== 'attention' || !recoverable.includes(q.issue)) continue;
        requireThat(['planning', 'reviewing', 'tracking', 'exploring'].includes(q.resume), stale);
        const next = structuredClone(q);
        next.state = next.resume;
        next.issue = undefined;
        next.failures = 0;
        stage(next, '按原授权与检查点恢复。');
        updates.push(next);
      }
      g.state = g.resume ?? 'running';
      g.issue = undefined;
      save(g, '恢复研究方向。', updates, undefined, true);
    } else if (action === 'budget') {
      const floor = sum(
        children(g).map((t) => get(g, t)),
        'budgetCents',
      );
      requireThat(
        within(body.budgetCents, Math.max(floor, roundCents), 10000000000),
        '新额度不能低于已占用与已承诺的总额。',
      );
      workers.get(id)?.abort();
      g.budgetCents = body.budgetCents;
      for (const x of children(g)) x.allocatedCents = get(g, x).budgetCents;
      save(g, '共享预算调整为 ' + money(g.budgetCents) + '，保留已用与预留。');
    } else if (['prioritize', 'hold', 'unhold'].includes(action)) {
      requireThat(p && !final(p), stale);
      if (action === 'prioritize') {
        requireThat(!t.held && p.round < g.maxRounds, '该项目已暂停或没有新增名额。');
        g.priority = t.id;
      } else {
        t.held = action === 'hold';
        if (t.held) jobs.get(p.id)?.abort();
        if (t.held && g.priority === t.id) g.priority = undefined;
      }
      save(
        g,
        t.name +
          ' · ' +
          (action === 'prioritize' ? '优先获得下一次可用额度' : t.held ? '暂停该项目' : '恢复该项目'),
      );
    } else if (action === 'resolve') {
      requireThat(
        g.state === 'attention' &&
          p?.state === 'attention' &&
          g.issue === p.issue &&
          ['conflict', 'routes'].includes(p.issue) &&
          !p.branches.some((b) => b.round === p.round) &&
          typeof body.direction === 'string' &&
          Object.hasOwn(stepNames, body.direction),
        '当前没有可裁决的方向分歧。',
      );
      const next = structuredClone(p);
      next.strategy = [body.direction];
      next.state = 'exploring';
      next.issue = undefined;
      stage(next, '研究者裁决 · ' + stepNames[body.direction]);
      g.state = 'running';
      g.issue = undefined;
      save(g, next.title, [next], undefined, true);
    } else requireThat(false, '未知操作。');
    return { id };
  }
  return {
    list,
    enabled,
    allowed,
    verify,
    tick,
    launch,
    action,
    owns: (id) => records.has(id),
    close() {
      for (const c of workers.values()) c.abort();
    },
  };
}
