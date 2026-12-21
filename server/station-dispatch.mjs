// There is one writer per station directory. All transitions go through the
// same SQLite save as the watch and its time line. No transport call is made
// before the 'sending' checkpoint has committed.
import { createHash, randomUUID } from 'node:crypto';

const outstanding = (d) => d && ['approved', 'sending', 'uncertain', 'verifying'].includes(d.state);
const available = (j) => j.w.phase === 'draft' && !!j.proposal && !!j.nextTarget;
const invalid = '审核依据已变化，请重新打开最新方案。';
const awaitingReceipt = '提交结果未确认，保留原请求号，只查询回执，不会重复创建。';
function project(j, engine, plan, identity) {
  const w = j.w,
    s = w.latest,
    reading = w.reading;
  const content = engine.submission(plan, w.seed);
  const origin = {
    experiment_id: s.experimentId,
    code: s.code,
    current_version: s.version,
    batch_id: w.batch,
    record_id: reading.recordId,
    update_id: reading.updateId,
  };
  const body = { ...content, origin, round: j.round + 1 };
  const parent = {
    experimentId: s.experimentId,
    code: s.code,
    version: s.version,
    batchId: w.batch,
    recordId: reading.recordId,
    updateId: reading.updateId,
    metric: w.binding.metric,
    actual: reading.value,
    unit: reading.unit,
    expected: w.locked?.value,
    delta: engine.comparisonOf(w).delta,
  };
  const details = {
    id: w.id,
    planId: content.plan_id,
    name: content.name,
    smiles: content.target.smiles,
    round: body.round,
    parent,
    proposal: j.proposal,
    steps: content.steps,
    auto: w.auto,
    interval: w.binding.interval,
    goal: w.binding.goal,
  };
  const fingerprint = createHash('sha256')
    .update(JSON.stringify([identity, body, details, w.locked, reading, j.nextTarget.id]))
    .digest('hex');
  return { body, review: { ...details, rev: j.rev, fingerprint } };
}
export function dispatchQueue({
  campaignSlots = () => 0,
  autonomy,
  api,
  store,
  engine,
  jobs,
  save,
  requireThat,
  fresh,
  poll,
  read,
  attach,
  active,
  verified,
  signal,
}) {
  let running = false;
  const hasChild = (j) =>
    [...jobs.values()].some((c) => c.w.parent === j.w.id && !c.detached && c.w.phase !== 'archived');
  const reserved = () =>
    campaignSlots() +
    [...jobs.values()]
      .filter((j) => j.w.phase !== 'archived')
      .reduce((n, j) => n + 1 + Number(!!outstanding(j.submission)), 0);
  // A verified child is not enough: any outstanding correction to a
  // preceding round would invalidate the proposed write. Resolve from the
  // root and re-check the whole chain after crossing every async boundary.
  function ancestors(j) {
    const result = [],
      seen = new Set([j.w.id]);
    let current = j;
    while (current.w.parent && !current.detached) {
      const parent = jobs.get(current.w.parent);
      if (
        !parent ||
        seen.has(parent.w.id) ||
        !available(parent) ||
        parent.nextTarget.id !== current.w.seed.target.id ||
        !active(parent) ||
        parent.network
      )
        return;
      result.unshift(parent);
      seen.add(parent.w.id);
      current = parent;
    }
    return result;
  }
  function confirmed(j) {
    return active(j) && verified.has(j.w.id) && ancestors(j)?.every((a) => verified.has(a.w.id));
  }
  async function refreshLine(j) {
    const chain = ancestors(j);
    if (!chain) return false;
    for (const a of chain) {
      if (signal.aborted || !active(a) || !active(j)) return false;
      await poll(a);
      if (!verified.has(a.w.id)) return false;
    }
    return !!ancestors(j);
  }
  function state(j) {
    const d = j.submission;
    if (d) return d.state;
    if (api.configured && available(j) && !hasChild(j)) return 'pending';
  }
  function brief(j) {
    const d = j.submission;
    return { dispatch: state(j), linkedId: d?.state === 'linked' ? d.receipt.experimentId : undefined };
  }
  function details(j) {
    const d = j.submission;
    return {
      offerId: j.offerId,
      submission: d && {
        mandate: d.mandate,
        key: d.key,
        approvedAt: d.approvedAt,
        requestedAt: d.requestedAt,
        receipt: d.receipt,
        childId: d.childId,
        message:
          ['approved', 'verifying'].includes(d.state) && !ancestors(j)
            ? '上轮已暂停或连接中断，恢复核对后继续。'
            : d.message,
        voided: d.voided,
        canCheck:
          api.configured &&
          api.identity === d.identity &&
          (d.state === 'verifying' || (d.state === 'uncertain' && api.canLookup)),
        nextCheck: d.nextCheck,
      },
    };
  }
  function change(j, next, kind, title, notify) {
    const old = j.submission;
    j.submission = next;
    try {
      save(j, kind, title, notify);
    } catch (e) {
      j.submission = old;
      throw e;
    }
  }
  function recover(j) {
    const d = j.submission;
    if (!d || !outstanding(d)) return;
    const linked = [...jobs.values()].find((child) => child.w.parent === j.w.id && child.viaKey === d.key);
    if (linked && d.receipt) {
      complete(j, d, linked);
      return;
    }
    if (d.state === 'sending') {
      change(
        j,
        { ...d, state: 'uncertain', message: awaitingReceipt, nextCheck: 0 },
        'uncertain',
        awaitingReceipt,
        'blocked',
      );
    }
    if (!api.configured || api.identity !== d.identity) {
      if (d.state === 'approved')
        change(
          j,
          { ...d, state: 'invalidated', message: '创建服务配置已变，原审核作废。' },
          'approval-expired',
          '创建服务配置已变，原审核作废。',
          'blocked',
        );
      else if (!j.submission.offline)
        change(
          j,
          { ...j.submission, offline: true, message: '原创建服务已停用或变更，请恢复原配置核对回执。' },
          'receipt-locked',
          '原创建服务不可用，已停止自动接续。',
          'blocked',
        );
    } else if (j.submission.offline) {
      change(
        j,
        { ...j.submission, offline: false, nextCheck: 0, message: '原服务已恢复，正在核对回执。' },
        'receipt-restored',
        '正在核对原始回执。',
      );
    }
  }
  function invalidate(j) {
    const d = j.submission;
    j.offerId = undefined;
    if (!d) return;
    if (d.state === 'sending' || d.state === 'uncertain') {
      d.voided = true;
      return;
    }
    if (['approved', 'verifying', 'linked'].includes(d.state)) {
      j.submission = {
        ...d,
        state: 'invalidated',
        voided: true,
        message: d.receipt
          ? '依据已失效。请在 ACCS 核对原草稿，系统不会删除企业记录。'
          : '旧审核已撤销，未提交。',
      };
    }
  }
  function current(j) {
    requireThat(api.configured, '尚未启用 ACCS 草稿创建服务。');
    requireThat(available(j) && j.w.reading && state(j) === 'pending', invalid);
    try {
      const result = project(j, engine, store.plan(j.w.id), api.identity);
      api.validate?.({ key: randomUUID(), body: result.body });
      return result;
    } catch {
      requireThat(false, '未能核对原始候选和结构，请重新生成方案。');
    }
  }
  async function action(j, body, authorize) {
    const { action, rev, fingerprint } = body;
    if (action === 'reconcile') {
      requireThat(
        (active(j) || j.submission?.voided) && details(j).submission?.canCheck,
        '当前无法核对回执。',
      );
      j.submission.nextCheck = 0;
      save(j);
      return { id: j.w.id };
    }
    requireThat(state(j) === 'pending', invalid);
    if (action === 'approve') requireThat(await refreshLine(j), '上轮暂停、不可用或已更正，暂时不能提交。');
    await fresh(j, rev);
    requireThat(j.rev === rev && active(j) && authorize(), invalid);
    const { review } = current(j);
    if (action === 'inspect') return review;
    requireThat(fingerprint === review.fingerprint && body.planId === review.planId, invalid);
    const next = { planId: review.planId, fingerprint, identity: api.identity };
    if (action === 'withdraw') {
      change(j, { ...next, state: 'withdrawn' }, 'withdrawn', '研究者已退回草稿，等待调整方向。');
    } else {
      requireThat(action === 'approve' && body.confirmed === true, '确认审核后才能提交草稿。');
      requireThat(confirmed(j), '关联轮次发生变化，请重新核对。');
      requireThat(reserved() < 48, '值守名额已满，请先归档已完成任务。');
      change(
        j,
        { ...next, state: 'approved', key: randomUUID(), approvedAt: Date.now() },
        'approved',
        '研究者已核对方案，排队创建下一轮 ACCS 草稿。',
      );
    }
    return { id: j.w.id };
  }
  // Only the scheduler can enter here; no model or browser constructs a
  // submission. The ledger reserves a round in the same SQLite transaction.
  function autonomous(j) {
    const issue = autonomy.planReason(j);
    if (issue || reserved() >= 48) {
      autonomy.attention(j, issue || '值守名额不足，已暂停新增草稿。');
      return;
    }
    let review;
    try {
      review = current(j).review;
    } catch {
      autonomy.attention(j, '无法核对服务端候选或创建通道，请检查。');
      return;
    }
    const g = autonomy.get(j);
    change(
      j,
      {
        mandate: g.id,
        planId: review.planId,
        fingerprint: review.fingerprint,
        identity: api.identity,
        state: 'approved',
        key: randomUUID(),
        approvedAt: Date.now(),
      },
      'autonomous',
      '授权范围内 · 已预留 ' + (g.roundCents / 100).toFixed(2) + ' 元，准备提交第 ' + review.round + ' 轮。',
    );
  }
  function complete(j, d, child) {
    const message = '已接续第 ' + child.round + ' 轮 · ACCS #' + d.receipt.experimentId;
    change(
      j,
      { ...d, state: 'linked', childId: child.w.id, message, nextCheck: undefined },
      'linked',
      message,
      'linked',
    );
  }
  function retry(j, d, message) {
    const attempts = (d.attempts ?? 0) + 1;
    const nextCheck = Date.now() + Math.min(300000, 5000 * 2 ** Math.min(6, attempts - 1));
    const first = !d.attempts;
    change(
      j,
      { ...d, attempts, nextCheck, message },
      d.mandate && attempts === 3 ? 'lookup-overdue' : first ? 'reconcile-wait' : undefined,
      d.mandate && attempts === 3 ? '三次无法核对回执，已停止新增提交，保留原始预留并继续查询。' : message,
      first ? 'blocked' : undefined,
    );
  }
  function received(j, d, receipt) {
    if (d.voided || !available(j)) {
      const message = '原依据已失效，ACCS 已返回 #' + receipt.experimentId + '，请人工核对。';
      change(j, { ...d, receipt, state: 'invalidated', message }, 'receipt-invalid', message, 'blocked');
      return;
    }
    const message = '收到 ACCS #' + receipt.experimentId + ' · 正在复核编码、版本与关联。';
    change(j, { ...d, receipt, state: 'verifying', attempts: 0, nextCheck: 0, message }, 'receipt', message);
  }
  async function advance(j) {
    const d = j.submission;
    const same = () => !signal.aborted && j.submission === d;
    if (d.state === 'approved') {
      if (!(await refreshLine(j)) || !same() || !active(j)) return;
      await poll(j);
      if (!same() || !confirmed(j)) return;
      let projected;
      try {
        projected = project(j, engine, store.plan(j.w.id), api.identity);
      } catch {
        /* fail closed */
      }
      if (
        !available(j) ||
        d.fingerprint !== projected?.review.fingerprint ||
        hasChild(j) ||
        !autonomy.canSend(j, d)
      ) {
        change(j, { ...d, state: 'invalidated', message: invalid }, 'approval-expired', invalid, 'blocked');
        return;
      }
      const sending = { ...d, state: 'sending', requestedAt: Date.now() };
      change(j, sending, 'sending', '已锁定审核版本，正在提交 ACCS 草稿。');
      let receipt;
      try {
        receipt = await api.create({ key: d.key, body: projected.body }, signal);
      } catch (e) {
        if (signal.aborted || j.submission !== sending) return;
        const rejected = e?.rejected === true;
        const message = rejected ? '网关明确拒绝创建。请核对配置与草稿，重新评审。' : awaitingReceipt;
        change(
          j,
          {
            ...sending,
            state: rejected ? 'rejected' : 'uncertain',
            message,
            nextCheck: Date.now() + 5000,
            attempts: 1,
          },
          rejected ? 'rejected' : 'uncertain',
          message,
          'blocked',
        );
        return;
      }
      if (!signal.aborted && j.submission === sending) received(j, sending, receipt);
      return;
    }
    if (d.state === 'uncertain') {
      let receipt;
      try {
        receipt = await api.lookup(d.key, signal);
      } catch (e) {
        if (!same()) return;
        if (e?.rejected === true) {
          const message = '回执确认请求已被拒绝，请重新评审。';
          change(j, { ...d, state: 'rejected', message }, 'rejected', message, 'blocked');
        } else retry(j, d, awaitingReceipt);
        return;
      }
      if (same()) received(j, d, receipt);
      return;
    }
    if (d.state === 'verifying') {
      const existing = [...jobs.values()].find((c) => c.w.parent === j.w.id && c.viaKey === d.key);
      if (existing) {
        complete(j, d, existing);
        return;
      }
      const { experimentId, code, version } = d.receipt;
      let snapshot;
      try {
        snapshot = await read(experimentId, signal);
      } catch {
        if (same()) retry(j, d, '已收到编号，详情暂不可读。自动重查，不重复提交。');
        return;
      }
      if (!same() || !active(j)) return;
      if (
        snapshot.code !== code ||
        snapshot.version !== version ||
        snapshot.experimentId !== experimentId ||
        snapshot.resultState === 'mismatch' ||
        [...jobs.values()].some((t) => t.w.latest.experimentId === experimentId)
      ) {
        const message = '回执与企业详情不一致或编号已存在。已阻止自动关联，请核对。';
        change(j, { ...d, state: 'invalidated', message }, 'receipt-conflict', message, 'blocked');
        return;
      }
      if (!(await refreshLine(j)) || !same() || !active(j)) return;
      await poll(j);
      if (!same() || !confirmed(j)) return;
      if (!available(j) || d.voided || hasChild(j)) {
        change(j, { ...d, state: 'invalidated', message: invalid }, 'receipt-invalid', invalid, 'blocked');
        return;
      }
      let child;
      try {
        child = attach(j, snapshot, d.key);
      } catch {
        const message = '回执已保留，关联校验未通过，请核对 ACCS 和原方案。';
        change(j, { ...d, state: 'invalidated', message }, 'receipt-conflict', message, 'blocked');
        return;
      }
      complete(j, d, child);
    }
  }
  function tick() {
    if (running || !api.configured || signal.aborted) return;
    const job = [...jobs.values()].find((j) => {
      const d = j.submission;
      return (
        outstanding(d) &&
        !d.offline &&
        api.identity === d.identity &&
        d.state !== 'sending' &&
        (d.state === 'uncertain' ? api.canLookup && (d.voided || active(j)) : confirmed(j)) &&
        (!d.nextCheck || d.nextCheck <= Date.now())
      );
    });
    if (job) {
      running = true;
      void advance(job)
        .catch(() => {
          if (signal.aborted) return;
          // If the checkpoint survived but persisting the response failed,
          // we must never enter create() again. The persisted 'sending' state
          // enforces the same policy after a process restart.
          const d = job.submission;
          if (!d) return;
          if (d.state === 'sending') {
            d.state = 'uncertain';
            d.message = awaitingReceipt;
          }
          d.nextCheck = Date.now() + 15000;
          console.error('值守提交状态保存失败，请核对数据目录和原请求回执。');
        })
        .finally(() => {
          running = false;
        });
    }
  }
  return {
    autonomous,
    recover,
    state,
    brief,
    details,
    action,
    tick,
    invalidate,
    reserved,
    locked: (j) => !!outstanding(j.submission),
  };
}
