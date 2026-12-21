import { useState, type CSSProperties } from 'react';
import { ArrowLeftRight, Check, BookOpen, GitCompare } from 'lucide-react';
import { Overlay } from '../research-lens/Overlay';
import type { Picked } from '../research-lens/launch';
import type { Status } from '../research-lens/overlay-layout';
import { contested, comparison, coverage, branchStatus, samePath, finished } from './metrics';
import type { ParallelProject, ParallelBranch } from './types';

type Props = { project: ParallelProject; select: (id: string) => void; selected: string };
export function Advantages({ project, selected, select }: Props) {
  const [includeHistory, setIncludeHistory] = useState(false);
  const excluded = project.branches.filter((b) => b.disposition).length;
  const { text, done, paths } = comparison(project);
  return (
    <div className="ps-advantages">
      <div className="ps-verdict">
        <GitCompare size={22} />
        <div>
          <strong>
            {done.length} 个分支完成 · {paths.length} 条不同路线
          </strong>
          <p>{text}</p>
          {!!excluded && (
            <button
              className="ps-button gd-excluded"
              aria-pressed={includeHistory}
              onClick={() => setIncludeHistory(!includeHistory)}
            >
              {includeHistory ? '隐藏' : '查看'}已合并或淘汰的分支（{excluded}）
            </button>
          )}
        </div>
      </div>
      <div className="ps-compare-grid">
        {project.branches
          .filter((b) => !b.disposition || includeHistory)
          .map((b) => {
            const { run } = b,
              route = run.ranking?.chosen,
              c = coverage(run);
            const gauges = route
              ? [
                  {
                    name: '反应步数',
                    value: route.steps + ' 步',
                    percent:
                      (100 * route.steps) / Math.max(1, ...done.map((x) => x.run.ranking!.chosen!.steps)),
                  },
                  { name: '综合评分', value: route.score + ' 分', percent: route.score },
                  {
                    name: run.result?.model?.stock ? '参考库命中率' : '可得性指标',
                    value: route.availability + '%',
                    percent: route.availability,
                  },
                  {
                    name: '有出处的步骤',
                    value: run.bundle ? c.covered + ' / ' + c.total : '—',
                    percent: run.bundle ? (100 * c.covered) / Math.max(c.total, 1) : 0,
                  },
                ]
              : [];
            return (
              <button
                className="ps-profile"
                data-excluded={!!b.disposition}
                key={b.id}
                data-id={b.id}
                aria-pressed={selected === b.id}
                onClick={() => select(b.id)}
              >
                <span>
                  <b>{b.id}</b>
                  <strong>{b.name}</strong>
                  {selected === b.id && <Check size={16} />}
                </span>
                <small>
                  {contested(project, b)
                    ? '复核冲突 · 暂停推荐'
                    : project.director?.recommendation?.id === b.id
                      ? '建议优先评审'
                      : branchStatus(b)}{' '}
                  · R{run.revision}
                </small>
                {gauges.map((g) => (
                  <span key={g.name} className="ps-metric">
                    {g.name}
                    <strong>{g.value}</strong>
                    <i>
                      <i style={{ width: Math.min(100, g.percent) + '%' }} />
                    </i>
                  </span>
                ))}
                <small>
                  {run.bundle
                    ? c.papers + ' 篇论文 · ' + c.patents + ' 件专利'
                    : run.goal.routeSource === 'demo'
                      ? '演示无检索'
                      : '尚无检索结果'}
                </small>
                {run.bundle && (
                  <small>
                    {c.exact} 步有结构匹配专利{c.offline ? ' · 检索不完整' : ''}
                  </small>
                )}
                <small>
                  {finished(b) && run.audit
                    ? run.audit.operations.length +
                      ' 项操作 · ' +
                      run.audit.errors +
                      ' 个错误 · ' +
                      run.audit.warnings +
                      ' 个提醒'
                    : run.error || run.logs[run.stage] || '等待草稿'}
                </small>
                <strong>{route?.name}</strong>
              </button>
            );
          })}
      </div>
      <p>步数越少，路径越短。参考库命中率不代表实时库存，模型评分与检索结果均需人工复核。</p>
    </div>
  );
}

function evidenceMarks(a: ParallelBranch, b: ParallelBranch) {
  const marks: Record<string, Status> = {};
  for (const [side, branch] of [
    ['base', a],
    ['candidate', b],
  ] as const) {
    const { run } = branch;
    for (const reaction of run.ranking!.chosen!.reactions) {
      const step = run.bundle?.steps.find((s) => s.reactionId === reaction.id);
      if (step)
        marks[side + ':' + reaction.output] =
          step.state === 'unavailable'
            ? 'review'
            : !step.papers.length && !step.patents.length
              ? 'missing'
              : step.patents.some((p) => p.match === 'exact')
                ? 'linked'
                : 'review';
    }
  }
  return marks;
}
export function PairedRoutes({
  project,
  pair,
  setPair,
  select,
}: Props & { pair: string[]; setPair: (pair: string[]) => void }) {
  const [mix, setMix] = useState(0.5);
  const [pick, setPick] = useState<Picked>();
  const [sources, setSources] = useState(false);
  const eligible = project.branches.filter((b) => !!b.run.ranking?.chosen);
  const [a, b] = pair.map((id) => eligible.find((item) => item.id === id));
  if (!a || !b) return <div className="ps-await">等待所选两个分支完成路线筛选</div>;
  const routes = [a, b].map((x) => x.run.ranking!.chosen!);
  const same = samePath(routes[0], routes[1]);
  const node = pick && routes[pick.side === 'base' ? 0 : 1].nodes.find((n) => n.id === pick.id);
  const evidence = !!(a.run.bundle || b.run.bundle);
  function replace(i: number, value: string) {
    const updated = [...pair];
    if (pair[1 - i] === value) updated.reverse();
    else updated[i] = value;
    select(updated[i]);
    setPair(updated);
    setPick(undefined);
    setMix(0.5);
  }
  const color = (id: string) => 'var(--p' + id.toLowerCase() + ')';
  return (
    <div
      className="ps-pair"
      style={
        {
          '--rl-a': color(a.id),
          '--rl-b': color(b.id),
          '--rl-c': color(['A', 'B', 'C'].find((id) => !pair.includes(id))!),
        } as CSSProperties
      }
    >
      <div className="ps-pair-tools">
        {[a, b].map((branch, i) => (
          <select
            key={i}
            value={branch.id}
            aria-label={i ? '对照分支' : '参照分支'}
            onChange={(e) => replace(i, e.target.value)}
          >
            {eligible.map((o) => (
              <option key={o.id} value={o.id}>
                {o.id} · {o.name}
              </option>
            ))}
          </select>
        ))}
        <button
          className="ps-button"
          title="交换参照与对照"
          aria-label="交换参照与对照"
          onClick={() => replace(0, b.id)}
        >
          <ArrowLeftRight size={14} />
        </button>
        {evidence && (
          <button className="ps-button" aria-pressed={sources} onClick={() => setSources(!sources)}>
            <BookOpen size={14} />
            依据
          </button>
        )}
      </div>
      <div className="ps-overlay">
        <Overlay
          base={routes[0]}
          candidate={routes[1]}
          labels={{ base: a.id, candidate: b.id }}
          mode={sources && evidence ? 'evidence' : 'overlay'}
          marks={evidenceMarks(a, b)}
          selected={pick}
          mix={mix}
          onSelect={(side, id) => {
            setPick({ side, id });
            select(side === 'base' ? a.id : b.id);
          }}
        />
      </div>
      <div className="ps-blend">
        <span data-id={a.id}>{a.id}</span>
        <input
          type="range"
          min={0}
          max={1}
          step={0.01}
          aria-label="分支叠合比例"
          value={mix}
          onChange={(e) => setMix(Number(e.target.value))}
        />
        <span data-id={b.id}>{b.id}</span>
        <button className="ps-button" onClick={() => setMix(0.5)}>
          居中
        </button>
        <p title={node?.smiles}>
          {node
            ? node.name + ' · ' + node.smiles
            : sources && evidence
              ? '结构匹配标为有依据，类比与题录待复核'
              : same
                ? '选中同一路线，结构完全重合'
                : '相同结构合并显示 · 点选分子查看所属分支'}
        </p>
      </div>
    </div>
  );
}
