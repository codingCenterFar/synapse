import { createSeminars } from './station-seminar.mjs';
import { campaignRunner } from './station-campaign.mjs';
import { createAutonomy, mandateActions } from './station-autonomy.mjs';
import * as kernel from './station-kernel.mjs';
import { createStationSubmitter } from './station-submit.mjs';
import { dispatchQueue } from './station-dispatch.mjs';
import { stationStore } from './station-db.mjs';
import { createStationModels } from './station-models.mjs';
import { createStationNotifier } from './station-notify.mjs';

export class StationError extends Error {
  constructor(message, status = 409) {
    super(message);
    this.status = status;
  }
}
const requireThat = (value, message) => {
  if (!value) throw new StationError(message);
};
const active = (j) => !j.w.paused && j.w.phase !== 'archived';
const working = (j) => ['queued', 'reviewing', 'planning'].includes(j.w.phase);
const altered = '该实验已更新，请核对最新记录后再操作。';
const needsAttention = (s) =>
  ['unavailable', 'unconfigured', 'invalid-config'].includes(s.resultState) ||
  [
    'FAILED',
    'ABORTED',
    'ERROR',
    'CANCELLED',
    'CANCELED',
    'STOPPED',
    'REJECTED',
    'INVALID',
    'DELETED',
  ].includes(s.status);
const failed = 'ACCS 暂时无法核对，已冻结方案并自动重试。';
const identity = (s) =>
  JSON.stringify([
    s.experimentId,
    s.code,
    s.version,
    s.batchId,
    s.terminal,
    s.status,
    s.resultState,
    s.results,
    s.forecasts,
  ]);
const fingerprint = (s) =>
  JSON.stringify([s.status, s.batchId, s.resultState, s.stepTotal, s.steps, s.forecasts]);
function teamFor(w, members, previous) {
  const domain =
    w.binding.metric === 'cost' ? 'materials' : w.binding.metric === 'duration' ? 'reasoning' : 'process';
  const specs = [
    ['review', '偏差复核'],
    [domain, domain === 'materials' ? '原料评审' : domain === 'reasoning' ? '路线评审' : '实验评审'],
    ['literature', '来源核查'],
  ];
  const team = [];
  for (const [skill, role] of specs) {
    const score = (m) =>
      4 * Number(m.skills.includes(skill)) +
      Number(m.skills.includes('planning')) -
      Number(previous.includes(m.profileId));
    const pick = members
      .filter((m) => !team.some((t) => t.profile === m.profileId))
      .sort((a, b) => score(b) - score(a))[0];
    if (!pick) break;
    team.push({ id: pick.id, profile: pick.profileId, role, model: pick.model, skill, state: 'waiting' });
  }
  return team;
}

export function createScheduler({
  env = process.env,
  bound,
  models = createStationModels({ env }),
  notifier = createStationNotifier({ env }),
  submitter = createStationSubmitter({ env }),
  engine = kernel,
  store = stationStore(env.SYNAPSE_STATION_DIR),
}) {
  const lifetime = new AbortController(),
    jobs = new Map(),
    polls = new Map(),
    verified = new Set(),
    listeners = new Set();
  const epoch = crypto.randomUUID();
  const members = models.list();
  let timer,
    worker,
    sending,
    historyVersion = 0,
    revision = 0;
  const currentVersion = () => epoch + '-' + historyVersion + '-' + revision;
  const emitChange = (scope = 'station') => {
    if (!listeners.size) return;
    const payload = { version: currentVersion(), scope };
    for (const fn of listeners) {
      try {
        fn(payload);
      } catch {}
    }
  };
  const alive = () => !lifetime.signal.aborted;
  const lookup = (id) => {
    const j = jobs.get(id);
    requireThat(j, '找不到该值守任务。');
    return j;
  };
  const autonomy = createAutonomy({
    env,
    api: submitter,
    members,
    store,
    requireThat,
    jobs,
    active,
    verified,
    cancel,
    commit,
    fresh,
    alive,
  });
  let campaign, seminars;
  const dispatch = dispatchQueue({
    campaignSlots: () => campaign?.slots() ?? 0,
    autonomy,
    api: submitter,
    store,
    engine: { ...kernel, ...engine },
    jobs,
    save: commit,
    requireThat,
    fresh,
    poll,
    read,
    attach,
    active,
    verified,
    signal: lifetime.signal,
  });
  campaign = campaignRunner({
    env,
    api: submitter,
    models,
    members,
    store,
    engine: { ...kernel, ...engine },
    bound,
    roundCents: autonomy.cap,
    read,
    notify: notifier.configured,
    changed: () => {
      revision++;
      emitChange('campaign');
    },
    requireThat,
    capacity: () => 48 - dispatch.reserved(),
    inUse: (id) =>
      seminars?.owns(id) ||
      jobs.has(id) ||
      [...jobs.values()].some(
        (j) => j.w.latest.experimentId === id || j.submission?.receipt?.experimentId === id,
      ),
    signal: lifetime.signal,
  });
  seminars = createSeminars({
    store,
    env,
    models,
    members,
    engine: { ...kernel, ...engine },
    read,
    bound,
    signal: lifetime.signal,
    changed: () => {
      revision++;
      emitChange('seminar');
    },
    notify: notifier.configured,
    requireThat,
    campaign,
    inUse: (id) => jobs.has(id),
  });
  function node(job, grant = autonomy.view(job)) {
    const { w, round } = job;
    const s = w.latest,
      m = w.binding.metric;
    return {
      id: w.id,
      experimentId: s.experimentId,
      ...dispatch.brief(job),
      ...(!job.submission && grant && grant.state !== 'revoked' ? { dispatch: undefined } : {}),
      audit: job.submission
        ? {
            mandate: job.submission.mandate,
            planId: job.submission.planId,
            key: job.submission.key,
            approvedAt: job.submission.approvedAt,
            requestedAt: job.submission.requestedAt,
            receipt: job.submission.receipt,
            reason: job.submission.message,
          }
        : undefined,
      code: s.code,
      batchId: w.batch,
      version: s.version,
      round,
      parent: w.parent,
      name: w.seed.goal.target.name,
      status: s.status,
      phase: w.phase,
      paused: w.paused,
      metric: m,
      unit: kernel.outcomeMetrics[m].unit,
      actual: w.reading?.value,
      expected: w.locked?.value,
      tolerance: w.locked?.tolerance,
      delta: kernel.comparisonOf(w).delta,
      steps: s.stepTotal,
      checkedAt: w.checkedAt,
      direction: w.decision,
    };
  }
  function commit(j, kind, title, notify, plan, override) {
    if (!alive()) throw new StationError('服务重启中。', 503);
    const change = autonomy.stage(j, kind, title, notify, override);
    title = change.title;
    notify = change.notify;
    const before = { rev: j.rev, last: j.last, at: j.at };
    if (kind) {
      j.rev++;
      j.last = title;
      j.at = Date.now();
    }
    try {
      store.save(
        j,
        { ...node(j, change.view), autonomy: change.view },
        kind && { kind, title, notify, webhook: notifier.configured },
        plan,
        change.update,
      );
      autonomy.publish(change.update);
    } catch (error) {
      Object.assign(j, before);
      throw error;
    }
    jobs.set(j.w.id, j);
    revision++;
    if (kind) historyVersion = revision;
    emitChange('job');
  }
  function show(j) {
    const w = j.w;
    return {
      ...node(j),
      hasChild: [...jobs.values()].some(
        (x) => x.w.parent === w.id && !x.detached && x.w.phase !== 'archived',
      ),
      autonomy: autonomy.view(j),
      ...dispatch.details(j),
      smiles: w.seed.goal.target.smiles,
      target: w.seed.target,
      unread: store.unread(w.id),
      rev: j.rev,
      at: j.at,
      last: j.last,
      auto: w.auto,
      interval: w.binding.interval,
      goal: w.binding.goal,
      resultState: w.latest.resultState,
      reading: w.reading,
      forecast: w.locked,
      description: kernel.comparisonOf(w).description,
      team: w.team.map(({ profile, ...m }) => m),
      problem: w.problem || j.network,
      summary: j.summary,
      canCompare: !!w.seed.path,
      branch: w.seed.target.branch,
      routeSource: w.seed.goal.routeSource,
      next: active(j) ? j.next : null,
      records: w.latest.steps.slice(0, 50),
      proposal: j.proposal,
      nextTarget: j.nextTarget,
    };
  }
  for (const j of store.load()) {
    jobs.set(j.w.id, j);
    if (j.w.phase === 'archived') continue;
    // Recovery also covers an interruption between withdrawing a parent
    // draft and invalidating all of its dependent tasks.
    if (j.w.parent && !j.detached && jobs.get(j.w.parent)?.nextTarget?.id !== j.w.seed.target.id) {
      j.detached = true;
      halt(j, '上轮方案已失效，请核对本轮实验。');
      continue;
    }
    j.next = 0;
    if (working(j)) {
      if (j.w.team.some((t) => !members.some((m) => m.id === t.id && m.profileId === t.profile))) {
        j.w.phase = 'decision';
        j.w.decision = undefined;
        commit(j, 'decision', '常驻模型配置已变，请重新复盘或指定方向。', 'decision');
      } else if (active(j)) commit(j, 'restart', '服务已恢复，等待重新核对实测后续跑。');
    }
  }
  for (const j of jobs.values()) {
    dispatch.recover(j);
    autonomy.recover(j);
  }
  async function read(id, signal) {
    const res = await bound.request('/__synapse/accs/experiments/' + id + '/monitor', {
      method: 'GET',
      signal,
    });
    if (!res.ok) throw Error('monitor');
    return kernel.validateSnapshot(await res.json(), id);
  }
  function cancel(j) {
    if (worker?.job === j) worker.controller.abort();
  }
  function reset(j) {
    cancel(j);
    dispatch.invalidate(j);
    j.ruling = undefined;
    j.proposal = undefined;
    j.nextTarget = undefined;
    j.summary = undefined;
    j.w.decision = undefined;
    j.w.team = [];
    j.w.mode = 'Auto';
  }
  function invalidateChildren(j) {
    for (const child of jobs.values()) {
      if (child.w.parent !== j.w.id || child.detached || child.w.phase === 'archived') continue;
      child.detached = true;
      halt(child, '上轮依据已修订，已暂停关联的下一轮。核对独立实验后可继续。');
    }
  }
  function halt(j, message) {
    polls.get(j.w.id)?.controller.abort();
    polls.delete(j.w.id);
    verified.delete(j.w.id);
    reset(j);
    Object.assign(j.w, { phase: 'blocked', paused: true, problem: message });
    commit(j, 'invalidated', message, 'blocked', null);
    invalidateChildren(j);
  }
  function receive(j, s) {
    const old = j.w;
    let w;
    try {
      w = kernel.acceptMonitor(old, s);
    } catch (e) {
      halt(j, e.message);
      return;
    }
    j.w = w;
    const recovered = !!j.network;
    j.network = undefined;
    j.failures = 0;
    j.next = Date.now() + w.binding.interval * 1000;
    verified.add(w.id);
    if (w.reading !== old.reading) {
      const first = !old.reading;
      reset(j);
      if (autonomy.get(j)?.state === 'revoked') w.auto = false;
      const phase = w.phase;
      if (phase === 'deviation') w.phase = w.auto && !dispatch.locked(j) ? 'queued' : 'decision';
      const message = w.events.at(-1).message;
      commit(
        j,
        first ? phase : 'corrected',
        message,
        first ? (phase === 'received' ? undefined : phase) : 'corrected',
        null,
      );
      if (!first) invalidateChildren(j);
    } else if (recovered || fingerprint(old.latest) !== fingerprint(s)) {
      const issue = needsAttention(s);
      commit(
        j,
        'monitor',
        (recovered ? '重新连接 · ' : '') +
          s.status +
          ' · ' +
          (issue ? '请检查实验状态与结果接口' : (s.stepTotal ?? '—') + ' 条步骤状态'),
        issue && !needsAttention(old.latest) ? 'blocked' : undefined,
      );
    } else commit(j);
  }
  function poll(j) {
    const id = j.w.id;
    if (polls.has(id)) return polls.get(id).task;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, lifetime.signal, AbortSignal.timeout(75000)]);
    const task = (async () => {
      let s;
      try {
        s = await read(j.w.latest.experimentId, signal);
        // A failed step/results subrequest still produces a 200 monitor
        // response. Freeze the watch until the same observation is readable.
        if (
          j.w.reading &&
          s.resultState === 'unavailable' &&
          s.terminal &&
          s.code === j.w.latest.code &&
          s.version === j.w.latest.version &&
          s.batchId === j.w.batch
        )
          throw Error('ACCS partial outage');
      } catch {
        if (!alive() || controller.signal.aborted || !active(j)) return;
        verified.delete(id);
        cancel(j);
        const first = !j.network;
        j.network = failed;
        j.failures = (j.failures || 0) + 1;
        j.next = Date.now() + Math.min(300, j.w.binding.interval * 2 ** Math.min(6, j.failures - 1)) * 1000;
        const prolonged = j.failures === 3 && autonomy.managed(j);
        commit(
          j,
          prolonged ? 'outage' : first ? 'network' : undefined,
          prolonged ? '连续三次无法核对 ACCS，已暂停自主提交。' : failed,
          first ? 'blocked' : undefined,
        );
        return;
      }
      if (alive() && !controller.signal.aborted && active(j)) receive(j, s);
    })().finally(() => {
      if (polls.get(id)?.controller === controller) polls.delete(id);
    });
    polls.set(id, { task, controller });
    return task;
  }
  async function fresh(j, rev) {
    requireThat(active(j) && rev === j.rev, altered);
    await poll(j);
    requireThat(
      alive() && active(j) && verified.has(j.w.id) && rev === j.rev,
      j.w.problem || j.network || altered,
    );
  }
  async function add({ binding: raw, seed: source, parentId, parentRev, reuseId, initialRoute }) {
    let binding, seed;
    const parent = parentId ? lookup(parentId) : undefined;
    const reuse = reuseId ? lookup(reuseId) : undefined;
    requireThat(
      !reuse || (!parent && reuse.round === 1 && reuse.w.phase !== 'archived' && !reuse.w.problem),
      '原分支已归档或已失效。',
    );
    if (parent) await fresh(parent, parentRev);
    try {
      binding = kernel.validateWatch(raw);
      seed = parent
        ? engine.forNext(store.plan(parentId), parent.w.seed)
        : kernel.normalizeSeed(reuse?.w.seed ?? source);
    } catch {
      throw new StationError('候选或关联记录无效，请重新选取已完成的真实路线。', 400);
    }
    requireThat(seed.target.id === binding.targetId, '候选与实验关联不符。');
    const id = binding.snapshot.experimentId;
    const s = await read(id, lifetime.signal).catch(() => {
      throw new StationError('服务器无法读取该 ACCS 实验。', 502);
    });
    requireThat(
      alive() &&
        (!reuse || reuse.w.phase !== 'archived') &&
        (!binding.snapshot.updatedAt || s.updatedAt >= binding.snapshot.updatedAt) &&
        identity(s) === identity(binding.snapshot),
      '实验状态已变化，请重新读取再绑定。',
    );
    if (parent)
      requireThat(
        !autonomy.managed(parent) &&
          !dispatch.locked(parent) &&
          !parent.submission &&
          ![...jobs.values()].some(
            (t) => t.w.parent === parent.w.id && !t.detached && t.w.phase !== 'archived',
          ) &&
          parent.w.phase === 'draft' &&
          active(parent) &&
          parent.rev === parentRev &&
          parent.w.latest.experimentId !== id,
        '请核对上轮方案，使用独立的新实验 ID。',
      );
    for (const t of jobs.values()) {
      if (
        t.w.phase === 'archived' ||
        t.w.latest.experimentId !== id ||
        t.w.latest.version !== s.version ||
        t.w.binding.metric !== binding.metric
      )
        continue;
      requireThat(s.batchId && t.w.batch && s.batchId !== t.w.batch, '该版本、批次和指标已由服务器跟踪。');
    }
    requireThat(!campaign.owns(id), '该实验已由自主研究项目跟踪。');
    requireThat(dispatch.reserved() < 48, '最多同时值守 48 项。请先归档已完成的任务。');
    if (binding.forecast) binding.forecast.forecastAt = Date.now();
    binding.snapshot = s;
    const verifiedPath =
      (!!parent && !!seed.path) ||
      !!reuse?.checkedPath ||
      (!reuse && !!engine.checkInitialRoute?.(seed, initialRoute));
    const j = enroll(binding, seed, parent, undefined, verifiedPath);
    if (parent?.offerId) {
      parent.offerId = undefined;
      commit(parent, 'manual', '已通过人工绑定接续第 ' + j.round + ' 轮。');
    }
    return { id: j.w.id };
  }
  function attach(parent, snapshot, key) {
    // Review goals and cadence belong to the research. A forecast belongs
    // to a single experiment and must never propagate to another batch.
    const seed = engine.forNext(store.plan(parent.w.id), parent.w.seed);
    const { metric, goal, interval } = parent.w.binding;
    const binding = kernel.validateWatch({
      targetId: seed.target.id,
      metric,
      goal,
      interval,
      auto: autonomy.get(parent)?.state === 'revoked' ? false : parent.w.auto,
      snapshot,
    });
    requireThat(
      !campaign.owns(snapshot.experimentId) &&
        parent.nextTarget?.id === seed.target.id &&
        ![...jobs.values()].some((t) => t.w.latest.experimentId === snapshot.experimentId),
      '关联信息已变化。',
    );
    return enroll(binding, seed, parent, key);
  }
  function enroll(binding, seed, parent, viaKey, checkedPath = !!seed.path) {
    const s = binding.snapshot,
      id = s.experimentId;
    const w = { ...kernel.bindWatch(binding, parent?.w.id), seed };
    const j = {
      w,
      checkedPath,
      viaKey,
      mandateId: viaKey ? parent?.submission?.mandate : undefined,
      round: (parent?.round || 0) + 1,
      next: 0,
      rev: 0,
      previous: parent?.w.team.map((t) => t.profile) || [],
    };
    const issue = needsAttention(s);
    commit(
      j,
      'joined',
      (viaKey ? '回执已核对 · 自动接入 #' : '已接入 #') +
        id +
        ' · ' +
        s.status +
        (issue ? ' · 实测接口待检查' : ''),
      issue ? 'blocked' : undefined,
    );
    receive(j, s);
    return j;
  }
  async function run(j, signal) {
    const checkpoint = () => {
      signal.throwIfAborted();
      requireThat(active(j) && verified.has(j.w.id) && autonomy.mayRun(j), altered);
    };
    try {
      checkpoint();
      if (!j.w.decision) {
        if (!j.w.team.length) {
          j.w.team = teamFor(j.w, members, j.previous);
          requireThat(j.w.team.length, '没有可用的常驻评审成员。');
          j.w.phase = 'reviewing';
          commit(j, 'team', j.w.team.length + ' 名常驻成员开始独立复核');
        }
        const team = j.w.team;
        for (const m of team) {
          if (m.state === 'done') continue;
          m.state = 'active';
          commit(j, 'review', m.id + ' · ' + m.role + ' 正在核对实测');
          const answer = await engine.reflect(
            j.w,
            m,
            models,
            signal,
            [],
            autonomy.managed(j) ? autonomy.get(j).directions : undefined,
          );
          checkpoint();
          Object.assign(m, answer, { state: 'done' });
          commit(j, 'opinion', m.id + ' · ' + kernel.directions[m.choice] + ' · ' + m.text);
        }
        checkpoint();
        if (new Set(team.map((m) => m.choice)).size !== 1 || team.some((m) => m.withheld)) {
          j.w.phase = 'decision';
          commit(j, 'decision', '复盘意见存在分歧或保留，请指定下一轮方向。', 'decision');
          return;
        }
        j.w.decision = team[0].choice;
        j.summary = team.length > 1 ? '独立意见一致' : '单模型建议';
      }
      const direction = j.w.decision;
      j.w.phase = 'planning';
      commit(j, 'planning', j.summary + ' · ' + kernel.directions[direction]);
      const result = await engine.generate(
        j.w,
        direction,
        signal,
        (text) => {
          checkpoint();
          if (j.last !== text) commit(j, 'progress', text);
        },
        bound,
        autonomy.managed(j) ? autonomy.view(j) : undefined,
      );
      checkpoint();
      const target = engine.forNext(result.data, j.w.seed).target;
      await poll(j);
      checkpoint();
      if (dispatch.locked(j)) throw new StationError('请先核对此前的回执。');
      j.submission = undefined;
      j.offerId = submitter.configured && !autonomy.managed(j) ? crypto.randomUUID() : undefined;
      j.proposal = result.summary;
      j.nextTarget = target;
      j.w.phase = 'draft';
      commit(
        j,
        'draft',
        (result.summary.same ? '反应结构未变 · ' : '') +
          result.summary.steps +
          (autonomy.managed(j)
            ? ' 步候选已生成，核对授权与额度'
            : submitter.configured
              ? ' 步方案待审核，确认后提交 ACCS'
              : ' 步评审草稿待核对'),
        submitter.configured ? 'approval' : 'draft',
        result.data,
      );
    } catch (e) {
      if (signal.aborted || !alive()) return;
      for (const m of j.w.team) if (m.state === 'active') m.state = 'error';
      const reason =
        j.w.phase === 'planning'
          ? '本轮未取得通过校验的方案，请核查推理服务或更换方向。'
          : '复盘成员未完成有效回答，请检查连接后重试。';
      j.w.phase = 'decision';
      commit(j, 'decision', reason, 'decision');
    }
  }
  async function action(id, body, authorize = () => true) {
    const { action, rev, direction } = body;
    let j = lookup(id);
    const stopping = ['suspend', 'revoke'].includes(action);
    if (stopping && body.grantId && autonomy.get(j)?.id === body.grantId)
      j = lookup(autonomy.get(j).currentId);
    requireThat((stopping || j.rev === rev) && j.w.phase !== 'archived', altered);
    if (mandateActions.includes(action)) return autonomy.manage(j, body, authorize, dispatch.locked(j));
    const grant = autonomy.managed(j) ? autonomy.get(j) : undefined;
    if (grant) {
      requireThat(
        !['approve', 'withdraw', 'inspect'].includes(action),
        '本实验由研究授权管理。请先撤销授权再逐轮审核。',
      );
      requireThat(action !== 'archive' || grant.state === 'achieved', '请先暂停并撤销自主授权。');
      if (['direct', 'review'].includes(action)) {
        requireThat(!autonomy.gate(j, grant), autonomy.gate(j, grant));
        requireThat(
          authorize() &&
            grant.currentId === id &&
            ['attention', 'active'].includes(grant.state) &&
            !j.detached,
          '请在当前授权末轮处理。',
        );
        requireThat(
          action !== 'direct' || grant.directions.includes(direction),
          '方向超出授权，请先调整范围。',
        );
        requireThat(
          grant.committedCents + grant.roundCents <= grant.budgetCents && grant.usedRounds < grant.maxRounds,
          '预算或轮次已达上限。',
        );
      }
    }
    if (['inspect', 'approve', 'withdraw', 'reconcile'].includes(action))
      return dispatch.action(j, body, authorize);
    if (['archive', 'direct', 'review'].includes(action))
      requireThat(!dispatch.locked(j), '请先核对此前的提交结果。');
    if (action === 'pause' || action === 'archive') {
      if (action === 'archive')
        requireThat(
          ![...jobs.values()].some((t) => t.w.parent === id && !t.detached && t.w.phase !== 'archived'),
          '仍有关联实验在值守，请先归档下一轮。',
        );
      cancel(j);
      polls.get(id)?.controller.abort();
      polls.delete(id);
      verified.delete(id);
      j.w.paused = true;
      if (action === 'archive') {
        j.offerId = undefined;
        j.w.phase = 'archived';
        commit(j, 'archived', '已结束值守，保留历史记录。');
      } else commit(j, 'pause', '已暂停查询与后台研究。');
    } else if (action === 'resume') {
      requireThat(j.w.paused, altered);
      j.w.paused = false;
      j.next = 0;
      if (j.w.phase === 'blocked') j.w.phase = j.w.reading ? 'decision' : 'watching';
      commit(j, 'resume', '恢复值守，正在重新验证。');
      await poll(j);
    } else if (action === 'refresh') {
      requireThat(active(j), '请先恢复跟踪。');
      await poll(j);
    } else if (['plan', 'direct', 'review'].includes(action)) {
      await fresh(j, rev);
      // Two operators can await the same in-flight ACCS read. Compare
      // again inside the synchronous commit turn, after both awaits.
      requireThat(j.rev === rev && active(j) && alive(), altered);
      requireThat(j.w.reading, '尚无可复盘的实测。');
      if (action === 'plan') {
        requireThat(j.w.phase === 'draft' && j.proposal, '当前方案已失效。');
        return { seed: j.w.seed, data: store.plan(id) };
      }
      if (action === 'direct')
        requireThat(
          typeof direction === 'string' &&
            Object.hasOwn(kernel.directions, direction) &&
            (direction !== 'Alternate' || j.w.seed.path),
          '方向无效。',
        );
      requireThat(
        ![...jobs.values()].some((t) => t.w.parent === id && !t.detached && t.w.phase !== 'archived'),
        '已有下一轮值守，请在子任务上继续。',
      );
      if (grant) requireThat(autonomy.get(j) === grant && !autonomy.gate(j, grant) && authorize(), altered);
      const team = j.w.team;
      j.previous = team.map((t) => t.profile);
      reset(j);
      if (action === 'direct') {
        j.w.team = team.filter((m) => m.state === 'done');
        j.w.decision = direction;
        j.w.mode = direction;
        j.summary = '研究者裁决';
        if (grant) j.ruling = { id: grant.id, update: j.w.reading.updateId, direction };
      }
      j.w.phase = 'queued';
      commit(
        j,
        'redirect',
        action === 'direct' ? '已指定 · ' + kernel.directions[direction] : '已要求重新组队复盘',
        undefined,
        null,
        grant ? { ...grant, state: 'active', message: '研究者调整方向，重新核对授权。' } : undefined,
      );
    } else throw new StationError('不支持的值守操作。', 400);
    return { id };
  }
  async function send(item) {
    try {
      await notifier.send(item, AbortSignal.any([lifetime.signal, AbortSignal.timeout(15000)]));
      if (alive()) store.delivered(item.id, true, item.attempts + 1);
    } catch {
      if (alive()) store.delivered(item.id, false, item.attempts + 1);
    } finally {
      sending = false;
      revision++;
      emitChange('notice');
    }
  }
  function tick() {
    if (!alive()) return;
    const list = [...jobs.values()].filter(active).sort((a, b) => a.next - b.next);
    for (const j of list) {
      if (polls.size >= 3 || j.next > Date.now()) break;
      if (!polls.has(j.w.id)) void poll(j);
    }
    for (const j of list) {
      if (
        autonomy.managed(j) &&
        autonomy.mayRun(j) &&
        j.w.phase === 'draft' &&
        !j.submission &&
        verified.has(j.w.id) &&
        !polls.has(j.w.id)
      )
        dispatch.autonomous(j);
    }
    dispatch.tick();
    campaign.tick();
    seminars.tick();
    if (!worker) {
      const job = list.find(
        (j) => working(j) && autonomy.mayRun(j) && verified.has(j.w.id) && !polls.has(j.w.id),
      );
      if (job) {
        const controller = new AbortController();
        worker = { job, controller };
        void run(job, controller.signal).finally(() => {
          worker = undefined;
        });
      }
    }
    if (notifier.configured && !sending) {
      const item = store.next();
      const owner = item && jobs.get(item.watchId);
      // On startup let ACCS invalidate superseded drafts before delivery.
      if (
        item &&
        (item.kind === 'blocked' || verified.has(item.watchId) || !owner || !active(owner) || owner.network)
      ) {
        sending = true;
        void send(item);
      }
    }
  }
  return {
    store,
    campaign,
    seminars,
    add,
    action,
    tick,
    version: currentVersion,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    start() {
      if (!timer) {
        timer = setInterval(tick, 500);
        timer.unref();
        tick();
      }
    },
    info() {
      return {
        ...campaign.info(),
        seminarsEnabled: seminars.enabled,
        models: members.map(({ model, id }) => ({ id, model })),
        roundCents: autonomy.cap,
        submissionEnabled: submitter.configured,
        webhook: notifier.configured,
        unread: store.count(),
      };
    },
    notice({ action, id }) {
      requireThat(typeof id === 'string' && ['ack', 'retry'].includes(action), '通知操作无效。');
      if (action === 'ack') store.ack(id);
      else {
        requireThat(notifier.configured, '未配置通知网关。');
        store.retry(id);
      }
      revision++;
      emitChange('notice');
    },
    state(since, before) {
      const group = epoch + '-' + historyVersion + '-';
      const version = group + revision;
      if (before) return store.history(before);
      if (since === version) return { version };
      return {
        version,
        jobs: [...jobs.values()].map(show),
        campaigns: campaign.list(),
        programs: campaign.programs.list(),
        seminars: seminars.list(),
        ...(since?.startsWith(group) ? { sameHistory: true } : store.history()),
        notices: store.notices(),
        ...this.info(),
      };
    },
    close() {
      if (!alive()) return;
      listeners.clear();
      clearInterval(timer);
      lifetime.abort();
      seminars.close();
      campaign.close();
      worker?.controller.abort();
      models.close();
      store.close();
    },
  };
}
