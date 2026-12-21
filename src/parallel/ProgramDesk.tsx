import { useLayoutEffect, useState, type MutableRefObject } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  ChevronRight,
  CircleAlert,
  FlaskConical,
  GitBranch,
  History,
  Lightbulb,
  MessagesSquare,
  Orbit,
  Pause,
  Play,
  SlidersHorizontal,
  Square,
  Wallet,
} from 'lucide-react';
import { Modal } from '../components/ui/Modal';
import { MoleculeView } from '../components/MoleculeView';
import { useAssistant } from '../assistant/bridge';
import { KnowledgeTree } from './KnowledgeTree';
import type { Program, ProgramState, KnowledgeTarget } from './program-types';
import { directions, type Direction } from './loop-types';
import { metrics, timestamp } from './spatial-station';
import { money } from './spatial-station-autonomy';
import './program-desk.css';

const states: Record<ProgramState, string> = {
  searching: '检索题录',
  hypothesizing: '提出假设',
  screening: '预筛分子',
  running: '并行研究',
  paused: '方向已暂停',
  attention: '等待介入',
  achieved: '目标达成',
  stopped: '已终止',
};
const statuses: Record<KnowledgeTarget['status'], string> = {
  shortlist: '备选',
  funded: '研究中',
  waiting: '等待分配',
  held: '已暂停',
  retired: '已结束',
  attention: '待核对',
  winner: '已达标',
};
const commands = {
  prioritize: '优先追加',
  hold: '暂停此项',
  unhold: '恢复此项',
  resolve: '裁决方向',
  stop: '终止方向',
  pause: '暂停方向',
  resume: '继续探索',
  budget: '调整总预算',
};
export interface ProgramAction {
  action: keyof typeof commands;
  targetId?: string;
  direction?: Direction;
  budgetCents?: number;
}
type Command = ProgramAction['action'];
type Props = {
  program: Program;
  reviewer: boolean;
  disabled: boolean;
  onProject: (key: string) => void;
  send: (key: string, rev: number, cmd: ProgramAction) => void;
  control: MutableRefObject<(q: string) => boolean>;
};
const value = (g: Program, t: KnowledgeTarget) => (t.latest === undefined ? '待测' : t.latest + g.unit);
const measure = (g: Program) =>
  metrics[g.metric] + (g.goal.operator === 'gte' ? ' ≥ ' : ' ≤ ') + g.goal.value + g.unit;

export function programBrief(p: Program, q: string) {
  const topic = p.topic + ' · ' + states[p.state] + ' · ' + measure(p);
  if (/论文|文献|来源|出处|依据/.test(q))
    return [
      p.source,
      ...p.papers.map((x) => x.id + ' · ' + x.title + ' · ' + (x.reference ?? 'DOI ' + x.doi)),
      '题录提供主题线索，分子关联需另核对专利数据和实测。',
    ].join('\n');
  if (/假设|筛选/.test(q))
    return [
      topic,
      ...p.hypotheses.map((h) => h.id + ' · ' + h.text + ' ' + h.basis),
      ...p.targets.map((t) => t.name + ' · ' + t.basis),
    ].join('\n');
  return [
    topic,
    p.title,
    '总预算 ' +
      money(p.budgetCents) +
      '，已用 ' +
      money(p.committedCents) +
      '，预留 ' +
      money(p.reservedCents) +
      '，可用 ' +
      money(p.budgetCents - p.committedCents - p.reservedCents) +
      '。',
    ...p.targets.map(
      (t) =>
        t.id +
        ' · ' +
        t.name +
        ' · ' +
        statuses[t.status] +
        ' · ' +
        value(p, t) +
        ' · 分配 ' +
        money(t.allocatedCents),
    ),
    ...p.frames
      .filter((f) => f.allocation)
      .slice(-3)
      .map((f) => f.title),
  ].join('\n');
}

export function ProgramDesk({ program: p, reviewer, disabled, onProject, send, control }: Props) {
  const [id, pick] = useState('root'),
    [cursor, seek] = useState<string>();
  const [confirm, ask] = useState<{ action: Command; targetId?: string; name?: string; rev: number }>(),
    [amount, setAmount] = useState(''),
    [direction, setDirection] = useState<Direction>('Evidence');
  const [message, report] = useState('');
  const last = p.frames.length - 1;
  const index = cursor ? p.frames.findIndex((f) => f.id === cursor) : last;
  const f = p.frames[index] ?? p.frames[last];
  const past = index !== last;
  const paper = f.papers.find((v) => v.id === id);
  const target = f.targets.find((t) => t.id === id || t.experiments.some((b) => b.id === id));
  const experiment = target?.experiments.find((b) => b.id === id);
  const hypothesis = f.hypotheses.find((h) => h.id === id || h.id === target?.hypothesisId);
  const live = !past && reviewer && !disabled;
  const paused = f.state === 'paused' || f.state === 'attention';
  const done = f.state === 'achieved' || f.state === 'stopped';
  const canResume =
    f.state === 'paused' ||
    (f.state === 'attention' &&
      ['budget', 'discovery', 'service', 'capacity', 'models'].includes(p.issue ?? ''));
  const available = f.budgetCents - f.committedCents - f.reservedCents;
  const projects = f.targets.filter((t) => t.campaignId);
  const winner = projects.find((t) => t.status === 'winner');
  const issues = projects.filter((t) => t.status === 'attention' && t.issue === p.issue);
  const allocation = p.frames
    .slice(0, index + 1)
    .reverse()
    .find((v) => v.allocation);
  const tested = f.targets.filter((t) => t.hypothesisId === hypothesis?.id);
  const conclusion = tested.some((t) => t.status === 'winner')
    ? '实测达到指标'
    : tested.some((t) => t.latest !== undefined)
      ? '实测尚未达标'
      : '待验证假设';
  const balance = Number(amount) * 100;
  const nextAmount = /^\d+(?:\.\d{1,2})?$/.test(amount) ? Math.round(balance) : 0;
  const floor = Math.max(
    p.roundCents,
    projects.reduce((n, t) => n + (t.grantedCents ?? t.committedCents + t.reservedCents), 0),
  );
  const invalid = nextAmount < floor || nextAmount > 1e10;
  const changing = confirm && confirm.rev !== p.rev && !['pause', 'stop'].includes(confirm.action);
  const select = (next: string) => {
    report('');
    pick(next);
  };
  function request(action: Command, t?: KnowledgeTarget, budget?: string) {
    ask({ action, rev: p.rev, targetId: t?.id, name: t?.name });
    setAmount(budget ?? String(p.budgetCents / 100));
  }
  useLayoutEffect(() => {
    control.current = (raw) => {
      const text = raw
        .replace(/\s+/g, '')
        .replace(/^请/, '')
        .replace(/[。！!]$/, '');
      const project = /^(优先追加|优先|暂停|恢复)(?:项目)?(M[1-6])$/i.exec(text);
      const budget = /^(?:将|把)?(?:共享|总|方向)预算(?:调整为|改为|调到)(\d+(?:\.\d{1,2})?)元?$/.exec(text);
      const action = project
        ? project[1] === '恢复'
          ? 'unhold'
          : project[1] === '暂停'
            ? 'hold'
            : 'prioritize'
        : budget
          ? 'budget'
          : text === '暂停方向'
            ? 'pause'
            : text === '继续探索'
              ? 'resume'
              : text === '终止方向'
                ? 'stop'
                : undefined;
      if (!action) return false;
      const t = project && projects.find((t) => t.id === project[2].toUpperCase());
      if (
        !live ||
        done ||
        (project && !t) ||
        (action === 'resume' && !canResume) ||
        (action === 'pause' && paused)
      ) {
        report('当前无法操作，请核对项目编号、授权和实时状态。');
        return true;
      }
      if (t) select(t.id);
      request(action, t || undefined, budget?.[1]);
      return true;
    };
    return () => {
      control.current = () => false;
    };
  });
  return (
    <div className="sv-grid kp-grid">
      <div className="ps-visual">
        <div className="ps-stage">
          <KnowledgeTree
            program={p}
            index={index < 0 ? last : index}
            selected={id}
            onSelect={select}
            onIndex={(i) => {
              seek(i === last ? undefined : p.frames[i]?.id);
              pick('root');
            }}
          />
        </div>
        <footer className="sv-bottom">
          <span>
            <BookOpen size={13} />
            {f.papers.length} 条资料
          </span>
          <span>
            <Lightbulb size={13} />
            {f.hypotheses.length} 条假设
          </span>
          <span>
            <Orbit size={13} />
            {projects.length} 个项目
          </span>
          <button className="sv-link" onClick={() => useAssistant.getState().show()}>
            <MessagesSquare size={14} />
            问助理
          </button>
        </footer>
      </div>
      <aside className="sv-aside kp-inspector" aria-label="研究方向详情">
        <div className="sv-line">
          <b className="sv-led" data-warn={f.state === 'attention'}>
            {past ? '历史快照' : states[f.state]}
          </b>
          <small>{measure(p)}</small>
        </div>
        <h2>{p.topic}</h2>
        <p className="kp-title" role="status">
          {f.title}
        </p>
        {message && (
          <button className="sv-link" onClick={() => report('')}>
            {message} ×
          </button>
        )}
        {past ? (
          <button
            className="ps-button"
            onClick={() => {
              seek(undefined);
              pick('root');
            }}
          >
            <History size={14} />
            回到当前进度
          </button>
        ) : (
          !done &&
          reviewer && (
            <div className="sv-row kp-controls">
              {(!paused || canResume) && (
                <button
                  className="ps-button"
                  disabled={!live}
                  onClick={() => send(p.id, p.rev, { action: paused ? 'resume' : 'pause' })}
                >
                  {paused ? <Play size={13} /> : <Pause size={13} />}
                  {paused ? '继续探索' : '暂停方向'}
                </button>
              )}
              <button className="ps-button" disabled={!live} onClick={() => request('budget')}>
                <SlidersHorizontal size={14} />
                调整总预算
              </button>
              <button
                className="ps-button"
                disabled={!live}
                onClick={() => request('stop')}
                title="终止方向"
                aria-label="终止方向"
              >
                <Square size={13} />
              </button>
            </div>
          )
        )}
        {!past && ['conflict', 'routes'].includes(p.issue ?? '') && issues.length > 0 && (
          <section className="kp-box">
            <b>
              <CircleAlert size={14} />
              {issues[0].name} · {p.issue === 'routes' ? '需要更换路线策略' : '评审意见分歧'}
            </b>
            <select
              aria-label="下一代方向"
              value={direction}
              onChange={(e) => setDirection(e.target.value as Direction)}
            >
              {Object.entries(directions).map(([k, title]) => (
                <option value={k} key={k}>
                  {title}
                </option>
              ))}
            </select>
            <button
              className="ps-button ps-primary"
              disabled={!live}
              onClick={() => request('resolve', issues[0])}
            >
              裁决方向
            </button>
          </section>
        )}
        {id !== 'root' && (
          <button className="sv-link" onClick={() => select('root')}>
            <GitBranch size={13} />
            返回方向概览
          </button>
        )}
        {target ? (
          <section className="kp-box kp-target">
            <div className="sv-line">
              <b>
                {target.id} · {target.name}
              </b>
              <small>{statuses[target.status]}</small>
            </div>
            <div className="kp-structure">
              <MoleculeView smiles={target.smiles} width={144} height={87} />
              <div>
                <small>预筛得分</small>
                <strong>{target.score}</strong>
                <small>最近实测　{value(p, target)}</small>
              </div>
            </div>
            <p>{target.basis}</p>
            {experiment && (
              <strong>
                第 {experiment.round} 代 · {experiment.experimentId ? '#' + experiment.experimentId : '候选'}{' '}
                · {experiment.actual === undefined ? experiment.reason : experiment.actual + p.unit}
              </strong>
            )}
            <div className="sv-line">
              <small>分配 {money(target.allocatedCents)}</small>
              <small>已用 {money(target.committedCents)}</small>
              <small>预留 {money(target.reservedCents)}</small>
            </div>
            {hypothesis && (
              <button className="kp-chip" onClick={() => select(hypothesis.id)}>
                {hypothesis.id} · {hypothesis.text}
                <ChevronRight size={14} />
              </button>
            )}
            {!past && target.campaignId && (
              <>
                <button className="ps-button ps-primary" onClick={() => onProject(target.campaignId!)}>
                  查看研究项目
                  <ArrowUpRight size={14} />
                </button>
                {reviewer && !done && (
                  <div className="sv-row">
                    <button
                      className="ps-button"
                      disabled={!live || target.status === 'held' || target.id === p.priority}
                      onClick={() => request('prioritize', target)}
                    >
                      {p.priority === target.id ? '已设为优先' : '优先追加'}
                    </button>
                    <button
                      className="ps-button"
                      disabled={!live}
                      onClick={() => request(target.status === 'held' ? 'unhold' : 'hold', target)}
                    >
                      {target.status === 'held' ? '恢复此项' : '暂停此项'}
                    </button>
                  </div>
                )}
              </>
            )}
          </section>
        ) : paper ? (
          <section className="kp-box kp-paper">
            <b>
              <BookOpen size={14} />
              {paper.id} · {paper.topic}
            </b>
            <strong>{paper.title}</strong>
            <p>
              {paper.journal} · {paper.year}
            </p>
            <code>{paper.reference ?? 'DOI　' + paper.doi}</code>
            <p>
              {paper.reference
                ? '导入资料，仅作研究线索。历史指标不计作本轮实测。'
                : '离线题录，仅用于方向检索。题名不能证明候选结构或性能。'}
            </p>
            {f.hypotheses
              .filter((h) => h.paperIds.includes(paper.id))
              .map((h) => (
                <button className="kp-chip" key={h.id} onClick={() => select(h.id)}>
                  {h.id} · {h.text}
                  <ArrowRight size={14} />
                </button>
              ))}
          </section>
        ) : hypothesis ? (
          <section className="kp-box">
            <b>
              <Lightbulb size={15} />
              {hypothesis.id} · {conclusion}
            </b>
            <strong>{hypothesis.text}</strong>
            <p>{hypothesis.basis}</p>
            <div className="sv-row">
              {hypothesis.paperIds.map((key) => (
                <button key={key} className="ps-button" onClick={() => select(key)}>
                  {key} 资料
                </button>
              ))}
            </div>
            {tested.map((t) => (
              <button key={t.id} className="kp-chip" onClick={() => select(t.id)}>
                {t.id} · {t.name} · {value(p, t)}
                <ChevronRight size={14} />
              </button>
            ))}
          </section>
        ) : null}
        <section className="kp-box kp-wallet">
          <div className="sv-line">
            <b>
              <Wallet size={15} />
              跨项目共享预算
            </b>
            <small>{money(f.budgetCents)}</small>
          </div>
          <div className="kp-value">
            <strong>{money(available)}</strong>
            <small>可用 · 每份 {money(p.roundCents)}</small>
          </div>
          <div className="kp-gauge">
            {projects.map((t, i) => (
              <button
                key={t.id}
                aria-label={'查看 ' + t.id + ' 额度'}
                title={t.name + ' ' + money(t.allocatedCents)}
                onClick={() => select(t.id)}
                style={{ width: (t.allocatedCents / f.budgetCents) * 100 + '%' }}
              >
                <i
                  style={{
                    width: t.allocatedCents ? (t.committedCents / t.allocatedCents) * 100 + '%' : '0%',
                  }}
                />
              </button>
            ))}
          </div>
          <div className="sv-line">
            <small>已用 {money(f.committedCents)}</small>
            <small>预留 {money(f.reservedCents)}</small>
            <small>按上限记账</small>
          </div>
          {f.priority && <small>{f.priority} · 研究者指定下轮优先</small>}
          {allocation?.allocation && (
            <div className="kp-transfer">
              <span>
                <strong>
                  {allocation.allocation.target} +{money(allocation.allocation.roundCents)}
                </strong>
                <small>{allocation.allocation.reason}</small>
              </span>
              {f.id !== allocation.id ? (
                <button
                  className="sv-link"
                  onClick={() => {
                    seek(allocation.id);
                    select('root');
                  }}
                  aria-label="回看额度调配"
                >
                  <History size={13} />
                  回看调配
                </button>
              ) : (
                <small>调配时刻</small>
              )}
            </div>
          )}
        </section>
        <section className="kp-list" aria-label="分子与项目">
          <div className="sv-line">
            <b>
              <FlaskConical size={15} />
              候选与项目
            </b>
            <small>
              已立项 {projects.length} / {p.maxProjects}
            </small>
          </div>
          {f.targets.map((t) => (
            <button
              className="kp-tile"
              data-status={t.status}
              key={t.id}
              aria-pressed={t === target}
              onClick={() => select(t.id)}
              aria-label={'选择 ' + t.id + ' ' + t.name}
            >
              <i>{t.id}</i>
              <span>
                <b>{t.name}</b>
                <small>
                  {statuses[t.status]} ·{' '}
                  {t.campaignId ? '分配 ' + money(t.allocatedCents) : '预筛 ' + t.score}
                </small>
              </span>
              <strong>{value(p, t)}</strong>
              <ChevronRight size={14} />
            </button>
          ))}
          {!f.targets.length && <p>等待离线题录和路线筛选。未命中的方向不会创建草稿。</p>}
        </section>
        <details className="kp-library">
          <summary>检索与证据 · {f.papers.length} 条资料</summary>
          <p>{p.source}</p>
          {f.papers.map((x) => (
            <button key={x.id} className="kp-chip" onClick={() => select(x.id)}>
              {x.id} · {x.title}
              <ChevronRight size={12} />
            </button>
          ))}
        </details>
        <details>
          <summary>研究假设 · {f.hypotheses.length} 条</summary>
          {f.hypotheses.map((x) => (
            <button key={x.id} className="kp-chip" onClick={() => select(x.id)}>
              {x.id} · {x.text}
              <ChevronRight size={13} />
            </button>
          ))}
        </details>
        {!past && p.opinions?.length ? (
          <details>
            <summary>模型的筛选意见</summary>
            {p.opinions.map((o) => (
              <p key={o.id}>
                {o.id} · {directions[o.choice]} · {o.text}
              </p>
            ))}
          </details>
        ) : null}
        <small>
          {timestamp(f.at)} · {p.id.slice(0, 8).toUpperCase()} ·{' '}
          {winner ? '达标仅指所选指标' : '仅创建待审草稿'}，不代表环境影响已验证。
        </small>
      </aside>
      {confirm && (
        <Modal
          open
          title={commands[confirm.action]}
          onClose={() => ask(undefined)}
          className="ps-dialog sv-confirm cp-confirm"
        >
          <p>{confirm.name ?? p.topic}</p>
          {confirm.action === 'budget' ? (
            <>
              <label>
                总预算（元）
                <input
                  aria-label="新的方向总预算"
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </label>
              <p>已承诺的额度不能转出。修改预算不会自动解除暂停。</p>
              {invalid && <p role="alert">请核对额度，至少 {money(floor)}。</p>}
            </>
          ) : (
            <p>
              {
                {
                  stop: '停止所有项目和新增提交。已发出的请求不会撤销，仍将核对回执。',
                  prioritize: '有可分配名额时，优先支持这个项目。',
                  hold: '暂停向本项目投入新资源，已经发出的创建请求仍会核对。',
                  unhold: '恢复此项目的研究与跟踪。',
                  pause: '暂停方向内的探索和新提交。',
                  resume: '根据当前授权继续探索和建稿。',
                  resolve: '将按' + directions[direction] + '继续项目，符合范围时自动创建草稿。',
                }[confirm.action]
              }
            </p>
          )}
          {changing && <p>研究进度已更新，请关闭后重新核对。</p>}
          <div className="sv-row">
            <button className="ps-button" onClick={() => ask(undefined)}>
              取消
            </button>
            <button
              className="ps-button ps-primary"
              disabled={!live || changing || (confirm.action === 'budget' && invalid)}
              onClick={() => {
                ask(undefined);
                send(p.id, confirm.rev, {
                  action: confirm.action,
                  targetId: confirm.targetId,
                  budgetCents: nextAmount,
                  direction,
                });
              }}
            >
              确认{commands[confirm.action]}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
