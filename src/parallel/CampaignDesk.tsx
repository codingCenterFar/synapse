import { campaignIntervention } from './campaign-intent';
import { useLayoutEffect, type MutableRefObject, useEffect, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Check,
  CircleAlert,
  Flag,
  FlaskConical,
  GitBranch,
  History,
  MessagesSquare,
  Pause,
  Play,
  SlidersHorizontal,
  Square,
  Users,
  Wallet,
} from 'lucide-react';
import { Modal } from '../components/ui/Modal';
import { useAssistant } from '../assistant/bridge';
import { CampaignSpace } from './CampaignSpace';
import type { Campaign, BranchStage, CampaignStatus } from './campaign-types';
import { directions, type Direction } from './loop-types';
import { outcomeMetrics } from './outcome-data';
import { timestamp } from './spatial-station';
import './campaign-desk.css';

const money = (c: number) => '¥' + (c / 100).toLocaleString('zh-CN', { maximumFractionDigits: 2 });
const phases: Record<CampaignStatus, string> = {
  planning: '组建团队',
  exploring: '探索路线',
  tracking: '实验跟踪',
  reviewing: '复盘分配',
  attention: '等待介入',
  paused: '已暂停',
  stopped: '已终止',
  achieved: '目标达成',
};
const stage: Record<BranchStage, string> = {
  candidate: '候选',
  reserved: '已预留',
  sending: '提交中',
  uncertain: '待对账',
  verifying: '核验中',
  tracking: '跟踪中',
  measured: '已测量',
  advanced: '已衍生',
  retired: '已淘汰',
  blocked: '待核对',
  winner: '已达标',
};
type Intervention = 'pause' | 'resume' | 'resolve' | 'stop' | 'budget' | 'retire' | 'prioritize';
const titles = {
  pause: '暂停项目',
  resume: '继续项目',
  resolve: '裁决方向',
  stop: '终止项目',
  budget: '调整预算',
  retire: '淘汰分支',
  prioritize: '优先衍生',
};
export interface CampaignAction {
  action: string;
  branchId?: string;
  maxRounds?: number;
  direction?: Direction;
  budgetCents?: number;
}
interface Props {
  project: Campaign;
  control: MutableRefObject<(text: string) => boolean>;
  disabled: boolean;
  reviewer: boolean;
  send: (id: string, rev: number, cmd: CampaignAction) => void;
}
export function campaignBrief(p: Campaign) {
  const focus = p.branches.map((b) =>
    [
      b.id,
      b.parent ? '来自 ' + b.parent : '首轮',
      directions[b.direction],
      stage[b.stage],
      b.experimentId ? '#' + b.experimentId : '',
      b.actual !== undefined ? b.actual + p.unit : '',
      b.reason,
    ]
      .filter(Boolean)
      .join(' · '),
  );
  return [
    p.target.name + ' · 第 ' + p.round + ' 代 · ' + phases[p.state],
    p.title,
    '已占用 ' +
      money(p.committedCents) +
      '，预留 ' +
      money(p.reservedCents) +
      '，剩余 ' +
      money(p.budgetCents - p.committedCents - p.reservedCents),
    ...focus,
    ...p.team.map((m) => m.role + ' · ' + m.model + ' · ' + (m.opinion || '待提交意见')),
  ].join('\n');
}
export function CampaignDesk({ project: p, disabled, reviewer, send, control }: Props) {
  const [picked, pick] = useState<string>(),
    [cursor, seek] = useState<string>();
  const [message, setMessage] = useState('');
  const [direction, choose] = useState<Direction>('Evidence');
  const [request, ask] = useState<{ action: Intervention; rev: number; branchId?: string }>();
  const [budget, edit] = useState(''),
    [rounds, limit] = useState(1);
  const latest = p.frames.length - 1;
  const index = cursor ? p.frames.findIndex((f) => f.id === cursor) : latest;
  const frame = p.frames[index] ?? p.frames[latest];
  const history = index !== latest;
  const b =
    frame.branches.find((n) => n.id === picked) ??
    frame.branches.find((n) => n.stage === 'winner') ??
    frame.branches.filter((n) => n.round === frame.round).at(-1) ??
    frame.branches.at(-1);
  const busy = disabled || !reviewer || history;
  const terminal = p.state === 'stopped' || p.state === 'achieved';
  const paused = p.state === 'paused' || p.state === 'attention';
  const canResume =
    p.state === 'paused' ||
    (p.state === 'attention' && ['budget', 'limit', 'capacity', 'service', 'models'].includes(p.issue ?? ''));
  const fork = !!(
    b &&
    b.round === p.round &&
    ['tracking', 'measured', 'candidate', 'reserved'].includes(b.stage)
  );
  const ids = frame.branches.filter((x) => x.allocationCents > 0);
  const used = frame.committedCents,
    held = frame.reservedCents;
  const total = frame.budgetCents ?? p.budgetCents;
  const available = total - used - held;
  const target =
    outcomeMetrics[p.metric].label + (p.goal.operator === 'gte' ? ' ≥ ' : ' ≤ ') + p.goal.value + p.unit;
  const amount = /^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(budget) ? Math.round(Number(budget) * 100) : 0;
  const min = used + held + p.roundCents * p.branches.filter((x) => x.stage === 'candidate').length;
  const wrong = amount < Math.max(min, p.roundCents) || amount > 1e10;
  const stale = request && request.rev !== p.rev;
  function prompt(action: Intervention) {
    ask({ action, rev: p.rev, branchId: b?.id });
    edit(String(p.budgetCents / 100));
    limit(p.maxRounds);
  }
  useLayoutEffect(() => {
    control.current = (text) => {
      const command = campaignIntervention(text);
      if (!command) return false;
      const key = 'branchId' in command ? command.branchId : undefined;
      const chosen = key ? waveBranch(key) : undefined;
      if (
        busy ||
        terminal ||
        request ||
        (key && !chosen) ||
        (command.action === 'resume' && !canResume) ||
        (command.action === 'pause' && paused)
      ) {
        setMessage('无法执行该操作，请核对当前代、分支状态、实时模式和权限。');
        return true;
      }
      if (key) pick(key);
      ask({ action: command.action, rev: p.rev, branchId: key });
      edit(command.amount ?? String(p.budgetCents / 100));
      limit(p.maxRounds);
      return true;
    };
    function waveBranch(id: string) {
      return frame.branches.find(
        (x) =>
          x.id === id &&
          x.round === p.round &&
          ['tracking', 'measured', 'candidate', 'reserved'].includes(x.stage),
      );
    }
    return () => {
      control.current = () => false;
    };
  });
  useEffect(() => {
    if (cursor && index < 0) seek(undefined);
  }, [cursor, index]);
  return (
    <div className="sv-grid cp-grid">
      <div className="ps-visual">
        <div className="ps-stage">
          <CampaignSpace
            campaign={p}
            index={Math.max(0, index)}
            selected={b?.id}
            onSelect={pick}
            onIndex={(i) => {
              seek(i === latest ? undefined : p.frames[i]?.id);
              pick(undefined);
            }}
          />
        </div>
        <footer className="sv-bottom">
          <span>
            <FlaskConical size={14} />
            {p.source === 'local' ? '本机推理' : '内网推理'}
          </span>
          <span>ACCS · 仅评审草稿</span>
          <button className="sv-link" onClick={() => useAssistant.getState().show()}>
            <MessagesSquare size={14} />
            问助理
          </button>
        </footer>
      </div>
      <aside className="sv-aside cp-inspector" aria-label="项目详情">
        {message && (
          <button className="sv-link" onClick={() => setMessage('')}>
            {message} ×
          </button>
        )}
        <div className="cp-summary" data-state={frame.state}>
          <div className="sv-line">
            <b className="sv-led">{history ? '历史快照' : phases[frame.state]}</b>
            <small>
              第 {frame.round} / {frame.maxRounds ?? p.maxRounds} 代
            </small>
          </div>
          <h2>{p.target.name}</h2>
          <strong>
            <Flag size={13} />
            {target}
          </strong>
          <p role="status">{frame.title}</p>
        </div>
        {history ? (
          <button
            className="ps-button"
            onClick={() => {
              seek(undefined);
              pick(undefined);
            }}
          >
            <History size={14} />
            回到项目最新进展
          </button>
        ) : (
          !terminal &&
          reviewer && (
            <div className="sv-row cp-controls">
              {(!paused || canResume) && (
                <button
                  className="ps-button"
                  disabled={busy}
                  onClick={() => send(p.id, p.rev, { action: paused ? 'resume' : 'pause' })}
                >
                  {paused ? <Play size={13} /> : <Pause size={13} />}
                  {paused ? '继续项目' : '暂停项目'}
                </button>
              )}
              <button className="ps-button" onClick={() => prompt('budget')} disabled={busy}>
                <SlidersHorizontal size={13} />
                调整预算
              </button>
              <button
                className="ps-button"
                aria-label="终止项目"
                title="终止项目"
                disabled={busy}
                onClick={() => prompt('stop')}
              >
                <Square size={13} />
              </button>
            </div>
          )
        )}
        {!history && p.state === 'attention' && (
          <section className="cp-alert">
            <b>
              <CircleAlert size={15} />
              需要你介入
            </b>
            {['conflict', 'routes'].includes(p.issue ?? '') ? (
              <>
                <select
                  aria-label="指定探索方向"
                  value={direction}
                  onChange={(e) => choose(e.target.value as Direction)}
                >
                  {(Object.keys(directions) as Direction[]).map((k) => (
                    <option key={k} value={k}>
                      {directions[k]}
                    </option>
                  ))}
                </select>
                <button className="ps-button ps-primary" disabled={busy} onClick={() => prompt('resolve')}>
                  裁决方向
                </button>
              </>
            ) : (
              <p>
                {p.issue === 'budget' || p.issue === 'limit'
                  ? '可调整授权上限后继续，或终止本项目。'
                  : '请先核对原始记录。未确认的回执只查询，不重发。'}
              </p>
            )}
          </section>
        )}
        <section className="cp-wallet">
          <div className="sv-line">
            <b>
              <Wallet size={15} />
              项目共享预算
            </b>
            <small>{money(total)}</small>
          </div>
          <div className="cp-money">
            <strong>{money(available)}</strong>
            <small>可分配 · 每份 {money(p.roundCents)}</small>
          </div>
          <div className="cp-bar" aria-label="共享额度占用">
            {ids.map((x) => (
              <button
                key={x.id}
                type="button"
                onClick={() => pick(x.id)}
                title={x.id + ' · ' + money(x.allocationCents)}
                aria-label={'定位 ' + x.id + ' 的预算'}
                style={{ width: (x.allocationCents / total) * 100 + '%' }}
                data-held={['reserved', 'sending', 'uncertain'].includes(x.stage)}
                data-focus={x.id === b?.id}
              />
            ))}
          </div>
          <div className="sv-line">
            <small>已用 {money(used)}</small>
            <small>待核对 {money(held)}</small>
          </div>
        </section>
        {b && (
          <section className="cp-branch" data-stage={b.stage}>
            <div className="sv-line">
              <b>
                <GitBranch size={15} />
                {b.id} · {stage[b.stage]}
              </b>
              <small>{b.experimentId ? 'ACCS #' + b.experimentId : '未关联编号'}</small>
            </div>
            <strong>{b.title}</strong>
            <div className="cp-metrics">
              <span>
                实测<b>{b.actual === undefined ? '—' : b.actual + p.unit}</b>
              </span>
              <span>
                精确匹配
                <b>
                  {b.exact}/{b.steps} 步
                </b>
              </span>
              <span>
                额度<b>{money(b.allocationCents)}</b>
              </span>
            </div>
            <p>{b.reason}</p>
            {b.parent && (
              <p className="cp-link-summary">
                承接 {b.parent} · {frame.branches.find((x) => x.id === b.parent)?.actual}
                {p.unit}
                {b.actual === undefined ? '' : ' → ' + b.actual + p.unit}
                {b.shared === undefined ? '' : ' · 共有 ' + b.shared + ' 个非目标结构'}
              </p>
            )}
            <div className="sv-line">
              <small>
                {b.member} · {directions[b.direction]}
              </small>
              {b.parent && (
                <button className="sv-link" onClick={() => pick(b.parent)}>
                  上游 {b.parent}
                </button>
              )}
            </div>
            {b.status && (
              <small>
                {b.code} · {b.status}
              </small>
            )}
            {b.requestKey && (
              <details>
                <summary>创建回执记录</summary>
                <p>原请求号 {b.requestKey}</p>
                <p>{b.experimentId ? 'ACCS #' + b.experimentId : '尚未取得有效回执'}</p>
              </details>
            )}
            {!history && (
              <div className="sv-row">
                <button
                  className="ps-button"
                  disabled={disabled}
                  onClick={() => send(p.id, p.rev, { action: 'plan', branchId: b.id })}
                >
                  查看草稿
                  <ArrowUpRight size={13} />
                </button>
                {reviewer && !terminal && fork && (
                  <>
                    <button
                      className="ps-button"
                      disabled={busy || p.priority === b.id}
                      onClick={() => prompt('prioritize')}
                    >
                      {p.priority === b.id ? '已优先' : '优先衍生'}
                    </button>
                    <button className="sv-link" disabled={busy} onClick={() => prompt('retire')}>
                      <ArrowDownRight size={14} />
                      淘汰
                    </button>
                  </>
                )}
              </div>
            )}
          </section>
        )}
        <section className="cp-members">
          <div className="sv-line">
            <b>
              <Users size={15} />
              本代评审团队
            </b>
            <small>{frame.team.length} 位成员</small>
          </div>
          {frame.team.map((m) => (
            <details key={m.id}>
              <summary>
                <b>{m.id}</b> {m.role} <span>{m.choice ? directions[m.choice] : '研判中'}</span>
              </summary>
              <p>
                {m.model} · {m.opinion || '等待独立意见'}
              </p>
            </details>
          ))}
        </section>
        <small>
          更新于 {timestamp(frame.at)} · {p.id.slice(0, 8).toUpperCase()} · 额度按单份上限计算
        </small>
      </aside>
      {request && (
        <Modal
          open
          title={titles[request.action]}
          onClose={() => ask(undefined)}
          className="ps-dialog sv-confirm cp-confirm"
        >
          {request.action === 'budget' ? (
            <>
              <label>
                总预算（元）
                <input
                  value={budget}
                  onChange={(e) => edit(e.target.value)}
                  inputMode="decimal"
                  aria-label="新的项目总预算"
                />
              </label>
              <label>
                最大代数
                <select
                  aria-label="新的最大代数"
                  value={rounds}
                  onChange={(e) => limit(Number(e.target.value))}
                >
                  {Array.from({ length: 9 - p.round }, (_, i) => (
                    <option key={i} value={i + p.round}>
                      {i + p.round} 代
                    </option>
                  ))}
                </select>
              </label>
              <p>
                已用和本轮所需合计 {money(min)}。调整不会清空已用额度。
                {paused ? '项目仍会暂停，需手动继续。' : ''}
              </p>
              {wrong && <p role="alert">请填写符合限额的金额，最多两位小数。</p>}
            </>
          ) : (
            <p>
              {request.action === 'pause'
                ? '暂停本项目的探索与新提交，保留已有实验和预算。'
                : request.action === 'resume'
                  ? '按现有授权继续研究，额度内可自动提交新草稿。'
                  : request.action === 'resolve'
                    ? '将以「' + directions[direction] + '」继续探索，按原预算自动建稿。'
                    : request.action === 'stop'
                      ? '停止探索和后续提交。已发出的草稿不会撤回，未决回执仍会核对。'
                      : request.action === 'retire'
                        ? '停止为 ' + request.branchId + ' 追加额度。已提交草稿不撤回。'
                        : '下一代优先从 ' + request.branchId + ' 衍生，仍须核对本代实测和授权上限。'}
            </p>
          )}
          {stale && <p role="alert">项目已更新，请关闭并重新核对。</p>}
          <div className="sv-row">
            <button className="ps-button" onClick={() => ask(undefined)}>
              取消
            </button>
            <button
              className="ps-button ps-primary"
              disabled={busy || stale || (request.action === 'budget' && wrong)}
              onClick={() => {
                ask(undefined);
                send(p.id, request.rev, {
                  action: request.action,
                  branchId: request.branchId,
                  budgetCents: amount,
                  maxRounds: rounds,
                  direction,
                });
              }}
            >
              确认{titles[request.action]}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
