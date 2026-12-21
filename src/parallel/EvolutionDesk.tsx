import { useState, useMemo } from 'react';
import {
  ArrowRight,
  BookOpenCheck,
  Check,
  ChevronRight,
  CircleAlert,
  ClipboardCheck,
  FlaskConical,
  History,
  Network,
  Orbit,
  Pause,
  Play,
  Radar,
  Shuffle,
  Sparkles,
  Target,
} from 'lucide-react';
import type { ParallelProject } from './types';
import { poolSkills, type PoolEntry } from './pool-types';
import { profileFor, useLearningStatus, useProfiles } from './pool-learning';
import { useEvolution, setAutomatic } from './evolution-book';
import { activeModels, recordOutcome, runTrial, stopTrial, unseen, useTrial } from './evolution-runner';
import { targets, identity, participants, readLinks, groupedLinks } from './evolution-evidence';
import type { EvolutionFrame, EvolutionTask } from './evolution-types';
import { semanticKey } from './evolution-challenges';
import { outcomeMetrics, outcomePassed } from './outcome-data';
import { OutcomeDialog } from './OutcomeDialog';
import { Modal } from '../components/ui/Modal';
import './evolution.css';
const date = (at: number) =>
  new Date(at).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
const triggers = { difficulty: '研究难点', dispute: '意见分歧', outcome: '实验回填' };
const kinds = {
  study: '研究研讨',
  ruling: '人工裁决',
  result: '实验回填',
  correction: '更正记录',
  evaluation: '动态评测',
};
export type EvolutionTab = 'team' | 'tasks' | 'results';
export function useTeamFrames(entries: PoolEntry[], p?: ParallelProject) {
  const { book, marks } = useEvolution(),
    profiles = useProfiles();
  return useMemo(() => {
    const running =
      p?.council?.pool &&
      p.council.members.length &&
      p.director &&
      p.director.phase !== 'complete' &&
      p.director.phase !== 'stopped';
    if (!running && book.frames.length) return book.frames;
    const team = running
      ? participants(p!)
      : entries
          .filter((e) => e.enabled)
          .map((e) => ({ id: identity(e), slot: e.id, model: e.model, role: '待命', active: false }));
    if (!team.length) return book.frames;
    const nodes = team.map((m) => {
      const row = marks.filter((r) => r.profile === m.id);
      return {
        ...m,
        scores: profileFor({ deployment: m.id }, profiles)?.scores,
        runs: book.rounds.filter((r) => r.participants.some((v) => v.id === m.id && v.active)).length,
        attempts: row.length,
        correct: row.filter((r) => r.correct).length,
      };
    });
    const frame: EvolutionFrame = {
      kind: 'study',
      id: 'live',
      at: Date.now(),
      label: running ? '本轮进行中' : '等待首次研讨',
      nodes,
      links: running
        ? groupedLinks([
            ...book.rounds
              .filter((s) => s.projectId !== p!.id || s.cycle !== p!.council!.cycle)
              .flatMap((s) => s.links),
            ...readLinks(p!, team),
          ]).filter((l) => team.some((n) => n.id === l.from) && team.some((n) => n.id === l.to))
        : [],
    };
    return [...book.frames, frame];
  }, [book, marks, profiles, entries, p]);
}
export function EvolutionSwitch() {
  const auto = useEvolution((s) => s.auto),
    enabled = useLearningStatus((s) => s.enabled);
  return (
    <button
      type="button"
      className="ev-auto"
      aria-label="自动测评研究挑战"
      role="switch"
      disabled={!enabled}
      aria-checked={enabled && auto}
      onClick={() => setAutomatic(!auto)}
    >
      <Shuffle size={14} />
      <span>自动测评研究挑战</span>
      <i />
    </button>
  );
}
export function TrialBadge({ open }: { open: () => void }) {
  const trial = useTrial();
  if (!trial.message) return null;
  return (
    <button type="button" className="ev-badge" onClick={open} data-error={trial.error} title={trial.message}>
      <Sparkles size={14} />
      <span>{trial.message}</span>
      {trial.total > 0 && (
        <b>
          {trial.done}/{trial.total}
        </b>
      )}
      <ChevronRight size={13} />
    </button>
  );
}
type Props = {
  entries: PoolEntry[];
  frames: EvolutionFrame[];
  index: number;
  selected?: string;
  select: (id?: string) => void;
  tab: EvolutionTab;
  switchTab: (tab: EvolutionTab) => void;
  openProfile: (slot: string) => void;
  record?: string;
  setRecord: (v?: string) => void;
  seek: (i: number) => void;
  busy: boolean;
};
export function EvolutionDesk({
  entries,
  frames,
  index,
  selected,
  select,
  tab,
  switchTab,
  openProfile,
  record,
  setRecord,
  seek,
  busy,
}: Props) {
  const { book, tasks, marks, auto, warning } = useEvolution(),
    trial = useTrial(),
    learning = useLearningStatus((s) => s.enabled);
  const [detail, setDetail] = useState<string>();
  const frame = frames[index],
    previous = frames[index - 1],
    focus = frame?.nodes.find((m) => m.id === selected);
  const round = book.rounds.find((s) => s.id === frame?.studyId) ?? book.rounds.at(-1);
  const options = targets(book.rounds),
    results = book.outcomes.filter((o) => round?.branches.some((b) => b.id === o.targetId));
  const valid = results.filter((o) => !results.some((next) => next.replaces === o.id));
  const list = tasks
    .filter((t) => t.studyId === round?.id)
    .reverse()
    .sort((a, b) => Number(b.trigger === 'outcome') - Number(a.trigger === 'outcome'));
  const models = round ? activeModels(round, entries, false) : [];
  const completed = (t: EvolutionTask) => marks.filter((m) => semanticKey(m.task) === semanticKey(t));
  const current = list.find((t) => t.id === detail);
  const canRun = !busy && !trial.busy && learning && !!models.length;
  const act = (taskId?: string) => {
    if (round && canRun) {
      setDetail(undefined);
      void runTrial({ studyId: round.id, entries, manual: true, taskId });
    }
  };
  const rows = focus ? [focus] : (frame?.nodes ?? []);
  const chosen = focus ?? rows.find((m) => m.active) ?? rows[0];
  const before = previous?.nodes.find((n) => n.id === chosen?.id);
  const related = marks.filter((m) => m.profile === chosen?.id && m.at <= frame.at);
  const mistakes = related.filter((m) => !m.correct && list.some((t) => t.id === m.taskId));
  const skillStats = Object.entries(poolSkills).flatMap(([k, name]) => {
    const results = related.filter((m) => m.task.skill === k);
    return results.length
      ? [{ name, scored: results.filter((m) => m.correct).length, count: results.length }]
      : [];
  });
  return (
    <div className="ev-desk">
      <nav className="ev-tabs">
        {(
          [
            ['team', '协作', Network],
            ['tasks', '挑战', BookOpenCheck],
            ['results', '实测', FlaskConical],
          ] as const
        ).map(([key, name, Icon]) => (
          <button
            type="button"
            key={key}
            aria-label={'团队' + name}
            aria-pressed={tab === key}
            onClick={() => switchTab(key)}
          >
            <Icon size={14} />
            {name}
            {key !== 'team' && <small>{key === 'tasks' ? list.length : valid.length}</small>}
          </button>
        ))}
      </nav>
      <div className="ev-scroll" key={tab}>
        <div className="ev-title">
          <b>{frame?.id === 'live' ? '当前团队' : frame ? kinds[frame.kind] : '等待研究'}</b>
          <small>{frame && date(frame.at)}</small>
        </div>
        {book.rounds.length > 1 && (
          <select
            aria-label="查看研究轮次"
            className="ev-round"
            value={round?.id}
            onChange={(e) => {
              const i = frames.map((f) => f.studyId).lastIndexOf(e.target.value);
              if (i >= 0) seek(i);
            }}
          >
            {book.rounds
              .filter((r) => frames.some((f) => f.studyId === r.id))
              .slice()
              .reverse()
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {date(s.at)} · 第 {s.cycle} 轮 · {s.id.slice(-6)}
                </option>
              ))}
          </select>
        )}
        {index !== frames.length - 1 && (
          <p className="ev-muted">正在回放。左侧为历史快照，挑战和实测按该轮最新有效记录展示。</p>
        )}
        {warning && (
          <p className="ps-error" role="alert">
            {warning}
          </p>
        )}
        {trial.message && (
          <div className="ev-progress" data-error={trial.error} role="status">
            <span>
              {trial.busy ? (
                <Orbit size={15} />
              ) : trial.error ? (
                <CircleAlert size={15} />
              ) : (
                <Check size={15} />
              )}{' '}
              {trial.message}
            </span>
            {trial.busy && (
              <button type="button" aria-label="停止动态测评" onClick={() => stopTrial()}>
                <Pause size={13} />
                停止
              </button>
            )}
            {trial.total > 0 && <progress aria-label="研究挑战进度" max={trial.total} value={trial.done} />}
          </div>
        )}
        {tab === 'team' && (
          <>
            <div className="ev-metrics">
              {[
                [frame?.nodes.filter((n) => n.active).length ?? 0, '参与模型'],
                [frame?.links.reduce((n, l) => n + l.count, 0) ?? 0, '累计关联'],
                [frame?.nodes.reduce((n, m) => n + m.attempts, 0) ?? 0, '有效答卷'],
              ].map(([n, label]) => (
                <span key={label}>
                  <b>{n}</b>
                  {label}
                </span>
              ))}
            </div>
            <div className="ev-nodes">
              {frame?.nodes.map((n) => (
                <button
                  type="button"
                  className="ev-row"
                  key={n.id}
                  data-state={n.active}
                  aria-label={'查看成员表现 ' + n.slot}
                  aria-pressed={chosen?.id === n.id}
                  onClick={() => select(n.id)}
                >
                  <em>{n.slot}</em>
                  <span>
                    <b>{n.model}</b>
                    <small>
                      {n.role} · {n.runs} 轮研究
                    </small>
                  </span>
                  <strong>{n.attempts ? n.correct + ' / ' + n.attempts : '待测'}</strong>
                  <ChevronRight size={14} />
                </button>
              ))}
            </div>
            {chosen && (
              <section className="ev-section">
                <header>
                  <Radar size={15} />
                  {chosen.slot} · 动态题表现
                </header>
                {skillStats.length ? (
                  skillStats.map((stat) => (
                    <div className="ev-skill" key={stat.name}>
                      <span>{stat.name}</span>
                      <i>
                        <em style={{ width: (100 * stat.scored) / stat.count + '%' }} />
                      </i>
                      <b>
                        {stat.scored}/{stat.count}
                      </b>
                    </div>
                  ))
                ) : (
                  <p>尚无有效答卷。完成研究后将按真实记录出题。</p>
                )}
                {chosen.scores && before?.scores && (
                  <p>
                    {(Object.keys(chosen.scores) as (keyof typeof poolSkills)[])
                      .flatMap((k) => {
                        const delta = chosen.scores![k] - before.scores![k];
                        return delta ? [poolSkills[k] + ' ' + (delta > 0 ? '+' : '') + delta] : [];
                      })
                      .join(' · ') || '相较上一帧，各项调度分未变。'}
                  </p>
                )}
                {mistakes.length > 0 && (
                  <div className="ev-list-links">
                    {mistakes.slice(-2).map((m) => (
                      <button
                        key={m.taskId}
                        type="button"
                        className="ev-link"
                        onClick={() => setDetail(m.taskId)}
                      >
                        查看错题 · {m.task.title}
                        <ChevronRight size={12} />
                      </button>
                    ))}
                  </div>
                )}
                {entries.some((e) => identity(e) === chosen.id) && (
                  <button
                    className="ev-link"
                    onClick={() => openProfile(entries.find((e) => identity(e) === chosen.id)!.id)}
                  >
                    查看个人画像 <ArrowRight size={13} />
                  </button>
                )}
              </section>
            )}
            <p className="ev-muted">质疑和复核按实际发言关联。选择一致或分歧只描述意见，不参与正确率判定。</p>
          </>
        )}
        {tab === 'tasks' && (
          <>
            <div className="ev-headline">
              <b>{list.length} 道挑战</b>
              <small>{round?.plan ? '主持设计 + 规则验算' : '按记录验算'}</small>
            </div>
            <p className="ev-muted">
              {list.some((t) => t.id.startsWith('retry-'))
                ? '从答错的选项生成了交叉核对题。可点开单题补测，或按薄弱项补测本轮。'
                : '复盘难点、分歧与实测。优先补测薄弱项，每批最多三题。'}
              相同内容每个模型只计一次。
            </p>
            {list.map((t) => {
              const assessed = completed(t);
              return (
                <button
                  type="button"
                  className="ev-task"
                  key={t.id}
                  data-trigger={t.trigger}
                  onClick={() => setDetail(t.id)}
                >
                  <span>
                    <small>
                      {t.id.startsWith('mix-')
                        ? '主持出题'
                        : t.id.startsWith('retry-')
                          ? '答卷衍生'
                          : triggers[t.trigger]}{' '}
                      · {poolSkills[t.skill]}
                    </small>
                    <b>{t.title}</b>
                  </span>
                  <strong>
                    {assessed.length
                      ? '答对 ' + assessed.filter((m) => m.correct).length + '/' + assessed.length
                      : '待测'}
                  </strong>
                  <ChevronRight size={14} />
                </button>
              );
            })}
            {!list.length && (
              <p className="ev-muted">暂无可验算的题目。完成模型池研究或回填有来源的实测记录后可查看。</p>
            )}
            {list.length > 0 && (
              <button type="button" className="ps-button ev-wide" disabled={!canRun} onClick={() => act()}>
                <Play size={13} />
                补测本轮 · {models.length} 个模型
              </button>
            )}
            {!learning ? (
              <p>已暂停学习，请在能力空间中开启。</p>
            ) : busy ? (
              <p>研究进行中，结束后可测评。</p>
            ) : !models.length && round ? (
              <p>先恢复该轮模型连接再发起测评。</p>
            ) : null}
          </>
        )}
        {tab === 'results' && (
          <>
            <div className="ev-headline">
              <b>实测依据</b>
              <small>{valid.length} 项生效</small>
            </div>
            {round?.branches.map((b) => (
              <section className="ev-section" key={b.id}>
                <header>
                  <FlaskConical size={14} />
                  {b.branch} · 第 {b.revision} 版 · 候选 {b.candidate}
                </header>
                {valid
                  .filter((o) => o.targetId === b.id)
                  .map((o) => (
                    <div className="ev-fact" key={o.id}>
                      <b>
                        {outcomeMetrics[o.metric].label} {o.value} {o.unit}
                      </b>
                      <span data-ok={outcomePassed(o)}>
                        {outcomePassed(o) ? '达标' : '未达标'} · {o.operator === 'gte' ? '≥' : '≤'}{' '}
                        {o.threshold}
                      </span>
                      <small>
                        {o.source} · {date(o.observedAt)}
                      </small>
                    </div>
                  ))}
                {!valid.some((o) => o.targetId === b.id) && <p>无实测记录，尚不能判断。</p>}
                <button className="ev-link" type="button" onClick={() => setRecord(b.id)}>
                  记录或更正 {b.branch} <ArrowRight size={13} />
                </button>
              </section>
            ))}
            <p className="ev-muted">仅录入已核对的实验记录。更正会撤回相关题目的旧计分，保留历史快照。</p>
            {results.length > valid.length && (
              <details>
                <summary>
                  <History size={13} /> 已替代记录 · {results.length - valid.length}
                </summary>
                {results
                  .filter((o) => !valid.includes(o))
                  .map((o) => (
                    <p key={o.id}>
                      {o.source} · {o.value} {o.unit} · {date(o.at)}
                    </p>
                  ))}
              </details>
            )}
          </>
        )}
      </div>
      <footer>
        <EvolutionSwitch />
        <div>
          <button
            type="button"
            className="ps-button"
            onClick={() => switchTab(tab === 'tasks' ? 'team' : 'tasks')}
          >
            <Target size={14} />
            {tab === 'tasks' ? '团队表现' : '查看挑战'}
          </button>
          <button
            type="button"
            className="ps-button ps-primary"
            disabled={!options.length}
            onClick={() => setRecord(round?.branches[0]?.id ?? '')}
          >
            <ClipboardCheck size={14} />
            回填实验结果
          </button>
        </div>
      </footer>
      <OutcomeDialog
        open={record !== undefined}
        initial={record}
        options={options}
        history={book.outcomes}
        auto={!!auto && learning && !busy && !!entries.some((e) => profileFor(e))}
        onClose={() => setRecord(undefined)}
        onSave={(row) => {
          const id = recordOutcome(row, busy ? [] : entries);
          switchTab('results');
          select(undefined);
          seek(
            useEvolution
              .getState()
              .book.frames.map((f) => f.studyId)
              .lastIndexOf(id),
          );
        }}
      />
      {current && round && (
        <ChallengeDialog
          task={current}
          entries={models}
          enabled={canRun}
          close={() => setDetail(undefined)}
          run={() => act(current.id)}
        />
      )}
    </div>
  );
}
function ChallengeDialog({
  task,
  entries,
  enabled,
  close,
  run,
}: {
  task: EvolutionTask;
  entries: PoolEntry[];
  enabled: boolean;
  close: () => void;
  run: () => void;
}) {
  const { marks, book } = useEvolution();
  const answers = marks.filter((r) => semanticKey(r.task) === semanticKey(task));
  const todo = entries.filter((e) => unseen(task, e, marks)).length;
  return (
    <Modal
      open
      title={task.title}
      description={
        (task.id.startsWith('mix-')
          ? '主持模型组合约束'
          : task.id.startsWith('retry-')
            ? '本轮答卷衍生 · 匿名交叉复核'
            : triggers[task.trigger]) +
        ' · ' +
        poolSkills[task.skill]
      }
      className="ps-dialog ev-dialog"
      onClose={close}
    >
      <article className="ev-section">
        <header>
          <BookOpenCheck size={15} />
          匿名材料
        </header>
        <p>{task.summary}</p>
      </article>
      <strong>{task.question}</strong>
      <ol>
        {task.options.map((option, i) => (
          <li key={i} data-correct={i === task.expected}>
            <span>{'ABCD'[i]}</span>
            {option}
            {i === task.expected && <Check size={15} />}
          </li>
        ))}
      </ol>
      <p>{task.explanation}</p>
      <h3>独立作答 · {answers.length}</h3>
      {answers.some((r) => r.studyId !== task.studyId) && <p>含其他轮次同题的有效记录，未重复计分。</p>}
      {answers.map((r) => (
        <div className="ev-answer" key={r.profile}>
          <span>
            {book.rounds.find((s) => s.id === r.studyId)?.participants.find((m) => m.id === r.profile)?.model}
          </span>
          <b data-ok={r.correct}>
            {r.task.options[r.answer]} · {r.correct ? '正确' : '错误'}
          </b>
        </div>
      ))}
      {!answers.length && <p>未提交答卷。答题选项会随机排列，标准答案和其他模型意见不发送给作答模型。</p>}
      <footer>
        <button type="button" className="ps-button" onClick={close}>
          关闭
        </button>
        <button type="button" className="ps-button ps-primary" disabled={!enabled || !todo} onClick={run}>
          {todo ? '单题补测 · ' + todo + ' 位' : '当前模型已作答'}
        </button>
      </footer>
    </Modal>
  );
}

export function EvolutionStart({ setup }: { setup: () => void }) {
  return (
    <div className="ev-start">
      <div className="ev-orbit" aria-hidden="true">
        <i />
        <i />
        <i />
        <Network size={38} />
      </div>
      <h2>连接模型，观察团队成长</h2>
      <p>
        完成一次模型池研究，就可以回看成员如何质疑、复核和达成一致。
        <br />
        有真实实验记录后，还可以为团队生成新的核查任务。
      </p>
      <button type="button" className="ps-button ps-primary" onClick={setup}>
        <Radar size={16} />
        配置模型池 <ArrowRight size={14} />
      </button>
    </div>
  );
}
