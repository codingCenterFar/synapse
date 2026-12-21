import { ResearchFormula } from './CouncilDesk';
import { roles } from './council';
import { useState } from 'react';
import {
  Check,
  ChevronDown,
  CircleAlert,
  FlaskConical,
  History,
  LoaderCircle,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Square,
  Workflow,
  Orbit,
} from 'lucide-react';
import { stages, preferenceNames } from '../assistant/mission/engine';
import type { Constraint, Preference } from '../assistant/mission/analysis';
import { EvidenceDialog } from '../evidence/Desk';
import { contested, branchStatus, coverage, finished } from './metrics';
import { strategies, type Strategy } from './types';
import type { ParallelBranch, ParallelProject, Revision } from './types';
import type { BranchReceipt } from './archive';

export type Panel = 'progress' | 'evidence' | 'tune';
interface Props {
  project: ParallelProject;
  branch: ParallelBranch;
  select: (id: string) => void;
  panel: Panel;
  setPanel: (p: Panel) => void;
  command: (text: string) => void;
  revise: (patch: Revision) => void;
  receipt?: BranchReceipt;
  open: (dest: 'timeline' | 'workflow' | 'space' | 'routes') => void;
  keep: () => void;
}
function Progress({ branch }: { branch: ParallelBranch }) {
  const { run } = branch;
  const route = run.ranking?.chosen;
  return (
    <>
      {route && (
        <div className="ps-choice">
          <strong>{route.name}</strong>
          {route.model?.solved === false && <p>部分命中 · 起始结构待核对</p>}
          <p>{run.delta || run.ranking?.explanation}</p>
        </div>
      )}
      <div className="ps-track">
        {run.plan.map((step, i) => {
          const active = step === run.stage && run.status !== 'complete';
          const label =
            step === 'rank' && branch.strategy === 'evidence'
              ? '检索候选依据'
              : step === 'search' && run.goal.routeSource !== 'demo'
                ? '模型推理'
                : stages[step][0];
          const log = run.logs[step];
          const busy = active && run.status === 'running' && !branch.queued;
          return (
            <details key={step} data-active={active} data-ready={!!log && !active}>
              <summary>
                <i>
                  {busy ? (
                    <LoaderCircle className="spin" size={13} />
                  ) : log && !active ? (
                    <Check size={13} />
                  ) : (
                    i + 1
                  )}
                </i>
                <b>{label}</b>
                <small>{active ? branchStatus(branch) : log ? '完成' : '待处理'}</small>
                <ChevronDown size={13} />
              </summary>
              <p>{log || (step === 'search' ? '按' + branch.name + '请求候选路线。' : stages[step][1])}</p>
            </details>
          );
        })}
      </div>
      {run.goal.routeSource === 'demo' && <p>演示模式使用示例候选与参考模板，不检索文献。</p>}
    </>
  );
}
function Review({ branch }: { branch: ParallelBranch }) {
  const { run } = branch;
  const { bundle, draft, audit } = run;
  const route = run.ranking?.chosen;
  const proof = coverage(run);
  if (!route) return <p>选定候选后，实验依据和草稿将按反应步骤出现在这里。</p>;
  return (
    <div className="ps-review">
      <div className="ps-choice">
        <strong>{draft?.name ?? route.name}</strong>
        <p>
          {bundle
            ? '有出处的步骤 ' +
              proof.covered +
              '/' +
              proof.total +
              ' · 论文 ' +
              proof.papers +
              ' 篇 · 专利 ' +
              proof.patents +
              ' 件'
            : run.goal.routeSource === 'demo'
              ? '参考模板 · 未检索文献'
              : '尚未取得文献结果'}
        </p>
        {bundle && (
          <p>
            {proof.exact} 步有结构匹配专利{proof.offline ? ' · 检索不完整，需补查' : ''}
          </p>
        )}
        {bundle && <EvidenceDialog title={route.name} bundle={bundle} label="查看逐步方案与来源" />}
      </div>
      {route.reactions.map((r, index) => {
        const step = bundle?.steps.find((s) => s.reactionId === r.id);
        const linked = draft?.nodes.filter(
          (n) => n.data.reactionId === r.id && n.data.kind === 'operation',
        ).length;
        return (
          <details key={r.id} className="ps-step" open={index === 0}>
            <summary>
              <span>{String(index + 1).padStart(2, '0')}</span>
              <b>{r.name}</b>
              <ChevronDown size={14} />
            </summary>
            <p>
              {draft ? (linked ? linked + ' 项评审关联' : '待核对操作映射') : '等待草稿'}
              {step ? ' · ' + step.patents.length + ' 件专利 · ' + step.papers.length + ' 篇论文' : ''}
            </p>
            {step?.literature === 'offline' && <p>题录服务离线</p>}
            {step && !step.papers.length && !step.patents.length && <p>此步骤尚无可引用的来源。</p>}
            {step?.papers.map((p) => (
              <p key={p.doi}>
                {p.title}
                <br />
                DOI {p.doi}
              </p>
            ))}
            {step?.patents.map((p, i) => (
              <p key={i}>
                {p.match === 'exact' ? '结构匹配' : '相似反应'} · {p.id}
              </p>
            ))}
          </details>
        );
      })}
      {audit && (
        <details className="ps-step">
          <summary>
            <FlaskConical size={15} />
            <b>
              {audit.materials.length} 项物料 · {audit.errors} 个错误 · {audit.warnings} 个提醒
            </b>
            <ChevronDown size={14} />
          </summary>
          {audit.materials.map((m, i) => (
            <p key={i}>
              {m.name} · {m.demand} · {m.status}
            </p>
          ))}
          {audit.notes.map((n, i) => (
            <p key={i}>{n}</p>
          ))}
        </details>
      )}
      <p>仅供评审。相似反应和论文题录需人工核对，未连接设备。</p>
    </div>
  );
}

function Direction({ branch, revise }: Pick<Props, 'branch' | 'revise'>) {
  const { run } = branch,
    { goal } = run;
  const [preference, setPreference] = useState<Strategy>(branch.strategy ?? goal.preference);
  const [limit, setLimit] = useState(String(goal.limit ?? ''));
  const [preferred, setPreferred] = useState(run.preferred ?? 0);
  const [mode, setMode] = useState<Constraint['mode']>(goal.constraint?.mode ?? 'exclude');
  const [name, setName] = useState(goal.constraint?.name ?? '');
  const routes = run.result?.routes ?? [];
  const materials = new Set(
    routes.flatMap((route) =>
      route.nodes
        .filter((n) => n.kind !== 'target')
        .map((n) => n.name.trim())
        .filter(Boolean),
    ),
  );
  if (goal.constraint) materials.add(goal.constraint.name);
  const rerun =
    preference !== (branch.strategy ?? goal.preference) || (Number(limit) || undefined) !== goal.limit;
  const dirty =
    rerun ||
    preferred !== (run.preferred ?? 0) ||
    name !== (goal.constraint?.name ?? '') ||
    (!!name && mode !== goal.constraint?.mode);
  return (
    <form
      className="ps-direction"
      onSubmit={(e) => {
        e.preventDefault();
        if (dirty)
          revise({
            strategy: preference,
            limit: limit ? Number(limit) : null,
            preferred: rerun ? null : preferred || null,
            constraint: name ? { name, mode } : null,
          });
      }}
    >
      <div className="ps-two">
        <label>
          筛选策略
          <select value={preference} onChange={(e) => setPreference(e.target.value as Strategy)}>
            {Object.entries(branch.strategy ? strategies : preferenceNames).map(([k, v]) => (
              <option value={k} key={k}>
                {branch.author && k === branch.strategy ? branch.name : v}
              </option>
            ))}
          </select>
        </label>
        <label>
          步数上限
          <input
            type="number"
            min={1}
            max={12}
            placeholder="默认"
            value={limit}
            onChange={(e) => setLimit(e.target.value)}
          />
        </label>
      </div>
      <label>
        原始候选
        <select
          disabled={rerun || !routes.length}
          value={rerun ? 0 : preferred}
          onChange={(e) => setPreferred(Number(e.target.value))}
        >
          <option value={0}>
            {!rerun && run.exploration ? '自动探索 · 第 ' + run.exploration + ' 条' : '按策略自动选择'}
          </option>
          {routes.map((r, i) => (
            <option key={r.id} value={i + 1}>
              {i + 1} · {r.name} · {r.steps} 步 · {r.score} 分
            </option>
          ))}
        </select>
      </label>
      <label>
        限制前体
        <select disabled={!materials.size} value={name} onChange={(e) => setName(e.target.value)}>
          <option value="">不限制前体</option>
          {[...materials].map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
      </label>
      {name && (
        <label>
          限制方式
          <select value={mode} onChange={(e) => setMode(e.target.value as Constraint['mode'])}>
            <option value="exclude">全程排除</option>
            <option value="buy">不能外购</option>
          </select>
        </label>
      )}
      <p>
        {rerun || !routes.length
          ? '更新策略或步数后将重新请求推理。'
          : '指定候选或调整前体会复用当前批次，重新核对依据并生成草稿。'}
        {run.status === 'paused' ? '当前已暂停，继续后生效。' : ''}
      </p>
      <button className="ps-button ps-primary" disabled={!dirty}>
        <SlidersHorizontal size={15} />
        仅更新分支 {branch.id}
      </button>
    </form>
  );
}

export function Inspector({
  branch,
  project,
  panel,
  setPanel,
  select,
  command,
  receipt,
  open,
  keep,
  revise,
}: Props) {
  const { run, id } = branch;
  const waiting = run.status === 'paused',
    active = run.status === 'running';
  return (
    <>
      <div className="ps-picker" data-many={project.branches.length > 3}>
        {project.branches.map((b) => (
          <button
            className="ps-button"
            key={b.id}
            data-id={b.id}
            aria-label={'查看分支 ' + b.id}
            aria-pressed={id === b.id}
            onClick={() => select(b.id)}
          >
            <b>{b.id}</b>
            {branchStatus(b)}
          </button>
        ))}
      </div>
      <div className="ps-branch-title">
        <h2>
          {branch.name} <small>R{run.revision}</small>
        </h2>
        <div className="ps-controls">
          {branch.disposition ? (
            <small>{branchStatus(branch)}</small>
          ) : waiting || active ? (
            <>
              <button
                className="ps-button"
                aria-label={(waiting ? '继续' : '暂停') + '分支 ' + id}
                onClick={() => command((waiting ? '继续' : '暂停') + id)}
              >
                {waiting ? <Play size={13} /> : <Pause size={13} />}
                {waiting ? '继续' : '暂停'}
              </button>
              <button
                className="ps-button"
                aria-label={'停止分支 ' + id}
                title="停止此分支"
                onClick={() => command('停止' + id)}
              >
                <Square size={13} />
              </button>
            </>
          ) : (
            <button className="ps-button" aria-label={'重跑分支 ' + id} onClick={() => command('重跑' + id)}>
              <RotateCcw size={13} />
              重跑
            </button>
          )}
        </div>
      </div>
      <div className="ps-tabs" role="group" aria-label="分支详情">
        {(['progress', 'evidence', 'tune'] as const).map((k, i) => (
          <button key={k} className="ps-button" aria-pressed={panel === k} onClick={() => setPanel(k)}>
            {['研究进度', '实验依据', '调整方向'][i]}
          </button>
        ))}
      </div>
      <div key={project.id + id + run.revision + panel} className="ps-scroll">
        {branch.independent && (
          <div className="mv-point">
            <b>{branch.independent.model}</b> · 独立初选第 {branch.independent.index} 条
            <p>{branch.independent.text}</p>
          </div>
        )}
        {branch.author && roles(project, branch.author) && (
          <ResearchFormula member={roles(project, branch.author)!} />
        )}
        {contested(project, branch) && (
          <div role="alert" className="ps-error">
            <CircleAlert size={15} />
            来源记录冲突，此版本已退出自动推荐。下方仍为原始草稿和依据。
          </div>
        )}
        {(run.status === 'error' || run.status === 'blocked') && (
          <div className="ps-error">
            <CircleAlert size={16} />
            {run.error || run.logs[run.stage] || '没有符合要求的候选'}
          </div>
        )}
        {panel === 'progress' || (panel === 'tune' && branch.disposition) ? (
          <Progress branch={branch} />
        ) : panel === 'evidence' ? (
          <Review branch={branch} />
        ) : (
          <Direction branch={branch} revise={revise} />
        )}
      </div>
      {finished(branch) && (
        <div className="ps-keep">
          {receipt ? (
            <>
              <button className="ps-button" onClick={() => open('timeline')}>
                <History size={14} />
                时间轴
              </button>
              <button className="ps-button" onClick={() => open('space')}>
                <Orbit size={14} />
                科研空间
              </button>
              <button className="ps-button" onClick={() => open(receipt.draftId ? 'workflow' : 'routes')}>
                <Workflow size={14} />
                {receipt.draftId ? '打开草稿' : '查看路线'}
              </button>
            </>
          ) : (
            <button className="ps-button" onClick={keep}>
              <Workflow size={15} />
              保留 {id} 的路线和草稿
            </button>
          )}
        </div>
      )}
    </>
  );
}
