import { createHash } from 'node:crypto';
import { segments, retrieve } from './seminar-read.mjs';
import { usableSeminarText } from './seminar-model.mjs';

const fields = { reading: 'proposals', debating: 'challenges', revising: 'revisions', deciding: 'votes' };
const stages = {
  reading: '研读原文',
  debating: '交叉质疑',
  revising: '回应修订',
  deciding: '独立表决',
  screening: '模型复核',
};
const roles = [
  '文献证据与可反驳性',
  '材料结构与替代解释',
  '历史实验与统计局限',
  '反例和风险核查',
  '独立方法复核',
];
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const hash = (x) => createHash('sha256').update(JSON.stringify(x)).digest('hex');
const range = (n, min, max) => Number.isSafeInteger(n) && n >= min && n <= max;
const distinct = (values, min, max) =>
  Array.isArray(values) && range(values.length, min, max) && new Set(values).size === values.length;
const publicly = ({ id, model, skills }) => ({ id, model, skills });
const active = (h) => !['paused', 'attention', 'complete', 'stopped'].includes(h.phase);
const card = ({ id, goal, title, phase, issue, number, rev, at, due }) => ({
  id,
  goal,
  title,
  phase,
  issue,
  number,
  rev,
  at,
  due,
});
const clean = (value, max) =>
  typeof value === 'string' &&
  value.trim() === value &&
  value.length >= 2 &&
  value.length <= max &&
  usableSeminarText(value);
const cause = () => Error('observation changed');

export function createSeminars({
  store,
  env,
  models,
  members,
  engine,
  read,
  bound,
  signal,
  changed,
  notify,
  requireThat: check,
  campaign,
  inUse,
}) {
  const pool = members.filter((m) => m.provider === 'compatible' && m.profileId);
  const enabled =
    env.SYNAPSE_STATION_SEMINAR_ENABLED === '1' && pool.length >= 2 && typeof models.discuss === 'function';
  const heads = new Map(store.seminars().map((h) => [h.id, h]));
  const working = new Map(),
    frozen = new Map();
  const policy = (ids, linked) =>
    hash([
      ids.map((id) => pool.find((m) => m.id === id)?.profileId),
      linked.length
        ? ['ORIGIN', 'RESULT_PATH', 'RESULT_FIELDS', 'UTC_OFFSET'].map((k) => env['SYNAPSE_ACCS_' + k])
        : [],
    ]);
  const configured = (h) => enabled && h.policy === policy(h.teamIds, h.programIds);
  const list = () => [...heads.values()].sort((a, b) => b.createdAt - a.createdAt).map(card);
  function detail(id, before, since) {
    const h = heads.get(id);
    check(h, '没有此研讨。');
    if (!before && Number(since) === h.rev) return { rev: h.rev };
    check(before === undefined || range(before, 2, h.number + 1), '无效历史位置。');
    const rounds = store.seminarRounds(id, before);
    const { sources } = store.seminarCorpus(id);
    return {
      ...card(h),
      createdAt: h.createdAt,
      intervalMinutes: h.intervalMinutes,
      limit: h.limit,
      programIds: h.programIds,
      sources: sources.map(({ text, ...s }) => s),
      rounds,
      log: h.log,
      instruction: h.instruction,
    };
  }
  function save(h, title, { round, corpus, alarm, resolve, structures } = {}) {
    signal.throwIfAborted();
    h.title = title;
    h.rev++;
    h.at = Date.now();
    h.log = [...h.log.slice(-79), { text: title, round: h.number, at: h.at }];
    try {
      store.saveSeminar({ head: h, round, corpus, alarm, resolve, structures, webhook: notify });
    } catch (e) {
      frozen.set(h.id, Date.now() + 15000);
      working.get(h.id)?.abort();
      throw e;
    }
    heads.set(h.id, h);
    frozen.delete(h.id);
    changed();
  }
  const documentSet = (rows) => {
    try {
      const { sources, parents, keys } = engine.seminarSources(rows);
      const fragments = segments(sources);
      check(fragments.length, '没有可研读正文。');
      return { sources, parents, keys, fragments };
    } catch {
      check(false, '请核对来源、可引用的文献或专利正文，以及中性含氧材料母体。');
    }
  };
  function launch(input) {
    const { id, goal, sources, limit, intervalMinutes, teamIds, programIds } = input;
    check(
      enabled && input.confirmed === true && typeof id === 'string' && uuid.test(id),
      '研讨尚未授权或内网模型不足。',
    );
    check(
      Object.keys(input).every((k) =>
        ['id', 'goal', 'sources', 'limit', 'intervalMinutes', 'teamIds', 'programIds', 'confirmed'].includes(
          k,
        ),
      ),
      '研讨请求含多余字段。',
    );
    const prior = heads.get(id);
    if (prior) {
      check(prior.request === hash(input), '不能重复使用其他授权编号。');
      return { id };
    }
    check(
      !inUse(id) && !campaign.programs.owns(id) && !campaign.list().some((c) => c.id === id),
      '授权编号已占用。',
    );
    check(
      clean(goal, 200) && engine.seminarText(goal) && range(limit, 0, 100) && range(intervalMinutes, 1, 1440),
      '请核对目标、轮数和时间。',
    );
    check(
      distinct(teamIds, 2, 5) &&
        teamIds.every((id) => pool.some((m) => m.id === id)) &&
        new Set(teamIds.map((id) => pool.find((m) => m.id === id).profileId)).size === teamIds.length,
      '至少选择两个独立的常驻内网部署。',
    );
    check(
      distinct(programIds, 0, 4) && programIds.every((id) => campaign.programs.owns(id)),
      '只能绑定当前站点已有的研究方向。',
    );
    check(
      [...heads.values()].filter((h) => !['stopped', 'complete'].includes(h.phase)).length < 8,
      '同时最多运行八项研讨。',
    );
    const corpus = documentSet(sources);
    const head = {
      id,
      goal,
      limit,
      teamIds,
      programIds,
      intervalMinutes,
      policy: policy(teamIds, programIds),
      request: hash(input),
      phase: 'waiting',
      createdAt: Date.now(),
      number: 0,
      log: [],
      rev: 0,
      due: 0,
      previous: [],
      recent: [],
      seen: [],
    };
    save(head, '材料与授权已核对，等待独立研读。', { corpus, structures: corpus.keys });
    return { id };
  }
  function halt(head, issue, title, round) {
    const h = {
      ...head,
      resume: active(head) ? head.phase : head.resume,
      phase: 'attention',
      issue,
      due: undefined,
    };
    save(h, title, { alarm: issue === 'dispute' ? 'decision' : 'scope', round });
  }
  function command(id, body) {
    const old = heads.get(id),
      { action } = body;
    check(
      old && body.confirmed === true && (old.rev === body.rev || ['pause', 'stop'].includes(action)),
      '研讨已更新，请重新核对。',
    );
    const h = { ...old };
    check(h.phase !== 'stopped', '此研讨已停止。');
    if (action !== 'stop' && action !== 'pause') check(configured(h), '请先恢复原有服务和模型池配置。');
    let round,
      corpus,
      title,
      resolve = false;
    if (action === 'stop') {
      h.phase = 'stopped';
      h.issue = undefined;
      resolve = true;
      title = '研究者已终止，保留历史记录。';
    } else if (action === 'pause') {
      check(active(h), '当前不可暂停。');
      h.resume = h.phase;
      h.phase = 'paused';
      title = '研究者暂停，停止新增推理。';
    } else if (action === 'resume') {
      check(
        (h.phase === 'paused' || (h.phase === 'attention' && h.issue !== 'dispute')) && h.resume,
        '请先处理分歧或调整授权。',
      );
      h.phase = h.resume;
      h.issue = undefined;
      h.attempts = 0;
      h.due = 0;
      resolve = true;
      title = '按已保存的进度继续。';
    } else if (action === 'choose') {
      check(h.phase === 'attention' && h.issue === 'dispute', '当前没有待裁决的分歧。');
      round = store.seminarRounds(id, undefined, 1)[0];
      check(
        round.revisions.some((p) => p.id === body.proposalId),
        '请选择本轮修订案。',
      );
      round.chosen = body.proposalId;
      round.byUser = true;
      round.reason = '研究者裁决，采用 ' + body.proposalId;
      h.phase = 'screening';
      h.issue = undefined;
      h.due = 0;
      resolve = true;
      title = round.reason;
    } else if (action === 'advance') {
      check(h.phase === 'waiting' && h.due > Date.now(), '当前不在轮间等待。');
      h.due = 0;
      title = '研究者提前启动下一轮。';
    } else if (action === 'extend') {
      check(
        h.limit > 0 && (body.limit === 0 || range(body.limit, h.limit + 1, h.limit + 100)),
        '可追加 1 至 100 轮或选择持续运行。',
      );
      h.limit = body.limit;
      if (h.phase === 'complete') {
        check(
          [...heads.values()].filter((g) => !['complete', 'stopped'].includes(g.phase)).length < 8,
          '研讨名额已满。',
        );
        h.phase = 'waiting';
        h.due = 0;
      }
      title = h.limit ? '研究者延长至 ' + h.limit + ' 轮。' : '研究者授权持续运行至手动停止。';
    } else if (action === 'steer' || action === 'append') {
      check(h.phase !== 'complete', '请先延长授权。');
      if (action === 'steer') {
        check(
          clean(body.instruction, 400) && engine.seminarText(body.instruction),
          '请填写 2–400 字的材料研究意见，不含链接或执行指令。',
        );
        h.instruction = body.instruction;
        title = '研究者意见 · ' + h.instruction;
      } else {
        check(Array.isArray(body.sources) && body.sources.length, '没有新增来源。');
        corpus = documentSet([...store.seminarCorpus(id).sources, ...body.sources]);
        title = '研究者追加 ' + body.sources.length + ' 条来源。';
      }
      // Invalidate unfinished decisions, retain completed rounds and the
      // researcher's audit entry. Pausing cannot be undone by a new message.
      const paused = h.phase === 'paused';
      const last = store.seminarRounds(id, undefined, 1)[0];
      if (last && !last.completedAt) {
        round = {
          ...last,
          proposals: [],
          challenges: [],
          revisions: [],
          votes: [],
          instruction: h.instruction,
          chosen: undefined,
          reason: undefined,
          byUser: undefined,
        };
        h.restart = true;
        title += ' 本轮重新研读。';
      }
      h.phase = paused ? 'paused' : 'waiting';
      h.resume = 'waiting';
      h.issue = undefined;
      h.attempts = 0;
      h.due = 0;
      resolve = true;
    } else check(false, '未知研讨操作。');
    if (!active(h)) h.due = undefined;
    working.get(id)?.abort();
    save(h, title, { round, corpus, structures: corpus?.keys, resolve });
    return { id };
  }
  const evidence = (h) => (h.programIds.length ? campaign.seminarEvidence(h.programIds) : []);
  const evidenceKey = ({ watch, experimentId }) =>
    hash([experimentId, watch.reading.recordId, watch.reading.updateId, watch.reading.value]);
  async function confirmed(head, token, expected) {
    const entries = evidence(head);
    const stamps = entries.map(evidenceKey);
    if (head.seen.some((key) => !stamps.includes(key))) throw cause();
    if (expected && expected.some((key) => !stamps.includes(key))) throw cause();
    const rows = [];
    for (const e of entries.filter((x) => engine.seminarGraphAllowed(x.smiles)).slice(0, 8)) {
      const snap = await read(e.experimentId, token);
      token.throwIfAborted();
      if (snap.resultState === 'unavailable') throw Error('monitor');
      let updated;
      try {
        updated = engine.acceptMonitor(e.watch, snap);
      } catch {
        throw cause();
      }
      if (updated.reading !== e.watch.reading) throw cause();
      const { experimentId, metric, value, unit, smiles } = e;
      rows.push({ id: 'E' + (rows.length + 1), experimentId, metric, value, unit, smiles });
    }
    return { stamps, rows };
  }
  function guard(id, ctrl) {
    signal.throwIfAborted();
    ctrl.signal.throwIfAborted();
    if (working.get(id) !== ctrl) throw Error('stale');
    return heads.get(id);
  }
  async function next(head, ctrl) {
    const corpus = store.seminarCorpus(head.id);
    const { stamps, rows } = await confirmed(head, ctrl.signal);
    guard(head.id, ctrl);
    const number = head.restart ? head.number : head.number + 1;
    const passages = retrieve(corpus, head);
    const parents = [
      ...new Set([
        ...head.previous
          .slice()
          .reverse()
          .filter((p) => p.solved)
          .map((p) => p.smiles),
        ...rows.map((o) => o.smiles),
        ...corpus.sources
          .filter((s) => passages.some((p) => s.id === p.sourceId))
          .flatMap((s) => s.smiles)
          .filter((s) => corpus.parents.includes(s)),
        ...corpus.parents,
      ]),
    ].slice(0, 12);
    for (const source of corpus.sources) {
      if (rows.length >= 8) break;
      // A result previously brought into the browser is not a second
      // independent observation when its live project is also selected.
      if (rows.some((o) => o.experimentId && source.reference === 'ACCS-' + o.experimentId + '-' + o.metric))
        continue;
      const smiles = source.smiles.find((s) => corpus.parents.includes(s));
      if (smiles && source.kind === 'experiment' && source.reading)
        rows.push({
          ...source.reading,
          experimentId: 0,
          sourceId: source.id,
          id: 'H' + (rows.length + 1),
          smiles,
        });
    }
    const team = head.teamIds.map((id, i) => ({
      ...publicly(pool.find((m) => m.id === id)),
      role: roles[(i + number - 1) % roles.length],
    }));
    const round = {
      number,
      at: Date.now(),
      passages,
      team,
      observations: rows,
      proposals: [],
      challenges: [],
      revisions: [],
      votes: [],
      instruction: head.instruction,
    };
    const h = { ...head, phase: 'reading', number, stamps, parents, restart: false, due: 0, attempts: 0 };
    save(
      h,
      '第 ' + number + ' 轮 · 研读 ' + passages.length + ' 个原文片段，核对 ' + rows.length + ' 项读数。',
      { round },
    );
  }
  function query(h, r, member, i) {
    const phase = h.phase;
    const target =
      phase === 'debating' ? r.team[(i + 1) % r.team.length] : phase === 'revising' ? member : undefined;
    return {
      phase,
      goal: h.goal,
      round: r.number,
      role: member.role ?? roles[(i + r.number - 1) % roles.length],
      passages: r.passages,
      observations: r.observations.map(({ sourceId, ...o }) => o),
      parents: h.parents,
      previous: h.previous,
      instruction: r.instruction,
      proposals: phase === 'reading' ? [] : phase === 'deciding' ? r.revisions : r.proposals,
      challenges: phase === 'deciding' || phase === 'revising' ? r.challenges : [],
      targetId: target ? 'R' + r.number + '-' + target.id : undefined,
    };
  }
  async function turn(h, ctrl) {
    const { id, phase } = h;
    if (phase === 'waiting') return next(h, ctrl);
    const r = store.seminarRounds(id, undefined, 1)[0];
    if (phase === 'screening') {
      const chosen = r.revisions.find((p) => p.id === r.chosen);
      await confirmed(h, ctrl.signal, h.stamps);
      guard(id, ctrl);
      const result = await engine.seminarScreen(
        chosen.smiles,
        bound,
        AbortSignal.any([ctrl.signal, AbortSignal.timeout(150000)]),
      );
      guard(id, ctrl);
      // Screening can take minutes. Revalidate exactly the evidence that
      // informed the vote again before publishing the result.
      await confirmed(h, ctrl.signal, h.stamps);
      guard(id, ctrl);
      if (!range(result?.routes, 0, 5) || !range(result.solved, 0, result.routes)) throw Error('route');
      const at = Date.now();
      const phase = h.limit && h.number >= h.limit ? 'complete' : 'waiting';
      const previous = [
        ...h.previous.slice(-2),
        {
          title: chosen.title,
          hypothesis: chosen.hypothesis,
          smiles: chosen.smiles,
          reason: r.reason,
          solved: result.solved,
        },
      ];
      const final = { ...r, result, completedAt: at };
      const structures = [...r.revisions, ...r.proposals].map((p) => engine.seminarGraph(p.parent, p.smiles));
      save(
        {
          ...h,
          phase,
          seen: h.stamps,
          previous,
          recent: [...h.recent, ...r.passages.map((p) => p.id)].slice(-128),
          due: phase === 'waiting' ? at + h.intervalMinutes * 60000 : undefined,
          attempts: 0,
        },
        '第 ' +
          h.number +
          ' 轮 · 本机模型标记可解 ' +
          result.solved +
          ' / ' +
          result.routes +
          ' 条。' +
          (phase === 'complete' ? '已到授权上限。' : '等待下轮或新实测。'),
        { round: final, structures },
      );
      return;
    }
    const field = fields[phase];
    const replies = await Promise.allSettled(
      r.team.map(async (m, i) => {
        if (r[field].some((x) => x.agent === m.id)) return;
        const q = query(h, r, m, i);
        const response = await models.discuss(m.id, q, ctrl.signal);
        const current = guard(id, ctrl);
        let entry = { ...response, agent: m.id };
        if (phase === 'reading' || phase === 'revising') {
          const key = engine.seminarGraph(entry.parent, entry.smiles);
          if (
            !key ||
            !q.parents.includes(entry.parent) ||
            store.seminarKnown(id, key) ||
            r.observations.some((o) => engine.moleculeIdentity(o.smiles) === key)
          )
            throw Error('structure');
          entry.id = 'R' + r.number + '-' + m.id;
        }
        const committed = store.seminarRounds(id, undefined, 1)[0];
        committed[field].push(entry);
        committed[field].sort((a, b) => h.teamIds.indexOf(a.agent) - h.teamIds.indexOf(b.agent));
        save(
          { ...current },
          '第 ' +
            r.number +
            ' 轮 · ' +
            m.id +
            ' 完成' +
            stages[phase] +
            '　' +
            committed[field].length +
            ' / ' +
            r.team.length,
          { round: committed },
        );
      }),
    );
    const latest = guard(id, ctrl);
    if (replies.some((x) => x.status === 'rejected'))
      throw Error(replies.some((x) => x.reason?.message === 'structure') ? 'structure' : 'response');
    const done = store.seminarRounds(id, undefined, 1)[0];
    const go = { reading: 'debating', debating: 'revising', revising: 'deciding', deciding: 'screening' }[
      phase
    ];
    if (phase === 'deciding') {
      const votes = new Map();
      for (const vote of done.votes) votes.set(vote.proposalId, (votes.get(vote.proposalId) ?? 0) + 1);
      const [winner, total] = [...votes].sort((a, b) => b[1] - a[1])[0];
      if (
        total <= r.team.length / 2 ||
        done.challenges.some((c) => c.proposalId === winner && c.verdict === 'reject')
      ) {
        halt(latest, 'dispute', '未获多数支持或有明确反对，等待研究者裁决。', done);
        return;
      }
      done.chosen = winner;
      done.reason = winner + ' 获 ' + total + ' / ' + r.team.length + ' 票，进入结构复核。';
    }
    save(
      { ...latest, phase: go, due: 0, attempts: 0 },
      '第 ' + r.number + ' 轮 · ' + (done.reason ?? stages[go]),
      { round: done },
    );
  }
  let last;
  function tick() {
    if (signal.aborted) return;
    const now = Date.now(),
      pending = [...heads.values()].filter(active);
    const start = pending.findIndex((h) => h.id === last) + 1;
    for (let i = 0; i < pending.length && working.size < 2; i++) {
      const h = pending[(i + start) % pending.length],
        id = h.id;
      if (working.has(id) || frozen.get(id) > now) continue;
      try {
        if (frozen.has(id)) {
          halt(h, 'error', '存储检查点曾失败，请核对后恢复。');
          continue;
        }
        if (!configured(h)) {
          halt(h, 'configuration', '常驻部署或授权配置变化，已暂停。');
          continue;
        }
        if (h.due > now) {
          if (h.phase !== 'waiting' || h.attempts || !h.programIds.length) continue;
          const keys = evidence(h).map(evidenceKey);
          if (h.seen.some((key) => !keys.includes(key))) {
            halt(h, 'source', '引用实测已变更或丢失，等待核对。');
            continue;
          }
          if (!keys.some((key) => !h.seen.includes(key))) continue;
        }
        const ctrl = new AbortController();
        last = id;
        working.set(id, ctrl);
        void turn(h, ctrl)
          .catch((e) => {
            if (signal.aborted || ctrl.signal.aborted) return;
            const current = heads.get(id);
            const attempts = (current.attempts || 0) + 1;
            if (e.message === 'observation changed' || e.message === 'source')
              return halt(current, 'source', '已引用的实测有变，暂停并等待核对。');
            const why =
              e.message === 'structure'
                ? '结构越界或与已知分子重复'
                : h.phase === 'screening'
                  ? '路线服务未返回可核对的结果'
                  : '未取得有效意见、引文或数据';
            if (attempts >= 3) return halt(current, 'error', why + '，请核对后重试或调整方向。');
            save(
              { ...current, attempts, due: Date.now() + attempts * 5000 },
              why + '，等待重试 ' + attempts + ' / 2。',
            );
          })
          .catch(() => frozen.set(id, Date.now() + 15000))
          .finally(() => working.delete(id));
      } catch {
        try {
          halt(h, 'source', '绑定实验需要人工核对。');
        } catch {
          frozen.set(id, now + 15000);
        }
      }
    }
  }
  return {
    list,
    detail,
    launch,
    command,
    tick,
    enabled,
    agents: pool.map(publicly),
    owns: (id) => heads.has(id),
    close() {
      for (const ctrl of working.values()) ctrl.abort();
    },
  };
}
