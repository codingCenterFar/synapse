// A mandate is a single chain, not a permission attached to the model. The
// browser may propose limits but cannot supply a price, history, or receipt.
import { createHash, randomUUID } from 'node:crypto';

const centsLimit = 10_000_000_000;
const number = (n, min, max) => Number.isSafeInteger(n) && n >= min && n <= max;
const choices = ['Evidence', 'Alternate', 'Steps', 'Materials'];
const changed = '授权或实验已变化，请重新核对。';
const deploymentChanged = '创建通道、评审成员或单轮额度已变化，请重新授权。';
const label = {
  authorize: '开启自主研究',
  amend: '更新授权范围',
  continue: '继续自主研究',
  suspend: '暂停自主研究',
  revoke: '撤销自主授权',
};
export const mandateActions = Object.keys(label);
const controls = ['suspend', 'revoke'];
const met = (g, value) =>
  value !== undefined && (g.goal.operator === 'gte' ? value >= g.goal.value : value <= g.goal.value);
const reasonForLimit = (g) =>
  g.usedRounds + g.reservedRounds >= g.maxRounds
    ? '已达新增轮次上限。'
    : g.committedCents + g.reservedCents + g.roundCents > g.budgetCents
      ? '剩余额度不足以预留下一轮。'
      : null;
const signature = (data) => createHash('sha256').update(JSON.stringify(data)).digest('hex');
function limits(settings, j, cap, requireThat) {
  const s = settings ?? {},
    value = s.goal?.value;
  requireThat(
    ['gte', 'lte'].includes(s.goal?.operator) &&
      Number.isFinite(value) &&
      value >= 0 &&
      value <= (['yield', 'purity'].includes(j.w.binding.metric) ? 100 : Number.MAX_SAFE_INTEGER),
    '请核对目标单位和范围。',
  );
  requireThat(
    number(s.budgetCents, cap, centsLimit) && number(s.maxRounds, 1, 47),
    '预算或新增轮次超出范围。',
  );
  requireThat(
    number(s.maxSteps, 1, 12) &&
      number(s.minExact, 0, 100) &&
      number(s.minReviewers, 1, 3) &&
      typeof s.allowSame === 'boolean',
    '请核对步骤、证据和一致评审人数。',
  );
  requireThat(
    Array.isArray(s.directions) &&
      s.directions.length > 0 &&
      s.directions.length <= choices.length &&
      new Set(s.directions).size === s.directions.length &&
      s.directions.every((k) => choices.includes(k)),
    '请明确允许的研究方向。',
  );
  return {
    goal: { operator: s.goal.operator, value },
    budgetCents: s.budgetCents,
    maxRounds: s.maxRounds,
    directions: s.directions,
    maxSteps: s.maxSteps,
    minExact: s.minExact,
    allowSame: s.allowSame,
    minReviewers: s.minReviewers,
  };
}
function tally(g) {
  g.reservedCents = g.committedCents = g.usedRounds = g.reservedRounds = 0;
  for (const entry of g.ledger) {
    if (entry.status === 'committed') {
      g.committedCents += entry.cents;
      g.usedRounds++;
    }
    if (entry.status === 'reserved') {
      g.reservedCents += entry.cents;
      g.reservedRounds++;
    }
  }
}
function publicView(g) {
  if (!g) return;
  const { ledger, identity, target, metric, ...view } = g;
  return view;
}
export function createAutonomy({
  env,
  api,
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
}) {
  const raw = env.SYNAPSE_STATION_ROUND_CAP_CENTS;
  if (
    raw !== undefined &&
    raw !== '' &&
    (!/^[1-9]\d{0,10}$/.test(raw) || !number(Number(raw), 1, centsLimit))
  )
    throw Error('单轮预留上限应为正整数分。');
  const cap = api.configured && raw ? Number(raw) : undefined;
  const identity = signature([
    cap,
    api.identity,
    env.SYNAPSE_ROUTE_API_URL ?? '',
    members.map((m) => [m.id, m.profileId, m.model, m.skills]),
  ]);
  const grants = new Map(store.mandates().map((g) => [g.id, g]));
  function get(j) {
    if (!j.mandateId) return;
    const g = grants.get(j.mandateId);
    if (!g) throw Error('值守任务缺少持久化授权，无法继续。');
    return g;
  }
  const view = (j) => publicView(get(j));
  const managed = (j) => !!j.mandateId && get(j).state !== 'revoked';
  const current = (j, g) => g && j.w.id === g.currentId;
  function gate(j, g) {
    if (!cap || identity !== g.identity || g.roundCents !== cap) return deploymentChanged;
    if (
      g.target !== signature([j.w.seed.goal.target.smiles, j.w.seed.goal.routeSource]) ||
      g.metric !== j.w.binding.metric ||
      j.detached
    )
      return '实验、目标结构或推理来源与授权不符。';
    if (members.length < g.minReviewers) return '独立评审成员不足，请检查模型或调整授权。';
  }
  function mayRun(j) {
    if (!j.mandateId) return true;
    const g = get(j);
    if (g.state === 'revoked') return true;
    return current(j, g) && g.state === 'active' && !gate(j, g);
  }
  function within(j, g, proposal = j.proposal) {
    const issue = gate(j, g);
    if (issue) return issue;
    if (!j.w.reading || met(g, j.w.reading.value)) return '当前实测不需要新一轮。';
    if (
      !proposal ||
      !j.nextTarget ||
      !g.directions.includes(proposal.direction) ||
      proposal.direction !== j.w.decision
    )
      return '下一轮方向超出授权。';
    const team = j.w.team;
    if (
      new Set(team.map((m) => m.profile)).size < g.minReviewers ||
      team.some((m) => m.state !== 'done' || !members.some((a) => a.id === m.id && a.profileId === m.profile))
    )
      return '本轮有效评审人数未达到授权要求。';
    const ruled =
      j.ruling &&
      j.ruling.id === g.id &&
      j.ruling.update === j.w.reading.updateId &&
      j.ruling.direction === proposal.direction;
    if (!ruled && team.some((m) => m.withheld || m.choice !== proposal.direction))
      return '评审意见不一致，需要研究者裁决。';
    if (!number(proposal.steps, 1, g.maxSteps)) return '候选路线步数超过授权上限。';
    if (!g.allowSame && !j.checkedPath) return '原路线缺少可复核的结构，请重新关联完整候选。';
    if (!g.allowSame && proposal.same !== false) return '无法确认与上轮的反应结构不同。';
    if (
      g.minExact &&
      (!number(proposal.total, 1, 12) ||
        !number(proposal.exact, 0, proposal.total) ||
        proposal.total !== proposal.steps ||
        100 * proposal.exact < g.minExact * proposal.total)
    )
      return '结构精确匹配率低于授权下限。';
  }
  // Decide with the authoritative observed metric, even when a prediction
  // was inaccurate in a favorable direction. No prospective result is used.
  function evaluate(j, g) {
    const w = j.w;
    if (w.reading) {
      g.latest = w.reading.value;
      g.baseline ??= w.reading.value;
    }
    if (g.state !== 'active') return;
    if (met(g, w.reading?.value)) {
      g.state = 'achieved';
      w.phase = 'aligned';
      g.message = '实测已达到研究目标，停止新增实验。';
      return;
    }
    const issue = gate(j, g) || (w.reading && reasonForLimit(g));
    if (issue) {
      g.state = 'attention';
      g.message = issue;
      w.phase = 'decision';
      return;
    }
    if (!w.reading) {
      g.message = '等待本轮 ACCS 实测。';
      w.phase = 'watching';
      return;
    }
    if (j.proposal && j.nextTarget && w.phase === 'draft') {
      g.message = '重新核对候选和授权边界。';
      return;
    }
    w.phase = 'queued';
    w.decision = undefined;
    w.team = [];
    w.mode = 'Auto';
    g.message = '目标尚未达到，正在组织独立复盘。';
  }
  function attention(j, message) {
    const prev = get(j);
    if (!prev || prev.state === 'revoked' || (prev.state === 'attention' && prev.message === message)) return;
    const g = { ...prev, state: 'attention', message };
    commit(j, 'scope', message, 'scope', undefined, g);
  }
  // Build an immutable update. The caller publishes it only after the job,
  // journal, notification and mandate have all committed in one transaction.
  function stage(j, kind, title, notify, override) {
    const previous = kind === 'authorize' && override ? undefined : get(j);
    if (!previous && !override) return { title, notify };
    if (previous && kind === 'corrected' && current(j, previous) && j.w.reading) {
      override = {
        ...previous,
        latest: j.w.reading.value,
        ...(previous.anchorId === j.w.id ? { baseline: j.w.reading.value } : {}),
      };
    }
    if (!kind && !override) return { title, notify, view: publicView(previous) };
    const g = structuredClone(override ?? previous),
      d = j.submission;
    let explain = false;
    if (d?.mandate === g.id) {
      let row = g.ledger.find((r) => r.key === d.key);
      if (!row && kind === 'autonomous') {
        requireThat(
          current(j, g) && !reasonForLimit(g) && g.state === 'active' && !g.reservedRounds,
          changed,
        );
        row = { key: d.key, watch: j.w.id, cents: g.roundCents, status: 'reserved', at: d.approvedAt };
        g.ledger.push(row);
      }
      if (row?.status === 'reserved') {
        if (d.receipt) {
          row.status = 'committed';
          row.experimentId = d.receipt.experimentId;
        } else if (d.state === 'rejected' || (d.state === 'invalidated' && !d.requestedAt))
          row.status = 'released';
      }
    }
    tally(g);
    const silence = previous?.state !== 'revoked' || !!d?.mandate;
    if (silence) {
      const incoming = notify;
      notify = undefined;
      if (kind === 'joined') {
        g.currentId = j.w.id;
        if (g.state === 'active') g.message = '新一轮已接入，等待 ACCS 实测。';
      }
      const first = kind === 'deviation' || kind === 'aligned' || kind === 'received';
      if (first && current(j, g)) {
        if (g.state === 'active') {
          evaluate(j, g);
          explain = true;
        } else if (g.state !== 'revoked') {
          if (j.w.reading) {
            g.latest = j.w.reading.value;
            g.baseline ??= g.latest;
          }
          if (j.w.phase === 'queued') j.w.phase = 'deviation';
        }
      }
      if (
        g.state === 'active' &&
        current(j, g) &&
        [
          'team',
          'review',
          'opinion',
          'planning',
          'progress',
          'draft',
          'autonomous',
          'sending',
          'receipt',
        ].includes(kind)
      )
        g.message = title;
      if (
        g.state !== 'revoked' &&
        ([
          'corrected',
          'invalidated',
          'decision',
          'scope',
          'rejected',
          'approval-expired',
          'receipt-invalid',
          'receipt-conflict',
          'receipt-locked',
          'outage',
          'lookup-overdue',
        ].includes(kind) ||
          (kind === 'monitor' && incoming === 'blocked') ||
          (kind === 'joined' && incoming === 'blocked'))
      ) {
        if (g.state !== 'attention') {
          g.state = 'attention';
          g.message = title;
          notify = kind === 'decision' ? 'decision' : 'scope';
        }
        if (kind === 'corrected' && j.w.phase === 'queued') j.w.phase = 'decision';
      }
      if (g.state === 'attention' && previous?.state !== 'attention' && !notify) notify = 'scope';
      if (g.state === 'attention' && override && ['authorize', 'amend', 'continue'].includes(kind))
        notify = 'scope';
      if (kind === 'uncertain' || kind === 'reconcile-wait') {
        if (g.state === 'active') g.message = title;
        if (!api.canLookup && kind === 'uncertain' && g.state !== 'revoked') {
          notify = 'blocked';
          g.state = 'attention';
          g.message = title;
        }
      }
      if (explain || (override && ['authorize', 'amend', 'continue'].includes(kind)))
        title += ' · ' + g.message;
    }
    if (previous && JSON.stringify(g) === JSON.stringify(previous))
      return { title, notify, view: publicView(previous) };
    g.version = (previous?.version ?? 0) + 1;
    g.at = Date.now();
    return { title, notify, view: publicView(g), update: g };
  }
  async function manage(j, body, authorize, locked) {
    const { action, rev, confirmed, settings, grantVersion } = body;
    const prev = get(j);
    const isNew = action === 'authorize';
    requireThat(confirmed === true && authorize() && alive(), '请由审核人确认本次操作。');
    requireThat(
      isNew
        ? !prev
        : current(j, prev) &&
            prev.id === body.grantId &&
            (prev.version === grantVersion || controls.includes(action)) &&
            prev.state !== 'revoked',
      changed,
    );
    if (isNew) {
      requireThat(
        !j.submission &&
          !j.detached &&
          !j.w.paused &&
          ['watching', 'received', 'aligned', 'decision', 'deviation', 'draft'].includes(j.w.phase) &&
          ![...jobs.values()].some((x) => x.w.parent === j.w.id && !x.detached && x.w.phase !== 'archived'),
        '请在有效的末轮实验上授权。',
      );
    }
    if (!controls.includes(action)) {
      requireThat(cap && body.roundCents === cap && api.configured, '单轮额度或 ACCS 通道未配置或已变化。');
      requireThat(
        !locked && prev?.state !== 'achieved' && (action !== 'continue' || prev?.state === 'paused'),
        '当前状态无法修改或继续。',
      );
      await fresh(j, rev);
      requireThat(j.rev === rev && get(j) === prev && authorize() && alive() && active(j), changed);
    }
    const g = prev
      ? structuredClone(prev)
      : {
          id: randomUUID(),
          anchorId: j.w.id,
          currentId: j.w.id,
          metric: j.w.binding.metric,
          target: signature([j.w.seed.goal.target.smiles, j.w.seed.goal.routeSource]),
          ledger: [],
          state: 'active',
        };
    tally(g);
    const next = { ...j, w: { ...j.w, binding: { ...j.w.binding } } };
    let clearPlan = false;
    if (action === 'revoke' || action === 'suspend') {
      requireThat(action === 'revoke' || ['active', 'attention'].includes(g.state), changed);
      g.state = action === 'suspend' ? 'paused' : 'revoked';
      g.message =
        action === 'suspend'
          ? '自主推演和新增提交已暂停，继续监测。'
          : '已撤销后续授权，已提交的企业记录保留。';
      if (j.submission?.state === 'approved' && j.submission.mandate === g.id) {
        const row = g.ledger.find((x) => x.key === j.submission.key);
        if (row) row.status = 'released';
        next.submission = undefined;
      }
      if (['queued', 'planning', 'reviewing'].includes(next.w.phase)) next.w.phase = 'deviation';
      if (action === 'revoke') next.w.auto = false;
    } else {
      if (action !== 'continue') {
        Object.assign(g, limits(settings, j, cap, requireThat));
        requireThat(
          g.budgetCents >= g.committedCents + g.reservedCents &&
            g.maxRounds >= g.usedRounds + g.reservedRounds,
          '不可低于已占用和待确认额度。',
        );
        g.roundCents = cap;
        g.identity = identity;
      }
      requireThat(!gate(j, g), gate(j, g));
      next.mandateId = g.id;
      // A reviewer may have seen a different target or choice set. Never
      // promote that old vote into authority to send under this policy.
      const basis = (x) => [
        x.goal,
        x.identity,
        x.directions,
        x.allowSame,
        x.maxSteps,
        x.minExact,
        x.minReviewers,
      ];
      if (isNew || signature(basis(g)) !== signature(basis(prev))) {
        clearPlan = true;
        next.proposal = undefined;
        next.nextTarget = undefined;
        next.offerId = undefined;
        next.ruling = undefined;
        next.w.team = [];
        next.w.mode = 'Auto';
        next.w.decision = undefined;
        if (next.w.reading) next.w.phase = 'deviation';
      }
      next.w.auto = true;
      next.w.binding.goal = g.goal;
      if (action === 'continue' || g.state !== 'paused') g.state = 'active';
      if (next.submission && ['invalidated', 'rejected', 'withdrawn'].includes(next.submission.state)) {
        next.submission = undefined;
        next.proposal = undefined;
        next.nextTarget = undefined;
      }
      evaluate(next, g);
    }
    commit(next, action, label[action], undefined, clearPlan ? null : undefined, g);
    cancel(j);
    // Keep the original object as the single identity for in-flight polling
    // and receipt reconciliation; discard any unsent authorization on stop.
    Object.assign(j, next);
    jobs.set(j.w.id, j);
    return { id: j.w.id };
  }
  function planReason(j) {
    const g = get(j);
    if (!g || g.state !== 'active' || !current(j, g)) return changed;
    return reasonForLimit(g) || within(j, g);
  }
  function canSend(j, d) {
    if (!d.mandate) return !managed(j);
    const g = get(j);
    return (
      g?.id === d.mandate &&
      current(j, g) &&
      g.state === 'active' &&
      !within(j, g) &&
      !met(g, j.w.reading?.value) &&
      g.usedRounds + g.reservedRounds <= g.maxRounds &&
      g.committedCents + g.reservedCents <= g.budgetCents &&
      g.ledger.some((x) => x.key === d.key && x.watch === j.w.id && x.status === 'reserved')
    );
  }
  return {
    cap,
    get,
    view,
    managed,
    stage,
    manage,
    attention,
    mayRun,
    gate,
    planReason,
    canSend,
    publish(g) {
      if (g) grants.set(g.id, g);
    },
    recover(j) {
      const g = get(j);
      if (g && current(j, g) && g.state === 'active' && gate(j, g)) attention(j, gate(j, g));
    },
  };
}
